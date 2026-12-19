import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FactoryEngineeringOverlaySchema } from '../domain/factoryOverlaySchemas';
import { mergeFactoryOverlayIntoProject } from '../domain/factoryOverlayEngine';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';

function createTempStore() {
  const dir = mkdtempSync(path.join(tmpdir(), 'run-overlay-test-'));
  const store = new SqliteTechPackStore(path.join(dir, 'studio.sqlite'));
  const workflowService = new SubmissionWorkflowService(
    store,
    new EphemeralFilesystemR2Driver(path.join(dir, 'r2')),
    new AccountSessionService(store.driver),
  );
  return {
    store,
    workflowService,
    cleanup() {
      store.driver.close?.();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('Staff Factory Overlay enforces staff/admin RBAC, preserves customer snapshot, and merges non-destructively', async () => {
  const { store, workflowService, cleanup } = createTempStore();
  try {
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const project = await store.createProject(customer, {
      styleCode: 'RUN-OVL-01',
      styleName: 'Overlay Field Jacket',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'cm',
    });

    const beforeHash = createHash('sha256').update(JSON.stringify(project)).digest('hex');

    // Before submission, private customer drafts remain strictly private from RUN staff
    await assert.rejects(() => store.getProjectFactoryOverlay(staff, project.id));

    // Once customer submits to RUN APPAREL, RUN staff can inspect and add factory engineering specs
    await workflowService.createSubmission(customer, project.id, {
      customerNotes: 'Ready for factory engineering',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    const submittedProject = await store.getProjectById(customer, project.id);
    const submittedBeforeHash = createHash('sha256')
      .update(JSON.stringify(submittedProject))
      .digest('hex');

    // Customers must still never read or mutate the staff-only factory overlay
    await assert.rejects(() => store.getProjectFactoryOverlay(customer, project.id));

    const initial = await store.getProjectFactoryOverlay(staff, project.id);
    assert.equal(initial.stateVersion, 0);

    const firstPomId = submittedProject.pointsOfMeasure[0].id;
    const firstBomId = submittedProject.bomEntries[0].id;
    const firstConId = submittedProject.constructionSpecs[0].id;

    const overlay = FactoryEngineeringOverlaySchema.parse({
      pomOverrides: {
        [firstPomId]: { toleranceMinus: 0.5, tolerancePlus: 0.5, notes: 'Measure relaxed on flat table' },
      },
      bomOverrides: {
        [firstBomId]: { consumptionPerUnit: 1.85, wasteAllowancePct: 8, widthSpec: '150 cm cuttable' },
      },
      constructionOverrides: {
        [firstConId]: { stitchTypeIsoCode: '514', seamType: 'SSa-1', seamAllowance: '1.0 cm' },
      },
      packagingOverride: {
        masterCartonDimensions: '60 x 40 x 35 cm',
        unitsPerCarton: 20,
      },
      engineeringNotes: 'RUN pattern block JKT-2026-B applied.',
    });

    const saved = await store.saveProjectFactoryOverlay(staff, project.id, overlay, 0);
    assert.equal(saved.stateVersion, 1);
    assert.equal(saved.overlay.engineeringNotes, 'RUN pattern block JKT-2026-B applied.');

    // Stale optimistic state version is rejected
    await assert.rejects(() => store.saveProjectFactoryOverlay(staff, project.id, overlay, 0));

    // Original customer project remains 100% untouched
    const reloadedCustomerProject = await store.getProjectById(customer, project.id);
    const afterHash = createHash('sha256').update(JSON.stringify(reloadedCustomerProject)).digest('hex');
    assert.equal(afterHash, submittedBeforeHash, 'Saving staff factory overlay must not mutate customer project');
    assert.notEqual(beforeHash, '');

    // Merging produces a factory-complete view without mutating the input snapshot
    const merged = mergeFactoryOverlayIntoProject(reloadedCustomerProject, saved.overlay);
    assert.equal(merged.pointsOfMeasure[0].tolerancePlus.value, 0.5);
    assert.equal(merged.bomEntries[0].consumptionPerUnit.value, 1.85);
    assert.equal(merged.bomEntries[0].wasteAllowancePct?.value, 8);
    assert.equal(merged.bomEntries[0].widthSpec.value, '150 cm cuttable');
    assert.equal(merged.constructionSpecs[0].stitchTypeIsoCode, '514');
    assert.equal(merged.constructionSpecs[0].seamAllowance.value, '1.0 cm');
    assert.equal(merged.packagingConfig?.unitsPerCarton.value, 20);
    // Input snapshot was not mutated in place
    assert.equal(reloadedCustomerProject.bomEntries[0].consumptionPerUnit.value, null);
  } finally {
    cleanup();
  }
});
