import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import { CURRENT_SCHEMA_VERSION, type TechPackProject, TechPackProjectSchema } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { addColour, addTrim, updateColorwayComponentShade, updateColour } from '../ui/editor/materials/materialChanges';
import { must } from './testHelpers.ts';

const NOW = '2026-12-17T00:00:00.000Z';

function makeProject(): TechPackProject {
  const s = buildInitialCategoryStructures('jackets_outerwear', 'usr_1', NOW, 'cm');
  return TechPackProjectSchema.parse({
    id: 'prj_ssot_1',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_1',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 1,
    style: {
      styleCode: 'RUN-SSOT-01',
      styleName: 'Unified Step 3 Shell',
      categoryId: 'jackets_outerwear',
      productSummary: 'Testing Step 3 SSOT Fabrics, Trims & Colourway Matrix.',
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

test('addTrim creates a trim MaterialSpec with auto-synced BOM entry, and Colourway Matrix clears VAL-CW-002', () => {
  let project = makeProject();

  // Add a custom snap button trim
  const addedTrim = addTrim(project, 'usr_1', NOW);
  project = addedTrim.project;
  assert.equal(addedTrim.created.materialClass, 'trim');
  assert.ok(
    project.bomEntries.some((b) => b.materialId === addedTrim.created.id),
    'addTrim must auto-sync a BOM entry',
  );

  // Add an active colorway
  const addedCw = addColour(project, 'usr_1', NOW);
  project = updateColour(addedCw.project, addedCw.created.id, (c) => ({ ...c, status: 'active' }), NOW);
  const cwId = addedCw.created.id;

  const before = validateTechPackProject(project, NOW);
  const beforeCw002 = before.findings.filter((f) => f.ruleId === 'VAL-CW-002');
  assert.ok(beforeCw002.length > 0, 'Unmapped active colorway should trigger VAL-CW-002');

  // Assign shades across every fabric and trim via Colourway Matrix helper
  for (const mat of project.materials ?? []) {
    const shade = mat.materialClass === 'trim' ? 'Matte Black Anodized' : '19-4006 TCX Caviar';
    project = updateColorwayComponentShade(project, cwId, mat.id, shade, 'usr_1', NOW);
  }

  // Verify colorway mappings AND synced BOM mappings
  const cw = must(project.colorways.find((c) => c.id === cwId));
  const shell = must(must(project.materials).find((m) => m.garmentLayer === 'outer_shell'));
  assert.equal(cw.materialColorMappings?.[shell.materialCode], '19-4006 TCX Caviar');
  assert.equal(cw.trimColorMappings?.[addedTrim.created.materialCode], 'Matte Black Anodized');

  for (const bom of project.bomEntries) {
    assert.ok(bom.colorwayMappings[cwId]?.trim(), `Expected BOM ${bom.partCode} mapped for ${cwId}`);
  }

  const after = validateTechPackProject(project, NOW);
  const afterCw002 = after.findings.filter((f) => f.ruleId === 'VAL-CW-002');
  assert.equal(afterCw002.length, 0, 'VAL-CW-002 must clear completely once Colourway Matrix is filled');
});
