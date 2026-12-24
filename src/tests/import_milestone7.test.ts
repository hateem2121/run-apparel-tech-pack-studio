import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { escapeCsvFormulaCell } from '../domain/excelExportEngine';
import {
  applyImportPlanToProject,
  buildImportPreviewPlan,
  detectAndValidateImportFormat,
  executeNonAiOcr,
  hasSpreadsheetFormulaDangerPrefix,
  parsePdfBuffer,
  parseSvgForImport,
  parseUploadedDocumentBuffer,
  parseXlsxBuffer,
  preparePortableArchiveClone,
  proposeColumnMappings,
} from '../domain/importEngine';
import { normalizeMeasurementNumberText, readMeasurementNumber } from '../domain/importMeasurementNumber';
import {
  IMPORT_FORMAT_CAPABILITY_MATRIX,
  type ImportNumberStyle,
  type ReconciledFieldDiff,
} from '../domain/importSchemas';
import { recalculateAllProjectPoms } from '../domain/measurementEngine';
import { applyTraceableNumberVerification, createUserTraceableNumber, type PointOfMeasure } from '../domain/schemas';
import { getScanRecognitionAvailability } from '../server/scanRecognition';
import { OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { backupRestoreService } from '../services/backupService';
import { filterVisibleImportFields, withUniqueKeys } from '../ui/editor/import/importHelpers';
import { must } from './testHelpers';

function parseCsvForTest(buffer: Buffer, fileName = 'test.csv') {
  return parseUploadedDocumentBuffer({
    importSessionId: 'imp_test',
    projectId: 'prj_test',
    sourceAssetId: 'ast_test',
    fileName,
    mimeType: 'text/csv',
    buffer,
  });
}

test('Measurement input reads clear regional numbers and holds ambiguous separators', async () => {
  const read = (value: string) => readMeasurementNumber(normalizeMeasurementNumberText(value), 'auto');
  for (const [input, expected] of [
    ['٥٢٫٥', 52.5],
    ['۴۲٫۲۵', 42.25],
    ['４６．２５', 46.25],
    ['१२.५', 12.5],
    ['١٬٢٣٤٫٥٠', 1234.5],
    ['1.234,50', 1234.5],
    ['1,234.50', 1234.5],
    ['1\u202f234,50', 1234.5],
    ['1’234.50', 1234.5],
    ['12,34,567.5', 1234567.5],
    ['0.375', 0.375],
    ['−⅜', -0.375],
    ['1 3/8', 1.375],
    ['1-3/8', 1.375],
    ['12½', 12.5],
    ['1,234', 'ambiguous'],
    ['1.234', 'ambiguous'],
    ['1,2.34', null],
    ['1/0', null],
    ['1 4/3', null],
  ] as const)
    assert.equal(read(input), expected, input);
  assert.equal(readMeasurementNumber('1,234', 'decimal_point'), 1234);
  assert.equal(readMeasurementNumber('1,234', 'decimal_comma'), 1.234);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Numeric inputs');
  sheet.addRows([
    ['Name', 'M', 'L'],
    ['Supplier sample', 1.234, { formula: 'B2+0.02', result: 1.254 }],
    ['Text sample', '1.234', { formula: 'TEXT(B2,"0.000")', result: '1.254' }],
  ]);
  const parsed = await parseXlsxBuffer(Buffer.from(await workbook.xlsx.writeBuffer()));
  assert.deepEqual(
    parsed.sheets[0].rows.map((row) => row.cells.map((cell) => cell.numberStoredAsValue ?? false)),
    [
      [false, true, true],
      [false, false, false],
    ],
  );
});

test('Supplier weights, quantities and stitch counts hold ambiguous numbers until the format is chosen', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  try {
    store.seedDevelopmentStarterIfEmpty();
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const samples = [
      {
        domain: 'materials',
        field: 'weightGsm',
        format: 'decimal_point',
        expected: 1234,
        clear: 123.5,
        csv: 'Material Code;Material Name;Weight (gsm)\nS-01;Shell;1,234\nS-02;Panel;١٢٣٫٥ g/m²\nS-03;Liner;8 oz/yd²',
      },
      {
        domain: 'bom',
        field: 'consumptionPerUnit',
        format: 'decimal_point',
        expected: 1234,
        clear: 2.5,
        csv: 'Part Code;Component Name;Consumption;Unit;Wastage %\nS-01;Tape;1,234 m;m;\nS-02;Binding;2½ m;m;٥٫٥٪\nS-03;Strip;5 yd;m;',
      },
      {
        domain: 'construction',
        field: 'stitchDensity',
        format: 'decimal_comma',
        expected: '8.5 SPI',
        clear: '7.5 SPI',
        csv: 'Operation Code;Area;Stitches per inch\nS-01;Side;8,500 SPI\nS-02;Neck;٧٫٥ stitches per inch\nS-03;Cuff;5 stitches/cm',
      },
    ] as const;
    for (const sample of samples) {
      const parsedDoc = await parseUploadedDocumentBuffer({
        importSessionId: `session-${sample.domain}`,
        projectId: project.id,
        sourceAssetId: `asset-${sample.domain}`,
        fileName: `${sample.domain}.csv`,
        mimeType: 'text/csv',
        buffer: Buffer.from(sample.csv),
      });
      const mappingConfig = proposeColumnMappings({ sheet: parsedDoc.sheets[0], targetDomain: sample.domain, project });
      const automatic = buildImportPreviewPlan({ actor, project, parsedDoc, mappingConfig });
      const findValue = (record: (typeof automatic.records)[number], field: string) =>
        record.fieldDiffs.find((diff) => diff.fieldKey === field)?.incomingNormalizedValue;
      assert.match(automatic.records[0].validationErrors[0], /two possible meanings/);
      assert.equal(findValue(automatic.records[0], sample.field), undefined);
      assert.equal(findValue(automatic.records[1], sample.field), sample.clear);
      assert.equal(automatic.records[2].recommendedAction, 'reject_invalid');
      assert.equal(findValue(automatic.records[2], sample.field), undefined);
      const confirmed = buildImportPreviewPlan({
        actor,
        project,
        parsedDoc,
        mappingConfig: { ...mappingConfig, numberStyle: sample.format },
      });
      assert.deepEqual(confirmed.records[0].validationErrors, []);
      assert.equal(findValue(confirmed.records[0], sample.field), sample.expected);
      assert.equal(confirmed.records[2].recommendedAction, 'reject_invalid');
      assert.equal(findValue(confirmed.records[2], sample.field), undefined);
      if (sample.domain === 'bom') assert.equal(findValue(confirmed.records[1], 'wastagePct'), 5.5);
    }
  } finally {
    store.driver.close?.();
  }
});

test('measurement imports keep a single saved code and hold repeated spellings in the supplier file', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  try {
    store.seedDevelopmentStarterIfEmpty();
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const existing = project.pointsOfMeasure[0];
    project.pointsOfMeasure.push({ ...existing, id: 'punctuation-example', pomCode: 'CHECK-SHARED' });
    const csv = [
      'POM Code,Point of Measure,Unit,M',
      `${existing.pomCode.replace(/-/g, '_')},${existing.name},cm,64`,
      'SUPPLIER-PAIR,First supplier row,cm,50',
      'SUPPLIER_PAIR,Second supplier row,cm,52',
      ',Needs a generated code,cm,42',
      'POM_IMP_01,Reserved by the supplier,cm,43',
      'CHECK/SHARED,Different punctuation needs review,cm,55',
    ].join('\n');
    const parsedDoc = await parseUploadedDocumentBuffer({
      importSessionId: 'measurement-code-aliases',
      projectId: project.id,
      sourceAssetId: 'measurement-code-file',
      fileName: 'measurement-codes.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    const mappingConfig = proposeColumnMappings({
      sheet: parsedDoc.sheets[0],
      targetDomain: 'measurements_pom',
      project,
    });
    const plan = buildImportPreviewPlan({ actor, project, parsedDoc, mappingConfig });
    const [match, first, second, generated] = plan.records;
    assert.deepEqual(plan.blockingErrors, []);
    assert.equal(match.existingEntityId, existing.id);
    assert.equal(match.entityKeyCode, existing.pomCode);
    assert.equal(match.recommendedAction, 'update_existing');
    assert.match(match.validationWarnings[0], /saved code will stay the same/);
    assert.equal(first.recommendedAction, 'reject_invalid');
    assert.equal(second.recommendedAction, 'reject_invalid');
    assert.equal(generated.entityKeyCode, 'POM-IMP-02');
    assert.equal(plan.records[5].recommendedAction, 'reject_invalid');
    assert.match(plan.records[5].validationErrors[0], /same formula code/);
    const stalePlan = {
      ...plan,
      records: plan.records.map((record, index) =>
        index === 0
          ? {
              ...record,
              existingEntityId: null,
              entityKeyCode: existing.pomCode.replace(/-/g, '_'),
              recommendedAction: 'add_new' as const,
              userSelectedAction: 'add_new' as const,
              hasConflict: false,
            }
          : record,
      ),
    };
    assert.throws(
      () =>
        applyImportPlanToProject({
          actor,
          project,
          parsedDoc,
          previewPlan: stalePlan,
          commitRequest: {
            previewPlanId: stalePlan.previewPlanId,
            expectedProjectRevision: project.revisionNumber,
            idempotencyKey: 'old-measurement-code-preview',
            rowActionOverrides: {},
            userConfirmedCommit: true,
            userConfirmedVerificationInvalidation: false,
          },
        }),
      /already in use.*new preview/,
    );

    const duplicate = { ...existing, id: 'another-same-code', pomCode: existing.pomCode.replace(/-/g, '_') };
    const ambiguous = buildImportPreviewPlan({
      actor,
      project: { ...project, pointsOfMeasure: [...project.pointsOfMeasure, duplicate] },
      parsedDoc,
      mappingConfig,
    });
    assert.equal(ambiguous.records[0].recommendedAction, 'reject_invalid');
    assert.match(ambiguous.records[0].validationErrors[0], /more than one item/i);
  } finally {
    store.driver.close?.();
  }
});

test('A changed supplier blend requires a new check and preserves the supplied percentages', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  try {
    store.seedDevelopmentStarterIfEmpty();
    const initial = await store.getProjectById(actor, 'prj_dev_starter_01');
    async function prepare(project: typeof initial, blends: string, numberStyle?: ImportNumberStyle) {
      const parsedDoc = await parseUploadedDocumentBuffer({
        importSessionId: 'fabric-session',
        projectId: project.id,
        sourceAssetId: 'fabric-source',
        fileName: 'Fabric blends.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(`Material Code;Material Name;Fiber Composition\n${blends}`),
      });
      const mapping = proposeColumnMappings({ sheet: parsedDoc.sheets[0], targetDomain: 'materials', project });
      const previewPlan = buildImportPreviewPlan({
        actor,
        project,
        parsedDoc,
        mappingConfig: { ...mapping, numberStyle },
      });
      const commit = (update = false, confirmNewCheck = false) =>
        applyImportPlanToProject({
          actor,
          project,
          parsedDoc,
          previewPlan,
          commitRequest: {
            previewPlanId: previewPlan.previewPlanId,
            expectedProjectRevision: previewPlan.basedOnProjectRevision,
            idempotencyKey: 'fabric-check',
            userConfirmedCommit: true,
            userConfirmedVerificationInvalidation: confirmNewCheck,
            rowActionOverrides: update ? { 0: 'update_existing' } : {},
          },
        }).updatedProject;
      return { records: previewPlan.records, commit };
    }
    const findBlend = (project: typeof initial, code = 'FAB-01') =>
      must(project.materials, 'project.materials').find((material) => material.materialCode === code);
    const project = (await prepare(initial, 'FAB-01;Shell;95% Cotton / 5% Elastane')).commit();
    const checked = must(findBlend(project), 'FAB-01');
    checked.verificationStatus = 'customer_checked';
    checked.compositionMarkedComplete = true;
    const same = await prepare(project, 'FAB-01;Shell;Elastane 5% / COTTON 95%');
    const unchanged = must(findBlend(same.commit()), 'FAB-01');
    assert.equal(same.records[0].invalidatesVerifiedData, false);
    assert.deepEqual(unchanged.compositionFibers, checked.compositionFibers);
    assert.equal(unchanged.verificationStatus, 'customer_checked');
    assert.equal(unchanged.compositionMarkedComplete, true);

    const csv =
      'FAB-01;Shell;95,5 % Cotton / 4,5 % Elastane\n' +
      'FAB-02;Bad;70% Cotton / 40% Polyester\n' +
      'FAB-03;Pending;Cotton 60%,Elastane 20%\n' +
      'FAB-04;Plain;Recycled Polyester\n' +
      'FAB-05;Precision;99,125% Cotton / 0,875% Elastane\n' +
      'FAB-06;Regional;٨٧٫٥٪ Polyester ؛ ١٢٫٥٪ Elastane';
    const automatic = await prepare(project, csv);
    assert.equal(automatic.records[0].recommendedAction, 'keep_existing_skip');
    assert.throws(() => automatic.commit(true), /explicitly confirm verification invalidation/);
    assert.match(automatic.records[1].validationErrors[0], /adds up to 110%/);
    assert.match(automatic.records[2].validationWarnings[0], /saved as an incomplete blend/);
    assert.match(automatic.records[4].validationErrors[0], /two possible meanings/);
    const confirmed = await prepare(project, csv, 'decimal_comma');
    const updated = confirmed.commit(true, true);
    const blend = must(findBlend(updated), 'FAB-01');
    assert.deepEqual(
      blend.compositionFibers.map((fiber) => fiber.percentage),
      [95.5, 4.5],
    );
    assert.equal(blend.verificationStatus, 'unverified');
    assert.equal(blend.compositionMarkedComplete, false);
    assert.equal(blend.compositionSummary.importProvenance?.originalExtractedValue, '95,5 % Cotton / 4,5 % Elastane');
    assert.equal(findBlend(updated, 'FAB-02'), undefined);
    assert.deepEqual(
      must(findBlend(updated, 'FAB-03'), 'FAB-03').compositionFibers.map((fiber) => fiber.percentage),
      [60, 20],
    );
    assert.equal(must(findBlend(updated, 'FAB-04'), 'FAB-04').compositionSummary.value, 'Recycled Polyester');
    assert.deepEqual(must(findBlend(updated, 'FAB-04'), 'FAB-04').compositionFibers, []);
    assert.deepEqual(
      must(findBlend(updated, 'FAB-05'), 'FAB-05').compositionFibers.map((fiber) => fiber.percentage),
      [99.125, 0.875],
    );
    assert.deepEqual(
      must(findBlend(updated, 'FAB-06'), 'FAB-06').compositionFibers.map((fiber) => fiber.percentage),
      [87.5, 12.5],
    );
  } finally {
    store.driver.close?.();
  }
});

test('Regional text spreadsheets keep their columns, original row numbers and Unicode labels', async () => {
  const header = 'POM Code;Point of Measure;M (cm);L (cm);Notes';
  const note = 'Mesurer à plat, sans tirer, avant repassage, à gauche, à droite, puis en haut.';
  const rows = Array.from({ length: 4 }, (_, index) => `000${index + 1};Épaule à épaule;42,25;44,75;"${note}"`);
  const original = [header, ...rows].join('\r\n');
  const plain = (await parseCsvForTest(Buffer.from(original))).sheets[0];
  assert.deepEqual(plain.headers, header.split(';'));
  assert.deepEqual(
    plain.rows[0].cells.map((cell) => cell.rawValue),
    ['0001', 'Épaule à épaule', '42,25', '44,75', note],
  );

  const declared = (await parseCsvForTest(Buffer.from(`\uFEFF"sep=;"\r\n${original}`, 'utf16le').swap16())).sheets[0];
  assert.equal(declared.detectedHeaderRowIndex, 1);
  assert.equal(declared.rows[0].rowIndex, 2);
  assert.deepEqual(
    declared.rows[0].cells.map((cell) => cell.rawValue),
    plain.rows[0].cells.map((cell) => cell.rawValue),
  );

  const tabs = Buffer.from('\uFEFFPOM Code\tPoint of Measure\tM (cm)\r\n0009\t가슴 너비\t45,25', 'utf16le');
  const detected = detectAndValidateImportFormat({
    fileName: 'supplier.txt',
    mimeType: 'application/octet-stream',
    buffer: tabs,
  });
  assert.equal(detected.detectedFormat, 'csv');
  assert.deepEqual(
    (await parseCsvForTest(tabs, 'supplier.txt')).sheets[0].rows[0].cells.map((cell) => cell.rawValue),
    ['0009', '가슴 너비', '45,25'],
  );
  await assert.rejects(
    () => parseCsvForTest(Buffer.from(original, 'latin1')),
    /save the original spreadsheet.*CSV UTF-8/i,
  );
  await assert.rejects(() => parseCsvForTest(tabs.subarray(0, tabs.length - 1)), /could not read the text/i);
  await assert.rejects(
    () => parseCsvForTest(Buffer.from('POM Code,Point of Measure\nA1,invalid\x00text')),
    /could not read the text/i,
  );
  await assert.rejects(() => parseCsvForTest(Buffer.from('sep=|\r\nPOM|Name')), /separator the studio cannot read/i);
});

test('Milestone 7 §1: Format Capability Matrix & RFC 4180 CSV Parser (UTF-8 BOM, quoted multiline, leading zeros, formula injection)', async () => {
  // 1. Verify capability matrix completeness
  assert.ok(IMPORT_FORMAT_CAPABILITY_MATRIX.csv);
  assert.ok(IMPORT_FORMAT_CAPABILITY_MATRIX.xlsx);
  assert.ok(IMPORT_FORMAT_CAPABILITY_MATRIX.pdf_searchable);
  assert.ok(IMPORT_FORMAT_CAPABILITY_MATRIX.pdf_scanned_or_mixed);
  assert.ok(IMPORT_FORMAT_CAPABILITY_MATRIX.svg);
  assert.ok(IMPORT_FORMAT_CAPABILITY_MATRIX.raster_image);
  assert.ok(IMPORT_FORMAT_CAPABILITY_MATRIX.runpack_archive);
  assert.equal(IMPORT_FORMAT_CAPABILITY_MATRIX.cad_reference_only.canParseStructured, 'not_supported_in_v1');

  // 2. Formula injection detection & neutralization
  assert.equal(hasSpreadsheetFormulaDangerPrefix('=HYPERLINK("http://evil.tld","Click")'), true);
  assert.equal(hasSpreadsheetFormulaDangerPrefix("+cmd|'/C calc'!A0"), true);
  assert.equal(hasSpreadsheetFormulaDangerPrefix('@SUM(1+1)'), true);
  assert.equal(hasSpreadsheetFormulaDangerPrefix('-2+3*4'), true);
  // Signed tolerances must NOT be false-positively flagged as formula injection
  assert.equal(hasSpreadsheetFormulaDangerPrefix('-0.8'), false);
  assert.equal(hasSpreadsheetFormulaDangerPrefix('+1.25'), false);
  assert.equal(escapeCsvFormulaCell('=CMD|calc'), "'=CMD|calc");

  // 3. RFC 4180 CSV with UTF-8 BOM, quoted commas/newlines, duplicate headers, and leading zeros
  const csvContent =
    '\uFEFFPOM Code,Point of Measure,"How to Measure, Flat",Tol -,Tol +,S,M,L,Notes,Notes\r\n' +
    '0012,"1/2 Chest Width, Armhole","Measure 2.5cm below armhole\nlaid flat on table",-0.8,+0.8,50.0,52.0,54.0,"=CMD|calc",Safe note\r\n' +
    '0045,Center Back Length,"From HPS ""collar seam"" to hem",1.0,1.0,68.5,70.5,72.5,Normal,Extra';

  const parsed = await parseCsvForTest(Buffer.from(csvContent, 'utf8'));
  assert.equal(parsed.sheets.length, 1);
  const sheet = parsed.sheets[0];
  assert.equal(sheet.candidateTableType, 'pom_wide_matrix');
  assert.equal(sheet.rows.length, 2);

  // Leading zero preserved as string!
  const firstCodeCell = sheet.rows[0].cells[0];
  assert.equal(firstCodeCell.rawValue, '0012');
  assert.equal(firstCodeCell.dataType, 'string');

  // Quoted multiline & escaped quotes preserved
  assert.equal(sheet.rows[0].cells[1].rawValue, '1/2 Chest Width, Armhole');
  assert.ok(sheet.rows[0].cells[2].rawValue.includes('\nlaid flat on table'));
  assert.equal(sheet.rows[1].cells[2].rawValue, 'From HPS "collar seam" to hem');

  // Duplicate header disambiguated & formula injection flagged
  assert.ok(sheet.headers.includes('Notes_2'));
  assert.equal(sheet.rows[0].cells[8].hasFormulaDangerPrefix, true);
  assert.ok(parsed.warnings.some((w) => w.includes('Duplicate column header')));
  assert.ok(parsed.warnings.some((w) => w.includes('Security alert')));

  const preambleChart = (
    await parseCsvForTest(
      Buffer.from(
        [
          '"Supplier notes"',
          '"Keep this note\r\n;semi;semi;semi;semi;semi;semi\r\nUse the final chart"',
          'POM Code,Point of Measure,M',
          '',
          'POM-49,Épaule à épaule,45.25',
        ].join('\r\n'),
      ),
    )
  ).sheets[0];
  assert.equal(preambleChart.detectedHeaderRowIndex, 2);
  assert.equal(preambleChart.rows[0].rowIndex, 4);
  assert.equal(preambleChart.rows[0].cells[1].rawValue, 'Épaule à épaule');
  await assert.rejects(
    () => parseCsvForTest(Buffer.from('POM Code,Point of Measure,M\nPOM-49,"Unfinished note')),
    /quoted cell.*unfinished/,
  );
});

test('Milestone 7 §2: Excel (.xlsx) Multi-Sheet Parser, Merged Cells, Hidden Sheets/Rows, Formula Cells & Macro Blocking', async () => {
  const wb = new ExcelJS.Workbook();
  const wsPom = wb.addWorksheet('POM Spec Sheet');
  wsPom.mergeCells('A1:G1');
  wsPom.getCell('A1').value = 'Supplier sample sheet';
  wsPom.addRow(['Prepared by', 'Fictional Mill']);
  wsPom.addRow(['POM Code', 'Point of Measure', 'Tol -', 'Tol +', 'S', 'M', 'L']);
  wsPom.addRow(['POM-X01', 'Across Shoulder', 0.5, 0.5, 42.0, 44.0, 46.0]);
  const formulaRow = wsPom.addRow([
    'POM-X02',
    'Bottom Hem Width',
    0.8,
    0.8,
    48.0,
    50.0,
    { formula: 'F5+2', result: 52.0 },
  ]);
  assert.ok(formulaRow);
  const hiddenRow = wsPom.addRow(['POM-HIDDEN', 'Internal Draft POM', 0.5, 0.5, 10, 10, 10]);
  hiddenRow.hidden = true;
  wsPom.mergeCells('A7:B7');

  const wsBom = wb.addWorksheet('BOM Schedule', { state: 'hidden' });
  wsBom.addRow(['Part Code', 'Component Name', 'Placement', 'Consumption', 'Unit']);
  wsBom.addRow(['BOM-101', 'Recycled Poly Pique', 'Main Body', 1.25, 'm']);

  const xlsxArrayBuffer = await wb.xlsx.writeBuffer();
  const xlsxBuffer = Buffer.from(xlsxArrayBuffer);

  const parsed = await parseXlsxBuffer(xlsxBuffer);
  assert.equal(parsed.sheets.length, 2);

  const sheet1 = parsed.sheets[0];
  assert.equal(sheet1.sheetName, 'POM Spec Sheet');
  assert.equal(sheet1.candidateTableType, 'pom_wide_matrix');
  assert.equal(sheet1.formulaCellCount, 1);
  assert.ok(sheet1.mergedCellRanges.includes('A7:B7'));
  assert.equal(sheet1.detectedHeaderRowIndex, 2);

  // Formula cell extracted cached result 52 without evaluating untrusted expressions
  const row2CellL = sheet1.rows[1].cells[6];
  assert.equal(row2CellL.rawValue, '52');
  assert.equal(row2CellL.dataType, 'formula');
  assert.equal(row2CellL.formulaExpression, 'F5+2');

  // Hidden row flagged
  assert.equal(sheet1.rows[2].isHiddenRow, true);

  // Hidden worksheet flagged
  const sheet2 = parsed.sheets[1];
  assert.equal(sheet2.isHiddenSheet, true);
  assert.equal(sheet2.candidateTableType, 'bom_table');

  // Reject .xlsm extension and embedded vbaProject.bin macro payload
  assert.throws(
    () =>
      detectAndValidateImportFormat({
        fileName: 'malicious_macros.xlsm',
        mimeType: 'application/vnd.ms-excel.sheet.macroEnabled.12',
        buffer: xlsxBuffer,
      }),
    /blocked by security policy|prohibited/i,
  );

  const tamperedMacroZip = Buffer.concat([xlsxBuffer, Buffer.from('xl/vbaProject.bin', 'utf8')]);
  assert.throws(
    () =>
      detectAndValidateImportFormat({
        fileName: 'renamed_macro.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: tamperedMacroZip,
      }),
    /VBA macros/i,
  );
});

test('grouped Excel size headings keep their units and never turn the heading row into a measurement', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Grouped sizes');
  sheet.mergeCells('A1:A2');
  sheet.getCell('A1').value = 'POM Code';
  sheet.mergeCells('B1:B2');
  sheet.getCell('B1').value = 'Point of Measure';
  sheet.mergeCells('C1:D1');
  sheet.getCell('C1').value = 'Sizes (cm)';
  sheet.getCell('C2').value = 'M';
  sheet.getCell('D2').value = 'L';
  sheet.mergeCells('E1:F1');
  sheet.getCell('E1').value = 'Sizes (in)';
  sheet.getCell('E2').value = 'M';
  sheet.getCell('F2').value = 'L (cm)';
  sheet.getRow(3).values = ['CHEST-01', 'Chest width', 50, 52, 19.685, 20.472];

  const {
    sheets: [parsed],
  } = await parseXlsxBuffer(Buffer.from(await workbook.xlsx.writeBuffer()));
  assert.equal(parsed.firstHeaderRowIndex, 0);
  assert.equal(parsed.detectedHeaderRowIndex, 1);
  assert.deepEqual(
    parsed.rows.map((row) => row.rowIndex),
    [2],
  );
  assert.deepEqual(parsed.headers.slice(2, 5), ['M (cm)', 'L (cm)', 'M (in)']);
  assert.deepEqual(parsed.headingUnitConflictColumns, [5]);
  const mapping = proposeColumnMappings({ sheet: parsed, targetDomain: 'measurements_pom' });
  assert.deepEqual(
    mapping.columnRules.slice(2).map((rule) => rule.targetField),
    ['pom_size_column', 'pom_size_column', 'needs_review_hold', 'needs_review_hold'],
  );
});

test('localized supplier headings keep the right rows, sizes, units, and original measurement names', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  try {
    store.seedDevelopmentStarterIfEmpty();
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const french = [
      'Modèle;Pré-série',
      'Code mesure;Point de mesure;Méthode de mesure;Tolérance (-) [millimètres];Tolérance (+) [millimètres];Taille M (cm);Taille L (cm)',
      'FR-01;Largeur de poitrine;Mesurer à plat;3;4;50,5;52,5',
    ].join('\n');
    const workbook = new ExcelJS.Workbook();
    const spanish = workbook.addWorksheet('Tabla de medidas');
    spanish.getRow(1).values = ['Modelo', 'Prueba de proveedor'];
    spanish.mergeCells('A3:A4');
    spanish.mergeCells('B3:B4');
    spanish.getCell('A3').value = 'Código de medida';
    spanish.getCell('B3').value = 'Punto de medida';
    spanish.mergeCells('C3:D3');
    spanish.getCell('C3').value = 'Tolerancia (milímetros)';
    spanish.getRow(4).getCell(3).value = 'Inferior';
    spanish.getRow(4).getCell(4).value = 'Superior';
    spanish.mergeCells('E3:F3');
    spanish.getCell('E3').value = 'Tallas (centímetros)';
    spanish.getCell('E4').value = 'Talla M';
    spanish.getCell('F4').value = 'Talla L';
    spanish.getRow(5).values = ['ES-01', 'Ancho de pecho', 3, 4, 48.5, 50.5];
    const chinese = workbook.addWorksheet('成衣规格');
    chinese.getRow(1).values = ['款号', '测试款'];
    chinese.getRow(2).values = ['测量代码', '测量部位', '单位', '尺码Ｍ', '尺码Ｌ'];
    chinese.getRow(3).values = ['CN-01', '胸围宽度', '英寸', '２０', '２０．５'];
    chinese.getRow(4).values = ['CN-02', '袖口宽度', '厘米', '', '１４厘米'];
    const badUnit = workbook.addWorksheet('检查单位');
    badUnit.getRow(1).values = ['测量代码', '测量部位', '尺码Ｍ（厘米）', '尺码Ｌ（厘米）'];
    badUnit.getRow(2).values = ['CN-03', '混合单位', '２０英寸', '５２厘米'];
    const files = [
      { label: 'heads.csv', mime: 'text/csv', buffer: Buffer.from(french) },
      {
        label: 'heads.xlsx',
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
      },
    ];
    const plans = [];
    for (const file of files) {
      const parsedDoc = await parseUploadedDocumentBuffer({
        importSessionId: `localized-${file.label}`,
        projectId: project.id,
        sourceAssetId: file.label,
        fileName: file.label,
        mimeType: file.mime,
        buffer: file.buffer,
      });
      for (const sheet of parsedDoc.sheets) {
        const mappingConfig = proposeColumnMappings({ sheet, project });
        plans.push({ sheet, plan: buildImportPreviewPlan({ actor, project, parsedDoc, mappingConfig }) });
      }
    }
    const [fr, es, zh, conflicting] = plans;
    assert.deepEqual(
      [fr.sheet.detectedHeaderRowIndex, es.sheet.detectedHeaderRowIndex, zh.sheet.detectedHeaderRowIndex],
      [1, 3, 1],
    );
    assert.deepEqual(
      [fr.plan, es.plan, zh.plan].map((plan) => plan.blockingErrors),
      [[], [], []],
    );
    assert.deepEqual(
      [fr.plan, es.plan, zh.plan].map((plan) => plan.records[0].entityDisplayName),
      ['Largeur de poitrine', 'Ancho de pecho', '胸围宽度'],
    );
    const value = (record: (typeof fr.plan.records)[number], key: string) =>
      record.fieldDiffs.find((diff) => diff.fieldKey === key)?.incomingNormalizedValue;
    assert.deepEqual(
      ['baseSizeValue', 'size:L', 'toleranceMinus', 'tolerancePlus'].map((key) => value(fr.plan.records[0], key)),
      [50.5, 52.5, 0.3, 0.4],
    );
    assert.deepEqual(
      ['baseSizeValue', 'size:L', 'toleranceMinus', 'tolerancePlus'].map((key) => value(es.plan.records[0], key)),
      [48.5, 50.5, 0.3, 0.4],
    );
    assert.deepEqual(
      [
        value(zh.plan.records[0], 'baseSizeValue'),
        value(zh.plan.records[0], 'size:L'),
        value(zh.plan.records[1], 'baseSizeValue'),
        value(zh.plan.records[1], 'size:L'),
      ],
      [50.8, 52.07, undefined, 14],
    );
    assert.equal(conflicting.plan.records[0].recommendedAction, 'reject_invalid');
    assert.match(conflicting.plan.records[0].validationErrors.join(' '), /units disagree/);
  } finally {
    store.driver.close?.();
  }
});

test('a supplier size heading uses the exact pack code before display labels and holds ambiguous labels', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  try {
    store.seedDevelopmentStarterIfEmpty();
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    project.sizeSystem.sizes = project.sizeSystem.sizes.map((size) => ({
      ...size,
      label: size.code === 'L' ? 'M' : size.code === 'S' || size.code === 'XL' ? 'Shared cut' : size.label,
    }));
    const {
      sheets: [sheet],
    } = await parseCsvForTest(
      Buffer.from('POM Code,Point of Measure,尺码Ｍ（厘米）,Shared cut (cm)\nCODE-01,Chest,50,56'),
    );
    const config = proposeColumnMappings({ sheet, targetDomain: 'measurements_pom', project });
    assert.equal(config.columnRules[2].targetSizeCode, 'M');
    assert.equal(config.columnRules[3].targetField, 'needs_review_hold');
  } finally {
    store.driver.close?.();
  }
});

test('Arabic and Urdu measurement sheets preserve labels, decimal digits, and source cells', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  try {
    store.seedDevelopmentStarterIfEmpty();
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const arabic = [
      'النموذج;عينة تجريبية',
      'رمز القياس;موضع القياس;وحدة القياس;التفاوت (-) (مم);التفاوت (+) (مم);المقاس M',
      'AR-01;عرض الصدر (نصف);بوصة;٣;٤;٢٠٫٥',
    ].join('\n');
    const workbook = new ExcelJS.Workbook();
    const urdu = workbook.addWorksheet('تیار لباس کے سائز', { views: [{ rightToLeft: true }] });
    urdu.getRow(1).values = ['نمونہ', 'آزمائشی شیٹ'];
    urdu.mergeCells('A3:A4');
    urdu.mergeCells('B3:B4');
    urdu.mergeCells('C3:D3');
    urdu.mergeCells('E3:F3');
    urdu.getCell('A3').value = 'پیمائش کا کوڈ';
    urdu.getCell('B3').value = 'پیمائش کی جگہ';
    urdu.getCell('C3').value = 'قابل قبول فرق (ملی میٹر)';
    urdu.getCell('E3').value = 'سائز (سینٹی میٹر)';
    urdu.getCell('C4').value = 'کم';
    urdu.getCell('D4').value = 'زیادہ';
    urdu.getCell('E4').value = 'سائز S';
    urdu.getCell('F4').value = 'سائز M';
    const urduLabel = 'سینے کی چوڑائی (نصف) – M';
    urdu.getRow(5).values = ['UR-01', urduLabel, '۳', '۴', '۴۸٫۵', '۵۰٫۵'];
    const files = [
      {
        name: 'arabic.csv',
        mime: 'text/csv',
        buffer: Buffer.from(arabic),
        row: 2,
        cell: 'F3',
        label: 'عرض الصدر (نصف)',
        value: 52.07,
      },
      {
        name: 'urdu.xlsx',
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
        row: 4,
        cell: 'F5',
        label: urduLabel,
        value: 50.5,
      },
    ];
    for (const file of files) {
      const parsedDoc = await parseUploadedDocumentBuffer({
        importSessionId: file.name,
        projectId: project.id,
        sourceAssetId: file.name,
        fileName: file.name,
        mimeType: file.mime,
        buffer: file.buffer,
      });
      const [sheet] = parsedDoc.sheets;
      const mappingConfig = proposeColumnMappings({ sheet, project });
      const plan = buildImportPreviewPlan({ actor, project, parsedDoc, mappingConfig });
      assert.deepEqual(plan.blockingErrors, []);
      const [record] = plan.records;
      assert.deepEqual(record.validationErrors, []);
      assert.equal(record.sourceRowIndex, file.row);
      assert.equal(record.entityDisplayName, file.label);
      const fields = ['baseSizeValue', 'toleranceMinus', 'tolerancePlus'].map((key) =>
        record.fieldDiffs.find((diff) => diff.fieldKey === key),
      );
      assert.deepEqual(
        fields.map((field) => field?.incomingNormalizedValue),
        [file.value, 0.3, 0.4],
      );
      assert.equal(fields[0]?.provenance.sourceCellOrRange, file.cell);
    }
  } finally {
    store.driver.close?.();
  }
});

test('explicit tolerance units can differ from the row unit without hiding genuine conflicts', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  try {
    store.seedDevelopmentStarterIfEmpty();
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const csv = [
      'POM Code,Point of Measure,Unit,Tolerance - (mm),Tolerance + (mm),M,L',
      'MIX-01,Chest,cm,3,4,50,52',
      'MIX-02,Chest in source unit,in,3,4,20,21',
      'MIX-03,Tolerance conflict,cm,0.3 cm,4,50,52',
      'MIX-04,Size conflict,cm,3,4,20 in,52',
    ].join('\n');
    const parsedDoc = await parseUploadedDocumentBuffer({
      importSessionId: 'separate-tolerance-unit',
      projectId: project.id,
      sourceAssetId: 'tolerance-fake-file',
      fileName: 'tolerance-units.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    const source = proposeColumnMappings({ sheet: parsedDoc.sheets[0], project });
    for (const convertToProjectBaseUnit of [true, false]) {
      const plan = buildImportPreviewPlan({
        actor,
        project,
        parsedDoc,
        mappingConfig: { ...source, convertToProjectBaseUnit },
      });
      const [inCm, inInches, conflictTolerance, conflictSize] = plan.records;
      const fields = (record: typeof inCm) =>
        ['baseSizeValue', 'toleranceMinus', 'tolerancePlus'].map(
          (key) => record.fieldDiffs.find((diff) => diff.fieldKey === key)?.incomingNormalizedValue,
        );
      assert.deepEqual(plan.blockingErrors, []);
      assert.deepEqual(fields(inCm), [50, 0.3, 0.4]);
      assert.deepEqual(fields(inInches), convertToProjectBaseUnit ? [50.8, 0.3, 0.4] : [20, 0.1181, 0.1575]);
      assert.equal(inCm.fieldDiffs.find((diff) => diff.fieldKey === 'toleranceMinus')?.provenance.originalUnit, 'mm');
      assert.match(conflictTolerance.validationErrors.join(' '), /Tolerance.*units disagree/);
      assert.match(conflictSize.validationErrors.join(' '), /Size M.*units disagree/);
    }
  } finally {
    store.driver.close?.();
  }
});

test('Milestone 7 §3: PDF import preserves actual page numbers, dimensions, text and table columns', async () => {
  const searchable = await PDFDocument.create();
  const font = await searchable.embedFont(StandardFonts.Helvetica);
  const page = searchable.addPage([760, 450]);
  const chart = [
    ['POM Code', 'Point of Measure', 'M'],
    ['POM-P01', 'Épaule à épaule', '52.0'],
    ['POM-P02', 'Sleeve length', '64.0'],
  ];
  for (const [rowIndex, row] of chart.entries()) {
    row.forEach((cell, column) => {
      page.drawText(cell, {
        x: [30, 210, 425][column],
        y: 370 - rowIndex * 24,
        size: 14,
        font,
      });
    });
  }

  const singlePage = await parsePdfBuffer(Buffer.from(await searchable.save()));
  assert.equal(singlePage.detectedFormat, 'pdf_searchable');
  assert.equal(singlePage.pdfPages.length, 1);
  assert.equal(singlePage.sheets[0].rows[0].cells[1].rawValue, 'Épaule à épaule');

  // A page with no text precedes a searchable page in a normal compressed PDF.
  searchable.insertPage(0, [640, 240]);
  const mixed = await parsePdfBuffer(Buffer.from(await searchable.save()));
  assert.equal(mixed.detectedFormat, 'pdf_scanned_or_mixed');
  assert.deepEqual(
    mixed.pdfPages.map((page) => [page.pageNumber, page.widthPt, page.heightPt, page.requiresOcrForText]),
    [
      [1, 640, 240, true],
      [2, 760, 450, false],
    ],
  );
  assert.equal(mixed.pdfPages[0].extractedText, '');
  assert.match(mixed.pdfPages[1].extractedText, /Épaule à épaule/);
  assert.deepEqual(
    mixed.sheets.map((sheet) => sheet.sheetId),
    ['pdf_page_2'],
  );
  assert.equal(mixed.sheets[0].rows[1].cells[2].rawValue, '64.0');

  await assert.rejects(parsePdfBuffer(Buffer.from('%PDF-1.7\nAn unfinished document.')), /Couldn’t read this PDF/i);
  const encryptedPdfHeader = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Encrypt 2 0 R >>\nendobj\n%%EOF');
  assert.throws(
    () =>
      detectAndValidateImportFormat({
        fileName: 'locked.pdf',
        mimeType: 'application/pdf',
        buffer: encryptedPdfHeader,
      }),
    /Encrypted or password-protected PDF/i,
  );
});

test('PDF charts keep a blank between sizes and separate multiple charts on one page', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([640, 480]);
  const columns = [35, 145, 335, 415, 495, 575];
  const headings = ['POM Code', 'Point of Measure', 'S (cm)', 'M (cm)', 'L (cm)'];
  function drawChart(top: number, row: string[]) {
    columns.forEach((x) => {
      page.drawLine({ start: { x, y: top }, end: { x, y: top - 48 } });
    });
    for (const y of [top, top - 24, top - 48]) {
      page.drawLine({ start: { x: columns[0], y }, end: { x: columns[5], y } });
    }
    headings.forEach((heading, i) => {
      page.drawText(heading, { x: columns[i] + 8, y: top - 16, size: 11, font });
      if (row[i])
        page.drawText(row[i], {
          x: i >= 2 ? columns[i + 1] - 10 - font.widthOfTextAtSize(row[i], 11) : columns[i] + 8,
          y: top - 40,
          size: 11,
          font,
        });
    });
  }
  drawChart(380, ['TEST-A01', 'Épaule à épaule', '40.5', '', '44.5']);
  drawChart(250, ['TEST-A02', 'Cuff', '', '12.5', '13.5']);
  const unclear = pdf.addPage([640, 280]);
  headings.forEach((heading, i) => {
    unclear.drawText(heading, { x: columns[i] + 8, y: 215, size: 11, font });
  });
  unclear.drawText('TEST-B01', { x: 43, y: 191, size: 11, font });
  unclear.drawText('Unclear spot', { x: 153, y: 191, size: 11, font });
  unclear.drawText('41', { x: 399, y: 191, size: 11, font });
  const parsed = await parsePdfBuffer(Buffer.from(await pdf.save()));
  assert.deepEqual(
    parsed.sheets.map((sheet) => sheet.sheetId),
    ['pdf_page_1', 'pdf_page_1_table_2'],
  );
  assert.deepEqual(
    parsed.sheets.map((sheet) => sheet.rows[0].cells.map((cell) => cell.rawValue)),
    [
      ['TEST-A01', 'Épaule à épaule', '40.5', '', '44.5'],
      ['TEST-A02', 'Cuff', '', '12.5', '13.5'],
    ],
  );
  assert.equal(parsed.pdfPages[1].needsTableReview, true);
  assert.match(parsed.warnings[0], /page 2.*couldn’t be matched/);
});

test('Milestone 7 §4: Real scan pixels, selected PDF page, manual text and cancellation', async (t) => {
  const availability = await getScanRecognitionAvailability();
  if (!availability.pdf) {
    t.skip('Tesseract English data and Poppler are needed for the scan fixture');
    return;
  }
  const source = await PDFDocument.create();
  const font = await source.embedFont(StandardFonts.Helvetica);
  source.addPage().drawText('OTHER PAGE', { x: 40, y: 700, size: 26, font });
  source.addPage().drawText('CHEST WIDTH 53.0 CM', { x: 40, y: 700, size: 26, font });
  const input = Buffer.from(await source.save());
  const pixels = execFileSync('pdftoppm', ['-f', '2', '-l', '2', '-singlefile', '-png', '-'], { input });
  const scanned = await PDFDocument.create();
  const image = await scanned.embedPng(pixels);
  const page = scanned.addPage();
  page.drawImage(image, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
  scanned.insertPage(0);

  for (const [buffer, mimeType] of [
    [pixels, 'image/png'],
    [Buffer.from(await scanned.save()), 'application/pdf'],
  ] as const) {
    const result = await executeNonAiOcr({ buffer, mimeType, pageNumber: mimeType === 'application/pdf' ? 2 : 1 });
    assert.match(result.ocrResult.recognizedText, /CHEST WIDTH 53\.0 CM/);
    assert.ok((result.ocrResult.overallConfidencePct ?? 0) > 0);
    assert.ok(result.ocrResult.lines[0].bbox);
  }

  const manual = await executeNonAiOcr({
    buffer: pixels,
    mimeType: 'image/png',
    manualOverrideText: 'Code | Measurement | S\nP01 | Chest Width | 53.0',
  });
  assert.equal(manual.ocrResult.overallConfidencePct, null);
  assert.equal(manual.ocrResult.lines[0].bbox, undefined);
  assert.equal(manual.extractedSheet?.rows[0].cells[1].rawValue, 'Chest Width');

  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    executeNonAiOcr({ buffer: pixels, mimeType: 'image/png', signal: cancelled.signal }),
    /cancelled/i,
  );
});

test('Milestone 7 §5: SVG Vector Import & Security Sanitization (Editable Shapes, Unsupported Construct Fallback & XXE/Script Blocking)', () => {
  const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620" width="1000" height="620">
    <script>alert('xss')</script>
    <filter id="blur"><feGaussianBlur stdDeviation="5" /></filter>
    <rect x="200" y="100" width="300" height="400" stroke="#1C1917" stroke-width="2" fill="none" onload="evil()" />
    <path d="M 200 100 L 500 100 L 350 50 Z" stroke="#1C1917" fill="none" />
    <circle cx="350" cy="250" r="40" stroke="#0F766E" />
    <line x1="200" y1="300" x2="500" y2="300" stroke="#1C1917" />
    <text x="250" y="290" font-size="14">POM-A01 Chest Line</text>
  </svg>`;

  const parsed = parseSvgForImport(rawSvg);
  assert.equal(parsed.svgSummary.editableShapesCount, 4); // rect, path, circle, line
  assert.equal(parsed.svgSummary.editableTextCount, 1);
  assert.ok(parsed.svgSummary.strippedSecurityThreats.includes('script_element'));
  assert.ok(parsed.svgSummary.strippedSecurityThreats.includes('inline_event_handler'));
  assert.ok(parsed.svgSummary.unsupportedConstructs.some((c) => c.includes('<filter>')));
  assert.ok(!parsed.svgSummary.sanitizedSvg.includes('<script'));
  assert.ok(!parsed.svgSummary.sanitizedSvg.includes('onload='));

  // XXE attack rejected outright
  const xxeSvg = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>`;
  assert.throws(() => parseSvgForImport(xxeSvg), /XXE|DOCTYPE|ENTITY/i);
});

test('Milestone 7 §6: Rule-Based Field Mapping, Unit Confirmation Gate, Fixed-Point Unit Conversion, Verification Protection & Transactional Commit Idempotency', async () => {
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const actorAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;

  const projects = await store.listProjects(actorAlpha);
  const starter = projects[0];
  assert.ok(starter, 'Expected starter project RUN-DEV-101');
  assert.equal(starter.baseMeasurementUnit, 'cm');

  // 1. Set POM-01 value to 52.0 cm, then mark it as customer_checked verified so we can test verification protection during import!
  const firstPom = starter.pointsOfMeasure[0];
  starter.pointsOfMeasure[0] = {
    ...firstPom,
    pomCode: 'POM-A01',
    baseSizeValue: {
      ...firstPom.baseSizeValue,
      value: 52.0,
      origin: 'user_supplied',
    },
  };
  const step1Starter = await store.updateProject(actorAlpha, {
    project: starter,
    saveRevisionSnapshot: false,
  });

  step1Starter.pointsOfMeasure[0] = {
    ...step1Starter.pointsOfMeasure[0],
    baseSizeValue: applyTraceableNumberVerification(
      step1Starter.pointsOfMeasure[0].baseSizeValue,
      { userId: actorAlpha.userId, displayName: actorAlpha.displayName, role: actorAlpha.role },
      {
        method: 'sample_garment_measure',
        basis: 'Measured on reference sample #1',
        revisionNumber: step1Starter.revisionNumber,
      },
    ),
  };
  const updatedStarter = await store.updateProject(actorAlpha, {
    project: step1Starter,
    saveRevisionSnapshot: true,
    revisionNotes: 'Baseline with verified POM-A01',
  });

  // Upload a CSV in INCHES containing an update to POM-A01 (21.0 in = 53.34 cm) and a new POM-009 (10.0 in = 25.4 cm)
  const csvInches = [
    'POM Code,Point of Measure,How to Measure,Tol -,Tol +,XS,S,M,L,XL,Internal Vendor Col',
    'POM-A01,Chest Width 1/2,Measure 2.5cm below armhole,0.5,0.5,19.0,20.0,21.0,22.0,23.0,IgnoreMe1',
    '009,Sleeve Opening Width,Measure at cuff edge,0.25,0.25,6.0,6.5,7.0,7.5,8.0,IgnoreMe2',
  ].join('\n');

  const parsedDoc = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_test_pom_1',
    projectId: updatedStarter.id,
    sourceAssetId: 'ast_test_pom_1',
    fileName: 'supplier_inches_spec.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csvInches, 'utf8'),
  });

  const savedSession = await store.saveImportSession(actorAlpha, updatedStarter.id, parsedDoc);
  assert.equal(savedSession.suggestedMapping.targetDomain, 'measurements_pom');

  // 1. Without sourceMeasurementUnit confirmed, preview plan MUST produce a blocking error!
  const unconfirmedMapping = {
    ...savedSession.suggestedMapping,
    sourceMeasurementUnit: null,
  };
  const blockedPreview = await store.generateAndSaveImportPreview(
    actorAlpha,
    updatedStarter.id,
    parsedDoc.importSessionId,
    unconfirmedMapping,
  );
  assert.equal(blockedPreview.unitConfirmed, false);
  assert.ok(blockedPreview.blockingErrors.some((e) => e.includes('Unit confirmation required')));

  // 2. Confirm sourceMeasurementUnit = 'in' (converting to project base unit 'cm')
  const confirmedMapping = {
    ...savedSession.suggestedMapping,
    sourceMeasurementUnit: 'in' as const,
    convertToProjectBaseUnit: true,
  };
  const validPreview = await store.generateAndSaveImportPreview(
    actorAlpha,
    updatedStarter.id,
    parsedDoc.importSessionId,
    confirmedMapping,
  );
  assert.equal(validPreview.unitConfirmed, true);
  assert.equal(validPreview.blockingErrors.length, 0);
  assert.equal(validPreview.records.length, 2);

  // Check Record 0 (POM-A01): matches existing verified POM-A01, so default recommendedAction is 'keep_existing_skip'!
  const rec0 = validPreview.records[0];
  assert.equal(rec0.entityKeyCode, 'POM-A01');
  assert.equal(rec0.invalidatesVerifiedData, true);
  assert.equal(rec0.recommendedAction, 'keep_existing_skip');

  // Check exact fixed-point conversion on Record 1 (009): 7.0 in -> 17.78 cm
  const rec1 = validPreview.records[1];
  assert.equal(rec1.entityKeyCode, '009'); // Leading zero preserved!
  assert.equal(rec1.recommendedAction, 'add_new');
  const baseDiffRec1 = rec1.fieldDiffs.find((d) => d.fieldKey === 'baseSizeValue');
  assert.equal(baseDiffRec1?.incomingNormalizedValue, 17.78);
  assert.equal(baseDiffRec1?.provenance.originalExtractedValue, '7.0');
  assert.equal(baseDiffRec1?.provenance.originalUnit, 'in');
  assert.equal(baseDiffRec1?.provenance.targetUnit, 'cm');

  // 3. Attempting to force 'update_existing' on verified POM-A01 WITHOUT userConfirmedVerificationInvalidation must throw!
  await assert.rejects(
    () =>
      store.commitImportPlanTransactionally(actorAlpha, updatedStarter.id, parsedDoc.importSessionId, {
        previewPlanId: validPreview.previewPlanId,
        expectedProjectRevision: updatedStarter.revisionNumber,
        idempotencyKey: 'idem_fail_verif',
        userConfirmedCommit: true,
        userConfirmedVerificationInvalidation: false,
        rowActionOverrides: { '0': 'update_existing' },
      }),
    /overwrites previously verified manufacturing data/i,
  );

  const { ocrResult } = await executeNonAiOcr({
    buffer: Buffer.from(csvInches),
    mimeType: 'text/csv',
    manualOverrideText: 'Sleeve opening measured again',
  });
  const originalSession = await store.getImportSession(actorAlpha, updatedStarter.id, parsedDoc.importSessionId);
  await store.updateImportSessionParsedDoc(
    actorAlpha,
    updatedStarter.id,
    parsedDoc.importSessionId,
    {
      ...parsedDoc,
      ocrResult,
    },
    originalSession.parsedDocumentJson,
  );
  await assert.rejects(
    () =>
      store.commitImportPlanTransactionally(actorAlpha, updatedStarter.id, parsedDoc.importSessionId, {
        previewPlanId: validPreview.previewPlanId,
        expectedProjectRevision: updatedStarter.revisionNumber,
        idempotencyKey: 'obsolete_preview',
        userConfirmedCommit: true,
        userConfirmedVerificationInvalidation: true,
        rowActionOverrides: { '0': 'update_existing' },
      }),
    OptimisticConcurrencyError,
  );
  assert.equal(
    (await store.getProjectById(actorAlpha, updatedStarter.id)).revisionNumber,
    updatedStarter.revisionNumber,
  );
  assert.equal((await store.listImportHistoryForProject(actorAlpha, updatedStarter.id)).length, 0);
  const freshPreview = await store.generateAndSaveImportPreview(
    actorAlpha,
    updatedStarter.id,
    parsedDoc.importSessionId,
    confirmedMapping,
  );

  // 4. Commit the current preview with verification invalidation confirmed.
  const commitRes = await store.commitImportPlanTransactionally(
    actorAlpha,
    updatedStarter.id,
    parsedDoc.importSessionId,
    {
      previewPlanId: freshPreview.previewPlanId,
      expectedProjectRevision: updatedStarter.revisionNumber,
      idempotencyKey: 'idem_commit_1',
      userConfirmedCommit: true,
      userConfirmedVerificationInvalidation: true,
      rowActionOverrides: { '0': 'update_existing' },
    },
  );

  assert.equal(commitRes.wasIdempotentReplay, false);
  assert.equal(commitRes.project.revisionNumber, updatedStarter.revisionNumber + 1);
  assert.equal(commitRes.importJob.acceptedRecordsCount, 2);

  // Verify POM-A01 was updated to 53.34 cm (21.0 in), marked reference_derived & unverified, with invalidation audit preserved
  const afterPomA01 = commitRes.project.pointsOfMeasure.find((p) => p.pomCode === 'POM-A01');
  assert.ok(afterPomA01);
  assert.equal(afterPomA01.baseSizeValue.value, 53.34);
  assert.equal(afterPomA01.baseSizeValue.origin, 'reference_derived');
  assert.equal(afterPomA01.baseSizeValue.verificationStatus, 'unverified');
  assert.ok(afterPomA01.baseSizeValue.verificationMeta?.invalidatedAt);
  assert.equal(afterPomA01.baseSizeValue.importProvenance?.fileName, 'supplier_inches_spec.csv');

  // Verify POM '009' was added with leading zero intact
  const afterPom009 = commitRes.project.pointsOfMeasure.find((p) => p.pomCode === '009');
  assert.ok(afterPom009);
  assert.equal(afterPom009.baseSizeValue.value, 17.78);
  assert.equal(afterPom009.baseSizeValue.origin, 'reference_derived');
  assert.equal(afterPom009.baseSizeValue.verificationStatus, 'unverified');

  // 5. Idempotent replay with same idempotencyKey returns exact same job & revision without re-applying
  const replayRes = await store.commitImportPlanTransactionally(
    actorAlpha,
    updatedStarter.id,
    parsedDoc.importSessionId,
    {
      previewPlanId: freshPreview.previewPlanId,
      expectedProjectRevision: updatedStarter.revisionNumber,
      idempotencyKey: 'idem_commit_1',
      userConfirmedCommit: true,
      userConfirmedVerificationInvalidation: true,
      rowActionOverrides: { '0': 'update_existing' },
    },
  );
  assert.equal(replayRes.wasIdempotentReplay, true);
  assert.equal(replayRes.project.revisionNumber, commitRes.project.revisionNumber);

  // 6. Stale expectedProjectRevision with a new idempotencyKey throws 409 OptimisticConcurrencyError
  await assert.rejects(
    () =>
      store.commitImportPlanTransactionally(actorAlpha, updatedStarter.id, parsedDoc.importSessionId, {
        previewPlanId: freshPreview.previewPlanId,
        expectedProjectRevision: updatedStarter.revisionNumber, // stale!
        idempotencyKey: 'idem_stale_rev',
        userConfirmedCommit: true,
        userConfirmedVerificationInvalidation: true,
        rowActionOverrides: {},
      }),
    (err: unknown) => err instanceof OptimisticConcurrencyError,
  );
});

test('Importing measurements preserves their units through preview, save, and later updates', async () => {
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const projectId = 'prj_dev_starter_01';

  async function importRows(sessionId: string, text: string, convertToProjectBaseUnit: boolean) {
    const parsedDoc = await parseUploadedDocumentBuffer({
      importSessionId: sessionId,
      projectId,
      sourceAssetId: 'fictional_units',
      fileName: 'unit-check.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(text),
    });
    const { suggestedMapping } = await store.saveImportSession(actor, projectId, parsedDoc);
    const preview = await store.generateAndSaveImportPreview(actor, projectId, sessionId, {
      ...suggestedMapping,
      convertToProjectBaseUnit,
    });
    assert.deepEqual(preview.blockingErrors, []);
    await store.commitImportPlanTransactionally(actor, projectId, sessionId, {
      previewPlanId: preview.previewPlanId,
      expectedProjectRevision: preview.basedOnProjectRevision,
      idempotencyKey: sessionId,
      userConfirmedCommit: true,
      userConfirmedVerificationInvalidation: false,
      rowActionOverrides: {},
    });
    return { preview, project: await store.getProjectById(actor, projectId) };
  }

  const first = await importRows(
    'units_import_initial',
    [
      'POM Code,Point of Measure,Unit,M,L',
      'UNIT-MM,Fictional shoulder,mm,450,470',
      'UNIT-IN,Fictional opening,in,11,12',
      'UNIT-BLANK,Fictional hem,,43,45',
    ].join('\n'),
    false,
  );
  assert.equal(first.preview.records[2].recommendedAction, 'reject_invalid');
  assert.match(first.preview.records[2].validationErrors[0], /No unit is given/);
  assert.deepEqual(
    first.project.pointsOfMeasure
      .filter((pom) => pom.pomCode.startsWith('UNIT-'))
      .map((pom) => [pom.pomCode, pom.unit, pom.baseSizeValue.value]),
    [
      ['UNIT-MM', 'mm', 450],
      ['UNIT-IN', 'in', 11],
    ],
  );

  const second = await importRows(
    'units_import_update',
    ['POM Code,Point of Measure,Unit,M', 'UNIT-MM,Fictional shoulder,cm,46'].join('\n'),
    true,
  );
  const updated = second.project.pointsOfMeasure.find((pom) => pom.pomCode === 'UNIT-MM');
  assert.equal(updated?.unit, 'mm');
  assert.equal(updated?.baseSizeValue.value, 460);
  assert.equal(updated?.gradedValues.L.value, 470);
  assert.equal(second.preview.records[0].measurementUnit, 'mm');
});

test('Measurement import fills blanks, distinguishes codes, and protects supplied sizes during linked calculations', async () => {
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const original = await store.getProjectById(actor, 'prj_dev_starter_01');
  const template = original.pointsOfMeasure[0];
  const make = (code: string, name: string, base: number, changes: Partial<PointOfMeasure>): PointOfMeasure => ({
    ...template,
    id: code,
    pomCode: code,
    name,
    unit: 'cm',
    gradedValues: {},
    baseSizeValue: createUserTraceableNumber(base, actor.userId),
    ...changes,
  });
  const root = make('IMP-A', 'Chest', 50, { gradingMethod: 'incremental', stepIncrement: 2 });
  const linked = make('IMP-B', 'Seam', 51, { gradingMethod: 'formula', gradingFormula: 'IMP_A + 1' });
  const downstream = make('IMP-C', 'Armhole', 52, { gradingMethod: 'formula', gradingFormula: 'IMP_B + 1' });
  const blank = make('IMP-D', 'Neck', 29, { gradingMethod: 'manual' });
  const { poms } = recalculateAllProjectPoms(
    [downstream, linked, root, blank],
    original.sizeSystem.sizes,
    actor.userId,
    1,
  );
  poms[1].gradedValues.L = applyTraceableNumberVerification(poms[1].gradedValues.L, actor, {
    method: 'sample_garment_measure',
    basis: 'Fictional initial check',
    revisionNumber: 1,
  });
  await store.updateProject(actor, {
    project: { ...original, baseMeasurementUnit: 'cm', pointsOfMeasure: poms },
    expectedUpdatedAt: original.updatedAt,
  });
  const parsedDoc = await parseUploadedDocumentBuffer({
    importSessionId: 'linked_grading_import',
    projectId: original.id,
    sourceAssetId: 'fictional_chart',
    fileName: 'supplier-size-chart.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'POM Code,Point of Measure,Unit,M,L',
        'IMP-A,Chest,mm,500,550',
        'IMP-D,Neck,cm,29,31',
        'IMP-E,Neck,cm,33.1234,35',
        'IMP-BAD,Faulty,cm,0,500000',
      ].join('\n'),
    ),
  });
  const { suggestedMapping } = await store.saveImportSession(actor, original.id, parsedDoc);
  const plan = await store.generateAndSaveImportPreview(
    actor,
    original.id,
    parsedDoc.importSessionId,
    suggestedMapping,
  );
  assert.deepEqual(plan.blockingErrors, []);
  assert.deepEqual(
    plan.records.map((row) => row.recommendedAction),
    ['update_existing', 'update_existing', 'add_new', 'reject_invalid'],
  );
  assert.equal(plan.records[2].existingEntityId, null);
  assert.deepEqual(plan.records[0].affectedFormulaPomCodes, ['IMP-B', 'IMP-C']);
  assert.equal(plan.records[0].mayChangeCheckedGrades, true);
  const request = {
    previewPlanId: plan.previewPlanId,
    expectedProjectRevision: plan.basedOnProjectRevision,
    idempotencyKey: 'linked-grading-import',
    userConfirmedCommit: true,
    userConfirmedVerificationInvalidation: false,
    rowActionOverrides: {},
  };
  await assert.rejects(
    () => store.commitImportPlanTransactionally(actor, original.id, parsedDoc.importSessionId, request),
    /change the checked measurement IMP-B, size L/,
  );
  const unchanged = await store.getProjectById(actor, original.id);
  assert.equal(unchanged.pointsOfMeasure[1].gradedValues.L.value, 53);
  assert.equal(unchanged.pointsOfMeasure[1].gradedValues.L.verificationStatus, 'customer_checked');
  const { project } = await store.commitImportPlanTransactionally(actor, original.id, parsedDoc.importSessionId, {
    ...request,
    userConfirmedVerificationInvalidation: true,
  });
  assert.deepEqual(
    project.pointsOfMeasure.map((pom) => pom.gradedValues.L.value),
    [57, 56, 55, 31, 35],
  );
  assert.equal(project.pointsOfMeasure[1].gradedValues.L.verificationStatus, 'unverified');
  assert.equal(project.pointsOfMeasure[2].gradedValues.L.importProvenance?.fileName, parsedDoc.fileName);
  assert.equal(project.pointsOfMeasure[2].manualSizeOverrides?.L, true);
  assert.equal(project.pointsOfMeasure[4].baseSizeValue.value, 33.1234);
  assert.equal(project.pointsOfMeasure[4].toleranceMinus.value, null);
  assert.equal(project.pointsOfMeasure[4].tolerancePlus.value, null);
  const recalculated = recalculateAllProjectPoms(project.pointsOfMeasure, project.sizeSystem.sizes, actor.userId, 2);
  assert.equal(recalculated.poms[2].gradedValues.L.value, 55);
});

test('Replacing a checked part quantity or its unit requires confirmation and clears the check', async () => {
  const store = new SqliteTechPackStore(':memory:');
  try {
    store.seedDevelopmentStarterIfEmpty();
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.getProjectById(actor, 'prj_dev_starter_01');
    const part = must(
      project.bomEntries.find((entry) => entry.consumptionUnit === 'm'),
      'bom entry with unit m',
    );
    part.verificationStatus = 'customer_checked';
    part.consumptionPerUnit = createUserTraceableNumber(2.5, actor.userId);
    const parsedDoc = await parseUploadedDocumentBuffer({
      importSessionId: 'checked-part-quantity',
      projectId: project.id,
      sourceAssetId: 'supplier-qty',
      fileName: 'Fictional quantities.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`Part Code,Component Name,Consumption,Unit\n${part.partCode},Fictional fastening,5,pcs`),
    });
    const mappingConfig = proposeColumnMappings({ sheet: parsedDoc.sheets[0], targetDomain: 'bom', project });
    const previewPlan = buildImportPreviewPlan({ actor, project, parsedDoc, mappingConfig });
    assert.equal(previewPlan.records[0].recommendedAction, 'keep_existing_skip');
    assert.equal(previewPlan.records[0].invalidatesVerifiedData, true);
    const apply = (confirm: boolean) =>
      applyImportPlanToProject({
        actor,
        project,
        parsedDoc,
        previewPlan,
        commitRequest: {
          previewPlanId: previewPlan.previewPlanId,
          expectedProjectRevision: previewPlan.basedOnProjectRevision,
          idempotencyKey: 'changed-part-unit',
          userConfirmedCommit: true,
          userConfirmedVerificationInvalidation: confirm,
          rowActionOverrides: { 0: 'update_existing' },
        },
      });
    assert.throws(() => apply(false), /explicitly confirm verification invalidation/);
    const updated = must(
      apply(true).updatedProject.bomEntries.find((entry) => entry.id === part.id),
      'updated bom entry',
    );
    assert.equal(updated.consumptionPerUnit.value, 5);
    assert.equal(updated.consumptionUnit, 'pcs');
    assert.equal(updated.verificationStatus, 'unverified');
  } finally {
    store.driver.close?.();
  }
});

test('importing parts prefers their codes and holds every repeated source row', async () => {
  const store = new SqliteTechPackStore(':memory:');
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const project = await store.createProject(actor, {
    styleCode: 'IMPORT-ID-01',
    styleName: 'Fictional parts',
    categoryId: 'training_apparel',
  });
  const part = project.bomEntries[0];
  const saved = await store.updateProject(actor, {
    project: {
      ...project,
      bomEntries: [
        { ...part, id: 'part-one', partCode: 'TAPE-01', componentName: 'Tape' },
        { ...part, id: 'part-two', partCode: 'TAPE-02', componentName: 'Tape' },
      ],
    },
    expectedUpdatedAt: project.updatedAt,
  });
  const parsed = await parseUploadedDocumentBuffer({
    importSessionId: 'test_part_identity',
    projectId: saved.id,
    sourceAssetId: 'fictional_source',
    fileName: 'parts.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'Part Code,Component Name,Consumption,Unit,Category',
        'tape-02,Tape,1.2,m,Elastic / Tape',
        'TAPE-03,Tape,1.4,m,Rib / Trim Fabric',
        'TAPE-01,,1.1,m',
        ',Tape,1.5,m',
        'TAPE-04,Duplicate first,1.6,m',
        'TAPE-04,Duplicate second,1.7,m',
      ].join('\n'),
    ),
  });
  const { suggestedMapping } = await store.saveImportSession(actor, saved.id, parsed);
  const plan = await store.generateAndSaveImportPreview(actor, saved.id, parsed.importSessionId, suggestedMapping);
  assert.deepEqual(
    plan.records.map((record) => [record.recommendedAction, record.existingEntityId]),
    [
      ['update_existing', 'part-two'],
      ['add_new', null],
      ['update_existing', 'part-one'],
      ['reject_invalid', null],
      ['reject_invalid', null],
      ['reject_invalid', null],
    ],
  );
  const commit = {
    previewPlanId: plan.previewPlanId,
    expectedProjectRevision: saved.revisionNumber,
    idempotencyKey: 'identity-test-skip-all',
    userConfirmedCommit: true,
    userConfirmedVerificationInvalidation: false,
    rowActionOverrides: { '0': 'keep_existing_skip', '1': 'keep_existing_skip', '2': 'keep_existing_skip' },
  } as const;
  await assert.rejects(
    store.commitImportPlanTransactionally(actor, saved.id, parsed.importSessionId, commit),
    /No rows were ready/,
  );
  assert.equal((await store.getProjectById(actor, saved.id)).revisionNumber, saved.revisionNumber);

  const outcome = await store.commitImportPlanTransactionally(actor, saved.id, parsed.importSessionId, {
    ...commit,
    idempotencyKey: 'identity-test-apply-matched',
    rowActionOverrides: {},
  });
  assert.deepEqual(
    outcome.project.bomEntries.map((entry) => [entry.partCode, entry.componentName, entry.consumptionPerUnit.value]),
    [
      ['TAPE-01', 'Tape', 1.1],
      ['TAPE-02', 'Tape', 1.2],
      ['TAPE-03', 'Tape', 1.4],
    ],
  );
  assert.deepEqual(
    outcome.project.bomEntries.map((entry) => entry.componentCategory),
    [part.componentCategory, 'elastic_tape', 'rib_trim_fabric'],
  );
});

test('saving supplier notes as extra fields leaves the standard rows alone and updates the matching extra field', async () => {
  const store = new SqliteTechPackStore(':memory:');
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const project = await store.createProject(actor, {
    styleCode: 'IMPORT-EXTRA',
    styleName: 'Fictional supplier notes',
    categoryId: 'training_apparel',
  });
  let importCount = 0;
  const preview = async (note: string) => {
    const parsed = await parseUploadedDocumentBuffer({
      importSessionId: `test_extra_note_${++importCount}`,
      projectId: project.id,
      sourceAssetId: 'fictional_source',
      fileName: 'sewing.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`Operation Code,Area,Supplier note,Tape-note\nSEW-NOTE,Side seam,${note},Inside fold`),
    });
    const { suggestedMapping } = await store.saveImportSession(actor, project.id, parsed);
    const plan = await store.generateAndSaveImportPreview(actor, project.id, parsed.importSessionId, {
      ...suggestedMapping,
      columnRules: suggestedMapping.columnRules.map((rule) =>
        ['Supplier note', 'Tape-note'].includes(rule.sourceHeader)
          ? { ...rule, targetField: 'custom_field', customFieldLabel: rule.sourceHeader }
          : rule,
      ),
    });
    return { parsed, plan };
  };
  const commit = (fixture: Awaited<ReturnType<typeof preview>>, confirmed: boolean) =>
    store.commitImportPlanTransactionally(actor, project.id, fixture.parsed.importSessionId, {
      previewPlanId: fixture.plan.previewPlanId,
      expectedProjectRevision: fixture.plan.basedOnProjectRevision,
      idempotencyKey: fixture.plan.previewPlanId,
      userConfirmedCommit: true,
      userConfirmedVerificationInvalidation: confirmed,
      rowActionOverrides: { '0': 'create_custom_field' },
    });

  const first = await preview('Leave the seal flat');
  assert.deepEqual(first.plan.blockingErrors, []);
  assert.deepEqual(
    first.plan.records[0].fieldDiffs.filter((diff) => diff.customField).map((diff) => diff.incomingNormalizedValue),
    ['Leave the seal flat', 'Inside fold'],
  );
  const { project: withNotes } = await commit(first, false);
  assert.deepEqual(withNotes.constructionSpecs, project.constructionSpecs);
  const section = withNotes.customSections.find((item) => item.id === 'csec_imported_specs');
  assert.ok(section);
  const [saved] = section.fields;
  await store.updateProject(actor, {
    project: {
      ...withNotes,
      customSections: withNotes.customSections.map((item) =>
        item.id === section.id
          ? {
              ...item,
              fields: item.fields.map((field) =>
                field.id === saved.id
                  ? {
                      ...field,
                      value: { ...field.value, verificationStatus: 'verified' },
                    }
                  : field,
              ),
            }
          : item,
      ),
    },
    expectedUpdatedAt: withNotes.updatedAt,
  });
  const changed = await preview('Move the seal to the side');
  assert.equal(changed.plan.records[0].recommendedAction, 'keep_existing_skip');
  await assert.rejects(commit(changed, false), /confirm verification invalidation/);
  const { project: updated } = await commit(changed, true);
  const fields = updated.customSections.find((item) => item.id === section.id)?.fields ?? [];
  assert.deepEqual(
    fields.map((field) => [field.id, field.value.value]),
    [
      [saved.id, 'Move the seal to the side'],
      [section.fields[1].id, 'Inside fold'],
    ],
  );
  assert.equal(fields[0].value.verificationStatus, 'unverified');
});

test('sewing import keeps the operation category and stitch units and protects a checked stitch class', async () => {
  const store = new SqliteTechPackStore(':memory:');
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const project = await store.createProject(actor, {
    styleCode: 'IMPORT-SEWING',
    styleName: 'Fictional sewing operations',
    categoryId: 'training_apparel',
  });
  const checked = await store.updateProject(actor, {
    project: {
      ...project,
      constructionSpecs: [
        {
          ...project.constructionSpecs[0],
          operationCode: 'SEW-CHECKED',
          stitchTypeIsoCode: '301',
          iso4915Verified: true,
          iso4916Verified: true,
          operationCategory: 'Seam join',
        },
      ],
    },
    expectedUpdatedAt: project.updatedAt,
  });
  const parsed = await parseUploadedDocumentBuffer({
    importSessionId: 'test_sewing_values',
    projectId: project.id,
    sourceAssetId: 'fictional_source',
    fileName: 'sewing.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'Operation Code,Area,Operation Category,Stitch Type,Stitches per 3 cm',
        'SEW-CHECKED,,,401,',
        'SEW-NEW,Side seam,Hemming,514,18',
        'SEW-CONFLICT,Sleeve,Assembly,514,12 SPI',
      ].join('\n'),
    ),
  });
  const { suggestedMapping } = await store.saveImportSession(actor, project.id, parsed);
  const plan = await store.generateAndSaveImportPreview(actor, project.id, parsed.importSessionId, suggestedMapping);
  assert.deepEqual(
    plan.records.map((record) => record.recommendedAction),
    ['keep_existing_skip', 'add_new', 'reject_invalid'],
  );
  const request = {
    previewPlanId: plan.previewPlanId,
    expectedProjectRevision: checked.revisionNumber,
    idempotencyKey: 'apply-sewing-values',
    userConfirmedCommit: true,
    userConfirmedVerificationInvalidation: false,
    rowActionOverrides: { '0': 'update_existing' },
  } as const;
  await assert.rejects(
    store.commitImportPlanTransactionally(actor, project.id, parsed.importSessionId, request),
    /confirm verification invalidation/,
  );
  const { project: saved } = await store.commitImportPlanTransactionally(actor, project.id, parsed.importSessionId, {
    ...request,
    userConfirmedVerificationInvalidation: true,
  });
  const [updated, added] = saved.constructionSpecs;
  assert.equal(saved.constructionSpecs.length, 2);
  assert.equal(updated.operationCategory, 'Seam join');
  assert.equal(updated.stitchTypeIsoCode, '401');
  assert.equal(updated.iso4915Verified, false);
  assert.equal(updated.iso4916Verified, true);
  assert.equal(added.operationCategory, 'Hemming');
  assert.equal(added.stitchesPerInchOrCm.value, '18 stitches/3 cm');
});

test('colour import preserves working status and holds invalid supplier values', async () => {
  const store = new SqliteTechPackStore(':memory:');
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const project = await store.createProject(actor, {
    styleCode: 'IMPORT-COLOUR-01',
    styleName: 'Fictional colours',
    categoryId: 'training_apparel',
  });
  const parsed = await parseUploadedDocumentBuffer({
    importSessionId: 'test_colour_values',
    projectId: project.id,
    sourceAssetId: 'fictional_source',
    fileName: 'colours.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'Colorway Code,Colorway Name,Status,Hex',
        'TEST-DROP,Dropped option,Dropped,',
        'TEST-PLAN,Unspecified option,,',
        'TEST-HEX,Invalid screen colour,Active,banana',
        'TEST-STATE,Invalid status,Approved,',
      ].join('\n'),
    ),
  });
  const { suggestedMapping } = await store.saveImportSession(actor, project.id, parsed);
  const plan = await store.generateAndSaveImportPreview(actor, project.id, parsed.importSessionId, suggestedMapping);
  assert.deepEqual(
    plan.records.map((record) => record.recommendedAction),
    ['add_new', 'add_new', 'reject_invalid', 'reject_invalid'],
  );
  const result = await store.commitImportPlanTransactionally(actor, project.id, parsed.importSessionId, {
    previewPlanId: plan.previewPlanId,
    expectedProjectRevision: project.revisionNumber,
    idempotencyKey: 'apply-colour-values',
    userConfirmedCommit: true,
    userConfirmedVerificationInvalidation: false,
    rowActionOverrides: {},
  });
  assert.deepEqual(
    result.project.colorways
      .filter((colour) => colour.code.startsWith('TEST-'))
      .map((colour) => [colour.code, colour.status, colour.hexPreview]),
    [
      ['TEST-DROP', 'dropped', null],
      ['TEST-PLAN', 'planned', null],
    ],
  );
});

test('Milestone 7 §7: RBAC, Cross-Tenant Isolation, Mapping Profile Persistence & .runpack.json Safe Non-Overwriting Clone Import', async () => {
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const actorAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const actorBeta = DEV_FIXTURE_IDENTITIES.customer_beta;

  const alphaProjects = await store.listProjects(actorAlpha);
  const alphaProject = alphaProjects[0];

  // 1. Save a mapping profile under Customer Alpha
  const dummySheet = (await parseCsvForTest(Buffer.from('POM Code,Point of Measure,M\nPOM-01,Chest,52', 'utf8')))
    .sheets[0];
  const suggested = proposeColumnMappings({ sheet: dummySheet, project: alphaProject });
  const savedProfile = await store.saveMappingProfile(actorAlpha, {
    name: 'Atelier Nord Standard POM CSV',
    description: 'Metric POM profile',
    targetDomain: 'measurements_pom',
    config: suggested,
  });
  assert.equal(savedProfile.version, 1);

  // Customer Beta cannot see, modify, or delete Customer Alpha's mapping profile
  const betaProfiles = await store.listSavedMappingProfiles(actorBeta);
  assert.equal(betaProfiles.length, 0);
  await assert.rejects(
    () => store.deleteMappingProfile(actorBeta, savedProfile.id),
    (err: unknown) => err instanceof AuthorizationError,
  );

  // Customer Beta cannot create an import session or read import history on Customer Alpha's project
  await assert.rejects(
    () => store.listImportHistoryForProject(actorBeta, alphaProject.id),
    (err: unknown) => err instanceof AuthorizationError,
  );

  // 2. Export Customer Alpha's project as .runpack.json and import it as a cloned project under Customer Beta
  const revisions = await store.listRevisions(actorAlpha, alphaProject.id);
  const archive = backupRestoreService.createPortableArchive(actorAlpha, alphaProject, revisions);
  const rawArchiveJson = JSON.stringify(archive);

  const cloneResult = await store.importPortableArchiveAsNewProject(actorBeta, {
    rawArchiveJson,
    customStyleCode: 'VTX-CLONE-201',
    customStyleName: 'Vertex Cloned Performance Tee',
  });

  // Verify non-overwriting clone guarantees:
  assert.notEqual(cloneResult.project.id, alphaProject.id);
  assert.equal(cloneResult.project.organizationId, actorBeta.organizationId);
  assert.equal(cloneResult.project.ownerUserId, actorBeta.userId);
  assert.equal(cloneResult.project.style.styleCode, 'VTX-CLONE-201');
  assert.equal(cloneResult.project.lifecycleState, 'draft');
  assert.ok(cloneResult.remappedEntitiesSummary.remappedPomsCount > 0);

  // Original project under Customer Alpha remains 100% untouched
  const alphaAfter = await store.getProjectById(actorAlpha, alphaProject.id);
  assert.equal(alphaAfter.organizationId, actorAlpha.organizationId);
  assert.equal(alphaAfter.style.styleCode, alphaProject.style.styleCode);

  // Tampered archive checksum is rejected
  const tamperedArchive = {
    ...archive,
    project: {
      ...archive.project,
      style: { ...archive.project.style, styleName: 'Tampered Name' },
    },
  };
  assert.throws(
    () =>
      preparePortableArchiveClone({
        actor: actorBeta,
        rawArchiveJson: JSON.stringify(tamperedArchive),
      }),
    /checksum mismatch/i,
  );
});

test('Milestone 7 §8: Performance Benchmarks (500-Row CSV Parse + Reconciliation & 300-Row XLSX Parse)', async () => {
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const project = (await store.listProjects(actor))[0];

  // 1. 500-Row CSV Parse + Dry-Run Reconciliation Benchmark (< 1000ms)
  const csvRows = ['POM Code,Point of Measure,Tol -,Tol +,S,M,L'];
  for (let i = 1; i <= 500; i++) {
    csvRows.push(
      `POM-B${String(i).padStart(3, '0')},Benchmark Measurement Point ${i},0.5,0.5,${40 + (i % 10)},${42 + (i % 10)},${44 + (i % 10)}`,
    );
  }
  const csvBuf = Buffer.from(csvRows.join('\n'), 'utf8');

  const t0 = performance.now();
  const parsedDoc = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_bench_500',
    projectId: project.id,
    sourceAssetId: 'ast_bench_500',
    fileName: 'benchmark_500_poms.csv',
    mimeType: 'text/csv',
    buffer: csvBuf,
  });
  const mapping = proposeColumnMappings({
    sheet: parsedDoc.sheets[0],
    project,
  });
  mapping.sourceMeasurementUnit = 'cm';
  const plan = buildImportPreviewPlan({
    actor,
    project,
    parsedDoc,
    mappingConfig: mapping,
  });
  const elapsedCsvMs = performance.now() - t0;

  assert.equal(plan.records.length, 500);
  assert.ok(
    elapsedCsvMs < 1500,
    `Expected 500-row CSV parse + reconciliation preview in < 1500ms, took ${elapsedCsvMs.toFixed(1)}ms`,
  );

  // 2. 300-Row Excel (.xlsx) Parse Benchmark (< 2000ms)
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('BOM 300 Rows');
  ws.addRow(['Part Code', 'Component Name', 'Placement', 'Consumption', 'Unit', 'Wastage %']);
  for (let i = 1; i <= 300; i++) {
    ws.addRow([`BOM-${i}`, `Trim Component ${i}`, 'Seam Placement', 1.5, 'pcs', 3.0]);
  }
  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

  const t1 = performance.now();
  const parsedXlsx = await parseXlsxBuffer(xlsxBuf);
  const elapsedXlsxMs = performance.now() - t1;

  assert.equal(parsedXlsx.sheets[0].rows.length, 300);
  assert.ok(elapsedXlsxMs < 2000, `Expected 300-row XLSX parse in < 2000ms, took ${elapsedXlsxMs.toFixed(1)}ms`);
});

test('Import preview helpers deduplicate repeated keys and filter visible fields consistently', () => {
  assert.deepEqual(
    withUniqueKeys(['Missing unit', 'Invalid value', 'Missing unit', 'Missing unit'], (msg) => msg),
    [
      { key: 'Missing unit', item: 'Missing unit' },
      { key: 'Invalid value', item: 'Invalid value' },
      { key: 'Missing unit-1', item: 'Missing unit' },
      { key: 'Missing unit-2', item: 'Missing unit' },
    ],
  );

  const makeDiff = (overrides: Partial<ReconciledFieldDiff>): ReconciledFieldDiff => ({
    fieldKey: 'name',
    fieldLabel: 'Name',
    existingValue: null,
    incomingRawValue: '50',
    incomingNormalizedValue: 50,
    hasConflictWithExisting: false,
    invalidatesPriorVerification: false,
    provenance: {
      sourceAssetId: 'ast_1',
      fileName: 'spec.csv',
      mimeFormat: 'text/csv',
      fileSha256Hex: '1234567890abcdef',
      importedBy: 'user_test',
      importedAt: '2026-01-01T00:00:00.000Z',
      importOperationId: 'job_1',
      sourceWorksheet: 'Sheet 1',
      sourceCellOrRange: 'C2',
      originalExtractedValue: '50',
      normalizedValue: 50,
      userVerificationDecision: 'user_confirmed_mapping',
    },
    ...overrides,
  });

  const baseSizeDiff = makeDiff({
    fieldKey: 'baseSizeValue',
    fieldLabel: 'Base size (M)',
    incomingNormalizedValue: 50,
  });
  const duplicateBaseSizeColumn = makeDiff({
    fieldKey: 'size:M',
    fieldLabel: 'Size M',
    incomingNormalizedValue: 50,
  });
  const differentCellBaseSizeColumn = makeDiff({
    fieldKey: 'size:M',
    fieldLabel: 'Size M (alt)',
    incomingNormalizedValue: 50,
    provenance: {
      ...baseSizeDiff.provenance,
      sourceCellOrRange: 'D2',
    },
  });
  const differentValueBaseSizeColumn = makeDiff({
    fieldKey: 'size:M',
    fieldLabel: 'Size M (override)',
    incomingNormalizedValue: 51,
  });
  const otherSizeColumn = makeDiff({
    fieldKey: 'size:L',
    fieldLabel: 'Size L',
    incomingNormalizedValue: 52,
    provenance: {
      ...baseSizeDiff.provenance,
      sourceCellOrRange: 'E2',
    },
  });
  const customFieldDiff = makeDiff({
    fieldKey: 'custom:mill_note',
    fieldLabel: 'Mill note',
    incomingRawValue: 'Pre-wash',
    incomingNormalizedValue: 'Pre-wash',
    customField: { id: 'cf_mill_note', label: 'Mill note' },
    provenance: {
      ...baseSizeDiff.provenance,
      sourceCellOrRange: 'F2',
    },
  });

  const diffs = [
    baseSizeDiff,
    duplicateBaseSizeColumn,
    differentCellBaseSizeColumn,
    differentValueBaseSizeColumn,
    otherSizeColumn,
    customFieldDiff,
  ];

  // Standard action drops only the exact duplicate size:M matching baseSizeValue's cell and value.
  assert.deepEqual(
    filterVisibleImportFields(diffs, 'add_new', 'M').map((diff) => diff.fieldLabel),
    ['Base size (M)', 'Size M (alt)', 'Size M (override)', 'Size L', 'Mill note'],
  );

  // Without a baseSizeCode, no size column is deduplicated.
  assert.deepEqual(
    filterVisibleImportFields([baseSizeDiff, duplicateBaseSizeColumn], 'update_existing').map(
      (diff) => diff.fieldLabel,
    ),
    ['Base size (M)', 'Size M'],
  );

  // Without a baseSizeValue diff, the base size column stays visible.
  assert.deepEqual(
    filterVisibleImportFields([duplicateBaseSizeColumn, otherSizeColumn], 'add_new', 'M').map(
      (diff) => diff.fieldLabel,
    ),
    ['Size M', 'Size L'],
  );

  // create_custom_field action shows only custom fields.
  assert.deepEqual(
    filterVisibleImportFields(diffs, 'create_custom_field', 'M').map((diff) => diff.fieldKey),
    ['custom:mill_note'],
  );
});
