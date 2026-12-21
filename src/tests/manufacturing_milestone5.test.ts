import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import {
  calculateBomEntryRequirement,
  createFictionalDemoProjectFixture,
  inspectColorwayDependencies,
  inspectCrossModuleRelationships,
  MANUFACTURING_DEMO_ARCHETYPES,
  OFFICIAL_STANDARDS_REFERENCES,
  removeColorwayWithSafeguard,
  synchronizeCrossModuleLinks,
  validateMaterialFiberComposition,
} from '../domain/manufacturingEngine';
import {
  convertDimensionUnit,
  convertPomUnit,
  detectPomFormulaCircularDependencies,
  evaluateGradingFormula,
  planBaseSizeChange,
  recalculateAllProjectPoms,
  recalculatePomGrading,
} from '../domain/measurementEngine';
import {
  applyTraceableNumberVerification,
  createUserTraceableNumber,
  createUserTraceableString,
  migrateProjectSchema,
  type PointOfMeasure,
  type TraceableString,
  updateTraceableNumberWithInvalidation,
  updateTraceableStringWithInvalidation,
} from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { DevelopmentBackupRecoveryService } from '../server/devBackupService';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { backupRestoreService } from '../services/backupService';
import { must } from './testHelpers';

const alphaActor = DEV_FIXTURE_IDENTITIES.customer_alpha;
const staffActor = DEV_FIXTURE_IDENTITIES.run_staff;

function createTempTestPaths(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `run-m5-${prefix}-`));
  return {
    dir,
    dbPath: path.join(dir, 'test-techpack.sqlite'),
    r2Dir: path.join(dir, 'r2-preview'),
    checkpointDir: path.join(dir, 'checkpoints'),
  };
}

// ============================================================================
// 1. SECTION 2 — BACKUP SECURITY REMEDIATION & SANITIZED DERIVATIVE VERIFICATION
// ============================================================================

test('Milestone 5 §2: VACUUM INTO raw security snapshot vs scrubbed & re-vacuumed sanitized SQLite derivative', async () => {
  const paths = createTempTestPaths('backup-sec');
  const store = new SqliteTechPackStore(paths.dbPath);
  store.seedDevelopmentStarterIfEmpty();

  // Seed sensitive auth & token data directly into the temporary SQLite database
  const secretHashMarker = 'SCRYPT_HASH_SECRET_MARKER_889900';
  const secretSaltMarker = 'SCRYPT_SALT_SECRET_MARKER_112233';
  const secretSessionHash = 'SESSION_TOKEN_HASH_SECRET_MARKER_445566';
  const secretInviteHash = 'INVITE_TOKEN_HASH_SECRET_MARKER_778899';
  const secretRecoveryHash = 'RECOVERY_TOKEN_HASH_SECRET_MARKER_001122';

  const seedDb = new DatabaseSync(paths.dbPath);
  const nowIso = new Date().toISOString();
  seedDb
    .prepare(
      `INSERT INTO users (id, email, display_name, role, organization_id, organization_name, password_hash, password_salt, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    )
    .run(
      'usr_sec_audit_01',
      'sec-audit@runapparel.test',
      'Sec Audit Admin',
      'admin',
      'org_customer_alpha',
      'Alpha Athletics Studio',
      secretHashMarker,
      secretSaltMarker,
      nowIso,
      nowIso,
    );

  seedDb
    .prepare(
      `INSERT INTO sessions (id, user_id, organization_id, role, token_hash, csrf_token, ip_address, user_agent, created_at, expires_at, last_active_at)
       VALUES (?, ?, 'org_customer_alpha', 'admin', ?, ?, '127.0.0.1', 'node-test', ?, ?, ?)`,
    )
    .run('ses_sec_audit_01', 'usr_sec_audit_01', secretSessionHash, 'csrf_secret_marker_999', nowIso, nowIso, nowIso);

  seedDb
    .prepare(
      `INSERT INTO invitations (id, email, role, organization_id, organization_name, token_hash, invited_by_user_id, status, created_at, expires_at)
       VALUES (?, 'invitee@customer.test', 'customer', 'org_customer_alpha', 'Alpha Athletics Studio', ?, 'usr_sec_audit_01', 'pending', ?, ?)`,
    )
    .run('inv_sec_audit_01', secretInviteHash, nowIso, nowIso);

  seedDb
    .prepare(
      `INSERT INTO password_recovery_tokens (id, user_id, token_hash, created_at, expires_at)
       VALUES (?, 'usr_sec_audit_01', ?, ?, ?)`,
    )
    .run('rec_sec_audit_01', secretRecoveryHash, nowIso, nowIso);

  seedDb
    .prepare(
      `INSERT INTO dev_email_outbox (id, recipient_email, subject, template_type, preview_body_text, action_token_preview_only, created_at)
       VALUES (?, 'invitee@customer.test', 'Secret Invite Link', 'invitation', 'https://example.test/invite?token=RAW_SECRET_LINK_999', 'RAW_SECRET_LINK_999', ?)`,
    )
    .run('eml_sec_audit_01', nowIso);
  seedDb.close();

  const backupSvc = new DevelopmentBackupRecoveryService(paths.dbPath, paths.r2Dir, paths.checkpointDir);
  const backupOut = backupSvc.createConsistentDevelopmentBackup('m5-security-test');

  // 1. Verify Raw `VACUUM INTO` Security Snapshot classification & permissions
  assert.equal(backupOut.manifest.rawSecuritySnapshotClassification.classification, 'SENSITIVE_FULL_SECURITY_BACKUP');
  assert.equal(backupOut.manifest.rawSecuritySnapshotClassification.fileModeOctal, '600');
  assert.equal(backupOut.manifest.rawSecuritySnapshotClassification.logicalCopyIncludesPasswordHashesAndSalts, true);

  // Confirm raw snapshot genuinely contains the seeded session row
  const rawDb = new DatabaseSync(backupOut.sqliteSnapshotPath, { readOnly: true });
  const rawSessionsCount = (rawDb.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number }).c;
  assert.equal(rawSessionsCount, 1);
  rawDb.close();

  // 2. Verify Sanitized SQLite Derivative (`sanitizedSqliteDerivativePath`)
  const sanVerify = backupSvc.verifySanitizedSqliteDerivative(backupOut.sanitizedSqliteDerivativePath);
  assert.equal(sanVerify.isFullySanitized, true);
  assert.equal(sanVerify.nonRedactedPasswordHashesCount, 0);
  assert.equal(sanVerify.nonRedactedPasswordSaltsCount, 0);
  assert.equal(sanVerify.remainingSessionRowsCount, 0);
  assert.equal(sanVerify.remainingInvitationRowsCount, 0);
  assert.equal(sanVerify.remainingRecoveryTokenRowsCount, 0);
  assert.equal(sanVerify.remainingDevEmailOutboxRowsCount, 0);
  assert.equal(sanVerify.sqliteIntegrityCheck, 'ok');
  assert.equal(sanVerify.fileModeOctal, '600');
  assert.equal(sanVerify.preservedProjectsCount >= 1, true);

  // Verify raw binary bytes of sanitizedSqliteDerivativePath contain ZERO occurrences of the secret strings
  // (confirming that VACUUM INTO purged deleted freelist pages)
  const sanitizedBinaryUtf8 = fs.readFileSync(backupOut.sanitizedSqliteDerivativePath, 'utf8');
  assert.equal(sanitizedBinaryUtf8.includes(secretHashMarker), false);
  assert.equal(sanitizedBinaryUtf8.includes(secretSaltMarker), false);
  assert.equal(sanitizedBinaryUtf8.includes(secretSessionHash), false);
  assert.equal(sanitizedBinaryUtf8.includes(secretInviteHash), false);
  assert.equal(sanitizedBinaryUtf8.includes(secretRecoveryHash), false);
  assert.equal(sanitizedBinaryUtf8.includes('RAW_SECRET_LINK_999'), false);

  // 3. Verify Isolated Restore from the Sanitized SQLite Derivative
  const isolatedRestore = backupSvc.verifyIsolatedRestore(backupOut.sanitizedSqliteDerivativePath);
  assert.equal(isolatedRestore.sqliteIntegrityCheck, 'ok');
  assert.equal(isolatedRestore.starterProjectPreserved, true);
  assert.equal(isolatedRestore.starterProjectOwnerUnchanged, true);

  void store;
  fs.rmSync(paths.dir, { recursive: true, force: true });
});

// ============================================================================
// 2. SECTIONS 5, 6 & 17 — MEASUREMENTS, GRADING, FORMULAS, UNITS & PROVENANCE
// ============================================================================

test('Milestone 5 §§5–6 & 17: Measurement types, asymmetric grading, cross-POM formulas, circular detection, manual override protection, exact 25.4mm conversion & verification invalidation', () => {
  const actorId = 'usr_test_designer';
  const nowIso = '2026-11-15T12:00:00.000Z';
  const initial = buildInitialCategoryStructures('tshirts_polos', actorId, nowIso);

  // 1. Verify initial template slots have ZERO invented dimensions (origin: missing, value: null)
  for (const pom of initial.pointsOfMeasure) {
    assert.equal(pom.baseSizeValue.value, null);
    assert.equal(pom.baseSizeValue.origin, 'missing');
    assert.equal(pom.baseSizeValue.verificationStatus, 'unverified');
  }

  // 2. Exact unit conversion: 10 in = 25.4 cm = 254 mm
  assert.equal(convertDimensionUnit(10, 'in', 'cm', 4), 25.4);
  assert.equal(convertDimensionUnit(10, 'in', 'mm', 4), 254);
  assert.equal(convertDimensionUnit(254, 'mm', 'in', 4), 10);

  // 3. Asymmetric per-size grading + manual override protection
  const basePom: PointOfMeasure = {
    ...initial.pointsOfMeasure[0],
    pomCode: 'POM-A01',
    dimensionType: 'finished_garment',
    gradingMethod: 'asymmetric_per_size',
    stepIncrement: 2.0,
    perSizeStepIncrements: {
      S: -1.5,
      XS: -1.5,
      L: 2.0,
      XL: 3.0,
    },
    manualSizeOverrides: {
      XL: true,
    },
    baseSizeValue: createUserTraceableNumber(52.0, actorId, nowIso),
    gradedValues: {
      XL: createUserTraceableNumber(59.5, actorId, nowIso), // Explicit manual override on XL
    },
  };

  const gradedKeepOverride = recalculatePomGrading(basePom, initial.sizeSystem.sizes, actorId, 1, nowIso, {
    forceOverwriteManualOverrides: false,
  });
  // Base M = 52.0; S = 52.0 - 1.5 = 50.5; XS = 50.5 - 1.5 = 49.0; L = 52.0 + 2.0 = 54.0; XL preserved at 59.5
  assert.equal(gradedKeepOverride.gradedValues.M.value, 52.0);
  assert.equal(gradedKeepOverride.gradedValues.S.value, 50.5);
  assert.equal(gradedKeepOverride.gradedValues.XS.value, 49.0);
  assert.equal(gradedKeepOverride.gradedValues.L.value, 54.0);
  assert.equal(gradedKeepOverride.gradedValues.XL.value, 59.5);
  assert.equal(gradedKeepOverride.gradedValues.XL.origin, 'user_supplied');

  // Force overwrite manual override when confirmed
  const gradedForceOverwrite = recalculatePomGrading(basePom, initial.sizeSystem.sizes, actorId, 1, nowIso, {
    forceOverwriteManualOverrides: true,
  });
  // Now XL = L (54.0) + 3.0 = 57.0
  assert.equal(gradedForceOverwrite.gradedValues.XL.value, 57.0);
  assert.equal(gradedForceOverwrite.gradedValues.XL.origin, 'calculated');

  // 4. Cross-POM formula evaluation & circular dependency detection
  const pomLength: PointOfMeasure = {
    ...initial.pointsOfMeasure[1],
    pomCode: 'POM-A02',
    gradingMethod: 'formula',
    stepIncrement: 1.0,
    gradingFormula: 'POM_A01 + 18 + INDEX * 1.5',
    baseSizeValue: createUserTraceableNumber(70.0, actorId, nowIso),
  };

  const { poms: multiRecalc, circularCycles } = recalculateAllProjectPoms(
    [gradedForceOverwrite, pomLength],
    initial.sizeSystem.sizes,
    actorId,
    1,
    nowIso,
  );
  assert.equal(circularCycles.length, 0);
  // For size L (INDEX = +1), POM_A01 = 54.0 -> POM-A02 = 54.0 + 18 + 1.5 = 73.5
  assert.equal(multiRecalc[1].gradedValues.L.value, 73.5);

  // Introduce a circular dependency between POM-A01 and POM-A02
  const cyclicA: PointOfMeasure = {
    ...gradedForceOverwrite,
    gradingMethod: 'formula',
    gradingFormula: 'POM_A02 - 18',
  };
  const cyclicB: PointOfMeasure = {
    ...pomLength,
    gradingMethod: 'formula',
    gradingFormula: 'POM_A01 + 18',
  };
  const cycles = detectPomFormulaCircularDependencies([cyclicA, cyclicB]);
  assert.equal(cycles.length, 2);

  // Formula error cases: division by zero, negative value prohibition, unknown variable
  assert.equal(evaluateGradingFormula('BASE / 0', { BASE: 50, INDEX: 1, STEP: 2 }).ok, false);
  assert.equal(
    evaluateGradingFormula('BASE - 100', {
      BASE: 50,
      INDEX: 1,
      STEP: 2,
      allowNegativeResult: false,
    }).ok,
    false,
  );
  assert.equal(evaluateGradingFormula('BASE + UNKNOWN_VAR', { BASE: 50, INDEX: 1, STEP: 2 }).ok, false);

  // 5. POM Unit Conversion preserves provenance and converts base, tolerances, steps, and graded values
  const convertedIn = convertPomUnit(gradedForceOverwrite, 'in', actorId, 2, nowIso);
  assert.equal(convertedIn.unit, 'in');
  assert.equal(convertedIn.baseSizeValue.calculationMeta?.method, 'unit_conversion');

  // 6. Role-governed provenance & automatic verification invalidation on edit
  assert.throws(() => {
    applyTraceableNumberVerification(
      gradedForceOverwrite.baseSizeValue,
      { userId: actorId, role: 'customer' },
      {
        method: 'factory_pp_sample',
        basis: 'Customer attempting factory sample approval',
        revisionNumber: 1,
      },
    );
  }, /Role "customer" cannot record "factory_pp_sample"/);

  const staffVerified = applyTraceableNumberVerification(
    gradedForceOverwrite.baseSizeValue,
    { userId: 'usr_staff_01', displayName: 'Staff Reviewer', role: 'staff' },
    {
      method: 'factory_pp_sample',
      basis: 'Measured PP Sample Tag #PP-2026-09',
      revisionNumber: 2,
      nowIso,
    },
  );
  assert.equal(staffVerified.verificationStatus, 'factory_approved');
  assert.equal(staffVerified.verificationMeta?.isFactoryApproved, true);

  // Editing the verified number automatically invalidates verification
  const editedAfterVerify = updateTraceableNumberWithInvalidation(
    staffVerified,
    53.5,
    actorId,
    '2026-11-16T00:00:00.000Z',
  );
  assert.equal(editedAfterVerify.verificationStatus, 'unverified');
  assert.equal(editedAfterVerify.origin, 'user_supplied');
  assert.equal(editedAfterVerify.verificationMeta?.isFactoryApproved, false);
  assert.equal(Boolean(editedAfterVerify.verificationMeta?.invalidatedAt), true);

  // Same for TraceableString verification & invalidation
  const strSpec = createUserTraceableString('88% Recycled Polyester / 12% Elastane', actorId, nowIso);
  const verifiedStr: TraceableString = {
    ...strSpec,
    origin: 'verified',
    verificationStatus: 'verified',
    verifiedBy: 'usr_staff_01',
    verifiedAt: nowIso,
    verificationMeta: {
      verifiedBy: 'usr_staff_01',
      verifiedByRole: 'staff',
      verifiedAt: nowIso,
      verificationBasis: 'SGS Fiber Report #SGS-8812',
      verificationMethod: 'laboratory_test_report',
      verifiedRevision: 2,
      verifiedValueSnapshot: strSpec.value,
      isFactoryApproved: false,
    },
  };
  assert.equal(verifiedStr.verificationStatus, 'verified');
  const invalidatedStr = updateTraceableStringWithInvalidation(verifiedStr, '90% Polyester / 10% Elastane', actorId);
  assert.equal(invalidatedStr.verificationStatus, 'unverified');
  assert.equal(Boolean(invalidatedStr.verificationMeta?.invalidatedAt), true);
});

// ============================================================================
// 3. SECTIONS 7, 8, 10 & 16 — MATERIALS, BOM, COLORWAY SAFEGUARDS & CROSS-LINKS
// ============================================================================

test('Grading uses current measurements in size order and preserves their meaning when changing units', () => {
  const actor = 'fixture';
  const now = '2026-11-27T00:00:00.000Z';
  const {
    pointsOfMeasure: [template],
    sizeSystem,
  } = buildInitialCategoryStructures('tshirts_polos', actor, now);
  const create = (
    pomCode: string,
    unit: PointOfMeasure['unit'],
    base: number,
    changes: Partial<PointOfMeasure>,
  ): PointOfMeasure => ({
    ...template,
    id: pomCode,
    pomCode,
    unit,
    baseSizeValue: createUserTraceableNumber(base, actor, now),
    ...changes,
  });
  const first = create('AUD-A', 'mm', 500, {
    gradingMethod: 'asymmetric_per_size',
    stepIncrement: 20,
    perSizeStepIncrements: { L: 25 },
  });
  const second = create('AUD-B', 'cm', 52, { gradingMethod: 'formula', gradingFormula: 'aud_a + 2' });
  const third = create('AUD-C', 'cm', 53, { gradingMethod: 'formula', gradingFormula: 'AUD_B + 1' });
  const calculate = (rows: PointOfMeasure[]) => recalculateAllProjectPoms(rows, sizeSystem.sizes, actor, 1, now);
  const results = (rows: PointOfMeasure[]) => rows.map((row) => row.gradedValues.L?.value ?? null);

  const { poms } = calculate([third, second, first]);
  assert.deepEqual(results(poms), [55.5, 54.5, 525]);

  const converted = calculate(poms.map((pom) => convertPomUnit(pom, 'mm', actor, 1, now))).poms;
  assert.deepEqual(results(converted), [555, 545, 525]);
  assert.equal(converted[0].gradingFormulaUnit, 'cm');
  const allCm = calculate(converted.map((pom) => convertPomUnit(pom, 'cm', actor, 1, now))).poms;
  assert.deepEqual(results(allCm), [55.5, 54.5, 52.5]);
  assert.equal(allCm[2].perSizeStepIncrements?.L, 2.5);

  const broken = calculate([poms[0], { ...poms[1], gradingFormula: 'BASE / 0' }, poms[2]]);
  assert.deepEqual(results(broken.poms), [null, null, 525]);
  assert.match(broken.issues.get(second.id)?.get('L') ?? '', /division by zero/i);
  assert.match(broken.issues.get(third.id)?.get('L') ?? '', /AUD_B/);
  const noBase = calculate([
    poms[0],
    poms[1],
    { ...poms[2], baseSizeValue: createUserTraceableNumber(null, actor, now) },
  ]);
  assert.deepEqual(results(noBase.poms), [null, null, null]);

  const locked = {
    ...poms[1],
    gradingFormula: 'BASE / 0',
    manualSizeOverrides: { L: true },
    gradedValues: { ...poms[1].gradedValues, L: createUserTraceableNumber(60, actor, now) },
  };
  assert.deepEqual(results(calculate([poms[0], locked, poms[2]]).poms), [61, 60, 525]);

  const cycle = calculate([poms[0], { ...poms[1], gradingFormula: 'AUD_B + 1' }, poms[2]]);
  assert.deepEqual(
    cycle.circularCycles.map((c) => c.pomCode),
    ['AUD-B'],
  );
  assert.deepEqual(results(cycle.poms), [null, null, 525]);
});

test('Changing the base size keeps direct measurements on their sizes and previews recalculated cells', () => {
  const fixture = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const sizes = fixture.sizeSystem.sizes;
  const [asymmetric, formula, manual] = fixture.pointsOfMeasure;
  const sample = (value: number) => createUserTraceableNumber(value, 'fixture');
  const rowA: PointOfMeasure = {
    ...asymmetric,
    gradingMethod: 'asymmetric_per_size',
    perSizeStepIncrements: { S: -4, L: 2, XL: 3 },
    stepIncrement: 1,
    baseSizeValue: sample(68),
    gradedValues: {},
  };
  const rowB: PointOfMeasure = {
    ...formula,
    gradingMethod: 'formula',
    gradingFormula: 'BASE + INDEX * INDEX',
    baseSizeValue: sample(50),
    gradedValues: {},
  };
  const rowC: PointOfMeasure = {
    ...manual,
    gradingMethod: 'manual',
    baseSizeValue: sample(30),
    gradedValues: {},
  };
  const graded = recalculateAllProjectPoms([rowA, rowB, rowC], sizes, 'fixture', 1).poms;
  const project = { ...fixture, pointsOfMeasure: graded };
  const candidate = must(
    sizes.find((size) => size.code === 'L'),
    'size L',
  );
  const plan = planBaseSizeChange(project, candidate.id, 'fixture');
  assert.ok(plan);
  assert.equal(plan.missing, 1);
  assert.equal(plan.nextSize.code, 'L');
  assert.equal(plan.draft.sizeSystem.sizes.find((size) => size.isBaseSize)?.code, 'L');
  assert.equal(project.sizeSystem.sizes.find((size) => size.isBaseSize)?.code, 'M');
  assert.equal(plan.draft.pointsOfMeasure[0].baseSizeValue.value, 70);
  assert.equal(plan.draft.pointsOfMeasure[0].gradedValues.M.value, 68);
  assert.equal(plan.draft.pointsOfMeasure[0].gradedValues.XL.value, 73);
  assert.equal(plan.draft.pointsOfMeasure[0].perSizeStepIncrements?.M, -2);
  assert.equal(plan.draft.pointsOfMeasure[1].gradedValues.M.value, 50);
  assert.deepEqual(
    plan.changes.find((change) => change.pomId === rowB.id && change.size === 'XL'),
    {
      pomId: rowB.id,
      name: rowB.name,
      size: 'XL',
      unit: rowB.unit,
      before: 54,
      after: 52,
    },
  );
  assert.equal(plan.draft.pointsOfMeasure[2].baseSizeValue.value, null);
  assert.equal(plan.draft.pointsOfMeasure[2].gradedValues.M.value, 30);

  const reference = {
    ...graded[0],
    pomCode: 'BASE-REF',
    gradedValues: { ...graded[0].gradedValues, L: sample(75) },
  };
  const dependent = { ...graded[1], gradingFormula: 'BASE_REF + 1' };
  const linkedPlan = planBaseSizeChange(
    { ...project, pointsOfMeasure: [reference, dependent] },
    candidate.id,
    'fixture',
  );
  assert.equal(linkedPlan?.draft.pointsOfMeasure[0].baseSizeValue.value, 75);
  assert.equal(linkedPlan?.draft.pointsOfMeasure[1].baseSizeValue.value, 76);
});

test('Milestone 5 §§7, 8, 10 & 16: Fiber composition totals, BOM waste/variant calculations, colorway deletion guard & cross-module links', () => {
  const demoJacket = createFictionalDemoProjectFixture('technical_outerwear_jacket');

  // 1. Fiber composition validation
  const validMat = must(demoJacket.materials, 'demoJacket materials')[0];
  assert.equal(validateMaterialFiberComposition(validMat).status, 'valid_complete_100');

  const partialMat = {
    ...validMat,
    compositionFibers: [{ fiberName: 'Nylon', percentage: 65 }],
  };
  assert.equal(validateMaterialFiberComposition(partialMat).status, 'incomplete_partial_draft');

  const over100Mat = {
    ...validMat,
    compositionFibers: [
      { fiberName: 'Nylon', percentage: 80 },
      { fiberName: 'Elastane', percentage: 30 },
    ],
  };
  assert.equal(validateMaterialFiberComposition(over100Mat).status, 'invalid_exceeds_100');

  // 2. BOM net + waste-adjusted gross calculation across sizes
  const shellBom = demoJacket.bomEntries[0]; // net 1.35m, waste 5% -> gross = 1.35 * 1.05 = 1.4175m
  const bomCalc = calculateBomEntryRequirement(
    shellBom,
    demoJacket.sizeSystem.sizes.map((s) => s.code),
  );
  assert.equal(bomCalc.netConsumptionPerUnit, 1.35);
  assert.equal(bomCalc.wasteAllowancePct, 5);
  assert.equal(bomCalc.grossRequirementPerUnit, 1.4175);
  const unsetWaste = calculateBomEntryRequirement({ ...shellBom, wasteAllowancePct: undefined }, ['M']);
  assert.equal(unsetWaste.netConsumptionPerUnit, 1.35);
  assert.equal(unsetWaste.wasteAllowancePct, null);
  assert.equal(unsetWaste.grossRequirementPerUnit, null);
  assert.equal(unsetWaste.sizeSpecificGrossRequirements.M.grossQuantity, null);

  // 3. Colorway dependency inspection & safeguard against silent deletion
  const cw1Id = demoJacket.colorways[0].id;
  const depReport = inspectColorwayDependencies(demoJacket, cw1Id);
  assert.equal(depReport.totalDependentReferences > 0, true);

  const blockedDelete = removeColorwayWithSafeguard(demoJacket, cw1Id, {
    explicitResolution: 'block_if_referenced',
  });
  assert.equal(blockedDelete.ok, false);

  const explicitDetachDelete = removeColorwayWithSafeguard(demoJacket, cw1Id, {
    explicitResolution: 'detach_dependent_references',
  });
  assert.equal(explicitDetachDelete.ok, true);
  if (explicitDetachDelete.ok) {
    assert.equal(
      explicitDetachDelete.project.colorways.some((c) => c.id === cw1Id),
      false,
    );
    assert.equal(inspectCrossModuleRelationships(explicitDetachDelete.project).length, 0);
  }

  // 4. Broken cross-module reference detection
  const brokenProject = {
    ...demoJacket,
    bomEntries: demoJacket.bomEntries.map((b, i) => (i === 0 ? { ...b, materialId: 'mat_non_existent_999' } : b)),
  };
  const brokenLinks = inspectCrossModuleRelationships(brokenProject);
  assert.equal(
    brokenLinks.some((l) => l.relationshipType === 'bom_to_material'),
    true,
  );
  const valReport = validateTechPackProject(brokenProject);
  assert.equal(
    valReport.findings.some((f) => f.ruleId === 'VAL-XREF-001' && f.severity === 'error'),
    true,
  );
});

// ============================================================================
// 4. SECTION 20 & 24.5 — SIX PRODUCT ARCHETYPES END-TO-END PERSISTENCE & ARCHIVE
// ============================================================================

test('Milestone 5 §§15, 20 & 24.5: All 6 fictional product archetypes pass validation, SQLite persistence, revision restore, submission freeze & archive round-trip', async () => {
  const paths = createTempTestPaths('archetypes');
  const store = new SqliteTechPackStore(paths.dbPath);
  const workflowService = new SubmissionWorkflowService(
    store,
    new EphemeralFilesystemR2Driver(paths.r2Dir),
    new AccountSessionService(store.driver),
  );

  assert.equal(MANUFACTURING_DEMO_ARCHETYPES.length, 6);
  assert.equal(Boolean(OFFICIAL_STANDARDS_REFERENCES['ISO 13935-2:2026']), true);
  assert.equal(Boolean(OFFICIAL_STANDARDS_REFERENCES['ISO 3758:2023']), true);
  assert.equal(Boolean(OFFICIAL_STANDARDS_REFERENCES['ISO 8559-2:2025']), true);
  assert.equal(Boolean(OFFICIAL_STANDARDS_REFERENCES['ASTM D5219-25']), true);

  for (const arch of MANUFACTURING_DEMO_ARCHETYPES) {
    const fixture = createFictionalDemoProjectFixture(arch.archetypeId, alphaActor.userId, alphaActor.organizationId);
    assert.equal(fixture.isDemoFixture, true);

    // Add an unknown custom property on a custom field to verify schema preservation (z.looseObject())
    const withCustomUnknownProp = migrateProjectSchema({
      ...fixture,
      customSections: fixture.customSections.map((sec) => ({
        ...sec,
        customSectionPluginMeta: 'preserved_section_meta_v1',
        fields: sec.fields.map((fld) => ({
          ...fld,
          customVendorExtensionKey: 'preserved_field_extension_42',
        })),
      })),
    });

    const synced = synchronizeCrossModuleLinks(withCustomUnknownProp);
    const report = validateTechPackProject(synced);
    assert.equal(
      report.counts.errors,
      0,
      `Expected 0 critical validation errors on archetype ${arch.archetypeId}, got: ${JSON.stringify(
        report.findings.filter((f) => f.severity === 'error'),
      )}`,
    );

    // Create & save into SQLite store
    const created = await store.createProject(alphaActor, {
      categoryId: arch.categoryId,
      styleCode: synced.style.styleCode,
      styleName: synced.style.styleName,
    });

    const saved = await store.updateProject(alphaActor, {
      project: {
        ...synced,
        id: created.id,
        revisionNumber: created.revisionNumber,
      },
      saveRevisionSnapshot: true,
      revisionNotes: `Milestone 5 E2E verification for ${arch.archetypeId}`,
    });

    assert.equal(saved.materials?.length, 2);
    assert.equal((saved.qualityRequirements?.length ?? 0) > 0, true);
    assert.equal(
      (saved.customSections[0]?.fields[0] as Record<string, unknown>)?.customVendorExtensionKey,
      'preserved_field_extension_42',
    );

    // Create immutable submission snapshot
    const { submission } = await workflowService.createSubmission(alphaActor, saved.id, {
      customerNotes: `Submitting ${arch.styleCode} for factory review`,
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    assert.equal(submission.submittedRevision, saved.revisionNumber);

    // Verify staff can read frozen snapshot
    const fetchedSub = await store.getSubmissionById(staffActor, submission.id);
    const frozenProj = migrateProjectSchema(JSON.parse(fetchedSub.immutablePayloadJson));
    assert.equal(frozenProj.materials?.length, 2);

    // Export and verify portable archive (.runpack.json)
    const revisions = await store.listRevisions(alphaActor, saved.id);
    const archive = backupRestoreService.createPortableArchive(alphaActor, saved, revisions);
    const verifiedArchive = backupRestoreService.parseAndVerifyArchive(JSON.stringify(archive));
    assert.equal(verifiedArchive.project.materials?.length, 2);
    assert.equal(verifiedArchive.project.pointsOfMeasure.length, saved.pointsOfMeasure.length);
  }

  fs.rmSync(paths.dir, { recursive: true, force: true });
});

// ============================================================================
// 5. SECTION 25 — HIGH-COMPLEXITY MANUFACTURING SPECIFICATION BENCHMARK
// ============================================================================

test('Milestone 5 §25: High-complexity manufacturing benchmark (210 POMs, 8 sizes, 6 colorways, 65 BOM items, 45 construction ops, 24 quality/artwork specs)', async () => {
  const paths = createTempTestPaths('perf-bench');
  const store = new SqliteTechPackStore(paths.dbPath);
  const actorId = alphaActor.userId;
  const nowIso = new Date().toISOString();

  const baseProject = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    actorId,
    alphaActor.organizationId,
    nowIso,
  );

  // Expand to 8 sizes
  const eightSizes = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL'].map((code, idx) => ({
    id: `sz_bench_${idx}`,
    code,
    label: `Size ${code}`,
    sortOrder: idx,
    isBaseSize: code === 'M',
    applicable: true,
  }));

  // Generate 210 POM rows across incremental, asymmetric, and formula grading
  const manyPoms: PointOfMeasure[] = Array.from({ length: 210 }, (_, idx) => ({
    id: `pom_bench_${idx + 1}`,
    pomCode: `POM_${String(idx + 1).padStart(3, '0')}`,
    name: `Benchmark Dimension Point #${idx + 1}`,
    measurementMethod: 'Standard flat table inspection measurement',
    dimensionType: 'finished_garment',
    unit: 'cm',
    precisionDecimals: 2,
    allowNegativeValues: false,
    sortOrder: idx,
    toleranceMinus: createUserTraceableNumber(-0.5, actorId, nowIso),
    tolerancePlus: createUserTraceableNumber(0.5, actorId, nowIso),
    gradingMethod: idx % 3 === 0 ? 'incremental' : idx % 3 === 1 ? 'asymmetric_per_size' : 'formula',
    stepIncrement: 1.5,
    perSizeStepIncrements: {
      XXS: -1.5,
      XS: -1.5,
      S: -1.5,
      L: 2.0,
      XL: 2.0,
      '2XL': 2.5,
      '3XL': 2.5,
    },
    gradingFormula: idx % 3 === 2 ? 'BASE + INDEX * STEP' : undefined,
    baseSizeValue: createUserTraceableNumber(40 + (idx % 30), actorId, nowIso),
    gradedValues: {},
    linkedDrawingAnnotationIds: [],
    notes: '',
  }));

  // 6 Colorways
  const sixColorways = Array.from({ length: 6 }, (_, idx) => ({
    ...baseProject.colorways[0],
    id: `cw_bench_${idx + 1}`,
    code: `CW-0${idx + 1}`,
    name: `Benchmark Shade #${idx + 1}`,
  }));

  // 65 BOM Entries
  const sixtyFiveBoms = Array.from({ length: 65 }, (_, idx) => ({
    ...baseProject.bomEntries[0],
    id: `bom_bench_${idx + 1}`,
    partCode: `PART-${String(idx + 1).padStart(3, '0')}`,
    componentName: `Benchmark Component #${idx + 1}`,
    applicableColorwayIds: sixColorways.map((c) => c.id),
    colorwayMappings: Object.fromEntries(sixColorways.map((cw) => [cw.id, `${cw.code} Lab-Dip Approved`])),
  }));

  // 45 Construction Operations
  const fortyFiveCon = Array.from({ length: 45 }, (_, idx) => ({
    ...baseProject.constructionSpecs[0],
    id: `con_bench_${idx + 1}`,
    sequenceNumber: idx + 1,
    operationCode: `OP-${String(idx + 1).padStart(3, '0')}`,
    areaOrSeam: `Benchmark Seam Assembly #${idx + 1}`,
    componentRefs: [sixtyFiveBoms[0].id],
  }));

  // 12 Artwork + 12 Quality records (24 total)
  const twelveDecorations = Array.from({ length: 12 }, (_, idx) => ({
    ...baseProject.decorationSpecs[0],
    id: `dec_bench_${idx + 1}`,
    code: `ART-${String(idx + 1).padStart(2, '0')}`,
    applicableColorwayIds: sixColorways.map((c) => c.id),
  }));
  const twelveQuality = Array.from({ length: 12 }, (_, idx) => ({
    ...must(baseProject.qualityRequirements, 'qualityRequirements')[0],
    id: `qa_bench_${idx + 1}`,
    code: `QA-${String(idx + 1).padStart(2, '0')}`,
    linkedEntitySection: 'measurements' as const,
    linkedEntityId: `pom_bench_${idx + 1}`,
  }));

  // Benchmark 1: Multi-size grading recalculation across 210 POMs × 8 sizes (1,680 cells)
  const t0Grade = performance.now();
  const { poms: graded210, circularCycles } = recalculateAllProjectPoms(manyPoms, eightSizes, actorId, 1, nowIso);
  const gradeMs = performance.now() - t0Grade;
  assert.equal(circularCycles.length, 0);
  assert.equal(graded210.length, 210);
  assert.equal(Object.keys(graded210[0].gradedValues).length, 8);
  assert.equal(gradeMs < 1000, true, `Expected grading < 1000ms, took ${gradeMs}ms`);

  const highComplexityProject = {
    ...baseProject,
    sizeSystem: {
      ...baseProject.sizeSystem,
      sizes: eightSizes,
    },
    pointsOfMeasure: graded210,
    colorways: sixColorways,
    bomEntries: sixtyFiveBoms,
    constructionSpecs: fortyFiveCon,
    decorationSpecs: twelveDecorations,
    qualityRequirements: twelveQuality,
    packagingConfig: baseProject.packagingConfig
      ? {
          ...baseProject.packagingConfig,
          variantPackagingOverrides: {
            [sixColorways[0].id]: 'Benchmark variant packaging note',
          },
        }
      : undefined,
    drawings: baseProject.drawings.map((drw) => ({
      ...drw,
      annotations: drw.annotations.map((ann, idx) => ({
        ...ann,
        linkedPomId: ann.linkedPomId ? (graded210[idx]?.id ?? graded210[0].id) : undefined,
        linkedBomId: ann.linkedBomId ? sixtyFiveBoms[0].id : undefined,
        linkedConstructionId: ann.linkedConstructionId ? fortyFiveCon[0].id : undefined,
      })),
    })),
  };

  // Benchmark 2: Full Specification Validation Engine across all modules
  const t0Val = performance.now();
  const valReport = validateTechPackProject(highComplexityProject);
  const valMs = performance.now() - t0Val;
  assert.equal(valReport.counts.errors, 0);
  assert.equal(valMs < 1000, true, `Expected validation < 1000ms, took ${valMs}ms`);

  // Benchmark 3: SQLite Save & Reload round-trip
  const created = await store.createProject(alphaActor, {
    categoryId: 'jackets_outerwear',
    styleCode: 'BENCH-210',
    styleName: 'High-Complexity 210-POM Benchmark Jacket',
  });

  const t0Save = performance.now();
  const saved = await store.updateProject(alphaActor, {
    project: {
      ...highComplexityProject,
      id: created.id,
      revisionNumber: created.revisionNumber,
    },
    saveRevisionSnapshot: true,
    revisionNotes: '210-POM benchmark snapshot',
  });
  const saveMs = performance.now() - t0Save;
  assert.equal(saved.pointsOfMeasure.length, 210);
  assert.equal(saved.bomEntries.length, 65);
  assert.equal(saved.constructionSpecs.length, 45);
  assert.equal(saveMs < 2000, true, `Expected SQLite save < 2000ms, took ${saveMs}ms`);

  fs.rmSync(paths.dir, { recursive: true, force: true });
});
