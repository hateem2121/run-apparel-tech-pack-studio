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
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService, SESSION_COOKIE_NAME } from '../server/securityService';
import { NotFoundError, OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { InvalidWorkflowTransitionError, SubmissionWorkflowService } from '../server/submissionWorkflowService';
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
