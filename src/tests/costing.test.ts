import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { createTechPackExpressApp } from '../../server';
import { computeCosting, fillCostLinesFromBom, roundMoney } from '../domain/costingEngine';
import { BrandCostingSheetSchema, CostingSheetSchema, toBrandCostingSheet } from '../domain/costingSchemas';
import { buildCostingExcelWorkbook } from '../domain/excelExportEngine';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import type { BomEntry, TechPackProject } from '../domain/schemas';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService, SESSION_COOKIE_NAME } from '../server/securityService';
import { OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import {
  buildCostingCsv,
  describeCostingTotals,
  parseSignedNumber,
  validateCostingNumber,
} from '../ui/editor/costing/costingHelpers';
import { must } from './testHelpers.ts';

test('cost per garment adds waste, other costs and overhead, prices on margin and converts at the typed rate', () => {
  const sheet = CostingSheetSchema.parse({
    costCurrency: 'PKR',
    quoteCurrency: 'USD',
    exchangeRate: 280,
    materialLines: [
      { id: 'a', description: 'Shell fleece', consumption: 1.2, unit: 'm', wastePct: 5, unitPrice: 500 },
      { id: 'b', description: 'Zip', consumption: 1, unit: 'pcs', wastePct: 0, unitPrice: 120 },
      { id: 'c', description: 'Label', consumption: 1, unit: 'pcs' },
    ],
    labourCmt: 300,
    packaging: 30,
    overheadPct: 10,
    marginPct: 20,
    quotes: [{ id: 'q', party: 'Factory B', price: 5.1 }],
  });
  const result = computeCosting(sheet);
  assert.deepEqual(
    result.lines.map((line) => line.cost),
    [630, 120, null],
  );
  assert.deepEqual(result.lines[2].missing, ['price']);
  assert.equal(result.materials, 750);
  assert.equal(result.direct, 1080);
  assert.equal(result.overhead, 108);
  assert.equal(result.cost, 1188);
  assert.equal(result.price, 1485, 'margin is on the selling price: 1188 / 0.8');
  assert.equal(roundMoney(must(result.quotePrice)), 5.3);
  assert.equal(result.quotes[0].differencePct, -3.84);
  assert.deepEqual(result.missing, ['Line 3 (Label): price']);

  const noRate = computeCosting({ ...sheet, exchangeRate: null, labourCmt: null });
  assert.equal(noRate.quotePrice, null);
  assert.ok(noRate.missing.includes('Exchange rate') && noRate.missing.includes('Cut, make and trim (labour) cost'));
});

test('lines can be filled from the parts list once, without prices', () => {
  const project = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  let n = 0;
  const filled = fillCostLinesFromBom(CostingSheetSchema.parse({}), project, (prefix) => `${prefix}_${++n}`);
  assert.equal(filled.materialLines.length, project.bomEntries.length);
  assert.ok(filled.materialLines.every((line) => line.unitPrice === null && line.bomEntryId));
  assert.equal(
    fillCostLinesFromBom(filled, project).materialLines.length,
    project.bomEntries.length,
    'a second fill adds nothing',
  );
});

test('only staff and admin can read or save costing, stale saves are refused, and the pack never carries it', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-costing-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  try {
    const own = await store.createProject(staff, {
      styleCode: 'RUN-COST-1',
      styleName: 'Costed hoodie',
      categoryId: 'hoodies_sweatshirts',
    });
    await assert.rejects(store.getProjectCosting(customer, own.id), AuthorizationError);

    const empty = await store.getProjectCosting(staff, own.id);
    assert.equal(empty.stateVersion, 0);
    const sheet = CostingSheetSchema.parse({
      costCurrency: 'PKR',
      quoteCurrency: 'USD',
      exchangeRate: 280,
      labourCmt: 300,
      notes: 'secret margin',
    });
    const saved = await store.saveProjectCosting(staff, own.id, sheet, 0);
    assert.equal(saved.stateVersion, 1);
    assert.equal(saved.sheet.labourCmt, 300);
    await assert.rejects(store.saveProjectCosting(staff, own.id, sheet, 0), OptimisticConcurrencyError);
    const second = await store.saveProjectCosting(staff, own.id, { ...sheet, labourCmt: 320 }, 1);
    assert.equal(second.stateVersion, 2);

    const projectJson = JSON.stringify(await store.getProjectById(staff, own.id));
    assert.ok(
      !projectJson.includes('secret margin') && !projectJson.includes('labourCmt'),
      'costing stays out of the project payload',
    );

    // The HTTP routes refuse a customer with 403 and serve staff.
    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      env: { NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'true' },
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const asCustomer = await fetch(`${base}/api/v1/projects/${own.id}/costing`, {
        headers: { connection: 'close', 'x-dev-actor-fixture': 'customer_alpha' },
      });
      assert.equal(asCustomer.status, 403);
      const asStaff = await fetch(`${base}/api/v1/projects/${own.id}/costing`, {
        headers: { connection: 'close', 'x-dev-actor-fixture': 'run_staff' },
      });
      assert.equal(asStaff.status, 200);
      assert.equal((await asStaff.json()).costing.sheet.labourCmt, 320);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('validateCostingNumber handles empty strings, decimal commas, negatives, integers, and bounds', () => {
  assert.deepEqual(validateCostingNumber(''), { value: null });
  assert.deepEqual(validateCostingNumber('   '), { value: null });
  assert.deepEqual(validateCostingNumber('', { required: true }), { error: 'Enter a number.' });
  assert.deepEqual(validateCostingNumber('', { required: true, min: 1 }), { error: 'Enter at least 1.' });

  assert.deepEqual(validateCostingNumber('12,5'), { value: 12.5 });
  assert.deepEqual(validateCostingNumber('0,75'), { value: 0.75 });
  assert.deepEqual(validateCostingNumber('12.'), { value: 12 });
  assert.deepEqual(validateCostingNumber('1,2,3'), { error: 'Enter a valid number.' });
  assert.deepEqual(validateCostingNumber('abc'), { error: 'Enter a valid number.' });
  assert.deepEqual(validateCostingNumber('1e5'), { error: 'Enter a valid number.' });

  assert.deepEqual(validateCostingNumber('-5'), { error: 'Enter 0 or more.' });
  assert.deepEqual(validateCostingNumber('-5,5', { allowNegative: true }), { value: -5.5 });
  assert.deepEqual(validateCostingNumber('-', { allowNegative: true }), { error: 'Enter a valid number.' });
  assert.equal(parseSignedNumber('-2,5'), -2.5);
  assert.equal(parseSignedNumber('-'), null);

  assert.deepEqual(validateCostingNumber('0'), { value: 0 });
  assert.deepEqual(validateCostingNumber('0', { allowZero: false }), { error: 'Enter a number above 0.' });

  assert.deepEqual(validateCostingNumber('300', { integer: true, min: 1 }), { value: 300 });
  assert.deepEqual(validateCostingNumber('12.5', { integer: true }), { error: 'Enter a whole number.' });
  assert.deepEqual(validateCostingNumber('0', { integer: true, min: 1 }), { error: 'Enter at least 1.' });

  assert.deepEqual(validateCostingNumber('100', { max: 100 }), { value: 100 });
  assert.deepEqual(validateCostingNumber('100.1', { max: 100 }), { error: 'Enter 100 or less.' });
  assert.deepEqual(validateCostingNumber('200', { max: 200 }), { value: 200 });
  assert.deepEqual(validateCostingNumber('201', { max: 200 }), { error: 'Enter 200 or less.' });
  assert.deepEqual(validateCostingNumber('95', { max: 95 }), { value: 95 });
  assert.deepEqual(validateCostingNumber('96', { max: 95 }), { error: 'Enter 95 or less.' });
});

test('brand viewers can read brand costing but cannot mutate costing via store or production HTTP API, while brand owners and editors can save', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-costing-rbac-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const accountService = new AccountSessionService(store.driver);
  const admin = DEV_FIXTURE_IDENTITIES.run_admin;
  const r2Driver = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));

  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService,
    env: {
      NODE_ENV: 'production',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    // 1. Provision a real brand org with owner, viewer, and editor sessions
    const ownerInvite = await accountService.createInvitation(admin, {
      email: 'owner@costing-rbac.test',
      role: 'customer',
      organizationName: 'Costing RBAC Brand',
    });
    const ownerSession = await accountService.acceptInvitation({
      rawToken: ownerInvite.rawToken,
      displayName: 'Brand Owner',
      password: 'OwnerPassword!2026',
    });
    const ownerActor: ActorIdentity = {
      userId: ownerSession.user.id,
      email: ownerSession.user.email,
      displayName: ownerSession.user.displayName,
      role: 'customer',
      organizationId: ownerSession.user.organizationId,
      organizationName: ownerSession.user.organizationName,
      accountStatus: 'active',
      isDevelopmentFixture: false,
      isOrgOwner: true,
      brandRole: 'owner',
    };

    const viewerInvite = await accountService.createBrandTeamInvitation(ownerActor, {
      email: 'viewer@costing-rbac.test',
      brandRole: 'viewer',
    });
    const viewerSession = await accountService.acceptInvitation({
      rawToken: viewerInvite.rawToken,
      displayName: 'Brand Viewer',
      password: 'ViewerPassword!2026',
    });
    const viewerActor: ActorIdentity = {
      userId: viewerSession.user.id,
      email: viewerSession.user.email,
      displayName: viewerSession.user.displayName,
      role: 'customer',
      organizationId: viewerSession.user.organizationId,
      organizationName: viewerSession.user.organizationName,
      accountStatus: 'active',
      isDevelopmentFixture: false,
      isOrgOwner: false,
      brandRole: 'viewer',
    };

    const editorInvite = await accountService.createBrandTeamInvitation(ownerActor, {
      email: 'editor@costing-rbac.test',
      brandRole: 'editor',
    });
    const editorSession = await accountService.acceptInvitation({
      rawToken: editorInvite.rawToken,
      displayName: 'Brand Editor',
      password: 'EditorPassword!2026',
    });
    const editorActor: ActorIdentity = {
      userId: editorSession.user.id,
      email: editorSession.user.email,
      displayName: editorSession.user.displayName,
      role: 'customer',
      organizationId: editorSession.user.organizationId,
      organizationName: editorSession.user.organizationName,
      accountStatus: 'active',
      isDevelopmentFixture: false,
      isOrgOwner: false,
      brandRole: 'editor',
    };

    const otherOrgInvite = await accountService.createInvitation(admin, {
      email: 'other@rival-brand.test',
      role: 'customer',
      organizationName: 'Rival Brand',
    });
    const otherOrgSession = await accountService.acceptInvitation({
      rawToken: otherOrgInvite.rawToken,
      displayName: 'Rival Owner',
      password: 'RivalPassword!2026',
    });
    const otherOrgActor: ActorIdentity = {
      userId: otherOrgSession.user.id,
      email: otherOrgSession.user.email,
      displayName: otherOrgSession.user.displayName,
      role: 'customer',
      organizationId: otherOrgSession.user.organizationId,
      organizationName: otherOrgSession.user.organizationName,
      accountStatus: 'active',
      isDevelopmentFixture: false,
      isOrgOwner: true,
      brandRole: 'owner',
    };

    const suspendedOwnerActor: ActorIdentity = {
      ...ownerActor,
      accountStatus: 'suspended',
    };

    const project = await store.createProject(ownerActor, {
      styleCode: 'RBAC-COST-1',
      styleName: 'RBAC Costing Hoodie',
      categoryId: 'hoodies_sweatshirts',
    });

    const brandSheetPayload = BrandCostingSheetSchema.parse({
      costCurrency: 'USD',
      quoteCurrency: 'USD',
      orderQuantity: 500,
      packaging: 12.5,
    });

    // 2. Store-level checks: viewer can read, cannot write; suspended and cross-org customers cannot write
    const initialViewerCosting = await store.getProjectCosting(viewerActor, project.id);
    assert.equal(initialViewerCosting.audience, 'brand');
    assert.equal(initialViewerCosting.stateVersion, 0);

    await assert.rejects(
      store.saveProjectCosting(viewerActor, project.id, brandSheetPayload, 0),
      AuthorizationError,
      'brand viewer must be rejected when saving costing via store',
    );
    await assert.rejects(
      store.saveProjectCosting(suspendedOwnerActor, project.id, brandSheetPayload, 0),
      AuthorizationError,
      'suspended customer must be rejected when saving costing via store',
    );
    await assert.rejects(
      store.saveProjectCosting(otherOrgActor, project.id, brandSheetPayload, 0),
      AuthorizationError,
      'cross-organization customer must be rejected when saving costing via store',
    );

    const afterRejectedStoreSave = await store.getProjectCosting(ownerActor, project.id);
    assert.equal(afterRejectedStoreSave.stateVersion, 0, 'rejected store writes must not advance stateVersion');

    const auditRow = await store.driver
      .prepare(
        `SELECT action, actor_user_id, target_project_id
         FROM audit_events
         WHERE action = 'auth.unauthorized_rejected' AND actor_user_id = ? AND target_project_id = ?
         ORDER BY timestamp DESC LIMIT 1`,
      )
      .bind(viewerActor.userId, project.id)
      .first<{ action: string; actor_user_id: string; target_project_id: string }>();
    assert.ok(auditRow, 'rejected viewer costing write must record an auth.unauthorized_rejected audit event');

    // 3. Production HTTP checks: viewer GET -> 200, viewer PUT -> 403 and stateVersion stays 0
    const viewerGetRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/costing`, {
      headers: {
        connection: 'close',
        cookie: `${SESSION_COOKIE_NAME}=${viewerSession.rawSessionToken}`,
      },
    });
    assert.equal(viewerGetRes.status, 200);
    const viewerGetBody = (await viewerGetRes.json()) as {
      costing: { audience: string; stateVersion: number };
    };
    assert.equal(viewerGetBody.costing.audience, 'brand');
    assert.equal(viewerGetBody.costing.stateVersion, 0);

    const viewerPutRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/costing`, {
      method: 'PUT',
      headers: {
        connection: 'close',
        origin: baseUrl,
        'content-type': 'application/json',
        cookie: `${SESSION_COOKIE_NAME}=${viewerSession.rawSessionToken}`,
        'x-csrf-token': viewerSession.csrfToken,
      },
      body: JSON.stringify({
        expectedStateVersion: 0,
        sheet: { costCurrency: 'USD', quoteCurrency: 'USD', orderQuantity: 500, packaging: 12.5 },
      }),
    });
    assert.equal(viewerPutRes.status, 403, 'brand viewer PUT /costing must return HTTP 403');

    const afterViewerPut = await store.getProjectCosting(viewerActor, project.id);
    assert.equal(afterViewerPut.stateVersion, 0, 'stateVersion must remain 0 after rejected viewer PUT');

    // 4. Brand owner and brand editor can still save brand target costing
    const ownerPutRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/costing`, {
      method: 'PUT',
      headers: {
        connection: 'close',
        origin: baseUrl,
        'content-type': 'application/json',
        cookie: `${SESSION_COOKIE_NAME}=${ownerSession.rawSessionToken}`,
        'x-csrf-token': ownerSession.csrfToken,
      },
      body: JSON.stringify({
        expectedStateVersion: 0,
        sheet: { costCurrency: 'USD', quoteCurrency: 'USD', orderQuantity: 500, packaging: 12.5 },
      }),
    });
    assert.equal(ownerPutRes.status, 200, 'brand owner PUT /costing must succeed');
    const ownerPutBody = (await ownerPutRes.json()) as {
      costing: { stateVersion: number; sheet: { packaging: number | null } };
    };
    assert.equal(ownerPutBody.costing.stateVersion, 1);
    assert.equal(ownerPutBody.costing.sheet.packaging, 12.5);

    const editorPutRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/costing`, {
      method: 'PUT',
      headers: {
        connection: 'close',
        origin: baseUrl,
        'content-type': 'application/json',
        cookie: `${SESSION_COOKIE_NAME}=${editorSession.rawSessionToken}`,
        'x-csrf-token': editorSession.csrfToken,
      },
      body: JSON.stringify({
        expectedStateVersion: 1,
        sheet: { costCurrency: 'USD', quoteCurrency: 'USD', orderQuantity: 750, packaging: 15 },
      }),
    });
    assert.equal(editorPutRes.status, 200, 'brand editor PUT /costing must succeed');
    const editorPutBody = (await editorPutRes.json()) as {
      costing: { stateVersion: number; sheet: { packaging: number | null; orderQuantity: number | null } };
    };
    assert.equal(editorPutBody.costing.stateVersion, 2);
    assert.equal(editorPutBody.costing.sheet.packaging, 15);
    assert.equal(editorPutBody.costing.sheet.orderQuantity, 750);

    // Editor can also save directly via store, and viewer can read the updated costing but still cannot overwrite it
    const editorStoreSave = await store.saveProjectCosting(
      editorActor,
      project.id,
      BrandCostingSheetSchema.parse({
        costCurrency: 'USD',
        quoteCurrency: 'USD',
        orderQuantity: 1000,
        packaging: 18,
      }),
      2,
    );
    assert.equal(editorStoreSave.stateVersion, 3);

    const viewerReadUpdated = await fetch(`${baseUrl}/api/v1/projects/${project.id}/costing`, {
      headers: {
        connection: 'close',
        cookie: `${SESSION_COOKIE_NAME}=${viewerSession.rawSessionToken}`,
      },
    });
    assert.equal(viewerReadUpdated.status, 200);
    const viewerReadUpdatedBody = (await viewerReadUpdated.json()) as {
      costing: { stateVersion: number; sheet: { packaging: number | null } };
    };
    assert.equal(viewerReadUpdatedBody.costing.stateVersion, 3);
    assert.equal(viewerReadUpdatedBody.costing.sheet.packaging, 18);

    const viewerOverwriteRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/costing`, {
      method: 'PUT',
      headers: {
        connection: 'close',
        origin: baseUrl,
        'content-type': 'application/json',
        cookie: `${SESSION_COOKIE_NAME}=${viewerSession.rawSessionToken}`,
        'x-csrf-token': viewerSession.csrfToken,
      },
      body: JSON.stringify({
        expectedStateVersion: 3,
        sheet: { costCurrency: 'USD', quoteCurrency: 'USD', orderQuantity: 1, packaging: 0 },
      }),
    });
    assert.equal(viewerOverwriteRes.status, 403);
    assert.equal((await store.getProjectCosting(ownerActor, project.id)).stateVersion, 3);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function buildWeightedPoProject(): TechPackProject {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const cwBlack = {
    ...base.colorways[0],
    id: 'cw_black',
    code: 'CW-BLK',
    name: 'Core Black',
    hexPreview: '#1D1F1A',
  };
  const cwIndigo = {
    ...base.colorways[0],
    id: 'cw_indigo',
    code: 'CW-IND',
    name: 'Vintage Indigo',
    hexPreview: '#3D4856',
  };
  const cwOlive = {
    ...base.colorways[0],
    id: 'cw_olive',
    code: 'CW-OLV',
    name: 'Olive Wash',
    hexPreview: '#486549',
  };

  const baseBom = base.bomEntries[0];
  const shellBom: BomEntry = {
    ...baseBom,
    id: 'bom_shell',
    partCode: 'FAB-01',
    componentName: '420gsm French Terry',
    consumptionUnit: 'm',
    applicableColorwayIds: undefined,
    applicableSizeCodes: undefined,
    sizeVariants: {
      S: { sizeCode: 'S', quantityOverride: 1.5 },
      M: { sizeCode: 'M', quantityOverride: 1.7 },
      L: { sizeCode: 'L', quantityOverride: 2.0 },
    },
    colorwayMappings: {
      cw_black: 'Core Black',
      cw_indigo: 'Vintage Indigo',
      cw_olive: 'Olive Wash',
    },
  };
  const zipBom: BomEntry = {
    ...baseBom,
    id: 'bom_zip',
    partCode: 'TRM-01',
    componentName: '#5 Metal Zipper',
    consumptionUnit: 'pcs',
    applicableColorwayIds: undefined,
    applicableSizeCodes: undefined,
    sizeVariants: undefined,
    colorwayMappings: {
      cw_black: 'Antique Brass',
      cw_indigo: 'Antique Brass',
      cw_olive: 'Antique Brass',
    },
  };
  const patchBom: BomEntry = {
    ...baseBom,
    id: 'bom_patch',
    partCode: 'TRM-02',
    componentName: 'Olive Sleeve Patch',
    consumptionUnit: 'pcs',
    applicableColorwayIds: ['cw_olive'],
    applicableSizeCodes: ['L'],
    sizeVariants: undefined,
    colorwayMappings: {
      cw_olive: 'Tonal Olive',
    },
  };

  return {
    ...base,
    colorways: [cwBlack, cwIndigo, cwOlive],
    sizeSystem: {
      ...base.sizeSystem,
      sizes: [
        { id: 'sz_s', code: 'S', label: 'Small', sortOrder: 1, isBaseSize: false, applicable: true },
        { id: 'sz_m', code: 'M', label: 'Medium', sortOrder: 2, isBaseSize: true, applicable: true },
        { id: 'sz_l', code: 'L', label: 'Large', sortOrder: 3, isBaseSize: false, applicable: true },
      ],
    },
    bomEntries: [shellBom, zipBom, patchBom],
    orderQuantities: {
      byColorwaySize: {
        cw_black: { S: 200, M: 300 }, // 500 pcs: shell net = 200*1.5 + 300*1.7 = 810m (avg 1.62m)
        cw_indigo: { M: 250, L: 200 }, // 450 pcs: shell net = 250*1.7 + 200*2.0 = 825m (avg 1.8333m)
        cw_olive: { S: 50, M: 100, L: 100 }, // 250 pcs: shell net = 50*1.5 + 100*1.7 + 100*2.0 = 445m (avg 1.78m); patch = 100 pcs
      },
    },
  };
}

test('computeCosting computes size-weighted consumption, scoped trims, per-colorway summaries, and MRP rollup', () => {
  const project = buildWeightedPoProject();
  const sheet = CostingSheetSchema.parse({
    costCurrency: 'PKR',
    quoteCurrency: 'USD',
    exchangeRate: 280,
    labourCmt: 500,
    overheadPct: 10,
    marginPct: 20,
    landedCosts: { freightPerUnit: 1.5, dutyPct: 10, insurancePerUnit: 0.25 },
    materialLines: [
      {
        id: 'line_shell',
        bomEntryId: 'bom_shell',
        description: 'FAB-01 420gsm French Terry',
        consumption: 1.6,
        unit: 'm',
        wastePct: 5,
        unitPrice: 1000,
      },
      {
        id: 'line_zip',
        bomEntryId: 'bom_zip',
        description: 'TRM-01 #5 Metal Zipper',
        consumption: 1,
        unit: 'pcs',
        wastePct: 2,
        unitPrice: 100,
      },
      {
        id: 'line_patch',
        bomEntryId: 'bom_patch',
        description: 'TRM-02 Olive Sleeve Patch',
        consumption: 1,
        unit: 'pcs',
        wastePct: 0,
        unitPrice: 120,
      },
    ],
  });

  const result = computeCosting(sheet, project);
  assert.equal(result.orderQuantitySource, 'po');
  assert.equal(result.poGrandTotal, 1200);
  assert.equal(result.effectiveOrderQuantity, 1200);

  // Shell net = 810 + 825 + 445 = 2080m across 1200 pcs -> weighted avg = 1.7333m
  assert.equal(result.lines[0].hasSizeVariantOverride, true);
  assert.equal(result.lines[0].isScoped, false);
  assert.equal(roundMoney(must(result.lines[0].effectiveConsumption)), 1.73);
  // Shell weighted cost = (2080 / 1200) * 1.05 * 1000 = 1820 PKR
  assert.equal(result.lines[0].cost, 1820);

  // Zip: flat 1.0 across all 1200 pcs -> 1.0 * 1.02 * 100 = 102 PKR
  assert.equal(result.lines[1].hasSizeVariantOverride, false);
  assert.equal(result.lines[1].cost, 102);

  // Scoped patch: only cw_olive size L (100 pcs out of 1200) -> weighted cost = (100/1200) * 120 = 10 PKR
  assert.equal(result.lines[2].isScoped, true);
  assert.equal(result.lines[2].cost, 10);

  // Total weighted materials = 1820 + 102 + 10 = 1932 PKR
  assert.equal(result.materials, 1932);
  assert.equal(result.colorwaySummaries.length, 3);

  const blackCw = must(result.colorwaySummaries.find((c) => c.colorwayId === 'cw_black'));
  const oliveCw = must(result.colorwaySummaries.find((c) => c.colorwayId === 'cw_olive'));
  assert.equal(blackCw.quantity, 500);
  // Black materials = (810/500)*1.05*1000 + 102 + 0 = 1701 + 102 = 1803 PKR
  assert.equal(blackCw.unitMaterials, 1803);
  // Olive materials = (445/250)*1.05*1000 + 102 + (100/250)*120 = 1869 + 102 + 48 = 2019 PKR
  assert.equal(oliveCw.unitMaterials, 2019);
  assert.ok(oliveCw.unitFob > blackCw.unitFob, 'Olive colorway with larger sizes + patch must have higher unit FOB');
  assert.ok(oliveCw.unitLandedCost > oliveCw.unitFob, 'Landed cost must include freight, duty, and insurance');

  // MRP rollup: 3 rows for shell (distinct colorway shades), 1 row for zip (shared Antique Brass), 1 row for patch (restricted to Olive L = 100 pcs)
  assert.equal(result.mrpRows.length, 5);
  const shellMrp = result.mrpRows.filter((r) => r.lineId === 'line_shell');
  assert.equal(shellMrp.length, 3);
  assert.equal(shellMrp[0].netQuantity, 810);
  assert.equal(shellMrp[0].grossQuantity, 850.5);
  assert.equal(shellMrp[0].estimatedSpend, 850500);

  const zipMrp = must(result.mrpRows.find((r) => r.lineId === 'line_zip'));
  assert.equal(zipMrp.colorwayLabel, 'All colourways');
  assert.equal(zipMrp.shadeMapping, 'Antique Brass');
  assert.equal(zipMrp.netQuantity, 1200);
  assert.equal(zipMrp.grossQuantity, 1224);
  assert.equal(zipMrp.estimatedSpend, 122400);

  const patchMrp = must(result.mrpRows.find((r) => r.lineId === 'line_patch'));
  assert.equal(patchMrp.garmentQuantity, 100);
  assert.equal(patchMrp.netQuantity, 100);
  assert.equal(patchMrp.grossQuantity, 100);
  assert.equal(patchMrp.estimatedSpend, 12000);

  // Total MRP spend = (810+825+445)*1.05*1000 + 122400 + 12000 = 2184000 + 122400 + 12000 = 2318400 PKR
  assert.equal(result.totalMrpSpend, 2318400);

  // Totals summary text references weighted FOB & PO units
  const words = describeCostingTotals(sheet, result, 'staff');
  assert.match(words, /Weighted FOB/i);
  assert.match(words, /1,200 pcs/);

  // Explicit manual mode override falls back to flat line consumption and manual orderQuantity
  const manualResult = computeCosting({ ...sheet, orderQuantitySource: 'manual', orderQuantity: 300 }, project);
  assert.equal(manualResult.orderQuantitySource, 'manual');
  assert.equal(manualResult.effectiveOrderQuantity, 300);
  assert.equal(manualResult.colorwaySummaries.length, 0);
  // Flat shell: 1.6 * 1.05 * 1000 = 1680; flat zip: 102; flat patch: 120 -> 1902 PKR
  assert.equal(manualResult.materials, 1902);
  assert.equal(manualResult.mrpRows.length, 3);
  assert.equal(manualResult.mrpRows[0].netQuantity, 480);

  // Empty PO quantities falls back cleanly to manual mode without errors
  const emptyPoProject: TechPackProject = { ...project, orderQuantities: undefined };
  const emptyPoResult = computeCosting({ ...sheet, orderQuantity: null }, emptyPoProject);
  assert.equal(emptyPoResult.orderQuantitySource, 'manual');
  assert.equal(emptyPoResult.poGrandTotal, 0);
  assert.equal(emptyPoResult.materials, 1902);
  assert.equal(emptyPoResult.colorwaySummaries.length, 0);
  assert.equal(emptyPoResult.mrpRows.length, 0);
});

test('CSV and Excel costing exports include colorway summary, MRP rollup with live formulas, and enforce brand redaction', async () => {
  const project = buildWeightedPoProject();
  const staffSheet = CostingSheetSchema.parse({
    costCurrency: 'PKR',
    quoteCurrency: 'USD',
    exchangeRate: 280,
    labourCmt: 500,
    overheadPct: 10,
    marginPct: 20,
    notes: 'CONFIDENTIAL_FACTORY_MARGIN_NOTE',
    materialLines: [
      {
        id: 'line_shell',
        bomEntryId: 'bom_shell',
        description: 'FAB-01 420gsm French Terry',
        consumption: 1.6,
        unit: 'm',
        wastePct: 5,
        unitPrice: 1000,
      },
      {
        id: 'line_zip',
        bomEntryId: 'bom_zip',
        description: 'TRM-01 #5 Metal Zipper',
        consumption: 1,
        unit: 'pcs',
        wastePct: 2,
        unitPrice: 100,
      },
    ],
  });

  const staffResult = computeCosting(staffSheet, project);
  const staffCsv = buildCostingCsv(project, staffSheet, staffResult, 'staff');
  assert.match(staffCsv, /Colourway cost summary/);
  assert.match(staffCsv, /Core Black/);
  assert.match(staffCsv, /Material requirements \(MRP\)/);
  assert.match(staffCsv, /Total MRP spend/);
  assert.match(staffCsv, /Overhead/);

  const brandSheet = toBrandCostingSheet(staffSheet);
  const brandResult = computeCosting(brandSheet, project);
  const brandCsv = buildCostingCsv(project, brandSheet, brandResult, 'brand');
  assert.match(brandCsv, /Colourway cost summary/);
  assert.match(brandCsv, /Material requirements \(MRP\)/);
  assert.doesNotMatch(brandCsv, /Overhead|labourCmt|CONFIDENTIAL_FACTORY_MARGIN_NOTE/);

  // Staff Excel workbook
  const staffXlsx = await buildCostingExcelWorkbook(project, staffSheet, 'staff');
  const staffWb = new ExcelJS.Workbook();
  await staffWb.xlsx.load(Buffer.from(staffXlsx) as never);
  assert.deepEqual(
    staffWb.worksheets.map((ws) => ws.name),
    ['Costing Summary', 'Material Requirements (MRP)'],
  );
  const mrpWs = must(staffWb.getWorksheet('Material Requirements (MRP)'));
  const mrpFormulas: string[] = [];
  mrpWs.eachRow((row) => {
    row.eachCell((cell) => {
      if (cell.value && typeof cell.value === 'object' && 'formula' in cell.value) {
        mrpFormulas.push((cell.value as ExcelJS.CellFormulaValue).formula);
      }
    });
  });
  assert.ok(
    mrpFormulas.some((f) => f.includes('*(1+')),
    'MRP sheet must include live gross order quantity formulas',
  );
  assert.ok(
    mrpFormulas.some((f) => f.startsWith('SUM(')),
    'MRP sheet must include live SUM formula for total spend',
  );

  // Brand Excel workbook must omit staff-only overhead/labour/margin/notes even if raw staffSheet is passed
  const brandXlsx = await buildCostingExcelWorkbook(project, staffSheet, 'brand');
  const brandWb = new ExcelJS.Workbook();
  await brandWb.xlsx.load(Buffer.from(brandXlsx) as never);
  const brandText = brandWb.worksheets
    .flatMap((ws) => ws.getSheetValues().flat(3))
    .filter(Boolean)
    .join(' ');
  assert.match(brandText, /Core Black/);
  assert.match(brandText, /TOTAL MRP SPEND/);
  assert.doesNotMatch(brandText, /Overhead|Cost per garment|CONFIDENTIAL_FACTORY_MARGIN_NOTE/);
});
