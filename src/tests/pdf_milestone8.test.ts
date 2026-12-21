import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream } from 'pdf-lib';
import { parsePdfBuffer } from '../domain/importEngine';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { collectPdfMarkedText } from '../domain/pdfMarkedText';
import {
  buildTypedDocumentLayoutModel,
  captureConsistentExportSource,
  formatImperialFractionDisplay,
  partitionSizeColumns,
  renderTechPackPdfDocument,
  resolveDrawingForPdf,
  verifyGeneratedPdfBuffer,
} from '../domain/pdfPublishingEngine';
import {
  BUILT_IN_PDF_PRESETS,
  createDefaultPdfConfigurationForPreset,
  PdfDocumentConfigurationSchema,
} from '../domain/pdfPublishingSchemas';
import { drawPdfText, embedPdfBodyFont, installPdfLanguageFonts, measurePdfText } from '../domain/pdfText';
import { createMissingTraceableNumber, createUserTraceableNumber, createUserTraceableString } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES, RateLimitError } from '../services/authService';
import { buildPdfReadingCopy } from '../services/pdfReadingCopy';
import { must } from './testHelpers';

test('factory PDF places Arabic and Urdu words, brackets, and numbers in reading order', async () => {
  const pdf = await PDFDocument.create();
  const font = await embedPdfBodyFont(pdf, 'LiberationSans-Regular');
  const lines = [
    { input: 'عرض الصدر (نصف)', printed: '(نصف) الصدر عرض' },
    { input: 'سینے کی چوڑائی (نصف) - M', printed: 'M - (نصف) چوڑائی کی سینے' },
    { input: 'Sleeve: عرض الكم (۴۲٫۵) cm', printed: 'Sleeve: (۴۲٫۵) الكم عرض cm' },
  ];
  await installPdfLanguageFonts(
    pdf,
    [font],
    lines.map((line) => line.input),
  );
  const page = pdf.addPage();
  const draw = page.drawText.bind(page);
  const runs: { text: string; x: number; width: number }[] = [];
  page.drawText = (text, options) => {
    const x = must(options?.x, 'drawText x option');
    const runFont = must(options?.font, 'drawText font option');
    runs.push({ text, x, width: runFont.widthOfTextAtSize(text, 14) });
    draw(text, options);
  };
  for (const [index, line] of lines.entries()) {
    runs.length = 0;
    drawPdfText(page, line.input, { font, size: 14, x: 50, y: 700 - index * 25 });
    assert.equal(runs.map((run) => run.text).join(''), line.printed);
    assert.ok(runs.every((run, i) => i === 0 || run.x > runs[i - 1].x));
    const last = must(runs.at(-1), 'last drawn run');
    assert.ok(Math.abs(last.x + last.width - 50 - measurePdfText(font, line.input, 14)) < 0.01);
  }
  const reopened = await PDFDocument.load(await pdf.save());
  const contents = reopened.getPage(0).node.Contents();
  assert.ok(contents instanceof PDFArray);
  const operators = contents
    .asArray()
    .map((item) => {
      const stream = reopened.context.lookup(item);
      assert.ok(stream instanceof PDFRawStream);
      return Buffer.from(decodePDFRawStream(stream).decode()).toString();
    })
    .join('\n');
  for (const { input } of lines)
    assert.ok(operators.includes(`/ActualText ${PDFHexString.fromText(input).toString()}`));
});

function createTempStore(prefix: string): { store: SqliteTechPackStore; tmpDir: string; cleanup: () => void } {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `run-tp-m8-${prefix}-`));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const store = new SqliteTechPackStore(dbPath);
  store.seedDevelopmentStarterIfEmpty();
  return {
    store,
    tmpDir,
    cleanup: () => {
      try {
        store.driver.close?.();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    },
  };
}

test('Measurement tables keep one set of headers and one logical row across PDF pages', async () => {
  const { store, cleanup } = createTempStore('continuation-tags');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const initial = await store.getProjectById(actor, 'prj_dev_starter_01');
    const template = initial.pointsOfMeasure[0];
    const rows = Array.from({ length: 31 }, (_, index) => ({
      ...template,
      id: `pdf-read-row-${index}`,
      pomCode: `READ-${index + 100}`,
      name: `Fictional row ${index + 1}`,
      gradingMethod: 'manual' as const,
      baseSizeValue: createUserTraceableNumber(50, actor.userId),
      measurementMethod: index === 12 ? `Seam start. ${'Measure below the finished seam. '.repeat(115)} Seam end.` : '',
      gradedValues: {},
    }));
    const config = createDefaultPdfConfigurationForPreset('measurement_grading_spec');
    config.sections = config.sections.map((section) => ({
      ...section,
      included: ['measurements', 'grading'].includes(section.sectionId),
    }));
    const rendered = await renderTechPackPdfDocument(
      captureConsistentExportSource({
        project: { ...initial, pointsOfMeasure: rows },
        revisions: [],
        submissions: [],
      }),
      config,
    );
    const pages = rendered.pageSummaries.filter((page) => page.sectionIds.includes('measurements'));
    assert.ok(pages.length > 1);
    const tagged = await PDFDocument.load(rendered.pdfBytes);
    const tables = tagged.context.enumerateIndirectObjects().flatMap(([, object]) => {
      if (!(object instanceof PDFDict) || object.get(PDFName.of('S')) !== PDFName.of('Table')) return [];
      const title = object.lookup(PDFName.of('A'), PDFDict).lookup(PDFName.of('Summary'), PDFHexString).decodeText();
      return title.startsWith('Measurement Specification Schedule') ? [object] : [];
    });
    assert.equal(tables.length, 1);
    assert.equal(tables[0].lookup(PDFName.of('K'), PDFArray).size(), rows.length + 1);

    const parsed = await parsePdfBuffer(Buffer.from(rendered.pdfBytes));
    const importedRows = parsed.sheets
      .filter((sheet) => sheet.headers.some((header) => header.includes('Point of Measure & Instructions')))
      .flatMap((sheet) => sheet.rows);
    assert.deepEqual(
      importedRows.map((row) => row.cells[0].rawValue),
      rows.map((row) => row.pomCode),
    );
    const longRow = importedRows.find((row) => row.cells[0].rawValue === 'READ-112');
    assert.match(longRow?.cells[1].rawValue ?? '', /Seam start\..*Seam end\./);

    const reading = buildPdfReadingCopy({ ...rendered.layoutModel, styleName: 'Fictional <edge> & mark' }, false);
    assert.match(reading, /Fictional &lt;edge&gt; &amp; mark/);
    assert.doesNotMatch(reading, /<nav\b|<edge>/);
    // Two fixed scripts: table keyboard scrolling and the factory comment form. Each is allowed by its hash.
    const scripts = [...reading.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 2);
    for (const script of scripts) {
      const allowedHash = createHash('sha256').update(script[1]).digest('base64');
      assert.ok(reading.includes(`'sha256-${allowedHash}'`), 'every script is allowed by its hash');
    }
    assert.match(reading, /<script type="application\/json" id="comment-data">\{"styleCode"/);
    assert.match(reading, /id="comment-save"/);
    assert.match(reading, /<th scope="col" dir="auto">POM Code<\/th>/);
    const measurementTable =
      reading.match(/<table[^>]*>\s*<caption[^>]*>Measurement Specification Schedule[\s\S]*?<\/table>/)?.[0] ?? '';
    assert.equal((measurementTable.match(/<th scope="row"/g) ?? []).length, rows.length);
    assert.match(measurementTable, /READ-112.*Seam start\..*Seam end\./);
  } finally {
    cleanup();
  }
});

test('crowded factory covers keep long headers and every summary notice inside the print margins', async () => {
  const { store, cleanup } = createTempStore('cover-print-margins');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const template = project.pointsOfMeasure[0];
    const baseSize = must(
      project.sizeSystem.sizes.find((size) => size.isBaseSize),
      'base size',
    );
    const sizes = [
      baseSize,
      ...Array.from({ length: 47 }, (_, index) => ({
        ...baseSize,
        id: `cover-size-${index}`,
        code: `Size-${index + 1}-training-long`,
        isBaseSize: false,
        sortOrder: index + 1,
      })),
    ];
    const rows = Array.from({ length: 18 }, (_, index) => ({
      ...template,
      id: `cover-measure-${index}`,
      pomCode: `COVER-CHECK-${index + 1}`,
      name: `Fictional row ${index + 1} around the finished opening`,
      measurementMethod: 'Lay the garment flat.',
      baseSizeValue: createUserTraceableNumber(56, actor.userId),
      toleranceMinus: createUserTraceableNumber(0.4, actor.userId),
      tolerancePlus: createUserTraceableNumber(0.6, actor.userId),
      gradedValues: {},
    }));
    const styleCode = 'RUN-SUPPLIER-OUTERWEAR-TRAINING-CATALOG-26-TAILZ';
    const revisionLabel = 'Factory sample check version ABC';
    const config = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
    config.sections = config.sections.filter((section) => section.sectionId === 'cover');
    config.includeTableOfContents = false;
    config.orientationMode = 'portrait';
    const snapshot = captureConsistentExportSource({
      project: {
        ...project,
        style: { ...project.style, styleCode },
        revisionLabel,
        sizeSystem: { ...project.sizeSystem, sizes },
        pointsOfMeasure: rows,
      },
      revisions: [],
      submissions: [],
    });
    const output = await renderTechPackPdfDocument(snapshot, config);
    const summary = output.layoutModel.sections[0].blocks.find((block) => block.kind === 'warning_box');
    assert.ok(summary?.kind === 'warning_box');
    assert.match(summary.title, /^Readiness and missing details \(14 of \d+ notices\)$/);
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const job = getDocument({ data: Uint8Array.from(output.pdfBytes) });
    try {
      const document = await job.promise;
      let noticeCount = 0;
      let noticePageCount = 0;
      for (let pageIndex = 1; pageIndex <= document.numPages; pageIndex++) {
        const page = await document.getPage(pageIndex);
        const [, , width, height] = page.view;
        const { items } = await page.getTextContent();
        const text = items.filter((item) => 'str' in item);
        const header = text.filter((item) => item.transform[5] > height - 63);
        assert.ok(header.every((item) => item.transform[4] >= 35.9 && item.transform[4] + item.width <= width - 35.9));
        const headerText = header
          .map((item) => item.str)
          .join(' ')
          .replace(/\s+/g, '');
        for (const field of [styleCode, revisionLabel, 'STATUS: DRAFT']) {
          assert.ok(
            headerText.includes(field.replace(/\s+/g, '')),
            `Missing header field on page ${pageIndex}: ${field}. Read: ${header.map((item) => item.str).join(' | ')}`,
          );
        }
        const notices = text.filter((item) => item.str.includes('[VAL-'));
        if (notices.length) noticePageCount++;
        noticeCount += notices.length;
        assert.ok(notices.every((item) => item.transform[5] > 66 && item.transform[5] < height - 76));
      }
      assert.equal(noticeCount, 14);
      assert.ok(noticePageCount > 1);
    } finally {
      await job.destroy();
    }
  } finally {
    cleanup();
  }
});

test('A section-only PDF keeps readable pack identity and approval details', async () => {
  const project = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  project.lifecycleState = 'submitted';
  const config = createDefaultPdfConfigurationForPreset('measurement_grading_spec');
  config.sections = config.sections.filter((section) => section.sectionId === 'measurements');
  config.includeDraftWatermark = false;
  config.headerFooterConfig.showStatusInHeader = false;
  config.headerFooterConfig.showStyleCodeInHeader = false;
  config.headerFooterConfig.showRevisionInHeader = false;
  const snapshot = captureConsistentExportSource({
    project,
    revisions: [],
    submissions: [],
    explicitSubmissionState: 'staff_accepted',
  });
  const rendered = await renderTechPackPdfDocument(snapshot, config);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const job = getDocument({ data: Uint8Array.from(rendered.pdfBytes) });
  try {
    const firstPage = await (await job.promise).getPage(1);
    const content = await firstPage.getTextContent({ includeMarkedContent: true });
    const taggedText = [...collectPdfMarkedText(content.items).values()];
    const approval = taggedText.indexOf('Staff Accepted - Not factory approved');
    const table = taggedText.findIndex((text) => text.startsWith('Measurement Specification Schedule'));
    assert.ok(approval >= 0 && table > approval);
    assert.ok(taggedText.slice(0, table).some((text) => text.includes(project.style.styleCode)));
    assert.ok(taggedText.slice(0, table).some((text) => text.includes(project.revisionLabel)));
    const reading = buildPdfReadingCopy(rendered.layoutModel, false);
    assert.match(reading, /Staff Accepted/);
    assert.doesNotMatch(reading, /<dt dir="auto">Approval status<\/dt>/);
  } finally {
    await job.destroy();
  }
});

test('The full factory-approval warning stays inside the print margins', async () => {
  const project = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  project.lifecycleState = 'submitted';
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const scenarios = [
    ['A4', 'portrait', 'submitted_awaiting_review', 'SUBMITTED FOR REVIEW'],
    ['A4', 'landscape', 'staff_accepted', 'STAFF ACCEPTED'],
    ['LETTER', 'portrait', 'revision_requested', 'REVISION REQUESTED'],
    ['LETTER', 'landscape', 'withdrawn', 'WITHDRAWN'],
  ] as const;
  for (const [paperSize, orientationMode, state, watermarkHeading] of scenarios) {
    const config = createDefaultPdfConfigurationForPreset('materials_bom_schedule');
    config.sections = config.sections.filter((section) => section.sectionId === 'bom');
    config.includeTableOfContents = false;
    const snapshot = captureConsistentExportSource({
      project,
      revisions: [],
      submissions: [],
      explicitSubmissionState: state,
    });
    const rendered = await renderTechPackPdfDocument(snapshot, { ...config, paperSize, orientationMode });
    const job = getDocument({ data: Uint8Array.from(rendered.pdfBytes) });
    try {
      const pdf = await job.promise;
      for (let index = 1; index <= pdf.numPages; index++) {
        const page = await pdf.getPage(index);
        const [, , width, height] = page.view;
        const { items } = await page.getTextContent();
        const watermark = items.find(
          (item) => 'str' in item && item.transform[1] > 5 && item.str.includes(watermarkHeading),
        );
        assert.ok(watermark && 'str' in watermark, `${state} warning was not found on page ${index}`);
        assert.match(watermark.str, /NOT FACTORY APPROVED$/);
        const [a, b, , , x, y] = watermark.transform;
        const size = Math.hypot(a, b);
        const cornersX = [x - (watermark.height * b) / size, x + (watermark.width * a) / size];
        const cornersY = [y, y + (watermark.width * b + watermark.height * a) / size];
        assert.ok(cornersX[0] >= 32 && cornersX[1] <= width - 32, `${state} warning is outside the side margins`);
        assert.ok(
          cornersY[0] >= 32 && cornersY[1] <= height - 32,
          `${state} warning is outside the top or bottom margins`,
        );
      }
    } finally {
      await job.destroy();
    }
  }
});

test('Factory files distinguish material links, missing links, and supplier codes', () => {
  const project = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const [shell, lining] = must(project.materials, 'project materials');
  assert.ok(shell && lining);
  shell.materialCode = 'QA-SHELL';
  lining.materialCode = ' qa-shell ';
  const [part] = project.bomEntries;
  const sizeCode = project.sizeSystem.sizes[0].code;
  project.bomEntries = [
    {
      ...part,
      materialId: shell.id,
      materialCode: 'OLD-SHELL',
      consumptionUnit: 'pcs',
      wasteAllowancePct: createUserTraceableNumber(12, 'fictional-test'),
      sizeVariants: { [sizeCode]: { sizeCode, quantityOverride: 4 } },
    },
    {
      ...part,
      id: 'part-with-missing-fabric',
      partCode: 'PART-MISSING',
      materialId: 'missing-fabric',
      materialCode: 'OLD-LINING',
      consumptionPerUnit: createUserTraceableNumber(-3, 'fictional-test'),
    },
    {
      ...part,
      id: 'part-with-outside-code',
      partCode: 'PART-SUPPLIER',
      materialId: undefined,
      materialCode: 'SUPPLIER-TRIM',
    },
  ];
  const findings = validateTechPackProject(project).findings;
  assert.deepEqual(
    findings.filter((finding) => finding.ruleId === 'VAL-MAT-004').map((finding) => finding.entityId),
    [shell.id, lining.id],
  );
  assert.ok(
    findings.some((finding) => finding.entityId === 'part-with-missing-fabric' && finding.ruleId === 'VAL-XREF-001'),
  );
  const config = createDefaultPdfConfigurationForPreset('materials_bom_schedule');
  const snapshot = captureConsistentExportSource({ project, revisions: [], submissions: [] });
  const layout = buildTypedDocumentLayoutModel(snapshot, config);
  const reading = buildPdfReadingCopy(layout, false);
  assert.match(reading, /Material code QA-SHELL/);
  assert.doesNotMatch(reading, /OLD-SHELL/);
  assert.match(reading, /Missing linked material \(OLD-LINING\)/);
  assert.match(reading, /Material code SUPPLIER-TRIM \(code only\)/);
  assert.match(reading, /Part quantities by size/);
  assert.match(reading, /4\.000 pcs/);
  assert.match(reading, /4\.480 pcs/);
  assert.match(reading, /Net: Check quantity/);
  assert.doesNotMatch(reading, /Net: -3\.000/);
});

test('factory PDFs preserve Japanese and Korean measurements and respect the shared character setting', async () => {
  const { store, cleanup } = createTempStore('east-asian-text');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const initial = project.pointsOfMeasure[0];
    const rows = [
      { ...initial, id: 'jp-text', pomCode: 'EAST-JP', name: '衿ぐり幅（仕上がり）', measurementMethod: '' },
      { ...initial, id: 'kr-text', pomCode: 'EAST-KR', name: '가슴 너비 (완성 치수)', measurementMethod: '' },
      { ...initial, id: 'han-text', pomCode: 'EAST-SHARED', name: '肩幅（鎖骨下）', measurementMethod: '' },
    ];
    const config = createDefaultPdfConfigurationForPreset('measurement_grading_spec');
    config.sections = config.sections.filter((section) => section.sectionId === 'measurements');
    const snapshot = captureConsistentExportSource({
      project: { ...project, pointsOfMeasure: rows },
      revisions: [],
      submissions: [],
    });
    const japanese = await renderTechPackPdfDocument(snapshot, { ...config, eastAsianLocale: 'ja' });
    const parsed = await parsePdfBuffer(Buffer.from(japanese.pdfBytes));
    const sheet = parsed.sheets.find((item) => item.headers.some((header) => header.includes('Point of Measure')));
    assert.deepEqual(
      sheet?.rows.map((row) => [row.cells[0].rawValue, row.cells[1].rawValue]),
      rows.map((row) => [row.pomCode, row.name]),
    );
    const dictionaryEntries = async (bytes: Uint8Array, key: string) =>
      (await PDFDocument.load(bytes)).context.enumerateIndirectObjects().flatMap(([, object]) => {
        const value = object instanceof PDFDict ? object.get(PDFName.of(key)) : undefined;
        return value ? [value instanceof PDFHexString ? value.decodeText() : value.toString()] : [];
      });
    const fonts = (await dictionaryEntries(japanese.pdfBytes, 'BaseFont')).join('\n');
    assert.match(fonts, /NotoSansJP/);
    assert.match(fonts, /NotoSansKR/);
    assert.doesNotMatch(fonts, /NotoSansSC/);
    assert.deepEqual((await dictionaryEntries(japanese.pdfBytes, 'Lang')).sort(), ['en', 'ja', 'ja', 'ko']);
    const readingCopy = buildPdfReadingCopy(japanese.layoutModel, true, 'ja');
    assert.ok(readingCopy.includes('<span lang="ja">衿ぐり幅（仕上がり）</span>'));
    assert.ok(readingCopy.includes('<span lang="ko">가슴 너비 (완성 치수)</span>'));
    assert.ok(readingCopy.includes('<span lang="ja">肩幅（鎖骨下）</span>'));
    const defaultShapes = await renderTechPackPdfDocument(snapshot, config);
    assert.match((await dictionaryEntries(defaultShapes.pdfBytes, 'BaseFont')).join('\n'), /NotoSansSC/);
    assert.deepEqual((await dictionaryEntries(defaultShapes.pdfBytes, 'Lang')).sort(), ['en', 'ja', 'ko']);
  } finally {
    cleanup();
  }
});

test('Milestone 8.1 — PDF Validity, %PDF Header, Metadata, Outlines, Page Geometry (A4/Letter, Portrait/Landscape/Mixed) & 7 Built-in Presets', async () => {
  const { store, cleanup } = createTempStore('validity');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;

    // 1. Verify all 8 built-in presets exist and build valid configurations
    // (the original 7 plus the compact sample-room pack, added 29 Nov 2026 as the default).
    assert.equal(BUILT_IN_PDF_PRESETS.length, 8, 'Must provide 8 built-in PDF layout presets');
    assert.equal(BUILT_IN_PDF_PRESETS[0].presetId, 'compact_sample_room', 'The compact pack is the default');
    for (const preset of BUILT_IN_PDF_PRESETS) {
      const cfg = createDefaultPdfConfigurationForPreset(preset.presetId);
      assert.equal(cfg.presetId, preset.presetId);
    }

    // 2. Publish the default pack (compact sample-room pack, A4 + Mixed Auto-Landscape Matrices)
    const defaultCfg = await store.getProjectPdfConfiguration(actor, 'prj_dev_starter_01');
    const { rendered, auditRecord } = await store.publishProjectTechPackPdf(actor, 'prj_dev_starter_01', {
      sourceType: 'live_draft',
      configuration: defaultCfg,
      recordAuditEvent: true,
    });

    assert.ok(rendered.pdfBytes.byteLength > 2000, 'PDF buffer must be non-empty');
    assert.match(rendered.fileSha256Hex, /^[a-f0-9]{64}$/);
    assert.equal(auditRecord.resultStatus, 'succeeded');
    assert.equal(auditRecord.fileSha256Hex, rendered.fileSha256Hex);

    const qaDefault = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
    assert.equal(qaDefault.isValidPdf, true, `PDF must pass structural QA: ${qaDefault.errors.join('; ')}`);
    assert.equal(qaDefault.hasValidPdfHeader, true, 'Must start with %PDF- header');
    assert.equal(qaDefault.hasOutlinesCatalog, true, 'Must embed PDF Outlines catalog');
    assert.equal(qaDefault.pageCount, rendered.pageCount);
    assert.ok(qaDefault.pageCount >= 4, 'Full tech pack must span multiple structured pages');
    assert.ok(qaDefault.metadataTitle?.includes('RUN-DEV-101'));

    const taggedPdf = await PDFDocument.load(rendered.pdfBytes);
    assert.ok(taggedPdf.catalog.has(PDFName.of('StructTreeRoot')));
    assert.equal(taggedPdf.catalog.lookup(PDFName.of('Lang'), PDFHexString).decodeText(), 'en');
    const headerScopes = taggedPdf.context.enumerateIndirectObjects().flatMap(([, object]) => {
      if (!(object instanceof PDFDict) || object.get(PDFName.of('S')) !== PDFName.of('TH')) return [];
      return object.lookup(PDFName.of('A'), PDFDict).lookup(PDFName.of('Scope'), PDFName).decodeText();
    });
    assert.ok(headerScopes.includes('Column'), 'Table headings identify their columns in a reader');
    assert.ok(headerScopes.includes('Row'), 'Measurement and material codes identify the rows they describe');
    const tableNames = taggedPdf.context.enumerateIndirectObjects().flatMap(([, object]) => {
      if (!(object instanceof PDFDict) || object.get(PDFName.of('S')) !== PDFName.of('Table')) return [];
      return object.lookup(PDFName.of('A'), PDFDict).lookup(PDFName.of('Summary'), PDFHexString).decodeText();
    });
    assert.ok(tableNames.some((name) => name.startsWith('Measurement Specification Schedule')));

    // Verify mixed orientation: Cover page is A4 Portrait (595.28 x 841.89), POM/Grading matrix is A4 Landscape (841.89 x 595.28)
    const page1 = qaDefault.pagesGeometry[0];
    assert.equal(page1.orientation, 'portrait');
    assert.ok(Math.abs(page1.widthPt - 595.28) < 1);
    assert.ok(Math.abs(page1.heightPt - 841.89) < 1);
    assert.ok(
      qaDefault.pagesGeometry.some((p) => p.orientation === 'landscape' && Math.abs(p.widthPt - 841.89) < 1),
      'Mixed mode must render wide 5+ size matrices in A4 Landscape (841.89 x 595.28 pt)',
    );

    // Verify every page has running header/footer and Page X of Y numbering
    for (const p of qaDefault.pagesGeometry) {
      assert.ok(p.extractedCharacterCount > 30, `Page ${p.pageNumber} must not be blank`);
      assert.equal(
        p.hasExpectedPageNumberFooter,
        true,
        `Page ${p.pageNumber} must contain accurate "Page ${p.pageNumber} of ${qaDefault.pageCount}" footer`,
      );
    }

    // 3. Test US Letter + All Landscape mode
    const letterLandscapeCfg = createDefaultPdfConfigurationForPreset('measurement_grading_spec', {
      paperSize: 'LETTER',
      orientationMode: 'landscape',
    });
    const { rendered: letterRendered } = await store.publishProjectTechPackPdf(actor, 'prj_dev_starter_01', {
      sourceType: 'live_draft',
      configuration: letterLandscapeCfg,
      recordAuditEvent: true,
    });
    const qaLetter = await verifyGeneratedPdfBuffer(letterRendered.pdfBytes);
    assert.equal(qaLetter.isValidPdf, true);
    for (const p of qaLetter.pagesGeometry) {
      assert.equal(p.orientation, 'landscape');
      assert.ok(Math.abs(p.widthPt - 792) < 1, 'US Letter Landscape width must be 792 pt');
      assert.ok(Math.abs(p.heightPt - 612) < 1, 'US Letter Landscape height must be 612 pt');
    }
  } finally {
    cleanup();
  }
});

test('Milestone 8.2 — Section Inclusion/Exclusion, Custom Ordering, Config Persistence & Zero Project Mutation Guarantee', async () => {
  const { store, cleanup } = createTempStore('config');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const projectBefore = await store.getProjectById(actor, 'prj_dev_starter_01');

    // Create a custom configuration that includes only Cover, BOM, and Measurements (with BOM ordered before Measurements)
    const baseCfg = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack', {
      presetId: 'custom_configuration',
      brandingMode: 'customer_brand',
      customBrandName: 'ALPHA ATHLETICS LAB',
      confidentialityLabel: 'STRICTLY CONFIDENTIAL FACTORY SPEC',
    });

    const customizedSections = baseCfg.sections.map((sec) => {
      if (sec.sectionId === 'cover') return { ...sec, included: true, order: 0 };
      if (sec.sectionId === 'bom') return { ...sec, included: true, order: 1 };
      if (sec.sectionId === 'measurements') return { ...sec, included: true, order: 2 };
      return { ...sec, included: false, order: sec.order + 10 };
    });

    const savedCfg = await store.saveProjectPdfConfiguration(actor, 'prj_dev_starter_01', {
      ...baseCfg,
      sections: customizedSections,
    });
    assert.equal(savedCfg.customBrandName, 'ALPHA ATHLETICS LAB');

    const reloadedCfg = await store.getProjectPdfConfiguration(actor, 'prj_dev_starter_01');
    assert.equal(reloadedCfg.customBrandName, 'ALPHA ATHLETICS LAB');

    // Save a custom organization preset
    const customPreset = await store.savePdfLayoutPreset(actor, {
      name: 'Alpha Mill Costing Pack',
      description: 'Cover + BOM + Measurements only',
      scope: 'workspace',
      configuration: reloadedCfg,
    });
    assert.ok(customPreset.id.startsWith('pdfpre_'));

    const listedPresets = await store.listPdfLayoutPresets(actor);
    assert.ok(listedPresets.some((p) => p.id === customPreset.id));

    // Publish using saved config
    const { rendered } = await store.publishProjectTechPackPdf(actor, 'prj_dev_starter_01', {
      sourceType: 'live_draft',
      configuration: reloadedCfg,
    });

    const renderedSectionIds = rendered.layoutModel.sections.map((s) => s.sectionId);
    assert.deepEqual(renderedSectionIds, ['cover', 'bom', 'measurements']);

    const qa = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
    assert.ok(
      qa.fullExtractedText.includes('ALPHA ATHLETICS LAB'),
      'Custom brand header must appear in extracted PDF text',
    );

    // Verify zero mutation of project manufacturing data
    const projectAfter = await store.getProjectById(actor, 'prj_dev_starter_01');
    assert.equal(projectAfter.revisionNumber, projectBefore.revisionNumber);
    assert.deepEqual(projectAfter.pointsOfMeasure, projectBefore.pointsOfMeasure);
    assert.deepEqual(projectAfter.bomEntries, projectBefore.bomEntries);
  } finally {
    cleanup();
  }
});

test('Milestone 8.3 — Manufacturing Data Fidelity, Missing Value Policy (Never 0), Provenance Sanitization & Honest Approval Status', async () => {
  const { store, cleanup } = createTempStore('fidelity');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');

    // Add a POM with a null (MISSING) base value and one POM with import provenance containing a raw server path
    const nowIso = new Date().toISOString();
    const missingPom = {
      ...project.pointsOfMeasure[0],
      id: 'pom_missing_test',
      pomCode: 'POM-99',
      name: 'Unmeasured Hem Sweep',
      baseSizeValue: createMissingTraceableNumber(actor.userId, nowIso),
      gradedValues: {},
    };
    const importedPom = {
      ...project.pointsOfMeasure[0],
      id: 'pom_imported_test',
      pomCode: 'POM-88',
      name: 'Imported Raglan Sleeve',
      baseSizeValue: {
        ...createUserTraceableNumber(78.5, actor.userId, nowIso),
        importProvenance: {
          sourceAssetId: 'ast_import_123',
          fileName: '/tmp/secret-server-dir/factory_sheet.xlsx',
          mimeFormat: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          fileSha256Hex: 'a1b2c3d4e5f60123456789abcdef0123456789abcdef0123456789abcdef0123',
          importOperationId: 'imp_op_123',
          sourceWorksheet: 'SpecSheet',
          sourceCellOrRange: 'D14',
          originalExtractedValue: 78.5,
          normalizedValue: 78.5,
          userVerificationDecision: 'user_confirmed_mapping' as const,
          importedAt: nowIso,
          importedBy: actor.userId,
        },
      },
    };

    await store.updateProject(actor, {
      project: {
        ...project,
        pointsOfMeasure: [...project.pointsOfMeasure, missingPom, importedPom],
      },
      expectedRevision: project.revisionNumber,
      saveRevisionSnapshot: false,
    });

    const cfg = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack', {
      includeProvenanceIndicators: true,
    });
    const { rendered } = await store.publishProjectTechPackPdf(actor, 'prj_dev_starter_01', {
      sourceType: 'live_draft',
      configuration: cfg,
    });

    // 1. Verify honest status: working draft is NEVER labeled Approved
    assert.equal(rendered.layoutModel.documentStatusLabel, 'Draft');
    assert.equal(rendered.layoutModel.isDraftOrUnapproved, true);
    assert.ok(
      rendered.layoutModel.effectiveWatermarkText?.includes('NOT FACTORY APPROVED'),
      'Watermark must clearly indicate NOT FACTORY APPROVED',
    );

    // 2. Verify missing POM value is rendered as "MISSING (—)", NEVER "0" or "0.0"
    const measSection = rendered.layoutModel.sections.find((s) => s.sectionId === 'measurements');
    assert.ok(measSection, 'Measurements section must be present');

    let foundMissingPomRow = false;
    let foundImportedPomRow = false;
    for (const block of measSection.blocks) {
      if (block.kind === 'table') {
        for (const row of block.rows) {
          if (row.code === 'POM-99') {
            foundMissingPomRow = true;
            assert.ok(
              row.base.includes('MISSING'),
              `Missing base measurement must be formatted with MISSING indicator, got: ${row.base}`,
            );
            assert.ok(!/^0(\.0+)?\b/.test(row.base), 'Missing base value must never be converted to 0');
          }
          if (row.code === 'POM-88') {
            foundImportedPomRow = true;
            assert.ok(
              row.base.includes('78.5') && row.base.includes('in'),
              'POM base value must show exact measurement and dual unit conversion',
            );
            assert.ok(
              !row.provenance.includes('/tmp/secret-server-dir'),
              'Provenance column must sanitize internal server directory paths',
            );
            assert.ok(
              row.provenance.includes('factory_sheet.xlsx'),
              'Provenance column must retain clean source file basename',
            );
          }
        }
      }
    }
    assert.equal(foundMissingPomRow, true, 'POM-99 row must be present in Measurements table');
    assert.equal(foundImportedPomRow, true, 'POM-88 row must be present in Measurements table');

    // 3. Verify warning-based draft export policy: missing POM generated a readiness warning but did NOT block PDF export
    assert.ok(rendered.layoutModel.warnings.length > 0, 'Missing POM values must be disclosed in layoutModel.warnings');
  } finally {
    cleanup();
  }
});

test('Milestone 8.4 — Vector Drawing Fidelity, Callout Link Resolution & Broken-Link Detection Without Silent Reassignment', async () => {
  const { store, cleanup } = createTempStore('drawings');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');

    // Add a valid linked POM callout, a valid linked BOM callout, and a broken link callout
    const drw0 = project.drawings[0];
    const updatedDrawing = {
      ...drw0,
      vectorObjects: [],
      svgPayload: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620"><path d="M320 90 C350 70 400 70 410 65 L590 65 L680 90 Z" stroke="#1C1917" stroke-width="3"/><circle cx="500" cy="300" r="40" stroke="#9A3412"/><text x="390" y="160">Cut on fold</text></svg>`,
      annotations: [
        {
          id: 'ann_valid_pom',
          viewType: drw0.viewType,
          label: 'Chest Width Callout',
          annotationKind: 'callout_pom' as const,
          leaderStyle: 'elbow_arrow' as const,
          anchorX: 350,
          anchorY: 220,
          targetX: 420,
          targetY: 180,
          linkedPomId: project.pointsOfMeasure[0].id,
          notes: 'Measure 2.5cm below armhole',
        },
        {
          id: 'ann_valid_bom',
          viewType: drw0.viewType,
          label: 'Main Shell Callout',
          annotationKind: 'callout_bom' as const,
          leaderStyle: 'straight_arrow' as const,
          anchorX: 500,
          anchorY: 320,
          targetX: 560,
          targetY: 280,
          linkedBomId: project.bomEntries[0].id,
          notes: 'Primary interlock shell',
        },
        {
          id: 'ann_broken_pom',
          viewType: drw0.viewType,
          label: 'Deleted Pocket Callout',
          annotationKind: 'callout_pom' as const,
          leaderStyle: 'elbow_arrow' as const,
          anchorX: 600,
          anchorY: 410,
          targetX: 650,
          targetY: 390,
          linkedPomId: 'pom_deleted_nonexistent_id',
          notes: 'Stale link to deleted POM',
        },
      ],
    };

    await store.updateProject(actor, {
      project: {
        ...project,
        drawings: [updatedDrawing, ...project.drawings.slice(1)],
      },
      expectedRevision: project.revisionNumber,
      saveRevisionSnapshot: false,
    });

    const cfg = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
    const { rendered } = await store.publishProjectTechPackPdf(actor, 'prj_dev_starter_01', {
      sourceType: 'live_draft',
      configuration: cfg,
    });

    const drawingSec = rendered.layoutModel.sections.find((s) => s.sectionId === 'drawings');
    assert.ok(drawingSec, 'Drawings section must be rendered');

    const firstPanel = drawingSec.blocks.find((b) => b.kind === 'drawing_panel');
    assert.ok(firstPanel && firstPanel.kind === 'drawing_panel');

    const legends = firstPanel.drawing.calloutLegends;
    assert.equal(legends.length, 3);
    async function readDrawingMetadata(bytes: Uint8Array) {
      const pdf = await PDFDocument.load(bytes);
      const tags = pdf.context
        .enumerateIndirectObjects()
        .flatMap(([, object]) =>
          object instanceof PDFDict && object.get(PDFName.of('Type')) === PDFName.of('StructElem') ? [object] : [],
        );
      const description = tags
        .filter((tag) => tag.get(PDFName.of('S')) === PDFName.of('Figure'))
        .map((tag) => tag.lookup(PDFName.of('Alt'), PDFHexString).decodeText())
        .find((text) => text.includes('3 numbered notes follow the drawing'));
      return { description, hasCaption: tags.some((tag) => tag.get(PDFName.of('S')) === PDFName.of('Caption')) };
    }
    const { description, hasCaption } = await readDrawingMetadata(rendered.pdfBytes);
    assert.ok(description, 'The drawing description points to the numbered notes');
    assert.match(description, /See the measurement table/);
    assert.doesNotMatch(description, /Cut on fold/, 'Readers can read the caption without hearing the label twice');
    assert.ok(hasCaption, 'Drawing labels have their own caption in the reading order');
    const { rendered: drawingOnly } = await store.publishProjectTechPackPdf(actor, 'prj_dev_starter_01', {
      sourceType: 'live_draft',
      configuration: { ...cfg, sections: cfg.sections.filter((section) => section.sectionId !== 'measurements') },
    });
    assert.ok(!drawingOnly.layoutModel.sections.some((section) => section.sectionId === 'measurements'));
    const { description: drawingOnlyDescription, hasCaption: drawingOnlyHasCaption } = await readDrawingMetadata(
      drawingOnly.pdfBytes,
    );
    assert.ok(drawingOnlyDescription && drawingOnlyHasCaption);
    assert.doesNotMatch(drawingOnlyDescription, /See the measurement table/);
    assert.equal(legends[0].isBrokenLink, false);
    assert.equal(legends[0].resolvedCode, project.pointsOfMeasure[0].pomCode);
    assert.equal(legends[1].isBrokenLink, false);
    assert.equal(legends[1].resolvedCode, project.bomEntries[0].partCode);

    // Broken link must be flagged as broken and NEVER silently reassigned
    assert.equal(legends[2].isBrokenLink, true);
    assert.equal(legends[2].resolvedCode, 'UNRESOLVED-POM');

    assert.ok(
      rendered.layoutModel.brokenCalloutLinks.length >= 1,
      'Broken callout links must surface in layoutModel.brokenCalloutLinks',
    );

    const qa = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
    assert.equal(qa.isValidPdf, true);
    assert.match(qa.fullExtractedText, /Drawing labels · Cut on fold/);
    assert.match(qa.fullExtractedText, /Measure 2\.5cm below armhole/);
    assert.match(qa.fullExtractedText, /Primary interlock shell/);
    assert.match(qa.fullExtractedText, /Stale link to deleted POM/);
    assert.match(qa.fullExtractedText, /Base size measurement missing/);
    const readBack = await parsePdfBuffer(Buffer.from(rendered.pdfBytes));
    const notesTable = readBack.sheets.find(
      (sheet) => sheet.sheetName.includes('Callout Legend') && sheet.rows.length === 3,
    );
    assert.ok(notesTable);
    assert.match(notesTable.rows[0].cells[4].rawValue, /Measure 2\.5cm below armhole/);
    assert.match(notesTable.rows[2].cells[4].rawValue, /Stale link to deleted POM/);

    const splitCoverConfig = { ...cfg, coverLayoutStyle: 'split_visual' as const };
    const { rendered: withDrawings } = await store.publishProjectTechPackPdf(actor, project.id, {
      sourceType: 'live_draft',
      configuration: splitCoverConfig,
    });
    const { rendered: coverWithoutDrawings } = await store.publishProjectTechPackPdf(actor, project.id, {
      sourceType: 'live_draft',
      configuration: {
        ...splitCoverConfig,
        sections: cfg.sections.filter((section) => section.sectionId !== 'drawings'),
      },
    });
    const coverNotes = (layout: typeof rendered.layoutModel) =>
      layout.sections
        .find((section) => section.sectionId === 'cover')
        ?.blocks.find((block) => block.kind === 'table' && block.tableTitle.startsWith('Callout Legend'));
    assert.equal(
      coverNotes(withDrawings.layoutModel),
      undefined,
      'The cover points to the single notes table in the Drawings section',
    );
    const inlineNotes = coverNotes(coverWithoutDrawings.layoutModel);
    assert.ok(inlineNotes?.kind === 'table');
    assert.deepEqual(
      inlineNotes.rows.map((row) => row.pin),
      ['#1', '#2', '#3'],
    );
    const coverPdf = await verifyGeneratedPdfBuffer(withDrawings.pdfBytes);
    assert.match(coverPdf.fullExtractedText, /Find the numbered notes in Technical Flat Drawings & Callout Legends/);
  } finally {
    cleanup();
  }
});

test('Milestone 8.5 — 6 Representative Product Archetypes & High-Complexity Stress Benchmark (210 POMs × 10 Sizes, 65 BOMs, 45 Seams)', async () => {
  const { store, cleanup } = createTempStore('archetypes-stress');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const defaultCfg = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');

    // 1. Instantiate and publish across 6 representative product families
    const availableTemplates = await store.listTemplates(actor, {});
    const families = ['tops', 'hoodies_fleece', 'outerwear', 'bottoms', 'headwear', 'bags_packs'];
    for (const fam of families) {
      const tpl = availableTemplates.find((t) => t.familyId === fam) || availableTemplates[0];
      assert.ok(tpl, `Must find template for family ${fam}`);
      const inst = await store.instantiateProjectFromTemplate(actor, {
        templateId: tpl.id,
        styleCode: `RUN-ARCH-${fam.slice(0, 4).toUpperCase()}`,
        styleName: `Archetype Spec ${fam}`,
      });
      const { rendered } = await store.publishProjectTechPackPdf(actor, inst.id, {
        sourceType: 'live_draft',
        configuration: defaultCfg,
      });
      const qa = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
      assert.equal(qa.isValidPdf, true, `Archetype ${fam} PDF must be valid: ${qa.errors.join('; ')}`);
      assert.ok(qa.pageCount >= 2);
      store.resetPdfExportRateLimit(actor.userId);
    }

    // 2. High-Complexity Stress Benchmark: 10 sizes (triggers horizontal size partitioning), 210 POMs, 65 BOM rows, 45 construction rows
    const baseProject = await store.getProjectById(actor, 'prj_dev_starter_01');
    const nowIso = new Date().toISOString();
    const tenSizes = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL'].map((code, idx) => ({
      id: `sz_stress_${code}`,
      code,
      label: code,
      sortOrder: idx,
      isBaseSize: code === 'M',
    }));

    const sizeChunks = partitionSizeColumns(tenSizes, 6);
    assert.equal(sizeChunks.length, 2);
    assert.equal(sizeChunks[0].length, 6);
    assert.equal(sizeChunks[1].length, 4);

    const stressPoms = Array.from({ length: 210 }, (_, idx) => {
      const seq = idx + 1;
      const gradedValues: Record<string, ReturnType<typeof createUserTraceableNumber>> = {};
      for (const sz of tenSizes) {
        gradedValues[sz.code] = createUserTraceableNumber(50 + idx * 0.2, actor.userId, nowIso);
      }
      return {
        ...baseProject.pointsOfMeasure[0],
        id: `pom_stress_${seq}`,
        pomCode: `POM-${String(seq).padStart(3, '0')}`,
        name: `Precision Measurement Point #${seq} (Stress Verification)`,
        baseSizeValue: createUserTraceableNumber(54.5, actor.userId, nowIso),
        gradedValues,
      };
    });

    const stressBoms = Array.from({ length: 65 }, (_, idx) => {
      const seq = idx + 1;
      return {
        ...baseProject.bomEntries[0],
        id: `bom_stress_${seq}`,
        partCode: `BOM-${String(seq).padStart(3, '0')}`,
        componentName: `High-Performance Component #${seq}`,
        composition: createUserTraceableString('82% Recycled Polyester / 18% Elastane', actor.userId, nowIso),
      };
    });

    const stressCons = Array.from({ length: 45 }, (_, idx) => {
      const seq = idx + 1;
      return {
        ...baseProject.constructionSpecs[0],
        id: `con_stress_${seq}`,
        operationCode: `OP-${String(seq).padStart(3, '0')}`,
        areaOrSeam: `Critical Structural Seam #${seq}`,
      };
    });

    const stressProject = {
      ...baseProject,
      sizeSystem: {
        ...baseProject.sizeSystem,
        sizes: tenSizes,
      },
      pointsOfMeasure: stressPoms,
      bomEntries: stressBoms,
      constructionSpecs: stressCons,
    };

    const startMs = Date.now();
    const snapshot = captureConsistentExportSource({
      project: stressProject,
      revisions: [],
      submissions: [],
      sourceType: 'live_draft',
    });
    const renderedStress = await renderTechPackPdfDocument(snapshot, defaultCfg, actor.displayName);
    const elapsedMs = Date.now() - startMs;

    assert.ok(elapsedMs < 15000, `High-complexity stress PDF generation must complete quickly (took ${elapsedMs}ms)`);
    const qaStress = await verifyGeneratedPdfBuffer(renderedStress.pdfBytes);
    assert.equal(qaStress.isValidPdf, true);
    assert.ok(
      qaStress.pageCount >= 18,
      '210 POMs across 10 sizes + 65 BOMs + 45 seams must paginate cleanly across 18+ pages',
    );
  } finally {
    cleanup();
  }
});

test('Milestone 8.6 — Security, RBAC, Tenant Isolation, Snapshot-Only Staff Access & Export Rate Limiting', async () => {
  const { store, tmpDir, cleanup } = createTempStore('security');
  try {
    const workflowService = new SubmissionWorkflowService(
      store,
      new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      new AccountSessionService(store.driver),
    );
    const customerAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const customerBeta = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staffReviewer = DEV_FIXTURE_IDENTITIES.run_staff;
    const defaultCfg = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');

    // 1. Cross-tenant Customer B cannot read or export Customer A's project PDF
    await assert.rejects(
      async () => {
        await store.publishProjectTechPackPdf(customerBeta, 'prj_dev_starter_01', {
          sourceType: 'live_draft',
          configuration: defaultCfg,
        });
      },
      (err: unknown) => err instanceof AuthorizationError,
    );

    await assert.rejects(
      async () => {
        await store.getProjectPdfConfiguration(customerBeta, 'prj_dev_starter_01');
      },
      (err: unknown) => err instanceof AuthorizationError,
    );

    // 2. Staff Reviewer CANNOT export Customer A's unsubmitted working draft
    await assert.rejects(
      async () => {
        await store.publishProjectTechPackPdf(staffReviewer, 'prj_dev_starter_01', {
          sourceType: 'live_draft',
          configuration: defaultCfg,
        });
      },
      (err: unknown) => err instanceof AuthorizationError,
    );

    // 3. Customer A submits an immutable snapshot to RUN APPAREL
    const submitRes = await workflowService.createSubmission(customerAlpha, 'prj_dev_starter_01', {
      customerNotes: 'Submitting Rev 1 for RUN APPAREL factory review',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    assert.ok(submitRes.submission.id);

    // 4. Customer A subsequently modifies the live working draft with private unsubmitted edits
    const liveDraft = await store.getProjectById(customerAlpha, 'prj_dev_starter_01');
    await store.updateProject(customerAlpha, {
      project: {
        ...liveDraft,
        style: {
          ...liveDraft.style,
          styleName: 'PRIVATE UNSUBMITTED CUSTOMER DRAFT EDIT 999',
        },
      },
      expectedRevision: liveDraft.revisionNumber,
      saveRevisionSnapshot: false,
    });

    // 5. Staff Reviewer exports the project PDF -> MUST succeed from the submitted snapshot and NEVER leak the subsequent unsubmitted draft edit
    const { rendered: staffRendered, auditRecord: staffAudit } = await store.publishProjectTechPackPdf(
      staffReviewer,
      'prj_dev_starter_01',
      {
        sourceType: 'live_draft',
        configuration: defaultCfg,
      },
    );
    assert.equal(staffAudit.sourceType, 'submitted_snapshot');
    assert.ok(
      !staffRendered.layoutModel.styleName.includes('PRIVATE UNSUBMITTED CUSTOMER DRAFT EDIT 999'),
      'Staff export must never leak unsubmitted live draft edits',
    );

    const qaStaff = await verifyGeneratedPdfBuffer(staffRendered.pdfBytes);
    assert.ok(
      !qaStaff.fullExtractedText.includes('PRIVATE UNSUBMITTED CUSTOMER DRAFT EDIT 999'),
      'Extracted PDF text for staff must not contain unsubmitted live customer edits',
    );

    // 6. Rate limiting: >20 rapid exports in 60s window must throw RateLimitError
    await assert.rejects(
      async () => {
        for (let i = 0; i < 25; i++) {
          await store.publishProjectTechPackPdf(customerAlpha, 'prj_dev_starter_01', {
            sourceType: 'live_draft',
            configuration: defaultCfg,
          });
        }
      },
      (err: unknown) => err instanceof RateLimitError,
    );
  } finally {
    cleanup();
  }
});

test('Milestone 8.7 — Malicious SVG Neutralization (<script>, on*, <!ENTITY>, <foreignObject>) & Full SVG Vector Primitives', async () => {
  const { store, cleanup } = createTempStore('svg-sec');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');

    const hostileSvg = `<!DOCTYPE svg [<!ENTITY xxe "evil">]>
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620" onload="alert('xss')">
        <script>alert('pwned')</script>
        <foreignObject x="10" y="10" width="100" height="40"><div>html</div></foreignObject>
        <filter id="blur1"><feGaussianBlur stdDeviation="4" /></filter>
        <path d="M 100 100 L 400 100 L 400 400 Z" stroke="#1C1917" stroke-width="2" />
        <circle cx="250" cy="250" r="30" stroke="#9A3412" />
        <ellipse cx="600" cy="250" rx="50" ry="25" stroke="#15803D" />
        <polygon points="700,100 800,150 760,260 680,220" stroke="#1C1917" />
        <text x="150" y="90" font-size="14">CENTER FRONT ZIP</text>
      </svg>`;

    const customDrawing = {
      ...project.drawings[0],
      id: 'drw_hostile_svg_test',
      title: 'Hostile SVG Sanitization Verification Flat',
      vectorObjects: [],
      svgPayload: hostileSvg,
    };

    const resolved = resolveDrawingForPdf(customDrawing, project);
    assert.ok(
      resolved.vectorPrimitives.length >= 5,
      `Expected path, circle, ellipse, polygon, and text primitives extracted (got ${resolved.vectorPrimitives.length})`,
    );
    assert.ok(
      resolved.vectorPrimitives.some((p) => p.kind === 'ellipse'),
      'Circle & ellipse primitives must be extracted',
    );
    assert.ok(
      resolved.vectorPrimitives.some((p) => p.kind === 'polygon'),
      'Polygon primitive must be extracted',
    );
    assert.ok(
      resolved.vectorPrimitives.some((p) => p.kind === 'text' && p.textValue === 'CENTER FRONT ZIP'),
      'Safe SVG <text> label must be extracted',
    );
    assert.ok(
      resolved.unsupportedRasterOrFilterConstructs.some((c) => c.includes('<script>')),
      'Must disclose neutralized <script> element',
    );
    assert.ok(
      resolved.unsupportedRasterOrFilterConstructs.some((c) => c.includes('<!DOCTYPE>')),
      'Must disclose neutralized XML DOCTYPE/ENTITY declaration',
    );

    const snap = captureConsistentExportSource({
      project: { ...project, drawings: [customDrawing] },
      revisions: [],
      submissions: [],
      sourceType: 'live_draft',
    });
    const rendered = await renderTechPackPdfDocument(
      snap,
      createDefaultPdfConfigurationForPreset('condensed_factory_review'),
      actor.displayName,
    );
    const qa = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
    assert.equal(qa.isValidPdf, true);
    assert.ok(!qa.fullExtractedText.includes('pwned'));
    assert.ok(qa.fullExtractedText.replace(/\s+/g, ' ').includes('CENTER FRONT ZIP'));
  } finally {
    cleanup();
  }
});

test('Milestone 8.8 — Imperial Fractional Inches, Manual Override Flags ([M]), Cross-POM Formulas & 12-Size Partitioning', async () => {
  const { store, cleanup } = createTempStore('imperial-12sizes');
  try {
    assert.equal(formatImperialFractionDisplay(20.5), '20 1/2"');
    assert.equal(formatImperialFractionDisplay(0.375), '3/8"');
    assert.equal(formatImperialFractionDisplay(14.0), '14"');

    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const twelveSizes = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL', '7XL'].map(
      (code, idx) => ({
        id: `sz_imp_${idx}`,
        code,
        label: code,
        sortOrder: idx,
        isBaseSize: code === 'M',
        applicable: true,
      }),
    );

    const imperialPom = {
      ...project.pointsOfMeasure[0],
      id: 'pom_imp_01',
      pomCode: 'IMP-CHEST',
      name: 'Half Chest Width (Imperial)',
      unit: 'in' as const,
      baseSizeValue: createUserTraceableNumber(20.5, actor.userId),
      gradedValues: Object.fromEntries(
        twelveSizes.map((s, i) => [s.code, createUserTraceableNumber(17.5 + i * 1.0, actor.userId)]),
      ),
      manualSizeOverrides: { XL: true },
    };

    const mutated = {
      ...project,
      baseMeasurementUnit: 'in' as const,
      sizeSystem: { ...project.sizeSystem, sizes: twelveSizes },
      pointsOfMeasure: [imperialPom],
    };

    const parts = partitionSizeColumns(twelveSizes, 10);
    assert.equal(parts.length, 2, '12 sizes in landscape (max 10/partition) must produce 2 horizontal partitions');
    assert.equal(parts[0].length + parts[1].length, 12, 'Zero sizes may be dropped');

    const snap = captureConsistentExportSource({
      project: mutated,
      revisions: [],
      submissions: [],
      sourceType: 'live_draft',
    });
    const rendered = await renderTechPackPdfDocument(
      snap,
      createDefaultPdfConfigurationForPreset('measurement_grading_spec'),
      actor.displayName,
    );
    const qa = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
    assert.equal(qa.isValidPdf, true);
    assert.ok(
      qa.fullExtractedText.includes('20.50 in [20 1/2"]'),
      'Imperial base must display fractional inch reference',
    );
    assert.ok(qa.fullExtractedText.includes('[M]'), 'Manual size override must be marked [M]');
    assert.ok(qa.fullExtractedText.includes('7XL'), 'Last size in partition 2 must appear in extracted PDF text');
    assert.ok(qa.fullExtractedText.includes('Horizontal Size Partition 2 of 2'));
  } finally {
    cleanup();
  }
});

test('Milestone 8.9 — Cover Layout Styles (Dossier / Minimal / Split Visual), Exact Pass-2 TOC Page Numbers & Tall Row Pagination', async () => {
  const { store, cleanup } = createTempStore('cover-toc-tallrow');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');

    // Add an extraordinarily long construction workmanship note (~2500 chars) to test tall-row pagination splitting
    const longParagraph = Array.from(
      { length: 45 },
      (_, i) =>
        `Step ${i + 1}: Maintain 12 SPI ISO 607 flatlock seam tension with 0.8mm needle spacing and verify stretch recovery without seam grinning.`,
    ).join(' ');

    const projectWithLongNote = {
      ...project,
      constructionSpecs: [
        ...project.constructionSpecs,
        {
          id: 'con_tall_row_test',
          operationCode: 'OP-TALL-99',
          areaOrSeam: 'Full-Length Gusset Assembly',
          description: longParagraph,
          stitchTypeIsoCode: 'ISO 607',
          seamType: 'Flatlock',
          seamAllowance: createUserTraceableString('6mm', actor.userId),
          stitchesPerInchOrCm: createUserTraceableString('12 SPI', actor.userId),
          edgeFinish: 'Flatlock trimmed cleanly',
          reinforcementDetail: 'Bar-tack at gusset intersection',
          workmanshipNote: 'Verify stretch recovery without seam grinning.',
          standardReferenceNote: 'ISO 4915:1991 Class 607 reference',
          verificationStatus: 'customer_checked' as const,
        },
      ],
    };

    const snap = captureConsistentExportSource({
      project: projectWithLongNote,
      revisions: [],
      submissions: [],
      sourceType: 'live_draft',
    });

    for (const style of ['dossier_grid', 'minimal_technical', 'split_visual'] as const) {
      const cfg = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack', {
        coverLayoutStyle: style,
        includeTableOfContents: true,
        optionalDocumentNotes: 'Sample Room Priority: Verify reflective tape adhesion after 5 wash cycles.',
      });
      const rendered = await renderTechPackPdfDocument(snap, cfg, actor.displayName);
      const qa = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
      assert.equal(qa.isValidPdf, true, `Cover layout ${style} must generate valid PDF`);
      assert.ok(
        !qa.fullExtractedText.includes('__TOC_PAGE_'),
        'All TOC page tokens must be stamped with actual page numbers',
      );
      assert.ok(qa.fullExtractedText.includes('p. 1'), 'TOC must include stamped page numbers (e.g. p. 1)');
      assert.ok(qa.fullExtractedText.includes('OP-TALL-99'), 'Tall row op code must render cleanly');
      assert.ok(qa.fullExtractedText.includes('Step 45:'), 'Tail end of extraordinarily tall row must not be clipped');
      assert.ok(qa.fullExtractedText.includes('Sample Room Priority'));
    }
  } finally {
    cleanup();
  }
});

test('Milestone 8.10 — Authorized PNG Brand Logo Embedding, Cross-Tenant Logo Rejection, Invalid Config Rejection & Zero Source Mutation', async () => {
  const { store, cleanup } = createTempStore('logo-and-integrity');
  const tmpR2 = fs.mkdtempSync(path.join(os.tmpdir(), 'run-tp-m8-r2-'));
  try {
    const r2 = new EphemeralFilesystemR2Driver(tmpR2);
    const assetSvc = new ProjectAssetStorageService(store.driver, r2, store);
    const customerAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const customerBeta = DEV_FIXTURE_IDENTITIES.customer_beta;

    // Minimal valid 1x1 PNG binary
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    const beforeProjectJson = JSON.stringify(await store.getProjectById(customerAlpha, 'prj_dev_starter_01'));

    // 1. Upload authorized PNG logo to Customer Alpha's project
    const alphaLogo = await assetSvc.uploadProjectAsset(customerAlpha, {
      projectId: 'prj_dev_starter_01',
      fileName: 'alpha-brand-mark.png',
      mimeType: 'image/png',
      assetCategory: 'reference_image',
      contentBase64OrUtf8: tinyPngBase64,
      encoding: 'base64',
      isSubmissionShared: false,
    });

    // 2. Customer Beta creates a project and uploads their own private logo
    const betaProj = await store.createProject(customerBeta, {
      styleCode: 'BETA-LOGO-01',
      styleName: 'Beta Private Jersey',
      categoryId: 'training_apparel',
    });
    const betaLogo = await assetSvc.uploadProjectAsset(customerBeta, {
      projectId: betaProj.id,
      fileName: 'beta-secret-logo.png',
      mimeType: 'image/png',
      assetCategory: 'reference_image',
      contentBase64OrUtf8: tinyPngBase64,
      encoding: 'base64',
      isSubmissionShared: false,
    });

    // 3. Customer Alpha exports with their own authorized PNG logo -> MUST SUCCEED & embed PNG
    const cfgWithAlphaLogo = createDefaultPdfConfigurationForPreset('condensed_factory_review', {
      brandingMode: 'customer_brand',
      customBrandName: 'Alpha Athletics',
      customerLogoAssetId: alphaLogo.id,
    });
    const { rendered: logoRendered } = await store.publishProjectTechPackPdf(
      customerAlpha,
      'prj_dev_starter_01',
      { sourceType: 'live_draft', configuration: cfgWithAlphaLogo },
      async (key) => (await r2.get(key))?.body ?? null,
    );
    const qaLogo = await verifyGeneratedPdfBuffer(logoRendered.pdfBytes);
    assert.equal(qaLogo.isValidPdf, true);
    assert.ok(qaLogo.fullExtractedText.includes('Authorized Brand Mark'));
    assert.ok(qaLogo.fullExtractedText.includes('alpha-brand-mark.png'));

    // 4. Customer Alpha tries to reference Customer Beta's logo asset -> MUST REJECT with AuthorizationError
    const cfgWithBetaLogo = createDefaultPdfConfigurationForPreset('condensed_factory_review', {
      brandingMode: 'customer_brand',
      customerLogoAssetId: betaLogo.id,
    });
    await assert.rejects(
      async () => {
        await store.publishProjectTechPackPdf(customerAlpha, 'prj_dev_starter_01', {
          sourceType: 'live_draft',
          configuration: cfgWithBetaLogo,
        });
      },
      (err: unknown) => err instanceof AuthorizationError,
    );

    // 5. Suspended actor cannot export PDFs
    await assert.rejects(
      async () => {
        await store.publishProjectTechPackPdf({ ...customerAlpha, accountStatus: 'suspended' }, 'prj_dev_starter_01', {
          sourceType: 'live_draft',
          configuration: cfgWithAlphaLogo,
        });
      },
      (err: unknown) => err instanceof AuthorizationError,
    );

    // 6. Invalid PDF configuration payload must fail Zod validation cleanly
    assert.throws(() => {
      PdfDocumentConfigurationSchema.parse({
        paperSize: 'TABLOID_INVALID',
        sections: [],
      });
    });

    // 7. Zero mutation of source project after all PDF exports & config operations
    const afterProjectJson = JSON.stringify(await store.getProjectById(customerAlpha, 'prj_dev_starter_01'));
    assert.equal(
      afterProjectJson,
      beforeProjectJson,
      'PDF publishing must never mutate source manufacturing project records',
    );
  } finally {
    cleanup();
    fs.rmSync(tmpR2, { recursive: true, force: true });
  }
});

test('Milestone 8.11 — Metadata-Only Historical Snapshot Capture, Fail-Closed Guards & History Table Parity', async () => {
  const { store, cleanup } = createTempStore('metadata-only-capture');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const baseProject = await store.getProjectById(actor, 'prj_dev_starter_01');
    const rev1Project = {
      ...baseProject,
      revisionNumber: 1,
      revisionLabel: 'Rev 1.0',
      style: { ...baseProject.style, styleName: 'Rev 1 Historical Style' },
    };
    const rev2Project = {
      ...baseProject,
      revisionNumber: 2,
      revisionLabel: 'Rev 2.0',
      style: { ...baseProject.style, styleName: 'Rev 2 Submitted Style' },
    };
    const liveDraftProject = {
      ...baseProject,
      revisionNumber: 3,
      revisionLabel: 'Rev 3.0',
      style: { ...baseProject.style, styleName: 'Rev 3 Private Working Draft' },
    };

    const fullRevisions = [
      {
        id: 'rev_2',
        projectId: baseProject.id,
        organizationId: baseProject.organizationId,
        revisionNumber: 2,
        revisionLabel: 'Rev 2.0',
        revisionNotes: 'Submitted revision notes',
        createdByUserId: actor.userId,
        createdAt: '2026-10-02T10:00:00.000Z',
        snapshotJson: JSON.stringify(rev2Project),
      },
      {
        id: 'rev_1',
        projectId: baseProject.id,
        organizationId: baseProject.organizationId,
        revisionNumber: 1,
        revisionLabel: 'Rev 1.0',
        revisionNotes: 'Initial revision notes',
        createdByUserId: actor.userId,
        createdAt: '2026-10-01T10:00:00.000Z',
        snapshotJson: JSON.stringify(rev1Project),
      },
    ];

    const feedbackEntry = {
      id: 'fb_1',
      submissionId: 'sub_1',
      projectRevision: 2,
      reviewerUserId: 'usr_staff_1',
      reviewerName: 'Staff Reviewer',
      decision: 'accepted' as const,
      summaryNotes: 'Approved for sample room',
      createdAt: '2026-10-02T12:00:00.000Z',
    };

    const fullSubmissions = [
      {
        id: 'sub_1',
        projectId: baseProject.id,
        submittedRevision: 2,
        submittedByUserId: actor.userId,
        submittedByName: actor.displayName,
        submittedAt: '2026-10-02T11:00:00.000Z',
        customerNotes: 'Please review Rev 2',
        reviewStatus: 'accepted' as const,
        immutablePayloadJson: JSON.stringify(rev2Project),
        feedbackEntries: [feedbackEntry],
      },
    ];

    // 1. live_draft omits snapshotJson & immutablePayloadJson from captured metadata and shallow-clones feedbackEntries
    const liveCaptured = captureConsistentExportSource({
      project: liveDraftProject,
      revisions: fullRevisions,
      submissions: fullSubmissions,
      sourceType: 'live_draft',
    });
    assert.equal(liveCaptured.project.style.styleName, 'Rev 3 Private Working Draft');
    assert.equal(liveCaptured.revisions.length, 2);
    assert.equal(liveCaptured.submissions.length, 1);
    for (const r of liveCaptured.revisions) {
      assert.equal('snapshotJson' in r, false, 'Captured revision metadata must omit snapshotJson');
    }
    for (const s of liveCaptured.submissions) {
      assert.equal('immutablePayloadJson' in s, false, 'Captured submission metadata must omit immutablePayloadJson');
    }
    // Mutating caller feedbackEntries after capture must not mutate captured snapshot
    fullSubmissions[0].feedbackEntries[0].summaryNotes = 'MUTATED AFTER CAPTURE';
    assert.equal(liveCaptured.submissions[0].feedbackEntries[0].summaryNotes, 'Approved for sample room');
    fullSubmissions[0].feedbackEntries[0].summaryNotes = 'Approved for sample room';

    // 2. revision_snapshot resolves only target payload even when non-target records omit payload JSON
    const metadataOnlyRevsWithTarget = [
      {
        id: 'rev_2',
        projectId: baseProject.id,
        organizationId: baseProject.organizationId,
        revisionNumber: 2,
        revisionLabel: 'Rev 2.0',
        revisionNotes: 'Submitted revision notes',
        createdByUserId: actor.userId,
        createdAt: '2026-10-02T10:00:00.000Z',
      },
      {
        id: 'rev_1',
        projectId: baseProject.id,
        organizationId: baseProject.organizationId,
        revisionNumber: 1,
        revisionLabel: 'Rev 1.0',
        revisionNotes: 'Initial revision notes',
        createdByUserId: actor.userId,
        createdAt: '2026-10-01T10:00:00.000Z',
        snapshotJson: JSON.stringify(rev1Project),
      },
    ];
    const revCaptured = captureConsistentExportSource({
      project: liveDraftProject,
      revisions: metadataOnlyRevsWithTarget,
      submissions: fullSubmissions.map(({ immutablePayloadJson: _omit, ...meta }) => meta),
      sourceType: 'revision_snapshot',
      sourceReferenceId: 'rev_1',
    });
    assert.equal(revCaptured.sourceReferenceId, 'rev_1');
    assert.equal(revCaptured.project.style.styleName, 'Rev 1 Historical Style');

    // 3. Fail-closed: missing target payload with useProvidedProject=false MUST throw (never leak params.project)
    assert.throws(
      () =>
        captureConsistentExportSource({
          project: liveDraftProject,
          revisions: fullRevisions.map(({ snapshotJson: _omit, ...meta }) => meta),
          submissions: [],
          sourceType: 'revision_snapshot',
          sourceReferenceId: 'rev_2',
        }),
      /missing its snapshot payload/,
    );
    assert.throws(
      () =>
        captureConsistentExportSource({
          project: liveDraftProject,
          revisions: [],
          submissions: fullSubmissions.map(({ immutablePayloadJson: _omit, ...meta }) => meta),
          sourceType: 'submitted_snapshot',
          sourceReferenceId: 'sub_1',
        }),
      /missing its immutable payload/,
    );

    // 4. useProvidedProject=true uses provided project with deep-clone isolation and omits payload requirement
    const mutableTarget = structuredClone(rev2Project);
    const providedCaptured = captureConsistentExportSource({
      project: mutableTarget,
      revisions: fullRevisions.map(({ snapshotJson: _omit, ...meta }) => meta),
      submissions: fullSubmissions.map(({ immutablePayloadJson: _omit, ...meta }) => meta),
      sourceType: 'submitted_snapshot',
      sourceReferenceId: 'sub_1',
      useProvidedProject: true,
    });
    mutableTarget.style.styleName = 'MUTATED CALLER PROJECT';
    assert.equal(providedCaptured.project.style.styleName, 'Rev 2 Submitted Style');
    assert.equal(providedCaptured.sourceReferenceId, 'sub_1');

    // 5. History table parity between full-payload records and metadata-only records
    const config = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
    const fullSubCaptured = captureConsistentExportSource({
      project: liveDraftProject,
      revisions: fullRevisions,
      submissions: fullSubmissions,
      sourceType: 'submitted_snapshot',
      sourceReferenceId: 'sub_1',
    });
    fullSubCaptured.capturedAt = '2026-10-02T12:00:00.000Z';
    providedCaptured.capturedAt = '2026-10-02T12:00:00.000Z';

    const fullLayout = buildTypedDocumentLayoutModel(fullSubCaptured, config, actor.displayName);
    const metaLayout = buildTypedDocumentLayoutModel(providedCaptured, config, actor.displayName);
    const fullRevSection = fullLayout.sections.find((s) => s.sectionId === 'revisions');
    const metaRevSection = metaLayout.sections.find((s) => s.sectionId === 'revisions');
    assert.ok(fullRevSection && metaRevSection, 'Revisions section must be rendered');
    assert.deepEqual(metaRevSection, fullRevSection, 'History tables must be identical for metadata-only inputs');
  } finally {
    cleanup();
  }
});

test('Milestone 8.12 — Repository Single-Target Payload Loading, listRevisionMetadata & Staff Snapshot Boundary', async () => {
  const { store, tmpDir, cleanup } = createTempStore('repo-single-target');
  try {
    const workflowService = new SubmissionWorkflowService(
      store,
      new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      new AccountSessionService(store.driver),
    );
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const factory = {
      userId: 'usr_factory_meta_test',
      displayName: 'Factory QA',
      email: 'qa@factory.test',
      role: 'factory' as const,
      organizationId: 'org_factory_meta_test',
      organizationName: 'Factory Meta Test',
      isDevelopmentFixture: true,
      accountStatus: 'active' as const,
    };

    const created = await store.createProject(customer, {
      styleCode: 'META-OPT-01',
      styleName: 'Rev 1 Initial Jacket',
      categoryId: 'jackets_outerwear',
    });

    const rev2 = await store.updateProject(customer, {
      project: {
        ...created,
        style: { ...created.style, styleName: 'Rev 2 Submitted Jacket' },
      },
      expectedRevision: created.revisionNumber,
      saveRevisionSnapshot: true,
      revisionNotes: 'Prepare Rev 2 for submission',
    });
    const { submission } = await workflowService.createSubmission(customer, created.id, {
      title: 'Rev 2 Submission',
      customerNotes: 'Submitting Rev 2 for review',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });

    await store.updateProject(customer, {
      project: {
        ...rev2,
        style: { ...rev2.style, styleName: 'Rev 3 Secret Customer Draft' },
      },
      expectedRevision: rev2.revisionNumber,
      saveRevisionSnapshot: true,
      revisionNotes: 'Private Rev 3 working draft',
    });

    // 1. listRevisionMetadata matches listRevisions metadata & actor filtering without snapshotJson
    const fullRevsCustomer = await store.listRevisions(customer, created.id);
    const metaRevsCustomer = await store.listRevisionMetadata(customer, created.id);
    assert.equal(metaRevsCustomer.length, fullRevsCustomer.length);
    assert.deepEqual(
      metaRevsCustomer,
      fullRevsCustomer.map(({ snapshotJson: _omit, ...meta }) => meta),
    );
    for (const r of metaRevsCustomer) {
      assert.equal('snapshotJson' in r, false);
    }

    const fullRevsStaff = await store.listRevisions(staff, created.id);
    const metaRevsStaff = await store.listRevisionMetadata(staff, created.id);
    assert.deepEqual(
      metaRevsStaff,
      fullRevsStaff.map(({ snapshotJson: _omit, ...meta }) => meta),
    );
    assert.ok(
      metaRevsStaff.every((r) => r.revisionNumber <= submission.submittedRevision),
      'Staff listRevisionMetadata must filter out unsubmitted working draft revisions',
    );
    await assert.rejects(
      store.listRevisionMetadata(factory, created.id),
      (err: unknown) => err instanceof AuthorizationError,
    );

    // Track SQL statements prepared during publishProjectTechPackPdf
    const executedSql: string[] = [];
    const origPrepare = store.driver.prepare.bind(store.driver);
    store.driver.prepare = ((sql: string) => {
      executedSql.push(sql);
      return origPrepare(sql);
    }) as typeof store.driver.prepare;

    const cfg = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');

    // 2. live_draft fetches neither snapshot_json nor immutable_payload_json
    executedSql.length = 0;
    const liveRes = await store.publishProjectTechPackPdf(customer, created.id, {
      sourceType: 'live_draft',
      configuration: cfg,
    });
    const liveQa = await verifyGeneratedPdfBuffer(liveRes.rendered.pdfBytes);
    assert.equal(liveQa.isValidPdf, true);
    assert.ok(liveQa.fullExtractedText.includes('Rev 3 Secret Customer Draft'));
    assert.ok(liveQa.fullExtractedText.includes('Prepare Rev 2 for submission'));
    assert.ok(
      !executedSql.some((q) => q.includes('snapshot_json') || q.includes('immutable_payload_json')),
      'live_draft export must not query snapshot_json or immutable_payload_json',
    );

    // 3. revision_snapshot fetches snapshot_json only for the single target revision
    const rev1Record = must(
      metaRevsCustomer.find((r) => r.revisionNumber === 1),
      'revision 1 record',
    );
    executedSql.length = 0;
    const revRes = await store.publishProjectTechPackPdf(customer, created.id, {
      sourceType: 'revision_snapshot',
      sourceReferenceId: rev1Record.id,
      configuration: cfg,
    });
    const revQa = await verifyGeneratedPdfBuffer(revRes.rendered.pdfBytes);
    assert.equal(revQa.isValidPdf, true);
    assert.ok(revQa.fullExtractedText.includes('Rev 1 Initial Jacket'));
    assert.ok(!revQa.fullExtractedText.includes('Rev 3 Secret Customer Draft'));
    assert.equal(
      executedSql.filter((q) => q.includes('snapshot_json')).length,
      1,
      'revision_snapshot export must execute exactly one single-target snapshot_json query',
    );
    assert.equal(
      executedSql.filter((q) => q.includes('immutable_payload_json')).length,
      0,
      'revision_snapshot export must not query immutable_payload_json',
    );

    // 4. submitted_snapshot fetches immutable_payload_json only for the single target submission
    executedSql.length = 0;
    const subRes = await store.publishProjectTechPackPdf(customer, created.id, {
      sourceType: 'submitted_snapshot',
      sourceReferenceId: submission.id,
      configuration: cfg,
    });
    const subQa = await verifyGeneratedPdfBuffer(subRes.rendered.pdfBytes);
    assert.equal(subQa.isValidPdf, true);
    assert.ok(subQa.fullExtractedText.includes('Rev 2 Submitted Jacket'));
    assert.ok(!subQa.fullExtractedText.includes('Rev 3 Secret Customer Draft'));
    assert.equal(
      executedSql.filter((q) => q.includes('immutable_payload_json')).length,
      1,
      'submitted_snapshot export must execute exactly one single-target immutable_payload_json query',
    );
    assert.equal(
      executedSql.filter((q) => q.includes('snapshot_json')).length,
      0,
      'submitted_snapshot export must not query snapshot_json',
    );

    // 5. Staff snapshot-only access boundary remains strictly enforced
    executedSql.length = 0;
    const staffRes = await store.publishProjectTechPackPdf(staff, created.id, {
      sourceType: 'live_draft',
      configuration: cfg,
    });
    const staffQa = await verifyGeneratedPdfBuffer(staffRes.rendered.pdfBytes);
    assert.equal(staffQa.isValidPdf, true);
    assert.ok(staffQa.fullExtractedText.includes('Rev 2 Submitted Jacket'));
    assert.ok(
      !staffQa.fullExtractedText.includes('Rev 3 Secret Customer Draft'),
      'Staff export must never leak private customer working draft',
    );
    assert.ok(
      !staffQa.fullExtractedText.includes('Private Rev 3 working draft'),
      'Staff revision history must omit unsubmitted private draft revision notes',
    );
    await assert.rejects(
      async () => {
        await store.publishProjectTechPackPdf(staff, created.id, {
          sourceType: 'revision_snapshot',
          sourceReferenceId: rev1Record.id,
          configuration: cfg,
        });
      },
      (err: unknown) => err instanceof AuthorizationError,
    );
  } finally {
    cleanup();
  }
});

test('Milestone 8.13 — Benchmark & Regression: captureConsistentExportSource Skips Historical Payloads with Flat Latency', async () => {
  const { store, cleanup } = createTempStore('capture-benchmark');
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const baseProject = await store.getProjectById(actor, 'prj_dev_starter_01');
    // Inflate historical payload string (~250 KB per snapshot) to make O(H * P) cloning unmistakable
    const heavyPayloadJson = JSON.stringify({
      ...baseProject,
      revisionNotes: 'X'.repeat(240_000),
    });

    let nonTargetPayloadReads = 0;
    const makeHistory = (count: number) => {
      const revisions = Array.from({ length: count }, (_, idx) => {
        const record: Record<string, unknown> = {
          id: `rev_hist_${idx}`,
          projectId: baseProject.id,
          organizationId: baseProject.organizationId,
          revisionNumber: count - idx,
          revisionLabel: `Rev ${count - idx}.0`,
          revisionNotes: `Historical revision ${count - idx}`,
          createdByUserId: actor.userId,
          createdAt: '2026-10-01T10:00:00.000Z',
        };
        Object.defineProperty(record, 'snapshotJson', {
          enumerable: true,
          get() {
            nonTargetPayloadReads += 1;
            return heavyPayloadJson;
          },
        });
        return record as unknown as import('../domain/pdfPublishingEngine').ExportRevisionMetadata;
      });

      const submissions = Array.from({ length: count }, (_, idx) => {
        const record: Record<string, unknown> = {
          id: `sub_hist_${idx}`,
          projectId: baseProject.id,
          submittedRevision: count - idx,
          submittedByUserId: actor.userId,
          submittedByName: actor.displayName,
          submittedAt: '2026-10-01T12:00:00.000Z',
          customerNotes: `Submission ${count - idx}`,
          reviewStatus: 'pending_staff_review',
          feedbackEntries: [],
        };
        Object.defineProperty(record, 'immutablePayloadJson', {
          enumerable: true,
          get() {
            nonTargetPayloadReads += 1;
            return heavyPayloadJson;
          },
        });
        return record as unknown as import('../domain/pdfPublishingEngine').ExportSubmissionMetadata;
      });
      return { revisions, submissions };
    };

    const smallHistory = makeHistory(2);
    const largeHistory = makeHistory(80); // ~40 MB of historical payloads if cloned

    // Warm up
    captureConsistentExportSource({
      project: baseProject,
      revisions: smallHistory.revisions,
      submissions: smallHistory.submissions,
      sourceType: 'live_draft',
    });
    nonTargetPayloadReads = 0;

    const measureMs = (history: {
      revisions: import('../domain/pdfPublishingEngine').ExportRevisionMetadata[];
      submissions: import('../domain/pdfPublishingEngine').ExportSubmissionMetadata[];
    }) => {
      const runs = 15;
      const start = performance.now();
      for (let i = 0; i < runs; i++) {
        captureConsistentExportSource({
          project: baseProject,
          revisions: history.revisions,
          submissions: history.submissions,
          sourceType: 'live_draft',
        });
      }
      return (performance.now() - start) / runs;
    };

    const smallAvgMs = measureMs(smallHistory);
    const largeAvgMs = measureMs(largeHistory);

    assert.equal(
      nonTargetPayloadReads,
      0,
      'captureConsistentExportSource must never read snapshotJson or immutablePayloadJson on historical records during live_draft export',
    );
    assert.ok(
      largeAvgMs < 25,
      `Expected O(P + H) capture latency with 80 historical snapshots to stay flat (<25ms), got ${largeAvgMs.toFixed(2)}ms (small=${smallAvgMs.toFixed(2)}ms)`,
    );
  } finally {
    cleanup();
  }
});

test('resolveDrawingForPdf builds consistent legends for construction, broken BOM/construction, and visual_note callouts', () => {
  const project = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    'usr_staff_01',
    'org_customer_alpha',
    '2026-11-29T10:00:00.000Z',
  );
  const baseDrawing = project.drawings[0];
  const validCon = project.constructionSpecs[0];
  assert.ok(baseDrawing, 'Fixture must include a drawing');
  assert.ok(validCon, 'Fixture must include a construction spec');

  const drawing = {
    ...baseDrawing,
    annotations: [
      {
        id: 'ann_valid_con',
        viewType: baseDrawing.viewType,
        badgeNumber: 1,
        label: 'Shoulder Seam Op',
        annotationKind: 'callout_construction' as const,
        leaderStyle: 'straight_arrow' as const,
        anchorX: 110,
        anchorY: 120,
        targetX: 130,
        targetY: 140,
        linkedConstructionId: validCon.id,
        notes: 'Double check SPI',
      },
      {
        id: 'ann_broken_bom',
        viewType: baseDrawing.viewType,
        badgeNumber: 2,
        label: 'Missing Zipper \u2014 Trim',
        annotationKind: 'callout_bom' as const,
        leaderStyle: 'elbow_arrow' as const,
        anchorX: 210,
        anchorY: 220,
        targetX: 230,
        targetY: 240,
        linkedBomId: 'bom_missing_999',
        notes: 'Replaced by drawcord',
      },
      {
        id: 'ann_broken_con',
        viewType: baseDrawing.viewType,
        badgeNumber: 3,
        label: 'Removed Bartack',
        annotationKind: 'callout_construction' as const,
        leaderStyle: 'elbow_arrow' as const,
        anchorX: 310,
        anchorY: 320,
        targetX: 330,
        targetY: 340,
        linkedConstructionId: 'con_missing_888',
        notes: '',
      },
      {
        id: 'ann_visual_note_with_text',
        viewType: baseDrawing.viewType,
        label: 'Fold Line',
        annotationKind: 'text_note' as const,
        leaderStyle: 'pin_badge' as const,
        anchorX: 410,
        anchorY: 420,
        targetX: 430,
        targetY: 440,
        notes: 'Press flat after wash',
      },
      {
        id: 'ann_visual_note_empty',
        viewType: baseDrawing.viewType,
        label: 'Reference Arrow',
        annotationKind: 'text_note' as const,
        leaderStyle: 'pin_badge' as const,
        anchorX: 510,
        anchorY: 520,
        targetX: 530,
        targetY: 540,
        notes: '',
      },
    ],
  };

  const resolved = resolveDrawingForPdf(drawing, project);
  assert.equal(resolved.brokenCalloutLinksCount, 2);
  assert.equal(resolved.calloutLegends.length, 5);

  const [conEntry, brokenBomEntry, brokenConEntry, noteEntry, emptyNoteEntry] = resolved.calloutLegends;

  assert.equal(conEntry.resolvedTargetType, 'construction');
  assert.equal(conEntry.resolvedCode, validCon.operationCode);
  assert.equal(conEntry.isBrokenLink, false);
  assert.equal(conEntry.brokenLinkDetail, undefined);
  assert.match(conEntry.resolvedSummary, /Drawing note · Double check SPI/);

  assert.equal(brokenBomEntry.resolvedTargetType, 'broken_reference');
  assert.equal(brokenBomEntry.resolvedCode, 'UNRESOLVED-BOM');
  assert.equal(brokenBomEntry.isBrokenLink, true);
  assert.equal(brokenBomEntry.label, 'Missing Zipper - Trim');
  assert.equal(
    brokenBomEntry.brokenLinkDetail,
    'Annotation #2 ("Missing Zipper \u2014 Trim") references missing BOM entry "bom_missing_999".',
  );
  assert.match(
    brokenBomEntry.resolvedSummary,
    new RegExp(
      `Linked material is missing from revision ${project.revisionNumber}\\. · Drawing note · Replaced by drawcord`,
    ),
  );

  assert.equal(brokenConEntry.resolvedTargetType, 'broken_reference');
  assert.equal(brokenConEntry.resolvedCode, 'UNRESOLVED-OP');
  assert.equal(brokenConEntry.isBrokenLink, true);
  assert.equal(
    brokenConEntry.brokenLinkDetail,
    'Annotation #3 ("Removed Bartack") references missing Construction Op "con_missing_888".',
  );
  assert.equal(
    brokenConEntry.resolvedSummary,
    `Linked construction step is missing from revision ${project.revisionNumber}.`,
  );

  assert.equal(noteEntry.badgeNumber, 4);
  assert.equal(noteEntry.resolvedTargetType, 'visual_note');
  assert.equal(noteEntry.resolvedCode, 'NOTE-4');
  assert.equal(noteEntry.resolvedSummary, 'Press flat after wash');
  assert.equal(noteEntry.isBrokenLink, false);
  assert.equal(noteEntry.anchorX, 410);
  assert.equal(noteEntry.targetY, 440);

  assert.equal(emptyNoteEntry.badgeNumber, 5);
  assert.equal(emptyNoteEntry.resolvedTargetType, 'visual_note');
  assert.equal(emptyNoteEntry.resolvedCode, 'NOTE-5');
  assert.equal(emptyNoteEntry.resolvedSummary, 'Drawing note with no linked specification.');
  assert.equal(emptyNoteEntry.isBrokenLink, false);
});
