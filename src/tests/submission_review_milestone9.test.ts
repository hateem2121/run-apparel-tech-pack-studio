import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { updatePartSizeAmounts } from '../domain/bomUnits';
import {
  buildTypedDocumentLayoutModel,
  captureConsistentExportSource,
  verifyGeneratedPdfBuffer,
} from '../domain/pdfPublishingEngine';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas';
import { createUserTraceableNumber, createUserTraceableString } from '../domain/schemas';
import { compareSubmissionSnapshots, evaluateFeedbackTargetFreshness } from '../domain/submissionComparisonEngine';
import { computeExplicitQueuePriority } from '../domain/submissionStateMachine';
import { StaffQueueFilterSchema } from '../domain/submissionWorkflowSchemas';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import {
  EphemeralFilesystemR2Driver,
  type IR2CompatibleObjectStorageDriver,
  type R2ObjectMetadata,
} from '../server/cloudStorageAbstraction';
import { AccountSessionService, SESSION_COOKIE_NAME } from '../server/securityService';
import { NotFoundError, OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import {
  buildStaffReviewQueueSql,
  InvalidWorkflowTransitionError,
  REVIEW_QUEUE_ORG_FACETS_SQL,
  REVIEW_QUEUE_STATE_FACETS_SQL,
  SubmissionWorkflowService,
} from '../server/submissionWorkflowService';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';

function createTempHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-m9-test-'));
  const dbPath = path.join(tmpDir, 'm9.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const store = new SqliteTechPackStore(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'm9-bootstrap-secret-token-2026',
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
    env,
  });

  return {
    tmpDir,
    dbPath,
    r2Dir,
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
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('Milestone 9 — 1. Submissions: authorized submit, immutability, frozen shared assets, idempotency, concurrency & private asset protection', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custB = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    const project = await h.store.createProject(custA, {
      styleCode: 'M9-SUB-001',
      styleName: 'Alpine Thermal Quarter-Zip',
      categoryId: 'tshirts_polos',
      baseMeasurementUnit: 'cm',
    });

    // Upload 1 shared asset and 1 private asset
    const sharedBytes = Buffer.from('SHARED-FABRIC-LAB-DATASHEET-PDF-CONTENT', 'utf8');
    const sharedAsset = await h.assetService.uploadProjectAsset(custA, {
      projectId: project.id,
      fileName: 'fabric_datasheet.txt',
      mimeType: 'text/plain',
      contentBase64OrUtf8: sharedBytes.toString('base64'),
      encoding: 'base64',
      assetCategory: 'specification_doc',
      isSubmissionShared: true,
    });

    const privateBytes = Buffer.from('CONFIDENTIAL-INTERNAL-COSTING-SHEET', 'utf8');
    const privateAsset = await h.assetService.uploadProjectAsset(custA, {
      projectId: project.id,
      fileName: 'internal_margin_notes.txt',
      mimeType: 'text/plain',
      contentBase64OrUtf8: privateBytes.toString('base64'),
      encoding: 'base64',
      assetCategory: 'other_attachment',
      isSubmissionShared: false,
    });

    // Unauthorized actors cannot submit Customer A's project
    await assert.rejects(
      () => h.workflowService.createSubmission(custB, project.id, { confirmedByUser: true }),
      AuthorizationError,
    );
    await assert.rejects(
      () => h.workflowService.createSubmission(staff, project.id, { confirmedByUser: true }),
      AuthorizationError,
    );
    await assert.rejects(
      () =>
        h.workflowService.createSubmission({ ...custA, accountStatus: 'suspended' }, project.id, {
          confirmedByUser: true,
        }),
      AuthorizationError,
    );

    // Explicitly requesting a private asset in selectedAssetIds must be rejected
    await assert.rejects(
      () =>
        h.workflowService.createSubmission(custA, project.id, {
          confirmedByUser: true,
          selectedAssetIds: [privateAsset.id],
        }),
      AuthorizationError,
    );

    // Optimistic concurrency mismatch rejected
    await assert.rejects(
      () =>
        h.workflowService.createSubmission(custA, project.id, {
          confirmedByUser: true,
          expectedRevision: 99,
        }),
      OptimisticConcurrencyError,
    );

    // Valid committed submission (with warnings disclosed, not blocked)
    const idempKey = 'idemp-m9-sub1-alpha';
    const created = await h.workflowService.createSubmission(custA, project.id, {
      title: 'Proto 1 Initial Technical Package',
      customerNotes: 'Please inspect chest fit and collar rib tension.',
      developmentQuestions: 'Is 280gsm grid fleece available in slate?',
      requestedReviewAreas: ['Measurements & Fit Specs', 'Bill of Materials (BOM)'],
      expectedRevision: project.revisionNumber,
      expectedUpdatedAt: project.updatedAt,
      confirmedByUser: true,
      includeSubmissionPdf: true,
      idempotencyKey: idempKey,
    });

    assert.equal(created.idempotentReplay, false);
    assert.equal(created.submission.submissionSequence, 1);
    assert.equal(created.submission.submittedRevision, 1);
    assert.equal(created.submission.submissionState, 'submitted_awaiting_review');
    assert.equal(created.submission.factoryApprovalStatus, 'not_approved');
    assert.equal(created.submission.submittedPdfAvailable, true);
    assert.ok(created.submission.submittedPdfSha256Hex);
    assert.equal(created.frozenAssets.length, 1);
    assert.equal(created.frozenAssets[0].sourceAssetId, sharedAsset.id);

    // Idempotent duplicate replay returns identical submission without creating a second row
    const replay = await h.workflowService.createSubmission(custA, project.id, {
      customerNotes: 'Duplicate retry click',
      confirmedByUser: true,
      idempotencyKey: idempKey,
    });
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.submission.id, created.submission.id);
    const listAfterReplay = await h.workflowService.listProjectSubmissions(custA, project.id);
    assert.equal(listAfterReplay.length, 1);

    // Verify submitted PDF binary is valid PDF with integrity match
    const pdfDownload = await h.workflowService.downloadSubmittedPdf(staff, created.submission.id);
    assert.equal(pdfDownload.sha256Hex, created.submission.submittedPdfSha256Hex);
    const pdfCheck = await verifyGeneratedPdfBuffer(pdfDownload.pdfBytes);
    assert.equal(pdfCheck.isValidPdf, true);

    // Customer deletes working shared asset & edits working draft -> Submission #1 & frozen asset remain intact!
    await h.assetService.deleteProjectAsset(custA, project.id, sharedAsset.id);
    const live = await h.store.getProjectById(custA, project.id);
    const edited = {
      ...live,
      style: { ...live.style, styleName: 'EDITED WORKING DRAFT NAME' },
    };
    await h.store.updateProject(custA, { project: edited, saveRevisionSnapshot: true, revisionNotes: 'Draft edit' });

    const subDetailAfterDraftEdit = await h.workflowService.getSubmissionDetail(staff, created.submission.id);
    assert.equal(subDetailAfterDraftEdit.snapshotProject.style.styleName, 'Alpine Thermal Quarter-Zip');
    assert.equal(subDetailAfterDraftEdit.activeWorkingDraftRevision, null); // Staff NEVER sees working draft rev!

    // Staff can STILL download the frozen asset even though customer deleted the working asset!
    const frozenDownload = await h.workflowService.downloadFrozenAsset(
      staff,
      created.submission.id,
      created.frozenAssets[0].id,
    );
    assert.equal(Buffer.from(frozenDownload.bytes).toString('utf8'), sharedBytes.toString('utf8'));
  } finally {
    h.cleanup();
  }
});

test('Submitted reading copies keep the original sections and text when the draft changes', async () => {
  const h = createTempHarness();
  try {
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const otherCustomer = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const project = await h.store.createProject(customer, {
      styleCode: 'FICTIONAL-READING',
      styleName: 'Submitted fit & pattern',
      categoryId: 'tshirts_polos',
    });
    const config = createDefaultPdfConfigurationForPreset('measurement_grading_spec');
    config.sections = config.sections.filter((section) => section.sectionId === 'measurements');
    const { submission } = await h.workflowService.createSubmission(customer, project.id, {
      includeSubmissionPdf: false,
      pdfConfiguration: config,
      expectedRevision: project.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: 'test-reading-copy',
    });
    assert.equal(submission.submittedPdfAvailable, false);
    const original = await h.workflowService.downloadSubmittedReadingCopy(customer, submission.id);
    assert.match(original.fileName, /_Reading_copy\.html$/);
    assert.match(original.html, /Submitted fit &amp; pattern/);
    assert.match(original.html, /Measurement Specification Schedule/);
    assert.doesNotMatch(original.html, /Bill of Materials \(BOM\) Schedule|was rebuilt/);
    assert.match(original.html, /NOT FACTORY APPROVED/);
    await assert.rejects(
      h.workflowService.downloadSubmittedReadingCopy(otherCustomer, submission.id),
      AuthorizationError,
    );

    const draft = await h.store.getProjectById(customer, project.id);
    await h.store.updateProject(customer, {
      project: { ...draft, style: { ...draft.style, styleName: 'Unshared working draft' } },
      expectedUpdatedAt: draft.updatedAt,
      saveRevisionSnapshot: true,
    });
    const newer = createDefaultPdfConfigurationForPreset('materials_bom_schedule');
    await h.store.saveProjectPdfConfiguration(customer, project.id, newer);
    const fromStaff = await h.workflowService.downloadSubmittedReadingCopy(staff, submission.id);
    assert.deepEqual(fromStaff, original);
    assert.doesNotMatch(fromStaff.html, /Unshared working draft/);
  } finally {
    h.cleanup();
  }
});

test('Milestone 9 — 2. Review workflow, structured entity/drawing feedback, invalid transition rejection, resubmission, comparison & strict Factory Approval separation', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    // Create 1 submitted project and 1 unsubmitted private draft
    const privateDraft = await h.store.createProject(custA, {
      styleCode: 'M9-PRIVATE-DRAFT',
      styleName: 'Top Secret Unsubmitted Prototype',
      categoryId: 'tshirts_polos',
    });

    const project = await h.store.createProject(custA, {
      styleCode: 'M9-REV-100',
      styleName: 'AeroTrack Wind Shell',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'cm',
    });

    // Ensure at least 1 POM, 1 BOM, 1 Construction op exist
    const loaded = await h.store.getProjectById(custA, project.id);
    assert.ok(loaded.pointsOfMeasure.length > 0);
    const firstPom = loaded.pointsOfMeasure[0];
    const firstBom = loaded.bomEntries[0];
    const firstDrawing = loaded.drawings[0];

    const sub1 = await h.workflowService.createSubmission(custA, project.id, {
      customerNotes: 'Round 1 submission for RUN APPAREL review.',
      confirmedByUser: true,
    });

    // Staff Review Queue lists submitted project ONLY, never privateDraft
    const queue = await h.workflowService.listStaffReviewQueue(staff, { state: 'all' });
    assert.equal(
      queue.items.some((i) => i.projectId === project.id),
      true,
    );
    assert.equal(
      queue.items.some((i) => i.projectId === privateDraft.id),
      false,
    );

    // Staff starts technical review
    const started = await h.workflowService.startTechnicalReview(staff, sub1.submission.id, {
      expectedStateVersion: sub1.submission.stateVersion,
    });
    assert.equal(started.submission.submissionState, 'in_technical_review');
    assert.equal(started.submission.assignedReviewerUserId, staff.userId);

    // Customer cannot withdraw once `in_technical_review` (server-side state machine rejection!)
    await assert.rejects(
      () =>
        h.workflowService.withdrawSubmission(custA, sub1.submission.id, {
          reason: 'Trying to withdraw after review started',
        }),
      InvalidWorkflowTransitionError,
    );

    // Staff adds structured feedback linked to POM + Drawing coordinates (without mutating frozen drawing geometry)
    const drawingBeforeHash = crypto.createHash('sha256').update(JSON.stringify(loaded.drawings)).digest('hex');

    const measurementNote = {
      idempotencyKey: crypto.randomUUID(),
      category: 'measurement_clarification' as const,
      priority: 'high' as const,
      sectionId: 'measurements' as const,
      entityType: 'pom' as const,
      entityId: firstPom.id,
      entityCodeOrLabel: `${firstPom.pomCode} — ${firstPom.name}`,
      description: 'Base size measurement appears 2.0 cm narrow for athletic outerwear fit.',
      requestedCorrection: 'Increase base measurement by +2.0 cm and confirm tolerance.',
    };
    const [fbPom, retriedNote] = await Promise.all([
      h.workflowService.createFeedbackItem(staff, sub1.submission.id, measurementNote),
      h.workflowService.createFeedbackItem(staff, sub1.submission.id, measurementNote),
    ]);
    assert.equal(retriedNote.id, fbPom.id);

    const fbDrawing = await h.workflowService.createFeedbackItem(staff, sub1.submission.id, {
      category: 'drawing_discrepancy',
      priority: 'normal',
      sectionId: 'drawings',
      entityType: 'drawing',
      entityId: firstDrawing.id,
      entityCodeOrLabel: `${firstDrawing.title} (front)`,
      drawingRef: {
        drawingId: firstDrawing.id,
        drawingTitle: firstDrawing.title,
        viewType: firstDrawing.viewType,
        pointX: 240,
        pointY: 185,
        markerNote: 'Check storm flap seam allowance callout',
      },
      description: 'Storm flap topstitch line needs explicit stitch gauge callout.',
    });

    // Verify frozen drawing geometry was NOT mutated
    const detailAfterFeedback = await h.workflowService.getSubmissionDetail(staff, sub1.submission.id);
    const drawingAfterHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(detailAfterFeedback.snapshotProject.drawings))
      .digest('hex');
    assert.equal(drawingAfterHash, drawingBeforeHash);
    assert.equal(detailAfterFeedback.feedbackItems.length, 2);

    // Customer cannot impersonate staff reviewer to record a decision or verify feedback
    await assert.rejects(
      () =>
        h.workflowService.recordReviewDecision(custA, sub1.submission.id, {
          decision: 'staff_accepted',
          rationale: 'Customer trying to self-accept',
          associatedFeedbackIds: [],
        }),
      AuthorizationError,
    );
    await assert.rejects(
      () =>
        h.workflowService.verifyFeedbackItem(custA, sub1.submission.id, fbPom.id, {
          reviewerVerificationStatus: 'verified_resolved',
          note: 'Unauthorized customer attempt',
        }),
      AuthorizationError,
    );

    // Staff records Revision Requested decision
    const revReq = await h.workflowService.recordReviewDecision(staff, sub1.submission.id, {
      decision: 'revision_requested',
      rationale: 'Please update POM measurement and add storm flap stitch callout.',
      associatedFeedbackIds: [fbPom.id, fbDrawing.id],
      expectedStateVersion: started.submission.stateVersion,
    });
    assert.equal(revReq.submission.submissionState, 'revision_requested');
    assert.equal(revReq.submission.factoryApprovalStatus, 'not_approved');

    // Customer responds to feedback -> cannot self-verify
    const response = {
      idempotencyKey: crypto.randomUUID(),
      responseText: 'Increased base measurement by +2.0 cm in Rev 2 working draft.',
      customerResponseStatus: 'addressed_by_customer' as const,
    };
    const [responded, retriedResponse] = await Promise.all([
      h.workflowService.respondToFeedbackItem(custA, sub1.submission.id, fbPom.id, response),
      h.workflowService.respondToFeedbackItem(custA, sub1.submission.id, fbPom.id, response),
    ]);
    assert.equal(responded.resolutionHistory.filter((entry) => entry.action === 'customer_responded').length, 1);
    assert.deepEqual(retriedResponse.resolutionHistory, responded.resolutionHistory);
    assert.equal(responded.customerResponseStatus, 'addressed_by_customer');
    assert.equal(responded.reviewerVerificationStatus, 'unverified');
    assert.equal(responded.status, 'customer_addressed');

    // Customer edits working draft: updates POM value, switches measurementUnit to 'in' (triggers unit mismatch warning in diff!), and deletes firstBom to test stale link detection
    const currentLive = await h.store.getProjectById(custA, project.id);
    const updatedPoms = currentLive.pointsOfMeasure.map((p) =>
      p.id === firstPom.id
        ? {
            ...p,
            unit: 'in' as const,
            baseSizeValue: createUserTraceableNumber((p.baseSizeValue.value ?? 50) + 2, custA.userId),
            gradingFormula: 'S=-1.0, M=0, L=+1.5',
          }
        : p,
    );
    const updatedLive = await h.store.updateProject(custA, {
      project: {
        ...currentLive,
        baseMeasurementUnit: 'in',
        pointsOfMeasure: updatedPoms,
        bomEntries: currentLive.bomEntries.filter((b) => b.id !== firstBom?.id),
        materials: [
          ...(currentLive.materials ?? []),
          {
            id: 'mat_m9_new_01',
            materialCode: 'MAT-M9',
            materialName: 'Ripstop Wind Shell 65gsm',
            materialType: 'woven_fabric' as const,
            knitOrWoven: 'woven' as const,
            structureDescription: 'Micro-ripstop',
            compositionFibers: [{ fiberName: 'Recycled Nylon', percentage: 100 }],
            compositionSummary: createUserTraceableString('100% Recycled Nylon', custA.userId),
            weightSpec: createUserTraceableNumber(65, custA.userId),
            weightUnit: 'gsm' as const,
            fullWidth: createUserTraceableNumber(150, custA.userId),
            usableWidth: createUserTraceableNumber(146, custA.userId),
            widthUnit: 'cm' as const,
            colorOrShadeNote: 'Slate',
            finishTreatment: 'C0 DWR',
            coatingOrLamination: '',
            stretchProperties: '',
            shrinkageRequirement: createUserTraceableString('<= 2%', custA.userId),
            performanceProperties: 'Wind resistant',
            placementUsage: 'Outer Shell',
            supplierRef: 'Nordic Mills',
            supplierMaterialCode: 'NM-65-RS',
            approvedAlternatives: [],
            testingRequirements: '',
            supportingAssetIds: [],
            verificationStatus: 'unverified' as const,
            notes: '',
          },
        ],
      },
      saveRevisionSnapshot: true,
      revisionNotes: 'Rev 2 addressing RUN APPAREL technical feedback',
    });

    // Test stale feedback target detection if a BOM item was removed
    if (firstBom) {
      const staleBomFeedback = await h.workflowService.createFeedbackItem(staff, sub1.submission.id, {
        category: 'bom_material_clarification',
        priority: 'normal',
        sectionId: 'bom',
        entityType: 'bom',
        entityId: firstBom.id,
        entityCodeOrLabel: firstBom.partCode,
        description: 'Confirm zipper finish on removed BOM row.',
      });
      const freshness = evaluateFeedbackTargetFreshness(
        staleBomFeedback,
        detailAfterFeedback.snapshotProject,
        updatedLive,
      );
      assert.equal(freshness.status, 'stale_missing_in_draft');
    }

    // Customer submits Submission #2 (Rev 2) -> supersedes Submission #1
    const sub2 = await h.workflowService.createSubmission(custA, project.id, {
      customerNotes: 'Rev 2 resubmission addressing all feedback items.',
      confirmedByUser: true,
    });
    assert.equal(sub2.submission.submissionSequence, 2);
    assert.equal(sub2.submission.submittedRevision, 2);
    assert.equal(sub2.submission.previousSubmissionId, sub1.submission.id);
    assert.deepEqual(sub2.supersededSubmissionIds, [sub1.submission.id]);

    // Verify Submission #1 is now superseded AND original snapshot + PDF hash are 100% untouched
    const sub1AfterSub2 = await h.workflowService.getSubmissionDetail(staff, sub1.submission.id);
    assert.equal(sub1AfterSub2.submission.submissionState, 'superseded');
    assert.equal(sub1AfterSub2.submission.supersededBySubmissionId, sub2.submission.id);
    assert.equal(sub1AfterSub2.submission.submittedPdfSha256Hex, sub1.submission.submittedPdfSha256Hex);

    // Deterministic 14-domain comparison between Sub #1 and Sub #2
    const diff = await h.workflowService.compareSubmissions(staff, sub1.submission.id, sub2.submission.id);
    assert.ok(diff.summaryCounts.totalChanges > 0);
    assert.equal(diff.isIdenticalTechnicalContent, false);
    assert.equal(
      diff.changes.some((e) => Boolean(e.unitMismatchWarning)),
      true,
      'Expected explicit unit mismatch warning (cm -> in)',
    );
    assert.equal(
      diff.changes.some((e) => e.section === 'pom_values'),
      true,
    );
    assert.equal(
      diff.changes.some((e) => e.section === 'size_grading'),
      true,
    );
    assert.equal(
      diff.changes.some((e) => e.section === 'materials'),
      true,
    );

    // Unchanged resubmission warning check (compare sub2 against itself)
    const sameDiff = await h.workflowService.compareSubmissions(staff, sub2.submission.id, sub2.submission.id);
    assert.equal(sameDiff.isIdenticalTechnicalContent, true);
    assert.ok(sameDiff.unchangedWarning);
    assert.equal(sameDiff.summaryCounts.totalChanges, 0);

    // Staff verifies feedback item resolved & marks Sub #2 as Staff Accepted
    const verifiedFb = await h.workflowService.verifyFeedbackItem(staff, sub1.submission.id, fbPom.id, {
      reviewerVerificationStatus: 'verified_resolved',
      note: 'Confirmed +2.0 cm adjustment in Rev 2.',
    });
    assert.equal(verifiedFb.reviewerVerificationStatus, 'verified_resolved');
    assert.equal(verifiedFb.status, 'reviewer_verified');

    const accepted = await h.workflowService.recordReviewDecision(staff, sub2.submission.id, {
      decision: 'staff_accepted',
      rationale: 'Technical specification accepted for first proto sampling.',
      associatedFeedbackIds: [],
      expectedStateVersion: sub2.submission.stateVersion,
    });
    assert.equal(accepted.submission.submissionState, 'staff_accepted');
    // CRITICAL APPROVAL BOUNDARY: Staff Accepted NEVER confers Factory Approved!
    assert.equal(accepted.submission.factoryApprovalStatus, 'not_approved');

    // Original submitted PDF SHA-256 on Sub #2 is NEVER mutated by Staff Accepted decision
    const sub2OriginalPdf = await h.workflowService.downloadSubmittedPdf(staff, sub2.submission.id);
    assert.equal(sub2OriginalPdf.sha256Hex, sub2.submission.submittedPdfSha256Hex);

    // Separate Review Summary PDF generates cleanly without mutating original PDF
    const reviewSummaryPdf = await h.workflowService.generateReviewSummaryPdf(staff, sub2.submission.id);
    assert.notEqual(reviewSummaryPdf.sha256Hex, sub2OriginalPdf.sha256Hex);
    const summaryPdfCheck = await verifyGeneratedPdfBuffer(reviewSummaryPdf.pdfBytes);
    assert.equal(summaryPdfCheck.isValidPdf, true);
    assert.equal(summaryPdfCheck.pageCount, 1);
    assert.equal(summaryPdfCheck.fullExtractedText.match(/Page 1 of 1/g)?.length, 1);
    assert.equal(summaryPdfCheck.fullExtractedText.match(/REVIEW RECORD ONLY/g)?.length, 1);

    // A long review must retain one notice and one page number on every page.
    const reviewedDetail = await h.workflowService.getSubmissionDetail(staff, sub1.submission.id);
    const longReviewService = new SubmissionWorkflowService(h.store, h.r2Driver, h.accountService);
    longReviewService.getSubmissionDetail = async () => ({
      ...reviewedDetail,
      feedbackItems: Array.from({ length: 45 }, (_, index) => ({
        ...reviewedDetail.feedbackItems[0],
        description: `Sample long review finding ${index + 1}. Recheck this measurement on the next fitting sample.`,
      })),
    });
    const longReviewPdf = await longReviewService.generateReviewSummaryPdf(staff, sub1.submission.id);
    const longReviewCheck = await verifyGeneratedPdfBuffer(longReviewPdf.pdfBytes);
    assert.equal(longReviewCheck.isValidPdf, true);
    assert.ok(longReviewCheck.pageCount > 1);
    const pageTexts = longReviewCheck.fullExtractedText.split(/\n--- PAGE \d+ ---\n/).slice(1);
    pageTexts.forEach((pageText, index) => {
      assert.equal(pageText.split(`Page ${index + 1} of ${pageTexts.length}`).length - 1, 1);
      assert.equal(pageText.match(/REVIEW RECORD ONLY/g)?.length, 1);
    });

    // Verify Milestone 8 PDF engine honors Staff Accepted != Factory Approved boundary
    const sub2Detail = await h.workflowService.getSubmissionDetail(staff, sub2.submission.id);
    const capturedPdfSource = captureConsistentExportSource({
      project: sub2Detail.snapshotProject,
      revisions: [],
      submissions: [
        {
          id: sub2.submission.id,
          projectId: project.id,
          submittedRevision: 2,
          submittedByUserId: custA.userId,
          submittedByName: custA.displayName,
          submittedAt: sub2.submission.submittedAt,
          customerNotes: sub2.submission.customerNotes,
          reviewStatus: 'accepted',
          immutablePayloadJson: JSON.stringify(sub2Detail.snapshotProject),
          feedbackEntries: [],
        },
      ],
      sourceType: 'submitted_snapshot',
      sourceReferenceId: sub2.submission.id,
      explicitSubmissionState: 'staff_accepted',
      explicitFactoryApprovalStatus: 'not_approved',
    });
    assert.equal(capturedPdfSource.documentStatusLabel, 'Staff Accepted');
    assert.equal(capturedPdfSource.isDraftOrUnapproved, true);
    const pdfLayout = buildTypedDocumentLayoutModel(
      capturedPdfSource,
      createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack'),
      staff.displayName,
    );
    assert.equal(pdfLayout.effectiveWatermarkText, 'STAFF ACCEPTED — NOT FACTORY APPROVED');

    // Invalid transition: cannot record revision_requested after staff_accepted
    await assert.rejects(
      () =>
        h.workflowService.recordReviewDecision(staff, sub2.submission.id, {
          decision: 'revision_requested',
          rationale: 'Cannot revert accepted submission directly',
          associatedFeedbackIds: [],
        }),
      InvalidWorkflowTransitionError,
    );

    // Staff can archive terminal staff_accepted submission (retains immutable records)
    const archived = await h.workflowService.archiveSubmission(staff, sub2.submission.id, {
      note: 'Archived after proto handoff',
      expectedStateVersion: accepted.submission.stateVersion,
    });
    assert.equal(archived.submissionState, 'archived');
    assert.equal(archived.retentionPolicyState, 'archived_retained');
  } finally {
    h.cleanup();
  }
});

test('Milestone 9 — 3. Security, Multi-Tenant Isolation, Real Session Cookie + CSRF, Private Headers & Revoked Session Enforcement', async () => {
  const h = createTempHarness();
  const srv = await startServer(h.app);
  try {
    // Bootstrap Admin + Create Customer A, Customer B, Staff real accounts via invitation flow
    const bootRes = await fetch(`${srv.baseUrl}/api/v1/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bootstrapSecret: 'm9-bootstrap-secret-token-2026',
        email: 'admin-m9@wear-run.example',
        displayName: 'Admin M9',
        password: 'AdminPassword1234',
      }),
    });
    assert.equal(bootRes.status, 201);
    const adminCookie = bootRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const adminData = (await bootRes.json()) as { csrfToken: string };
    assert.ok(adminCookie.startsWith(`${SESSION_COOKIE_NAME}=`));

    async function provisionAccount(
      email: string,
      role: 'customer' | 'staff',
      orgId: string,
      orgName: string,
      displayName: string,
    ) {
      const invRes = await fetch(`${srv.baseUrl}/api/v1/auth/invitations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: adminCookie,
          'x-csrf-token': adminData.csrfToken,
        },
        body: JSON.stringify({
          email,
          role,
          organizationId: orgId,
          organizationName: orgName,
        }),
      });
      assert.equal(invRes.status, 201);
      const outboxRes = await fetch(`${srv.baseUrl}/api/v1/auth/dev-outbox`, {
        headers: { Cookie: adminCookie },
      });
      const outbox = (await outboxRes.json()) as {
        messages: Array<{ recipientEmail: string; actionTokenPreviewOnly: string }>;
      };
      const inviteEmail = outbox.messages.find((e) => e.recipientEmail === email);
      assert.ok(inviteEmail?.actionTokenPreviewOnly);

      const acceptRes = await fetch(`${srv.baseUrl}/api/v1/auth/invitations/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: inviteEmail.actionTokenPreviewOnly,
          displayName,
          password: 'SecurePassword2026',
        }),
      });
      assert.equal(acceptRes.status, 201);
      const cookie = acceptRes.headers.get('set-cookie')?.split(';')[0] ?? '';
      const body = (await acceptRes.json()) as { csrfToken: string; user: { id: string } };
      return { cookie, csrfToken: body.csrfToken, userId: body.user.id };
    }

    const custA = await provisionAccount(
      'cust-a@alpha-m9.example',
      'customer',
      'org_m9_alpha',
      'Alpha Athletics M9',
      'Customer A',
    );
    const custB = await provisionAccount(
      'cust-b@beta-m9.example',
      'customer',
      'org_m9_beta',
      'Beta Running M9',
      'Customer B',
    );
    const staff = await provisionAccount(
      'staff-m9@wear-run.example',
      'staff',
      'org_run_apparel_internal',
      'RUN APPAREL Technical Dev',
      'Reviewer M9',
    );

    // Customer A creates project & submits via HTTP with CSRF token
    const createPrjRes = await fetch(`${srv.baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: custA.cookie,
        'x-csrf-token': custA.csrfToken,
      },
      body: JSON.stringify({
        styleCode: 'SEC-M9-01',
        styleName: 'Isolated Security Tank',
        categoryId: 'tshirts_polos',
      }),
    });
    assert.equal(createPrjRes.status, 201);
    const { project } = (await createPrjRes.json()) as { project: { id: string } };

    // Missing CSRF token on state-changing submission route -> 403 CSRF_INVALID
    const missingCsrfRes = await fetch(`${srv.baseUrl}/api/v1/projects/${project.id}/submissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: custA.cookie },
      body: JSON.stringify({ confirmedByUser: true }),
    });
    assert.equal(missingCsrfRes.status, 403);

    // Valid submission with CSRF -> 201
    const submitRes = await fetch(`${srv.baseUrl}/api/v1/projects/${project.id}/submissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: custA.cookie,
        'x-csrf-token': custA.csrfToken,
      },
      body: JSON.stringify({
        customerNotes: 'Security isolation test submission',
        confirmedByUser: true,
      }),
    });
    assert.equal(submitRes.status, 201);
    const { submission } = (await submitRes.json()) as { submission: { id: string } };

    // Customer B is strictly denied on Customer A's submissions, detail, PDF, review queue, and notifications
    const custBListRes = await fetch(`${srv.baseUrl}/api/v1/projects/${project.id}/submissions`, {
      headers: { Cookie: custB.cookie },
    });
    assert.equal(custBListRes.status, 403);

    const custBDetailRes = await fetch(`${srv.baseUrl}/api/v1/submissions/${submission.id}`, {
      headers: { Cookie: custB.cookie },
    });
    assert.equal(custBDetailRes.status, 403);

    const custBPdfRes = await fetch(`${srv.baseUrl}/api/v1/submissions/${submission.id}/pdf`, {
      headers: { Cookie: custB.cookie },
    });
    assert.equal(custBPdfRes.status, 403);

    const custBQueueRes = await fetch(`${srv.baseUrl}/api/v1/review-queue`, {
      headers: { Cookie: custB.cookie },
    });
    assert.equal(custBQueueRes.status, 403);

    // Staff receives notification; Customer B receives ZERO notifications for Customer A
    const staffNotifsRes = await fetch(`${srv.baseUrl}/api/v1/notifications`, {
      headers: { Cookie: staff.cookie },
    });
    assert.equal(staffNotifsRes.status, 200);
    const staffNotifs = (await staffNotifsRes.json()) as {
      notifications: Array<{ submissionId: string }>;
      unreadCount: number;
    };
    assert.equal(
      staffNotifs.notifications.some((n) => n.submissionId === submission.id),
      true,
    );

    const custBNotifsRes = await fetch(`${srv.baseUrl}/api/v1/notifications`, {
      headers: { Cookie: custB.cookie },
    });
    const custBNotifs = (await custBNotifsRes.json()) as {
      notifications: Array<{ submissionId: string }>;
    };
    assert.equal(custBNotifs.notifications.length, 0);

    // Authorized PDF download enforces private, no-store & nosniff headers
    const staffPdfRes = await fetch(`${srv.baseUrl}/api/v1/submissions/${submission.id}/pdf`, {
      headers: { Cookie: staff.cookie },
    });
    assert.equal(staffPdfRes.status, 200);
    assert.equal(staffPdfRes.headers.get('cache-control'), 'private, no-store, max-age=0');
    assert.equal(staffPdfRes.headers.get('x-content-type-options'), 'nosniff');

    // Unauthenticated PDF download rejected with 401
    const unauthPdfRes = await fetch(`${srv.baseUrl}/api/v1/submissions/${submission.id}/pdf`);
    assert.equal(unauthPdfRes.status, 401);

    // Revoke Customer A session via logout -> immediately rejected with 401
    const logoutRes = await fetch(`${srv.baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Cookie: custA.cookie, 'x-csrf-token': custA.csrfToken },
    });
    assert.equal(logoutRes.status, 200);
    const afterLogoutRes = await fetch(`${srv.baseUrl}/api/v1/submissions/${submission.id}`, {
      headers: { Cookie: custA.cookie },
    });
    assert.equal(afterLogoutRes.status, 401);
  } finally {
    await srv.close();
    h.cleanup();
  }
});

test('Alert history pages reuse the same order and read flags belong to the reader', async () => {
  const h = createTempHarness();
  const reader = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const teammate = { ...reader, userId: 'fictional-alert-teammate' };
  const otherWorkspace = DEV_FIXTURE_IDENTITIES.customer_beta;
  const service = h.workflowService;
  try {
    for (const [id, read, user] of [
      ['alert-a', 1, null],
      ['alert-b', 0, null],
      ['alert-c', 0, null],
      ['alert-d', 0, teammate.userId],
    ] as const) {
      await h.store.driver
        .prepare(
          `INSERT INTO workflow_notifications (id, recipient_organization_id, recipient_user_id,
         event_type, project_id, submission_id, title, message, action_url, is_read, created_at)
         VALUES (?, ?, ?, 'staff_feedback_added', 'fictional-pack', 'fictional-submission',
          'Fictional alert', 'Fictional message', '/', ?, '2026-07-18T12:00:00.000Z')`,
        )
        .bind(id, reader.organizationId, user, read)
        .run();
    }

    const newer = await service.listNotifications(reader, { limit: 2 });
    assert.deepEqual(
      newer.notifications.map((alert) => alert.id),
      ['alert-c', 'alert-b'],
    );
    assert.ok(newer.nextBefore);
    const older = await service.listNotifications(reader, { limit: 2, before: newer.nextBefore });
    assert.deepEqual(
      older.notifications.map((alert) => [alert.id, alert.isRead]),
      [['alert-a', true]],
    );
    assert.equal(older.nextBefore, null);
    assert.equal(
      (await service.listNotifications(otherWorkspace, { before: newer.nextBefore })).notifications.length,
      0,
    );
    await assert.rejects(service.markNotificationRead(reader, 'alert-d'), NotFoundError);
    assert.equal(await service.markNotificationRead(reader, 'alert-c'), 1);
    assert.equal(await service.markNotificationRead(reader, 'alert-c'), 1);
    assert.deepEqual(await service.markAllNotificationsRead(reader), { updatedCount: 1, unreadCount: 0 });
    const teammateFeed = await service.listNotifications(teammate, { unreadOnly: true });
    assert.deepEqual(
      teammateFeed.notifications.map((alert) => alert.id),
      ['alert-d', 'alert-c', 'alert-b'],
    );
  } finally {
    h.cleanup();
  }
});

test('Audit search pages preserve timestamp ties and workspace scope', async () => {
  const h = createTempHarness();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const other = DEV_FIXTURE_IDENTITIES.customer_beta;
  try {
    for (const [id, organization, summary] of [
      ['activity-1', customer.organizationId, 'Color approval first sample'],
      ['activity-2', customer.organizationId, 'Color approval second sample'],
      ['activity-3', customer.organizationId, 'Size check'],
      ['activity-4', other.organizationId, 'Color approval other workspace'],
    ]) {
      await h.store.driver
        .prepare(
          `INSERT INTO audit_events (id, timestamp, organization_id, actor_user_id, actor_role,
          action, summary) VALUES (?, '2026-06-01T12:00:00.000Z', ?, 'test-user', 'customer', 'project.updated', ?)`,
        )
        .bind(id, organization, summary)
        .run();
    }
    const first = await h.store.listEventPage(customer, { search: 'Color approval', limit: 1 });
    assert.deepEqual(
      first.events.map((event) => event.id),
      ['activity-2'],
    );
    assert.ok(first.nextBefore);
    const second = await h.store.listEventPage(customer, {
      search: 'Color approval',
      limit: 1,
      before: first.nextBefore,
    });
    assert.deepEqual(
      second.events.map((event) => event.id),
      ['activity-1'],
    );
    assert.equal(second.nextBefore, null);
    const admin = await h.store.listEventPage(DEV_FIXTURE_IDENTITIES.run_admin, { search: 'Color approval', limit: 5 });
    assert.deepEqual(
      admin.events.map((event) => event.id),
      ['activity-4', 'activity-2', 'activity-1'],
    );
  } finally {
    h.cleanup();
  }
});

test('Milestone 9 — 4. Reliability: rollback on PDF failure, rollback on asset stage failure, concurrent reviewer 409 conflict & non-blocking notification failure', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff1 = DEV_FIXTURE_IDENTITIES.run_staff;
    const staff2 = DEV_FIXTURE_IDENTITIES.run_admin;

    const project = await h.store.createProject(custA, {
      styleCode: 'REL-M9-01',
      styleName: 'Reliability Test Jacket',
      categoryId: 'jackets_outerwear',
    });

    await h.assetService.uploadProjectAsset(custA, {
      projectId: project.id,
      fileName: 'pattern_ref.txt',
      mimeType: 'text/plain',
      contentBase64OrUtf8: Buffer.from('PATTERN-DATA').toString('base64'),
      encoding: 'base64',
      isSubmissionShared: true,
    });

    // 1. Injected PDF failure -> zero partial DB rows & staged R2 objects cleaned up
    await assert.rejects(
      () =>
        h.workflowService.createSubmission(
          custA,
          project.id,
          { confirmedByUser: true, includeSubmissionPdf: true },
          { failPdfGeneration: true },
        ),
      /Simulated submission PDF generation failure/,
    );
    const subsAfterPdfFail = await h.workflowService.listProjectSubmissions(custA, project.id);
    assert.equal(subsAfterPdfFail.length, 0);

    // 2. Injected asset-stage failure -> zero partial DB rows
    await assert.rejects(
      () =>
        h.workflowService.createSubmission(custA, project.id, { confirmedByUser: true }, { failAfterAssetStage: true }),
      /Simulated failure after frozen asset preservation/,
    );
    const subsAfterAssetFail = await h.workflowService.listProjectSubmissions(custA, project.id);
    assert.equal(subsAfterAssetFail.length, 0);

    // 3. Notification delivery failure does NOT corrupt or roll back committed submission
    const committedWithNotifWarn = await h.workflowService.createSubmission(
      custA,
      project.id,
      { confirmedByUser: true },
      { failNotificationDelivery: true },
    );
    assert.equal(committedWithNotifWarn.submission.submissionSequence, 1);
    assert.ok(committedWithNotifWarn.notificationWarning?.includes('Simulated notification'));

    // 4. Concurrent reviewer conflict on stale stateVersion -> 409 OptimisticConcurrencyError
    const initialVersion = committedWithNotifWarn.submission.stateVersion;
    const r1 = await h.workflowService.startTechnicalReview(staff1, committedWithNotifWarn.submission.id, {
      expectedStateVersion: initialVersion,
    });
    assert.equal(r1.submission.stateVersion, initialVersion + 1);

    await assert.rejects(
      () =>
        h.workflowService.recordReviewDecision(staff2, committedWithNotifWarn.submission.id, {
          decision: 'staff_accepted',
          rationale: 'Stale reviewer trying to overwrite concurrent review state',
          associatedFeedbackIds: [],
          expectedStateVersion: initialVersion,
        }),
      OptimisticConcurrencyError,
    );
  } finally {
    h.cleanup();
  }
});

test('Submission comparison shows changes to measurement rules even when the saved amounts match', async () => {
  const h = createTempHarness();
  try {
    h.store.seedDevelopmentStarterIfEmpty();
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await h.store.getProjectById(actor, 'prj_dev_starter_01');
    const startingRow = {
      ...project.pointsOfMeasure[0],
      gradingMethod: 'formula' as const,
      gradingFormula: 'BASE',
      notes: 'Measure before pressing.',
      perSizeStepIncrements: { L: 1 },
      gradedValues: { L: createUserTraceableNumber(53, actor.userId) },
    };
    const missingRow = {
      ...project.pointsOfMeasure[1],
      baseSizeValue: { ...startingRow.baseSizeValue, value: null },
      toleranceMinus: { ...startingRow.toleranceMinus, value: null },
      tolerancePlus: { ...startingRow.tolerancePlus, value: null },
      gradedValues: {},
      stepIncrement: null,
    };
    const snapshot = (sequence: number, pointsOfMeasure: typeof project.pointsOfMeasure) => ({
      id: `sample-${sequence}`,
      submissionSequence: sequence,
      submittedRevision: sequence,
      project: { ...project, pointsOfMeasure },
      frozenAssets: [],
    });
    const baseSubmission = snapshot(1, [startingRow, missingRow]);
    const updated = {
      ...startingRow,
      gradingFormulaUnit: 'mm' as const,
      notes: 'Measure after pressing.',
      perSizeStepIncrements: { L: 2 },
      manualSizeOverrides: { L: true },
      precisionDecimals: 3,
      allowNegativeValues: true,
    };
    const diff = compareSubmissionSnapshots({
      baseSubmission,
      targetSubmission: snapshot(2, [updated, { ...missingRow, unit: 'mm' }]),
    });
    assert.equal(diff.isIdenticalTechnicalContent, false);
    assert.deepEqual(
      diff.changes.map((item) => [item.fieldPath, item.previousValue, item.currentValue]),
      [
        ['notes', 'Measure before pressing.', 'Measure after pressing.'],
        ['precisionDecimals', 2, 3],
        ['allowNegativeValues', 'Not allowed', 'Allowed'],
        ['gradingFormulaUnit', 'cm', 'mm'],
        ['perSizeStepIncrements.L', 1, 2],
        ['manualSizeOverrides.L', 'Follows grading rule', 'Fixed value'],
        ['unit', 'cm', 'mm'],
      ],
    );
    assert.equal(diff.changes.find((entry) => entry.fieldPath === 'perSizeStepIncrements.L')?.currentUnit, 'cm');
    const explicitDefaults = compareSubmissionSnapshots({
      baseSubmission,
      targetSubmission: snapshot(2, [
        {
          ...startingRow,
          gradingFormulaUnit: 'cm',
          precisionDecimals: 2,
          allowNegativeValues: false,
          manualSizeOverrides: { L: false },
        },
        missingRow,
      ]),
    });
    assert.equal(explicitDefaults.summaryCounts.totalChanges, 0);
  } finally {
    h.cleanup();
  }
});

test('Changing amounts by size preserves part details and appears in review comparisons', async () => {
  const h = createTempHarness();
  try {
    h.store.seedDevelopmentStarterIfEmpty();
    const project = await h.store.getProjectById(DEV_FIXTURE_IDENTITIES.customer_alpha, 'prj_dev_starter_01');
    const [small, medium, large] = project.sizeSystem.sizes;
    const part = {
      ...project.bomEntries[0],
      verificationStatus: 'customer_checked' as const,
      sizeVariants: {
        [small.code]: { sizeCode: small.code, quantityOverride: 3, partCodeOverride: 'SIZE-TRIM' },
        [large.code]: { sizeCode: large.code, quantityOverride: 4, dimensionOrLengthSpec: 'Separate length note' },
      },
    };
    const updated = updatePartSizeAmounts(part, [
      { sizeCode: small.code, amount: 4.25 },
      { sizeCode: medium.code, amount: 0 },
      { sizeCode: large.code, amount: null },
    ]);
    assert.equal(updated.verificationStatus, 'unverified');
    assert.equal(updated.consumptionPerUnit, part.consumptionPerUnit);
    assert.equal(updated.sizeVariants?.[small.code]?.partCodeOverride, 'SIZE-TRIM');
    assert.equal(updated.sizeVariants?.[large.code]?.dimensionOrLengthSpec, 'Separate length note');
    assert.equal(updatePartSizeAmounts(updated, [{ sizeCode: medium.code, amount: 0 }]), updated);
    const report = compareSubmissionSnapshots({
      baseSubmission: {
        id: 'before',
        submissionSequence: 1,
        submittedRevision: 1,
        project: { ...project, bomEntries: [part] },
        frozenAssets: [],
      },
      targetSubmission: {
        id: 'after',
        submissionSequence: 2,
        submittedRevision: 2,
        project: { ...project, bomEntries: [updated] },
        frozenAssets: [],
      },
    });
    assert.deepEqual(
      report.changes.map((change) => [change.fieldPath, change.previousValue, change.currentValue]),
      [
        [`quantityBySize.${small.code}`, 3, 4.25],
        [`quantityBySize.${medium.code}`, null, 0],
        [`quantityBySize.${large.code}`, 4, null],
      ],
    );
  } finally {
    h.cleanup();
  }
});

test('Milestone 9 — 5. Performance Benchmark: 200+ submissions, multi-org queue pagination, 210-POM snapshot detail, comparison & memory', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custB = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    // Seed large project with 210 POMs
    const largeProject = await h.store.createProject(custA, {
      styleCode: 'PERF-210',
      styleName: 'High-Density Performance Tech Pack',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'cm',
    });
    const loadedLarge = await h.store.getProjectById(custA, largeProject.id);
    const extraPoms = Array.from({ length: 210 }, (_, i) => ({
      id: `pom_bench_${i + 1}`,
      pomCode: `BM-${String(i + 1).padStart(3, '0')}`,
      name: `Benchmark Measurement Point ${i + 1}`,
      measurementMethod: 'Measure flat edge-to-edge on table',
      dimensionType: 'finished_garment' as const,
      unit: 'cm' as const,
      toleranceMinus: createUserTraceableNumber(0.5, custA.userId),
      tolerancePlus: createUserTraceableNumber(0.5, custA.userId),
      gradingMethod: 'incremental' as const,
      stepIncrement: 1.0,
      baseSizeValue: createUserTraceableNumber(40 + (i % 35), custA.userId),
      gradedValues: {},
      linkedDrawingAnnotationIds: [],
      notes: '',
    }));
    await h.store.updateProject(custA, {
      project: {
        ...loadedLarge,
        pointsOfMeasure: [...loadedLarge.pointsOfMeasure, ...extraPoms],
      },
      saveRevisionSnapshot: true,
      revisionNotes: 'Loaded 210+ POMs for benchmark',
    });

    // Measure full submission generation (with PDF) on 210+ POM tech pack
    const tSub1Start = performance.now();
    const largeSub1 = await h.workflowService.createSubmission(custA, largeProject.id, {
      customerNotes: 'Benchmark Round 1 (210+ POMs)',
      confirmedByUser: true,
      includeSubmissionPdf: true,
    });
    const submissionGenMs = performance.now() - tSub1Start;

    // Modify 15 POMs & create Submission #2 for large comparison benchmark
    const live2 = await h.store.getProjectById(custA, largeProject.id);
    await h.store.updateProject(custA, {
      project: {
        ...live2,
        pointsOfMeasure: live2.pointsOfMeasure.map((p, idx) =>
          idx < 15
            ? {
                ...p,
                baseSizeValue: createUserTraceableNumber((p.baseSizeValue.value ?? 40) + 1.25, custA.userId),
              }
            : p,
        ),
      },
      saveRevisionSnapshot: true,
      revisionNotes: 'Benchmark Round 2',
    });
    const largeSub2 = await h.workflowService.createSubmission(custA, largeProject.id, {
      customerNotes: 'Benchmark Round 2 (210+ POMs)',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });

    // Fast-seed 205 additional submissions across 2 customer orgs directly for 207 total queue items
    const custBProject = await h.store.createProject(custB, {
      styleCode: 'PERF-BETA-01',
      styleName: 'Vertex Benchmark Short',
      categoryId: 'shorts_trousers_leggings',
    });
    const betaPayload = JSON.stringify(await h.store.getProjectById(custB, custBProject.id));
    const seedStmts = [];
    const baseTime = Date.now() - 250_000;
    for (let i = 1; i <= 205; i++) {
      const sid = `sub_bench_${i}`;
      const ts = new Date(baseTime + i * 1000).toISOString();
      const state = i % 5 === 0 ? 'staff_accepted' : i % 3 === 0 ? 'in_technical_review' : 'submitted_awaiting_review';
      seedStmts.push(
        h.store.driver
          .prepare(
            `INSERT INTO submissions (
              id, project_id, organization_id, submitted_revision, submitted_by_user_id, submitted_by_name,
              submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
            ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, 'pending_staff_review', ?, '[]')`,
          )
          .bind(
            sid,
            custBProject.id,
            custB.organizationId,
            custB.userId,
            custB.displayName,
            ts,
            `Seed #${i}`,
            betaPayload,
          ),
      );
      seedStmts.push(
        h.store.driver
          .prepare(
            `INSERT INTO submission_records_meta (
              submission_id, project_id, organization_id, submission_sequence,
              submission_state, factory_approval_status, title, snapshot_sha256_hex,
              drawings_sha256_hex, state_version, commit_stage, retention_policy_state, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'not_approved', ?, ?, ?, 1, 'committed', 'retained_immutable', ?)`,
          )
          .bind(sid, custBProject.id, custB.organizationId, i, state, `Seed #${i}`, 'a'.repeat(64), 'b'.repeat(64), ts),
      );
    }
    await h.store.driver.batch(seedStmts);

    // Measure operations
    const tQueueStart = performance.now();
    const queuePage = await h.workflowService.listStaffReviewQueue(staff, {
      state: 'all',
      page: 1,
      pageSize: 25,
      sortBy: 'priority_default',
    });
    const queueLoadMs = performance.now() - tQueueStart;
    assert.equal(queuePage.totalCount, 207);
    assert.equal(queuePage.items.length, 25);

    const tDetailStart = performance.now();
    const detail = await h.workflowService.getSubmissionDetail(staff, largeSub1.submission.id);
    const detailLoadMs = performance.now() - tDetailStart;
    assert.ok(detail.snapshotProject.pointsOfMeasure.length >= 210);

    const tPdfStart = performance.now();
    const pdfLoad = await h.workflowService.downloadSubmittedPdf(staff, largeSub1.submission.id);
    const pdfLoadMs = performance.now() - tPdfStart;
    assert.ok(pdfLoad.sizeBytes > 1000);

    const tCompareStart = performance.now();
    const comp = await h.workflowService.compareSubmissions(staff, largeSub1.submission.id, largeSub2.submission.id);
    const compareMs = performance.now() - tCompareStart;
    assert.ok(comp.summaryCounts.totalChanges >= 15);

    const tFbStart = performance.now();
    await h.workflowService.createFeedbackItem(staff, largeSub2.submission.id, {
      category: 'measurement_clarification',
      priority: 'normal',
      sectionId: 'measurements',
      entityType: 'pom',
      entityId: 'pom_bench_1',
      entityCodeOrLabel: 'BM-001',
      description: 'Benchmark feedback creation latency measurement.',
    });
    const feedbackCreateMs = performance.now() - tFbStart;

    const tStateStart = performance.now();
    await h.workflowService.startTechnicalReview(staff, largeSub2.submission.id, {
      expectedStateVersion: largeSub2.submission.stateVersion,
    });
    const stateTransitionMs = performance.now() - tStateStart;

    const mem = process.memoryUsage();
    console.log(
      '[M9_BENCHMARK]',
      JSON.stringify({
        totalQueueSubmissions: queuePage.totalCount,
        largeProjectPomCount: detail.snapshotProject.pointsOfMeasure.length,
        submissionGenWithPdfMs: Number(submissionGenMs.toFixed(1)),
        queuePagination207Ms: Number(queueLoadMs.toFixed(1)),
        detailLoad210PomsMs: Number(detailLoadMs.toFixed(1)),
        pdfDownloadVerifyMs: Number(pdfLoadMs.toFixed(1)),
        comparison210PomsMs: Number(compareMs.toFixed(1)),
        feedbackCreateMs: Number(feedbackCreateMs.toFixed(1)),
        stateTransitionMs: Number(stateTransitionMs.toFixed(1)),
        rssMb: Number((mem.rss / 1024 / 1024).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
      }),
    );

    // Sanity bounds so severe regressions are caught automatically
    assert.ok(queueLoadMs < 2000, `Queue load too slow: ${queueLoadMs}ms`);
    assert.ok(compareMs < 2000, `210-POM comparison too slow: ${compareMs}ms`);
  } finally {
    h.cleanup();
  }
});

test('Milestone 9 — 6. SQLite review queue regression: filters, 5-tier priority sort, legacy fallback, page clamping & snapshot style immutability', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custB = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    // 1. Real submission whose project style fields mutate afterwards (verifies denormalized snapshot columns)
    const projA = await h.store.createProject(custA, {
      styleCode: 'SNAP-ORIG-01',
      styleName: 'Original 100%_Snap Jacket',
      categoryId: 'jackets_outerwear',
    });
    const subReal = await h.workflowService.createSubmission(custA, projA.id, {
      customerNotes: 'Initial snapshot before live draft rename',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    const liveProjA = await h.store.getProjectById(custA, projA.id);
    await h.store.updateProject(custA, {
      project: {
        ...liveProjA,
        style: {
          ...liveProjA.style,
          styleCode: 'DRAFT-RENAMED-99',
          styleName: 'Mutated Draft Name',
          categoryId: 'tshirts_polos',
        },
      },
      saveRevisionSnapshot: false,
    });

    // 2. Second org project for multi-org and category coverage
    const projB = await h.store.createProject(custB, {
      styleCode: 'BETA-SHORT-02',
      styleName: 'Vertex Tempo Short',
      categoryId: 'shorts_trousers_leggings',
    });
    const projBPayload = JSON.stringify(await h.store.getProjectById(custB, projB.id));
    const projAPayload = JSON.stringify(liveProjA);

    const t0 = Date.UTC(2026, 4, 1, 10, 0, 0);
    const iso = (offsetMin: number) => new Date(t0 + offsetMin * 60_000).toISOString();

    // Seed rows covering all 5 priority tiers, assignments, and states
    const seededMetaRows: Array<{
      id: string;
      projectId: string;
      orgId: string;
      submittedBy: string;
      submittedByName: string;
      submittedAt: string;
      updatedAt: string;
      state: string;
      prevId: string | null;
      assigneeId: string | null;
      assigneeName: string | null;
      title: string;
      styleCode: string;
      styleName: string;
      categoryId: string;
      payload: string;
    }> = [
      {
        id: 'sub_t1_old',
        projectId: projB.id,
        orgId: custB.organizationId,
        submittedBy: custB.userId,
        submittedByName: 'Maya Chen',
        submittedAt: iso(10),
        updatedAt: iso(10),
        state: 'submitted_awaiting_review',
        prevId: 'sub_t5_superseded',
        assigneeId: null,
        assigneeName: null,
        title: 'Tier1 Old Resubmission',
        styleCode: 'BETA-SHORT-02',
        styleName: 'Vertex Tempo Short',
        categoryId: 'shorts_trousers_leggings',
        payload: projBPayload,
      },
      {
        id: 'sub_t1_new',
        projectId: projB.id,
        orgId: custB.organizationId,
        submittedBy: custB.userId,
        submittedByName: 'Maya Chen',
        submittedAt: iso(20),
        updatedAt: iso(20),
        state: 'submitted_awaiting_review',
        prevId: 'sub_t5_superseded',
        assigneeId: staff.userId,
        assigneeName: staff.displayName,
        title: 'Tier1 New Resubmission',
        styleCode: 'BETA-SHORT-02',
        styleName: 'Vertex Tempo Short',
        categoryId: 'shorts_trousers_leggings',
        payload: projBPayload,
      },
      {
        id: 'sub_t2_old',
        projectId: projA.id,
        orgId: custA.organizationId,
        submittedBy: custA.userId,
        submittedByName: 'Liam Novak',
        submittedAt: iso(5),
        updatedAt: iso(5),
        state: 'submitted_awaiting_review',
        prevId: null,
        assigneeId: null,
        assigneeName: null,
        title: '', // exercises default title fallback in search
        styleCode: 'ALPHA-TEE-01',
        styleName: 'Nord Air Tee',
        categoryId: 'tshirts_polos',
        payload: projAPayload,
      },
      {
        id: 'sub_t3_old_upd',
        projectId: projB.id,
        orgId: custB.organizationId,
        submittedBy: custB.userId,
        submittedByName: 'Maya Chen',
        submittedAt: iso(100),
        updatedAt: iso(12),
        state: 'in_technical_review',
        prevId: null,
        assigneeId: staff.userId,
        assigneeName: staff.displayName,
        title: 'Tier3 Older Updated',
        styleCode: 'BETA-SHORT-02',
        styleName: 'Vertex Tempo Short',
        categoryId: 'shorts_trousers_leggings',
        payload: projBPayload,
      },
      {
        id: 'sub_t3_new_upd',
        projectId: projA.id,
        orgId: custA.organizationId,
        submittedBy: custA.userId,
        submittedByName: 'Liam Novak',
        submittedAt: iso(1),
        updatedAt: iso(50),
        state: 'in_technical_review',
        prevId: null,
        assigneeId: 'usr_other_reviewer',
        assigneeName: 'Other Reviewer',
        title: 'Tier3 Newer Updated',
        styleCode: 'ALPHA-JKT-03',
        styleName: 'Nord Shell Jacket',
        categoryId: 'jackets_outerwear',
        payload: projAPayload,
      },
      {
        id: 'sub_t4_old_upd',
        projectId: projB.id,
        orgId: custB.organizationId,
        submittedBy: custB.userId,
        submittedByName: 'Maya Chen',
        submittedAt: iso(30),
        updatedAt: iso(35),
        state: 'revision_requested',
        prevId: null,
        assigneeId: staff.userId,
        assigneeName: staff.displayName,
        title: 'Tier4 Older Revision',
        styleCode: 'BETA-SHORT-02',
        styleName: 'Vertex Tempo Short',
        categoryId: 'shorts_trousers_leggings',
        payload: projBPayload,
      },
      {
        id: 'sub_t4_new_upd',
        projectId: projA.id,
        orgId: custA.organizationId,
        submittedBy: custA.userId,
        submittedByName: 'Liam Novak',
        submittedAt: iso(15),
        updatedAt: iso(90),
        state: 'revision_requested',
        prevId: null,
        assigneeId: null,
        assigneeName: null,
        title: 'Tier4 Newer Revision',
        styleCode: 'ALPHA-JKT-04',
        styleName: 'Nord Rain Parka',
        categoryId: 'jackets_outerwear',
        payload: projAPayload,
      },
      {
        id: 'sub_t5_superseded',
        projectId: projB.id,
        orgId: custB.organizationId,
        submittedBy: custB.userId,
        submittedByName: 'Maya Chen',
        submittedAt: iso(2),
        updatedAt: iso(2),
        state: 'superseded',
        prevId: null,
        assigneeId: null,
        assigneeName: null,
        title: 'Tier5 Superseded',
        styleCode: 'BETA-SHORT-02',
        styleName: 'Vertex Tempo Short',
        categoryId: 'shorts_trousers_leggings',
        payload: projBPayload,
      },
      {
        id: 'sub_t5_withdrawn',
        projectId: projA.id,
        orgId: custA.organizationId,
        submittedBy: custA.userId,
        submittedByName: 'Liam Novak',
        submittedAt: iso(60),
        updatedAt: iso(61),
        state: 'withdrawn',
        prevId: null,
        assigneeId: null,
        assigneeName: null,
        title: 'Tier5 Withdrawn',
        styleCode: 'ALPHA-TEE-02',
        styleName: 'Nord Mesh Singlet',
        categoryId: 'tshirts_polos',
        payload: projAPayload,
      },
      {
        id: 'sub_t5_archived',
        projectId: projB.id,
        orgId: custB.organizationId,
        submittedBy: custB.userId,
        submittedByName: 'Maya Chen',
        submittedAt: iso(80),
        updatedAt: iso(81),
        state: 'archived',
        prevId: null,
        assigneeId: null,
        assigneeName: null,
        title: 'Tier5 Archived',
        styleCode: 'BETA-SHORT-02',
        styleName: 'Vertex Tempo Short',
        categoryId: 'shorts_trousers_leggings',
        payload: projBPayload,
      },
    ];

    const stmts = [];
    for (let idx = 0; idx < seededMetaRows.length; idx++) {
      const r = seededMetaRows[idx];
      stmts.push(
        h.store.driver
          .prepare(
            `INSERT INTO submissions (
              id, project_id, organization_id, submitted_revision, submitted_by_user_id, submitted_by_name,
              submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'seed', 'pending_staff_review', ?, '[]')`,
          )
          .bind(r.id, r.projectId, r.orgId, idx + 2, r.submittedBy, r.submittedByName, r.submittedAt, r.payload),
      );
      stmts.push(
        h.store.driver
          .prepare(
            `INSERT INTO submission_records_meta (
              submission_id, project_id, organization_id, submission_sequence,
              submission_state, factory_approval_status, title, previous_submission_id,
              assigned_reviewer_user_id, assigned_reviewer_name,
              snapshot_sha256_hex, drawings_sha256_hex, state_version, commit_stage,
              retention_policy_state, updated_at, style_code, style_name, category_id
            ) VALUES (?, ?, ?, ?, ?, 'not_approved', ?, ?, ?, ?, ?, ?, 1, 'committed', 'retained_immutable', ?, ?, ?, ?)`,
          )
          .bind(
            r.id,
            r.projectId,
            r.orgId,
            idx + 2,
            r.state,
            r.title,
            r.prevId,
            r.assigneeId,
            r.assigneeName,
            'a'.repeat(64),
            'b'.repeat(64),
            r.updatedAt,
            r.styleCode,
            r.styleName,
            r.categoryId,
          ),
      );
    }

    // Seed 3 legacy submissions with NO submission_records_meta row (Requirement 6)
    const legacyRows: Array<{
      id: string;
      status: 'pending_staff_review' | 'accepted' | 'revision_requested';
      at: string;
    }> = [
      { id: 'sub_legacy_pending', status: 'pending_staff_review', at: iso(3) },
      { id: 'sub_legacy_accepted', status: 'accepted', at: iso(70) },
      { id: 'sub_legacy_revision', status: 'revision_requested', at: iso(45) },
    ];
    for (const lr of legacyRows) {
      stmts.push(
        h.store.driver
          .prepare(
            `INSERT INTO submissions (
              id, project_id, organization_id, submitted_revision, submitted_by_user_id, submitted_by_name,
              submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
            ) VALUES (?, ?, ?, 1, ?, 'Legacy Importer', ?, 'legacy', ?, ?, '[]')`,
          )
          .bind(lr.id, projB.id, custB.organizationId, custB.userId, lr.at, lr.status, projBPayload),
      );
    }

    // Seed child rows (frozen assets, feedback items, multiple review decisions) on sub_t1_old
    stmts.push(
      h.store.driver
        .prepare(
          `INSERT INTO submission_frozen_assets (
            id, submission_id, project_id, organization_id, source_asset_id, file_name, sanitized_name,
            mime_type, size_bytes, sha256_hex, immutable_r2_key, preserved_at
          ) VALUES
            ('fa_1', 'sub_t1_old', ?, ?, 'src_1', 'spec.pdf', 'spec.pdf', 'application/pdf', 100, 'c1', 'r2/fa_1', ?),
            ('fa_2', 'sub_t1_old', ?, ?, 'src_2', 'sketch.png', 'sketch.png', 'image/png', 200, 'c2', 'r2/fa_2', ?)`,
        )
        .bind(projB.id, custB.organizationId, iso(10), projB.id, custB.organizationId, iso(10)),
      h.store.driver
        .prepare(
          `INSERT INTO submission_feedback_items (
            id, submission_id, project_id, organization_id, submitted_revision, author_user_id, author_name, author_role,
            category, priority, section_id, description, status, created_at, updated_at
          ) VALUES
            ('fb_1', 'sub_t1_old', ?, ?, 2, ?, ?, 'run_staff', 'measurement_clarification', 'normal', 'measurements', 'Open item', 'open', ?, ?),
            ('fb_2', 'sub_t1_old', ?, ?, 2, ?, ?, 'run_staff', 'measurement_clarification', 'normal', 'measurements', 'Addressed item', 'customer_addressed', ?, ?),
            ('fb_3', 'sub_t1_old', ?, ?, 2, ?, ?, 'run_staff', 'measurement_clarification', 'normal', 'measurements', 'Resolved item', 'resolved', ?, ?)`,
        )
        .bind(
          projB.id,
          custB.organizationId,
          staff.userId,
          staff.displayName,
          iso(11),
          iso(11),
          projB.id,
          custB.organizationId,
          staff.userId,
          staff.displayName,
          iso(12),
          iso(12),
          projB.id,
          custB.organizationId,
          staff.userId,
          staff.displayName,
          iso(13),
          iso(13),
        ),
      h.store.driver
        .prepare(
          `INSERT INTO submission_review_decisions (
            id, submission_id, project_id, organization_id, reviewer_user_id, reviewer_name, reviewer_role,
            decision, from_state, to_state, rationale, created_at
          ) VALUES
            ('dec_old', 'sub_t1_old', ?, ?, ?, 'Earlier Reviewer', 'run_staff', 'start_review', 'submitted_awaiting_review', 'in_technical_review', 'Started', ?),
            ('dec_new', 'sub_t1_old', ?, ?, ?, 'Latest Reviewer', 'run_staff', 'request_revision', 'in_technical_review', 'revision_requested', 'Fix seam', ?)`,
        )
        .bind(
          projB.id,
          custB.organizationId,
          staff.userId,
          iso(11),
          projB.id,
          custB.organizationId,
          staff.userId,
          iso(15),
        ),
    );
    await h.store.driver.batch(stmts);

    // Fetch full baseline via priority_default with large pageSize
    const fullPage = await h.workflowService.listStaffReviewQueue(staff, {
      state: 'all',
      sortBy: 'priority_default',
      page: 1,
      pageSize: 100,
    });
    assert.equal(fullPage.totalCount, 14);
    assert.equal(fullPage.stateCounts.all, 14);
    assert.equal(fullPage.stateCounts.submitted_awaiting_review, 5); // subReal + sub_t1_old + sub_t1_new + sub_t2_old + sub_legacy_pending
    assert.equal(fullPage.stateCounts.in_technical_review, 2);
    assert.equal(fullPage.stateCounts.active_queue, 7);
    assert.equal(fullPage.stateCounts.revision_requested, 3); // 2 meta + sub_legacy_revision
    assert.equal(fullPage.stateCounts.staff_accepted, 1); // sub_legacy_accepted
    assert.equal(fullPage.stateCounts.superseded, 1);
    assert.equal(fullPage.stateCounts.withdrawn, 1);
    assert.equal(fullPage.stateCounts.archived, 1);
    assert.deepEqual(
      fullPage.organizations.map((o) => o.organizationId),
      [custA.organizationId, custB.organizationId],
    );

    // Verify snapshot immutability on subReal (style_code/style_name/category_id did NOT drift to DRAFT-RENAMED-99)
    const realItem = fullPage.items.find((i) => i.id === subReal.submission.id);
    assert.ok(realItem);
    assert.equal(realItem.styleCode, 'SNAP-ORIG-01');
    assert.equal(realItem.styleName, 'Original 100%_Snap Jacket');
    assert.equal(realItem.categoryId, 'jackets_outerwear');

    // Verify page-scoped child aggregates on sub_t1_old
    const t1OldItem = fullPage.items.find((i) => i.id === 'sub_t1_old');
    assert.ok(t1OldItem);
    assert.equal(t1OldItem.frozenAssetsCount, 2);
    assert.equal(t1OldItem.openFeedbackCount, 2);
    assert.equal(t1OldItem.totalFeedbackCount, 3);
    assert.equal(t1OldItem.latestDecisionType, 'request_revision');
    assert.equal(t1OldItem.latestDecisionAt, iso(15));
    assert.equal(t1OldItem.latestDecisionByName, 'Latest Reviewer');

    // Verify 5-tier priority ordering matches computeExplicitQueuePriority exactly
    const expectedPriorityIds = [...fullPage.items]
      .sort((a, b) => {
        const pa = computeExplicitQueuePriority(a);
        const pb = computeExplicitQueuePriority(b);
        if (pa.tier !== pb.tier) return pa.tier - pb.tier;
        return pa.sortTimestamp - pb.sortTimestamp;
      })
      .map((i) => i.id);
    assert.deepEqual(
      fullPage.items.map((i) => i.id),
      expectedPriorityIds,
    );

    // Verify submitted_desc, submitted_asc, updated_desc match JS reference sorting
    for (const sortBy of ['submitted_desc', 'submitted_asc', 'updated_desc'] as const) {
      const sorted = await h.workflowService.listStaffReviewQueue(staff, {
        state: 'all',
        sortBy,
        page: 1,
        pageSize: 100,
      });
      const expected = [...fullPage.items].sort((a, b) => {
        if (sortBy === 'submitted_desc') return Date.parse(b.submittedAt) - Date.parse(a.submittedAt);
        if (sortBy === 'submitted_asc') return Date.parse(a.submittedAt) - Date.parse(b.submittedAt);
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      });
      assert.deepEqual(
        sorted.items.map((i) => i.id),
        expected.map((i) => i.id),
        `Sort mismatch for ${sortBy}`,
      );
    }

    // Verify every state filter (including legacy fallback states)
    for (const state of [
      'active_queue',
      'submitted_awaiting_review',
      'in_technical_review',
      'revision_requested',
      'staff_accepted',
      'superseded',
      'withdrawn',
      'archived',
    ] as const) {
      const res = await h.workflowService.listStaffReviewQueue(staff, { state, page: 1, pageSize: 100 });
      const expectedIds = fullPage.items
        .filter((i) =>
          state === 'active_queue'
            ? i.submissionState === 'submitted_awaiting_review' || i.submissionState === 'in_technical_review'
            : i.submissionState === state,
        )
        .map((i) => i.id);
      assert.deepEqual(
        res.items.map((i) => i.id),
        expectedIds,
        `State filter mismatch for ${state}`,
      );
      // Global facets remain unchanged while filtered
      assert.equal(res.stateCounts.all, 14);
    }

    // Verify organizationId, categoryId, assignment filters
    const orgFiltered = await h.workflowService.listStaffReviewQueue(staff, {
      organizationId: custA.organizationId,
      categoryId: 'jackets_outerwear',
      page: 1,
      pageSize: 100,
    });
    assert.deepEqual(
      orgFiltered.items.map((i) => i.id),
      fullPage.items
        .filter((i) => i.organizationId === custA.organizationId && i.categoryId === 'jackets_outerwear')
        .map((i) => i.id),
    );

    const assignedToMe = await h.workflowService.listStaffReviewQueue(staff, {
      assignment: 'assigned_to_me',
      page: 1,
      pageSize: 100,
    });
    assert.deepEqual(
      assignedToMe.items.map((i) => i.id),
      fullPage.items.filter((i) => i.assignedReviewerUserId === staff.userId).map((i) => i.id),
    );

    const unassigned = await h.workflowService.listStaffReviewQueue(staff, {
      assignment: 'unassigned',
      page: 1,
      pageSize: 100,
    });
    assert.deepEqual(
      unassigned.items.map((i) => i.id),
      fullPage.items.filter((i) => !i.assignedReviewerUserId).map((i) => i.id),
    );

    // Verify search across all 6 fields + literal %/_ characters
    const searchCases: Array<[string, string[]]> = [
      ['snap-orig-01', [subReal.submission.id]], // styleCode
      ['100%_snap', [subReal.submission.id]], // literal % and _ in styleName
      ['vertex track club', fullPage.items.filter((i) => i.organizationId === custB.organizationId).map((i) => i.id)], // orgName
      ['legacy importer', ['sub_legacy_pending', 'sub_legacy_revision', 'sub_legacy_accepted']], // submittedByName
      ['submission #4 — rev 4', ['sub_t2_old']], // default title fallback when meta.title is ''
      ['sub_t5_archived', ['sub_t5_archived']], // id
    ];
    for (const [q, expectedIds] of searchCases) {
      const res = await h.workflowService.listStaffReviewQueue(staff, {
        search: q,
        page: 1,
        pageSize: 100,
      });
      assert.deepEqual(
        res.items.map((i) => i.id),
        expectedIds,
        `Search mismatch for "${q}"`,
      );
    }

    // Verify page clamping & empty results
    const clamped = await h.workflowService.listStaffReviewQueue(staff, {
      state: 'all',
      page: 999,
      pageSize: 5,
    });
    assert.equal(clamped.totalPages, 3);
    assert.equal(clamped.page, 3);
    assert.equal(clamped.items.length, 4);
    assert.deepEqual(
      clamped.items.map((i) => i.id),
      fullPage.items.slice(10, 14).map((i) => i.id),
    );

    const emptyRes = await h.workflowService.listStaffReviewQueue(staff, {
      search: 'definitely-no-match-xyz-999',
      page: 5,
      pageSize: 25,
    });
    assert.equal(emptyRes.totalCount, 0);
    assert.equal(emptyRes.totalPages, 1);
    assert.equal(emptyRes.page, 1);
    assert.equal(emptyRes.items.length, 0);
    assert.equal(emptyRes.stateCounts.all, 14);
  } finally {
    h.cleanup();
  }
});

test('Milestone 9 Backward Compatibility — Legacy SQLite submission rows without submission_records_meta hydrate and transition safely', async () => {
  const h = createTempHarness();
  try {
    const cust = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const project = await h.store.createProject(cust, {
      styleCode: 'RUN-LEG-01',
      styleName: 'Legacy Milestone 3 Submission Pack',
      categoryId: 'jackets_outerwear',
    });

    const legacySubId = 'sub_legacy_m3_backfill_01';
    const nowIso = new Date().toISOString();
    await h.store.driver
      .prepare(
        `INSERT INTO submissions (
          id, project_id, organization_id, submitted_revision, submitted_by_user_id,
          submitted_by_name, submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_staff_review', ?, '[]')`,
      )
      .bind(
        legacySubId,
        project.id,
        project.organizationId,
        project.revisionNumber,
        cust.userId,
        cust.displayName,
        nowIso,
        'Created before Milestone 9 metadata table existed',
        JSON.stringify({ ...project, lifecycleState: 'submitted' }),
      )
      .run();

    // Hydrate via getSubmissionDetail (triggers ensureMetaRowExistsForLegacySubmission)
    const detail = await h.workflowService.getSubmissionDetail(staff, legacySubId);
    assert.equal(detail.submission.id, legacySubId);
    assert.equal(detail.submission.submissionState, 'submitted_awaiting_review');
    assert.equal(detail.submission.reviewStatus, 'pending_staff_review');

    // Transition via recordReviewDecision
    const { submission: reviewed } = await h.workflowService.recordReviewDecision(staff, legacySubId, {
      decision: 'revision_requested',
      rationale: 'Confirm seam-tape width on legacy submission snapshot.',
      associatedFeedbackIds: [],
    });
    assert.equal(reviewed.submissionState, 'revision_requested');
    assert.equal(reviewed.reviewStatus, 'revision_requested');
  } finally {
    h.cleanup();
  }
});

test('Milestone 9 — 7. SQLite review queue EXPLAIN QUERY PLAN and before-and-after benchmark across 1,000+ historical submissions', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const custB = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    const projA = await h.store.createProject(custA, {
      styleCode: 'HIST-A-01',
      styleName: 'Historical Alpha Jacket',
      categoryId: 'jackets_outerwear',
    });
    const projB = await h.store.createProject(custB, {
      styleCode: 'HIST-B-02',
      styleName: 'Historical Beta Short',
      categoryId: 'shorts_trousers_leggings',
    });

    // Build realistic ~30KB immutable snapshot payloads
    const padObj = { notes: 'X'.repeat(30_000) };
    const payloadA = JSON.stringify({ ...(await h.store.getProjectById(custA, projA.id)), _pad: padObj });
    const payloadB = JSON.stringify({ ...(await h.store.getProjectById(custB, projB.id)), _pad: padObj });

    const TOTAL_SEEDED = 1000;
    const states = [
      'staff_accepted',
      'superseded',
      'withdrawn',
      'archived',
      'revision_requested',
      'in_technical_review',
      'submitted_awaiting_review',
    ] as const;

    const seedStmts = [];
    const baseTime = Date.UTC(2025, 0, 1, 0, 0, 0);
    for (let i = 1; i <= TOTAL_SEEDED; i++) {
      const sid = `sub_hist_${String(i).padStart(4, '0')}`;
      const isA = i % 2 === 0;
      const proj = isA ? projA : projB;
      const cust = isA ? custA : custB;
      const ts = new Date(baseTime + i * 60_000).toISOString();
      const state = states[i % states.length];
      const assigneeId = state === 'in_technical_review' && i % 4 === 0 ? staff.userId : null;
      const assigneeName = assigneeId ? staff.displayName : null;

      seedStmts.push(
        h.store.driver
          .prepare(
            `INSERT INTO submissions (
              id, project_id, organization_id, submitted_revision, submitted_by_user_id, submitted_by_name,
              submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
            ) VALUES (?, ?, ?, 1, ?, ?, ?, 'historical', 'pending_staff_review', ?, '[]')`,
          )
          .bind(sid, proj.id, cust.organizationId, cust.userId, cust.displayName, ts, isA ? payloadA : payloadB),
      );
      seedStmts.push(
        h.store.driver
          .prepare(
            `INSERT INTO submission_records_meta (
              submission_id, project_id, organization_id, submission_sequence,
              submission_state, factory_approval_status, title, assigned_reviewer_user_id, assigned_reviewer_name,
              snapshot_sha256_hex, drawings_sha256_hex, state_version, commit_stage,
              retention_policy_state, updated_at, style_code, style_name, category_id
            ) VALUES (?, ?, ?, ?, ?, 'not_approved', ?, ?, ?, ?, ?, 1, 'committed', 'retained_immutable', ?, ?, ?, ?)`,
          )
          .bind(
            sid,
            proj.id,
            cust.organizationId,
            i,
            state,
            `Historical Pack #${i}`,
            assigneeId,
            assigneeName,
            'a'.repeat(64),
            'b'.repeat(64),
            ts,
            isA ? 'HIST-A-01' : 'HIST-B-02',
            isA ? 'Historical Alpha Jacket' : 'Historical Beta Short',
            isA ? 'jackets_outerwear' : 'shorts_trousers_leggings',
          ),
      );
      if (i % 4 === 0) {
        seedStmts.push(
          h.store.driver
            .prepare(
              `INSERT INTO submission_feedback_items (
                id, submission_id, project_id, organization_id, submitted_revision, author_user_id, author_name, author_role,
                category, priority, section_id, description, status, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 1, ?, ?, 'run_staff', 'measurement_clarification', 'normal', 'measurements', 'Note', 'open', ?, ?)`,
            )
            .bind(`fb_hist_${i}`, sid, proj.id, cust.organizationId, staff.userId, staff.displayName, ts, ts),
        );
      }
      if (i % 5 === 0) {
        seedStmts.push(
          h.store.driver
            .prepare(
              `INSERT INTO submission_review_decisions (
                id, submission_id, project_id, organization_id, reviewer_user_id, reviewer_name, reviewer_role,
                decision, from_state, to_state, rationale, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'run_staff', 'start_review', 'submitted_awaiting_review', 'in_technical_review', 'Started', ?)`,
            )
            .bind(`dec_hist_${i}`, sid, proj.id, cust.organizationId, staff.userId, staff.displayName, ts),
        );
      }
    }
    await h.store.driver.batch(seedStmts);

    // 1. Verify EXPLAIN QUERY PLAN: index usage & zero correlated scalar subqueries per historical row
    const explain = async (sql: string, params: Array<string | number | null> = []) => {
      const rows = await h.store.driver
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .bind(...params)
        .all<{ detail: string }>();
      return rows.map((r) => r.detail);
    };

    const stateFacetPlan = await explain(REVIEW_QUEUE_STATE_FACETS_SQL);
    assert.ok(
      stateFacetPlan.some((d) => d.includes('COVERING INDEX idx_submissions_submitted_at')),
      `Expected covering index in state facet plan: ${stateFacetPlan.join(' | ')}`,
    );
    assert.ok(
      !stateFacetPlan.some((d) => d.includes('CORRELATED SCALAR SUBQUERY')),
      `Unexpected correlated subquery in state facet plan: ${stateFacetPlan.join(' | ')}`,
    );

    const priorityQ = buildStaffReviewQueueSql({
      filter: StaffQueueFilterSchema.parse({ sortBy: 'priority_default', page: 1, pageSize: 25 }),
      actorUserId: staff.userId,
      matchingOrgIds: [],
      limit: 25,
      offset: 0,
    });
    const priorityPlan = await explain(priorityQ.pageSql, priorityQ.pageParams);
    assert.ok(
      priorityPlan.some((d) => d.includes('COVERING INDEX idx_submissions_submitted_at')),
      `Expected covering index in priority_default page_ids plan: ${priorityPlan.join(' | ')}`,
    );
    assert.ok(
      !priorityPlan.some((d) => d.includes('CORRELATED SCALAR SUBQUERY')),
      `Unexpected correlated scalar subquery in priority_default plan: ${priorityPlan.join(' | ')}`,
    );

    const orgFacetPlan = await explain(REVIEW_QUEUE_ORG_FACETS_SQL);
    assert.ok(
      orgFacetPlan.some((d) => d.includes('idx_projects_org') && !d.includes('SCAN s ')),
      `Expected index usage in org facet plan: ${orgFacetPlan.join(' | ')}`,
    );

    const submittedDescQ = buildStaffReviewQueueSql({
      filter: StaffQueueFilterSchema.parse({ sortBy: 'submitted_desc', page: 1, pageSize: 25 }),
      actorUserId: staff.userId,
      matchingOrgIds: [],
      limit: 25,
      offset: 0,
    });
    const submittedDescPlan = await explain(submittedDescQ.pageSql, submittedDescQ.pageParams);
    assert.ok(
      submittedDescPlan.some((d) => d.includes('idx_submissions_submitted_at')),
      `Expected idx_submissions_submitted_at in submitted_desc plan: ${submittedDescPlan.join(' | ')}`,
    );
    assert.ok(
      !submittedDescPlan.some((d) => d.includes('CORRELATED SCALAR SUBQUERY')),
      `Unexpected correlated scalar subquery in page plan: ${submittedDescPlan.join(' | ')}`,
    );
    assert.ok(
      !submittedDescPlan.some((d) => d === 'USE TEMP B-TREE FOR ORDER BY'),
      `Unexpected full-table temp B-tree sort in submitted_desc plan: ${submittedDescPlan.join(' | ')}`,
    );
    assert.ok(
      submittedDescPlan.some((d) => d.includes('idx_sub_frozen_assets_sub')) &&
        submittedDescPlan.some((d) => d.includes('idx_sub_feedback_sub_status')) &&
        submittedDescPlan.some((d) => d.includes('idx_sub_decisions_sub_created')),
      `Expected page-scoped child index lookups: ${submittedDescPlan.join(' | ')}`,
    );

    const assignedQ = buildStaffReviewQueueSql({
      filter: StaffQueueFilterSchema.parse({ assignment: 'assigned_to_me', sortBy: 'priority_default' }),
      actorUserId: staff.userId,
      matchingOrgIds: [],
      limit: 25,
      offset: 0,
    });
    const assignedPlan = await explain(assignedQ.pageSql, assignedQ.pageParams);
    assert.ok(
      assignedPlan.some((d) => d.includes('idx_sub_meta_assignee')),
      `Expected idx_sub_meta_assignee in assigned_to_me plan: ${assignedPlan.join(' | ')}`,
    );

    // 2. Before-and-after benchmark on 1,000 historical rows with 30KB payloads
    const legacyFullScanSql = `
      SELECT
        s.id,
        s.project_id,
        s.submitted_at,
        s.review_status,
        p.organization_id AS project_org_id,
        COALESCE(json_extract(s.immutable_payload_json, '$.style.styleCode'), p.style_code) AS project_style_code,
        COALESCE(json_extract(s.immutable_payload_json, '$.style.styleName'), p.style_name) AS project_name,
        COALESCE(json_extract(s.immutable_payload_json, '$.style.categoryId'), p.category_id) AS project_category_id,
        m.submission_state AS meta_submission_state,
        m.previous_submission_id AS meta_previous_submission_id,
        m.updated_at AS meta_updated_at,
        (SELECT u.organization_name FROM users u WHERE u.organization_id = p.organization_id LIMIT 1) AS org_name_lookup,
        (SELECT COUNT(*) FROM submission_frozen_assets fa WHERE fa.submission_id = s.id) AS frozen_assets_count,
        (SELECT COUNT(*) FROM submission_feedback_items fi WHERE fi.submission_id = s.id AND fi.status IN ('open', 'customer_addressed')) AS open_feedback_count,
        (SELECT COUNT(*) FROM submission_feedback_items fi WHERE fi.submission_id = s.id) AS total_feedback_count,
        (SELECT d.decision FROM submission_review_decisions d WHERE d.submission_id = s.id ORDER BY d.created_at DESC LIMIT 1) AS latest_decision_type,
        (SELECT d.created_at FROM submission_review_decisions d WHERE d.submission_id = s.id ORDER BY d.created_at DESC LIMIT 1) AS latest_decision_at,
        (SELECT d.reviewer_name FROM submission_review_decisions d WHERE d.submission_id = s.id ORDER BY d.created_at DESC LIMIT 1) AS latest_decision_by_name
      FROM submissions s
      INNER JOIN projects p ON p.id = s.project_id
      LEFT JOIN submission_records_meta m ON m.submission_id = s.id
      ORDER BY s.submitted_at DESC
    `;

    const legacyHeapBefore = process.memoryUsage().heapUsed;
    const tLegacyStart = performance.now();
    const legacyRows = await h.store.driver.prepare(legacyFullScanSql).all<{
      id: string;
      submitted_at: string;
      meta_submission_state: string | null;
      meta_previous_submission_id: string | null;
      meta_updated_at: string | null;
    }>();
    const legacySorted = [...legacyRows].sort((a, b) => {
      const pa = computeExplicitQueuePriority({
        submissionState: (a.meta_submission_state ?? 'submitted_awaiting_review') as never,
        previousSubmissionId: a.meta_previous_submission_id,
        submittedAt: a.submitted_at,
        updatedAt: a.meta_updated_at ?? a.submitted_at,
      });
      const pb = computeExplicitQueuePriority({
        submissionState: (b.meta_submission_state ?? 'submitted_awaiting_review') as never,
        previousSubmissionId: b.meta_previous_submission_id,
        submittedAt: b.submitted_at,
        updatedAt: b.meta_updated_at ?? b.submitted_at,
      });
      if (pa.tier !== pb.tier) return pa.tier - pb.tier;
      return pa.sortTimestamp - pb.sortTimestamp;
    });
    const legacySliceIds = legacySorted.slice(0, 25).map((r) => r.id);
    const legacyMs = performance.now() - tLegacyStart;
    const legacyHeapDeltaKb = Math.round((process.memoryUsage().heapUsed - legacyHeapBefore) / 1024);

    const sqlHeapBefore = process.memoryUsage().heapUsed;
    const tSqlStart = performance.now();
    const sqlPage = await h.workflowService.listStaffReviewQueue(staff, {
      state: 'all',
      sortBy: 'priority_default',
      page: 1,
      pageSize: 25,
    });
    const sqlPriorityMs = performance.now() - tSqlStart;
    const sqlHeapDeltaKb = Math.round((process.memoryUsage().heapUsed - sqlHeapBefore) / 1024);

    const tSqlDescStart = performance.now();
    const sqlDescPage = await h.workflowService.listStaffReviewQueue(staff, {
      state: 'all',
      sortBy: 'submitted_desc',
      page: 1,
      pageSize: 25,
    });
    const sqlSubmittedDescMs = performance.now() - tSqlDescStart;

    assert.equal(sqlPage.totalCount, TOTAL_SEEDED);
    assert.equal(sqlPage.items.length, 25);
    assert.deepEqual(
      sqlPage.items.map((i) => i.id),
      legacySliceIds,
    );
    assert.deepEqual(
      sqlDescPage.items.map((i) => i.id),
      legacyRows.slice(0, 25).map((r) => r.id),
    );

    console.log(
      '[M9_QUEUE_SQLITE_BENCHMARK]',
      JSON.stringify({
        seededSubmissions: TOTAL_SEEDED,
        legacyFullScanMs: Number(legacyMs.toFixed(2)),
        sqlitePriorityPageMs: Number(sqlPriorityMs.toFixed(2)),
        sqliteSubmittedDescPageMs: Number(sqlSubmittedDescMs.toFixed(2)),
        speedupPriorityX: Number((legacyMs / Math.max(sqlPriorityMs, 0.01)).toFixed(1)),
        speedupSubmittedDescX: Number((legacyMs / Math.max(sqlSubmittedDescMs, 0.01)).toFixed(1)),
        legacyHeapDeltaKb,
        sqliteHeapDeltaKb: sqlHeapDeltaKb,
      }),
    );

    assert.ok(
      sqlPriorityMs < legacyMs,
      `Expected SQLite priority page (${sqlPriorityMs.toFixed(2)}ms) to beat legacy full-scan (${legacyMs.toFixed(2)}ms)`,
    );
    assert.ok(
      sqlSubmittedDescMs < legacyMs,
      `Expected SQLite submitted_desc page (${sqlSubmittedDescMs.toFixed(2)}ms) to beat legacy full-scan (${legacyMs.toFixed(2)}ms)`,
    );
  } finally {
    h.cleanup();
  }
});

test('Milestone 9 — archiveSubmission records errorCode in submission.invalid_transition_rejected audit metadata', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    const project = await h.store.createProject(custA, {
      styleCode: 'M9-ARCHIVE-AUDIT-001',
      styleName: 'Archive Rejection Audit Tee',
      categoryId: 'tshirts_polos',
      baseMeasurementUnit: 'cm',
    });

    const created = await h.workflowService.createSubmission(custA, project.id, {
      title: 'Proto 1 Active Submission',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });

    // 1. Staff attempting to archive an active (non-terminal) submission -> INVALID_TRANSITION
    await assert.rejects(
      () => h.workflowService.archiveSubmission(staff, created.submission.id),
      (err: unknown) => err instanceof InvalidWorkflowTransitionError && err.errorCode === 'INVALID_TRANSITION',
    );

    // 2. Customer attempting to archive a submission -> FORBIDDEN_ACTOR
    await assert.rejects(() => h.workflowService.archiveSubmission(custA, created.submission.id), AuthorizationError);

    const auditRows = await h.store.driver
      .prepare(
        `SELECT actor_user_id, summary, metadata_json
         FROM audit_events
         WHERE target_project_id = ? AND action = 'submission.invalid_transition_rejected'
         ORDER BY rowid ASC`,
      )
      .bind(project.id)
      .all<{ actor_user_id: string; summary: string; metadata_json: string }>();

    assert.equal(auditRows.length, 2);

    const staffMeta = JSON.parse(auditRows[0].metadata_json) as Record<string, unknown>;
    assert.equal(auditRows[0].actor_user_id, staff.userId);
    assert.match(auditRows[0].summary, /^Rejected archive transition on /);
    assert.equal(staffMeta.submissionId, created.submission.id);
    assert.equal(staffMeta.currentState, 'submitted_awaiting_review');
    assert.equal(staffMeta.errorCode, 'INVALID_TRANSITION');

    const custMeta = JSON.parse(auditRows[1].metadata_json) as Record<string, unknown>;
    assert.equal(auditRows[1].actor_user_id, custA.userId);
    assert.match(auditRows[1].summary, /^Rejected archive transition on /);
    assert.equal(custMeta.submissionId, created.submission.id);
    assert.equal(custMeta.currentState, 'submitted_awaiting_review');
    assert.equal(custMeta.errorCode, 'FORBIDDEN_ACTOR');
  } finally {
    h.cleanup();
  }
});

interface InstrumentedR2Options {
  getDelayMs?: (key: string) => number;
  putDelayMs?: (key: string) => number;
  deleteDelayMs?: (key: string) => number;
  shouldReturnNullOnGet?: (key: string) => boolean;
  shouldFailPut?: (key: string) => Error | null;
  shouldFailDelete?: (key: string) => Error | null;
}

function createInstrumentedR2Driver(inner: IR2CompatibleObjectStorageDriver, opts: InstrumentedR2Options = {}) {
  const sleep = (ms: number) => (ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve());
  let activeFreezeOps = 0;
  let maxInFlightFreezeOps = 0;
  let activeDeleteOps = 0;
  let maxInFlightDeleteOps = 0;
  let freezeGetCalls = 0;
  const stagedSubmissionPutKeys: string[] = [];
  const putCompletedSubmissionKeys: string[] = [];
  const deletedSubmissionKeys: string[] = [];
  let failureTriggeredAtMs: number | null = null;
  let putsSettledAfterFailure = 0;

  const isSubmissionAssetKey = (key: string) => key.includes('/submissions/') && key.includes('/assets/');
  const isSubmissionKey = (key: string) => key.includes('/submissions/');

  const driver: IR2CompatibleObjectStorageDriver = {
    get driverName() {
      return inner.driverName;
    },
    get isProductionDurable() {
      return inner.isProductionDurable;
    },
    get storageRoot() {
      return inner.storageRoot;
    },
    async put(key, data, options): Promise<R2ObjectMetadata> {
      const tracked = isSubmissionAssetKey(key);
      if (tracked) {
        activeFreezeOps += 1;
        maxInFlightFreezeOps = Math.max(maxInFlightFreezeOps, activeFreezeOps);
      }
      try {
        const delay = opts.putDelayMs?.(key) ?? 0;
        await sleep(delay);
        const putErr = opts.shouldFailPut?.(key);
        if (putErr) {
          if (failureTriggeredAtMs === null) {
            failureTriggeredAtMs = performance.now();
          }
          throw putErr;
        }
        const meta = await inner.put(key, data, options);
        if (isSubmissionKey(key)) {
          stagedSubmissionPutKeys.push(key);
          putCompletedSubmissionKeys.push(key);
          if (failureTriggeredAtMs !== null) {
            putsSettledAfterFailure += 1;
          }
        }
        return meta;
      } finally {
        if (tracked) {
          activeFreezeOps -= 1;
        }
      }
    },
    async get(key) {
      const tracked = !isSubmissionKey(key);
      if (tracked) {
        freezeGetCalls += 1;
        activeFreezeOps += 1;
        maxInFlightFreezeOps = Math.max(maxInFlightFreezeOps, activeFreezeOps);
      }
      try {
        const delay = opts.getDelayMs?.(key) ?? 0;
        await sleep(delay);
        if (opts.shouldReturnNullOnGet?.(key)) {
          if (failureTriggeredAtMs === null) {
            failureTriggeredAtMs = performance.now();
          }
          return null;
        }
        return await inner.get(key);
      } finally {
        if (tracked) {
          activeFreezeOps -= 1;
        }
      }
    },
    async head(key) {
      return inner.head(key);
    },
    async delete(key) {
      const tracked = isSubmissionKey(key);
      if (tracked) {
        activeDeleteOps += 1;
        maxInFlightDeleteOps = Math.max(maxInFlightDeleteOps, activeDeleteOps);
      }
      try {
        const delay = opts.deleteDelayMs?.(key) ?? 0;
        await sleep(delay);
        const delErr = opts.shouldFailDelete?.(key);
        if (delErr) {
          throw delErr;
        }
        const deleted = await inner.delete(key);
        if (tracked) {
          deletedSubmissionKeys.push(key);
        }
        return deleted;
      } finally {
        if (tracked) {
          activeDeleteOps -= 1;
        }
      }
    },
  };

  return {
    driver,
    getStats: () => ({
      maxInFlightFreezeOps,
      maxInFlightDeleteOps,
      freezeGetCalls,
      stagedSubmissionPutKeys: [...stagedSubmissionPutKeys],
      putCompletedSubmissionKeys: [...putCompletedSubmissionKeys],
      deletedSubmissionKeys: [...deletedSubmissionKeys],
      putsSettledAfterFailure,
    }),
  };
}

test('Submission asset freezing uses bounded R2 concurrency, preserves deterministic order, and beats serial R2 latency', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await h.store.createProject(custA, {
      styleCode: 'CONC-SUB-01',
      styleName: 'Concurrent Freeze Jacket',
      categoryId: 'jackets_outerwear',
    });

    const ASSET_COUNT = 12;
    const uploadedAssets = [];
    for (let i = 0; i < ASSET_COUNT; i++) {
      const uploaded = await h.assetService.uploadProjectAsset(custA, {
        projectId: project.id,
        fileName: `shared_spec_${String(i + 1).padStart(2, '0')}.txt`,
        mimeType: 'text/plain',
        contentBase64OrUtf8: Buffer.from(`SHARED-ASSET-CONTENT-${i + 1}`).toString('base64'),
        encoding: 'base64',
        assetCategory: 'specification_doc',
        isSubmissionShared: true,
      });
      uploadedAssets.push(uploaded);
    }

    const expectedOrderRows = await h.store.driver
      .prepare(
        `SELECT id, r2_object_key FROM project_assets
         WHERE project_id = ? AND is_submission_shared = 1 AND deleted_at IS NULL
         ORDER BY created_at ASC, file_name ASC, id ASC`,
      )
      .bind(project.id)
      .all<{ id: string; r2_object_key: string }>();
    assert.equal(expectedOrderRows.length, ASSET_COUNT);
    const expectedAssetIds = expectedOrderRows.map((row) => row.id);
    const indexByAssetId = new Map(expectedAssetIds.map((id, idx) => [id, idx]));

    // Measure serial reference timing with identical simulated 12ms get + 12ms put latency
    const GET_DELAY_MS = 12;
    const PUT_DELAY_MS = 12;
    const tSerialStart = performance.now();
    for (const row of expectedOrderRows) {
      await new Promise<void>((resolve) => setTimeout(resolve, GET_DELAY_MS));
      const fetched = await h.r2Driver.get(row.r2_object_key);
      assert.ok(fetched);
      await new Promise<void>((resolve) => setTimeout(resolve, PUT_DELAY_MS));
    }
    const serialMs = performance.now() - tSerialStart;

    // Assign decreasing put latency across the first 6 assets so later assets finish put before earlier ones
    const instrumented = createInstrumentedR2Driver(h.r2Driver, {
      getDelayMs: () => GET_DELAY_MS,
      putDelayMs: (key) => {
        if (!key.includes('/submissions/') || !key.includes('/assets/')) return 0;
        for (const [assetId, idx] of indexByAssetId) {
          if (key.includes(assetId)) {
            return PUT_DELAY_MS + (idx < 6 ? (5 - idx) * 6 : 0);
          }
        }
        return PUT_DELAY_MS;
      },
    });
    const concurrentWorkflow = new SubmissionWorkflowService(h.store, instrumented.driver, h.accountService);

    const tConcStart = performance.now();
    const created = await concurrentWorkflow.createSubmission(custA, project.id, {
      confirmedByUser: true,
      includeSubmissionPdf: false,
      customerNotes: 'Bounded R2 concurrency test',
    });
    const concurrentMs = performance.now() - tConcStart;
    const stats = instrumented.getStats();

    assert.equal(created.frozenAssets.length, ASSET_COUNT);
    assert.ok(
      stats.maxInFlightFreezeOps > 1 && stats.maxInFlightFreezeOps <= 6,
      `Expected bounded concurrency in (1, 6], observed maxInFlightFreezeOps=${stats.maxInFlightFreezeOps}`,
    );

    // Deterministic frozenAssets ordering matches DB source order even when R2 puts complete out of order
    assert.deepEqual(
      created.frozenAssets.map((a) => a.sourceAssetId),
      expectedAssetIds,
    );
    const detail = await concurrentWorkflow.getSubmissionDetail(custA, created.submission.id);
    assert.deepEqual(
      detail.frozenAssets.map((a) => a.sourceAssetId),
      expectedAssetIds,
    );

    // Every frozen asset exists in R2 with matching SHA-256
    for (const frozen of created.frozenAssets) {
      const obj = await h.r2Driver.get(frozen.immutableR2Key);
      assert.ok(obj, `Expected frozen object in R2: ${frozen.immutableR2Key}`);
      const actualSha = crypto.createHash('sha256').update(obj.body).digest('hex');
      assert.equal(actualSha, frozen.sha256Hex);
    }

    assert.ok(
      concurrentMs < serialMs * 0.75,
      `Expected concurrent freeze (${concurrentMs.toFixed(1)}ms) to beat serial baseline (${serialMs.toFixed(1)}ms)`,
    );
  } finally {
    h.cleanup();
  }
});

test('Submission asset freeze partial failure settles in-flight puts, rolls back concurrently, and leaves zero orphaned R2 objects', async () => {
  const h = createTempHarness();
  try {
    const custA = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await h.store.createProject(custA, {
      styleCode: 'CONC-ROLLBACK-01',
      styleName: 'Rollback Verification Parka',
      categoryId: 'jackets_outerwear',
    });

    const ASSET_COUNT = 12;
    for (let i = 0; i < ASSET_COUNT; i++) {
      await h.assetService.uploadProjectAsset(custA, {
        projectId: project.id,
        fileName: `rollback_asset_${String(i + 1).padStart(2, '0')}.txt`,
        mimeType: 'text/plain',
        contentBase64OrUtf8: Buffer.from(`ROLLBACK-PAYLOAD-${i + 1}`).toString('base64'),
        encoding: 'base64',
        assetCategory: 'specification_doc',
        isSubmissionShared: true,
      });
    }

    const orderedAssets = await h.store.driver
      .prepare(
        `SELECT id, r2_object_key FROM project_assets
         WHERE project_id = ? AND is_submission_shared = 1 AND deleted_at IS NULL
         ORDER BY created_at ASC, file_name ASC, id ASC`,
      )
      .bind(project.id)
      .all<{ id: string; r2_object_key: string }>();
    assert.equal(orderedAssets.length, ASSET_COUNT);

    // 1. Missing binary on asset #4 while sibling workers have in-flight puts (35ms put delay)
    const missingKey = orderedAssets[3].r2_object_key;
    const missingInst = createInstrumentedR2Driver(h.r2Driver, {
      getDelayMs: (key) => (key === missingKey ? 15 : 5),
      putDelayMs: () => 35,
      shouldReturnNullOnGet: (key) => key === missingKey,
    });
    const missingWorkflow = new SubmissionWorkflowService(h.store, missingInst.driver, h.accountService);

    await assert.rejects(
      () =>
        missingWorkflow.createSubmission(custA, project.id, {
          confirmedByUser: true,
          includeSubmissionPdf: false,
        }),
      /binary object is missing in storage/,
    );

    const missingStats = missingInst.getStats();
    assert.ok(
      missingStats.putsSettledAfterFailure > 0,
      'Expected sibling in-flight puts to settle after worker failure before rollback ran',
    );
    for (const stagedKey of missingStats.stagedSubmissionPutKeys) {
      assert.equal(
        await h.r2Driver.head(stagedKey),
        null,
        `Orphaned R2 object remained after partial-failure rollback: ${stagedKey}`,
      );
    }
    assert.equal((await missingWorkflow.listProjectSubmissions(custA, project.id)).length, 0);

    // 2. Bounded concurrent rollback when failAfterAssetStage triggers after all 12 assets are staged,
    //    and a single delete failure does not block remaining deletes
    let injectedDeleteFailureKey: string | null = null;
    const rollbackInst = createInstrumentedR2Driver(h.r2Driver, {
      deleteDelayMs: () => 15,
      shouldFailDelete: (key) => {
        if (injectedDeleteFailureKey === null && key.includes('/submissions/') && key.includes('/assets/')) {
          injectedDeleteFailureKey = key;
          return new Error('Simulated transient R2 delete failure');
        }
        return null;
      },
    });
    const rollbackWorkflow = new SubmissionWorkflowService(h.store, rollbackInst.driver, h.accountService);

    await assert.rejects(
      () =>
        rollbackWorkflow.createSubmission(
          custA,
          project.id,
          { confirmedByUser: true, includeSubmissionPdf: false },
          { failAfterAssetStage: true },
        ),
      /Simulated failure after frozen asset preservation stage/,
    );

    const rollbackStats = rollbackInst.getStats();
    assert.ok(
      rollbackStats.maxInFlightDeleteOps > 1 && rollbackStats.maxInFlightDeleteOps <= 6,
      `Expected bounded rollback concurrency in (1, 6], observed maxInFlightDeleteOps=${rollbackStats.maxInFlightDeleteOps}`,
    );
    assert.ok(injectedDeleteFailureKey);
    for (const stagedKey of rollbackStats.stagedSubmissionPutKeys) {
      if (stagedKey === injectedDeleteFailureKey) {
        // Clean up the intentionally failed delete key
        await h.r2Driver.delete(stagedKey);
        continue;
      }
      assert.equal(
        await h.r2Driver.head(stagedKey),
        null,
        `Expected rollback to continue deleting other keys despite one failed delete: ${stagedKey}`,
      );
    }

    // 3. Empty assetsToFreeze edge case: 0 shared assets makes 0 freeze R2 get calls
    const emptyProject = await h.store.createProject(custA, {
      styleCode: 'CONC-EMPTY-01',
      styleName: 'No Shared Assets Tee',
      categoryId: 'tshirts_polos',
    });
    const emptyInst = createInstrumentedR2Driver(h.r2Driver);
    const emptyWorkflow = new SubmissionWorkflowService(h.store, emptyInst.driver, h.accountService);
    const emptySub = await emptyWorkflow.createSubmission(custA, emptyProject.id, {
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    assert.equal(emptySub.frozenAssets.length, 0);
    assert.equal(emptyInst.getStats().freezeGetCalls, 0);
  } finally {
    h.cleanup();
  }
});
