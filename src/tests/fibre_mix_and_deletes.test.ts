import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import { STUDIO_FIBRE_OPTIONS } from '../domain/fibreNames';
import {
  CURRENT_SCHEMA_VERSION,
  createUserTraceableString,
  type TechPackProject,
  TechPackProjectSchema,
} from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { addExtraField, addExtraSection, removeExtraField } from '../ui/editor/drawings/drawingChanges';
import {
  addColour,
  addLabDip,
  addMaterialFiber,
  deleteColour,
  deleteMaterial,
  remainingFiberPercentage,
  removeLabDip,
  removeMaterialFiber,
  updateMaterialFiber,
} from '../ui/editor/materials/materialChanges';
import { must } from './testHelpers.ts';

const NOW = '2026-12-17T00:00:00.000Z';

function makeProject(): TechPackProject {
  const s = buildInitialCategoryStructures('jackets_outerwear', 'usr_1', NOW, 'cm');
  return TechPackProjectSchema.parse({
    id: 'prj_t10',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_1',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 1,
    style: {
      styleCode: 'RUN-T10-01',
      styleName: 'Task 10 Jacket',
      categoryId: 'jackets_outerwear',
      productSummary: 'Testing 100% fibre lock & delete actions.',
    },
    organization: { folder: 'Outerwear' },
    baseMeasurementUnit: 'cm',
    sizeSystem: s.sizeSystem,
    colorways: [],
    materials: s.materials,
    pointsOfMeasure: s.pointsOfMeasure,
    bomEntries: s.bomEntries,
    constructionSpecs: s.constructionSpecs,
    drawings: s.drawings,
    createdAt: NOW,
    updatedAt: NOW,
    lastSavedByUserId: 'usr_1',
  });
}

test('STUDIO_FIBRE_OPTIONS includes legal fibres plus outerwear essentials', () => {
  const labels = STUDIO_FIBRE_OPTIONS.map((o) => o.label);
  assert.ok(STUDIO_FIBRE_OPTIONS.length >= 45);
  assert.ok(labels.includes('Cotton'));
  assert.ok(labels.includes('Polyester'));
  assert.ok(labels.includes('Down'));
  assert.ok(labels.includes('Feather'));
  assert.ok(labels.includes('Neoprene'));
  assert.ok(labels.includes('PTFE membrane'));
});

test('Fibre mix enforces <=100%, blocks duplicates, auto-sets compositionMarkedComplete at 100%, and syncs BOM', () => {
  let project = makeProject();
  const shell = must(project.materials)[0];

  const r1 = addMaterialFiber(project, shell.id, 'Cotton', 80, 'usr_1', NOW);
  assert.ok('project' in r1);
  project = r1.project;
  assert.equal(remainingFiberPercentage(must(project.materials)[0]), 20);
  assert.equal(must(project.materials)[0].compositionMarkedComplete, false);

  // Duplicate fibre rejected
  const dup = addMaterialFiber(project, shell.id, 'cotton', 20, 'usr_1', NOW);
  assert.ok('error' in dup, 'Duplicate fibre name must be rejected');

  // Overflow > 100% rejected
  const over = addMaterialFiber(project, shell.id, 'Polyester', 25, 'usr_1', NOW);
  assert.ok('error' in over, 'Adding > 100% total must be rejected');

  // Exact 100% auto-marks complete and leaves 0% remaining
  const r2 = addMaterialFiber(project, shell.id, 'Polyester', 20, 'usr_1', NOW);
  assert.ok('project' in r2);
  project = r2.project;
  assert.equal(remainingFiberPercentage(must(project.materials)[0]), 0);
  assert.equal(must(project.materials)[0].compositionMarkedComplete, true);

  // Synced BOM entry automatically reflects 80% Cotton / 20% Polyester
  const syncedBom = must(project.bomEntries.find((b) => b.materialId === shell.id));
  assert.equal(syncedBom.composition.value, '80% Cotton / 20% Polyester');

  // Editing first row from 80% -> 70% opens remaining 10% and clears complete flag
  const edited = updateMaterialFiber(project, shell.id, 0, { percentage: 70 }, 'usr_1', NOW);
  assert.ok('project' in edited);
  assert.equal(remainingFiberPercentage(must(edited.project.materials)[0]), 10);
  assert.equal(must(edited.project.materials)[0].compositionMarkedComplete, false);

  // Removing a fibre updates cleanly
  const removed = removeMaterialFiber(edited.project, shell.id, 1, 'usr_1', NOW);
  assert.equal(must(removed.materials)[0].compositionFibers.length, 1);
});

test('Safe delete controls remove Colours, Materials (with linked BOM), Lab Dips, and Extra Fields with zero orphans', () => {
  let project = makeProject();

  // Add a colour, link it in BOM + PO quantities + add a pending lab dip
  const addedCw = addColour(project, 'usr_1', NOW);
  project = addedCw.project;
  const cwId = addedCw.created.id;
  project = addLabDip(project, cwId, 'usr_1', NOW);
  const dipId = must(project.colorways[0].labDips)[0].id;
  project = {
    ...project,
    bomEntries: project.bomEntries.map((b, i) => (i === 0 ? { ...b, colorwayMappings: { [cwId]: 'Jet Black' } } : b)),
    orderQuantities: { byColorwaySize: { [cwId]: { M: 100 } } },
  };

  // Delete lab dip
  project = removeLabDip(project, cwId, dipId, NOW);
  assert.equal(project.colorways[0].labDips?.length ?? 0, 0);

  // Delete colour safely detaches BOM mappings & prunes PO quantities
  const deletedCw = deleteColour(project, cwId, NOW);
  assert.equal(deletedCw.colorways.length, 0);
  assert.equal(deletedCw.bomEntries[0].colorwayMappings[cwId], undefined);
  assert.equal(deletedCw.orderQuantities?.byColorwaySize[cwId], undefined);

  // Delete material unlinks & removes its synced BOM entry cleanly with zero VAL-XREF-001 errors
  const matId = must(deletedCw.materials)[0].id;
  const deletedMat = deleteMaterial(deletedCw, matId, NOW);
  assert.ok('project' in deletedMat);
  assert.ok(!must(deletedMat.project.materials).some((m) => m.id === matId));
  assert.ok(!deletedMat.project.bomEntries.some((b) => b.materialId === matId));
  const report = validateTechPackProject(deletedMat.project, NOW);
  assert.equal(
    report.findings.filter((f) => f.ruleId === 'VAL-XREF-001').length,
    0,
    'Deleting a material must leave zero broken cross-references',
  );

  // Extra detail field delete
  const secAdded = addExtraSection(deletedMat.project, 'Wash Notes', '', 'usr_1', NOW);
  const withExtra = addExtraField(secAdded.project, secAdded.created.id, 'usr_1', NOW);
  const beforeCount = withExtra.customSections[0].fields.length;
  const firstFieldId = withExtra.customSections[0].fields[0].id;
  const afterRemoveField = removeExtraField(withExtra, secAdded.created.id, firstFieldId, NOW);
  assert.equal(afterRemoveField.customSections[0].fields.length, beforeCount - 1);
  assert.ok(createUserTraceableString('ok', 'usr_1', NOW));
});
