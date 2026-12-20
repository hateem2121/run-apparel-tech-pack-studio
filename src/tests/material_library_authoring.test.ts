import assert from 'node:assert/strict';
import test from 'node:test';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import type { LibraryMaterialRecord } from '../domain/materialLibrarySchemas';
import { instantiateMaterialFromLibrary } from '../domain/materialLibrarySync';
import {
  buildMaterialSpecFromDraft,
  defaultMaterialTypeForConstruction,
  defaultMaterialTypeForTrimSubtype,
  draftFromMaterialRecord,
  emptyMaterialDraft,
  formatArchiveWarning,
} from '../ui/editor/materials/libraryAuthoring';

test('fabric authoring persists garmentLayer, knitOrWoven, and materialType and propagates into BOM', () => {
  const ts = '2026-12-20T10:00:00.000Z';
  const draft = {
    ...emptyMaterialDraft('fabric'),
    garmentLayer: 'lining' as const,
    knitOrWoven: 'woven' as const,
    materialType: 'woven_fabric' as const,
    materialCode: 'LIB-FAB-04',
    materialName: 'Ripstop Mesh Pocket & Lining',
    composition: '100% Recycled Polyester',
    weightGsm: '115',
    supplierRef: 'Toray Mill',
  };

  const spec = buildMaterialSpecFromDraft(draft, 'fabric', 'usr_designer', undefined, ts);
  assert.equal(spec.materialClass, 'fabric');
  assert.equal(spec.garmentLayer, 'lining');
  assert.equal(spec.knitOrWoven, 'woven');
  assert.equal(spec.materialType, 'woven_fabric');
  assert.equal(spec.weightSpec.value, 115);

  const record: LibraryMaterialRecord = {
    id: 'lib_mat_lining_1',
    organizationId: 'org_alpha',
    materialClass: 'fabric',
    materialCode: spec.materialCode,
    materialName: spec.materialName,
    version: 1,
    isArchived: false,
    spec,
    createdByUserId: 'usr_designer',
    updatedByUserId: 'usr_designer',
    createdAt: ts,
    updatedAt: ts,
    whereUsedCount: 0,
    linkedDraftCount: 0,
  };

  // Round-trip back into form draft
  const roundTripped = draftFromMaterialRecord(record);
  assert.equal(roundTripped.garmentLayer, 'lining');
  assert.equal(roundTripped.knitOrWoven, 'woven');
  assert.equal(roundTripped.materialType, 'woven_fabric');

  // Instantiate into a project and verify linked BOM row receives the persisted classification
  const baseProject = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const { project: updatedProject, created } = instantiateMaterialFromLibrary(
    baseProject,
    record,
    'linked',
    'usr_designer',
    ts,
  );

  assert.equal(created.garmentLayer, 'lining');
  assert.equal(created.knitOrWoven, 'woven');
  assert.equal(created.materialType, 'woven_fabric');
  const bomRow = updatedProject.bomEntries.find((entry) => entry.materialId === created.id);
  assert.ok(bomRow, 'Expected synced BOM row for linked library fabric');
  assert.equal(bomRow.componentName, 'Ripstop Mesh Pocket & Lining');
});

test('trim authoring persists trimSpecs.subtype and materialType without hardcoding zipper', () => {
  const ts = '2026-12-20T10:00:00.000Z';
  const draft = {
    ...emptyMaterialDraft('trim'),
    trimSubtype: 'snap_stud' as const,
    materialType: 'hardware_metal_plastic' as const,
    materialCode: 'LIB-TRM-09',
    materialName: '15mm Matte Black Brass Snap',
    composition: 'Recycled brass',
    supplierRef: 'COBRAX',
  };

  const spec = buildMaterialSpecFromDraft(draft, 'trim', 'usr_designer', undefined, ts);
  assert.equal(spec.materialClass, 'trim');
  assert.equal(spec.garmentLayer, undefined);
  assert.equal(spec.knitOrWoven, 'not_applicable');
  assert.equal(spec.materialType, 'hardware_metal_plastic');
  assert.equal(spec.trimSpecs?.subtype, 'snap_stud');

  const record: LibraryMaterialRecord = {
    id: 'lib_trm_snap_1',
    organizationId: 'org_alpha',
    materialClass: 'trim',
    materialCode: spec.materialCode,
    materialName: spec.materialName,
    version: 1,
    isArchived: false,
    spec,
    createdByUserId: 'usr_designer',
    updatedByUserId: 'usr_designer',
    createdAt: ts,
    updatedAt: ts,
    whereUsedCount: 2,
    linkedDraftCount: 1,
  };

  const roundTripped = draftFromMaterialRecord(record);
  assert.equal(roundTripped.trimSubtype, 'snap_stud');
  assert.equal(roundTripped.materialType, 'hardware_metal_plastic');
});

test('construction and trim subtype default helpers map to expected MaterialType values', () => {
  assert.equal(defaultMaterialTypeForConstruction('knit'), 'knit_fabric');
  assert.equal(defaultMaterialTypeForConstruction('woven'), 'woven_fabric');
  assert.equal(defaultMaterialTypeForConstruction('nonwoven'), 'nonwoven_interlining');

  assert.equal(defaultMaterialTypeForTrimSubtype('thread'), 'thread_yarn');
  assert.equal(defaultMaterialTypeForTrimSubtype('elastic'), 'elastomeric_trim');
  assert.equal(defaultMaterialTypeForTrimSubtype('snap_stud'), 'hardware_metal_plastic');
});

test('formatArchiveWarning includes linked style and draft counts', () => {
  const linked = formatArchiveWarning(3, 2);
  assert.match(linked, /3 styles/);
  assert.match(linked, /2 linked drafts/);

  const single = formatArchiveWarning(1, 1);
  assert.match(single, /1 style/);
  assert.match(single, /1 linked draft/);

  const unused = formatArchiveWarning(0, 0);
  assert.match(unused, /0 styles/);
  assert.match(unused, /0 linked drafts/);
});
