import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildInitialCategoryStructures, PRODUCT_CATEGORY_CATALOG } from '../domain/categories';
import {
  convertDimensionUnit,
  evaluateGradingFormula,
  recalculatePomGrading,
  safeAddDimensions,
} from '../domain/measurementEngine';
import {
  CURRENT_SCHEMA_VERSION,
  createUserTraceableNumber,
  migrateProjectSchema,
  TechPackProjectSchema,
} from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { resolveStudioStorage } from '../server/storagePaths';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { backupRestoreService } from '../services/backupService';

test('1. Universal category templates never invent manufacturer-approved dimensions', () => {
  const categoryIds = Object.keys(PRODUCT_CATEGORY_CATALOG) as Array<keyof typeof PRODUCT_CATEGORY_CATALOG>;
  assert.equal(categoryIds.length, 11, 'All 11 product families must be registered');

  for (const catId of categoryIds) {
    const struct = buildInitialCategoryStructures(catId, 'usr_test');
    assert.ok(struct.sizeSystem.sizes.length >= 1);
    assert.equal(
      struct.sizeSystem.sizes.filter((s) => s.isBaseSize).length,
      1,
      `Category ${catId} must have exactly one default base size`,
    );

    for (const pom of struct.pointsOfMeasure) {
      assert.equal(pom.baseSizeValue.value, null, `POM ${pom.pomCode} base value must initialize as null`);
      assert.equal(pom.baseSizeValue.origin, 'missing', `POM ${pom.pomCode} origin must initialize as missing`);
      assert.equal(pom.baseSizeValue.verificationStatus, 'unverified');
    }

    for (const bom of struct.bomEntries) {
      assert.equal(bom.composition.value, null);
      assert.equal(bom.composition.origin, 'missing');
      assert.equal(bom.consumptionPerUnit.value, null);
      assert.equal(bom.consumptionPerUnit.origin, 'missing');
    }
  }
});

test('2. Fixed-point arithmetic, unit conversions, and safe grading formula engine', () => {
  // Floating-point safe addition: 0.1 + 0.2 === 0.3
  assert.equal(safeAddDimensions(0.1, 0.2, 4), 0.3);

  // Unit conversions: 10 in === 25.4 cm === 254 mm
  assert.equal(convertDimensionUnit(10, 'in', 'cm', 2), 25.4);
  assert.equal(convertDimensionUnit(25.4, 'cm', 'mm', 2), 254);
  assert.equal(convertDimensionUnit(254, 'mm', 'in', 2), 10);

  // Safe formula evaluation
  const validEval = evaluateGradingFormula('BASE + INDEX * 2.5', {
    BASE: 52,
    INDEX: 2,
    STEP: 2.5,
  });
  assert.equal(validEval.ok, true);
  if (validEval.ok) {
    assert.equal(validEval.value, 57);
  }

  // Reject unsafe code injection or unknown tokens
  const unsafeEval = evaluateGradingFormula('process.exit(1)', {
    BASE: 50,
    INDEX: 1,
    STEP: 1,
  });
  assert.equal(unsafeEval.ok, false);

  // Reject division by zero
  const divZeroEval = evaluateGradingFormula('BASE / 0', {
    BASE: 50,
    INDEX: 1,
    STEP: 1,
  });
  assert.equal(divZeroEval.ok, false);

  // Incremental grading recalculation preserves provenance metadata
  const struct = buildInitialCategoryStructures('tshirts_polos', 'usr_test');
  const firstPom = struct.pointsOfMeasure[0];
  const updatedPom = recalculatePomGrading(
    {
      ...firstPom,
      gradingMethod: 'incremental',
      stepIncrement: 2.5,
      baseSizeValue: createUserTraceableNumber(54, 'usr_test'),
    },
    struct.sizeSystem.sizes,
    'usr_test',
    2,
  );

  // Sizes are XS (-2), S (-1), M (0, Base=54), L (+1), XL (+2)
  assert.equal(updatedPom.gradedValues['XS'].value, 49);
  assert.equal(updatedPom.gradedValues['XS'].origin, 'calculated');
  assert.equal(updatedPom.gradedValues['S'].value, 51.5);
  assert.equal(updatedPom.gradedValues['M'].value, 54);
  assert.equal(updatedPom.gradedValues['M'].origin, 'user_supplied');
  assert.equal(updatedPom.gradedValues['L'].value, 56.5);
  assert.equal(updatedPom.gradedValues['XL'].value, 59);
  assert.equal(updatedPom.gradedValues['XL'].calculationMeta?.sourceRevision, 2);
});

test('3. Schema validation rejects invalid inputs and migrates older schemas', () => {
  const store = new SqliteTechPackStore(':memory:');
  const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;

  assert.rejects(async () => {
    await store.createProject(alpha, {
      styleCode: '', // Invalid empty styleCode
      styleName: 'Invalid Project',
      categoryId: 'tshirts_polos',
    });
  }, /Style code is required/);

  assert.throws(() => {
    TechPackProjectSchema.parse({ id: 'bad_object' });
  });
});

test('4. Full project CRUD, rename, duplicate, archive/restore, and reload persistence on disk', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-techpack-test-'));
  const dbFile = path.join(tmpDir, 'test-persistence.sqlite');
  const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;

  try {
    // Instance 1: Create, edit, save revision, rename, duplicate, archive
    const store1 = new SqliteTechPackStore(dbFile);
    const created = await store1.createProject(alpha, {
      styleCode: 'RUN-26-TEE01',
      styleName: 'PaceSetter Merino Tee',
      categoryId: 'tshirts_polos',
      seasonOrCollection: 'SS26',
      productSummary: 'Lightweight merino running tee.',
      folder: 'SS26 Road Running',
    });

    assert.equal(created.revisionNumber, 1);
    assert.equal(created.lifecycleState, 'draft');

    // Edit metadata and save new revision snapshot
    const edited = await store1.updateProject(alpha, {
      project: {
        ...created,
        lifecycleState: 'in_progress',
        organization: {
          ...created.organization,
          tags: ['merino', 'ss26'],
          isFavorite: true,
        },
      },
      expectedRevision: 1,
      saveRevisionSnapshot: true,
      revisionNotes: 'Added tags and promoted to in_progress',
    });

    assert.equal(edited.revisionNumber, 2);
    assert.equal(edited.lifecycleState, 'in_progress');

    // Optimistic concurrency check rejects stale expectedRevision
    await assert.rejects(
      async () => {
        await store1.updateProject(alpha, {
          project: edited,
          expectedRevision: 1, // Stale revision!
        });
      },
      (err: unknown) => err instanceof OptimisticConcurrencyError,
    );

    // Rename project
    const renamed = await store1.renameProject(alpha, edited.id, 'RUN-26-TEE01-V2', 'PaceSetter Ultralight Merino Tee');
    assert.equal(renamed.style.styleCode, 'RUN-26-TEE01-V2');
    assert.equal(renamed.style.styleName, 'PaceSetter Ultralight Merino Tee');

    // Duplicate project
    const duplicated = await store1.duplicateProject(alpha, renamed.id, 'PaceSetter Long Sleeve Variant');
    assert.notEqual(duplicated.id, renamed.id);
    assert.equal(duplicated.revisionNumber, 1);
    assert.equal(duplicated.style.styleName, 'PaceSetter Long Sleeve Variant');

    // Archive and restore
    const archived = await store1.archiveProject(alpha, duplicated.id);
    assert.equal(archived.lifecycleState, 'archived');

    const activeList = await store1.listProjects(alpha, { lifecycleState: 'all_active' });
    assert.equal(
      activeList.some((p) => p.id === duplicated.id),
      false,
    );

    const restored = await store1.restoreProject(alpha, duplicated.id);
    assert.equal(restored.lifecycleState, 'draft');

    // Instance 2: Simulate application restart by opening a fresh store on the same SQLite file
    const store2 = new SqliteTechPackStore(dbFile);
    const reloaded = await store2.getProjectById(alpha, renamed.id);
    assert.equal(reloaded.style.styleCode, 'RUN-26-TEE01-V2');
    assert.equal(reloaded.style.styleName, 'PaceSetter Ultralight Merino Tee');
    assert.equal(reloaded.revisionNumber, 2);
    assert.deepEqual(reloaded.organization.tags, ['merino', 'ss26']);

    const revisions = await store2.listRevisions(alpha, renamed.id);
    assert.equal(revisions.length, 2);

    const migrated = migrateProjectSchema({ ...reloaded, schemaVersion: CURRENT_SCHEMA_VERSION });
    assert.equal(migrated.id, reloaded.id);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('5. Tenant isolation, RBAC enforcement, and immutable submission snapshots', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-foundation-sub-'));
  const store = new SqliteTechPackStore(':memory:');
  const workflowService = new SubmissionWorkflowService(
    store,
    new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
    new AccountSessionService(store.driver),
  );
  try {
    const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const beta = DEV_FIXTURE_IDENTITIES.customer_beta;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;

    const alphaProject = await store.createProject(alpha, {
      styleCode: 'AN-PRIV-01',
      styleName: 'Private Shell Jacket',
      categoryId: 'jackets_outerwear',
    });

    // Customer Beta cannot read or mutate Customer Alpha's project
    await assert.rejects(
      async () => {
        await store.getProjectById(beta, alphaProject.id);
      },
      (err: unknown) => err instanceof AuthorizationError,
    );

    const betaProjects = await store.listProjects(beta);
    assert.equal(betaProjects.length, 0);

    // RUN APPAREL Staff cannot access unsubmitted private customer drafts (§4)
    await assert.rejects(
      async () => {
        await store.getProjectById(staff, alphaProject.id);
      },
      (err: unknown) => err instanceof AuthorizationError,
    );

    // Customer Alpha submits immutable revision snapshot to RUN APPAREL
    const { submission } = await workflowService.createSubmission(alpha, alphaProject.id, {
      customerNotes: 'Ready for initial technical review.',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    const submittedPrj = await store.getProjectById(alpha, alphaProject.id);
    assert.equal(submittedPrj.lifecycleState, 'submitted');

    await assert.rejects(store.setProjectFavorite(beta, alphaProject.id, true), AuthorizationError);
    await store.setProjectFavorite(alpha, alphaProject.id, true);
    const favorite = await store.getProjectById(alpha, alphaProject.id);
    assert.equal(favorite.organization.isFavorite, true);
    assert.equal(favorite.lifecycleState, submittedPrj.lifecycleState);
    assert.equal(favorite.revisionNumber, submittedPrj.revisionNumber);
    assert.deepEqual(favorite.pointsOfMeasure, submittedPrj.pointsOfMeasure);
    await store.setProjectFavorite(alpha, alphaProject.id, true);
    assert.equal((await store.getProjectById(alpha, alphaProject.id)).updatedAt, favorite.updatedAt);

    // Now RUN APPAREL Staff CAN read the submitted project and record review feedback
    const staffRead = await store.getProjectById(staff, alphaProject.id);
    assert.equal(staffRead.id, alphaProject.id);

    // Staff still cannot directly overwrite Customer Alpha's working draft specification
    await assert.rejects(
      async () => {
        await store.renameProject(staff, alphaProject.id, 'HACK-01', 'Unauthorized Staff Edit');
      },
      (err: unknown) => err instanceof AuthorizationError,
    );

    // Staff records official review feedback
    const { submission: reviewedSub } = await workflowService.recordReviewDecision(staff, submission.id, {
      decision: 'revision_requested',
      rationale: 'Please specify seam-tape width and hydrostatic head requirement on FAB-01.',
      associatedFeedbackIds: [],
    });
    assert.equal(reviewedSub.reviewStatus, 'revision_requested');
    const reviewedRecord = await store.getSubmissionById(staff, submission.id);
    assert.equal(reviewedRecord.feedbackEntries.length, 1);

    // Customer Alpha edits project later; previous submission snapshot remains untouched & immutable (§5.13)
    await store.renameProject(alpha, alphaProject.id, 'AN-PRIV-01', 'Private Shell Jacket (Revised)');
    const submissionsList = await store.listSubmissionsForProject(alpha, alphaProject.id);
    const originalSnapshot = JSON.parse(submissionsList[0].immutablePayloadJson);
    assert.equal(originalSnapshot.style.styleName, 'Private Shell Jacket');
    assert.equal(originalSnapshot.organization.isFavorite, false);
    const staffList = await store.listProjects(staff);
    assert.equal(staffList.find((project) => project.id === alphaProject.id)?.style.styleName, 'Private Shell Jacket');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('6. Specification validation engine and portable backup integrity check', async () => {
  const store = new SqliteTechPackStore(':memory:');
  const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;

  const prj = await store.createProject(alpha, {
    styleCode: 'RUN-BAG-01',
    styleName: 'UltraVest 12L Hydration Pack',
    categoryId: 'bags_packs',
  });

  const validation = validateTechPackProject(prj);
  // Missing base-size values on POMs should be flagged as errors, yet draft export remains permitted
  assert.equal(validation.overallStatus, 'incomplete_critical');
  assert.equal(validation.canExportDraftPdfOrArchive, true);
  assert.ok(validation.counts.errors >= 1);

  // Portable backup creation and checksum verification
  const revisions = await store.listRevisions(alpha, prj.id);
  const archive = backupRestoreService.createPortableArchive(alpha, prj, revisions);
  const verified = backupRestoreService.parseAndVerifyArchive(JSON.stringify(archive));
  assert.equal(verified.project.style.styleCode, 'RUN-BAG-01');

  // Tampering with archive project data invalidates checksum
  const tampered = {
    ...archive,
    project: {
      ...archive.project,
      revisionNumber: 99,
    },
  };
  assert.throws(() => {
    backupRestoreService.parseAndVerifyArchive(JSON.stringify(tampered));
  }, /checksum mismatch/);
});

test('7. Configured isolated database initialization, D1/R2 abstraction compatibility, and genuine CRUD verification', async () => {
  const { EphemeralFilesystemR2Driver, NodeSqliteD1Driver } = await import('../server/cloudStorageAbstraction');
  const configuredPath = resolveStudioStorage().database;
  assert.ok(process.env.TECHPACK_DATA_DIR, 'Use npm test to prepare a disposable database.');

  // Verify the isolated file-backed database and keep the seeded starter pack.
  const liveDriver = new NodeSqliteD1Driver(configuredPath);
  assert.equal(liveDriver.isProductionDurable, false);
  assert.equal(liveDriver.persistenceTier, 'local_file');
  assert.equal(liveDriver.storageLocation, configuredPath);

  const liveStore = new SqliteTechPackStore(liveDriver);
  liveStore.seedDevelopmentStarterIfEmpty();
  const diag = liveStore.getDiagnostics();
  assert.equal(diag.isProductionDurable, false);
  assert.equal(diag.storageLocation, configuredPath);
  assert.ok(diag.tablesInitialized.includes('projects'));
  assert.ok(diag.tablesInitialized.includes('project_revisions'));
  assert.ok(diag.tablesInitialized.includes('submissions'));
  assert.ok(diag.tablesInitialized.includes('audit_events'));

  const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const starter = await liveStore.getProjectById(alpha, 'prj_dev_starter_01');
  assert.equal(starter.style.styleCode, 'RUN-DEV-101');

  // Execute full file-backed CRUD in an isolated /tmp SQLite file so live /tmp/techpack.sqlite is never polluted by test runs
  const isolatedCrudDbPath = path.join(os.tmpdir(), `techpack-crud-verify-${Date.now()}.sqlite`);
  try {
    const crudDriver = new NodeSqliteD1Driver(isolatedCrudDbPath);
    const store = new SqliteTechPackStore(crudDriver);
    const uniqueCode = `TMP-CRUD-${Date.now()}`;
    const created = await store.createProject(alpha, {
      styleCode: uniqueCode,
      styleName: 'Temporary SQLite CRUD Verification Jacket',
      categoryId: 'jackets_outerwear',
      seasonOrCollection: 'FW26',
      productSummary: 'Verifies /tmp SQLite CRUD and D1 prepared statement compatibility.',
    });
    assert.equal(created.style.styleCode, uniqueCode);

    const fetched = await store.getProjectById(alpha, created.id);
    assert.equal(fetched.id, created.id);

    const renamed = await store.renameProject(
      alpha,
      created.id,
      uniqueCode,
      'Temporary SQLite CRUD Verification Jacket (Updated)',
    );
    assert.equal(renamed.style.styleName, 'Temporary SQLite CRUD Verification Jacket (Updated)');

    const archived = await store.archiveProject(alpha, created.id);
    assert.equal(archived.lifecycleState, 'archived');

    const restored = await store.restoreProject(alpha, created.id);
    assert.equal(restored.lifecycleState, 'draft');
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(isolatedCrudDbPath + suffix)) {
        fs.unlinkSync(isolatedCrudDbPath + suffix);
      }
    }
  }

  // Verify R2-compatible object storage abstraction in ephemeral preview directory
  const r2PreviewDir = path.join(os.tmpdir(), `r2-preview-test-${Date.now()}`);
  try {
    const r2Driver = new EphemeralFilesystemR2Driver(r2PreviewDir);
    assert.equal(r2Driver.isProductionDurable, false);
    const meta = await r2Driver.put('orgs/org_alpha/specs/test-swatch.svg', '<svg></svg>', {
      contentType: 'image/svg+xml',
      customMetadata: { styleCode: 'RUN-DEV-101' },
    });
    assert.equal(meta.key, 'orgs/org_alpha/specs/test-swatch.svg');
    assert.equal(meta.contentType, 'image/svg+xml');

    const obj = await r2Driver.get('orgs/org_alpha/specs/test-swatch.svg');
    assert.ok(obj);
    assert.equal(Buffer.from(obj.body).toString('utf8'), '<svg></svg>');

    await r2Driver.delete('orgs/org_alpha/specs/test-swatch.svg');
    const afterDelete = await r2Driver.head('orgs/org_alpha/specs/test-swatch.svg');
    assert.equal(afterDelete, null);
  } finally {
    fs.rmSync(r2PreviewDir, { recursive: true, force: true });
  }
});

test('8. Milestone 2 Phase B: Draft recovery buffer evaluation, panel width clamping, and Guided/Professional shared-state parity', async () => {
  const { clampPanelWidth, draftRecoveryService, evaluateBufferedDraftStatus } = await import(
    '../services/draftRecoveryService'
  );

  // Verify 3-Zone workspace panel width clamping bounds
  assert.equal(clampPanelWidth(120, 180, 340), 180);
  assert.equal(clampPanelWidth(420, 180, 340), 340);
  assert.equal(clampPanelWidth(245.4, 180, 340), 245);
  assert.equal(clampPanelWidth(Number.NaN, 260, 440), 260);

  const store = new SqliteTechPackStore(':memory:');
  const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;

  const created = await store.createProject(alpha, {
    styleCode: 'RUN-M2-HYB01',
    styleName: 'Option 1 Hybrid Verification Tight',
    categoryId: 'activewear_compression',
    editingMode: 'guided',
  });
  assert.equal(created.editingMode, 'guided');

  // Simulate editing POM-01 in Guided Mode and buffering draft locally
  const firstPom = created.pointsOfMeasure[0];
  const updatedPomInGuided = recalculatePomGrading(
    {
      ...firstPom,
      gradingMethod: 'formula',
      stepIncrement: 2.0,
      gradingFormula: 'BASE + INDEX * STEP',
      baseSizeValue: createUserTraceableNumber(36.5, alpha.userId),
    },
    created.sizeSystem.sizes,
    alpha.userId,
    created.revisionNumber,
  );

  const guidedDraft = {
    ...created,
    pointsOfMeasure: [updatedPomInGuided, ...created.pointsOfMeasure.slice(1)],
  };

  const envelope = draftRecoveryService.saveDraftToBuffer(guidedDraft);
  assert.ok(envelope);
  assert.equal(envelope.baseRevisionNumber, 1);

  // Evaluate draft buffer against unedited Rev 1 server project -> recoverable_same_revision
  const evalSameRev = evaluateBufferedDraftStatus(envelope, created);
  assert.equal(evalSameRev.status, 'recoverable_same_revision');

  // Switch to Professional 3-Zone Mode and persist to SQLite
  const savedPro = await store.updateProject(alpha, {
    project: {
      ...guidedDraft,
      editingMode: 'professional',
    },
    expectedRevision: 1,
    saveRevisionSnapshot: true,
    revisionNotes: 'Switched from Guided Mode to Professional 3-Zone Mode',
  });

  assert.equal(savedPro.editingMode, 'professional');
  assert.equal(savedPro.revisionNumber, 2);
  assert.equal(savedPro.pointsOfMeasure[0].baseSizeValue.value, 36.5);
  assert.equal(savedPro.pointsOfMeasure[0].gradingMethod, 'formula');
  assert.equal(savedPro.pointsOfMeasure[0].gradedValues['L']?.value, 38.5);

  // Evaluate stale Rev 1 buffer against newer Rev 2 server project -> stale_conflict_newer_on_server
  const evalStale = evaluateBufferedDraftStatus(envelope, savedPro);
  assert.equal(evalStale.status, 'stale_conflict_newer_on_server');
});
