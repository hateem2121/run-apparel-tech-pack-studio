import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { createTechPackExpressApp } from '../../server';
import type {
  LibraryAssetRecord,
  LibraryColorwayRecord,
  LibraryImportResult,
  LibraryMaterialRecord,
  PropagateLibraryItemResult,
} from '../domain/materialLibrarySchemas';
import { instantiateMaterialFromLibrary } from '../domain/materialLibrarySync';
import {
  createMissingTraceableNumber,
  createUserTraceableNumber,
  createUserTraceableString,
  type TechPackProject,
} from '../domain/schemas';
import { EphemeralFilesystemR2Driver, NodeSqliteD1Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';

// Minimal valid 1x1 PNG (67 bytes)
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/run_tp_session=[^;]+/);
  return match ? match[0] : '';
}

function makeFabricSpec(
  overrides: Partial<{
    materialCode: string;
    materialName: string;
    composition: string;
    weightGsm: number;
    supplierRef: string;
    supportingAssetIds: string[];
    defaultUnitCost: number;
    currency: string;
    moq: string;
    leadTimeDays: number;
  }> = {},
) {
  const ts = new Date().toISOString();
  return {
    materialCode: overrides.materialCode ?? 'FAB-SWATCH-01',
    materialName: overrides.materialName ?? 'Organic Loopback Terry',
    materialClass: 'fabric' as const,
    garmentLayer: 'outer_shell' as const,
    materialType: 'knit_fabric' as const,
    knitOrWoven: 'knit' as const,
    structureDescription: '3-end loopback',
    compositionFibers: [{ fiberName: 'Organic Cotton', percentage: 100 }],
    compositionSummary: createUserTraceableString(overrides.composition ?? '100% Organic Cotton', 'usr_test', ts),
    weightSpec: createUserTraceableNumber(overrides.weightGsm ?? 420, 'usr_test', ts),
    weightUnit: 'gsm' as const,
    fullWidth: createMissingTraceableNumber('usr_test', ts),
    usableWidth: createUserTraceableNumber(175, 'usr_test', ts),
    widthUnit: 'cm' as const,
    colorOrShadeNote: 'Raw ecru',
    finishTreatment: 'Enzyme wash',
    coatingOrLamination: '',
    stretchProperties: '',
    shrinkageRequirement: createUserTraceableString('±3%', 'usr_test', ts),
    performanceProperties: '',
    placementUsage: 'Body & sleeves',
    supplierRef: overrides.supplierRef ?? 'Mill Alpha',
    supplierMaterialCode: 'MA-420',
    defaultUnitCost: overrides.defaultUnitCost ?? 14.5,
    currency: overrides.currency ?? 'USD',
    moq: overrides.moq ?? '300 yds',
    leadTimeDays: overrides.leadTimeDays ?? 28,
    approvedAlternatives: [],
    testingRequirements: '',
    supportingAssetIds: overrides.supportingAssetIds ?? [],
    verificationStatus: 'unverified' as const,
    notes: 'Core fabric',
  };
}

function makeColorwaySpec(
  overrides: Partial<{
    code: string;
    name: string;
    hexPreview: string;
    supportingAssetIds: string[];
  }> = {},
) {
  const ts = new Date().toISOString();
  return {
    code: overrides.code ?? 'CW-SWATCH-01',
    name: overrides.name ?? 'Slate Indigo',
    pantoneOrColorRef: createUserTraceableString('19-4024 TCX', 'usr_test', ts),
    colorStandardSystem: 'pantone_tcx' as const,
    hexPreview: overrides.hexPreview ?? '#2F3E50',
    status: 'active' as const,
    supportingAssetIds: overrides.supportingAssetIds ?? [],
    notes: 'Seasonal indigo',
  };
}

async function setupServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-mat-hub-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-hub-secret-9999',
  };
  const accountSvc = new AccountSessionService(driver, { env });
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    accountService: accountSvc,
    autoBackup: null,
    env,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const originHeaders = { 'Content-Type': 'application/json', Origin: base };

  const bootRes = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
    method: 'POST',
    headers: originHeaders,
    body: JSON.stringify({
      bootstrapSecret: 'bootstrap-hub-secret-9999',
      email: 'admin@wear-run.example',
      displayName: 'RUN Admin',
      password: 'AdminPassword123',
    }),
  });
  assert.equal(bootRes.status, 201);
  const adminCookie = extractCookie(bootRes);
  const { csrfToken: adminCsrf } = (await bootRes.json()) as { csrfToken: string };

  const createSession = async (
    email: string,
    role: 'customer' | 'staff',
    orgName: string,
    displayName: string,
    opts?: { brandRole?: 'owner' | 'editor' | 'viewer'; organizationId?: string },
  ) => {
    const invRes = await fetch(`${base}/api/v1/auth/invitations`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminCsrf },
      body: JSON.stringify({
        email,
        role,
        organizationName: opts?.organizationId ? undefined : orgName,
        organizationId: opts?.organizationId,
        brandRole: opts?.brandRole,
      }),
    });
    assert.equal(invRes.status, 201);
    const { previewInvitationToken } = (await invRes.json()) as { previewInvitationToken: string };

    const accRes = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({ token: previewInvitationToken, displayName, password: 'BrandPassword123' }),
    });
    assert.equal(accRes.status, 201);
    const cookie = extractCookie(accRes);
    const body = (await accRes.json()) as { csrfToken: string; user: { id: string; organizationId: string } };
    return {
      cookie,
      csrf: body.csrfToken,
      userId: body.user.id,
      orgId: body.user.organizationId,
      headers: { ...originHeaders, Cookie: cookie, 'x-csrf-token': body.csrfToken },
    };
  };

  return {
    tmpDir,
    driver,
    store,
    server,
    base,
    originHeaders,
    createSession,
    cleanup: () => {
      server.close();
      driver.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('Library swatch assets enforce MIME/size validation, org isolation, RBAC, non-cascade on project delete, and swatch propagation', async () => {
  const ctx = await setupServer();
  try {
    const brandA = await ctx.createSession('a@alpha.example', 'customer', 'Alpha Apparel', 'Alice');
    const brandB = await ctx.createSession('b@beta.example', 'customer', 'Beta Apparel', 'Bob');
    const viewerA = await ctx.createSession('viewer@alpha.example', 'customer', 'Alpha Apparel', 'Viewer', {
      brandRole: 'viewer',
      organizationId: brandA.orgId,
    });

    // 1. Rejects non-image MIME (SVG), path traversal filenames, and oversized (>5MB) uploads
    const svgRes = await fetch(`${ctx.base}/api/v1/library/assets`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'malicious.svg',
        mimeType: 'image/svg+xml',
        contentBase64OrUtf8: Buffer.from('<svg></svg>').toString('base64'),
      }),
    });
    assert.equal(svgRes.status, 400);

    const traversalRes = await fetch(`${ctx.base}/api/v1/library/assets`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: '../../evil.png',
        mimeType: 'image/png',
        contentBase64OrUtf8: TINY_PNG_BASE64,
      }),
    });
    assert.equal(traversalRes.status, 400);

    const oversizedBuf = Buffer.alloc(5 * 1024 * 1024 + 64, 0x41);
    const bigRes = await fetch(`${ctx.base}/api/v1/library/assets`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'huge.png',
        mimeType: 'image/png',
        contentBase64OrUtf8: oversizedBuf.toString('base64'),
      }),
    });
    assert.equal(bigRes.status, 400);

    // 2. Read-only viewer cannot upload library swatches (403)
    const viewerUpload = await fetch(`${ctx.base}/api/v1/library/assets`, {
      method: 'POST',
      headers: viewerA.headers,
      body: JSON.stringify({
        fileName: 'swatch.png',
        mimeType: 'image/png',
        contentBase64OrUtf8: TINY_PNG_BASE64,
      }),
    });
    assert.equal(viewerUpload.status, 403);

    // 3. Brand A uploads a PNG swatch with spaces & parentheses -> sanitized safely
    const uploadRes = await fetch(`${ctx.base}/api/v1/library/assets`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'organic terry swatch (1).png',
        mimeType: 'image/png',
        contentBase64OrUtf8: TINY_PNG_BASE64,
      }),
    });
    assert.equal(uploadRes.status, 201);
    const { asset: swatch1 } = (await uploadRes.json()) as { asset: LibraryAssetRecord };
    assert.ok(swatch1.id.startsWith('libast_'));
    assert.equal(swatch1.organizationId, brandA.orgId);
    assert.equal(swatch1.sanitizedName, 'organic_terry_swatch__1_.png');
    assert.ok(!swatch1.r2ObjectKey.includes(' '));

    // 4. Brand A can download its swatch; Brand B gets 404 (strict org isolation)
    const getA = await fetch(`${ctx.base}/api/v1/library/assets/${swatch1.id}`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(getA.status, 200);
    assert.equal(getA.headers.get('content-type'), 'image/png');
    assert.ok((getA.headers.get('content-disposition') ?? '').includes('organic_terry_swatch__1_.png'));
    const bytes = Buffer.from(await getA.arrayBuffer());
    assert.equal(bytes.toString('base64'), TINY_PNG_BASE64);

    const getB = await fetch(`${ctx.base}/api/v1/library/assets/${swatch1.id}`, {
      headers: { Cookie: brandB.cookie },
    });
    assert.equal(getB.status, 404);

    const delB = await fetch(`${ctx.base}/api/v1/library/assets/${swatch1.id}`, {
      method: 'DELETE',
      headers: brandB.headers,
    });
    assert.equal(delB.status, 404);

    // 5. Brand B cannot attach Brand A's swatch ID to a Brand B library material
    const crossOrgMat = await fetch(`${ctx.base}/api/v1/library/materials`, {
      method: 'POST',
      headers: brandB.headers,
      body: JSON.stringify({
        spec: makeFabricSpec({ materialCode: 'B-FAB-01', supportingAssetIds: [swatch1.id] }),
      }),
    });
    assert.equal(crossOrgMat.status, 403);

    // 6. Brand A creates library fabric & colorway with swatch1 and sourcing metadata
    const matRes = await fetch(`${ctx.base}/api/v1/library/materials`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        spec: makeFabricSpec({
          materialCode: 'A-FAB-01',
          supportingAssetIds: [swatch1.id],
          defaultUnitCost: 16.25,
          currency: 'EUR',
          moq: '250 m',
          leadTimeDays: 21,
        }),
      }),
    });
    assert.equal(matRes.status, 201);
    const { material: libMat } = (await matRes.json()) as { material: LibraryMaterialRecord };
    assert.deepEqual(libMat.spec.supportingAssetIds, [swatch1.id]);
    assert.equal(libMat.spec.defaultUnitCost, 16.25);
    assert.equal(libMat.spec.currency, 'EUR');
    assert.equal(libMat.spec.moq, '250 m');
    assert.equal(libMat.spec.leadTimeDays, 21);

    const cwRes = await fetch(`${ctx.base}/api/v1/library/colorways`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        spec: makeColorwaySpec({ supportingAssetIds: [swatch1.id] }),
      }),
    });
    assert.equal(cwRes.status, 201);
    const { colorway: libCw } = (await cwRes.json()) as { colorway: LibraryColorwayRecord };
    assert.deepEqual(libCw.spec.supportingAssetIds, [swatch1.id]);

    // 7. Create a project referencing libMat (with a project-local ast_ attachment), then propagate swatch2
    const projRes = await fetch(`${ctx.base}/api/v1/projects`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        styleName: 'Heavyweight Zip Hoodie',
        styleCode: 'HD-901',
        categoryId: 'hoodies_sweatshirts',
      }),
    });
    assert.equal(projRes.status, 201);
    const createdProj = (await projRes.json()) as { project: TechPackProject };
    const { project: projWithMat, created: instMat } = instantiateMaterialFromLibrary(
      createdProj.project,
      libMat,
      'linked',
      brandA.userId,
    );
    assert.deepEqual(instMat.supportingAssetIds, [swatch1.id]);

    const updatedProj: TechPackProject = {
      ...projWithMat,
      materials: (projWithMat.materials ?? []).map((m) =>
        m.id === instMat.id ? { ...m, supportingAssetIds: [...m.supportingAssetIds, 'ast_project_local_note'] } : m,
      ),
    };
    const saveRes = await fetch(`${ctx.base}/api/v1/projects/${updatedProj.id}`, {
      method: 'PUT',
      headers: brandA.headers,
      body: JSON.stringify({
        project: updatedProj,
        expectedRevision: createdProj.project.revisionNumber,
        expectedUpdatedAt: createdProj.project.updatedAt,
        saveRevisionSnapshot: false,
      }),
    });
    assert.equal(saveRes.status, 200);

    // Upload swatch2 and update library material, then propagate to draft project
    const upload2Res = await fetch(`${ctx.base}/api/v1/library/assets`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'swatch-v2.webp',
        mimeType: 'image/webp',
        contentBase64OrUtf8: TINY_PNG_BASE64,
      }),
    });
    assert.equal(upload2Res.status, 201);
    const { asset: swatch2 } = (await upload2Res.json()) as { asset: LibraryAssetRecord };

    const updMatRes = await fetch(`${ctx.base}/api/v1/library/materials/${libMat.id}`, {
      method: 'PUT',
      headers: brandA.headers,
      body: JSON.stringify({
        spec: {
          ...libMat.spec,
          materialName: 'Organic Loopback Terry v2',
          supportingAssetIds: [swatch2.id],
        },
      }),
    });
    assert.equal(updMatRes.status, 200);

    const propRes = await fetch(`${ctx.base}/api/v1/library/items/${libMat.id}/propagate`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ itemType: 'material' }),
    });
    assert.equal(propRes.status, 200);
    const propBody = (await propRes.json()) as { result: PropagateLibraryItemResult };
    assert.equal(propBody.result.updatedProjectIds.length, 1);

    const fetchedProjRes = await fetch(`${ctx.base}/api/v1/projects/${updatedProj.id}`, {
      headers: { Cookie: brandA.cookie },
    });
    const fetchedProj = (await fetchedProjRes.json()) as { project: TechPackProject };
    // New library swatch replaces old library swatch, while project-local ast_ attachment is preserved
    const propagatedMat = (fetchedProj.project.materials ?? []).find((m) => m.id === instMat.id);
    assert.ok(propagatedMat);
    assert.deepEqual(propagatedMat.supportingAssetIds, [swatch2.id, 'ast_project_local_note']);

    // 8. Deleting the project row in SQLite does NOT cascade-delete swatch1 or swatch2
    await ctx.driver.prepare('DELETE FROM projects WHERE id = ?').bind(updatedProj.id).run();

    const stillThereRes = await fetch(`${ctx.base}/api/v1/library/assets/${swatch2.id}`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(stillThereRes.status, 200);

    // 9. Brand A can explicitly delete swatch1
    const delSwatchRes = await fetch(`${ctx.base}/api/v1/library/assets/${swatch1.id}`, {
      method: 'DELETE',
      headers: brandA.headers,
    });
    assert.equal(delSwatchRes.status, 200);

    const goneRes = await fetch(`${ctx.base}/api/v1/library/assets/${swatch1.id}`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(goneRes.status, 404);
  } finally {
    ctx.cleanup();
  }
});

test('Bulk CSV & XLSX import/export supports template download, dry-run validation, custom column mapping, skip/update duplicate strategies, and swatch preservation', async () => {
  const ctx = await setupServer();
  try {
    const brandA = await ctx.createSession('import-a@alpha.example', 'customer', 'Alpha Studio', 'Alice');
    const brandB = await ctx.createSession('import-b@beta.example', 'customer', 'Beta Studio', 'Bob');
    const viewerA = await ctx.createSession('import-viewer@alpha.example', 'customer', 'Alpha Studio', 'Viewer', {
      brandRole: 'viewer',
      organizationId: brandA.orgId,
    });

    // 1. Download CSV and XLSX templates
    const csvTplRes = await fetch(`${ctx.base}/api/v1/library/materials/export?format=csv&template=true`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(csvTplRes.status, 200);
    const csvTplText = await csvTplRes.text();
    assert.ok(csvTplText.includes('material_code'));
    assert.ok(csvTplText.includes('default_unit_cost'));

    const xlsxTplRes = await fetch(`${ctx.base}/api/v1/library/materials/export?format=xlsx&template=true`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(xlsxTplRes.status, 200);
    const tplWb = new ExcelJS.Workbook();
    await tplWb.xlsx.load(await xlsxTplRes.arrayBuffer());
    assert.ok(tplWb.worksheets.length >= 1);

    // 2. Read-only viewer cannot import (403)
    const viewerImport = await fetch(`${ctx.base}/api/v1/library/materials/import`, {
      method: 'POST',
      headers: viewerA.headers,
      body: JSON.stringify({
        fileName: 'test.csv',
        contentBase64OrUtf8: Buffer.from('material_code,material_name,material_class\nX1,Test,fabric\n').toString(
          'base64',
        ),
        dryRun: true,
        duplicateStrategy: 'skip',
      }),
    });
    assert.equal(viewerImport.status, 403);

    // 3. Seed one existing fabric with a swatch so we can test duplicate skip vs update preserving swatch
    const swRes = await fetch(`${ctx.base}/api/v1/library/assets`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'existing-swatch.png',
        mimeType: 'image/png',
        contentBase64OrUtf8: TINY_PNG_BASE64,
      }),
    });
    const { asset: existingSwatch } = (await swRes.json()) as { asset: LibraryAssetRecord };

    const seedMatRes = await fetch(`${ctx.base}/api/v1/library/materials`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        spec: makeFabricSpec({
          materialCode: 'FAB-001',
          materialName: 'Original Terry',
          supportingAssetIds: [existingSwatch.id],
          defaultUnitCost: 10.0,
        }),
      }),
    });
    assert.equal(seedMatRes.status, 201);

    // 4. Dry-run CSV with: 1 duplicate (FAB-001), 1 valid new trim (TRM-001), 1 invalid row (missing code + bad weight)
    const csvInput = [
      'SKU,Title,Category,Composition,GSM,Supplier,Unit Cost,Currency,MOQ,Lead Time',
      'FAB-001,Updated Terry via CSV,fabric,100% Organic Cotton,450,Mill Beta,15.50,USD,500,30',
      'TRM-001,YKK #5 Coil Zip,trim,Recycled Nylon,,YKK Japan,1.25,USD,1000,14',
      ',Missing Code Row,fabric,Cotton,not-a-number,Mill X,badcost,USD,-5,10',
    ].join('\n');

    const dryRunRes = await fetch(`${ctx.base}/api/v1/library/materials/import`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'mill-catalog.csv',
        contentBase64OrUtf8: Buffer.from(csvInput, 'utf8').toString('base64'),
        dryRun: true,
        duplicateStrategy: 'skip',
      }),
    });
    assert.equal(dryRunRes.status, 200);
    const { result: dryRun } = (await dryRunRes.json()) as { result: LibraryImportResult };
    assert.equal(dryRun.dryRun, true);
    assert.equal(dryRun.totalRows, 3);
    assert.equal(dryRun.validRows, 2);
    assert.equal(dryRun.errorCount, 1);
    assert.equal(dryRun.createdCount, 1);
    assert.equal(dryRun.skippedCount, 1);
    assert.equal(dryRun.updatedCount, 0);
    assert.ok(dryRun.errors.some((e) => e.rowNumber === 4 && e.field === 'material_code'));

    // Verify dryRun did NOT persist TRM-001
    const afterDryRun = await fetch(`${ctx.base}/api/v1/library/materials`, {
      headers: { Cookie: brandA.cookie },
    });
    const { materials: matsAfterDryRun } = (await afterDryRun.json()) as { materials: LibraryMaterialRecord[] };
    assert.equal(matsAfterDryRun.length, 1);

    // 5. Commit CSV with duplicateStrategy='skip' -> creates TRM-001, leaves FAB-001 untouched
    const commitSkipRes = await fetch(`${ctx.base}/api/v1/library/materials/import`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'mill-catalog.csv',
        contentBase64OrUtf8: Buffer.from(csvInput, 'utf8').toString('base64'),
        dryRun: false,
        duplicateStrategy: 'skip',
      }),
    });
    assert.equal(commitSkipRes.status, 201);
    const { result: commitSkip } = (await commitSkipRes.json()) as { result: LibraryImportResult };
    assert.equal(commitSkip.dryRun, false);
    assert.equal(commitSkip.createdCount, 1);
    assert.equal(commitSkip.skippedCount, 1);
    assert.equal(commitSkip.updatedCount, 0);

    // 6. Commit XLSX with duplicateStrategy='update' and custom columnMapping -> updates FAB-001 while preserving existingSwatch!
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Catalog');
    sheet.addRow(['CustomCodeCol', 'CustomNameCol', 'ClassCol', 'PriceCol', 'CurrencyCol']);
    sheet.addRow(['FAB-001', 'Updated Terry via XLSX', 'fabric', 18.75, 'EUR']);
    sheet.addRow(['FAB-002', 'Lightweight Poplin', 'fabric', 8.4, 'USD']);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const commitUpdateRes = await fetch(`${ctx.base}/api/v1/library/materials/import`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'catalog.xlsx',
        contentBase64OrUtf8: xlsxBuf.toString('base64'),
        dryRun: false,
        duplicateStrategy: 'update',
        columnMapping: {
          material_code: 'CustomCodeCol',
          material_name: 'CustomNameCol',
          material_class: 'ClassCol',
          default_unit_cost: 'PriceCol',
          currency: 'CurrencyCol',
        },
      }),
    });
    assert.equal(commitUpdateRes.status, 201);
    const { result: commitUpdate } = (await commitUpdateRes.json()) as { result: LibraryImportResult };
    assert.equal(commitUpdate.createdCount, 1);
    assert.equal(commitUpdate.updatedCount, 1);

    const listARes = await fetch(`${ctx.base}/api/v1/library/materials`, {
      headers: { Cookie: brandA.cookie },
    });
    const { materials: matsA } = (await listARes.json()) as { materials: LibraryMaterialRecord[] };
    assert.equal(matsA.length, 3);
    const updatedFab1 = matsA.find((m) => m.materialCode === 'FAB-001');
    assert.ok(updatedFab1);
    assert.equal(updatedFab1.materialName, 'Updated Terry via XLSX');
    assert.equal(updatedFab1.spec.defaultUnitCost, 18.75);
    assert.equal(updatedFab1.spec.currency, 'EUR');
    assert.deepEqual(
      updatedFab1.spec.supportingAssetIds,
      [existingSwatch.id],
      'Updating via import must preserve existing library swatches',
    );

    // 7. Export CSV & XLSX scoped to Brand A (Brand B export must be empty)
    const expCsvA = await fetch(`${ctx.base}/api/v1/library/materials/export?format=csv`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(expCsvA.status, 200);
    const expCsvText = await expCsvA.text();
    assert.ok(expCsvText.includes('FAB-001'));
    assert.ok(expCsvText.includes('TRM-001'));
    assert.ok(expCsvText.includes('FAB-002'));

    const expXlsxA = await fetch(`${ctx.base}/api/v1/library/materials/export?format=xlsx`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(expXlsxA.status, 200);
    const expWb = new ExcelJS.Workbook();
    await expWb.xlsx.load(await expXlsxA.arrayBuffer());
    const expSheet = expWb.worksheets[0];
    assert.ok(expSheet);
    assert.equal(expSheet.rowCount, 4); // 1 header + 3 materials

    const expCsvB = await fetch(`${ctx.base}/api/v1/library/materials/export?format=csv`, {
      headers: { Cookie: brandB.cookie },
    });
    assert.equal(expCsvB.status, 200);
    const expCsvBText = await expCsvB.text();
    assert.ok(!expCsvBText.includes('FAB-001'));
  } finally {
    ctx.cleanup();
  }
});
