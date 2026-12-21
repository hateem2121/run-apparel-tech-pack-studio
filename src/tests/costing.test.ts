import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { computeCosting, fillCostLinesFromBom, roundMoney } from '../domain/costingEngine';
import { BrandCostingSheetSchema, CostingSheetSchema } from '../domain/costingSchemas';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService, SESSION_COOKIE_NAME } from '../server/securityService';
import { OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import { parseSignedNumber, validateCostingNumber } from '../ui/editor/costing/costingHelpers';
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
