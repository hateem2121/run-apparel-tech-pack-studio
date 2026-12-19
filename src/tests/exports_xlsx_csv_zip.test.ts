import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { strFromU8, unzipSync } from 'fflate';
import { createTechPackExpressApp } from '../../server';
import { buildInitialCategoryStructures } from '../domain/categories';
import { buildBomCsv, buildTechPackExcelWorkbook, escapeCsvFormulaCell } from '../domain/excelExportEngine';
import { FactoryEngineeringOverlaySchema } from '../domain/factoryOverlaySchemas';
import { CURRENT_SCHEMA_VERSION, createUserTraceableString, TechPackProjectSchema } from '../domain/schemas';
import { buildProjectAssetsZip } from '../server/artworkBundleService';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver, NodeSqliteD1Driver } from '../server/cloudStorageAbstraction';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { must } from './testHelpers.ts';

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

test('buildTechPackExcelWorkbook outputs 6 valid sheets with imperial units, Staff Overlay, PO totals, and formula safety', async () => {
  const project = buildSampleJacketProject();
  const overlay = FactoryEngineeringOverlaySchema.parse({
    materialOverrides: {
      [must(project.materials)[0].id]: { usableWidth: 152, widthUnit: 'cm' },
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
  ]);

  // Overview contains style code & merged Staff Overlay note
  const overviewText = must(wb.getWorksheet('Overview')).getSheetValues().flat(3).filter(Boolean).join(' ');
  assert.match(overviewText, /RUN-EXP-15/);
  assert.match(overviewText, /RUN JKT BLOCK V2/);

  // Measurements sheet uses imperial unit (in) and real numeric size cells
  const measWs = must(wb.getWorksheet('Measurements (Graded)'));
  const measText = measWs.getSheetValues().flat(3).filter(Boolean).join(' ');
  assert.match(measText, /\(in\)/i, 'Measurements sheet should show imperial (in) units');

  // Fabrics sheet reflects merged Staff Overlay width (152), masks supplier name, and neutralizes leading '='
  const fabricsText = must(wb.getWorksheet('Fabrics & Layers')).getSheetValues().flat(3).filter(Boolean).join(' ');
  assert.match(fabricsText, /152/, 'Fabrics sheet should include merged Staff Overlay cuttable width');
  assert.doesNotMatch(fabricsText, /Secret Mill Ltd/, 'Supplier name must be hidden when showSupplierNames=false');
  assert.match(fabricsText, /'=CMD\|shell_injection/, 'Formula-leading text must be neutralized');

  // Original project was not mutated
  assert.notEqual(must(project.materials)[0].usableWidth, 152);

  // Colours & PO Quantities sheet includes grand total 200
  const poText = must(wb.getWorksheet('Colours & PO Quantities')).getSheetValues().flat(3).filter(Boolean).join(' ');
  assert.match(poText, /Obsidian/);
  assert.match(poText, /200/);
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
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
