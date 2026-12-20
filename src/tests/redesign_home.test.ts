import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ProjectListEntry } from '../services/contracts';

// Plan 2, Task 5 (agreed by Hateem, 3 Dec 2026): the project list says each
// pack's latest submission, read from the existing submission records, so the
// Projects home can show "Changes requested". Tenant isolation is checked the
// way security_milestone3.test.ts checks it: another organisation's packs and
// submissions never appear.

const { packStatus, progressText } = await import('../ui/home/packStatus.ts');
const { KIND_NAMES } = await import('../ui/copy/terms.ts');
const { PRODUCT_CATEGORY_CATALOG } = await import('../domain/categories.ts');

type Entry = Parameters<typeof packStatus>[0];
const entry = (over: Partial<Entry> = {}): Entry =>
  ({ lifecycleState: 'in_progress', latestSubmission: undefined, ...over }) as Entry;

test('the home says each pack’s status in plain words, with one next action', () => {
  assert.deepEqual(packStatus(entry({ lifecycleState: 'draft' }), true), {
    label: 'Draft',
    tone: 'todo',
    nextAction: 'Continue',
  });
  assert.deepEqual(packStatus(entry(), true), { label: 'In progress', tone: 'todo', nextAction: 'Continue' });
  const sentBack = entry({ latestSubmission: { state: 'revision_requested', submittedAt: '2026-12-04T09:00:00Z' } });
  assert.deepEqual(packStatus(sentBack, true), {
    label: 'Changes requested',
    tone: 'warning',
    nextAction: 'See what to change',
  });
  assert.equal(packStatus(sentBack, false).nextAction, 'Open', 'someone who can only read opens it');
  for (const state of ['submitted_awaiting_review', 'in_technical_review'] as const) {
    assert.equal(
      packStatus(entry({ lifecycleState: 'submitted', latestSubmission: { state, submittedAt: '' } }), true).label,
      'Sent to RUN APPAREL',
    );
  }
  const accepted = packStatus(
    entry({ lifecycleState: 'reviewed', latestSubmission: { state: 'staff_accepted', submittedAt: '' } }),
    true,
  );
  assert.deepEqual(accepted, { label: 'Accepted by RUN APPAREL', tone: 'done', nextAction: 'Continue' });
  // A withdrawn or replaced submission no longer speaks for the pack.
  assert.equal(
    packStatus(entry({ latestSubmission: { state: 'withdrawn', submittedAt: '' } }), true).label,
    'In progress',
  );
  assert.deepEqual(
    packStatus(
      entry({ lifecycleState: 'archived', latestSubmission: { state: 'revision_requested', submittedAt: '' } }),
      true,
    ),
    { label: 'Archived', tone: 'todo', nextAction: 'Open' },
  );
});

test('how far a pack has got, in plain words', () => {
  assert.equal(
    progressText({ verifiedMeasurements: 2, totalMeasurements: 3, errors: 3 }),
    '2 of 3 measurements checked · 3 things needed',
  );
  assert.equal(
    progressText({ verifiedMeasurements: 1, totalMeasurements: 1, errors: 1 }),
    '1 of 1 measurement checked · 1 thing needed',
  );
  assert.equal(
    progressText({ verifiedMeasurements: 0, totalMeasurements: 0, errors: 0 }),
    'No measurements yet · nothing missing',
  );
});

test('the new-pack flow and the home read at grade 6 or lower', async () => {
  const { NEW_PACK, KIND_HELP, HOME } = await import('../ui/copy/terms.ts');
  const { fleschKincaidGrade } = await import('../ui/copy/readingLevel.ts');
  const sentences = [
    ...Object.values(KIND_HELP),
    ...(Object.values(NEW_PACK) as unknown[]).filter(
      (text): text is string => typeof text === 'string' && text.split(/\s+/).length >= 5,
    ),
    ...HOME.emptySteps,
    HOME.emptyMessage,
    HOME.nothingShared,
  ];
  for (const text of sentences) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)}: "${text}"`);
  }
});

test('every kind of product has a short plain name, with no repeated words', () => {
  assert.deepEqual(Object.keys(KIND_NAMES).sort(), Object.keys(PRODUCT_CATEGORY_CATALOG).sort());
  for (const [id, name] of Object.entries(KIND_NAMES)) {
    const words = name.toLowerCase().match(/[a-z]+/g) ?? [];
    assert.equal(new Set(words).size, words.length, `${id}: "${name}" repeats a word (check-up finding 12)`);
    assert.ok(name.length <= 30 && !/&/.test(name), `${id}: "${name}" is not short and plain`);
  }
});

test('the project summary gives each pack its latest submission, and only your own', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-home-latest-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const r2Driver = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'true' };
  const workflow = new SubmissionWorkflowService(store, r2Driver, new AccountSessionService(store.driver, { env }));
  const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const beta = DEV_FIXTURE_IDENTITIES.customer_beta;
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;

  const app = createTechPackExpressApp({ projectStore: store, r2Driver, env });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const summaryFor = async (fixture: 'customer_alpha' | 'customer_beta') => {
    const res = await fetch(`${baseUrl}/api/v1/projects?view=summary`, {
      headers: { connection: 'close', 'x-dev-actor-fixture': fixture },
    });
    const rawText = await res.text();
    assert.equal(res.status, 200, rawText);
    return { rawText, projects: (JSON.parse(rawText) as { projects: ProjectListEntry[] }).projects };
  };

  try {
    // Alpha: one pack sent back with changes requested, one never sent.
    const sentBack = await store.createProject(alpha, {
      styleCode: 'FICTIONAL-HOME-1',
      styleName: 'Sent back hoodie',
      categoryId: 'hoodies_sweatshirts',
    });
    const neverSent = await store.createProject(alpha, {
      styleCode: 'FICTIONAL-HOME-2',
      styleName: 'Draft tee',
      categoryId: 'tshirts_polos',
    });
    const { submission: alphaSubmission } = await workflow.createSubmission(alpha, sentBack.id, {
      includeSubmissionPdf: false,
      expectedRevision: sentBack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: 'home-latest-alpha-1',
    });
    await workflow.startTechnicalReview(staff, alphaSubmission.id);
    await workflow.recordReviewDecision(staff, alphaSubmission.id, {
      decision: 'revision_requested',
      rationale: 'Fictional: please check the chest width.',
      associatedFeedbackIds: [],
    });

    // Beta, another organisation: one pack waiting for review.
    const betaPack = await store.createProject(beta, {
      styleCode: 'FICTIONAL-HOME-B',
      styleName: 'Beta singlet',
      categoryId: 'training_apparel',
    });
    const { submission: betaSubmission } = await workflow.createSubmission(beta, betaPack.id, {
      includeSubmissionPdf: false,
      expectedRevision: betaPack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: 'home-latest-beta-1',
    });

    const alphaList = await summaryFor('customer_alpha');
    const sentBackEntry = alphaList.projects.find((entry) => entry.id === sentBack.id);
    const neverSentEntry = alphaList.projects.find((entry) => entry.id === neverSent.id);
    assert.ok(sentBackEntry && neverSentEntry, 'both of Alpha’s packs are listed');
    assert.equal(sentBackEntry.latestSubmission?.state, 'revision_requested');
    assert.ok(!Number.isNaN(Date.parse(sentBackEntry.latestSubmission?.submittedAt ?? '')), 'when it was sent');
    assert.equal(neverSentEntry.latestSubmission, undefined, 'a pack never sent reports no submission');

    // Another organisation's packs and submissions never appear.
    assert.ok(alphaList.projects.every((entry) => entry.organizationId === alpha.organizationId));
    assert.ok(!alphaList.rawText.includes(betaPack.id) && !alphaList.rawText.includes(betaSubmission.id));

    const betaList = await summaryFor('customer_beta');
    assert.deepEqual(
      betaList.projects.map((entry) => entry.id),
      [betaPack.id],
    );
    assert.equal(betaList.projects[0].latestSubmission?.state, 'submitted_awaiting_review');
    assert.ok(!betaList.rawText.includes(alphaSubmission.id) && !betaList.rawText.includes('revision_requested'));

    // After changes, Alpha sends the pack again: the newest submission is the one reported.
    const current = await store.getProjectById(alpha, sentBack.id);
    const edited = await store.updateProject(alpha, {
      project: { ...current, style: { ...current.style, productSummary: 'Fictional: chest width checked.' } },
      expectedRevision: current.revisionNumber,
    });
    await workflow.createSubmission(alpha, sentBack.id, {
      includeSubmissionPdf: false,
      expectedRevision: edited.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: 'home-latest-alpha-2',
    });
    const afterResend = await summaryFor('customer_alpha');
    assert.equal(
      afterResend.projects.find((entry) => entry.id === sentBack.id)?.latestSubmission?.state,
      'submitted_awaiting_review',
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
