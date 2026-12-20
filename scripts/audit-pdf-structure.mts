/**
 * Evidence for the PDF/UA-1 checks a person makes (Matterhorn Protocol 1.1 "H" conditions), read from
 * the tag tree with pdf.js. Each check prints PASS, FAIL or REVIEW with what it saw; REVIEW items are
 * written to a sheet for a person to read.
 *
 *   node --import tsx scripts/audit-pdf-structure.mts <pdf>... [--sheet <file.md>]
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

type StructNode = {
  role: string;
  children: Array<StructNode | { type: 'content'; id: string } | { type: 'object' | 'annotation'; id: string }>;
  alt?: string;
  lang?: string;
};
type Leaf = { type: string; id: string };

const args = process.argv.slice(2);
const sheetIndex = args.indexOf('--sheet');
const sheetPath = sheetIndex >= 0 ? args[sheetIndex + 1] : undefined;
const files = args.filter((arg, index) => !arg.startsWith('--') && (sheetIndex < 0 || index !== sheetIndex + 1));
const sheet: string[] = [
  '# PDF/UA-1 human-check evidence',
  '',
  `Made ${new Date().toISOString()} by scripts/audit-pdf-structure.mts`,
  '',
];
let failures = 0;

function isNode(child: StructNode['children'][number]): child is StructNode {
  return 'role' in child;
}

for (const file of files) {
  const bytes = new Uint8Array(fs.readFileSync(file));
  const name = path.basename(file);
  const results: Array<{ id: string; status: 'PASS' | 'FAIL' | 'REVIEW' | 'N/A'; note: string }> = [];
  const add = (id: string, status: 'PASS' | 'FAIL' | 'REVIEW' | 'N/A', note: string) => {
    results.push({ id, status, note });
    if (status === 'FAIL') failures++;
  };

  // Document level: title, language, metadata.
  const lib = await PDFDocument.load(bytes, { updateMetadata: false });
  const catalogLang = lib.catalog.get(PDFName.of('Lang'));
  const metadata = lib.catalog.lookup(PDFName.of('Metadata'));
  const xmp = metadata instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(metadata).decode()) : '';
  const dcTitle = /<dc:title>.*?<rdf:li[^>]*>(.*?)<\/rdf:li>/s.exec(xmp)?.[1] ?? '';
  add('06-004 title identifies the document', dcTitle.length > 10 ? 'REVIEW' : 'FAIL', `dc:title = "${dcTitle}"`);
  // Languages on tags, and the kind of every artifact, read from the PDF objects themselves.
  const tagLanguages = new Map<string, number>();
  for (const [, object] of lib.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict) || !object.get(PDFName.of('S'))) continue;
    const value = object.get(PDFName.of('Lang'));
    if (value instanceof PDFHexString || value instanceof PDFString)
      tagLanguages.set(value.decodeText(), (tagLanguages.get(value.decodeText()) ?? 0) + 1);
  }
  const artifactKinds = new Map<string, number>();
  for (const page of lib.getPages()) {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    for (const entry of streams) {
      const stream = entry instanceof PDFRef ? lib.context.lookup(entry) : entry;
      if (!(stream instanceof PDFRawStream)) continue;
      const text = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
      for (const match of text.matchAll(/\/Artifact\s*(?:BMC|(<<[\s\S]*?>>)\s*BDC)/g)) {
        const kind = match[1]
          ? match[1]
              .replace(/\s+/g, ' ')
              .replace(/<< | >>/g, '')
              .trim() || 'no kind'
          : 'no kind';
        artifactKinds.set(kind, (artifactKinds.get(kind) ?? 0) + 1);
      }
    }
  }
  add(
    '18-002 header and footer artifacts classified',
    [...artifactKinds.keys()].some((kind) => /Subtype \/Header/.test(kind)) &&
      [...artifactKinds.keys()].some((kind) => /Subtype \/Footer/.test(kind))
      ? 'PASS'
      : 'FAIL',
    [...artifactKinds.entries()].map(([kind, count]) => `${kind} ×${count}`).join(', '),
  );
  const fontNames = new Set<string>();
  for (const [, object] of lib.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && object.get(PDFName.of('Type')) === PDFName.of('FontDescriptor')) {
      fontNames.add(String(object.get(PDFName.of('FontName'))).replace(/^\/[A-Z]{6}\+/, '/'));
    }
  }

  const loading = getDocument({ data: bytes.slice(), useSystemFonts: false });
  const pdf = await loading.promise;
  const roles = new Map<string, number>();
  const langs = new Map<string, string[]>();
  const headings: string[] = [];
  const figures: Array<{ alt?: string; page: number }> = [];
  const tableProblems: string[] = [];
  let tables = 0;
  let thCount = 0;
  let lists = 0;
  let notes = 0;
  let links = 0;
  const artifactText = new Map<string, number>();
  const orderSamples: string[] = [];
  let untaggedVisibleText = 0;

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent({ includeMarkedContent: true });
    const textById = new Map<string, string>();
    const stack: Array<{ id?: string; artifact: boolean }> = [];
    for (const item of content.items) {
      if ('str' in item) {
        const top = stack.at(-1);
        if (!item.str.trim()) continue;
        if (top?.artifact || stack.some((entry) => entry.artifact)) {
          const key = item.str.trim().replace(/\d+/g, '#');
          artifactText.set(key, (artifactText.get(key) ?? 0) + 1);
        } else {
          const id = [...stack].reverse().find((entry) => entry.id)?.id;
          if (id) textById.set(id, (textById.get(id) ?? '') + item.str);
          else untaggedVisibleText++;
        }
      } else if (item.type === 'endMarkedContent') {
        stack.pop();
      } else {
        stack.push({ id: item.id ?? undefined, artifact: 'tag' in item && item.tag === 'Artifact' });
      }
    }
    const tree = (await page.getStructTree()) as unknown as StructNode | null;
    if (!tree) continue;
    const orderedText: string[] = [];
    const walk = (node: StructNode, depth: number, lang?: string) => {
      roles.set(node.role, (roles.get(node.role) ?? 0) + 1);
      const ownLang = node.lang ?? lang;
      const text = () => {
        const parts: string[] = [];
        const collect = (n: StructNode) => {
          for (const child of n.children) {
            if (isNode(child)) {
              collect(child);
            } else if ((child as Leaf).type === 'content') {
              parts.push(textById.get((child as Leaf).id) ?? '');
            }
          }
        };
        collect(node);
        return parts.join(' ').replace(/\s+/g, ' ').trim();
      };
      if (node.lang) {
        const sample = text().slice(0, 60);
        const list = langs.get(node.lang) ?? [];
        if (list.length < 3 && sample) list.push(sample);
        langs.set(node.lang, list);
      }
      if (/^H[1-9]?$/.test(node.role)) headings.push(`${node.role}: ${text().slice(0, 70)}`);
      if (node.role === 'Figure') figures.push({ alt: node.alt, page: pageNumber });
      if (node.role === 'L') lists++;
      if (node.role === 'Note') notes++;
      if (node.role === 'Link') links++;
      if (node.role === 'Table') {
        tables++;
        const rows: StructNode[] = [];
        const findRows = (n: StructNode) => {
          for (const child of n.children) {
            if (!isNode(child)) continue;
            if (child.role === 'TR') {
              rows.push(child);
            } else {
              findRows(child);
            }
          }
        };
        findRows(node);
        const cells = rows.map((row) => row.children.filter(isNode).map((cell) => cell.role));
        thCount += cells.flat().filter((role) => role === 'TH').length;
        const width = new Set(cells.map((row) => row.length));
        if (!cells.some((row) => row.includes('TH')))
          tableProblems.push(`p${pageNumber} table without header cells: ${text().slice(0, 50)}`);
        if (width.size > 1)
          tableProblems.push(`p${pageNumber} rows of different widths ${[...width].join('/')}: ${text().slice(0, 50)}`);
      }
      for (const child of node.children) {
        if (isNode(child)) walk(child, depth + 1, ownLang);
        else if ((child as Leaf).type === 'content') orderedText.push(textById.get((child as Leaf).id) ?? '');
      }
    };
    walk(tree, 0);
    if (pageNumber <= 2 || pageNumber === pdf.numPages)
      orderSamples.push(`p${pageNumber}: ${orderedText.join(' | ').replace(/\s+/g, ' ').slice(0, 400)}`);
  }
  await loading.destroy();

  add(
    '01-001/01-002/18-001 artifacts',
    'REVIEW',
    `artifact text: ${[...artifactText.entries()]
      .map(([text, count]) => `"${text}"×${count}`)
      .join(', ')
      .slice(0, 600)}`,
  );
  add(
    '01-005 untagged text',
    untaggedVisibleText === 0 ? 'PASS' : 'FAIL',
    `${untaggedVisibleText} visible text runs outside tags and artifacts`,
  );
  add(
    '01-006/09-002/09-003 tag types',
    'REVIEW',
    [...roles.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([role, count]) => `${role} ${count}`)
      .join(', '),
  );
  add('09-001 reading order', 'REVIEW', orderSamples.join('\n      '));
  add(
    '11-007 languages',
    'REVIEW',
    [
      `catalog ${catalogLang instanceof PDFHexString || catalogLang instanceof PDFString ? catalogLang.decodeText() : String(catalogLang)}`,
      `tags with a language: ${[...tagLanguages.entries()].map(([lang, count]) => `${lang} ×${count}`).join(', ') || 'none'}`,
      ...[...langs.entries()].map(([lang, samples]) => `${lang}: ${samples.join(' / ')}`),
    ].join('\n      '),
  );
  const levels = headings.map((heading) => Number(/^H(\d)/.exec(heading)?.[1] ?? 0));
  add(
    '14-001/14-005 headings',
    levels.some((level) => level >= 7) ? 'FAIL' : 'REVIEW',
    `${headings.length} headings, deepest H${Math.max(0, ...levels)}: ${headings.slice(0, 12).join(' · ')}`,
  );
  const noAlt = figures.filter((figure) => !figure.alt?.trim());
  add(
    '13-001/13-008 figure descriptions',
    figures.length === 0 ? 'N/A' : noAlt.length ? 'FAIL' : 'REVIEW',
    `${figures.length} figures, ${noAlt.length} without Alt. ${figures
      .slice(0, 4)
      .map((figure) => `p${figure.page}: "${(figure.alt ?? '').slice(0, 140)}"`)
      .join(' · ')}`,
  );
  add(
    '15-001/15-002/15-005 table headers',
    tableProblems.length ? 'FAIL' : tables ? 'PASS' : 'N/A',
    `${tables} tables, ${thCount} header cells${tableProblems.length ? `; ${tableProblems.slice(0, 5).join('; ')}` : ''}`,
  );
  add('16-003 lists', 'REVIEW', `${lists} tagged lists`);
  add('19-001 notes', 'REVIEW', `${notes} Note tags`);
  add('28-001 links', 'REVIEW', `${links} Link tags`);
  add('31-010 fonts embeddable', 'REVIEW', [...fontNames].join(', '));

  console.log(`\n${name}`);
  sheet.push(`## ${name}`, '');
  for (const result of results) {
    console.log(`  ${result.status.padEnd(6)} ${result.id}: ${result.note.split('\n')[0].slice(0, 220)}`);
    sheet.push(`- **${result.status}** ${result.id}: ${result.note.replace(/\n\s+/g, '\n  - ')}`);
  }
  sheet.push('');
}

if (sheetPath) fs.writeFileSync(sheetPath, `${sheet.join('\n')}\n`);
console.log(`\n${failures} failing check(s)`);
process.exitCode = failures ? 1 : 0;
