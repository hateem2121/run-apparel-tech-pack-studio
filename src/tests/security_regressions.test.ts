import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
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
