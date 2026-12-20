import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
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
import { CURRENT_SCHEMA_VERSION, createUserTraceableString, TechPackProjectSchema } from '../domain/schemas';
import { buildProjectAssetsZip } from '../server/artworkBundleService';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver, NodeSqliteD1Driver } from '../server/cloudStorageAbstraction';
import { SqliteTechPackStore } from '../server/sqliteRepository';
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
