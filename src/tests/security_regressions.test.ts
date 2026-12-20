import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { NotFoundError, OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';

const BOOTSTRAP_SECRET = 'regression-bootstrap-secret-2026';
const ADMIN_EMAIL = 'admin@runapparel.dev';

async function startStudio(extraEnv: NodeJS.ProcessEnv = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-security-regression-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
    env: {
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: BOOTSTRAP_SECRET,
      ...extraEnv,
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = async (urlPath: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: 'POST',
      headers: { connection: 'close', 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const bootstrap = await post('/api/v1/auth/bootstrap-admin', {
    bootstrapSecret: BOOTSTRAP_SECRET,
    email: ADMIN_EMAIL,
    displayName: 'Lead Admin',
    password: 'AdminStrongPassword!2026',
  });
  assert.equal(bootstrap.status, 201);
  return {
    post,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.driver.close?.();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('password reset codes appear on screen only when the studio runs on this Mac alone', async () => {
  const local = await startStudio();
  try {
    const direct = await local.post('/api/v1/auth/recovery/request', { email: ADMIN_EMAIL });
    assert.equal(direct.status, 200);
    assert.match(direct.body.previewRecoveryToken, /^rec_/, 'the local test flow keeps filling in the code');

    const forwarded = await local.post(
      '/api/v1/auth/recovery/request',
      { email: ADMIN_EMAIL },
      { 'x-forwarded-for': '203.0.113.7' },
    );
    assert.equal(forwarded.status, 200);
    assert.equal(forwarded.body.accepted, true);
    assert.equal(forwarded.body.previewRecoveryToken, undefined, 'a relayed request never receives the code');
  } finally {
    await local.close();
  }

  const onNetwork = await startStudio({ TECHPACK_HOST: '0.0.0.0' });
  try {
    const res = await onNetwork.post('/api/v1/auth/recovery/request', { email: ADMIN_EMAIL });
    assert.equal(res.status, 200);
    assert.equal(res.body.accepted, true);
    assert.equal(
      res.body.previewRecoveryToken,
      undefined,
      'a studio reachable from the network never returns the code',
    );
  } finally {
    await onNetwork.close();
  }
});

test('reviewer assignment takes the reviewer from the account list and refuses stale saves', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-reviewer-regression-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const r2Driver = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'false' };
  const workflow = new SubmissionWorkflowService(store, r2Driver, new AccountSessionService(store.driver, { env }));
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  try {
    const now = new Date().toISOString();
    store.driver.exec(`INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
      VALUES ('org_run_apparel_internal', 'RUN APPAREL', 'run-apparel-internal', 'internal', 'active', '${now}', '${now}')
      ON CONFLICT(id) DO NOTHING`);
    const addUser = (id: string, name: string, role: string, org: string, status: string) =>
      store.driver.exec(`INSERT INTO users (id, email, display_name, password_hash, password_salt, role,
        organization_id, organization_name, status, created_at, updated_at)
        VALUES ('${id}', '${id}@example.test', '${name}', 'x', 'x', '${role}', '${org}', 'Fictional', '${status}', '${now}', '${now}')`);
    addUser('usr_reg_customer', 'Fictional Customer', 'customer', 'org_customer_alpha', 'active');
    addUser('usr_reg_suspended', 'Suspended Reviewer', 'staff', 'org_run_apparel_internal', 'suspended');
    addUser('usr_reg_staff', 'Priya Raman (RUN QA)', 'staff', 'org_run_apparel_internal', 'active');

    const project = await store.createProject(customer, {
      styleCode: 'FICTIONAL-ASSIGN',
      styleName: 'Reviewer assignment check',
      categoryId: 'tshirts_polos',
    });
    const { submission } = await workflow.createSubmission(customer, project.id, {
      includeSubmissionPdf: false,
      expectedRevision: project.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: 'regression-reviewer-assignment',
    });
    const reassignedRows = async () =>
      await store.driver
        .prepare(
          "SELECT rationale FROM submission_review_decisions WHERE submission_id = ? AND decision = 'reassigned'",
        )
        .bind(submission.id)
        .all<{ rationale: string }>();

    await assert.rejects(
      workflow.assignReviewer(staff, submission.id, {
        reviewerUserId: 'usr_reg_customer',
        reviewerName: 'Head of QA',
        note: '',
      }),
      AuthorizationError,
      'a customer account cannot be recorded as reviewer, whatever name the request carries',
    );
    await assert.rejects(
      workflow.assignReviewer(staff, submission.id, {
        reviewerUserId: 'usr_not_a_real_account',
        reviewerName: 'Head of QA',
        note: '',
      }),
      NotFoundError,
    );
    await assert.rejects(
      workflow.assignReviewer(staff, submission.id, {
        reviewerUserId: 'usr_reg_suspended',
        reviewerName: 'Head of QA',
        note: '',
      }),
      AuthorizationError,
    );
    assert.equal((await reassignedRows()).length, 0, 'refused assignments leave no history entry');

    const assigned = await workflow.assignReviewer(staff, submission.id, {
      reviewerUserId: 'usr_reg_staff',
      reviewerName: 'Head of QA',
      note: '',
    });
    assert.equal(assigned.assignedReviewerName, 'Priya Raman (RUN QA)', 'the name comes from the account list');
    const afterAssign = await reassignedRows();
    assert.equal(afterAssign.length, 1);
    assert.match(afterAssign[0].rationale, /Priya Raman/);
    assert.doesNotMatch(afterAssign[0].rationale, /Head of QA/);

    const self = await workflow.assignReviewer(staff, submission.id, {
      reviewerUserId: staff.userId,
      reviewerName: 'Someone Else',
      note: '',
    });
    assert.equal(self.assignedReviewerName, staff.displayName, 'assigning yourself uses your signed-in name');
    assert.equal((await reassignedRows()).length, 2);

    // Simulate a colleague saving between this request's read and its save.
    const originalBatch = store.driver.batch.bind(store.driver);
    store.driver.batch = async (statements) => {
      store.driver.exec(
        `UPDATE submission_records_meta SET state_version = state_version + 1 WHERE submission_id = '${submission.id}'`,
      );
      store.driver.batch = originalBatch;
      return originalBatch(statements);
    };
    await assert.rejects(
      workflow.assignReviewer(staff, submission.id, { reviewerUserId: 'usr_reg_staff', note: '' }),
      OptimisticConcurrencyError,
    );
    assert.equal((await reassignedRows()).length, 2, 'a lost race leaves no stray history entry');
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('review steps write nothing when a colleague saved first', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-review-race-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const r2Driver = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'false' };
  const workflow = new SubmissionWorkflowService(store, r2Driver, new AccountSessionService(store.driver, { env }));
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  try {
    const project = await store.createProject(customer, {
      styleCode: 'FICTIONAL-RACE',
      styleName: 'Review race check',
      categoryId: 'tshirts_polos',
    });
    const { submission } = await workflow.createSubmission(customer, project.id, {
      includeSubmissionPdf: false,
      expectedRevision: project.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: 'regression-review-race',
    });
    const decisions = async (decision: string) =>
      (
        await store.driver
          .prepare('SELECT COUNT(*) AS n FROM submission_review_decisions WHERE submission_id = ? AND decision = ?')
          .bind(submission.id, decision)
          .first<{ n: number }>()
      )?.n ?? -1;
    const legacyStatus = async () =>
      (
        await store.driver
          .prepare('SELECT review_status FROM submissions WHERE id = ?')
          .bind(submission.id)
          .first<{ review_status: string }>()
      )?.review_status;
    // Simulate a colleague saving between this request's read and its save.
    const colleagueSavesFirst = () => {
      const originalBatch = store.driver.batch.bind(store.driver);
      store.driver.batch = async (statements) => {
        store.driver.exec(
          `UPDATE submission_records_meta SET state_version = state_version + 1 WHERE submission_id = '${submission.id}'`,
        );
        store.driver.batch = originalBatch;
        return originalBatch(statements);
      };
    };

    colleagueSavesFirst();
    await assert.rejects(workflow.startTechnicalReview(staff, submission.id), OptimisticConcurrencyError);
    assert.equal(await decisions('review_started'), 0, 'start review: no stray history entry');
    await workflow.startTechnicalReview(staff, submission.id);

    const statusBefore = await legacyStatus();
    colleagueSavesFirst();
    await assert.rejects(
      workflow.recordReviewDecision(staff, submission.id, {
        decision: 'staff_accepted',
        rationale: 'Fictional check',
        associatedFeedbackIds: [],
      }),
      OptimisticConcurrencyError,
    );
    assert.equal(await decisions('staff_accepted'), 0, 'decision: no stray history entry');
    assert.equal(await legacyStatus(), statusBefore, 'decision: submission status unchanged');

    // A real decision still updates both the history and the submission's own status.
    await workflow.recordReviewDecision(staff, submission.id, {
      decision: 'revision_requested',
      rationale: 'Fictional correction',
      associatedFeedbackIds: [],
    });
    assert.equal(await decisions('revision_requested'), 1);
    assert.notEqual(await legacyStatus(), statusBefore, 'a successful decision still updates the submission status');

    colleagueSavesFirst();
    await assert.rejects(
      workflow.withdrawSubmission(customer, submission.id, { reason: 'Fictional reason' }),
      OptimisticConcurrencyError,
    );
    assert.equal(await decisions('withdrawn'), 0, 'withdraw: no stray history entry');
    await workflow.withdrawSubmission(customer, submission.id, { reason: 'Fictional reason' });

    colleagueSavesFirst();
    await assert.rejects(workflow.archiveSubmission(staff, submission.id), OptimisticConcurrencyError);
    assert.equal(await decisions('archived'), 0, 'archive: a lost race is refused, not silently recorded');
    await workflow.archiveSubmission(staff, submission.id);
    assert.equal(await decisions('archived'), 1);
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GET /api/v1/projects/:id/pdf-exports scopes export history by role and source type', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-pdf-history-scope-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
    env: {
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: BOOTSTRAP_SECRET,
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  type Session = { cookie: string; csrf: string; user: { id: string; organizationId: string } };
  const api = async (
    urlPath: string,
    opts: { method?: string; cookie?: string; csrf?: string; body?: unknown } = {},
  ) => {
    const headers: Record<string, string> = { connection: 'close' };
    if (opts.cookie) headers.cookie = opts.cookie;
    if (opts.csrf) headers['x-csrf-token'] = opts.csrf;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return { status: res.status, cookie: setCookie, body: await res.json() };
  };

  try {
    // 1. Bootstrap admin and create staff, customer, other-customer, and two factory accounts
    const boot = await api('/api/v1/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        bootstrapSecret: BOOTSTRAP_SECRET,
        email: ADMIN_EMAIL,
        displayName: 'Lead Admin',
        password: 'AdminStrongPassword!2026',
      },
    });
    assert.equal(boot.status, 201);
    const admin: Session = { cookie: boot.cookie, csrf: boot.body.csrfToken, user: boot.body.user };

    const inviteAndAccept = async (
      email: string,
      displayName: string,
      role: 'staff' | 'customer' | 'factory',
      organizationName?: string,
    ): Promise<Session> => {
      const inv = await api('/api/v1/auth/invitations', {
        method: 'POST',
        cookie: admin.cookie,
        csrf: admin.csrf,
        body: { email, role, organizationName },
      });
      assert.equal(inv.status, 201, `invite ${email}: ${JSON.stringify(inv.body)}`);
      const acc = await api('/api/v1/auth/invitations/accept', {
        method: 'POST',
        body: { token: inv.body.previewInvitationToken, displayName, password: 'UserStrongPassword!2026' },
      });
      assert.equal(acc.status, 201, `accept ${email}: ${JSON.stringify(acc.body)}`);
      return { cookie: acc.cookie, csrf: acc.body.csrfToken, user: acc.body.user };
    };

    const staff = await inviteAndAccept('staff@runapparel.dev', 'RUN Staff', 'staff');
    const customer = await inviteAndAccept('buyer@alpha.test', 'Alpha Customer', 'customer', 'Alpha Brand');
    const otherCustomer = await inviteAndAccept('buyer@beta.test', 'Beta Customer', 'customer', 'Beta Brand');
    const factory1 = await inviteAndAccept('qa@factory1.test', 'Factory One QA', 'factory', 'Factory One');
    const factory2 = await inviteAndAccept('qa@factory2.test', 'Factory Two QA', 'factory', 'Factory Two');
    const unsharedFactory = await inviteAndAccept('qa@factory3.test', 'Factory Three QA', 'factory', 'Factory Three');

    // 2. Customer creates a project (Rev 1) and submits Rev 1 to RUN APPAREL
    const created = await api('/api/v1/projects', {
      method: 'POST',
      cookie: customer.cookie,
      csrf: customer.csrf,
      body: { styleCode: 'CANARY-PDF-01', styleName: 'Scoped PDF History Tee', categoryId: 'tshirts_polos' },
    });
    assert.equal(created.status, 201);
    const projectId: string = created.body.project.id;

    const submitted = await api(`/api/v1/projects/${projectId}/submissions`, {
      method: 'POST',
      cookie: customer.cookie,
      csrf: customer.csrf,
      body: {
        customerNotes: 'Submitting Rev 1',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      },
    });
    assert.equal(submitted.status, 201, JSON.stringify(submitted.body));

    // Staff shares the submitted project with factory1 and factory2 (not unsharedFactory)
    const shared = await api(`/api/v1/projects/${projectId}/factory-sharing`, {
      method: 'PUT',
      cookie: staff.cookie,
      csrf: staff.csrf,
      body: { organizationIds: [factory1.user.organizationId, factory2.user.organizationId] },
    });
    assert.equal(shared.status, 200, JSON.stringify(shared.body));
    assert.deepEqual(shared.body.sharedWithFactoryOrganizationIds, [
      factory1.user.organizationId,
      factory2.user.organizationId,
    ]);

    // 3. Customer advances to unsubmitted Rev 2 and exports private live_draft & revision_snapshot PDFs with canary fields
    const currentRes = await api(`/api/v1/projects/${projectId}`, { cookie: customer.cookie });
    assert.equal(currentRes.status, 200);
    const rev2 = await api(`/api/v1/projects/${projectId}`, {
      method: 'PUT',
      cookie: customer.cookie,
      csrf: customer.csrf,
      body: {
        project: currentRes.body.project,
        saveRevisionSnapshot: true,
        revisionNotes: 'Private Rev 2 internal draft',
      },
    });
    assert.equal(rev2.status, 200, JSON.stringify(rev2.body));
    const rev2Record = rev2.body.revisions.find((r: { revisionNumber: number }) => r.revisionNumber === 2);
    assert.ok(rev2Record, 'expected Rev 2 snapshot to be created');
    const rev2Id: string = rev2Record.id;

    const baseConfig = createDefaultPdfConfigurationForPreset('compact_sample_room');
    const canaryBrand = 'CANARY_PRIVATE_BRAND_9F3A';
    const canaryNotes = 'CANARY_PRIVATE_DRAFT_NOTES_9F3A';
    const canaryRevNotes = 'CANARY_PRIVATE_REV_SNAPSHOT_NOTES_9F3A';

    const liveDraftExport = await api(`/api/v1/projects/${projectId}/pdf-publish`, {
      method: 'POST',
      cookie: customer.cookie,
      csrf: customer.csrf,
      body: {
        sourceType: 'live_draft',
        recordAuditEvent: true,
        configuration: {
          ...baseConfig,
          brandingMode: 'customer_brand',
          customBrandName: canaryBrand,
          optionalDocumentNotes: canaryNotes,
        },
      },
    });
    assert.equal(liveDraftExport.status, 200, JSON.stringify(liveDraftExport.body));

    const revSnapshotExport = await api(`/api/v1/projects/${projectId}/pdf-publish`, {
      method: 'POST',
      cookie: customer.cookie,
      csrf: customer.csrf,
      body: {
        sourceType: 'revision_snapshot',
        sourceReferenceId: rev2Id,
        recordAuditEvent: true,
        configuration: {
          ...baseConfig,
          optionalDocumentNotes: canaryRevNotes,
        },
      },
    });
    assert.equal(revSnapshotExport.status, 200, JSON.stringify(revSnapshotExport.body));

    // Also insert a failed live_draft export row to ensure failed drafts are excluded
    await store.driver
      .prepare(
        `INSERT INTO pdf_export_audits (
          id, project_id, organization_id, project_revision, source_type, source_reference_id,
          actor_user_id, actor_display_name, actor_role, exported_at, config_schema_version,
          publishing_engine_version, preset_id, document_status_label, result_status,
          file_sha256_hex, file_size_bytes, page_count, warnings_count, failure_reason, config_json
        ) VALUES (?, ?, ?, 2, 'live_draft', NULL, ?, 'Alpha Customer', 'customer', ?, '1.0.0', 'test', 'compact_sample_room', 'Draft', 'failed', NULL, NULL, NULL, 0, 'Simulated failure', ?)`,
      )
      .bind(
        'pdfexp_failed_live_draft_canary',
        projectId,
        customer.user.organizationId,
        customer.user.id,
        new Date().toISOString(),
        JSON.stringify({ ...baseConfig, customBrandName: 'CANARY_FAILED_DRAFT_9F3A' }),
      )
      .run();

    // 4. External staff and shared factory1 each export the submitted snapshot (Rev 1)
    const staffSubExport = await api(`/api/v1/projects/${projectId}/pdf-publish`, {
      method: 'POST',
      cookie: staff.cookie,
      csrf: staff.csrf,
      body: {
        sourceType: 'submitted_snapshot',
        recordAuditEvent: true,
        configuration: { ...baseConfig, optionalDocumentNotes: 'Staff submitted snapshot review' },
      },
    });
    assert.equal(staffSubExport.status, 200, JSON.stringify(staffSubExport.body));

    const factory1SubExport = await api(`/api/v1/projects/${projectId}/pdf-publish`, {
      method: 'POST',
      cookie: factory1.cookie,
      csrf: factory1.csrf,
      body: {
        sourceType: 'submitted_snapshot',
        recordAuditEvent: true,
        configuration: { ...baseConfig, optionalDocumentNotes: 'Factory 1 floor copy' },
      },
    });
    assert.equal(factory1SubExport.status, 200, JSON.stringify(factory1SubExport.body));

    // 5. Verify GET /api/v1/projects/:id/pdf-exports for each role
    // 5a. Owning customer sees live_draft (including canary fields), revision_snapshot, and submitted_snapshot
    const customerHist = await api(`/api/v1/projects/${projectId}/pdf-exports`, { cookie: customer.cookie });
    assert.equal(customerHist.status, 200);
    assert.ok(customerHist.body.exports.some((e: { sourceType: string }) => e.sourceType === 'live_draft'));
    assert.ok(customerHist.body.exports.some((e: { sourceType: string }) => e.sourceType === 'revision_snapshot'));
    assert.ok(customerHist.body.exports.some((e: { sourceType: string }) => e.sourceType === 'submitted_snapshot'));
    assert.ok(JSON.stringify(customerHist.body).includes(canaryBrand));

    // 5b. External staff and external admin see ONLY submitted_snapshot records for Rev 1, never drafts or canaries
    for (const externalSession of [staff, admin]) {
      const res = await api(`/api/v1/projects/${projectId}/pdf-exports`, { cookie: externalSession.cookie });
      assert.equal(res.status, 200);
      const serialized = JSON.stringify(res.body);
      assert.ok(res.body.exports.length >= 1, 'external staff/admin still sees submitted_snapshot exports');
      assert.ok(
        res.body.exports.every(
          (e: { sourceType: string; projectRevision: number }) =>
            e.sourceType === 'submitted_snapshot' && e.projectRevision === 1,
        ),
        `expected only Rev 1 submitted_snapshot exports, got: ${serialized}`,
      );
      assert.equal(serialized.includes(canaryBrand), false);
      assert.equal(serialized.includes(canaryNotes), false);
      assert.equal(serialized.includes(canaryRevNotes), false);
      assert.equal(serialized.includes('CANARY_FAILED_DRAFT_9F3A'), false);
    }

    // 5c. Shared factories receive [] — never customer drafts, staff exports, or other factories' exports
    for (const factorySession of [factory1, factory2]) {
      const res = await api(`/api/v1/projects/${projectId}/pdf-exports`, { cookie: factorySession.cookie });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.exports, []);
    }

    // 5d. Unshared factory and other customer organization are denied (403)
    const unsharedRes = await api(`/api/v1/projects/${projectId}/pdf-exports`, { cookie: unsharedFactory.cookie });
    assert.equal(unsharedRes.status, 403);
    const otherCustRes = await api(`/api/v1/projects/${projectId}/pdf-exports`, { cookie: otherCustomer.cookie });
    assert.equal(otherCustRes.status, 403);

    // 6. Internal RUN APPAREL staff on an internal RUN APPAREL project keeps full live_draft export history access
    const internalProject = await api('/api/v1/projects', {
      method: 'POST',
      cookie: staff.cookie,
      csrf: staff.csrf,
      body: { styleCode: 'INTERNAL-PDF-01', styleName: 'Internal Staff Pack', categoryId: 'tshirts_polos' },
    });
    assert.equal(internalProject.status, 201);
    const internalId: string = internalProject.body.project.id;

    const internalExport = await api(`/api/v1/projects/${internalId}/pdf-publish`, {
      method: 'POST',
      cookie: staff.cookie,
      csrf: staff.csrf,
      body: { sourceType: 'live_draft', recordAuditEvent: true, configuration: baseConfig },
    });
    assert.equal(internalExport.status, 200);

    const internalHist = await api(`/api/v1/projects/${internalId}/pdf-exports`, { cookie: staff.cookie });
    assert.equal(internalHist.status, 200);
    assert.ok(internalHist.body.exports.some((e: { sourceType: string }) => e.sourceType === 'live_draft'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('POST /api/v1/projects/:id/imports/:sessionId/ocr rejects read-only brand viewers before asset download or OCR', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-ocr-authz-regression-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const r2Driver = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const assetService = new ProjectAssetStorageService(store.driver, r2Driver, store);

  let downloadCalls = 0;
  const originalDownload = assetService.downloadProjectAsset.bind(assetService);
  assetService.downloadProjectAsset = async (...args) => {
    downloadCalls += 1;
    return originalDownload(...args);
  };

  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    assetService,
    env: {
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: BOOTSTRAP_SECRET,
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const api = async (
    urlPath: string,
    opts: { method?: string; cookie?: string; csrf?: string; body?: unknown } = {},
  ) => {
    const headers: Record<string, string> = { connection: 'close' };
    if (opts.cookie) headers.cookie = opts.cookie;
    if (opts.csrf) headers['x-csrf-token'] = opts.csrf;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return { status: res.status, cookie: setCookie, body: await res.json() };
  };

  try {
    // 1. Bootstrap admin, invite brand owner, and invite a read-only brand viewer in the same org
    const boot = await api('/api/v1/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        bootstrapSecret: BOOTSTRAP_SECRET,
        email: ADMIN_EMAIL,
        displayName: 'Lead Admin',
        password: 'AdminStrongPassword!2026',
      },
    });
    assert.equal(boot.status, 201);

    const ownerInv = await api('/api/v1/auth/invitations', {
      method: 'POST',
      cookie: boot.cookie,
      csrf: boot.body.csrfToken,
      body: { email: 'owner@ocrbrand.test', role: 'customer', organizationName: 'OCR Brand' },
    });
    assert.equal(ownerInv.status, 201);
    const ownerAcc = await api('/api/v1/auth/invitations/accept', {
      method: 'POST',
      body: {
        token: ownerInv.body.previewInvitationToken,
        displayName: 'Brand Owner',
        password: 'UserStrongPassword!2026',
      },
    });
    assert.equal(ownerAcc.status, 201);

    const viewerInv = await api('/api/v1/team/invitations', {
      method: 'POST',
      cookie: ownerAcc.cookie,
      csrf: ownerAcc.body.csrfToken,
      body: { email: 'viewer@ocrbrand.test', brandRole: 'viewer' },
    });
    assert.equal(viewerInv.status, 201);
    const viewerAcc = await api('/api/v1/auth/invitations/accept', {
      method: 'POST',
      body: {
        token: viewerInv.body.previewInvitationToken,
        displayName: 'Brand Viewer',
        password: 'UserStrongPassword!2026',
      },
    });
    assert.equal(viewerAcc.status, 201);
    assert.equal(viewerAcc.body.user.brandRole, 'viewer');

    // 2. Brand owner creates a project and uploads both a PNG scan and a CSV sheet
    const created = await api('/api/v1/projects', {
      method: 'POST',
      cookie: ownerAcc.cookie,
      csrf: ownerAcc.body.csrfToken,
      body: { styleCode: 'OCR-AUTHZ-01', styleName: 'OCR Authorization Check', categoryId: 'tshirts_polos' },
    });
    assert.equal(created.status, 201);
    const projectId: string = created.body.project.id;

    // Minimal valid 1x1 transparent PNG
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const pngUpload = await api(`/api/v1/projects/${projectId}/imports/upload-and-parse`, {
      method: 'POST',
      cookie: ownerAcc.cookie,
      csrf: ownerAcc.body.csrfToken,
      body: {
        fileName: 'chart-scan.png',
        mimeType: 'image/png',
        contentBase64OrUtf8: tinyPngBase64,
        encoding: 'base64',
      },
    });
    assert.equal(pngUpload.status, 201, JSON.stringify(pngUpload.body));
    const pngSessionId: string = pngUpload.body.parsedDoc.importSessionId;

    const csvUpload = await api(`/api/v1/projects/${projectId}/imports/upload-and-parse`, {
      method: 'POST',
      cookie: ownerAcc.cookie,
      csrf: ownerAcc.body.csrfToken,
      body: {
        fileName: 'measurements.csv',
        mimeType: 'text/csv',
        contentBase64OrUtf8: 'POM,S,M\nChest,50,52\n',
        encoding: 'utf8',
      },
    });
    assert.equal(csvUpload.status, 201, JSON.stringify(csvUpload.body));
    const csvSessionId: string = csvUpload.body.parsedDoc.importSessionId;

    // 3. Brand viewer requests must be rejected with 403 before downloadProjectAsset or OCR runs
    const viewerOcr = await api(`/api/v1/projects/${projectId}/imports/${pngSessionId}/ocr`, {
      method: 'POST',
      cookie: viewerAcc.cookie,
      csrf: viewerAcc.body.csrfToken,
      body: { pageNumber: 1 },
    });
    assert.equal(viewerOcr.status, 403, JSON.stringify(viewerOcr.body));
    assert.equal(viewerOcr.body.code, 'FORBIDDEN');
    assert.equal(downloadCalls, 0, 'brand viewer OCR request must not download project asset');

    const viewerOutOfRange = await api(`/api/v1/projects/${projectId}/imports/${pngSessionId}/ocr`, {
      method: 'POST',
      cookie: viewerAcc.cookie,
      csrf: viewerAcc.body.csrfToken,
      body: { pageNumber: 999 },
    });
    assert.equal(viewerOutOfRange.status, 403, 'out-of-range pageNumber from viewer must return 403, not 400');
    assert.equal(downloadCalls, 0);

    const viewerManualOverride = await api(`/api/v1/projects/${projectId}/imports/${pngSessionId}/ocr`, {
      method: 'POST',
      cookie: viewerAcc.cookie,
      csrf: viewerAcc.body.csrfToken,
      body: { manualOverrideText: 'POM\tS\tM\nChest\t50\t52' },
    });
    assert.equal(viewerManualOverride.status, 403, JSON.stringify(viewerManualOverride.body));
    assert.equal(downloadCalls, 0);

    const viewerUnsupportedMime = await api(`/api/v1/projects/${projectId}/imports/${csvSessionId}/ocr`, {
      method: 'POST',
      cookie: viewerAcc.cookie,
      csrf: viewerAcc.body.csrfToken,
      body: { pageNumber: 1 },
    });
    assert.equal(viewerUnsupportedMime.status, 403, 'unsupported MIME from viewer must return 403, not 400');
    assert.equal(downloadCalls, 0);

    // 4. Authorized brand owner continues to run OCR/manual override normally
    const ownerOcr = await api(`/api/v1/projects/${projectId}/imports/${pngSessionId}/ocr`, {
      method: 'POST',
      cookie: ownerAcc.cookie,
      csrf: ownerAcc.body.csrfToken,
      body: { manualOverrideText: 'POM\tS\tM\nChest\t50\t52' },
    });
    assert.equal(ownerOcr.status, 200, JSON.stringify(ownerOcr.body));
    assert.equal(downloadCalls, 1, 'authorized brand owner downloads the asset once');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
