import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { createTechPackExpressApp } from '../../server';
import { buildInitialCategoryStructures } from '../domain/categories';
import {
  buildBomCsv,
  buildPomCsv,
  buildTechPackExcelWorkbook,
  escapeCsvFormulaCell,
} from '../domain/excelExportEngine';
import { FactoryEngineeringOverlaySchema } from '../domain/factoryOverlaySchemas';
import { buildLineSheetPdf } from '../domain/lineSheetPdfEngine';
import { createSampleRound, evaluateSampleMeasurementForSize } from '../domain/sampleEngine';
import { CURRENT_SCHEMA_VERSION, createUserTraceableString, TechPackProjectSchema } from '../domain/schemas';
import { buildProjectAssetsZip } from '../server/artworkBundleService';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { buildBatchExportZip } from '../server/batchExportService';
import {
  EphemeralFilesystemR2Driver,
  type IR2CompatibleObjectStorageDriver,
  NodeSqliteD1Driver,
} from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { must } from './testHelpers';

const NOW = '2026-12-17T00:00:00.000Z';

function buildSampleJacketProject() {
  const s = buildInitialCategoryStructures('jackets_outerwear', 'usr_1', NOW, 'in');
  const cwId = 'cw_obsidian';
  return TechPackProjectSchema.parse({
    id: 'prj_export_15',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_alpha',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 3,
    revisionLabel: 'Rev 3.0',
    style: {
      styleCode: 'RUN-EXP-15',
      styleName: 'Storm Shell Jacket',
      categoryId: 'jackets_outerwear',
      productSummary: '3-layer waterproof alpine shell',
    },
    organization: { folder: 'Outerwear' },
    baseMeasurementUnit: 'in',
    sizeSystem: s.sizeSystem,
    colorways: [
      {
        id: cwId,
        code: 'CW-01',
        name: 'Obsidian',
        pantoneOrColorRef: createUserTraceableString('19-4006 TCX', 'usr_1', NOW),
        hexPreview: '#1D1F1A',
        status: 'active',
        notes: '',
      },
    ],
    orderQuantities: {
      byColorwaySize: {
        [cwId]: { S: 40, M: 80, L: 60, XL: 20 },
      },
      targetTotalUnits: 200,
      notes: 'AW26 launch PO',
    },
    materials: s.materials.map((m, idx) =>
      idx === 0
        ? {
            ...m,
            materialName: '=CMD|shell_injection',
            supplierRef: 'Secret Mill Ltd',
            notes: '+1+1 evil formula',
            compositionFibers: [{ fiberName: 'Recycled Nylon', percentage: 100 }],
            compositionMarkedComplete: true,
          }
        : m,
    ),
    pointsOfMeasure: s.pointsOfMeasure,
    bomEntries: s.bomEntries.map((b, idx) =>
      idx === 0 ? { ...b, supplierRef: 'Secret Mill Ltd', notes: '+1+1 evil formula' } : b,
    ),
    constructionSpecs: s.constructionSpecs,
    decorationSpecs: [
      {
        id: 'dec_1',
        code: 'ART-01',
        name: 'Chest Wordmark',
        method: 'heat_transfer',
        placement: 'Left chest',
        dimensionsSpec: createUserTraceableString('3.5 x 1.2 in', 'usr_1', NOW),
        colorwayNote: 'Reflective Silver',
        productionNotes: '',
      },
    ],
    labelPackagingSpecs: [],
    drawings: s.drawings,
    customSections: [],
    createdAt: NOW,
    updatedAt: NOW,
    lastSavedByUserId: 'usr_1',
  });
}

test('buildTechPackExcelWorkbook outputs 7 valid sheets with imperial units, Staff Overlay, live PO SUM formulas, and formula safety', async () => {
  const project = buildSampleJacketProject();
  const firstMaterial = must(project.materials?.[0], 'first project material');
  const overlay = FactoryEngineeringOverlaySchema.parse({
    materialOverrides: {
      [firstMaterial.id]: { usableWidth: 152, widthUnit: 'cm' },
    },
    engineeringNotes: 'RUN JKT BLOCK V2 — 20mm seam tape',
  });

  const xlsxBytes = await buildTechPackExcelWorkbook(project, {
    factoryOverlay: overlay,
    showSupplierNames: false,
  });

  assert.ok(xlsxBytes.byteLength > 2000, 'XLSX buffer should be non-empty');

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(xlsxBytes) as never);

  const sheetNames = wb.worksheets.map((ws) => ws.name);
  assert.deepEqual(sheetNames, [
    'Overview',
    'Measurements (Graded)',
    'Fabrics & Layers',
    'Trims & Hardware',
    'Colours & PO Quantities',
    'Artwork, Labels & Sewing',
    'Sample Rounds',
  ]);

  // Overview contains style code & merged Staff Overlay note
  const overviewText = must(wb.getWorksheet('Overview'), 'Overview worksheet')
    .getSheetValues()
    .flat(3)
    .filter(Boolean)
    .join(' ');
  assert.match(overviewText, /RUN-EXP-15/);
  assert.match(overviewText, /Inches \(in\)/);
  assert.match(overviewText, /RUN JKT BLOCK V2/);

  // Measurements sheet uses imperial unit (in) and real numeric size cells
  const measWs = must(wb.getWorksheet('Measurements (Graded)'), 'Measurements (Graded) worksheet');
  const measText = measWs.getSheetValues().flat(3).filter(Boolean).join(' ');
  assert.match(measText, /\(in\)/i, 'Measurements sheet should show imperial (in) units');

  // Fabrics sheet reflects merged Staff Overlay width (152), masks supplier name, and neutralizes leading '='
  const fabricsText = must(wb.getWorksheet('Fabrics & Layers'), 'Fabrics & Layers worksheet')
    .getSheetValues()
    .flat(3)
    .filter(Boolean)
    .join(' ');
  assert.match(fabricsText, /152/, 'Fabrics sheet should include merged Staff Overlay cuttable width');
  assert.doesNotMatch(fabricsText, /Secret Mill Ltd/, 'Supplier name must be hidden when showSupplierNames=false');
  assert.match(fabricsText, /'=CMD\|shell_injection/, 'Formula-leading text must be neutralized');

  // Original project was not mutated
  assert.notEqual(must(project.materials?.[0], 'first project material').usableWidth, 152);

  // Colours & PO Quantities sheet includes live SUM formulas with cached grand total 200
  const poWs = must(wb.getWorksheet('Colours & PO Quantities'), 'Colours & PO Quantities worksheet');
  const poValues = poWs
    .getSheetValues()
    .flat(3)
    .filter(Boolean)
    .map((v) => (typeof v === 'object' && v && 'result' in v ? String((v as { result?: unknown }).result) : String(v)))
    .join(' ');
  assert.match(poValues, /Obsidian/);
  assert.match(poValues, /200/);

  const formulaCells: Array<{ formula: string; result: unknown }> = [];
  poWs.eachRow((row) => {
    row.eachCell((cell) => {
      if (cell.value && typeof cell.value === 'object' && 'formula' in cell.value) {
        formulaCells.push({
          formula: (cell.value as ExcelJS.CellFormulaValue).formula,
          result: (cell.value as ExcelJS.CellFormulaValue).result,
        });
      }
    });
  });
  assert.ok(formulaCells.length >= 3, 'Expected row, column, and grand total SUM formulas in PO sheet');
  assert.ok(
    formulaCells.every((f) => f.formula.startsWith('SUM(')),
    `All PO formulas should be SUM(...), got: ${formulaCells.map((f) => f.formula).join(', ')}`,
  );
  assert.ok(
    formulaCells.some((f) => f.result === 200),
    'Expected a SUM formula cell with cached result 200',
  );

  // Sample Rounds sheet omits Photo Callouts when no annotations exist
  const sampleText = must(wb.getWorksheet('Sample Rounds'), 'Sample Rounds worksheet')
    .getSheetValues()
    .flat(3)
    .filter(Boolean)
    .join(' ');
  assert.doesNotMatch(
    sampleText,
    /Photo Callouts/,
    'Photo Callouts section should be omitted when no annotations exist',
  );
});

test('buildTechPackExcelWorkbook appends sanitized Photo Callouts rows on Sample Rounds sheet when annotations exist', async () => {
  const baseProject = buildSampleJacketProject();
  const project = TechPackProjectSchema.parse({
    ...baseProject,
    sampleRounds: [
      {
        id: 'sr_1',
        roundNumber: 1,
        stage: 'fit',
        label: '1st Fit',
        sizeCode: 'M',
        cutFromRevisionNumber: 3,
        cutFromRevisionLabel: 'Rev 3.0',
        factoryName: 'Line 4',
        measurements: [],
        photoAssetIds: ['ast_r1_1'],
        photoAnnotations: {
          ast_r1_1: [
            { id: 'ann_2', kind: 'arrow', number: 2, x: 45, y: 50, x2: 70, y2: 60, note: '=CMD|evil_note' },
            { id: 'ann_1', kind: 'pin', number: 1, x: 20, y: 30, note: 'Collar stand sits high' },
          ],
        },
        comments: [
          {
            id: 'fc_1',
            section: 'Sleeve',
            issue: 'Twist at cuff',
            requestedChange: 'Re-align seam',
            priority: 'high',
            category: 'construction',
            status: 'open',
            photoAssetIds: ['ast_c1_1'],
            photoAnnotations: {
              ast_c1_1: [{ id: 'ann_c1', kind: 'pin', number: 1, x: 60, y: 80, note: '+1+1 cuff formula' }],
            },
          },
        ],
        decision: 'approved_with_changes',
        decisionNote: '',
        decisionHistory: [],
        signOffHistory: [],
        createdAt: NOW,
        createdByUserId: 'usr_1',
      },
    ],
  });

  const xlsxBytes = await buildTechPackExcelWorkbook(project);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(xlsxBytes) as never);

  const sampleWs = must(wb.getWorksheet('Sample Rounds'), 'Sample Rounds worksheet');
  const rows: Array<Array<string | number>> = [];
  sampleWs.eachRow((row) => {
    const vals = (row.values as unknown[])
      .slice(1)
      .map((v) => (v === null || v === undefined ? '' : (v as string | number)));
    rows.push(vals);
  });

  const bannerIdx = rows.findIndex((r) => r[0] === 'Photo Callouts');
  assert.ok(bannerIdx >= 0, 'Expected Photo Callouts section banner on Sample Rounds sheet');
  assert.deepEqual(rows[bannerIdx + 1], ['Round #', 'Stage', 'Source', 'Photo #', 'Callout #', 'Type', 'Note']);
  // Sorted by callout number within each photo, with formula-leading notes neutralized
  assert.deepEqual(rows[bannerIdx + 2], [1, 'Fit sample', 'Sample photo', 1, 1, 'Pin', 'Collar stand sits high']);
  assert.deepEqual(rows[bannerIdx + 3], [1, 'Fit sample', 'Sample photo', 1, 2, 'Arrow', "'=CMD|evil_note"]);
  assert.deepEqual(rows[bannerIdx + 4], [1, 'Fit sample', 'Fit comment (Sleeve)', 1, 1, 'Pin', "'+1+1 cuff formula"]);
});

test('buildBomCsv neutralizes CSV formula injection and respects supplier privacy', () => {
  assert.equal(escapeCsvFormulaCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvFormulaCell('+cmd|calc'), "'+cmd|calc");
  assert.equal(escapeCsvFormulaCell('@evil'), "'@evil");
  assert.equal(escapeCsvFormulaCell('-1+1'), "'-1+1");
  assert.equal(escapeCsvFormulaCell('Organic Cotton'), 'Organic Cotton');

  const project = buildSampleJacketProject();
  const csvHidden = buildBomCsv(project, { showSupplierNames: false });
  assert.match(csvHidden, /'=CMD\|shell_injection/);
  assert.match(csvHidden, /'\+1\+1 evil formula/);
  assert.doesNotMatch(csvHidden, /Secret Mill Ltd/);

  const csvShown = buildBomCsv(project, { showSupplierNames: true });
  assert.match(csvShown, /Secret Mill Ltd/);
});

test('buildProjectAssetsZip bundles authorized project media + README manifest and rejects cross-tenant actors', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-zip-export-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(r2Dir);
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);

  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const otherTenant = DEV_FIXTURE_IDENTITIES.customer_beta;

    const project = await store.createProject(owner, {
      styleCode: 'RUN-ZIP-15',
      styleName: 'Zip Export Jacket',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'in',
    });

    await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'chest-logo.ai',
      mimeType: 'application/postscript',
      assetCategory: 'artwork_graphic',
      encoding: 'utf8',
      contentBase64OrUtf8: '%!PS-Adobe-3.0\n%%Title: Chest Logo\n',
    });

    await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'shell-swatch.png',
      mimeType: 'image/png',
      assetCategory: 'color_swatch',
      encoding: 'base64',
      contentBase64OrUtf8: Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00,
        0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
        0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18,
        0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
      ]).toString('base64'),
    });

    const bundle = await buildProjectAssetsZip(owner, project.id, store, assetSvc, r2);
    assert.equal(bundle.includedAssetCount, 2);
    assert.match(bundle.fileName, /RUN-ZIP-15.*\.zip$/i);

    const unzipped = unzipSync(bundle.zipBytes);
    const paths = Object.keys(unzipped).sort();
    assert.ok(paths.includes('README.txt'), 'ZIP must include README.txt manifest');
    assert.ok(
      paths.some((p) => p.endsWith('chest-logo.ai')),
      `Expected chest-logo.ai in ${paths.join(', ')}`,
    );
    assert.ok(
      paths.some((p) => p.endsWith('shell-swatch.png')),
      `Expected shell-swatch.png in ${paths.join(', ')}`,
    );

    const readme = strFromU8(unzipped['README.txt']);
    assert.match(readme, /RUN-ZIP-15/);
    assert.match(readme, /chest-logo\.ai/);
    assert.match(readme, /shell-swatch\.png/);

    // Cross-tenant rejection
    await assert.rejects(() => buildProjectAssetsZip(otherTenant, project.id, store, assetSvc, r2), AuthorizationError);

    // Verify all 3 HTTP export routes + cross-tenant 403
    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: r2,
      assetService: assetSvc,
      autoBackup: null,
      env: { ...process.env, NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'true' },
    });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const ownerHeaders = { 'x-dev-actor-fixture': 'customer_alpha' };
      const otherHeaders = { 'x-dev-actor-fixture': 'customer_beta' };

      const xlsxRes = await fetch(`${base}/api/v1/projects/${project.id}/export/xlsx`, { headers: ownerHeaders });
      assert.equal(xlsxRes.status, 200);
      assert.match(xlsxRes.headers.get('content-type') ?? '', /spreadsheetml\.sheet/);
      assert.ok((await xlsxRes.arrayBuffer()).byteLength > 2000);

      const csvRes = await fetch(`${base}/api/v1/projects/${project.id}/export/bom.csv`, { headers: ownerHeaders });
      assert.equal(csvRes.status, 200);
      assert.match(csvRes.headers.get('content-type') ?? '', /text\/csv/);
      assert.match(await csvRes.text(), /FAB-01/);

      const zipRes = await fetch(`${base}/api/v1/projects/${project.id}/export/assets.zip`, { headers: ownerHeaders });
      assert.equal(zipRes.status, 200);
      assert.match(zipRes.headers.get('content-type') ?? '', /application\/zip/);
      const zipUnpacked = unzipSync(new Uint8Array(await zipRes.arrayBuffer()));
      assert.ok('README.txt' in zipUnpacked);

      const crossTenantRes = await fetch(`${base}/api/v1/projects/${project.id}/export/xlsx`, {
        headers: otherHeaders,
      });
      assert.equal(crossTenantRes.status, 403);

      // Verify POM CSV endpoint + cross-tenant 403
      const pomCsvRes = await fetch(`${base}/api/v1/projects/${project.id}/export/pom.csv`, { headers: ownerHeaders });
      assert.equal(pomCsvRes.status, 200);
      assert.match(pomCsvRes.headers.get('content-type') ?? '', /text\/csv/);
      const pomCsvBody = await pomCsvRes.text();
      assert.match(pomCsvBody, /Unit \(in\)/);
      assert.match(pomCsvBody, /Tol - \(in\)/);

      const crossTenantPomRes = await fetch(`${base}/api/v1/projects/${project.id}/export/pom.csv`, {
        headers: otherHeaders,
      });
      assert.equal(crossTenantPomRes.status, 403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildTechPackExcelWorkbook supports mm units, incremental/asymmetric grading formulas, and Sample Rounds sheet', async () => {
  const s = buildInitialCategoryStructures('tshirts_polos', 'usr_1', NOW, 'mm');
  const poms = s.pointsOfMeasure.slice(0, 2).map((pom, idx) =>
    idx === 0
      ? {
          ...pom,
          pomCode: 'A01',
          name: 'Chest width',
          unit: 'mm' as const,
          gradingMethod: 'incremental' as const,
          stepIncrement: 20,
          baseSizeValue: {
            value: 520,
            origin: 'user_supplied' as const,
            updatedAt: NOW,
            updatedBy: 'usr_1',
          },
          notes: '=1+1 note injection',
        }
      : {
          ...pom,
          pomCode: 'A02',
          name: 'Body length',
          unit: 'mm' as const,
          gradingMethod: 'asymmetric_per_size' as const,
          stepIncrement: 15,
          perSizeStepIncrements: { S: -15, L: 20, XL: 25 },
          baseSizeValue: {
            value: 700,
            origin: 'user_supplied' as const,
            updatedAt: NOW,
            updatedBy: 'usr_1',
          },
          notes: 'Standard hem',
        },
  );

  const project = TechPackProjectSchema.parse({
    id: 'prj_mm_formulas',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_alpha',
    ownerUserId: 'usr_1',
    lifecycleState: 'in_progress',
    revisionNumber: 2,
    revisionLabel: 'Rev 2.0',
    style: {
      styleCode: 'RUN-MM-01',
      styleName: 'Precision Millimetre Tee',
      categoryId: 'tshirts_polos',
      seasonOrCollection: 'SS27',
      productSummary: 'Heavyweight jersey tee specified in millimetres',
    },
    organization: { folder: 'Jersey' },
    baseMeasurementUnit: 'mm',
    sizeSystem: s.sizeSystem,
    colorways: [
      {
        id: 'cw_chalk',
        code: 'CW-01',
        name: 'Chalk',
        pantoneOrColorRef: createUserTraceableString('11-0602 TCX', 'usr_1', NOW),
        hexPreview: '#F4F3EE',
        status: 'active',
        notes: '',
      },
    ],
    materials: s.materials,
    pointsOfMeasure: poms,
    bomEntries: s.bomEntries,
    constructionSpecs: s.constructionSpecs,
    decorationSpecs: [],
    labelPackagingSpecs: [],
    drawings: s.drawings,
    customSections: [],
    sampleRounds: [
      {
        id: 'sr_1',
        roundNumber: 1,
        stage: 'proto',
        label: '1st Proto',
        sizeCode: 'M',
        cutFromRevisionNumber: 1,
        cutFromRevisionLabel: 'Rev 1.0',
        factoryName: 'Confidential Atelier Porto',
        requestedOn: '2026-11-01',
        dueOn: '2026-11-15',
        receivedOn: '2026-11-14',
        reviewedOn: '2026-11-16',
        decision: 'approved_with_changes',
        decisionNote: 'Adjust chest +5mm for 2nd fit sample',
        measurements: [
          {
            pomId: poms[0].id,
            pomCode: 'A01',
            pomName: 'Chest width',
            unit: 'mm',
            specValue: 520,
            toleranceMinus: -5,
            tolerancePlus: 5,
            measuredValue: 514,
            note: 'Slightly tight',
            requestedSpecValue: 525,
            photoAssetIds: [],
          },
        ],
        comments: [
          {
            id: 'fc_1',
            section: 'Chest',
            issue: 'Armhole pulls slightly when raised',
            requestedChange: 'Drop armhole 4mm',
            priority: 'high',
            category: 'fit',
            status: 'open',
            photoAssetIds: [],
          },
          {
            id: 'fc_2',
            section: 'Neck',
            issue: 'Rib height resolved',
            requestedChange: '',
            priority: 'low',
            category: 'construction',
            status: 'resolved',
            photoAssetIds: [],
          },
        ],
        createdAt: NOW,
        createdByUserId: 'usr_1',
      },
    ],
    createdAt: NOW,
    updatedAt: NOW,
    lastSavedByUserId: 'usr_1',
  });

  // 1. Export with showSupplierNames = false
  const xlsxHidden = await buildTechPackExcelWorkbook(project, { showSupplierNames: false });
  const wbHidden = new ExcelJS.Workbook();
  await wbHidden.xlsx.load(Buffer.from(xlsxHidden) as never);

  const overviewText = must(wbHidden.getWorksheet('Overview'), 'Overview worksheet')
    .getSheetValues()
    .flat(3)
    .filter(Boolean)
    .join(' ');
  assert.match(overviewText, /Millimetres \(mm\)/);
  assert.doesNotMatch(overviewText, /Centimetres \(cm\)/);

  const measWs = must(wbHidden.getWorksheet('Measurements (Graded)'), 'Measurements (Graded) worksheet');
  const headerRowText = (measWs.getRow(1).values as unknown[]).filter(Boolean).join(' | ');
  assert.match(headerRowText, /Unit \(mm\)/);
  assert.match(headerRowText, /Tol - \(mm\)/);
  assert.match(headerRowText, /M \(mm\)/);

  // Verify live grading formulas on incremental row (row 2) and asymmetric row (row 3)
  const incFormulas: ExcelJS.CellFormulaValue[] = [];
  measWs.getRow(2).eachCell((cell) => {
    if (cell.value && typeof cell.value === 'object' && 'formula' in cell.value) {
      incFormulas.push(cell.value as ExcelJS.CellFormulaValue);
    }
  });
  assert.ok(incFormulas.length >= 2, 'Incremental POM row should contain Excel formula cells');
  assert.ok(incFormulas.some((f) => f.formula.includes('*1') && f.result === 540));

  const asymFormulas: ExcelJS.CellFormulaValue[] = [];
  measWs.getRow(3).eachCell((cell) => {
    if (cell.value && typeof cell.value === 'object' && 'formula' in cell.value) {
      asymFormulas.push(cell.value as ExcelJS.CellFormulaValue);
    }
  });
  assert.ok(asymFormulas.length >= 2, 'Asymmetric POM row should contain Excel formula cells');
  assert.ok(asymFormulas.some((f) => f.result === 720));

  // Verify Sample Rounds sheet content + supplier privacy
  const sampleWs = must(wbHidden.getWorksheet('Sample Rounds'), 'Sample Rounds worksheet');
  const sampleTextHidden = sampleWs
    .getSheetValues()
    .flat(3)
    .filter(Boolean)
    .map((v) => (typeof v === 'object' && v && 'result' in v ? String((v as { result?: unknown }).result) : String(v)))
    .join(' ');
  assert.match(sampleTextHidden, /Proto sample/);
  assert.match(sampleTextHidden, /Approved with changes/);
  assert.match(sampleTextHidden, /Armhole pulls slightly/);
  assert.doesNotMatch(
    sampleTextHidden,
    /Rib height resolved/,
    'Resolved comments should not appear under Open Fit Comments',
  );
  assert.doesNotMatch(
    sampleTextHidden,
    /Confidential Atelier Porto/,
    'Factory name must respect showSupplierNames=false',
  );

  // Verify factory name appears when showSupplierNames = true
  const xlsxShown = await buildTechPackExcelWorkbook(project, { showSupplierNames: true });
  const wbShown = new ExcelJS.Workbook();
  await wbShown.xlsx.load(Buffer.from(xlsxShown) as never);
  const sampleTextShown = must(wbShown.getWorksheet('Sample Rounds'), 'Sample Rounds worksheet')
    .getSheetValues()
    .flat(3)
    .filter(Boolean)
    .join(' ');
  assert.match(sampleTextShown, /Confidential Atelier Porto/);

  // Verify buildPomCsv
  const pomCsv = buildPomCsv(project);
  assert.ok(pomCsv.startsWith('\uFEFF'), 'POM CSV must start with UTF-8 BOM');
  assert.match(pomCsv, /Unit \(mm\)/);
  assert.match(pomCsv, /A01,Chest width/);
  assert.match(pomCsv, /520/);
  assert.match(pomCsv, /'=1\+1 note injection/);
});

test('Batch line sheet PDF, collection Excel summary, and batch ZIP endpoints enforce authorization and 25-style cap', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-batch-export-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(r2Dir);
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);

  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const otherTenant = DEV_FIXTURE_IDENTITIES.customer_beta;

    const p1 = await store.createProject(owner, {
      styleCode: 'AW26-JKT-01',
      styleName: 'Alpine Shell Jacket',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'cm',
    });
    const p2 = await store.createProject(owner, {
      styleCode: 'AW26-TEE-02',
      styleName: 'Heavyweight Studio Tee',
      categoryId: 'tshirts_polos',
      baseMeasurementUnit: 'mm',
    });
    const pOther = await store.createProject(otherTenant, {
      styleCode: 'BETA-01',
      styleName: 'Other Tenant Style',
      categoryId: 'tshirts_polos',
      baseMeasurementUnit: 'cm',
    });

    // Upload a tiny valid PNG thumbnail to p1
    await assetSvc.uploadProjectAsset(owner, {
      projectId: p1.id,
      fileName: 'front-flat.png',
      mimeType: 'image/png',
      assetCategory: 'reference_image',
      encoding: 'base64',
      contentBase64OrUtf8: Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00,
        0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
        0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18,
        0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
      ]).toString('base64'),
    });

    // Direct domain test for both grid and list line sheet PDFs
    const gridPdf = await buildLineSheetPdf(
      [
        { project: p1, showSupplierNames: false },
        { project: p2, showSupplierNames: false },
      ],
      { layout: 'grid', title: 'AW26 Grid Line Sheet' },
    );
    const parsedGrid = await PDFDocument.load(gridPdf);
    assert.equal(parsedGrid.getPageCount(), 1);

    const listPdf = await buildLineSheetPdf(
      [
        { project: p1, showSupplierNames: false },
        { project: p2, showSupplierNames: false },
      ],
      { layout: 'list', title: 'AW26 List Line Sheet' },
    );
    const parsedList = await PDFDocument.load(listPdf);
    assert.equal(parsedList.getPageCount(), 1);

    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: r2,
      assetService: assetSvc,
      autoBackup: null,
      env: { ...process.env, NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'true' },
    });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const ownerHeaders = {
        'content-type': 'application/json',
        'x-dev-actor-fixture': 'customer_alpha',
      };

      // 1. Line Sheet PDF endpoint (grid)
      const lsRes = await fetch(`${base}/api/v1/projects/batch/line-sheet.pdf`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ projectIds: [p1.id, p2.id], layout: 'grid', title: 'AW26 Line Sheet' }),
      });
      assert.equal(lsRes.status, 200);
      assert.match(lsRes.headers.get('content-type') ?? '', /application\/pdf/);
      const lsDoc = await PDFDocument.load(await lsRes.arrayBuffer());
      assert.equal(lsDoc.getPageCount(), 1);

      // 2. Collection Summary Excel endpoint
      const sumRes = await fetch(`${base}/api/v1/projects/batch/summary.xlsx`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ projectIds: [p1.id, p2.id], title: 'AW26 Drop' }),
      });
      assert.equal(sumRes.status, 200);
      assert.match(sumRes.headers.get('content-type') ?? '', /spreadsheetml\.sheet/);
      const sumWb = new ExcelJS.Workbook();
      await sumWb.xlsx.load(Buffer.from(await sumRes.arrayBuffer()) as never);
      assert.deepEqual(
        sumWb.worksheets.map((w) => w.name),
        ['Collection Overview', 'PO Rollup'],
      );
      const overviewStr = must(sumWb.getWorksheet('Collection Overview'), 'Collection Overview worksheet')
        .getSheetValues()
        .flat(3)
        .filter(Boolean)
        .join(' ');
      assert.match(overviewStr, /AW26-JKT-01/);
      assert.match(overviewStr, /AW26-TEE-02/);
      assert.match(overviewStr, /Millimetres \(mm\)/);

      // 3. Batch ZIP export endpoint (with factory PDFs)
      const zipRes = await fetch(`${base}/api/v1/projects/batch/export.zip`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({
          projectIds: [p1.id, p2.id],
          includeFactoryPdfs: true,
          title: 'AW26 Factory Handoff',
        }),
      });
      assert.equal(zipRes.status, 200);
      assert.match(zipRes.headers.get('content-type') ?? '', /application\/zip/);
      const unpacked = unzipSync(new Uint8Array(await zipRes.arrayBuffer()));
      const zipPaths = Object.keys(unpacked).sort();
      assert.ok(zipPaths.includes('README.txt'));
      assert.ok(zipPaths.some((p) => p.startsWith('Collection_Summary_') && p.endsWith('.xlsx')));
      assert.ok(zipPaths.some((p) => p.startsWith('AW26-JKT-01_Alpine_Shell_Jacket/') && p.endsWith('.xlsx')));
      assert.ok(zipPaths.some((p) => p.startsWith('AW26-JKT-01_Alpine_Shell_Jacket/') && p.endsWith('.pdf')));
      assert.ok(zipPaths.some((p) => p.startsWith('AW26-TEE-02_Heavyweight_Studio_Tee/') && p.endsWith('.xlsx')));
      assert.ok(zipPaths.some((p) => p.startsWith('AW26-TEE-02_Heavyweight_Studio_Tee/') && p.endsWith('.pdf')));

      // 4. Cross-tenant authorization check inside batch request -> 403
      const crossRes = await fetch(`${base}/api/v1/projects/batch/export.zip`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ projectIds: [p1.id, pOther.id] }),
      });
      assert.equal(crossRes.status, 403);

      // 5. 25-style batch cap validation -> 400
      const tooManyIds = Array.from({ length: 26 }, (_, i) => `prj_fake_${i + 1}`);
      const capRes = await fetch(`${base}/api/v1/projects/batch/line-sheet.pdf`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ projectIds: tooManyIds }),
      });
      assert.equal(capRes.status, 400);
      const capBody = (await capRes.json()) as { error?: string };
      assert.match(capBody.error ?? '', /25/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

interface ZipCentralDirEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
}

function wrapR2Get(
  base: EphemeralFilesystemR2Driver,
  get: IR2CompatibleObjectStorageDriver['get'],
): IR2CompatibleObjectStorageDriver {
  return {
    driverName: base.driverName,
    isProductionDurable: base.isProductionDurable,
    storageRoot: base.storageRoot,
    put: (k, d, o) => base.put(k, d, o),
    head: (k) => base.head(k),
    delete: (k) => base.delete(k),
    get,
  };
}

function parseZipCentralDirectory(zipBytes: Uint8Array): Map<string, ZipCentralDirEntry> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let eocdOffset = -1;
  for (let i = zipBytes.byteLength - 22; i >= Math.max(0, zipBytes.byteLength - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  assert.notEqual(eocdOffset, -1, 'ZIP end-of-central-directory record not found');

  const entryCount = view.getUint16(eocdOffset + 10, true);
  let offset = view.getUint32(eocdOffset + 16, true);
  const entries = new Map<string, ZipCentralDirEntry>();

  for (let i = 0; i < entryCount; i += 1) {
    assert.equal(view.getUint32(offset, true), 0x02014b50, `Invalid central directory signature at entry ${i}`);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const name = strFromU8(zipBytes.subarray(offset + 46, offset + 46 + nameLen));
    entries.set(name, { name, method, compressedSize, uncompressedSize });
    offset += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

test('buildProjectAssetsZip preserves byte equality, deterministic duplicate suffixes, per-file compression levels, and edge-case handling', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-zip-levels-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(r2Dir);
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);

  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;

    // 1. Zero-asset project still emits a valid ZIP containing README.txt
    const emptyProject = await store.createProject(owner, {
      styleCode: 'RUN-EMPTY-ZIP',
      styleName: 'Empty Asset Style',
      categoryId: 'tshirts_polos',
      baseMeasurementUnit: 'cm',
    });
    const emptyBundle = await buildProjectAssetsZip(owner, emptyProject.id, store, assetSvc, r2);
    assert.equal(emptyBundle.includedAssetCount, 0);
    const emptyUnpacked = unzipSync(emptyBundle.zipBytes);
    assert.deepEqual(Object.keys(emptyUnpacked), ['README.txt']);
    assert.match(strFromU8(emptyUnpacked['README.txt']), /No uploaded files are currently attached/);

    // 2. Mixed PNG, duplicate PNG, PDF, and compressible SVG bundle
    const project = await store.createProject(owner, {
      styleCode: 'RUN-MIXED-ZIP',
      styleName: 'Mixed Media Pack',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'cm',
    });

    const pngBytesA = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      crypto.randomBytes(4096),
    ]);
    const pngBytesB = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      crypto.randomBytes(4096),
    ]);
    const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), crypto.randomBytes(4096), Buffer.from('\n%%EOF\n')]);
    const svgSource = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${'<rect x="10" y="10" width="80" height="80" fill="none" stroke="#111"/>'.repeat(120)}</svg>`;

    const firstPng = await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'swatch.png',
      mimeType: 'image/png',
      assetCategory: 'color_swatch',
      encoding: 'base64',
      contentBase64OrUtf8: pngBytesA.toString('base64'),
    });
    const secondPng = await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'swatch.png',
      mimeType: 'image/png',
      assetCategory: 'color_swatch',
      encoding: 'base64',
      contentBase64OrUtf8: pngBytesB.toString('base64'),
    });
    const pdfAsset = await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'mill-spec.pdf',
      mimeType: 'application/pdf',
      assetCategory: 'specification_doc',
      encoding: 'base64',
      contentBase64OrUtf8: pdfBytes.toString('base64'),
    });
    const svgAsset = await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'chest-vector.svg',
      mimeType: 'image/svg+xml',
      assetCategory: 'artwork_graphic',
      encoding: 'utf8',
      contentBase64OrUtf8: svgSource,
    });
    const missingAsset = await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'swatch.png',
      mimeType: 'image/png',
      assetCategory: 'color_swatch',
      encoding: 'base64',
      contentBase64OrUtf8: pngBytesA.toString('base64'),
    });

    // Delete the third swatch from R2 so it returns null and must be skipped before path deduplication
    await r2.delete(missingAsset.r2ObjectKey);

    // Resolve earlier assets slower than later assets to prove deterministic ordering & suffix assignment
    const listedAssets = await assetSvc.listProjectAssets(owner, project.id);
    const delayByKey = new Map<string, number>();
    listedAssets.forEach((asset, idx) => {
      delayByKey.set(asset.r2ObjectKey, (listedAssets.length - idx) * 5);
    });
    const outOfOrderR2 = wrapR2Get(r2, async (key) => {
      const delayMs = delayByKey.get(key) ?? 0;
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      return r2.get(key);
    });

    const bundle = await buildProjectAssetsZip(owner, project.id, store, assetSvc, outOfOrderR2);
    assert.equal(bundle.includedAssetCount, 4);

    const unpacked = unzipSync(bundle.zipBytes);
    const entryPaths = Object.keys(unpacked).sort();
    assert.deepEqual(entryPaths, [
      'README.txt',
      'artwork/chest-vector.svg',
      'fabrics-and-colours/swatch.png',
      'fabrics-and-colours/swatch_2.png',
      'specs/mill-spec.pdf',
    ]);

    // Determine expected first/second swatch order from listProjectAssets (ordered newest-first or DB order)
    const presentSwatches = listedAssets.filter((a) => a.id === firstPng.id || a.id === secondPng.id);
    const expectedFirstPngBytes = presentSwatches[0].id === firstPng.id ? pngBytesA : pngBytesB;
    const expectedSecondPngBytes = presentSwatches[1].id === firstPng.id ? pngBytesA : pngBytesB;
    const storedSvg = must(await r2.get(svgAsset.r2ObjectKey), 'stored sanitized svg');

    assert.deepEqual(Buffer.from(unpacked['fabrics-and-colours/swatch.png']), expectedFirstPngBytes);
    assert.deepEqual(Buffer.from(unpacked['fabrics-and-colours/swatch_2.png']), expectedSecondPngBytes);
    assert.deepEqual(Buffer.from(unpacked['specs/mill-spec.pdf']), pdfBytes);
    assert.deepEqual(Buffer.from(unpacked['artwork/chest-vector.svg']), Buffer.from(storedSvg.body));

    // Verify per-entry ZIP compression methods: level 0 (method 0) for PNG/PDF, deflate (method 8) for SVG/README
    const cd = parseZipCentralDirectory(bundle.zipBytes);
    for (const storedPath of [
      'fabrics-and-colours/swatch.png',
      'fabrics-and-colours/swatch_2.png',
      'specs/mill-spec.pdf',
    ]) {
      const entry = must(cd.get(storedPath), `central dir entry for ${storedPath}`);
      assert.equal(entry.method, 0, `${storedPath} should be stored at compression level 0 (method 0)`);
      assert.equal(entry.compressedSize, entry.uncompressedSize);
    }

    const svgEntry = must(cd.get('artwork/chest-vector.svg'), 'central dir entry for SVG');
    assert.equal(svgEntry.method, 8, 'SVG should be deflated (method 8)');
    assert.ok(
      svgEntry.compressedSize < svgEntry.uncompressedSize,
      `Expected SVG to compress (${svgEntry.compressedSize} < ${svgEntry.uncompressedSize})`,
    );

    const readmeEntry = must(cd.get('README.txt'), 'central dir entry for README.txt');
    assert.equal(readmeEntry.method, 8, 'README.txt should be deflated (method 8)');
    assert.ok(
      readmeEntry.compressedSize < readmeEntry.uncompressedSize,
      `Expected README.txt to compress (${readmeEntry.compressedSize} < ${readmeEntry.uncompressedSize})`,
    );

    const readmeText = strFromU8(unpacked['README.txt']);
    assert.match(readmeText, /fabrics-and-colours\/swatch\.png/);
    assert.match(readmeText, /fabrics-and-colours\/swatch_2\.png/);
    assert.doesNotMatch(readmeText, /swatch_3\.png/);
    assert.ok(readmeText.includes(pdfAsset.sha256Hex.slice(0, 16)));

    // 3. Error from r2Driver.get rejects cleanly without hanging
    const failingR2 = wrapR2Get(r2, async () => {
      throw new Error('Simulated R2 read failure');
    });
    await assert.rejects(
      () => buildProjectAssetsZip(owner, project.id, store, assetSvc, failingR2),
      /Simulated R2 read failure/,
    );
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildProjectAssetsZip caps parallel R2 fetches at 4 and avoids event-loop stalls on 10 MB mixed media exports', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-zip-perf-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(r2Dir);
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);

  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.createProject(owner, {
      styleCode: 'RUN-PERF-10MB',
      styleName: 'Ten Megabyte Media Pack',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'cm',
    });

    // Upload 5 x 2 MB incompressible media assets + 1 compressible SVG (~10.2 MB total across 6 files)
    const twoMb = 2 * 1024 * 1024;
    const mediaSpecs: Array<{ fileName: string; mimeType: string; category: 'reference_image' | 'specification_doc' }> =
      [
        { fileName: 'front-highres.png', mimeType: 'image/png', category: 'reference_image' },
        { fileName: 'back-highres.jpg', mimeType: 'image/jpeg', category: 'reference_image' },
        { fileName: 'detail-highres.webp', mimeType: 'image/webp', category: 'reference_image' },
        { fileName: 'fit-reference.png', mimeType: 'image/png', category: 'reference_image' },
        { fileName: 'lab-report.pdf', mimeType: 'application/pdf', category: 'specification_doc' },
      ];

    for (const spec of mediaSpecs) {
      await assetSvc.uploadProjectAsset(owner, {
        projectId: project.id,
        fileName: spec.fileName,
        mimeType: spec.mimeType,
        assetCategory: spec.category,
        encoding: 'base64',
        contentBase64OrUtf8: crypto.randomBytes(twoMb).toString('base64'),
      });
    }

    const largeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">${'<path d="M10 10 L990 990" stroke="#000"/>'.repeat(4000)}</svg>`;
    await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'pattern-vector.svg',
      mimeType: 'image/svg+xml',
      assetCategory: 'artwork_graphic',
      encoding: 'utf8',
      contentBase64OrUtf8: largeSvg,
    });

    let inFlight = 0;
    let maxInFlight = 0;
    let totalGets = 0;
    const meteredR2 = wrapR2Get(r2, async (key) => {
      totalGets += 1;
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      try {
        await new Promise((resolve) => setTimeout(resolve, 15));
        return await r2.get(key);
      } finally {
        inFlight -= 1;
      }
    });

    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: meteredR2,
      assetService: assetSvc,
      autoBackup: null,
      env: { ...process.env, NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'true' },
    });
    app.get('/healthz', (_req, res) => {
      res.status(200).json({ ok: true });
    });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const ownerHeaders = { 'x-dev-actor-fixture': 'customer_alpha' };

      // Probe event loop with a 5 ms timer and concurrent /healthz pings while exporting 10 MB ZIP
      let lastTick = performance.now();
      let maxTimerStallMs = 0;
      const timer = setInterval(() => {
        const now = performance.now();
        const stallMs = Math.max(0, now - lastTick - 5);
        if (stallMs > maxTimerStallMs) maxTimerStallMs = stallMs;
        lastTick = now;
      }, 5);

      let maxHealthzMs = 0;
      let exportDone = false;
      const healthzPoller = (async () => {
        while (!exportDone) {
          const started = performance.now();
          const healthRes = await fetch(`${base}/healthz`);
          assert.equal(healthRes.status, 200);
          await healthRes.text();
          const elapsed = performance.now() - started;
          if (elapsed > maxHealthzMs) maxHealthzMs = elapsed;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      })();

      let zipArrayBuf: ArrayBuffer;
      try {
        const zipRes = await fetch(`${base}/api/v1/projects/${project.id}/export/assets.zip`, {
          headers: ownerHeaders,
        });
        assert.equal(zipRes.status, 200);
        zipArrayBuf = await zipRes.arrayBuffer();
      } finally {
        exportDone = true;
        clearInterval(timer);
      }
      await healthzPoller;

      assert.equal(totalGets, 6);
      assert.ok(maxInFlight >= 2, `Expected parallel R2 reads, observed maxInFlight=${maxInFlight}`);
      assert.ok(maxInFlight <= 4, `Expected R2 fetch concurrency <= 4, observed maxInFlight=${maxInFlight}`);
      assert.ok(
        maxTimerStallMs < 150,
        `Expected event-loop stall < 150 ms during 10 MB export (baseline 836.8 ms), got ${maxTimerStallMs.toFixed(1)} ms`,
      );
      assert.ok(
        maxHealthzMs < 150,
        `Expected /healthz latency < 150 ms during 10 MB export (baseline 840.1 ms), got ${maxHealthzMs.toFixed(1)} ms`,
      );

      const unpacked = unzipSync(new Uint8Array(zipArrayBuf));
      assert.equal(Object.keys(unpacked).length, 7); // 6 assets + README.txt
      assert.equal(unpacked['reference-images/front-highres.png'].byteLength, twoMb);
      assert.equal(unpacked['specs/lab-report.pdf'].byteLength, twoMb);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildBatchExportZip stores .xlsx and .pdf entries at level 0 (method 0) and deflates README.txt (method 8)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-batch-zip-levels-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(r2Dir);

  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const styleA = await store.createProject(owner, {
      styleCode: 'BATCH-LVL-A',
      styleName: 'Alpine Shell',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'cm',
    });
    const styleB = await store.createProject(owner, {
      styleCode: 'BATCH-LVL-B',
      styleName: 'Merino Crew',
      categoryId: 'tshirts_polos',
      baseMeasurementUnit: 'cm',
    });

    // 1. includeFactoryPdfs: false
    const noPdfResult = await buildBatchExportZip(
      owner,
      [styleA.id, styleB.id],
      { includeFactoryPdfs: false, title: 'Level Check No PDF' },
      store,
      r2,
    );
    assert.equal(noPdfResult.styleCount, 2);

    const noPdfUnpacked = unzipSync(Buffer.from(noPdfResult.zipBytes));
    const noPdfPaths = Object.keys(noPdfUnpacked);
    assert.equal(noPdfPaths.length, 4); // 1 summary xlsx + 2 style xlsx + 1 README.txt

    const noPdfCd = parseZipCentralDirectory(noPdfResult.zipBytes);
    assert.equal(noPdfCd.size, 4);
    for (const entryPath of noPdfPaths) {
      const entry = must(noPdfCd.get(entryPath), `central dir entry for ${entryPath}`);
      if (entryPath.endsWith('.xlsx')) {
        assert.equal(entry.method, 0, `${entryPath} should be stored at compression level 0 (method 0)`);
        assert.equal(entry.compressedSize, entry.uncompressedSize);
        assert.equal(noPdfUnpacked[entryPath][0], 0x50);
        assert.equal(noPdfUnpacked[entryPath][1], 0x4b);
      } else {
        assert.equal(entryPath, 'README.txt');
        assert.equal(entry.method, 8, 'README.txt should be deflated (method 8)');
        assert.ok(
          entry.compressedSize < entry.uncompressedSize,
          `Expected README.txt to compress (${entry.compressedSize} < ${entry.uncompressedSize})`,
        );
      }
    }

    // 2. includeFactoryPdfs: true
    const withPdfResult = await buildBatchExportZip(
      owner,
      [styleA.id, styleB.id],
      { includeFactoryPdfs: true, title: 'Level Check With PDF' },
      store,
      r2,
    );
    assert.equal(withPdfResult.styleCount, 2);

    const withPdfUnpacked = unzipSync(Buffer.from(withPdfResult.zipBytes));
    const withPdfPaths = Object.keys(withPdfUnpacked);
    assert.equal(withPdfPaths.length, 6); // 1 summary xlsx + 2 style xlsx + 2 style pdf + 1 README.txt

    const withPdfCd = parseZipCentralDirectory(withPdfResult.zipBytes);
    assert.equal(withPdfCd.size, 6);
    for (const entryPath of withPdfPaths) {
      const entry = must(withPdfCd.get(entryPath), `central dir entry for ${entryPath}`);
      if (entryPath.endsWith('.xlsx')) {
        assert.equal(entry.method, 0, `${entryPath} should be stored at compression level 0 (method 0)`);
        assert.equal(entry.compressedSize, entry.uncompressedSize);
        assert.equal(withPdfUnpacked[entryPath][0], 0x50);
        assert.equal(withPdfUnpacked[entryPath][1], 0x4b);
      } else if (entryPath.endsWith('.pdf')) {
        assert.equal(entry.method, 0, `${entryPath} should be stored at compression level 0 (method 0)`);
        assert.equal(entry.compressedSize, entry.uncompressedSize);
        assert.equal(strFromU8(withPdfUnpacked[entryPath].subarray(0, 5)), '%PDF-');
      } else {
        assert.equal(entryPath, 'README.txt');
        assert.equal(entry.method, 8, 'README.txt should be deflated (method 8)');
        assert.ok(
          entry.compressedSize < entry.uncompressedSize,
          `Expected README.txt to compress (${entry.compressedSize} < ${entry.uncompressedSize})`,
        );
      }
    }

    const readmeText = strFromU8(withPdfUnpacked['README.txt']);
    assert.match(readmeText, /Includes factory PDFs: Yes/);
    assert.match(readmeText, /BATCH-LVL-A_Alpine_Shell\/BATCH-LVL-A_TechPack_Rev1\.xlsx/);
    assert.match(readmeText, /BATCH-LVL-A_Alpine_Shell\/BATCH-LVL-A_TechPack_Rev1\.pdf/);
    assert.match(readmeText, /BATCH-LVL-B_Merino_Crew\/BATCH-LVL-B_TechPack_Rev1\.xlsx/);
    assert.match(readmeText, /BATCH-LVL-B_Merino_Crew\/BATCH-LVL-B_TechPack_Rev1\.pdf/);
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('source-scoped structured export routes (.xlsx, bom.csv, pom.csv, assets.zip) resolve exact snapshots and enforce external-staff isolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-source-scoped-exports-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const driver = new NodeSqliteD1Driver(dbPath);
  const r2 = new EphemeralFilesystemR2Driver(r2Dir);
  const store = new SqliteTechPackStore(driver);
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);
  const accountSvc = new AccountSessionService(driver, {
    env: { ...process.env, NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'true' },
  });
  const workflow = new SubmissionWorkflowService(store, r2, accountSvc);
  const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;

  try {
    const created = await store.createProject(owner, {
      styleCode: 'SRC-EXP-01',
      styleName: 'Source Scoped Tee Rev 1',
      categoryId: 'tshirts_polos',
    });

    // Upload an artwork asset and reference it in Rev 1
    const rev1Art = await assetSvc.uploadProjectAsset(owner, {
      projectId: created.id,
      fileName: 'rev1-crest.svg',
      mimeType: 'image/svg+xml',
      assetCategory: 'artwork_graphic',
      encoding: 'utf8',
      contentBase64OrUtf8:
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
    });

    const v1Materials = (created.materials ?? []).map((m, idx) =>
      idx === 0 ? { ...m, materialCode: 'FAB-REV1', materialName: 'Rev 1 Jersey' } : m,
    );
    const v1Bom = created.bomEntries.map((b, idx) =>
      idx === 0 ? { ...b, materialCode: 'FAB-REV1', componentName: 'Rev 1 Body Fabric' } : b,
    );
    const v1Poms = created.pointsOfMeasure.map((p, idx) =>
      idx === 0
        ? {
            ...p,
            pomCode: 'A01',
            name: 'Rev 1 Chest Width',
            baseSizeValue: {
              ...p.baseSizeValue,
              value: 51,
              origin: 'user_supplied' as const,
              updatedAt: NOW,
              updatedBy: owner.userId,
            },
          }
        : p,
    );

    const rev1Saved = await store.updateProject(owner, {
      expectedUpdatedAt: created.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Locked Rev 1 baseline',
      project: {
        ...created,
        style: {
          ...created.style,
          referenceImageAssetIds: [rev1Art.id],
        },
        materials: v1Materials,
        bomEntries: v1Bom,
        pointsOfMeasure: v1Poms,
      },
    });
    const rev1Revisions = await store.listRevisions(owner, created.id);
    const rev1Id = must(rev1Revisions[0]?.id, 'Expected saved Rev 1 revision snapshot');

    // Commit Submission #1 with rev1Art frozen
    const sub1 = await workflow.createSubmission(owner, created.id, {
      expectedRevision: rev1Saved.revisionNumber,
      confirmedByUser: true,
      includeSubmissionPdf: false,
      selectedAssetIds: [rev1Art.id],
      idempotencyKey: `src-exp-sub1-${created.id}`,
    });
    assert.equal(sub1.submission.submissionSequence, 1);

    // Now advance live working draft (Rev 2) with new BOM/POM values and a post-submission asset upload
    const latestAfterSub = await store.getProjectById(owner, created.id);
    const draftOnlyAsset = await assetSvc.uploadProjectAsset(owner, {
      projectId: created.id,
      fileName: 'post-sub-draft-only.png',
      mimeType: 'image/png',
      assetCategory: 'reference_image',
      encoding: 'base64',
      contentBase64OrUtf8: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).toString('base64'),
    });

    const v2Saved = await store.updateProject(owner, {
      expectedUpdatedAt: latestAfterSub.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Draft Rev 2 update',
      project: {
        ...latestAfterSub,
        style: { ...latestAfterSub.style, styleName: 'Source Scoped Tee Rev 2' },
        materials: (latestAfterSub.materials ?? []).map((m, idx) =>
          idx === 0 ? { ...m, materialCode: 'FAB-REV2', materialName: 'Rev 2 Interlock' } : m,
        ),
        bomEntries: latestAfterSub.bomEntries.map((b, idx) =>
          idx === 0 ? { ...b, materialCode: 'FAB-REV2', componentName: 'Rev 2 Body Fabric' } : b,
        ),
        pointsOfMeasure: latestAfterSub.pointsOfMeasure.map((p, idx) =>
          idx === 0
            ? {
                ...p,
                name: 'Rev 2 Chest Width',
                baseSizeValue: {
                  ...p.baseSizeValue,
                  value: 62,
                  origin: 'user_supplied' as const,
                  updatedAt: NOW,
                  updatedBy: owner.userId,
                },
              }
            : p,
        ),
      },
    });
    assert.ok(draftOnlyAsset.id);
    assert.ok(v2Saved.revisionNumber > rev1Saved.revisionNumber);

    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: r2,
      assetService: assetSvc,
      accountService: accountSvc,
      autoBackup: null,
      env: { ...process.env, NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'true' },
    });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const ownerHeaders = { 'x-dev-actor-fixture': 'customer_alpha' };
      const staffHeaders = { 'x-dev-actor-fixture': 'run_staff' };
      const otherTenantHeaders = { 'x-dev-actor-fixture': 'customer_beta' };

      const routes = ['xlsx', 'bom.csv', 'pom.csv', 'assets.zip'] as const;

      // 1. Owner default (omitted params) -> live_draft (Rev 2)
      const draftBomRes = await fetch(`${base}/api/v1/projects/${created.id}/export/bom.csv`, {
        headers: ownerHeaders,
      });
      assert.equal(draftBomRes.status, 200);
      assert.match(draftBomRes.headers.get('content-disposition') ?? '', new RegExp(`Rev${v2Saved.revisionNumber}`));
      assert.match(await draftBomRes.text(), /FAB-REV2/);

      const draftZipRes = await fetch(`${base}/api/v1/projects/${created.id}/export/assets.zip`, {
        headers: ownerHeaders,
      });
      assert.equal(draftZipRes.status, 200);
      const draftZipEntries = Object.keys(unzipSync(new Uint8Array(await draftZipRes.arrayBuffer())));
      assert.ok(draftZipEntries.includes('artwork/rev1-crest.svg'));
      assert.ok(draftZipEntries.includes('reference-images/post-sub-draft-only.png'));

      // 2. Owner requesting saved revision_snapshot (Rev 1) -> returns Rev 1 data and excludes unreferenced Rev 2 asset
      const revQuery = `?sourceType=revision_snapshot&sourceReferenceId=${encodeURIComponent(rev1Id)}`;
      const revXlsxRes = await fetch(`${base}/api/v1/projects/${created.id}/export/xlsx${revQuery}`, {
        headers: ownerHeaders,
      });
      assert.equal(revXlsxRes.status, 200);
      assert.match(revXlsxRes.headers.get('content-disposition') ?? '', new RegExp(`Rev${rev1Saved.revisionNumber}_`));
      const revWb = new ExcelJS.Workbook();
      await revWb.xlsx.load(await revXlsxRes.arrayBuffer());
      const revCover = revWb.worksheets[0];
      assert.ok(revCover);
      let foundRev1StyleName = false;
      revCover.eachRow((row) => {
        if (JSON.stringify(row.values).includes('Source Scoped Tee Rev 1')) foundRev1StyleName = true;
      });
      assert.equal(foundRev1StyleName, true, 'Revision Excel workbook should reflect Rev 1 style name');

      const revBomRes = await fetch(`${base}/api/v1/projects/${created.id}/export/bom.csv${revQuery}`, {
        headers: ownerHeaders,
      });
      assert.equal(revBomRes.status, 200);
      const revBomText = await revBomRes.text();
      assert.match(revBomText, /FAB-REV1/);
      assert.doesNotMatch(revBomText, /FAB-REV2/);

      const revPomRes = await fetch(`${base}/api/v1/projects/${created.id}/export/pom.csv${revQuery}`, {
        headers: ownerHeaders,
      });
      assert.equal(revPomRes.status, 200);
      const revPomText = await revPomRes.text();
      assert.match(revPomText, /Rev 1 Chest Width/);
      assert.doesNotMatch(revPomText, /Rev 2 Chest Width/);

      const revZipRes = await fetch(`${base}/api/v1/projects/${created.id}/export/assets.zip${revQuery}`, {
        headers: ownerHeaders,
      });
      assert.equal(revZipRes.status, 200);
      const revZipEntries = Object.keys(unzipSync(new Uint8Array(await revZipRes.arrayBuffer())));
      assert.ok(revZipEntries.includes('artwork/rev1-crest.svg'));
      assert.ok(
        !revZipEntries.includes('reference-images/post-sub-draft-only.png'),
        'revision_snapshot ZIP must exclude assets not referenced by that revision',
      );

      // 3. Owner requesting submitted_snapshot (Submission #1) -> returns locked Sub #1 data, _Sub1 filenames, and frozen assets only
      const subQuery = `?sourceType=submitted_snapshot&sourceReferenceId=${encodeURIComponent(sub1.submission.id)}`;
      for (const route of routes) {
        const res = await fetch(`${base}/api/v1/projects/${created.id}/export/${route}${subQuery}`, {
          headers: ownerHeaders,
        });
        assert.equal(res.status, 200, `Owner submitted_snapshot ${route} should succeed`);
        assert.match(
          res.headers.get('content-disposition') ?? '',
          /_Sub1_/,
          `Owner submitted_snapshot ${route} filename should include _Sub1`,
        );
        if (route === 'bom.csv') {
          const text = await res.text();
          assert.match(text, /FAB-REV1/);
          assert.doesNotMatch(text, /FAB-REV2/);
        } else if (route === 'pom.csv') {
          const text = await res.text();
          assert.match(text, /Rev 1 Chest Width/);
          assert.doesNotMatch(text, /Rev 2 Chest Width/);
        } else if (route === 'assets.zip') {
          const unpackedSub = unzipSync(new Uint8Array(await res.arrayBuffer()));
          const keys = Object.keys(unpackedSub);
          assert.ok(keys.includes('artwork/rev1-crest.svg'));
          assert.ok(
            !keys.includes('reference-images/post-sub-draft-only.png'),
            'submitted_snapshot ZIP must never leak post-submission live draft uploads',
          );
          assert.match(strFromU8(unpackedSub['README.txt']), /Submission #1 \(locked\)/);
        }
      }

      // 4. External RUN staff: omitted params default to latest submitted_snapshot; explicit submitted_snapshot succeeds;
      //    explicit live_draft or revision_snapshot are strictly rejected with 403 on all 4 routes.
      for (const route of routes) {
        const staffDefaultRes = await fetch(`${base}/api/v1/projects/${created.id}/export/${route}`, {
          headers: staffHeaders,
        });
        assert.equal(staffDefaultRes.status, 200, `Staff default ${route} should resolve latest submitted snapshot`);
        if (route === 'bom.csv') {
          const text = await staffDefaultRes.text();
          assert.match(text, /FAB-REV1/);
          assert.doesNotMatch(text, /FAB-REV2/);
        } else if (route === 'assets.zip') {
          const keys = Object.keys(unzipSync(new Uint8Array(await staffDefaultRes.arrayBuffer())));
          assert.ok(keys.includes('artwork/rev1-crest.svg'));
          assert.ok(!keys.includes('reference-images/post-sub-draft-only.png'));
        }

        const staffSubRes = await fetch(`${base}/api/v1/projects/${created.id}/export/${route}${subQuery}`, {
          headers: staffHeaders,
        });
        assert.equal(staffSubRes.status, 200, `Staff explicit submitted_snapshot ${route} should succeed`);

        const staffLiveRes = await fetch(
          `${base}/api/v1/projects/${created.id}/export/${route}?sourceType=live_draft`,
          { headers: staffHeaders },
        );
        assert.equal(staffLiveRes.status, 403, `Staff live_draft ${route} must be rejected with 403`);

        const staffRevRes = await fetch(`${base}/api/v1/projects/${created.id}/export/${route}${revQuery}`, {
          headers: staffHeaders,
        });
        assert.equal(staffRevRes.status, 403, `Staff revision_snapshot ${route} must be rejected with 403`);

        // Cross-tenant customer must be rejected with 403 even with a valid submission ID
        const otherRes = await fetch(`${base}/api/v1/projects/${created.id}/export/${route}${subQuery}`, {
          headers: otherTenantHeaders,
        });
        assert.equal(otherRes.status, 403, `Cross-tenant ${route} must be rejected with 403`);

        // Invalid sourceType must return 400
        const badSourceRes = await fetch(
          `${base}/api/v1/projects/${created.id}/export/${route}?sourceType=invalid_source`,
          { headers: ownerHeaders },
        );
        assert.equal(badSourceRes.status, 400, `Invalid sourceType on ${route} must return 400`);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildTechPackExcelWorkbook expands multi-size bySize rows and adds pivoted Fit Progression sheet with live variance formulas', async () => {
  const baseProject = buildSampleJacketProject();
  const firstPom = must(baseProject.pointsOfMeasure[0], 'first POM');
  const baseSz = must(baseProject.sizeSystem.sizes.find((s) => s.isBaseSize)?.code, 'base size');
  const allSizes = baseProject.sizeSystem.sizes.map((s) => s.code);

  // Give first POM numeric base value & tolerance so graded sizes have specs
  let project = {
    ...baseProject,
    pointsOfMeasure: baseProject.pointsOfMeasure.map((pom, idx) =>
      idx === 0
        ? {
            ...pom,
            baseSizeValue: { ...pom.baseSizeValue, value: 22 },
            toleranceMinus: { ...pom.toleranceMinus, value: 0.5 },
            tolerancePlus: { ...pom.tolerancePlus, value: 0.5 },
            gradedValues: Object.fromEntries(
              allSizes.filter((sz) => sz !== baseSz).map((sz, i) => [sz, { ...pom.baseSizeValue, value: 20 + i * 2 }]),
            ),
          }
        : pom,
    ),
  };

  // Round 1: single-size Fit on base size
  const r1Raw = createSampleRound(project, { stage: 'fit', sizeCode: baseSz }, 'usr_1', NOW);
  const r1 = {
    ...r1Raw,
    decision: 'approved_with_changes' as const,
    measurements: r1Raw.measurements.map((m) =>
      m.pomId === firstPom.id ? { ...m, measuredValue: 23.1, requestedSpecValue: 22.5 } : m,
    ),
  };
  project = { ...project, sampleRounds: [r1] };

  // Round 2: multi-size size_set across all pack sizes
  const r2Raw = createSampleRound(project, { stage: 'size_set', sizeCodes: allSizes }, 'usr_1', NOW);
  const r2 = {
    ...r2Raw,
    measurements: r2Raw.measurements.map((m) => {
      if (m.pomId !== firstPom.id || !m.bySize) return m;
      const nextBySize = { ...m.bySize };
      for (const sz of allSizes) {
        const spec = nextBySize[sz]?.specValue ?? 22;
        nextBySize[sz] = {
          ...nextBySize[sz],
          measuredValue: sz === baseSz ? spec + 0.2 : spec - 0.8,
        };
      }
      return { ...m, bySize: nextBySize };
    }),
  };
  project = { ...project, sampleRounds: [r1, r2] };

  const xlsxBytes = await buildTechPackExcelWorkbook(project);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(xlsxBytes) as never);

  const sheetNames = wb.worksheets.map((ws) => ws.name);
  assert.ok(sheetNames.includes('Fit Progression'), 'Fit Progression worksheet must be present');

  // Verify flat Sample Rounds sheet expanded all sizes of Round 2
  const sampleWs = must(wb.getWorksheet('Sample Rounds'), 'Sample Rounds worksheet');
  const flatSizesForR2 = new Set<string>();
  sampleWs.eachRow((row) => {
    if (row.getCell(1).value === 2 && row.getCell(4).value === firstPom.pomCode) {
      flatSizesForR2.add(String(row.getCell(3).value ?? ''));
    }
  });
  for (const sz of allSizes) {
    assert.ok(flatSizesForR2.has(sz), `Sample Rounds flat table must include expanded size ${sz}`);
  }

  // Verify Fit Progression sheet has continuous base-size progression across R1 and R2 with valid Excel formulas
  const progWs = must(wb.getWorksheet('Fit Progression'), 'Fit Progression worksheet');
  let baseSectionActive = false;
  let checkedBasePomRow = false;
  progWs.eachRow((row) => {
    const colA = String(row.getCell(1).value ?? '');
    if (colA.startsWith('Fit Progression — Size ')) {
      baseSectionActive = colA.includes(`Size ${baseSz}`);
      return;
    }
    if (!baseSectionActive || colA !== firstPom.pomCode) return;

    // R1: Spec=F(6), Measured=G(7), Variance=H(8), Requested=I(9)
    const r1Var = row.getCell(8).value as ExcelJS.CellFormulaValue;
    assert.equal(r1Var.formula, `ROUND(G${row.number}-F${row.number},4)`);
    const expectedR1 = evaluateSampleMeasurementForSize(must(r1.measurements[0]), baseSz, r1.sizeCode);
    assert.equal(r1Var.result, expectedR1.deviation);
    assert.equal(row.getCell(9).value, 22.5);

    // R2: Spec=J(10), Measured=K(11), Variance=L(12), Requested=M(13)
    const r2Var = row.getCell(12).value as ExcelJS.CellFormulaValue;
    assert.equal(r2Var.formula, `ROUND(K${row.number}-J${row.number},4)`);
    const expectedR2 = evaluateSampleMeasurementForSize(must(r2.measurements[0]), baseSz, r2.sizeCode);
    assert.equal(r2Var.result, expectedR2.deviation);

    checkedBasePomRow = true;
  });
  assert.equal(checkedBasePomRow, true, 'Must verify pivoted Fit Progression row for base size');
});
