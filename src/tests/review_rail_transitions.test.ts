import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { getAllowedTriggersForActor } from '../domain/submissionStateMachine';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { InvalidWorkflowTransitionError, SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { ApiRequestError } from '../services/apiClient';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { fleschKincaidGrade } from '../ui/copy/readingLevel';
import { STAFF_REVIEW } from '../ui/copy/terms';
import {
  classifyReviewApiError,
  getAllowedDecisionOptions,
  getClosedRoundDecisionNotice,
  getClosedRoundFeedbackNotice,
  getDecisionLockedNotice,
  isTerminalSubmissionState,
} from '../ui/review/reviewHelpers';

function createTempHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-review-rail-'));
  const dbPath = path.join(tmpDir, 'review-rail.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const store = new SqliteTechPackStore(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'true',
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
    store,
    workflowService,
    app,
    cleanup() {
      store.driver.close?.();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('getAllowedDecisionOptions maps allowedTransitions for every workflow state', () => {
  const optionsFor = (state: Parameters<typeof getAllowedTriggersForActor>[0]['currentState']) =>
    getAllowedDecisionOptions(
      getAllowedTriggersForActor({
        currentState: state,
        actorRole: 'staff',
        actorOrganizationId: 'org_run_apparel',
        submissionOrganizationId: 'org_alpha',
      }),
    ).map(([value]) => value);

  assert.deepEqual(optionsFor('submitted_awaiting_review'), ['comment_only', 'revision_requested', 'staff_accepted']);
  assert.deepEqual(optionsFor('in_technical_review'), ['comment_only', 'revision_requested', 'staff_accepted']);
  assert.deepEqual(optionsFor('revision_requested'), ['comment_only']);
  assert.deepEqual(optionsFor('staff_accepted'), ['comment_only']);
  assert.deepEqual(optionsFor('withdrawn'), []);
  assert.deepEqual(optionsFor('superseded'), []);
  assert.deepEqual(optionsFor('archived'), []);

  assert.equal(isTerminalSubmissionState('submitted_awaiting_review'), false);
  assert.equal(isTerminalSubmissionState('in_technical_review'), false);
  assert.equal(isTerminalSubmissionState('revision_requested'), false);
  assert.equal(isTerminalSubmissionState('staff_accepted'), false);
  assert.equal(isTerminalSubmissionState('withdrawn'), true);
  assert.equal(isTerminalSubmissionState('superseded'), true);
  assert.equal(isTerminalSubmissionState('archived'), true);
});

test('classifyReviewApiError routes CONFLICT, INVALID_TRANSITION, and MISSING_RATIONALE without raw state strings', () => {
  const conflict = classifyReviewApiError(
    new ApiRequestError('Submission state version conflict', 409, 'CONFLICT'),
    'decision',
    'Fallback',
  );
  assert.equal(conflict.kind, 'conflict');
  assert.equal(conflict.needsRefresh, true);
  assert.equal(conflict.message, STAFF_REVIEW.conflictBanner);

  const invalidDecision = classifyReviewApiError(
    new ApiRequestError(
      'Invalid state transition: cannot execute "request_revision" from state "staff_accepted".',
      409,
      'INVALID_TRANSITION',
    ),
    'decision',
    'Fallback',
  );
  assert.equal(invalidDecision.kind, 'invalid_transition');
  assert.equal(invalidDecision.needsRefresh, true);
  assert.equal(invalidDecision.message, STAFF_REVIEW.invalidTransitionDecision);
  assert.doesNotMatch(invalidDecision.message, /request_revision|staff_accepted|INVALID_TRANSITION/);

  const invalidFeedback = classifyReviewApiError(
    new ApiRequestError(
      'Cannot add structured feedback to a submission in state "archived".',
      409,
      'INVALID_TRANSITION',
    ),
    'feedback',
    'Fallback',
  );
  assert.equal(invalidFeedback.kind, 'invalid_transition');
  assert.equal(invalidFeedback.needsRefresh, true);
  assert.equal(invalidFeedback.message, STAFF_REVIEW.invalidTransitionFeedback);

  const invalidAction = classifyReviewApiError(
    new ApiRequestError(
      'Cannot execute "start_technical_review" from state "in_technical_review".',
      409,
      'INVALID_TRANSITION',
    ),
    'action',
    'Fallback',
  );
  assert.equal(invalidAction.kind, 'invalid_transition');
  assert.equal(invalidAction.needsRefresh, true);
  assert.equal(invalidAction.message, STAFF_REVIEW.invalidTransitionAction);

  const missingRationale = classifyReviewApiError(
    new ApiRequestError('A clear technical rationale is required for "request_revision".', 409, 'MISSING_RATIONALE'),
    'decision',
    'Fallback',
  );
  assert.equal(missingRationale.kind, 'missing_rationale');
  assert.equal(missingRationale.needsRefresh, false);
  assert.equal(missingRationale.message, STAFF_REVIEW.missingRationale);
  assert.doesNotMatch(missingRationale.message, /request_revision/);

  // Unknown 409 without CONFLICT code must not trigger conflict banner or leak raw message
  const unknown409 = classifyReviewApiError(new ApiRequestError('raw_state_error', 409), 'decision', 'Fallback');
  assert.equal(unknown409.kind, 'generic');
  assert.equal(unknown409.message, 'Fallback');
});

test('STAFF_REVIEW status and error copy is British, grade 6 or lower, has no raw states, and separates factory approval', () => {
  const newStrings = [
    STAFF_REVIEW.closedDrawingHelp,
    STAFF_REVIEW.decisionLockedAccepted,
    STAFF_REVIEW.decisionLockedRevision,
    STAFF_REVIEW.closedWithdrawnDecision,
    STAFF_REVIEW.closedSupersededDecision,
    STAFF_REVIEW.closedArchivedDecision,
    STAFF_REVIEW.closedWithdrawnFeedback,
    STAFF_REVIEW.closedSupersededFeedback,
    STAFF_REVIEW.closedArchivedFeedback,
    STAFF_REVIEW.conflictBanner,
    STAFF_REVIEW.invalidTransitionAction,
    STAFF_REVIEW.invalidTransitionDecision,
    STAFF_REVIEW.invalidTransitionFeedback,
    STAFF_REVIEW.missingRationale,
  ];

  for (const text of newStrings) {
    const grade = fleschKincaidGrade(text);
    assert.ok(grade <= 6, `STAFF_REVIEW copy grade ${grade.toFixed(1)} > 6: "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
    assert.doesNotMatch(
      text,
      /staff_accepted|revision_requested|in_technical_review|submitted_awaiting_review|factory_approved|record_comment_only|request_revision/,
      text,
    );
  }

  assert.match(getDecisionLockedNotice('staff_accepted'), /not factory approved/i);
  assert.equal(getDecisionLockedNotice('revision_requested'), STAFF_REVIEW.decisionLockedRevision);
  assert.equal(getClosedRoundDecisionNotice('withdrawn'), STAFF_REVIEW.closedWithdrawnDecision);
  assert.equal(getClosedRoundDecisionNotice('superseded'), STAFF_REVIEW.closedSupersededDecision);
  assert.equal(getClosedRoundDecisionNotice('archived'), STAFF_REVIEW.closedArchivedDecision);
  assert.equal(getClosedRoundFeedbackNotice('withdrawn'), STAFF_REVIEW.closedWithdrawnFeedback);
  assert.equal(getClosedRoundFeedbackNotice('superseded'), STAFF_REVIEW.closedSupersededFeedback);
  assert.equal(getClosedRoundFeedbackNotice('archived'), STAFF_REVIEW.closedArchivedFeedback);
});

test('createFeedbackItem and POST /feedback return HTTP 409 INVALID_TRANSITION on withdrawn, superseded, and archived rounds', async () => {
  const h = createTempHarness();
  const server = http.createServer(h.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const cust = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    const project = await h.store.createProject(cust, {
      styleCode: 'RAIL-GUARD-01',
      styleName: 'Terminal State Guard Jacket',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'cm',
    });

    // 1. Withdrawn round
    const subWithdrawn = (
      await h.workflowService.createSubmission(cust, project.id, {
        customerNotes: 'Round 1 to withdraw',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      })
    ).submission;
    await h.workflowService.withdrawSubmission(cust, subWithdrawn.id, {
      reason: 'Withdrawing before review',
      expectedStateVersion: subWithdrawn.stateVersion,
    });

    // 2. Superseded round (Round 2 superseded by Round 3)
    const subSuperseded = (
      await h.workflowService.createSubmission(cust, project.id, {
        customerNotes: 'Round 2 to supersede',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      })
    ).submission;
    const subActive = (
      await h.workflowService.createSubmission(cust, project.id, {
        customerNotes: 'Round 3 active',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      })
    ).submission;

    // 3. Staff-accepted round still accepts feedback before archiving, then rejects after archiving
    const started = await h.workflowService.startTechnicalReview(staff, subActive.id, {
      expectedStateVersion: subActive.stateVersion,
    });
    const accepted = await h.workflowService.recordReviewDecision(staff, subActive.id, {
      decision: 'staff_accepted',
      rationale: 'Measurements and BOM look complete.',
      associatedFeedbackIds: [],
      expectedStateVersion: started.submission.stateVersion,
    });

    const acceptedFeedback = await h.workflowService.createFeedbackItem(staff, subActive.id, {
      category: 'general_technical_observation',
      priority: 'normal',
      sectionId: 'general',
      entityType: 'none',
      description: 'Follow-up note while staff accepted is still allowed.',
    });
    assert.equal(acceptedFeedback.submissionId, subActive.id);

    await h.workflowService.archiveSubmission(staff, subActive.id, {
      note: 'Archiving round 3',
      expectedStateVersion: accepted.submission.stateVersion,
    });

    const feedbackPayload = {
      category: 'general_technical_observation' as const,
      priority: 'normal' as const,
      sectionId: 'general' as const,
      entityType: 'none' as const,
      description: 'Should be rejected on closed round.',
    };

    for (const [label, submissionId] of [
      ['withdrawn', subWithdrawn.id],
      ['superseded', subSuperseded.id],
      ['archived', subActive.id],
    ] as const) {
      await assert.rejects(
        () => h.workflowService.createFeedbackItem(staff, submissionId, feedbackPayload),
        (err: unknown) =>
          err instanceof InvalidWorkflowTransitionError &&
          err.statusCode === 409 &&
          err.errorCode === 'INVALID_TRANSITION',
        `Expected InvalidWorkflowTransitionError on ${label} submission`,
      );

      const res = await fetch(`${baseUrl}/api/v1/submissions/${submissionId}/feedback`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: baseUrl,
          'x-dev-actor-fixture': 'run_staff',
        },
        body: JSON.stringify(feedbackPayload),
      });
      assert.equal(res.status, 409, `Expected HTTP 409 on ${label} submission, got ${res.status}`);
      const body = (await res.json()) as { code?: string; error?: string };
      assert.equal(body.code, 'INVALID_TRANSITION', `Expected INVALID_TRANSITION code on ${label} submission`);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    h.cleanup();
  }
});
