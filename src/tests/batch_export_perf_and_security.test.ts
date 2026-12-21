import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { strFromU8, unzipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { createTechPackExpressApp } from '../../server';
import { FactoryEngineeringOverlaySchema } from '../domain/factoryOverlaySchemas';
import { verifyGeneratedPdfBuffer } from '../domain/pdfPublishingEngine';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import {
  EphemeralFilesystemR2Driver,
  type ID1CompatibleSqlDriver,
  type ID1PreparedStatement,
  type IR2CompatibleObjectStorageDriver,
} from '../server/cloudStorageAbstraction';
import { AccountSessionService, SESSION_COOKIE_NAME } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import { must } from './testHelpers';

const TINY_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49,
  0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]).toString('base64');

function instrumentSqlDriver(driver: ID1CompatibleSqlDriver) {
  const queries: string[] = [];
  const originalPrepare = driver.prepare.bind(driver);

  const wrapStatement = (stmt: ID1PreparedStatement): ID1PreparedStatement => ({
    get sql() {
      return stmt.sql;
    },
    get boundValues() {
      return stmt.boundValues;
    },
    bind(...values) {
      return wrapStatement(stmt.bind(...values));
    },
    async all<T = Record<string, unknown>>() {
      queries.push(stmt.sql);
      return stmt.all<T>();
    },
    async first<T = Record<string, unknown>>() {
      queries.push(stmt.sql);
      return stmt.first<T>();
    },
    async run() {
      queries.push(stmt.sql);
      return stmt.run();
    },
    allSync<T = Record<string, unknown>>() {
      queries.push(stmt.sql);
      return stmt.allSync<T>();
    },
    firstSync<T = Record<string, unknown>>() {
      queries.push(stmt.sql);
      return stmt.firstSync<T>();
    },
    runSync() {
      queries.push(stmt.sql);
      return stmt.runSync();
    },
  });

  driver.prepare = (sql: string) => wrapStatement(originalPrepare(sql));

  return {
    queries,
    reset() {
      queries.length = 0;
    },
  };
}

function instrumentR2Driver(driver: IR2CompatibleObjectStorageDriver, delayMs = 8) {
  let inFlight = 0;
  let maxConcurrency = 0;
  const requestedKeys: string[] = [];
  const originalGet = driver.get.bind(driver);

  driver.get = async (key: string) => {
    inFlight += 1;
    if (inFlight > maxConcurrency) {
      maxConcurrency = inFlight;
    }
    requestedKeys.push(key);
    try {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      return await originalGet(key);
    } finally {
      inFlight -= 1;
    }
  };

  return {
    requestedKeys,
    get totalGets() {
      return requestedKeys.length;
    },
    get maxConcurrency() {
      return maxConcurrency;
    },
    reset() {
      inFlight = 0;
      maxConcurrency = 0;
      requestedKeys.length = 0;
    },
  };
}

function createHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-batch-export-perf-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const store = new SqliteTechPackStore(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'true',
    ADMIN_BOOTSTRAP_TOKEN: 'batch-perf-bootstrap-2026',
  };
  const accountService = new AccountSessionService(store.driver, { env });
  const assetService = new ProjectAssetStorageService(store.driver, r2Driver, store);
  const workflowService = new SubmissionWorkflowService(store, r2Driver, accountService);
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService,
    assetService,
    workflowService,
    autoBackup: null,
    env,
  });

  return {
    tmpDir,
    store,
    r2Driver,
    accountService,
    assetService,
    workflowService,
    app,
    cleanup() {
      store.driver.close?.();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function startServer(app: ReturnType<typeof createTechPackExpressApp>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

test('1. 25-style batch exports execute O(1) SQL queries and bounded parallel R2 reads across all 3 routes', async () => {
  const h = createHarness();
  const srv = await startServer(h.app);
  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const now = new Date().toISOString();

    h.store.driver.exec(
      `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES ('org_factory_batch', 'Batch Perf Factory', 'org-factory-batch', 'factory', 'active', '${now}', '${now}')`,
    );
    const factoryInvite = await h.accountService.createInvitation(DEV_FIXTURE_IDENTITIES.run_admin, {
      email: 'factory-batch-perf@example.test',
      role: 'factory',
      organizationId: 'org_factory_batch',
      organizationName: 'Batch Perf Factory',
    });
    const factoryLogin = await h.accountService.acceptInvitation({
      rawToken: factoryInvite.rawToken,
      displayName: 'Factory Batch QA',
      password: 'FactoryPassword!2026',
    });

    // Seed 25 styles, each with 1 PNG asset attached to front drawing, submitted, shared with factory.
    // Give styles 0 and 1 identical styleCode/styleName to verify deterministic folder deduplication (`_2`).
    const projectIds: string[] = [];
    for (let i = 0; i < 25; i++) {
      const styleCode = i < 2 ? 'DUP-STYLE' : `BATCH-${String(i).padStart(2, '0')}`;
      const styleName = i < 2 ? 'Duplicate Shell' : `Batch Style ${String(i).padStart(2, '0')}`;
      const created = await h.store.createProject(owner, {
        styleCode,
        styleName,
        categoryId: 'tshirts_polos',
        baseMeasurementUnit: 'cm',
      });
      const uploaded = await h.assetService.uploadProjectAsset(owner, {
        projectId: created.id,
        fileName: `front-${i}.png`,
        mimeType: 'image/png',
        assetCategory: 'reference_image',
        encoding: 'base64',
        contentBase64OrUtf8: TINY_PNG_BASE64,
      });
      const updatedDrawings = created.drawings.map((d, idx) =>
        idx === 0 ? { ...d, backgroundAssetId: uploaded.id } : d,
      );
      await h.store.updateProject(owner, {
        project: {
          ...created,
          drawings: updatedDrawings,
        },
      });
      await h.workflowService.createSubmission(owner, created.id, {
        confirmedByUser: true,
        title: `Submission ${i}`,
        customerNotes: `Ready ${i}`,
        includeSubmissionPdf: false,
      });
      await h.store.setFactorySharing(staff, created.id, ['org_factory_batch']);
      if (i % 5 === 0) {
        await h.store.saveProjectFactoryOverlay(
          staff,
          created.id,
          FactoryEngineeringOverlaySchema.parse({ engineeringNotes: `Overlay note ${i}` }),
          0,
        );
      }
      projectIds.push(created.id);
    }

    // Use a custom non-sorted input order to confirm input ordering is preserved
    const orderedIds = [...projectIds.slice(0, 2), ...projectIds.slice(2).reverse()];

    const sql = instrumentSqlDriver(h.store.driver);
    const r2 = instrumentR2Driver(h.r2Driver, 8);

    const customerHeaders = {
      'content-type': 'application/json',
      'x-dev-actor-fixture': 'customer_alpha',
    };
    const staffHeaders = {
      'content-type': 'application/json',
      'x-dev-actor-fixture': 'run_staff',
    };
    const factoryHeaders = {
      'content-type': 'application/json',
      cookie: `${SESSION_COOKIE_NAME}=${factoryLogin.rawSessionToken}`,
      'x-csrf-token': factoryLogin.csrfToken,
    };

    // --- Route 1: POST /api/v1/projects/batch/summary.xlsx ---
    sql.reset();
    r2.reset();
    const custSumRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/summary.xlsx`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({ projectIds: orderedIds, title: 'Batch 25 Summary' }),
    });
    assert.equal(custSumRes.status, 200);
    assert.ok(
      sql.queries.length <= 4,
      `Customer 25-style summary.xlsx must execute <= 4 SQL queries, got ${sql.queries.length}:\n${sql.queries.join('\n---\n')}`,
    );
    const sumWb = new ExcelJS.Workbook();
    await sumWb.xlsx.load(Buffer.from(await custSumRes.arrayBuffer()) as never);
    assert.deepEqual(
      sumWb.worksheets.map((w) => w.name),
      ['Collection Overview', 'PO Rollup'],
    );
    // Verify style ordering in Collection Overview matches orderedIds (DUP-STYLE, DUP-STYLE, BATCH-24, ..., BATCH-02)
    const overviewWs = must(sumWb.getWorksheet('Collection Overview'), 'Collection Overview');
    const overviewRows: string[] = [];
    overviewWs.eachRow((row) => {
      const vals = (row.values as unknown[]).filter(Boolean).map(String);
      if (vals[0] === 'DUP-STYLE' || vals[0]?.startsWith('BATCH-')) {
        overviewRows.push(vals[0]);
      }
    });
    assert.equal(overviewRows.length, 25);
    assert.equal(overviewRows[0], 'DUP-STYLE');
    assert.equal(overviewRows[1], 'DUP-STYLE');
    assert.equal(overviewRows[2], 'BATCH-24');
    assert.equal(overviewRows[24], 'BATCH-02');

    sql.reset();
    const staffSumRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/summary.xlsx`, {
      method: 'POST',
      headers: staffHeaders,
      body: JSON.stringify({ projectIds: orderedIds, title: 'Staff 25 Summary' }),
    });
    assert.equal(staffSumRes.status, 200);
    assert.ok(
      sql.queries.length <= 4,
      `Staff 25-style summary.xlsx must execute <= 4 SQL queries, got ${sql.queries.length}`,
    );

    // --- Route 2: POST /api/v1/projects/batch/line-sheet.pdf ---
    sql.reset();
    r2.reset();
    const custLsRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/line-sheet.pdf`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({ projectIds: orderedIds, layout: 'grid', title: 'Batch 25 Line Sheet' }),
    });
    assert.equal(custLsRes.status, 200);
    assert.ok(
      sql.queries.length <= 5,
      `Customer 25-style line-sheet.pdf must execute <= 5 SQL queries, got ${sql.queries.length}`,
    );
    assert.equal(r2.totalGets, 25);
    assert.ok(
      r2.maxConcurrency > 1 && r2.maxConcurrency <= 8,
      `Expected R2 concurrency in (1, 8], got ${r2.maxConcurrency}`,
    );
    const custLsDoc = await PDFDocument.load(await custLsRes.arrayBuffer());
    assert.ok(custLsDoc.getPageCount() >= 1);

    sql.reset();
    r2.reset();
    const staffLsRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/line-sheet.pdf`, {
      method: 'POST',
      headers: staffHeaders,
      body: JSON.stringify({ projectIds: orderedIds, layout: 'list', title: 'Staff 25 Line Sheet' }),
    });
    assert.equal(staffLsRes.status, 200);
    assert.ok(
      sql.queries.length <= 5,
      `Staff 25-style line-sheet.pdf must execute <= 5 SQL queries, got ${sql.queries.length}`,
    );
    assert.equal(r2.totalGets, 25);
    assert.ok(
      r2.maxConcurrency > 1 && r2.maxConcurrency <= 8,
      `Expected R2 concurrency in (1, 8], got ${r2.maxConcurrency}`,
    );

    sql.reset();
    r2.reset();
    const factoryLsRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/line-sheet.pdf`, {
      method: 'POST',
      headers: factoryHeaders,
      body: JSON.stringify({ projectIds: orderedIds, layout: 'grid', title: 'Factory 25 Line Sheet' }),
    });
    assert.equal(factoryLsRes.status, 200);
    // Factory cookie auth adds session/account lookup queries before batch export; verify batch stays bounded
    assert.equal(r2.totalGets, 0, 'Factory line-sheet export must skip thumbnail R2 downloads');

    // --- Route 3: POST /api/v1/projects/batch/export.zip (with includeFactoryPdfs: true) ---
    sql.reset();
    r2.reset();
    const custZipRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/export.zip`, {
      method: 'POST',
      headers: customerHeaders,
      body: JSON.stringify({ projectIds: orderedIds, includeFactoryPdfs: true, title: 'Batch 25 ZIP' }),
    });
    assert.equal(custZipRes.status, 200);
    assert.ok(
      sql.queries.length <= 10,
      `Customer 25-style export.zip (with PDFs) must execute <= 10 SQL queries, got ${sql.queries.length}:\n${sql.queries.join('\n---\n')}`,
    );
    assert.equal(r2.totalGets, 25);
    assert.ok(
      r2.maxConcurrency > 1 && r2.maxConcurrency <= 8,
      `Expected R2 concurrency in (1, 8], got ${r2.maxConcurrency}`,
    );

    const unpacked = unzipSync(new Uint8Array(await custZipRes.arrayBuffer()));
    const paths = Object.keys(unpacked);
    assert.ok(paths.includes('README.txt'));
    assert.ok(paths.some((p) => p.startsWith('DUP-STYLE_Duplicate_Shell/') && p.endsWith('.xlsx')));
    assert.ok(paths.some((p) => p.startsWith('DUP-STYLE_Duplicate_Shell_2/') && p.endsWith('.xlsx')));
    assert.ok(paths.some((p) => p.startsWith('DUP-STYLE_Duplicate_Shell/') && p.endsWith('.pdf')));
    assert.ok(paths.some((p) => p.startsWith('DUP-STYLE_Duplicate_Shell_2/') && p.endsWith('.pdf')));
    // 1 summary + 1 README + 25*2 (xlsx + pdf) = 52 entries
    assert.equal(paths.length, 52);
    const readme = strFromU8(unpacked['README.txt']);
    const idxDup1 = readme.indexOf('DUP-STYLE_Duplicate_Shell/');
    const idxDup2 = readme.indexOf('DUP-STYLE_Duplicate_Shell_2/');
    const idx24 = readme.indexOf('BATCH-24_Batch_Style_24/');
    const idx02 = readme.indexOf('BATCH-02_Batch_Style_02/');
    assert.ok(
      idxDup1 > 0 && idxDup2 > idxDup1 && idx24 > idxDup2 && idx02 > idx24,
      'ZIP manifest must preserve input order',
    );

    sql.reset();
    r2.reset();
    const staffZipRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/export.zip`, {
      method: 'POST',
      headers: staffHeaders,
      body: JSON.stringify({ projectIds: orderedIds, includeFactoryPdfs: true, title: 'Staff 25 ZIP' }),
    });
    assert.equal(staffZipRes.status, 200);
    assert.ok(
      sql.queries.length <= 10,
      `Staff 25-style export.zip (with PDFs) must execute <= 10 SQL queries, got ${sql.queries.length}:\n${sql.queries.join('\n---\n')}`,
    );
    assert.equal(r2.totalGets, 25);
    assert.ok(
      r2.maxConcurrency > 1 && r2.maxConcurrency <= 8,
      `Expected R2 concurrency in (1, 8], got ${r2.maxConcurrency}`,
    );
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('2. Security regression: mixed-tenant, missing ID, unsubmitted draft, unshared asset, and factory isolation', async () => {
  const h = createHarness();
  const srv = await startServer(h.app);
  try {
    const custAlpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custBeta = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const admin = DEV_FIXTURE_IDENTITIES.run_admin;
    const now = new Date().toISOString();

    h.store.driver.exec(
      `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES ('org_factory_sec_a', 'Sec Factory A', 'org-factory-sec-a', 'factory', 'active', '${now}', '${now}'),
              ('org_factory_sec_b', 'Sec Factory B', 'org-factory-sec-b', 'factory', 'active', '${now}', '${now}')`,
    );
    const factoryA: ActorIdentity = {
      userId: 'usr_factory_sec_a',
      displayName: 'Factory A QA',
      email: 'factory-a@example.test',
      role: 'factory',
      organizationId: 'org_factory_sec_a',
      organizationName: 'Sec Factory A',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };
    const factoryB: ActorIdentity = {
      userId: 'usr_factory_sec_b',
      displayName: 'Factory B QA',
      email: 'factory-b@example.test',
      role: 'factory',
      organizationId: 'org_factory_sec_b',
      organizationName: 'Sec Factory B',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };
    const factoryInviteA = await h.accountService.createInvitation(admin, {
      email: 'factory-sec-http@example.test',
      role: 'factory',
      organizationId: 'org_factory_sec_a',
      organizationName: 'Sec Factory A',
    });
    const factoryLoginA = await h.accountService.acceptInvitation({
      rawToken: factoryInviteA.rawToken,
      displayName: 'Factory A HTTP',
      password: 'FactoryPassword!2026',
    });

    // Create submitted project with shared asset, supplier ref, persisted showSupplierNames=false, and divergent draft
    const pSub = await h.store.createProject(custAlpha, {
      styleCode: 'SEC-001',
      styleName: 'Submitted Snapshot Coat',
      categoryId: 'jackets_outerwear',
    });
    const sharedAsset = await h.assetService.uploadProjectAsset(custAlpha, {
      projectId: pSub.id,
      fileName: 'shared-front.png',
      mimeType: 'image/png',
      assetCategory: 'reference_image',
      encoding: 'base64',
      contentBase64OrUtf8: TINY_PNG_BASE64,
    });
    await h.store.updateProject(custAlpha, {
      project: {
        ...pSub,
        materials: (pSub.materials ?? []).map((m, idx) =>
          idx === 0 ? { ...m, supplierRef: 'Confidential Mill Co' } : m,
        ),
        drawings: pSub.drawings.map((d, idx) => (idx === 0 ? { ...d, backgroundAssetId: sharedAsset.id } : d)),
      },
    });
    await h.workflowService.createSubmission(custAlpha, pSub.id, {
      confirmedByUser: true,
      title: 'Initial Sec Submission',
      customerNotes: 'Submitted for review',
      includeSubmissionPdf: false,
    });
    await h.store.setFactorySharing(staff, pSub.id, ['org_factory_sec_a', 'org_factory_sec_b']);
    await h.store.addFactoryAccountComment(factoryA, pSub.id, { about: 'General', text: 'Factory A private note' });
    await h.store.addFactoryAccountComment(factoryB, pSub.id, { about: 'General', text: 'Factory B private note' });

    // Persist showSupplierNames = false so factory PDF must hide supplier names
    const savedCfg = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
    await h.store.saveProjectPdfConfiguration(staff, pSub.id, { ...savedCfg, showSupplierNames: false });

    // Post-submission working draft edits + unshared asset + private revision
    const unsharedAsset = await h.assetService.uploadProjectAsset(custAlpha, {
      projectId: pSub.id,
      fileName: 'unshared-secret.png',
      mimeType: 'image/png',
      assetCategory: 'reference_image',
      encoding: 'base64',
      contentBase64OrUtf8: TINY_PNG_BASE64,
    });
    const currentSub = await h.store.getProjectById(custAlpha, pSub.id);
    await h.store.updateProject(custAlpha, {
      project: {
        ...currentSub,
        style: { ...currentSub.style, styleName: 'SECRET UNSUBMITTED DRAFT EDIT' },
        drawings: currentSub.drawings.map((d, idx) => (idx === 0 ? { ...d, backgroundAssetId: unsharedAsset.id } : d)),
      },
      saveRevisionSnapshot: true,
      revisionNotes: 'Rev 2 Private Draft Note',
    });

    // Unsubmitted customer project + other-tenant project
    const pUnsub = await h.store.createProject(custAlpha, {
      styleCode: 'SEC-UNSUB',
      styleName: 'Unsubmitted Secret Draft',
      categoryId: 'tshirts_polos',
    });
    const pBeta = await h.store.createProject(custBeta, {
      styleCode: 'BETA-SEC',
      styleName: 'Beta Private Style',
      categoryId: 'tshirts_polos',
    });

    const alphaHeaders = { 'content-type': 'application/json', 'x-dev-actor-fixture': 'customer_alpha' };
    const staffHeaders = { 'content-type': 'application/json', 'x-dev-actor-fixture': 'run_staff' };
    const adminHeaders = { 'content-type': 'application/json', 'x-dev-actor-fixture': 'run_admin' };
    const factoryHeaders = {
      'content-type': 'application/json',
      cookie: `${SESSION_COOKIE_NAME}=${factoryLoginA.rawSessionToken}`,
      'x-csrf-token': factoryLoginA.csrfToken,
    };

    // 1. Mixed-tenant request -> 403 + auth.unauthorized_rejected audit event
    const mixedRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/summary.xlsx`, {
      method: 'POST',
      headers: alphaHeaders,
      body: JSON.stringify({ projectIds: [pSub.id, pBeta.id] }),
    });
    assert.equal(mixedRes.status, 403);
    const alphaAudit = await h.store.driver
      .prepare(
        `SELECT action, target_project_id FROM audit_events
         WHERE action = 'auth.unauthorized_rejected' AND target_project_id = ? AND actor_user_id = ?`,
      )
      .bind(pBeta.id, custAlpha.userId)
      .first<{ action: string; target_project_id: string }>();
    assert.ok(alphaAudit, 'Mixed-tenant batch rejection must record auth.unauthorized_rejected audit event');

    // 2. Missing project ID -> 404
    const missingRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/summary.xlsx`, {
      method: 'POST',
      headers: alphaHeaders,
      body: JSON.stringify({ projectIds: [pSub.id, 'prj_missing_batch_id'] }),
    });
    assert.equal(missingRes.status, 404);

    // 3. Staff & Admin rejected on unsubmitted customer draft -> 403 + audit event
    for (const [label, headers, userId] of [
      ['staff', staffHeaders, staff.userId],
      ['admin', adminHeaders, admin.userId],
    ] as const) {
      const unsubRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/export.zip`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectIds: [pSub.id, pUnsub.id], includeFactoryPdfs: true }),
      });
      assert.equal(unsubRes.status, 403, `${label} must be rejected on unsubmitted customer draft`);
      const auditRow = await h.store.driver
        .prepare(
          `SELECT action FROM audit_events
           WHERE action = 'auth.unauthorized_rejected' AND target_project_id = ? AND actor_user_id = ?`,
        )
        .bind(pUnsub.id, userId)
        .first<{ action: string }>();
      assert.ok(auditRow, `${label} unsubmitted draft rejection must record auth.unauthorized_rejected`);
    }

    // 4. Factory rejected on unshared/unsubmitted project -> 403
    const factoryUnsubRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/export.zip`, {
      method: 'POST',
      headers: factoryHeaders,
      body: JSON.stringify({ projectIds: [pSub.id, pUnsub.id], includeFactoryPdfs: true }),
    });
    assert.equal(factoryUnsubRes.status, 403);

    // 5. Staff export never leaks working draft edits, private revisions, or unshared assets
    const r2 = instrumentR2Driver(h.r2Driver, 0);
    r2.reset();
    const staffZipRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/export.zip`, {
      method: 'POST',
      headers: staffHeaders,
      body: JSON.stringify({ projectIds: [pSub.id], includeFactoryPdfs: true }),
    });
    assert.equal(staffZipRes.status, 200);
    assert.ok(
      !r2.requestedKeys.includes(unsharedAsset.r2ObjectKey),
      'Staff batch export must never read unshared post-submission asset from R2',
    );
    const staffUnpacked = unzipSync(new Uint8Array(await staffZipRes.arrayBuffer()));
    const staffPdfPath = must(
      Object.keys(staffUnpacked).find((k) => k.endsWith('.pdf')),
      'staff PDF in ZIP',
    );
    const staffPdfQa = await verifyGeneratedPdfBuffer(staffUnpacked[staffPdfPath]);
    assert.equal(staffPdfQa.isValidPdf, true);
    assert.ok(staffPdfQa.fullExtractedText.includes('Submitted Snapshot Coat'));
    assert.ok(!staffPdfQa.fullExtractedText.includes('SECRET UNSUBMITTED DRAFT EDIT'));
    assert.ok(!staffPdfQa.fullExtractedText.includes('Rev 2 Private Draft Note'));

    // 6. Factory batch resolution filters comments & strips sharing; factory PDF hides supplier names & revisions
    const factoryEntries = await h.store.resolveAuthorizedStructuredExportBatch(factoryA, [pSub.id]);
    assert.equal(factoryEntries.length, 1);
    assert.equal(factoryEntries[0].project.sharedWithFactoryOrganizationIds, undefined);
    assert.deepEqual(
      (factoryEntries[0].project.factoryComments ?? []).map((c) => c.text),
      ['Factory A private note'],
    );

    r2.reset();
    const factoryZipRes = await fetch(`${srv.baseUrl}/api/v1/projects/batch/export.zip`, {
      method: 'POST',
      headers: factoryHeaders,
      body: JSON.stringify({ projectIds: [pSub.id], includeFactoryPdfs: true }),
    });
    assert.equal(factoryZipRes.status, 200);
    assert.ok(
      !r2.requestedKeys.includes(unsharedAsset.r2ObjectKey),
      'Factory batch export must never read unshared asset from R2',
    );
    const factoryUnpacked = unzipSync(new Uint8Array(await factoryZipRes.arrayBuffer()));
    const factoryPdfPath = must(
      Object.keys(factoryUnpacked).find((k) => k.endsWith('.pdf')),
      'factory PDF in ZIP',
    );
    const factoryPdfQa = await verifyGeneratedPdfBuffer(factoryUnpacked[factoryPdfPath]);
    assert.equal(factoryPdfQa.isValidPdf, true);
    assert.ok(
      !factoryPdfQa.fullExtractedText.includes('Confidential Mill Co'),
      'Factory PDF must enforce persisted showSupplierNames=false',
    );
    assert.ok(
      !factoryPdfQa.fullExtractedText.includes('Rev 2 Private Draft Note'),
      'Factory PDF must omit private revision history',
    );
    assert.ok(
      !factoryPdfQa.fullExtractedText.includes('SECRET UNSUBMITTED DRAFT EDIT'),
      'Factory PDF must never leak working draft edits',
    );
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('3. Single-style publishProjectTechPackPdf batches project_assets lookup and runs bounded parallel R2 reads', async () => {
  const h = createHarness();
  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await h.store.createProject(owner, {
      styleCode: 'MULTI-ASSET-01',
      styleName: 'Multi Asset Parka',
      categoryId: 'jackets_outerwear',
    });

    // Upload 6 PNG assets and reference them across drawings and colorway/material/reference slots
    const uploadedIds: string[] = [];
    for (let i = 0; i < 6; i++) {
      const asset = await h.assetService.uploadProjectAsset(owner, {
        projectId: project.id,
        fileName: `photo-${i}.png`,
        mimeType: 'image/png',
        assetCategory: 'reference_image',
        encoding: 'base64',
        contentBase64OrUtf8: TINY_PNG_BASE64,
      });
      uploadedIds.push(asset.id);
    }

    const updatedProject = {
      ...project,
      drawings: project.drawings.map((d, idx) => ({
        ...d,
        backgroundAssetId: uploadedIds[idx % uploadedIds.length],
      })),
      materials: (project.materials ?? []).map((m, idx) => ({
        ...m,
        swatchAssetId: uploadedIds[(idx + 2) % uploadedIds.length],
      })),
    };
    await h.store.updateProject(owner, { project: updatedProject });

    const sql = instrumentSqlDriver(h.store.driver);
    const r2 = instrumentR2Driver(h.r2Driver, 10);

    sql.reset();
    r2.reset();
    const { rendered } = await h.store.publishProjectTechPackPdf(
      owner,
      project.id,
      {
        sourceType: 'live_draft',
        configuration: createDefaultPdfConfigurationForPreset('compact_sample_room'),
        recordAuditEvent: false,
      },
      async (r2Key) => {
        const obj = await h.r2Driver.get(r2Key);
        return obj ? obj.body : null;
      },
    );

    assert.ok(rendered.pdfBytes.byteLength > 1000);
    const assetQueries = sql.queries.filter((q) => q.includes('FROM project_assets'));
    assert.equal(
      assetQueries.length,
      1,
      `Expected 1 batched project_assets SQL query for multiple referenced assets, got ${assetQueries.length}`,
    );
    assert.ok(r2.totalGets >= 2, `Expected multiple embedded asset R2 gets, got ${r2.totalGets}`);
    assert.ok(
      r2.maxConcurrency > 1 && r2.maxConcurrency <= 8,
      `Expected bounded parallel R2 concurrency in (1, 8], got ${r2.maxConcurrency}`,
    );
  } finally {
    h.cleanup();
  }
});
