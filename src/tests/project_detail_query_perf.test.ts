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
import { AccountSessionService, SESSION_COOKIE_NAME } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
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

function createHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-proj-detail-perf-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const store = new SqliteTechPackStore(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'true',
    ADMIN_BOOTSTRAP_TOKEN: 'detail-perf-bootstrap-2026',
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

test('GET /api/v1/projects/:id runs 3 SQL queries for customer, 4 for external staff/admin, and 2 for factory with exact visibility parity', async () => {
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
       VALUES
         ('org_factory_detail_a', 'Detail Factory A', 'org-factory-detail-a', 'factory', 'active', '${now}', '${now}'),
         ('org_factory_detail_b', 'Detail Factory B', 'org-factory-detail-b', 'factory', 'active', '${now}', '${now}')`,
    );

    const factoryA: ActorIdentity = {
      userId: 'usr_factory_detail_a',
      displayName: 'Factory A Reader',
      email: 'factory-a@example.test',
      role: 'factory',
      organizationId: 'org_factory_detail_a',
      organizationName: 'Detail Factory A',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };
    const factoryB: ActorIdentity = {
      userId: 'usr_factory_detail_b',
      displayName: 'Factory B Reader',
      email: 'factory-b@example.test',
      role: 'factory',
      organizationId: 'org_factory_detail_b',
      organizationName: 'Detail Factory B',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };

    // Create customer project, submit Rev 1, then edit unsubmitted Rev 2 draft
    const created = await h.store.createProject(alpha, {
      styleCode: 'DET-001',
      styleName: 'Consolidated Detail Hoodie',
      categoryId: 'hoodies_sweatshirts',
    });
    await h.workflowService.createSubmission(alpha, created.id, {
      customerNotes: 'Submitted Rev 1',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    const afterSub = await h.store.getProjectById(alpha, created.id);
    await h.store.updateProject(alpha, {
      project: {
        ...afterSub,
        style: { ...afterSub.style, styleName: 'Private Unsubmitted Rev 2 Draft' },
      },
      expectedRevision: afterSub.revisionNumber,
      expectedUpdatedAt: afterSub.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Private draft Rev 2',
    });

    // Share with Factory A and Factory B, add comments from each
    await h.store.setFactorySharing(staff, created.id, ['org_factory_detail_a', 'org_factory_detail_b']);
    await h.store.addFactoryAccountComment(factoryA, created.id, { about: 'General', text: 'Factory A note' });
    await h.store.addFactoryAccountComment(factoryB, created.id, { about: 'General', text: 'Factory B note' });

    // Create an internal staff project and an unsubmitted customer draft for authorization checks
    const staffOwn = await h.store.createProject(staff, {
      styleCode: 'INT-DET-01',
      styleName: 'Internal Staff Block',
      categoryId: 'tshirts_polos',
    });
    const unsubmittedAlpha = await h.store.createProject(alpha, {
      styleCode: 'DET-DRAFT',
      styleName: 'Unsubmitted Private Draft',
      categoryId: 'tshirts_polos',
    });

    // Verify exact parity between getProjectDetail and legacy 3-call sequence across all roles
    for (const [label, actor, projectId] of [
      ['customer', alpha, created.id],
      ['staff_external', staff, created.id],
      ['staff_own', staff, staffOwn.id],
      ['admin_external', admin, created.id],
      ['factory_shared', factoryA, created.id],
    ] as const) {
      const expected = {
        project: await h.store.getProjectById(actor, projectId),
        revisions: await h.store.listRevisionSummaries(actor, projectId),
        submissions: await h.store.listSubmissionSummariesForProject(actor, projectId),
      };
      const actual = await h.store.getProjectDetail(actor, projectId);
      assert.deepEqual(actual, expected, `getProjectDetail parity mismatch for ${label}`);
    }

    const recorder = instrumentDriver(h.store.driver);

    // 1. Customer GET /api/v1/projects/:id -> 1 projects read, 3 total SQL queries
    recorder.reset();
    const custRes = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      headers: { 'x-dev-actor-fixture': 'customer_alpha', connection: 'close' },
    });
    assert.equal(custRes.status, 200);
    const custBody = await custRes.json();
    assert.equal(custBody.project.style.styleName, 'Private Unsubmitted Rev 2 Draft');
    assert.equal(custBody.revisions.length, 2);
    assert.equal(custBody.submissions.length, 1);
    const custProjectReads = recorder.queries.filter((q) => /SELECT\s+payload_json\s+FROM\s+projects/i.test(q.sql));
    assert.equal(custProjectReads.length, 1, 'Customer GET must read projects table once');
    assert.equal(
      recorder.queries.length,
      3,
      `Customer GET /api/v1/projects/:id must execute 3 SQL queries, got ${recorder.queries.length}:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
    );

    // 2. Staff GET /api/v1/projects/:id (external submitted project) -> 1 projects read, 4 total SQL queries
    recorder.reset();
    const staffRes = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      headers: { 'x-dev-actor-fixture': 'run_staff', connection: 'close' },
    });
    assert.equal(staffRes.status, 200);
    const staffBody = await staffRes.json();
    assert.equal(staffBody.project.style.styleName, 'Consolidated Detail Hoodie');
    assert.equal(staffBody.revisions.length, 1, 'Staff must only see submitted revisions');
    assert.equal(staffBody.submissions.length, 1);
    assert.equal(staffBody.project.factoryComments.length, 2);
    assert.equal(
      recorder.queries.filter((q) => /SELECT\s+payload_json\s+FROM\s+projects/i.test(q.sql)).length,
      1,
      'Staff GET must read projects table once',
    );
    assert.equal(
      recorder.queries.length,
      4,
      `Staff GET /api/v1/projects/:id must execute 4 SQL queries, got ${recorder.queries.length}:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
    );

    // 3. Admin GET /api/v1/projects/:id -> 4 total SQL queries
    recorder.reset();
    const adminRes = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      headers: { 'x-dev-actor-fixture': 'run_admin', connection: 'close' },
    });
    assert.equal(adminRes.status, 200);
    assert.equal(
      recorder.queries.length,
      4,
      `Admin GET /api/v1/projects/:id must execute 4 SQL queries, got ${recorder.queries.length}`,
    );

    // 4. Factory getProjectDetail & HTTP GET -> 2 total SQL queries (projects + submissions LIMIT 1), redacted comments
    recorder.reset();
    const factoryDetail = await h.store.getProjectDetail(factoryA, created.id);
    assert.deepEqual(factoryDetail.revisions, []);
    assert.deepEqual(factoryDetail.submissions, []);
    assert.equal(factoryDetail.project.sharedWithFactoryOrganizationIds, undefined);
    assert.equal(factoryDetail.project.factoryComments?.length, 1);
    assert.equal(factoryDetail.project.factoryComments?.[0]?.text, 'Factory A note');
    assert.equal(
      recorder.queries.length,
      2,
      `Factory getProjectDetail must execute 2 SQL queries, got ${recorder.queries.length}:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
    );
    assert.ok(/LIMIT\s+1/i.test(recorder.queries[1].sql), 'Factory submissions query must keep LIMIT 1');

    // Also verify Factory over HTTP session cookie
    const invite = await h.accountService.createInvitation(admin, {
      email: 'factory-detail-http@example.test',
      role: 'factory',
      organizationId: 'org_factory_detail_a',
      organizationName: 'Detail Factory A',
    });
    const login = await h.accountService.acceptInvitation({
      rawToken: invite.rawToken,
      displayName: 'Factory Detail HTTP',
      password: 'FactoryPassword!2026',
    });
    recorder.reset();
    const factoryHttpRes = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${login.rawSessionToken}`, connection: 'close' },
    });
    assert.equal(factoryHttpRes.status, 200);
    const factoryHttpBody = await factoryHttpRes.json();
    assert.deepEqual(factoryHttpBody.revisions, []);
    assert.deepEqual(factoryHttpBody.submissions, []);
    assert.equal(factoryHttpBody.project.sharedWithFactoryOrganizationIds, undefined);
    assert.equal(factoryHttpBody.project.factoryComments?.length, 1);
    const factoryProjectReads = recorder.queries.filter((q) => /SELECT\s+payload_json\s+FROM\s+projects/i.test(q.sql));
    assert.equal(factoryProjectReads.length, 1);
    assert.equal(
      recorder.queries.filter((q) => /FROM\s+project_revisions/i.test(q.sql)).length,
      0,
      'Factory GET must not query project_revisions',
    );

    // 5. Unauthorized reads return 403 and record auth.unauthorized_rejected
    const betaRes = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      headers: { 'x-dev-actor-fixture': 'customer_beta', connection: 'close' },
    });
    assert.equal(betaRes.status, 403);

    const staffUnsubRes = await fetch(`${srv.baseUrl}/api/v1/projects/${unsubmittedAlpha.id}`, {
      headers: { 'x-dev-actor-fixture': 'run_staff', connection: 'close' },
    });
    assert.equal(staffUnsubRes.status, 403);

    const auditEvents = await h.store.listEvents(admin, created.id, 20);
    assert.ok(
      auditEvents.some((e) => e.action === 'auth.unauthorized_rejected' && e.actorUserId === beta.userId),
      'Unauthorized GET must record auth.unauthorized_rejected audit event',
    );

    // 6. Standalone public methods still enforce getProjectById authorization
    await assert.rejects(() => h.store.listRevisions(beta, created.id), AuthorizationError);
    await assert.rejects(() => h.store.listRevisionSummaries(beta, created.id), AuthorizationError);
    await assert.rejects(() => h.store.listSubmissionsForProject(beta, created.id), AuthorizationError);
    await assert.rejects(() => h.store.listSubmissionSummariesForProject(beta, created.id), AuthorizationError);
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('PUT /api/v1/projects/:id autosave runs 1 projects read, 0 submissions queries, and 5 total SQL queries', async () => {
  const h = createHarness();
  const srv = await startServer(h.app);
  try {
    const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const created = await h.store.createProject(alpha, {
      styleCode: 'PUT-PERF-01',
      styleName: 'Autosave Query Budget Tee',
      categoryId: 'tshirts_polos',
    });

    const recorder = instrumentDriver(h.store.driver);
    recorder.reset();

    const putRes = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'x-dev-actor-fixture': 'customer_alpha',
        connection: 'close',
      },
      body: JSON.stringify({
        project: {
          ...created,
          style: { ...created.style, styleName: 'Autosave Query Budget Tee Updated' },
        },
        expectedRevision: created.revisionNumber,
        expectedUpdatedAt: created.updatedAt,
        saveRevisionSnapshot: false,
      }),
    });

    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.project.style.styleName, 'Autosave Query Budget Tee Updated');
    assert.ok(Array.isArray(putBody.revisions) && putBody.revisions.length === 1);
    assert.ok(putBody.validationReport && typeof putBody.validationReport.counts === 'object');

    const projectReads = recorder.queries.filter((q) => /SELECT\s+payload_json\s+FROM\s+projects/i.test(q.sql));
    const submissionReads = recorder.queries.filter((q) => /\bFROM\s+submissions\b/i.test(q.sql));

    assert.equal(
      projectReads.length,
      1,
      `PUT /api/v1/projects/:id must read projects table once, got ${projectReads.length}`,
    );
    assert.equal(
      submissionReads.length,
      0,
      `PUT /api/v1/projects/:id must execute 0 submissions queries, got ${submissionReads.length}`,
    );
    assert.equal(
      recorder.queries.length,
      5,
      `PUT /api/v1/projects/:id must execute 5 SQL queries, got ${recorder.queries.length}:\n${recorder.queries.map((q) => q.sql).join('\n---\n')}`,
    );
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('GET /api/v1/projects/:id with multiple submissions omits immutable_payload_json from project_id query and fetches only latest payload by id', async () => {
  const h = createHarness();
  const srv = await startServer(h.app);
  try {
    const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const created = await h.store.createProject(alpha, {
      styleCode: 'MULTI-SUB-01',
      styleName: 'Multi Submission Rev 1',
      categoryId: 'hoodies_sweatshirts',
    });

    const sub1 = await h.workflowService.createSubmission(alpha, created.id, {
      customerNotes: 'Submission 1',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });

    const rev2Base = await h.store.getProjectById(alpha, created.id);
    await h.store.updateProject(alpha, {
      project: {
        ...rev2Base,
        style: { ...rev2Base.style, styleName: 'Multi Submission Rev 2' },
      },
      expectedRevision: rev2Base.revisionNumber,
      expectedUpdatedAt: rev2Base.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Rev 2',
    });
    await h.workflowService.createSubmission(alpha, created.id, {
      customerNotes: 'Submission 2',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });

    const rev3Base = await h.store.getProjectById(alpha, created.id);
    await h.store.updateProject(alpha, {
      project: {
        ...rev3Base,
        style: { ...rev3Base.style, styleName: 'Multi Submission Rev 3 Latest' },
      },
      expectedRevision: rev3Base.revisionNumber,
      expectedUpdatedAt: rev3Base.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Rev 3',
    });
    const sub3 = await h.workflowService.createSubmission(alpha, created.id, {
      customerNotes: 'Submission 3',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });

    const unsubmitted = await h.store.createProject(alpha, {
      styleCode: 'MULTI-DRAFT-01',
      styleName: 'Unsubmitted Draft',
      categoryId: 'tshirts_polos',
    });

    const recorder = instrumentDriver(h.store.driver);

    for (const fixture of ['run_staff', 'run_admin'] as const) {
      recorder.reset();
      const res = await fetch(`${srv.baseUrl}/api/v1/projects/${created.id}`, {
        headers: { 'x-dev-actor-fixture': fixture, connection: 'close' },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.project.style.styleName, 'Multi Submission Rev 3 Latest');
      assert.equal(body.submissions.length, 3);
      assert.equal(body.submissions[0].id, sub3.submission.id);
      assert.notEqual(sub3.submission.id, sub1.submission.id);

      assert.equal(
        recorder.queries.length,
        4,
        `${fixture} GET must execute 4 bounded SQL queries with 3 submissions, got ${recorder.queries.length}`,
      );

      const historyQueries = recorder.queries.filter(
        (q) =>
          !/\bFROM\s+project_revisions\b/i.test(q.sql) &&
          /\bFROM\s+submissions\b/i.test(q.sql) &&
          /\bWHERE\s+project_id\s*=\s*\?/i.test(q.sql),
      );
      assert.equal(historyQueries.length, 1, `${fixture} must run 1 submissions WHERE project_id = ? query`);
      assert.equal(
        /immutable_payload_json/i.test(historyQueries[0].sql),
        false,
        `${fixture} submissions WHERE project_id = ? query must omit immutable_payload_json`,
      );

      const payloadByIdQueries = recorder.queries.filter((q) =>
        /\bSELECT\s+immutable_payload_json\s+FROM\s+submissions\s+WHERE\s+id\s*=\s*\?/i.test(q.sql),
      );
      assert.equal(
        payloadByIdQueries.length,
        1,
        `${fixture} must run exactly 1 immutable_payload_json lookup by submission id`,
      );
      assert.deepEqual(payloadByIdQueries[0].boundValues, [sub3.submission.id]);
    }

    // Denied staff read of unsubmitted customer project must not fetch immutable_payload_json
    recorder.reset();
    const deniedRes = await fetch(`${srv.baseUrl}/api/v1/projects/${unsubmitted.id}`, {
      headers: { 'x-dev-actor-fixture': 'run_staff', connection: 'close' },
    });
    assert.equal(deniedRes.status, 403);
    assert.equal(
      recorder.queries.filter((q) => /immutable_payload_json/i.test(q.sql)).length,
      0,
      'Denied staff read must not query immutable_payload_json',
    );
  } finally {
    await srv.close();
    h.cleanup();
  }
});
