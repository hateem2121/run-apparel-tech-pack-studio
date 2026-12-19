import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import { ComplianceProfileSchema, TARGET_MARKET_LABELS, TargetMarketSchema } from '../domain/complianceSchemas';
import { SampleRoundSchema } from '../domain/sampleSchemas';
import { createUserTraceableNumber, TechPackProjectSchema } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { translateRemediationHint } from '../ui/editor/check/checkHelpers';
import { stepStatus } from '../ui/editor/stepStatus';
import { isSamplesVisibleForProject } from '../ui/editor/steps';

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

test('translateRemediationHint rewrites all legacy tab names into current step names', () => {
  assert.doesNotMatch(
    translateRemediationHint('Open Markets and compliance, then Label sheets.'),
    /Markets and compliance/i,
  );
  assert.doesNotMatch(
    translateRemediationHint('Check the Weights and batches tab and Children’s wear tab.'),
    /Weights and batches/i,
  );
});
