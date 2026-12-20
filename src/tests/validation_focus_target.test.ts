import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableString,
  MaterialSpecSchema,
  TechPackProjectSchema,
} from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import {
  resolveMaterialsFocusPlan,
  resolveMeasurementCardField,
  resolveMeasurementTableAction,
  resolveSewingFocusPlan,
  resolveStyleFocusField,
  resolveValidationField,
} from '../ui/editor/focusTarget';

const NOW = '2026-12-18T00:00:00.000Z';

function makeMaterial(overrides: Record<string, unknown>) {
  return MaterialSpecSchema.parse({
    compositionSummary: createMissingTraceableString('usr_test', NOW),
    weightSpec: createMissingTraceableNumber('usr_test', NOW),
    fullWidth: createMissingTraceableNumber('usr_test', NOW),
    usableWidth: createMissingTraceableNumber('usr_test', NOW),
    shrinkageRequirement: createMissingTraceableString('usr_test', NOW),
    ...overrides,
  });
}

function makeProject() {
  const s = buildInitialCategoryStructures('hoodies_sweatshirts', 'usr_test', NOW, 'cm');
  return TechPackProjectSchema.parse({
    id: 'proj_focus_test',
    schemaVersion: '1.0.0',
    organizationId: 'org_test',
    ownerUserId: 'usr_test',
    lifecycleState: 'draft',
    revisionNumber: 1,
    style: {
      styleCode: 'FOC-01',
      styleName: 'Focus Test Hoodie',
      productSummary: 'Heavyweight fleece hoodie',
      categoryId: 'hoodies_sweatshirts',
    },
    organization: { folder: 'General Development' },
    baseMeasurementUnit: 'cm',
    sizeSystem: s.sizeSystem,
    pointsOfMeasure: s.pointsOfMeasure,
    materials: [],
    bomEntries: s.bomEntries,
    constructionSpecs: s.constructionSpecs,
    colorways: [],
    decorationSpecs: [],
    labelPackagingSpecs: [],
    qualityRequirements: [],
    drawings: s.drawings,
    createdAt: NOW,
    updatedAt: NOW,
    lastSavedByUserId: 'usr_test',
  });
}

test('validationEngine populates canonical field metadata across style, measurements, materials, BOM, construction, artwork, labels, and quality', () => {
  const project = makeProject();
  project.style.productSummary = '';
  project.style.categoryId = 'custom_category';
  project.style.customCategoryName = '';

  const pom0 = project.pointsOfMeasure[0];
  pom0.measurementMethod = '';
  pom0.baseSizeValue = createMissingTraceableNumber('usr_test', NOW);
  pom0.toleranceMinus = createMissingTraceableNumber('usr_test', NOW);
  pom0.gradingMethod = 'incremental';
  pom0.stepIncrement = null;

  const pom1 = project.pointsOfMeasure[1];
  pom1.baseSizeValue.value = 50;
  pom1.baseSizeValue.origin = 'user_supplied';
  pom1.gradingMethod = 'formula';
  pom1.gradingFormula = 'BASE + INVALID_REF';

  project.materials = [
    makeMaterial({
      id: 'mat_bad_1',
      materialCode: 'FAB-01',
      materialName: 'Main Fleece',
      materialType: 'knit_fabric',
      materialClass: 'fabric',
      garmentLayer: 'outer_shell',
      compositionFibers: [
        { fiberName: 'Cotton', percentage: 60 },
        { fiberName: 'Polyester', percentage: 60 },
      ],
      compositionMarkedComplete: false,
      weightUnit: 'gsm',
      placementUsage: 'Body',
    }),
  ];

  project.constructionSpecs = [
    {
      id: 'con_bad_1',
      operationCode: 'OP-01',
      areaOrSeam: 'Side seam',
      stitchTypeIsoCode: '',
      seamType: 'SSa-1',
      stitchesPerInchOrCm: createMissingTraceableString('usr_test', NOW),
      seamAllowance: createMissingTraceableString('usr_test', NOW),
      threadSpec: '',
      edgeFinish: '',
      reinforcementDetail: '',
      workmanshipNote: '',
      standardReferenceNote: '',
      description: '',
      qualityCheckpoints: '',
      supportingAssetIds: [],
    },
  ];

  project.decorationSpecs = [
    {
      id: 'art_bad_1',
      code: 'ART-01',
      name: 'Chest Logo',
      method: 'screen_print',
      placement: 'Left chest',
      dimensionsSpec: createMissingTraceableString('usr_test', NOW),
      colorwayNote: '',
      productionNotes: '',
      verificationStatus: 'verified',
      isPositionManufacturingApproved: false,
      supportingAssetIds: [],
    },
  ];

  project.labelPackagingSpecs = [
    {
      id: 'lbl_bad_1',
      type: 'main_brand_label',
      placement: 'Center back neck',
      attachmentMethod: 'Sewn',
      dimensionsSpec: createMissingTraceableString('usr_test', NOW),
      careOrContentText: '',
      notes: '',
      supportingAssetIds: [],
    },
  ];

  project.qualityRequirements = [
    {
      id: 'qa_bad_1',
      code: 'QA-01',
      category: 'seam_strength',
      requiredSpecification: 'Pass 200N',
      testMethodStandard: 'ISO 13935-2',
      plannedTest: 'Pull test',
      standardApplicabilityJustification: 'Required for fleece seams',
      linkedEntitySection: 'construction',
      notes: '',
      acceptanceCriteria: createUserTraceableString('>=200N', 'usr_test', NOW),
      actualResult: createMissingTraceableString('usr_test', NOW),
      supportingEvidenceNote: '',
      reviewDecision: 'accepted_verified',
      supportingEvidenceAssetIds: [],
    },
  ];

  const report = validateTechPackProject(project);
  const byRule = (ruleId: string) => report.findings.find((f) => f.ruleId === ruleId);

  assert.equal(byRule('VAL-ID-001')?.field, 'productSummary');
  assert.equal(byRule('VAL-ID-002')?.field, 'customCategoryName');
  assert.equal(byRule('VAL-POM-001')?.field, 'measurementMethod');
  assert.equal(byRule('VAL-POM-002')?.field, 'baseSizeValue');
  assert.equal(byRule('VAL-POM-003')?.field, 'toleranceMinus');
  assert.equal(byRule('VAL-GRD-003')?.field, 'stepIncrement');
  assert.equal(byRule('VAL-GRD-002')?.field, 'gradingFormula');
  assert.equal(byRule('VAL-MAT-001')?.field, 'compositionFibers');
  assert.equal(byRule('VAL-CON-002')?.field, 'stitchTypeIsoCode');
  assert.equal(byRule('VAL-ART-001')?.field, 'dimensionsSpec');
  assert.equal(byRule('VAL-ART-002')?.field, 'isPositionManufacturingApproved');
  assert.equal(byRule('VAL-LBL-001')?.field, 'dimensionsSpec');
  assert.equal(byRule('VAL-QA-001')?.field, 'actualResult');
});

test('focusTarget resolvers map fields, rules, table actions, sub-tabs, and missing entities cleanly', () => {
  assert.equal(resolveValidationField({ ruleId: 'VAL-POM-002' }), 'baseSizeValue');
  assert.equal(resolveStyleFocusField({ ruleId: 'VAL-ID-001' }, 'hoodies_sweatshirts'), 'productSummary');
  assert.equal(resolveStyleFocusField({ ruleId: 'VAL-ID-002' }, 'hoodies_sweatshirts'), null);
  assert.equal(resolveStyleFocusField({ ruleId: 'VAL-ID-002' }, 'custom_category'), 'customCategoryName');

  assert.equal(resolveMeasurementCardField({ ruleId: 'VAL-POM-001' }), 'measurementMethod');
  assert.equal(resolveMeasurementCardField({ ruleId: 'VAL-POM-002' }), 'baseSizeValue');
  assert.equal(resolveMeasurementCardField({ ruleId: 'VAL-POM-003' }), 'tolerance');
  assert.equal(resolveMeasurementCardField({ ruleId: 'VAL-GRD-003' }), 'stepIncrement');

  assert.deepEqual(resolveMeasurementTableAction({ ruleId: 'VAL-GRD-002' }, ['XS', 'S', 'L', 'XL']), {
    type: 'settings',
    focusField: 'gradingFormula',
  });
  assert.deepEqual(resolveMeasurementTableAction({ ruleId: 'VAL-GRD-003' }, ['XS', 'S', 'L', 'XL']), {
    type: 'settings',
    focusField: 'stepIncrement',
  });
  assert.deepEqual(resolveMeasurementTableAction({ ruleId: 'VAL-POM-002' }, ['XS', 'S', 'L', 'XL']), {
    type: 'cell',
    columnIndex: 3,
  });
  assert.deepEqual(resolveMeasurementTableAction({ field: 'tolerancePlus' }, ['XS', 'S', 'L', 'XL']), {
    type: 'cell',
    columnIndex: 2,
  });
  assert.deepEqual(resolveMeasurementTableAction({ field: 'gradedSize:L' }, ['XS', 'S', 'L', 'XL']), {
    type: 'cell',
    columnIndex: 6,
  });

  const project = makeProject();
  project.materials = [
    makeMaterial({
      id: 'fab_1',
      materialCode: 'FAB-01',
      materialName: 'Shell',
      materialType: 'knit_fabric',
      materialClass: 'fabric',
    }),
    makeMaterial({
      id: 'trm_1',
      materialCode: 'TRM-01',
      materialName: 'Zipper',
      materialType: 'hardware_metal_plastic',
      materialClass: 'trim',
    }),
  ];

  assert.deepEqual(resolveMaterialsFocusPlan({ section: 'materials', entityId: 'fab_1' }, project), {
    tab: 'fabrics',
    highlightEntityId: 'fab_1',
    found: true,
  });
  assert.deepEqual(resolveMaterialsFocusPlan({ section: 'materials', entityId: 'trm_1' }, project), {
    tab: 'trims',
    highlightEntityId: 'trm_1',
    found: true,
  });
  assert.equal(resolveMaterialsFocusPlan({ section: 'materials', entityId: 'deleted_id' }, project).found, false);

  project.constructionSpecs = [
    {
      id: 'con_1',
      operationCode: 'OP-01',
      areaOrSeam: 'Shoulder',
      stitchTypeIsoCode: '514',
      seamType: 'SSa-1',
      stitchesPerInchOrCm: createMissingTraceableString('usr_test', NOW),
      seamAllowance: createMissingTraceableString('usr_test', NOW),
      threadSpec: '',
      edgeFinish: '',
      reinforcementDetail: '',
      workmanshipNote: '',
      standardReferenceNote: '',
      description: '',
      qualityCheckpoints: '',
      supportingAssetIds: [],
    },
  ];
  assert.deepEqual(resolveSewingFocusPlan({ section: 'construction', entityId: 'con_1' }, project), {
    tab: 'sewing',
    highlightEntityId: 'con_1',
    found: true,
  });
  assert.deepEqual(resolveSewingFocusPlan({ section: 'construction', entityId: 'missing_con' }, project), {
    tab: 'sewing',
    found: false,
  });
  assert.deepEqual(resolveSewingFocusPlan({ section: 'quality' }, project), {
    tab: 'quality',
    found: true,
  });
});
