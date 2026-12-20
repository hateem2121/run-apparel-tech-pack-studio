import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';
import { ComplianceProfileSchema } from '../domain/complianceSchemas';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { captureConsistentExportSource, renderTechPackPdfDocument } from '../domain/pdfPublishingEngine';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas';
import type { TechPackProject } from '../domain/schemas';
import { buildPdfReadingCopy } from '../services/pdfReadingCopy';
import { must } from './testHelpers.ts';

/**
 * PDF/UA-1 points a person checks (Matterhorn Protocol 1.1, read 29 Nov 2026), kept by test:
 * 11-007 language of each passage, 16-003 lists tagged as lists, 18-002 header and footer artifacts
 * classified, and section headings as peers.
 */
function marketPack(): TechPackProject {
  const base = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    'usr_staff_01',
    'org_customer_alpha',
    '2026-11-29T10:00:00.000Z',
  );
  const material = {
    ...must(base.materials)[0],
    materialType: 'woven_fabric' as const,
    compositionFibers: [
      { fiberName: 'Cotton', percentage: 60 },
      { fiberName: 'Polyester', percentage: 40 },
    ],
  };
  return {
    ...base,
    materials: [material, ...must(base.materials).slice(1)],
    bomEntries: base.bomEntries.map((entry, index) =>
      index === 0 ? { ...entry, componentCategory: 'shell_fabric' as const, materialId: material.id } : entry,
    ),
    compliance: ComplianceProfileSchema.parse({
      targetMarkets: ['EU', 'CA', 'SA'],
      euMemberStates: ['FR', 'DE'],
      countryOfOriginCode: 'PK',
    }),
  };
}

test('label lines carry their language, headers and footers are classified, notices are lists, sections are peers', async () => {
  const source = captureConsistentExportSource({ project: marketPack(), revisions: [], submissions: [] });
  const config = createDefaultPdfConfigurationForPreset('compact_sample_room');
  const rendered = await renderTechPackPdfDocument(source, config);
  const pdf = await PDFDocument.load(rendered.pdfBytes);

  const roles = new Map<string, number>();
  const languages = new Set<string>();
  for (const [, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const role = object.get(PDFName.of('S'));
    if (!(role instanceof PDFName)) continue;
    roles.set(role.decodeText(), (roles.get(role.decodeText()) ?? 0) + 1);
    const lang = object.get(PDFName.of('Lang'));
    if (lang instanceof PDFHexString) languages.add(lang.decodeText());
  }
  for (const language of ['fr', 'de', 'ar'])
    assert.ok(languages.has(language), `a label line tagged ${language}: ${[...languages].join(', ')}`);
  for (const role of ['L', 'LI', 'Lbl', 'LBody']) assert.ok(roles.get(role), `${role} tags present`);
  assert.equal(roles.get('H3') ?? 0, 0, 'no third heading level');
  const sectionsWithPages = new Set(rendered.pageSummaries.flatMap((page) => page.sectionIds));
  assert.equal(roles.get('H1'), sectionsWithPages.size, 'one level-1 heading per section');

  let header = 0;
  let footer = 0;
  for (const page of pdf.getPages()) {
    const contents = page.node.Contents();
    for (const entry of contents instanceof PDFArray ? contents.asArray() : [contents]) {
      const stream = entry instanceof PDFRef ? pdf.context.lookup(entry) : entry;
      if (!(stream instanceof PDFRawStream)) continue;
      const text = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
      header += [...text.matchAll(/\/Artifact\s*<<[\s\S]*?\/Subtype \/Header[\s\S]*?>>\s*BDC/g)].length;
      footer += [...text.matchAll(/\/Artifact\s*<<[\s\S]*?\/Subtype \/Footer[\s\S]*?>>\s*BDC/g)].length;
    }
  }
  assert.ok(header >= pdf.getPageCount() - 1, `header artifacts classified (${header})`);
  assert.ok(footer >= pdf.getPageCount() - 1, `footer artifacts classified (${footer})`);

  // The reading copy marks the same languages on its label cells.
  const html = buildPdfReadingCopy(rendered.layoutModel, true);
  assert.match(html, /<td dir="auto" lang="fr">|<td lang="fr"|lang="fr" dir="auto"/);
  assert.match(html, /lang="ar"/);
});
