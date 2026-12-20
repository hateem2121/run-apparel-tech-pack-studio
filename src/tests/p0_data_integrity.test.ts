import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import { IsoDateSchema } from '../domain/sampleSchemas';
import { createUserTraceableNumber, TechPackProjectSchema } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { normalizeOptionalIsoDate, parseMeasureInput } from '../ui/components/measureInput';
import { pastePartsFromGrid } from '../ui/editor/materials/materialChanges';
import { formatStitchLabel } from '../ui/editor/sewing/sewingChanges';
import { addSize, removeSize, sortSizeRangeCanonical } from '../ui/editor/style/styleChanges';
import { must } from './testHelpers.ts';

function makeProject() {
  const now = '2026-12-17T00:00:00.000Z';
  const structures = buildInitialCategoryStructures('tshirts_polos', 'usr_1', now, 'cm');
  return TechPackProjectSchema.parse({
    id: 'prj_test_p0',
    schemaVersion: '1.0.0',
    organizationId: 'org_1',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 1,
    style: { styleCode: 'RUN-P0-01', styleName: 'P0 Test Tee', categoryId: 'tshirts_polos' },
    organization: { folder: 'General Development' },
    baseMeasurementUnit: 'cm',
    sizeSystem: structures.sizeSystem,
    pointsOfMeasure: structures.pointsOfMeasure,
    bomEntries: structures.bomEntries,
    constructionSpecs: structures.constructionSpecs,
    drawings: structures.drawings,
    createdAt: now,
    updatedAt: now,
    lastSavedByUserId: 'usr_1',
  });
}

test('VAL-POM-POSITIVE emits exactly 1 error per invalid measurement instead of O(N*K) duplicates', () => {
  const now = '2026-12-17T00:00:00.000Z';
  const base = makeProject();
  const project = {
    ...base,
    pointsOfMeasure: base.pointsOfMeasure.map((pom, idx) =>
      idx === 0
        ? {
            ...pom,
            baseSizeValue: createUserTraceableNumber(0, 'usr_1', now),
            gradedValues: {
              ...pom.gradedValues,
              M: createUserTraceableNumber(0, 'usr_1', now),
            },
          }
        : pom,
    ),
  };
  const report = validateTechPackProject(project);
  const posErrors = report.findings.filter((f) => f.ruleId === 'VAL-POM-POSITIVE');
  assert.equal(posErrors.length, 1, `Expected 1 VAL-POM-POSITIVE finding, got ${posErrors.length}`);
});

test('adding XS to S/M/L/XL sorts it canonically before S and grades smaller than M; removing XL cleans orphaned gradedValues', () => {
  const now = '2026-12-17T00:00:00.000Z';
  const base = makeProject();
  // Seed incremental grading on first POM: base M = 54, step = +2
  const seeded = {
    ...base,
    sizeSystem: {
      ...base.sizeSystem,
      sizes: base.sizeSystem.sizes.filter((s) => ['S', 'M', 'L', 'XL'].includes(s.code)),
    },
    pointsOfMeasure: base.pointsOfMeasure.map((pom, idx) =>
      idx === 0
        ? {
            ...pom,
            gradingMethod: 'incremental' as const,
            stepIncrement: 2,
            baseSizeValue: createUserTraceableNumber(54, 'usr_1', now),
          }
        : pom,
    ),
  };

  assert.deepEqual(sortSizeRangeCanonical(['S', 'M', 'L', 'XL', 'XS']), ['XS', 'S', 'M', 'L', 'XL']);

  const added = addSize(seeded, 'XS', 'Extra Small', 'usr_1', now);
  assert.ok('project' in added);
  assert.deepEqual(
    added.project.sizeSystem.sizes.map((s) => s.code),
    ['XS', 'S', 'M', 'L', 'XL'],
  );
  const chest = added.project.pointsOfMeasure[0];
  assert.equal(chest.gradedValues.XS?.value, 50, 'XS should grade smaller than S (52) and M (54)');
  assert.equal(chest.gradedValues.XL?.value, 58);

  const xlId = must(added.project.sizeSystem.sizes.find((s) => s.code === 'XL')).id;
  const removed = removeSize(added.project, xlId, 'usr_1', now);
  assert.ok('project' in removed);
  assert.equal(
    'XL' in removed.project.pointsOfMeasure[0].gradedValues,
    false,
    'Removed size key must be pruned from gradedValues',
  );
});

test('parseMeasureInput rejects 0 when allowZero is false and normalizeOptionalIsoDate returns undefined for empty string', () => {
  const zeroRes = parseMeasureInput('0', { allowNegative: false, allowZero: false });
  assert.ok('error' in zeroRes, 'Zero must be rejected for physical dimensions');

  const zeroAllowed = parseMeasureInput('0', { allowNegative: false, allowZero: true });
  assert.ok('value' in zeroAllowed && zeroAllowed.value === 0);

  const emptyDate = normalizeOptionalIsoDate('');
  assert.equal(emptyDate, undefined);
  assert.equal(IsoDateSchema.optional().safeParse(emptyDate).success, true);
  assert.equal(normalizeOptionalIsoDate('2026-12-17'), '2026-12-17');
});

test('formatStitchLabel preserves composite instructions like Heat-Sealed Seam Tape', () => {
  assert.equal(
    formatStitchLabel('ISO 301 Lockstitch + Heat-Sealed Seam Tape'),
    'Lockstitch, straight (ISO 301) + Heat-Sealed Seam Tape',
  );
  assert.equal(formatStitchLabel('514'), 'Overlock, 4 threads (ISO 514)');
});

test('pastePartsFromGrid maps pasted cells to rendered column order without swapping componentName and placement', () => {
  const now = '2026-12-17T00:00:00.000Z';
  const base = makeProject();
  const res = pastePartsFromGrid(base, 0, 'partCode', 'PRT-01\tMain Jersey\tBody\t100% Cotton', 'usr_1', now);
  const first = res.project.bomEntries[0];
  assert.equal(first.partCode, 'PRT-01');
  assert.equal(first.componentName, 'Main Jersey');
  assert.equal(first.placement, 'Body');
  assert.equal(first.composition.value, '100% Cotton');
});
