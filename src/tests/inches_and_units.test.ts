import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildInitialCategoryStructures, hasMixedPomUnits } from '../domain/categories';
import { validateTechPackProject } from '../domain/validationEngine';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';

function createTempStore() {
  const dir = mkdtempSync(path.join(tmpdir(), 'run-inches-test-'));
  const store = new SqliteTechPackStore(path.join(dir, 'studio.sqlite'));
  return {
    store,
    cleanup() {
      store.driver.close?.();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('creating a new jacket pack in inches seeds all POMs in inches with zero mixed-unit warnings and imperial method text', async () => {
  const { store, cleanup } = createTempStore();
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.createProject(actor, {
      styleCode: 'RUN-JKT-IN-01',
      styleName: 'Heavy Canvas Field Jacket',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'in',
    });

    assert.equal(project.baseMeasurementUnit, 'in');
    assert.ok(project.pointsOfMeasure.length > 0);
    for (const pom of project.pointsOfMeasure) {
      assert.equal(pom.unit, 'in', `POM ${pom.pomCode} should be in inches`);
      assert.doesNotMatch(pom.name, /\b2\.5\s*cm\b/i);
      assert.doesNotMatch(pom.measurementMethod, /\b2\.5\s*cm\b/i);
    }

    const report = validateTechPackProject(project);
    const mixedUnitFindings = report.findings.filter((f) => f.ruleId === 'VAL-UNT-001');
    assert.equal(mixedUnitFindings.length, 0, 'New inches pack should have zero VAL-UNT-001 findings');
    assert.equal(hasMixedPomUnits(project), false);
  } finally {
    cleanup();
  }
});

test('creating a t-shirt pack in inches replaces 2.5cm chest landmarks with 1 in while keeping cm packs in cm', () => {
  const imperial = buildInitialCategoryStructures('tshirts_polos', 'usr_1', '2026-12-17T00:00:00.000Z', 'in');
  assert.equal(imperial.pointsOfMeasure[0].unit, 'in');
  assert.match(imperial.pointsOfMeasure[0].name, /\b1\s*in\b/i);
  assert.match(imperial.pointsOfMeasure[0].measurementMethod, /\b1\s*in\b/i);

  const metric = buildInitialCategoryStructures('tshirts_polos', 'usr_1', '2026-12-17T00:00:00.000Z', 'cm');
  assert.equal(metric.pointsOfMeasure[0].unit, 'cm');
  assert.match(metric.pointsOfMeasure[0].name, /\b2\.5\s*cm\b/i);
});

test('legacy pack with baseMeasurementUnit=in and cm POMs is detected by hasMixedPomUnits so unit conversion stays unlocked', async () => {
  const { store, cleanup } = createTempStore();
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.createProject(actor, {
      styleCode: 'RUN-LEG-IN-01',
      styleName: 'Legacy Mixed Unit Pack',
      categoryId: 'hoodies_sweatshirts',
      baseMeasurementUnit: 'in',
    });
    const legacyMixed = {
      ...project,
      pointsOfMeasure: project.pointsOfMeasure.map((pom, idx) => (idx === 0 ? { ...pom, unit: 'cm' as const } : pom)),
    };
    assert.equal(hasMixedPomUnits(legacyMixed), true);
  } finally {
    cleanup();
  }
});
