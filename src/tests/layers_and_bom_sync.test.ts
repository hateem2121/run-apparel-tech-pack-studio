import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateLegacyBomOnlyProject, syncBomEntriesFromMaterials } from '../domain/bomSyncEngine';
import { buildInitialCategoryStructures } from '../domain/categories';
import { ComplianceProfileSchema } from '../domain/complianceSchemas';
import { labelComponents } from '../domain/labelComponents';
import { endOfLifeSummary } from '../domain/productSafetyEngine';
import {
  CURRENT_SCHEMA_VERSION,
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  GARMENT_LAYER_LABELS,
  type TechPackProject,
  TechPackProjectSchema,
} from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { must } from './testHelpers.ts';

const NOW = '2026-12-17T00:00:00.000Z';

function makeProject(categoryId: 'jackets_outerwear' | 'tshirts_polos' = 'jackets_outerwear'): TechPackProject {
  const s = buildInitialCategoryStructures(categoryId, 'usr_1', NOW, 'cm');
  return TechPackProjectSchema.parse({
    id: 'prj_layers_1',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_1',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 1,
    style: {
      styleCode: 'RUN-JKT-99',
      styleName: 'Alpine Insulated Shell',
      categoryId,
      productSummary: 'Multi-layer insulated jacket.',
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

test('jackets_outerwear seeds structured multi-layer fabrics and trims with auto-synced BOM links', () => {
  assert.ok(GARMENT_LAYER_LABELS.outer_shell);
  assert.ok(GARMENT_LAYER_LABELS.lining);
  assert.ok(GARMENT_LAYER_LABELS.insulation_fill);
  assert.ok(GARMENT_LAYER_LABELS.pocket_bag);

  const project = makeProject('jackets_outerwear');
  const mats = project.materials ?? [];
  assert.ok(
    mats.length >= 5,
    'Jacket starter should seed Outer Shell, Inner Lining, Insulation, Pocket Bag, and Zipper',
  );

  const layers = new Set(mats.map((m) => m.garmentLayer));
  assert.ok(layers.has('outer_shell'));
  assert.ok(layers.has('lining'));
  assert.ok(layers.has('insulation_fill'));
  assert.ok(layers.has('pocket_bag'));
  assert.ok(mats.some((m) => m.materialClass === 'trim'));

  // Every starter material has a matching synced BOM entry
  for (const mat of mats) {
    const bom = project.bomEntries.find((b) => b.materialId === mat.id);
    assert.ok(bom, `Expected synced BOM entry for ${mat.materialCode}`);
    assert.equal(bom.partCode, mat.materialCode);
  }
});

test('syncBomEntriesFromMaterials updates BOM composition without erasing factory consumption/waste', () => {
  const project = makeProject('jackets_outerwear');
  const shell = must(must(project.materials).find((m) => m.garmentLayer === 'outer_shell'));

  // Simulate RUN factory filling marker yield & waste % on the synced BOM entry
  const withFactoryBom: TechPackProject = {
    ...project,
    bomEntries: project.bomEntries.map((b) =>
      b.materialId === shell.id
        ? {
            ...b,
            consumptionPerUnit: createUserTraceableNumber(1.75, 'usr_staff', NOW),
            wasteAllowancePct: createUserTraceableNumber(7, 'usr_staff', NOW),
            colorwayMappings: { cw_1: 'Jet Black #111' },
          }
        : b,
    ),
    materials: must(project.materials).map((m) =>
      m.id === shell.id
        ? {
            ...m,
            compositionFibers: [{ fiberName: 'Recycled Nylon', percentage: 100 }],
            compositionMarkedComplete: true,
          }
        : m,
    ),
  };

  const synced = syncBomEntriesFromMaterials(withFactoryBom, 'usr_1', NOW);
  const syncedBom = must(synced.bomEntries.find((b) => b.materialId === shell.id));
  assert.equal(syncedBom.composition.value, '100% Recycled Nylon');
  assert.equal(syncedBom.consumptionPerUnit.value, 1.75);
  assert.equal(syncedBom.wasteAllowancePct?.value, 7);
  assert.equal(syncedBom.colorwayMappings.cw_1, 'Jet Black #111');

  // Validation must NOT report VAL-BOM-001 when linked material has fibre composition
  const report = validateTechPackProject(synced, NOW);
  const shellCompFinding = report.findings.find((f) => f.ruleId === 'VAL-BOM-001' && f.entityId === syncedBom.id);
  assert.equal(shellCompFinding, undefined, 'VAL-BOM-001 must read composition from linked MaterialSpec');
});

test('migrateLegacyBomOnlyProject migrates BOM-only packs losslessly into materials[]', () => {
  const base = makeProject('tshirts_polos');
  const legacy: TechPackProject = {
    ...base,
    materials: [],
    bomEntries: [
      {
        id: 'bom_legacy_1',
        partCode: 'FAB-01',
        componentCategory: 'shell_fabric',
        componentName: 'Single Jersey 180gsm',
        placement: 'Main body',
        composition: createUserTraceableString('100% Cotton', 'usr_1', NOW),
        constructionType: 'Single jersey',
        weightSpec: createUserTraceableString('180 gsm', 'usr_1', NOW),
        widthSpec: createMissingTraceableString('usr_1', NOW),
        finishAndPerformance: 'Enzyme wash',
        supplierRef: '',
        materialCode: 'FAB-01',
        consumptionPerUnit: createUserTraceableNumber(0.85, 'usr_1', NOW),
        consumptionUnit: 'm',
        colorwayMappings: {},
        notes: '',
      },
      {
        id: 'bom_legacy_2',
        partCode: 'ZIP-01',
        componentCategory: 'zipper_fastener',
        componentName: 'YKK #5 Coil Zip',
        placement: 'Front placket',
        composition: createUserTraceableString('Nylon coil', 'usr_1', NOW),
        constructionType: '',
        weightSpec: createMissingTraceableString('usr_1', NOW),
        widthSpec: createMissingTraceableString('usr_1', NOW),
        finishAndPerformance: '',
        supplierRef: 'YKK',
        materialCode: 'ZIP-01',
        consumptionPerUnit: createUserTraceableNumber(1, 'usr_1', NOW),
        consumptionUnit: 'pcs',
        colorwayMappings: {},
        notes: '',
      },
    ],
  };

  const migrated = migrateLegacyBomOnlyProject(legacy, 'usr_1', NOW);
  assert.equal(migrated.materials?.length, 2);
  assert.equal(migrated.bomEntries.length, 2);
  assert.equal(migrated.bomEntries[0].id, 'bom_legacy_1');
  assert.ok(migrated.bomEntries[0].materialId);
  const fabric = must(must(migrated.materials).find((m) => m.id === migrated.bomEntries[0].materialId));
  const trim = must(must(migrated.materials).find((m) => m.id === migrated.bomEntries[1].materialId));
  assert.equal(fabric.materialClass, 'fabric');
  assert.equal(fabric.garmentLayer, 'outer_shell');
  assert.equal(trim.materialClass, 'trim');
  assert.equal(migrated.bomEntries[0].consumptionPerUnit.value, 0.85);
});

test('labelComponents renders Shell, Lining, Filling distinctly, excludes exempt interlining, and endOfLifeSummary checks all layers', () => {
  const project = makeProject('jackets_outerwear');
  const mats = must(project.materials).map((m) => {
    if (m.garmentLayer === 'outer_shell') {
      return { ...m, compositionFibers: [{ fiberName: 'Cotton', percentage: 100 }] };
    }
    if (m.garmentLayer === 'lining') {
      return {
        ...m,
        compositionFibers: [
          { fiberName: 'Polyester', percentage: 92 },
          { fiberName: 'Elastane', percentage: 8 },
        ],
      };
    }
    if (m.garmentLayer === 'insulation_fill') {
      return { ...m, compositionFibers: [{ fiberName: 'Recycled Polyester', percentage: 100 }] };
    }
    return m;
  });

  // Add an exempt fusible interlining layer
  mats.push({
    ...mats[0],
    id: 'mat_interlining',
    materialCode: 'INT-01',
    materialName: 'Fusible Collar Interlining',
    materialType: 'nonwoven_interlining',
    materialClass: 'fabric',
    garmentLayer: 'interlining',
    compositionFibers: [{ fiberName: 'Polyester', percentage: 100 }],
    weightSpec: createMissingTraceableNumber('usr_1', NOW),
    fullWidth: createMissingTraceableNumber('usr_1', NOW),
    usableWidth: createMissingTraceableNumber('usr_1', NOW),
  });

  const synced = syncBomEntriesFromMaterials({ ...project, materials: mats }, 'usr_1', NOW);
  const labels = labelComponents(synced);
  const names = labels.map((l) => l.name);

  assert.ok(names.includes('Shell'));
  assert.ok(names.includes('Lining'));
  assert.ok(names.some((n) => /Filling/i.test(n)));
  assert.ok(
    !labels.some((l) => l.material.garmentLayer === 'interlining'),
    'Exempt interlining must be excluded from care label fibre lines',
  );

  const eol = endOfLifeSummary(synced, ComplianceProfileSchema.parse({}));
  assert.equal(eol.monoMaterial, false, 'Multi-fibre garment across shell + lining is not mono-material');
  assert.equal(eol.containsElastane, true, 'Elastane in lining must be detected across all fabric layers');
});
