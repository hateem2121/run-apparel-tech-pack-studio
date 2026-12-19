import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BomEntrySchema,
  DecorationSpecSchema,
  LabelPackagingSpecSchema,
  MaterialSpecSchema,
  PackagingConfigurationSchema,
  StyleIdentificationSchema,
  createMissingTraceableNumber,
  createMissingTraceableString,
} from '../domain/schemas';
import {
  ChildSafetySchema,
  PackagingComponentSchema,
  TestReportSchema,
} from '../domain/complianceSchemas';
import { ColourToleranceSchema } from '../domain/sampleSchemas';
import { CostingSheetSchema } from '../domain/costingSchemas';
import { ThreeDLinkSchema } from '../domain/threeDSchemas';
import { CUSTOM_OPTION_LABEL } from '../ui/components/SelectWithCustom';

test('CUSTOM_OPTION_LABEL uses clear non-jargon wording instead of bare Other', () => {
  assert.equal(CUSTOM_OPTION_LABEL, 'Not listed — type your own…');
});

test('all schemas round-trip custom labels whenever the custom/other option is chosen', () => {
  const now = '2026-12-17T00:00:00.000Z';
  const missingNum = createMissingTraceableNumber('u1', now);
  const missingStr = createMissingTraceableString('u1', now);

  const style = StyleIdentificationSchema.parse({
    styleCode: 'RUN-01',
    styleName: 'Jacket',
    categoryId: 'custom_category',
    customCategoryName: 'Technical Parka',
    targetGenderOrFit: 'custom',
    customFitLabel: 'Boxy Cropped Oversized',
  });
  assert.equal(style.customFitLabel, 'Boxy Cropped Oversized');

  const mat = MaterialSpecSchema.parse({
    id: 'm1',
    materialCode: 'MAT-01',
    materialName: 'Bonded Softshell',
    materialType: 'other',
    customMaterialTypeLabel: '3-Layer Bonded Softshell',
    compositionSummary: missingStr,
    weightSpec: missingNum,
    fullWidth: missingNum,
    usableWidth: missingNum,
    shrinkageRequirement: missingStr,
  });
  assert.equal(mat.customMaterialTypeLabel, '3-Layer Bonded Softshell');

  const bom = BomEntrySchema.parse({
    id: 'b1',
    partCode: 'PRT-01',
    componentCategory: 'custom_component',
    customPartCategoryLabel: 'Reflective Piping',
    componentName: 'Piping',
    placement: 'Side seam',
    composition: missingStr,
    weightSpec: missingStr,
    widthSpec: missingStr,
    consumptionPerUnit: missingNum,
    consumptionUnit: 'm',
  });
  assert.equal(bom.customPartCategoryLabel, 'Reflective Piping');

  const dec = DecorationSpecSchema.parse({
    id: 'd1',
    code: 'ART-01',
    name: 'Chest Crest',
    method: 'other',
    customMethodLabel: '3D Chenille Patch',
    placement: 'Left chest',
    dimensionsSpec: missingStr,
  });
  assert.equal(dec.customMethodLabel, '3D Chenille Patch');

  const lbl = LabelPackagingSpecSchema.parse({
    id: 'l1',
    type: 'custom_label',
    customLabelTypeLabel: 'Tyvek Tear-Away Care Label',
    placement: 'Left side seam',
    dimensionsSpec: missingStr,
  });
  assert.equal(lbl.customLabelTypeLabel, 'Tyvek Tear-Away Care Label');

  const pack = PackagingConfigurationSchema.parse({
    applicabilityMode: 'custom',
    customPackingStyleLabel: 'Rigid Magnetic Gift Box',
    foldingInstructions: missingStr,
    individualPackagingMaterial: missingStr,
    polybagDimensionsAndWarning: missingStr,
    masterCartonDimensionsSpec: missingStr,
    unitsPerCarton: missingNum,
  });
  assert.equal(pack.customPackingStyleLabel, 'Rigid Magnetic Gift Box');

  const packComp = PackagingComponentSchema.parse({
    id: 'pc1',
    kind: 'other',
    customKindLabel: 'Cornstarch mailer',
    material: 'other_plastic',
    customMaterialLabel: 'PLA bio-film',
  });
  assert.equal(packComp.customKindLabel, 'Cornstarch mailer');
  assert.equal(packComp.customMaterialLabel, 'PLA bio-film');

  const tol = ColourToleranceSchema.parse({
    primaryLight: 'other',
    customPrimaryLightLabel: 'U30 LED Retail',
    secondaryLight: 'other',
    customSecondaryLightLabel: 'CWF Office',
  });
  assert.equal(tol.customPrimaryLightLabel, 'U30 LED Retail');
  assert.equal(tol.customSecondaryLightLabel, 'CWF Office');

  const child = ChildSafetySchema.parse({
    isChildrensProduct: true,
    drawstrings: [{ id: 'ds1', location: 'other', customLocationLabel: 'Sleeve cuff' }],
  });
  assert.equal(child.drawstrings[0].customLocationLabel, 'Sleeve cuff');

  const report = TestReportSchema.parse({
    id: 'tr1',
    scope: 'other',
    customScopeLabel: 'Martindale Abrasion 50k',
    laboratory: 'SGS',
    reportNumber: 'R1',
  });
  assert.equal(report.customScopeLabel, 'Martindale Abrasion 50k');

  const threeD = ThreeDLinkSchema.parse({
    id: 'td1',
    software: 'other',
    customSoftwareLabel: 'Marvelous Designer 2026',
    purpose: 'other',
    customPurposeLabel: 'Retail AR Preview',
    fileName: 'fit.zprj',
  });
  assert.equal(threeD.customSoftwareLabel, 'Marvelous Designer 2026');
  assert.equal(threeD.customPurposeLabel, 'Retail AR Preview');

  const costing = CostingSheetSchema.parse({
    quotes: [{ id: 'q1', party: 'Mill A', incoterm: 'other', customIncotermLabel: 'DAP Karachi Port' }],
  });
  assert.equal(costing.quotes[0].customIncotermLabel, 'DAP Karachi Port');
});
