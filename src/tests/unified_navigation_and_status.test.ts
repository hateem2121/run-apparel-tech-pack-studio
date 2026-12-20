import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import { ComplianceProfileSchema, TARGET_MARKET_LABELS, TargetMarketSchema } from '../domain/complianceSchemas';
import { factoryCommentFindings } from '../domain/factoryCommentEngine';
import { FactoryCommentSchema } from '../domain/factoryCommentSchemas';
import { buildMarketLabelSheet, labelSheetFindings } from '../domain/labelSheetEngine';
import { inspectCrossModuleRelationships } from '../domain/manufacturingEngine';
import { recalculateAllProjectPoms } from '../domain/measurementEngine';
import { productSafetyFindings } from '../domain/productSafetyEngine';
import { signOffFindings } from '../domain/sampleEngine';
import { SampleRoundSchema } from '../domain/sampleSchemas';
import { createUserTraceableNumber, TechPackProjectSchema } from '../domain/schemas';
import { SHARED_STEPS, sharedStepName } from '../domain/stepNames';
import { validateTechPackProject } from '../domain/validationEngine';
import { stepStatus } from '../ui/editor/stepStatus';
import { isSamplesVisibleForProject } from '../ui/editor/steps';
import { must } from './testHelpers';

function makeProject() {
  const now = '2026-12-17T00:00:00.000Z';
  const s = buildInitialCategoryStructures('tshirts_polos', 'usr_1', now, 'cm');
  return TechPackProjectSchema.parse({
    id: 'prj_nav_1',
    schemaVersion: '1.0.0',
    organizationId: 'org_1',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 1,
    style: { styleCode: 'RUN-NAV-01', styleName: 'Nav Tee', productSummary: 'Heavy tee', categoryId: 'tshirts_polos' },
    organization: { folder: 'General Development' },
    baseMeasurementUnit: 'cm',
    sizeSystem: s.sizeSystem,
    pointsOfMeasure: s.pointsOfMeasure,
    bomEntries: s.bomEntries,
    constructionSpecs: s.constructionSpecs,
    drawings: s.drawings,
    createdAt: now,
    updatedAt: now,
    lastSavedByUserId: 'usr_1',
  });
}

test('Step 2 measurements does not show done when blocking measurement errors exist', () => {
  const now = '2026-12-17T00:00:00.000Z';
  const base = makeProject();
  // Fill every POM with a value, but make POM 1 and POM 2 share the exact same pomCode (VAL-POM-004 error)
  const broken = {
    ...base,
    pointsOfMeasure: base.pointsOfMeasure.map((pom, idx) => ({
      ...pom,
      pomCode: idx <= 1 ? 'DUP-01' : pom.pomCode,
      baseSizeValue: createUserTraceableNumber(50 + idx, 'usr_1', now),
    })),
  };
  const report = validateTechPackProject(broken);
  const status = stepStatus(broken, report);
  assert.equal(status.measurements.done, false, 'Step 2 must not be marked done while blocking errors exist');
});

test('Samples step stays hidden on fresh pre-submission drafts and appears once submitted or when sample rounds exist', () => {
  const draft = makeProject();
  assert.equal(isSamplesVisibleForProject(draft, 0), false);
  assert.equal(isSamplesVisibleForProject(draft, 1), true);
  assert.equal(
    isSamplesVisibleForProject(
      {
        ...draft,
        sampleRounds: [
          SampleRoundSchema.parse({
            id: 'sr_1',
            roundNumber: 1,
            stage: 'proto',
            label: 'Proto 1',
            sizeCode: 'M',
            cutFromRevisionNumber: 1,
            createdAt: '2026-12-17T00:00:00.000Z',
            createdByUserId: 'usr_1',
          }),
        ],
      },
      0,
    ),
    true,
  );
});

test('TargetMarketSchema supports expanded global markets (AU, NZ, JP, PK, ROW, CUSTOM) with customMarketLabel', () => {
  for (const code of ['AU', 'NZ', 'JP', 'PK', 'ROW', 'CUSTOM'] as const) {
    assert.ok(TargetMarketSchema.safeParse(code).success, `Market ${code} should be supported`);
    assert.ok(TARGET_MARKET_LABELS[code], `Label for ${code} should exist`);
  }
  const profile = ComplianceProfileSchema.parse({
    targetMarkets: ['UK', 'PK', 'CUSTOM'],
    customMarketLabel: 'Brazil',
  });
  assert.equal(profile.customMarketLabel, 'Brazil');
});

test('domain engines emit canonical SHARED_STEPS names and no legacy tab labels', () => {
  const now = '2026-12-17T00:00:00.000Z';
  const legacyTabPattern =
    /Measurements and grading|Samples and approvals|Markets and compliance|Style Identification|Weights and batches tab|Children['’]s wear tab|Size labels tab|Label sheets|\bMaterials and colours\b/i;

  const base = makeProject();
  const canonicalNames = new Set<string>(SHARED_STEPS.map((step) => step.name));
  assert.ok(canonicalNames.has(sharedStepName('style')));
  assert.ok(canonicalNames.has(sharedStepName('measurements')));
  assert.ok(canonicalNames.has(sharedStepName('materials')));
  assert.ok(canonicalNames.has(sharedStepName('sewing')));
  assert.ok(canonicalNames.has(sharedStepName('markets')));
  assert.ok(canonicalNames.has(sharedStepName('samples')));

  // VAL-ID-002, VAL-POM-004, VAL-GRD-006
  const applicableSizes = base.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const seededPoms = base.pointsOfMeasure.map((pom, idx) =>
    idx === 0
      ? {
          ...pom,
          pomCode: 'DUP-01',
          gradingMethod: 'incremental' as const,
          stepIncrement: 2,
          baseSizeValue: createUserTraceableNumber(50, 'usr_1', now),
        }
      : idx === 1
        ? {
            ...pom,
            pomCode: 'DUP-01',
            baseSizeValue: createUserTraceableNumber(51, 'usr_1', now),
          }
        : pom,
  );
  const { poms: recalculated } = recalculateAllProjectPoms(seededPoms, applicableSizes, 'usr_1', 1, now);
  const nonBaseSize = must(
    applicableSizes.find((s) => !s.isBaseSize),
    'nonBaseSize',
  ).code;
  const withValidationIssues = {
    ...base,
    style: { ...base.style, categoryId: 'custom_category' as const, customCategoryName: '' },
    pointsOfMeasure: recalculated.map((pom, idx) =>
      idx === 0
        ? {
            ...pom,
            gradedValues: {
              ...pom.gradedValues,
              [nonBaseSize]: {
                ...pom.gradedValues[nonBaseSize],
                value: (pom.gradedValues[nonBaseSize]?.value ?? 50) + 5,
                origin: 'calculated' as const,
              },
            },
          }
        : pom,
    ),
  };
  const report = validateTechPackProject(withValidationIssues);
  const valId002 = report.findings.find((f) => f.ruleId === 'VAL-ID-002');
  const valPom004 = report.findings.find((f) => f.ruleId === 'VAL-POM-004');
  const valGrd006 = report.findings.find((f) => f.ruleId === 'VAL-GRD-006');
  assert.ok(valId002?.remediationHint.includes(sharedStepName('style')));
  assert.ok(valPom004?.remediationHint.includes(sharedStepName('measurements')));
  assert.ok(valGrd006?.remediationHint.includes(sharedStepName('measurements')));

  // FAC-001
  const facFindings = factoryCommentFindings({
    factoryComments: [
      FactoryCommentSchema.parse({
        id: 'fc_1',
        source: 'reading_copy_file',
        author: 'Factory QA',
        about: 'Seams',
        text: 'Please confirm stitch density.',
        receivedAt: now,
        receivedByUserId: 'usr_1',
      }),
    ],
  });
  assert.ok(facFindings[0]?.remediationHint.includes(sharedStepName('samples')));

  // LBL-001, size designation note, KID-001, SZL-001, SGN-001
  const complianceProject = {
    ...base,
    bomEntries: base.bomEntries.map((entry, idx) =>
      idx === 0 ? { ...entry, componentCategory: 'drawcord_cordlock' as const, materialId: 'mat_missing_id' } : entry,
    ),
    compliance: ComplianceProfileSchema.parse({
      targetMarkets: ['EU'],
      euMemberStates: ['IE'],
      childSafety: { isChildrensProduct: true, youngestSize: '4', oldestSize: '7', drawstrings: [] },
      sizeLabel: {
        dimensions: ['chest_girth'],
        valuesBySize: { M: { chest_girth: { min: 96, max: 104 } } },
      },
      productionOrders: [{ id: 'po_1', orderReference: 'PO-1', batchOrLotNumber: 'B-1' }],
    }),
  };
  const labelSheet = buildMarketLabelSheet(complianceProject, 'EU');
  const sizeNote = labelSheet.notes.find((n) => n.includes('Size designations'));
  assert.ok(sizeNote?.includes(`${sharedStepName('sewing')} (Labels & care)`));

  const lblFinding = labelSheetFindings(complianceProject).find((f) => f.ruleId === 'LBL-001');
  assert.ok(lblFinding?.remediationHint.includes(sharedStepName('markets')));
  assert.ok(lblFinding?.remediationHint.includes(`${sharedStepName('sewing')} (Labels & care)`));

  const safetyFindings = productSafetyFindings(complianceProject);
  const kid001 = safetyFindings.find((f) => f.ruleId === 'KID-001');
  const szl001 = safetyFindings.find((f) => f.ruleId === 'SZL-001');
  assert.ok(kid001?.remediationHint.includes(`${sharedStepName('markets')} (children under 14)`));
  assert.ok(szl001?.remediationHint.includes(`${sharedStepName('sewing')} (Labels & care)`));

  const sgn001 = signOffFindings(complianceProject).find((f) => f.ruleId === 'SGN-001');
  assert.ok(sgn001?.detail.includes(`${sharedStepName('markets')} (Technical details)`));

  // bom_to_material
  const brokenMaterial = inspectCrossModuleRelationships(complianceProject).find(
    (link) => link.relationshipType === 'bom_to_material',
  );
  assert.ok(brokenMaterial?.remediationHint.includes(sharedStepName('materials')));

  const allEmittedText = [
    ...report.findings.flatMap((f) => [f.detail, f.remediationHint]),
    ...facFindings.flatMap((f) => [f.detail, f.remediationHint]),
    ...labelSheet.notes,
    ...labelSheetFindings(complianceProject).flatMap((f) => [f.detail, f.remediationHint]),
    ...safetyFindings.flatMap((f) => [f.detail, f.remediationHint]),
    ...signOffFindings(complianceProject).flatMap((f) => [f.detail, f.remediationHint]),
    ...(brokenMaterial ? [brokenMaterial.description, brokenMaterial.remediationHint] : []),
  ];
  for (const text of allEmittedText) {
    assert.doesNotMatch(text, legacyTabPattern, `Legacy tab name found in: "${text}"`);
  }
});
