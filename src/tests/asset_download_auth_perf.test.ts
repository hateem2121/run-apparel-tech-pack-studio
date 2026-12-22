import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import {
  EphemeralFilesystemR2Driver,
  type ID1CompatibleSqlDriver,
  type ID1PreparedStatement,
} from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { NotFoundError, SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';

interface RecordedQuery {
  sql: string;
  boundValues: unknown[];
}

function instrumentDriver(driver: ID1CompatibleSqlDriver) {
  const queries: RecordedQuery[] = [];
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
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.all<T>();
    },
    async first<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.first<T>();
    },
    async run() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.run();
    },
    allSync<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.allSync<T>();
    },
    firstSync<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.firstSync<T>();
    },
    runSync() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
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

function assertNoPayloadJsonQueries(queries: RecordedQuery[], context: string) {
  const blobQueries = queries.filter((q) => /\b(payload_json|immutable_payload_json)\b/i.test(q.sql));
  assert.equal(
    blobQueries.length,
    0,
    `${context}: must not query payload_json or immutable_payload_json, got:\n${blobQueries.map((q) => q.sql).join('\n---\n')}`,
  );
}

function createHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-asset-dl-auth-perf-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const store = new SqliteTechPackStore(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'true',
    ADMIN_BOOTSTRAP_TOKEN: 'asset-dl-perf-bootstrap-2026',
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

test('downloadProjectAsset uses scalar project metadata with zero payload_json queries and enforces all RBAC rules', async () => {
  const h = createHarness();
  const srv = await startServer(h.app);
  try {
    const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const beta = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const admin = DEV_FIXTURE_IDENTITIES.run_admin;
    const now = new Date().toISOString();

    h.store.driver.exec(
      `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES ('org_factory_asset_dl', 'Asset DL Factory', 'org-factory-asset-dl', 'factory', 'active', '${now}', '${now}')`,
    );

    const brandViewer: ActorIdentity = {
      userId: 'usr_alpha_viewer',
      displayName: 'Alpha Brand Viewer',
      email: 'viewer@alpha.test',
      role: 'customer',
      brandRole: 'viewer',
      organizationId: alpha.organizationId,
      organizationName: alpha.organizationName,
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };

    const factoryActor: ActorIdentity = {
      userId: 'usr_factory_asset_dl',
      displayName: 'Factory Reader',
      email: 'factory@asset-dl.test',
      role: 'factory',
      organizationId: 'org_factory_asset_dl',
      organizationName: 'Asset DL Factory',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };

    const suspendedStaff: ActorIdentity = {
      ...staff,
      userId: 'usr_staff_suspended',
      accountStatus: 'suspended',
    };

    const pendingCustomer: ActorIdentity = {
      ...alpha,
      userId: 'usr_alpha_pending',
      accountStatus: 'pending_activation',
    };

    // Create submitted project with both shared and non-shared assets
    const submittedProject = await h.store.createProject(alpha, {
      styleCode: 'AST-SUB-01',
      styleName: 'Submitted Asset Auth Hoodie',
      categoryId: 'hoodies_sweatshirts',
    });

    const svgBody =
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
    const sharedAsset = await h.assetService.uploadProjectAsset(alpha, {
      projectId: submittedProject.id,
      fileName: 'shared-sketch.svg',
      mimeType: 'image/svg+xml',
      contentBase64OrUtf8: svgBody,
      encoding: 'utf8',
      assetCategory: 'technical_drawing',
      isSubmissionShared: true,
    });
    const privateAsset = await h.assetService.uploadProjectAsset(alpha, {
      projectId: submittedProject.id,
      fileName: 'private-notes.txt',
      mimeType: 'text/plain',
      contentBase64OrUtf8: 'Internal brand pricing notes',
      encoding: 'utf8',
      assetCategory: 'other_attachment',
      isSubmissionShared: false,
    });

    await h.workflowService.createSubmission(alpha, submittedProject.id, {
      customerNotes: 'Submit for review',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    await h.store.setFactorySharing(staff, submittedProject.id, ['org_factory_asset_dl']);

    // Create unsubmitted project with a shared-flagged asset
    const unsubmittedProject = await h.store.createProject(alpha, {
      styleCode: 'AST-DRAFT-01',
      styleName: 'Unsubmitted Draft Tee',
      categoryId: 'tshirts_polos',
    });
    const unsubmittedAsset = await h.assetService.uploadProjectAsset(alpha, {
      projectId: unsubmittedProject.id,
      fileName: 'draft-sketch.svg',
      mimeType: 'image/svg+xml',
      contentBase64OrUtf8: svgBody,
      encoding: 'utf8',
      assetCategory: 'technical_drawing',
      isSubmissionShared: true,
    });

    // Create internal staff project with asset
    const staffProject = await h.store.createProject(staff, {
      styleCode: 'AST-STAFF-01',
      styleName: 'Internal Staff Block',
      categoryId: 'tshirts_polos',
    });
    const staffOwnAsset = await h.assetService.uploadProjectAsset(staff, {
      projectId: staffProject.id,
      fileName: 'internal-block.txt',
      mimeType: 'text/plain',
      contentBase64OrUtf8: 'Internal RUN APPAREL block notes',
      encoding: 'utf8',
      assetCategory: 'other_attachment',
      isSubmissionShared: false,
    });

    const recorder = instrumentDriver(h.store.driver);

    // 1. Owning customer -> 3 SQL queries, 0 submission queries, 0 payload_json queries
    recorder.reset();
    const custDownload = await h.assetService.downloadProjectAsset(alpha, sharedAsset.id);
    assert.equal(custDownload.asset.id, sharedAsset.id);
    assert.ok(Buffer.from(custDownload.body).toString('utf8').includes('<svg'));
    assert.ok(custDownload.safeHeaders['Content-Security-Policy'].includes('sandbox'));
    assertNoPayloadJsonQueries(recorder.queries, 'owning customer');
    assert.equal(
      recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length,
      0,
      'Owning customer download must not query submissions',
    );
    assert.equal(
      recorder.queries.length,
      3,
      `Owning customer download must execute 3 SQL queries, got ${recorder.queries.length}:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
    );

    // 2. Brand viewer in owning org -> 3 SQL queries, 0 submission queries, 0 payload_json queries
    recorder.reset();
    const viewerDownload = await h.assetService.downloadProjectAsset(brandViewer, privateAsset.id);
    assert.equal(viewerDownload.asset.id, privateAsset.id);
    assertNoPayloadJsonQueries(recorder.queries, 'brand viewer');
    assert.equal(
      recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length,
      0,
      'Brand viewer download must not query submissions',
    );
    assert.equal(recorder.queries.length, 3, 'Brand viewer download must execute 3 SQL queries');

    // 3. Internal staff on own org project -> 3 SQL queries, 0 submission queries
    recorder.reset();
    const staffOwnDownload = await h.assetService.downloadProjectAsset(staff, staffOwnAsset.id);
    assert.equal(staffOwnDownload.asset.id, staffOwnAsset.id);
    assertNoPayloadJsonQueries(recorder.queries, 'internal staff own project');
    assert.equal(recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length, 0);
    assert.equal(recorder.queries.length, 3);

    // 4. External staff on submitted shared asset -> 4 SQL queries, LIMIT 1 submission check, 0 payload_json queries
    recorder.reset();
    const staffDownload = await h.assetService.downloadProjectAsset(staff, sharedAsset.id);
    assert.equal(staffDownload.asset.id, sharedAsset.id);
    assertNoPayloadJsonQueries(recorder.queries, 'external staff submitted shared');
    const staffSubQueries = recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql));
    assert.equal(staffSubQueries.length, 1, 'External staff download must execute 1 submission existence query');
    assert.ok(
      /SELECT\s+1\s+AS\s+found\s+FROM\s+submissions\s+WHERE\s+project_id\s*=\s*\?\s+LIMIT\s+1/i.test(
        staffSubQueries[0].sql,
      ),
      `Expected LIMIT 1 submission existence check, got: ${staffSubQueries[0].sql}`,
    );
    assert.equal(
      recorder.queries.length,
      4,
      `External staff download must execute 4 SQL queries, got ${recorder.queries.length}:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
    );

    // 5. External admin on submitted shared asset -> 4 SQL queries, 0 payload_json queries
    recorder.reset();
    const adminDownload = await h.assetService.downloadProjectAsset(admin, sharedAsset.id);
    assert.equal(adminDownload.asset.id, sharedAsset.id);
    assertNoPayloadJsonQueries(recorder.queries, 'external admin submitted shared');
    assert.equal(recorder.queries.length, 4);

    // 6. Cross-tenant customer -> AuthorizationError + asset.access_rejected, 0 submission queries
    recorder.reset();
    await assert.rejects(() => h.assetService.downloadProjectAsset(beta, sharedAsset.id), AuthorizationError);
    assertNoPayloadJsonQueries(recorder.queries, 'cross-tenant customer');
    assert.equal(recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length, 0);

    // 7. Factory account -> AuthorizationError + asset.access_rejected, 0 submission queries (even on factory-shared submitted pack)
    recorder.reset();
    await assert.rejects(() => h.assetService.downloadProjectAsset(factoryActor, sharedAsset.id), AuthorizationError);
    assertNoPayloadJsonQueries(recorder.queries, 'factory actor');
    assert.equal(recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length, 0);

    // 8. External staff on unsubmitted project -> AuthorizationError + asset.access_rejected
    recorder.reset();
    await assert.rejects(() => h.assetService.downloadProjectAsset(staff, unsubmittedAsset.id), AuthorizationError);
    assertNoPayloadJsonQueries(recorder.queries, 'unsubmitted staff');
    assert.equal(recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length, 1);

    // 9. External staff on submitted non-shared asset -> AuthorizationError + asset.access_rejected, 0 submission queries
    recorder.reset();
    await assert.rejects(() => h.assetService.downloadProjectAsset(staff, privateAsset.id), AuthorizationError);
    assertNoPayloadJsonQueries(recorder.queries, 'submitted non-shared staff');
    assert.equal(
      recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length,
      0,
      'Non-shared asset must reject external staff without querying submissions',
    );

    // 10. Suspended staff and pending customer -> AuthorizationError, 0 submission queries
    recorder.reset();
    await assert.rejects(() => h.assetService.downloadProjectAsset(suspendedStaff, sharedAsset.id), AuthorizationError);
    assertNoPayloadJsonQueries(recorder.queries, 'suspended staff');
    assert.equal(
      recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length,
      0,
      'Suspended staff must fail isActiveActor before querying submissions',
    );

    recorder.reset();
    await assert.rejects(
      () => h.assetService.downloadProjectAsset(pendingCustomer, sharedAsset.id),
      AuthorizationError,
    );
    assertNoPayloadJsonQueries(recorder.queries, 'pending customer');
    assert.equal(recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length, 0);

    // Verify asset.access_rejected audit events were recorded for denied actors
    const auditEvents = await h.store.listEvents(admin, submittedProject.id, 50);
    for (const deniedUserId of [
      beta.userId,
      factoryActor.userId,
      staff.userId,
      suspendedStaff.userId,
      pendingCustomer.userId,
    ]) {
      assert.ok(
        auditEvents.some((e) => e.action === 'asset.access_rejected' && e.actorUserId === deniedUserId),
        `Expected asset.access_rejected audit event for ${deniedUserId}`,
      );
    }

    // 11. Asset with mismatched organization_id vs projects.organization_id -> AuthorizationError, 0 submission queries
    const mismatchAsset = await h.assetService.uploadProjectAsset(alpha, {
      projectId: submittedProject.id,
      fileName: 'mismatch-org.txt',
      mimeType: 'text/plain',
      contentBase64OrUtf8: 'Mismatched org test',
      encoding: 'utf8',
      assetCategory: 'other_attachment',
      isSubmissionShared: true,
    });
    h.store.driver
      .prepare('UPDATE project_assets SET organization_id = ? WHERE id = ?')
      .bind(beta.organizationId, mismatchAsset.id)
      .runSync();
    recorder.reset();
    await assert.rejects(() => h.assetService.downloadProjectAsset(alpha, mismatchAsset.id), AuthorizationError);
    assertNoPayloadJsonQueries(recorder.queries, 'mismatched org asset');
    assert.equal(recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length, 0);

    // 12. Missing project row for an existing asset -> NotFoundError (HTTP 404) + asset.access_rejected
    const orphanProject = await h.store.createProject(alpha, {
      styleCode: 'AST-ORPHAN-01',
      styleName: 'Orphan Asset Test',
      categoryId: 'tshirts_polos',
    });
    const orphanAsset = await h.assetService.uploadProjectAsset(alpha, {
      projectId: orphanProject.id,
      fileName: 'orphan.txt',
      mimeType: 'text/plain',
      contentBase64OrUtf8: 'Orphaned asset payload',
      encoding: 'utf8',
      assetCategory: 'other_attachment',
      isSubmissionShared: true,
    });
    h.store.driver.exec('PRAGMA foreign_keys = OFF;');
    try {
      h.store.driver.prepare('DELETE FROM projects WHERE id = ?').bind(orphanProject.id).runSync();
    } finally {
      h.store.driver.exec('PRAGMA foreign_keys = ON;');
    }

    recorder.reset();
    await assert.rejects(() => h.assetService.downloadProjectAsset(alpha, orphanAsset.id), NotFoundError);
    assertNoPayloadJsonQueries(recorder.queries, 'missing project row');
    assert.equal(recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql)).length, 0);

    const orphanAudits = await h.store.listEvents(admin, orphanProject.id, 10);
    assert.ok(
      orphanAudits.some((e) => e.action === 'asset.access_rejected' && e.actorUserId === alpha.userId),
      'Missing project row must record asset.access_rejected before throwing NotFoundError',
    );

    // 13. HTTP route parity: 200 (customer & staff), 403 (beta), 404 (orphan project)
    recorder.reset();
    const httpCustRes = await fetch(`${srv.baseUrl}/api/v1/assets/${sharedAsset.id}/download`, {
      headers: { 'x-dev-actor-fixture': 'customer_alpha', connection: 'close' },
    });
    assert.equal(httpCustRes.status, 200);
    assert.ok((await httpCustRes.text()).includes('<svg'));
    assertNoPayloadJsonQueries(recorder.queries, 'HTTP customer download');
    assert.equal(recorder.queries.length, 3);

    recorder.reset();
    const httpStaffRes = await fetch(`${srv.baseUrl}/api/v1/assets/${sharedAsset.id}/download`, {
      headers: { 'x-dev-actor-fixture': 'run_staff', connection: 'close' },
    });
    assert.equal(httpStaffRes.status, 200);
    assertNoPayloadJsonQueries(recorder.queries, 'HTTP staff download');
    assert.equal(recorder.queries.length, 4);

    const httpBetaRes = await fetch(`${srv.baseUrl}/api/v1/assets/${sharedAsset.id}/download`, {
      headers: { 'x-dev-actor-fixture': 'customer_beta', connection: 'close' },
    });
    assert.equal(httpBetaRes.status, 403);

    const httpOrphanRes = await fetch(`${srv.baseUrl}/api/v1/assets/${orphanAsset.id}/download`, {
      headers: { 'x-dev-actor-fixture': 'customer_alpha', connection: 'close' },
    });
    assert.equal(httpOrphanRes.status, 404);
  } finally {
    await srv.close();
    h.cleanup();
  }
});
