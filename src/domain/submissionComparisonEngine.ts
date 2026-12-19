import { getApplicablePartSizes } from './bomUnits';
import { isSizeMeasurementOverride } from './measurementEngine';
import {
  BOM_COMPONENT_CATEGORY_LABELS,
  type BomEntry,
  type ColorwayVariant,
  type ConstructionSpec,
  type CustomField,
  type DecorationSpec,
  type LabelPackagingSpec,
  type MaterialSpec,
  type PointOfMeasure,
  type QualityTestRequirement,
  type TechnicalDrawingDoc,
  type TechPackProject,
} from './schemas';
import type { StructuredFeedbackItem, SubmissionFrozenAsset } from './submissionWorkflowSchemas';

export type ComparisonChangeKind = 'added' | 'removed' | 'modified';

export interface FieldChangeEntry {
  section:
    | 'product_metadata'
    | 'pom_values'
    | 'size_grading'
    | 'tolerances'
    | 'materials'
    | 'bom'
    | 'construction'
    | 'colorways'
    | 'artwork'
    | 'labels'
    | 'packaging'
    | 'quality'
    | 'custom_sections'
    | 'drawings'
    | 'attachments';
  changeKind: ComparisonChangeKind;
  entityId: string;
  entityCode: string;
  entityLabel: string;
  fieldPath: string;
  previousValue: string | number | null;
  currentValue: string | number | null;
  previousUnit?: string;
  currentUnit?: string;
  unitMismatchWarning?: string;
  formulaDiff?: {
    previousFormula: string;
    currentFormula: string;
  };
}

export interface DrawingSideBySideComparison {
  drawingId: string;
  viewType: TechnicalDrawingDoc['viewType'];
  title: string;
  changeKind: ComparisonChangeKind | 'unchanged';
  comparisonModeNote: string;
  baseDrawing: {
    id: string;
    title: string;
    updatedAt: string;
    contentSha256?: string;
    vectorObjectsCount: number;
    annotationsCount: number;
    svgPayload: string;
  } | null;
  targetDrawing: {
    id: string;
    title: string;
    updatedAt: string;
    contentSha256?: string;
    vectorObjectsCount: number;
    annotationsCount: number;
    svgPayload: string;
  } | null;
  summaryDeltas: string[];
}

export interface SubmissionComparisonReport {
  baseSubmissionId: string;
  baseSubmissionSequence: number;
  baseRevision: number;
  baseRevisionLabel: string;
  targetSubmissionId: string;
  targetSubmissionSequence: number;
  targetRevision: number;
  targetRevisionLabel: string;
  comparedAt: string;
  isIdenticalTechnicalContent: boolean;
  unchangedWarning: string | null;
  summaryCounts: {
    totalChanges: number;
    added: number;
    removed: number;
    modified: number;
    bySection: Record<string, number>;
  };
  changes: FieldChangeEntry[];
  drawingComparisons: DrawingSideBySideComparison[];
}

function fmtVal(val: unknown): string | number | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'number' || typeof val === 'string') return val;
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return JSON.stringify(val);
}

function summarizeColorway(colorway: ColorwayVariant): string {
  const reference = colorway.pantoneOrColorRef.value ?? colorway.hexPreview;
  return reference ? `${colorway.name} (${reference})` : colorway.name;
}

function pushIfDifferent(
  changes: FieldChangeEntry[],
  section: FieldChangeEntry['section'],
  entityId: string,
  entityCode: string,
  entityLabel: string,
  fieldPath: string,
  prev: unknown,
  curr: unknown,
  extra?: Pick<FieldChangeEntry, 'previousUnit' | 'currentUnit' | 'unitMismatchWarning' | 'formulaDiff'>,
): void {
  const p = fmtVal(prev);
  const c = fmtVal(curr);
  const unitChanged = (extra?.previousUnit || '') !== (extra?.currentUnit || '');
  if (p === c && !unitChanged) return;
  changes.push({
    section,
    changeKind: p === null && c !== null ? 'added' : p !== null && c === null ? 'removed' : 'modified',
    entityId,
    entityCode,
    entityLabel,
    fieldPath,
    previousValue: p,
    currentValue: c,
    ...extra,
  });
}

function indexByStableKey<T extends { id: string }>(items: T[], fallbackKey: (item: T) => string): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    const key = item.id || fallbackKey(item);
    map.set(key, item);
  }
  return map;
}

/**
 * Deterministic comparison between two immutable submission snapshots (Prompt 09 §18).
 *
 * Compares these areas:
 * 1. Product metadata, 2. POM values, 3. Size grading & formulas, 4. Tolerances,
 * 5. Materials, 6. BOM entries, 7. Construction operations, 8. Colorways,
 * 9. Artwork & placements, 10. Labels, 11. Packaging, 12. Quality requirements,
 * 13. Technical drawings, 14. Frozen attachments, 15. Custom specifications.
 *
 * Never silently equates two measurements with different units.
 */
export function compareSubmissionSnapshots(params: {
  baseSubmission: {
    id: string;
    submissionSequence: number;
    submittedRevision: number;
    project: TechPackProject;
    frozenAssets: SubmissionFrozenAsset[];
  };
  targetSubmission: {
    id: string;
    submissionSequence: number;
    submittedRevision: number;
    project: TechPackProject;
    frozenAssets: SubmissionFrozenAsset[];
  };
}): SubmissionComparisonReport {
  const baseProj = params.baseSubmission.project;
  const targetProj = params.targetSubmission.project;
  const changes: FieldChangeEntry[] = [];

  // 1. Product Metadata
  const metaFields: Array<[string, unknown, unknown]> = [
    ['style.styleCode', baseProj.style.styleCode, targetProj.style.styleCode],
    ['style.styleName', baseProj.style.styleName, targetProj.style.styleName],
    ['style.categoryId', baseProj.style.categoryId, targetProj.style.categoryId],
    ['style.productSubcategory', baseProj.style.productSubcategory, targetProj.style.productSubcategory],
    ['style.customCategoryName', baseProj.style.customCategoryName, targetProj.style.customCategoryName],
    ['style.seasonOrCollection', baseProj.style.seasonOrCollection, targetProj.style.seasonOrCollection],
    ['style.customerReference', baseProj.style.customerReference, targetProj.style.customerReference],
    ['style.productSummary', baseProj.style.productSummary, targetProj.style.productSummary],
    ['style.intendedUse', baseProj.style.intendedUse, targetProj.style.intendedUse],
    ['style.fitDescription', baseProj.style.fitDescription, targetProj.style.fitDescription],
    ['style.silhouetteDescription', baseProj.style.silhouetteDescription, targetProj.style.silhouetteDescription],
    ['style.productVersion', baseProj.style.productVersion, targetProj.style.productVersion],
    ['style.targetGenderOrFit', baseProj.style.targetGenderOrFit, targetProj.style.targetGenderOrFit],
    ['style.countryOfOriginTarget', baseProj.style.countryOfOriginTarget, targetProj.style.countryOfOriginTarget],
    ['style.technicalNotes', baseProj.style.technicalNotes, targetProj.style.technicalNotes],
    [
      'style.externalReferenceUrls',
      baseProj.style.externalReferenceUrls?.join('\n'),
      targetProj.style.externalReferenceUrls?.join('\n'),
    ],
    ['baseMeasurementUnit', baseProj.baseMeasurementUnit, targetProj.baseMeasurementUnit],
    ['sizeSystem.systemName', baseProj.sizeSystem.systemName, targetProj.sizeSystem.systemName],
    [
      'sizeSystem.sizes',
      baseProj.sizeSystem.sizes.map((s) => `${s.code}${s.isBaseSize ? '*' : ''}`).join(', '),
      targetProj.sizeSystem.sizes.map((s) => `${s.code}${s.isBaseSize ? '*' : ''}`).join(', '),
    ],
  ];
  for (const [fieldPath, prev, curr] of metaFields) {
    pushIfDifferent(
      changes,
      'product_metadata',
      targetProj.id,
      targetProj.style.styleCode,
      targetProj.style.styleName,
      fieldPath,
      prev,
      curr,
    );
  }

  // 2, 3, 4. POM Values, Size Grading & Formulas, and Tolerances
  const basePoms = indexByStableKey(baseProj.pointsOfMeasure, (p) => p.pomCode);
  const targetPoms = indexByStableKey(targetProj.pointsOfMeasure, (p) => p.pomCode);
  const allPomKeys = new Set([...basePoms.keys(), ...targetPoms.keys()]);

  for (const key of allPomKeys) {
    const bp: PointOfMeasure | undefined = basePoms.get(key);
    const tp: PointOfMeasure | undefined = targetPoms.get(key);

    if (!bp && tp) {
      changes.push({
        section: 'pom_values',
        changeKind: 'added',
        entityId: tp.id,
        entityCode: tp.pomCode,
        entityLabel: tp.name,
        fieldPath: 'pom',
        previousValue: null,
        currentValue: tp.baseSizeValue.value,
        currentUnit: tp.unit,
      });
      continue;
    }
    if (bp && !tp) {
      changes.push({
        section: 'pom_values',
        changeKind: 'removed',
        entityId: bp.id,
        entityCode: bp.pomCode,
        entityLabel: bp.name,
        fieldPath: 'pom',
        previousValue: bp.baseSizeValue.value,
        currentValue: null,
        previousUnit: bp.unit,
      });
      continue;
    }
    if (!bp || !tp) continue;

    const unitMismatchWarning =
      bp.unit !== tp.unit
        ? `Unit changed from "${bp.unit}" to "${tp.unit}" — numeric values are NOT equated across units without explicit conversion.`
        : undefined;

    const compareDimension = (
      section: 'pom_values' | 'size_grading' | 'tolerances',
      field: string,
      before: number | null | undefined,
      after: number | null | undefined,
    ) => {
      if (before == null && after == null) return;
      pushIfDifferent(changes, section, tp.id, tp.pomCode, tp.name, field, before, after, {
        previousUnit: bp.unit,
        currentUnit: tp.unit,
        unitMismatchWarning,
      });
    };

    // Base POM metadata & base value
    for (const field of [
      'pomCode',
      'name',
      'definition',
      'measurementMethod',
      'measurementLocation',
      'applicableComponent',
      'dimensionType',
      'notes',
    ] as const) {
      pushIfDifferent(changes, 'pom_values', tp.id, tp.pomCode, tp.name, field, bp[field], tp[field]);
    }
    pushIfDifferent(
      changes,
      'pom_values',
      tp.id,
      tp.pomCode,
      tp.name,
      'precisionDecimals',
      bp.precisionDecimals ?? 2,
      tp.precisionDecimals ?? 2,
    );
    pushIfDifferent(
      changes,
      'pom_values',
      tp.id,
      tp.pomCode,
      tp.name,
      'allowNegativeValues',
      bp.allowNegativeValues ? 'Allowed' : 'Not allowed',
      tp.allowNegativeValues ? 'Allowed' : 'Not allowed',
    );
    compareDimension('pom_values', 'baseSizeValue', bp.baseSizeValue.value, tp.baseSizeValue.value);
    if (bp.baseSizeValue.value == null && tp.baseSizeValue.value == null) {
      pushIfDifferent(changes, 'pom_values', tp.id, tp.pomCode, tp.name, 'unit', bp.unit, tp.unit, {
        unitMismatchWarning,
      });
    }

    // Tolerances (Section 4)
    compareDimension('tolerances', 'toleranceMinus', bp.toleranceMinus.value, tp.toleranceMinus.value);
    compareDimension('tolerances', 'tolerancePlus', bp.tolerancePlus.value, tp.tolerancePlus.value);

    // Size Grading & Formulas (Section 3)
    pushIfDifferent(
      changes,
      'size_grading',
      tp.id,
      tp.pomCode,
      tp.name,
      'gradingMethod',
      bp.gradingMethod,
      tp.gradingMethod,
    );
    compareDimension('size_grading', 'stepIncrement', bp.stepIncrement, tp.stepIncrement);
    if ((bp.gradingFormula ?? '') !== (tp.gradingFormula ?? '')) {
      changes.push({
        section: 'size_grading',
        changeKind:
          !bp.gradingFormula && tp.gradingFormula
            ? 'added'
            : bp.gradingFormula && !tp.gradingFormula
              ? 'removed'
              : 'modified',
        entityId: tp.id,
        entityCode: tp.pomCode,
        entityLabel: tp.name,
        fieldPath: 'gradingFormula',
        previousValue: bp.gradingFormula ?? null,
        currentValue: tp.gradingFormula ?? null,
        formulaDiff: {
          previousFormula: bp.gradingFormula ?? '(none)',
          currentFormula: tp.gradingFormula ?? '(none)',
        },
      });
    }
    pushIfDifferent(
      changes,
      'size_grading',
      tp.id,
      tp.pomCode,
      tp.name,
      'gradingFormulaUnit',
      bp.gradingFormula?.trim() ? (bp.gradingFormulaUnit ?? bp.unit) : null,
      tp.gradingFormula?.trim() ? (tp.gradingFormulaUnit ?? tp.unit) : null,
    );

    const allSizeCodes = new Set([
      ...Object.keys(bp.gradedValues ?? {}),
      ...Object.keys(tp.gradedValues ?? {}),
      ...Object.keys(bp.perSizeStepIncrements ?? {}),
      ...Object.keys(tp.perSizeStepIncrements ?? {}),
      ...Object.keys(bp.manualSizeOverrides ?? {}),
      ...Object.keys(tp.manualSizeOverrides ?? {}),
    ]);
    for (const sizeCode of allSizeCodes) {
      compareDimension(
        'size_grading',
        `gradedValues.${sizeCode}`,
        bp.gradedValues?.[sizeCode]?.value,
        tp.gradedValues?.[sizeCode]?.value,
      );
      compareDimension(
        'size_grading',
        `perSizeStepIncrements.${sizeCode}`,
        bp.perSizeStepIncrements?.[sizeCode],
        tp.perSizeStepIncrements?.[sizeCode],
      );
      pushIfDifferent(
        changes,
        'size_grading',
        tp.id,
        tp.pomCode,
        tp.name,
        `manualSizeOverrides.${sizeCode}`,
        isSizeMeasurementOverride(bp, sizeCode) ? 'Fixed value' : 'Follows grading rule',
        isSizeMeasurementOverride(tp, sizeCode) ? 'Fixed value' : 'Follows grading rule',
      );
    }
  }

  // 5. Materials
  const baseMats = indexByStableKey(baseProj.materials ?? [], (m) => m.materialCode);
  const targetMats = indexByStableKey(targetProj.materials ?? [], (m) => m.materialCode);
  for (const key of new Set([...baseMats.keys(), ...targetMats.keys()])) {
    const bm: MaterialSpec | undefined = baseMats.get(key);
    const tm: MaterialSpec | undefined = targetMats.get(key);
    if (!bm && tm) {
      changes.push({
        section: 'materials',
        changeKind: 'added',
        entityId: tm.id,
        entityCode: tm.materialCode,
        entityLabel: tm.materialName,
        fieldPath: 'material',
        previousValue: null,
        currentValue: `${tm.materialName} (${tm.compositionSummary.value ?? 'unspecified'})`,
      });
      continue;
    }
    if (bm && !tm) {
      changes.push({
        section: 'materials',
        changeKind: 'removed',
        entityId: bm.id,
        entityCode: bm.materialCode,
        entityLabel: bm.materialName,
        fieldPath: 'material',
        previousValue: `${bm.materialName} (${bm.compositionSummary.value ?? 'unspecified'})`,
        currentValue: null,
      });
      continue;
    }
    if (!bm || !tm) continue;

    pushIfDifferent(
      changes,
      'materials',
      tm.id,
      tm.materialCode,
      tm.materialName,
      'materialName',
      bm.materialName,
      tm.materialName,
    );
    pushIfDifferent(
      changes,
      'materials',
      tm.id,
      tm.materialCode,
      tm.materialName,
      'compositionSummary',
      bm.compositionSummary.value,
      tm.compositionSummary.value,
    );
    pushIfDifferent(
      changes,
      'materials',
      tm.id,
      tm.materialCode,
      tm.materialName,
      'weightSpec',
      bm.weightSpec.value,
      tm.weightSpec.value,
      {
        previousUnit: bm.weightUnit,
        currentUnit: tm.weightUnit,
        unitMismatchWarning:
          bm.weightUnit !== tm.weightUnit
            ? `Material weight unit changed from "${bm.weightUnit}" to "${tm.weightUnit}".`
            : undefined,
      },
    );
    pushIfDifferent(
      changes,
      'materials',
      tm.id,
      tm.materialCode,
      tm.materialName,
      'supplierRef',
      bm.supplierRef,
      tm.supplierRef,
    );
    pushIfDifferent(
      changes,
      'materials',
      tm.id,
      tm.materialCode,
      tm.materialName,
      'finishTreatment',
      bm.finishTreatment,
      tm.finishTreatment,
    );
  }

  // 6. BOM Entries
  const baseBoms = indexByStableKey(baseProj.bomEntries, (b) => b.partCode);
  const targetBoms = indexByStableKey(targetProj.bomEntries, (b) => b.partCode);
  for (const key of new Set([...baseBoms.keys(), ...targetBoms.keys()])) {
    const bb: BomEntry | undefined = baseBoms.get(key);
    const tb: BomEntry | undefined = targetBoms.get(key);
    if (!bb && tb) {
      changes.push({
        section: 'bom',
        changeKind: 'added',
        entityId: tb.id,
        entityCode: tb.partCode,
        entityLabel: tb.componentName,
        fieldPath: 'bomEntry',
        previousValue: null,
        currentValue: tb.consumptionPerUnit.value ?? 'MISSING',
        currentUnit: tb.consumptionUnit,
      });
      continue;
    }
    if (bb && !tb) {
      changes.push({
        section: 'bom',
        changeKind: 'removed',
        entityId: bb.id,
        entityCode: bb.partCode,
        entityLabel: bb.componentName,
        fieldPath: 'bomEntry',
        previousValue: bb.consumptionPerUnit.value ?? 'MISSING',
        currentValue: null,
        previousUnit: bb.consumptionUnit,
      });
      continue;
    }
    if (!bb || !tb) continue;

    pushIfDifferent(
      changes,
      'bom',
      tb.id,
      tb.partCode,
      tb.componentName,
      'componentName',
      bb.componentName,
      tb.componentName,
    );
    pushIfDifferent(
      changes,
      'bom',
      tb.id,
      tb.partCode,
      tb.componentName,
      'componentCategory',
      BOM_COMPONENT_CATEGORY_LABELS[bb.componentCategory],
      BOM_COMPONENT_CATEGORY_LABELS[tb.componentCategory],
    );
    pushIfDifferent(
      changes,
      'bom',
      tb.id,
      tb.partCode,
      tb.componentName,
      'materialCode',
      baseProj.materials?.find((material) => material.id === bb.materialId)?.materialCode || bb.materialCode,
      targetProj.materials?.find((material) => material.id === tb.materialId)?.materialCode || tb.materialCode,
    );
    pushIfDifferent(changes, 'bom', tb.id, tb.partCode, tb.componentName, 'placement', bb.placement, tb.placement);
    pushIfDifferent(
      changes,
      'bom',
      tb.id,
      tb.partCode,
      tb.componentName,
      'composition',
      bb.composition.value,
      tb.composition.value,
    );
    pushIfDifferent(
      changes,
      'bom',
      tb.id,
      tb.partCode,
      tb.componentName,
      'supplierRef',
      bb.supplierRef,
      tb.supplierRef,
    );
    pushIfDifferent(
      changes,
      'bom',
      tb.id,
      tb.partCode,
      tb.componentName,
      'consumptionPerUnit',
      bb.consumptionPerUnit.value ?? bb.quantityPerUnit?.value ?? null,
      tb.consumptionPerUnit.value ?? tb.quantityPerUnit?.value ?? null,
      {
        previousUnit: bb.consumptionUnit,
        currentUnit: tb.consumptionUnit,
        unitMismatchWarning:
          bb.consumptionUnit !== tb.consumptionUnit
            ? `BOM consumption unit changed from "${bb.consumptionUnit}" to "${tb.consumptionUnit}".`
            : undefined,
      },
    );
    pushIfDifferent(
      changes,
      'bom',
      tb.id,
      tb.partCode,
      tb.componentName,
      'wasteAllowancePct',
      bb.wasteAllowancePct?.value ?? null,
      tb.wasteAllowancePct?.value ?? null,
      { previousUnit: '%', currentUnit: '%' },
    );
    if (bb.sizeVariants || tb.sizeVariants) {
      const baseSizes = new Set(getApplicablePartSizes(bb, baseProj.sizeSystem.sizes).map((size) => size.code));
      const targetSizes = new Set(getApplicablePartSizes(tb, targetProj.sizeSystem.sizes).map((size) => size.code));
      for (const code of new Set([...baseSizes, ...targetSizes])) {
        const previous = baseSizes.has(code) ? (bb.sizeVariants?.[code]?.quantityOverride ?? null) : null;
        const current = targetSizes.has(code) ? (tb.sizeVariants?.[code]?.quantityOverride ?? null) : null;
        if (previous === null && current === null) continue;
        pushIfDifferent(
          changes,
          'bom',
          tb.id,
          tb.partCode,
          tb.componentName,
          `quantityBySize.${code}`,
          baseSizes.has(code) ? previous : 'Size not used',
          targetSizes.has(code) ? current : 'Size not used',
          {
            previousUnit: previous === null ? undefined : bb.consumptionUnit,
            currentUnit: current === null ? undefined : tb.consumptionUnit,
          },
        );
      }
    }
  }

  // 7. Construction Operations
  const baseCons = indexByStableKey(baseProj.constructionSpecs, (c) => c.operationCode);
  const targetCons = indexByStableKey(targetProj.constructionSpecs, (c) => c.operationCode);
  for (const key of new Set([...baseCons.keys(), ...targetCons.keys()])) {
    const bc: ConstructionSpec | undefined = baseCons.get(key);
    const tc: ConstructionSpec | undefined = targetCons.get(key);
    if (!bc && tc) {
      changes.push({
        section: 'construction',
        changeKind: 'added',
        entityId: tc.id,
        entityCode: tc.operationCode,
        entityLabel: tc.areaOrSeam,
        fieldPath: 'constructionOperation',
        previousValue: null,
        currentValue: `${tc.stitchTypeIsoCode || 'Unspecified'} · ${tc.seamType || 'Unspecified'}`,
      });
      continue;
    }
    if (bc && !tc) {
      changes.push({
        section: 'construction',
        changeKind: 'removed',
        entityId: bc.id,
        entityCode: bc.operationCode,
        entityLabel: bc.areaOrSeam,
        fieldPath: 'constructionOperation',
        previousValue: `${bc.stitchTypeIsoCode || 'Unspecified'} · ${bc.seamType || 'Unspecified'}`,
        currentValue: null,
      });
      continue;
    }
    if (!bc || !tc) continue;

    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'areaOrSeam',
      bc.areaOrSeam,
      tc.areaOrSeam,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'operationCategory',
      bc.operationCategory,
      tc.operationCategory,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'stitchTypeIsoCode',
      bc.stitchTypeIsoCode,
      tc.stitchTypeIsoCode,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'seamType',
      bc.seamType,
      tc.seamType,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'stitchesPerInchOrCm',
      bc.stitchesPerInchOrCm.value,
      tc.stitchesPerInchOrCm.value,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'seamAllowance',
      bc.seamAllowance.value,
      tc.seamAllowance.value,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'description',
      bc.description,
      tc.description,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'qualityCheckpoints',
      bc.qualityCheckpoints,
      tc.qualityCheckpoints,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'reinforcementDetail',
      bc.reinforcementDetail,
      tc.reinforcementDetail,
    );
    pushIfDifferent(
      changes,
      'construction',
      tc.id,
      tc.operationCode,
      tc.areaOrSeam,
      'workmanshipNote',
      bc.workmanshipNote,
      tc.workmanshipNote,
    );
  }

  // 8. Colorways
  const baseCws = indexByStableKey(baseProj.colorways, (c) => c.code);
  const targetCws = indexByStableKey(targetProj.colorways, (c) => c.code);
  for (const key of new Set([...baseCws.keys(), ...targetCws.keys()])) {
    const bw: ColorwayVariant | undefined = baseCws.get(key);
    const tw: ColorwayVariant | undefined = targetCws.get(key);
    if (!bw && tw) {
      changes.push({
        section: 'colorways',
        changeKind: 'added',
        entityId: tw.id,
        entityCode: tw.code,
        entityLabel: tw.name,
        fieldPath: 'colorway',
        previousValue: null,
        currentValue: summarizeColorway(tw),
      });
      continue;
    }
    if (bw && !tw) {
      changes.push({
        section: 'colorways',
        changeKind: 'removed',
        entityId: bw.id,
        entityCode: bw.code,
        entityLabel: bw.name,
        fieldPath: 'colorway',
        previousValue: summarizeColorway(bw),
        currentValue: null,
      });
      continue;
    }
    if (!bw || !tw) continue;
    pushIfDifferent(changes, 'colorways', tw.id, tw.code, tw.name, 'name', bw.name, tw.name);
    pushIfDifferent(
      changes,
      'colorways',
      tw.id,
      tw.code,
      tw.name,
      'pantoneOrColorRef',
      bw.pantoneOrColorRef.value,
      tw.pantoneOrColorRef.value,
    );
    pushIfDifferent(changes, 'colorways', tw.id, tw.code, tw.name, 'hexPreview', bw.hexPreview, tw.hexPreview);
    pushIfDifferent(
      changes,
      'colorways',
      tw.id,
      tw.code,
      tw.name,
      'physicalSwatchApproved',
      bw.physicalSwatchApproved ? 'Approved' : 'Needs approval',
      tw.physicalSwatchApproved ? 'Approved' : 'Needs approval',
    );
    pushIfDifferent(changes, 'colorways', tw.id, tw.code, tw.name, 'status', bw.status, tw.status);
  }

  // 9. Artwork & Placements
  const baseDecs = indexByStableKey(baseProj.decorationSpecs, (d) => d.code);
  const targetDecs = indexByStableKey(targetProj.decorationSpecs, (d) => d.code);
  for (const key of new Set([...baseDecs.keys(), ...targetDecs.keys()])) {
    const bd: DecorationSpec | undefined = baseDecs.get(key);
    const td: DecorationSpec | undefined = targetDecs.get(key);
    if (!bd && td) {
      changes.push({
        section: 'artwork',
        changeKind: 'added',
        entityId: td.id,
        entityCode: td.code,
        entityLabel: td.name,
        fieldPath: 'decoration',
        previousValue: null,
        currentValue: `${td.method} @ ${td.placement}`,
      });
      continue;
    }
    if (bd && !td) {
      changes.push({
        section: 'artwork',
        changeKind: 'removed',
        entityId: bd.id,
        entityCode: bd.code,
        entityLabel: bd.name,
        fieldPath: 'decoration',
        previousValue: `${bd.method} @ ${bd.placement}`,
        currentValue: null,
      });
      continue;
    }
    if (!bd || !td) continue;
    pushIfDifferent(changes, 'artwork', td.id, td.code, td.name, 'method', bd.method, td.method);
    pushIfDifferent(changes, 'artwork', td.id, td.code, td.name, 'placement', bd.placement, td.placement);
    pushIfDifferent(
      changes,
      'artwork',
      td.id,
      td.code,
      td.name,
      'dimensionsSpec',
      bd.dimensionsSpec.value,
      td.dimensionsSpec.value,
    );
    pushIfDifferent(
      changes,
      'artwork',
      td.id,
      td.code,
      td.name,
      'productionNotes',
      bd.productionNotes,
      td.productionNotes,
    );
  }

  // 10. Labels
  const baseLbls = indexByStableKey(baseProj.labelPackagingSpecs, (l) => l.type);
  const targetLbls = indexByStableKey(targetProj.labelPackagingSpecs, (l) => l.type);
  for (const key of new Set([...baseLbls.keys(), ...targetLbls.keys()])) {
    const bl: LabelPackagingSpec | undefined = baseLbls.get(key);
    const tl: LabelPackagingSpec | undefined = targetLbls.get(key);
    if (!bl && tl) {
      changes.push({
        section: 'labels',
        changeKind: 'added',
        entityId: tl.id,
        entityCode: tl.type,
        entityLabel: tl.placement,
        fieldPath: 'labelSpec',
        previousValue: null,
        currentValue: tl.careOrContentText || tl.placement,
      });
      continue;
    }
    if (bl && !tl) {
      changes.push({
        section: 'labels',
        changeKind: 'removed',
        entityId: bl.id,
        entityCode: bl.type,
        entityLabel: bl.placement,
        fieldPath: 'labelSpec',
        previousValue: bl.careOrContentText || bl.placement,
        currentValue: null,
      });
      continue;
    }
    if (!bl || !tl) continue;
    pushIfDifferent(changes, 'labels', tl.id, tl.type, tl.placement, 'placement', bl.placement, tl.placement);
    pushIfDifferent(
      changes,
      'labels',
      tl.id,
      tl.type,
      tl.placement,
      'attachmentMethod',
      bl.attachmentMethod,
      tl.attachmentMethod,
    );
    pushIfDifferent(
      changes,
      'labels',
      tl.id,
      tl.type,
      tl.placement,
      'careOrContentText',
      bl.careOrContentText,
      tl.careOrContentText,
    );
    pushIfDifferent(
      changes,
      'labels',
      tl.id,
      tl.type,
      tl.placement,
      'dimensionsSpec',
      bl.dimensionsSpec.value,
      tl.dimensionsSpec.value,
    );
  }

  // 11. Packaging
  const bp = baseProj.packagingConfig;
  const tp = targetProj.packagingConfig;
  if (bp || tp) {
    const pkgFields: Array<[string, unknown, unknown]> = [
      ['applicabilityMode', bp?.applicabilityMode, tp?.applicabilityMode],
      ['foldingInstructions', bp?.foldingInstructions.value, tp?.foldingInstructions.value],
      ['individualPackagingMaterial', bp?.individualPackagingMaterial.value, tp?.individualPackagingMaterial.value],
      ['polybagDimensionsAndWarning', bp?.polybagDimensionsAndWarning.value, tp?.polybagDimensionsAndWarning.value],
      ['masterCartonDimensionsSpec', bp?.masterCartonDimensionsSpec.value, tp?.masterCartonDimensionsSpec.value],
      ['unitsPerCarton', bp?.unitsPerCarton.value, tp?.unitsPerCarton.value],
      ['packingNotes', bp?.packingNotes, tp?.packingNotes],
    ];
    for (const [f, prev, curr] of pkgFields) {
      pushIfDifferent(changes, 'packaging', 'packaging_config', 'PKG', 'Packaging Configuration', f, prev, curr);
    }
  }

  // 12. Quality Requirements
  const baseQuals = indexByStableKey(baseProj.qualityRequirements ?? [], (q) => q.code);
  const targetQuals = indexByStableKey(targetProj.qualityRequirements ?? [], (q) => q.code);
  for (const key of new Set([...baseQuals.keys(), ...targetQuals.keys()])) {
    const bq: QualityTestRequirement | undefined = baseQuals.get(key);
    const tq: QualityTestRequirement | undefined = targetQuals.get(key);
    if (!bq && tq) {
      changes.push({
        section: 'quality',
        changeKind: 'added',
        entityId: tq.id,
        entityCode: tq.code,
        entityLabel: tq.requiredSpecification,
        fieldPath: 'qualityRequirement',
        previousValue: null,
        currentValue: tq.acceptanceCriteria.value ?? tq.requiredSpecification,
      });
      continue;
    }
    if (bq && !tq) {
      changes.push({
        section: 'quality',
        changeKind: 'removed',
        entityId: bq.id,
        entityCode: bq.code,
        entityLabel: bq.requiredSpecification,
        fieldPath: 'qualityRequirement',
        previousValue: bq.acceptanceCriteria.value ?? bq.requiredSpecification,
        currentValue: null,
      });
      continue;
    }
    if (!bq || !tq) continue;
    pushIfDifferent(
      changes,
      'quality',
      tq.id,
      tq.code,
      tq.requiredSpecification,
      'requiredSpecification',
      bq.requiredSpecification,
      tq.requiredSpecification,
    );
    pushIfDifferent(
      changes,
      'quality',
      tq.id,
      tq.code,
      tq.requiredSpecification,
      'testMethodStandard',
      bq.testMethodStandard,
      tq.testMethodStandard,
    );
    pushIfDifferent(
      changes,
      'quality',
      tq.id,
      tq.code,
      tq.requiredSpecification,
      'acceptanceCriteria',
      bq.acceptanceCriteria.value,
      tq.acceptanceCriteria.value,
    );
    pushIfDifferent(
      changes,
      'quality',
      tq.id,
      tq.code,
      tq.requiredSpecification,
      'actualResult',
      bq.actualResult.value,
      tq.actualResult.value,
    );
    pushIfDifferent(
      changes,
      'quality',
      tq.id,
      tq.code,
      tq.requiredSpecification,
      'reviewDecision',
      bq.reviewDecision,
      tq.reviewDecision,
    );
  }

  // 13. Drawing Documents (side-by-side historical reference + deterministic deltas)
  const baseDraws = indexByStableKey(baseProj.drawings, (d) => d.viewType);
  const targetDraws = indexByStableKey(targetProj.drawings, (d) => d.viewType);
  const drawingComparisons: DrawingSideBySideComparison[] = [];

  for (const key of new Set([...baseDraws.keys(), ...targetDraws.keys()])) {
    const bd = baseDraws.get(key);
    const td = targetDraws.get(key);
    const summaryDeltas: string[] = [];

    if (!bd && td) {
      summaryDeltas.push(`Added drawing view "${td.title}" (${td.viewType})`);
      changes.push({
        section: 'drawings',
        changeKind: 'added',
        entityId: td.id,
        entityCode: td.viewType.toUpperCase(),
        entityLabel: td.title,
        fieldPath: 'drawing',
        previousValue: null,
        currentValue: `${td.vectorObjects.length} vector objects, ${td.annotations.length} callouts`,
      });
      drawingComparisons.push({
        drawingId: td.id,
        viewType: td.viewType,
        title: td.title,
        changeKind: 'added',
        comparisonModeNote: 'Side-by-side historical rendering (exact pixel/vector overlay diff is not simulated).',
        baseDrawing: null,
        targetDrawing: {
          id: td.id,
          title: td.title,
          updatedAt: td.updatedAt,
          contentSha256: td.contentSha256,
          vectorObjectsCount: td.vectorObjects.length,
          annotationsCount: td.annotations.length,
          svgPayload: td.svgPayload,
        },
        summaryDeltas,
      });
      continue;
    }

    if (bd && !td) {
      summaryDeltas.push(`Removed drawing view "${bd.title}" (${bd.viewType})`);
      changes.push({
        section: 'drawings',
        changeKind: 'removed',
        entityId: bd.id,
        entityCode: bd.viewType.toUpperCase(),
        entityLabel: bd.title,
        fieldPath: 'drawing',
        previousValue: `${bd.vectorObjects.length} vector objects, ${bd.annotations.length} callouts`,
        currentValue: null,
      });
      drawingComparisons.push({
        drawingId: bd.id,
        viewType: bd.viewType,
        title: bd.title,
        changeKind: 'removed',
        comparisonModeNote: 'Side-by-side historical rendering (exact pixel/vector overlay diff is not simulated).',
        baseDrawing: {
          id: bd.id,
          title: bd.title,
          updatedAt: bd.updatedAt,
          contentSha256: bd.contentSha256,
          vectorObjectsCount: bd.vectorObjects.length,
          annotationsCount: bd.annotations.length,
          svgPayload: bd.svgPayload,
        },
        targetDrawing: null,
        summaryDeltas,
      });
      continue;
    }

    if (!bd || !td) continue;

    pushIfDifferent(changes, 'drawings', td.id, '', td.title, 'drawingTitle', bd.title, td.title);
    pushIfDifferent(changes, 'drawings', td.id, '', td.title, 'drawingView', bd.viewType, td.viewType);
    if (bd.svgPayload !== td.svgPayload) {
      summaryDeltas.push('Saved picture changed');
    }
    if (bd.vectorObjects.length !== td.vectorObjects.length) {
      summaryDeltas.push(`Shapes changed from ${bd.vectorObjects.length} to ${td.vectorObjects.length}`);
    } else if (JSON.stringify(bd.vectorObjects) !== JSON.stringify(td.vectorObjects)) {
      summaryDeltas.push('Shape or line details changed');
    }
    if (bd.annotations.length !== td.annotations.length) {
      summaryDeltas.push(`Callouts changed from ${bd.annotations.length} to ${td.annotations.length}`);
    } else if (JSON.stringify(bd.annotations) !== JSON.stringify(td.annotations)) {
      summaryDeltas.push('Callout details changed');
    }

    const geometryChanged = summaryDeltas.length > 0;
    if (geometryChanged) {
      changes.push({
        section: 'drawings',
        changeKind: 'modified',
        entityId: td.id,
        entityCode: td.viewType.toUpperCase(),
        entityLabel: td.title,
        fieldPath: 'drawingContent',
        previousValue: `${bd.vectorObjects.length} objects / ${bd.annotations.length} callouts`,
        currentValue: `${td.vectorObjects.length} objects / ${td.annotations.length} callouts (${summaryDeltas.join('; ')})`,
      });
    }

    drawingComparisons.push({
      drawingId: td.id,
      viewType: td.viewType,
      title: td.title,
      changeKind: geometryChanged || bd.title !== td.title || bd.viewType !== td.viewType ? 'modified' : 'unchanged',
      comparisonModeNote: 'Side-by-side historical rendering (exact pixel/vector overlay diff is not simulated).',
      baseDrawing: {
        id: bd.id,
        title: bd.title,
        updatedAt: bd.updatedAt,
        contentSha256: bd.contentSha256,
        vectorObjectsCount: bd.vectorObjects.length,
        annotationsCount: bd.annotations.length,
        svgPayload: bd.svgPayload,
      },
      targetDrawing: {
        id: td.id,
        title: td.title,
        updatedAt: td.updatedAt,
        contentSha256: td.contentSha256,
        vectorObjectsCount: td.vectorObjects.length,
        annotationsCount: td.annotations.length,
        svgPayload: td.svgPayload,
      },
      summaryDeltas,
    });
  }

  // 14. Included Frozen Attachments
  const baseAssetsMap = new Map(params.baseSubmission.frozenAssets.map((a) => [a.sourceAssetId, a]));
  const targetAssetsMap = new Map(params.targetSubmission.frozenAssets.map((a) => [a.sourceAssetId, a]));
  for (const key of new Set([...baseAssetsMap.keys(), ...targetAssetsMap.keys()])) {
    const ba = baseAssetsMap.get(key);
    const ta = targetAssetsMap.get(key);
    if (!ba && ta) {
      changes.push({
        section: 'attachments',
        changeKind: 'added',
        entityId: ta.sourceAssetId,
        entityCode: ta.assetCategory,
        entityLabel: ta.fileName,
        fieldPath: 'attachment',
        previousValue: null,
        currentValue: `${ta.fileName} (${ta.sizeBytes} bytes, sha256:${ta.sha256Hex.slice(0, 10)})`,
      });
    } else if (ba && !ta) {
      changes.push({
        section: 'attachments',
        changeKind: 'removed',
        entityId: ba.sourceAssetId,
        entityCode: ba.assetCategory,
        entityLabel: ba.fileName,
        fieldPath: 'attachment',
        previousValue: `${ba.fileName} (${ba.sizeBytes} bytes, sha256:${ba.sha256Hex.slice(0, 10)})`,
        currentValue: null,
      });
    } else if (ba && ta && ba.sha256Hex !== ta.sha256Hex) {
      changes.push({
        section: 'attachments',
        changeKind: 'modified',
        entityId: ta.sourceAssetId,
        entityCode: ta.assetCategory,
        entityLabel: ta.fileName,
        fieldPath: 'attachmentContentSha256',
        previousValue: `${ba.fileName} (sha256:${ba.sha256Hex.slice(0, 10)})`,
        currentValue: `${ta.fileName} (sha256:${ta.sha256Hex.slice(0, 10)})`,
      });
    }
  }

  // 15. Custom sections and their factory-facing fields
  const baseCustom = indexByStableKey(baseProj.customSections, (section) => section.title);
  const targetCustom = indexByStableKey(targetProj.customSections, (section) => section.title);
  for (const key of new Set([...baseCustom.keys(), ...targetCustom.keys()])) {
    const before = baseCustom.get(key);
    const after = targetCustom.get(key);
    const sectionTitle = after?.title ?? before?.title ?? '';
    pushIfDifferent(changes, 'custom_sections', key, '', sectionTitle, 'customSection', before?.title, after?.title);
    pushIfDifferent(
      changes,
      'custom_sections',
      key,
      '',
      sectionTitle,
      'description',
      before?.description,
      after?.description,
    );
    const baseFields = indexByStableKey(before?.fields ?? [], (field) => field.key);
    const targetFields = indexByStableKey(after?.fields ?? [], (field) => field.key);
    for (const fieldId of new Set([...baseFields.keys(), ...targetFields.keys()])) {
      const oldField = baseFields.get(fieldId);
      const newField = targetFields.get(fieldId);
      const label = newField?.label ?? oldField?.label ?? '';
      pushIfDifferent(
        changes,
        'custom_sections',
        fieldId,
        sectionTitle,
        label,
        'fieldLabel',
        oldField?.label,
        newField?.label,
      );
      pushIfDifferent(
        changes,
        'custom_sections',
        fieldId,
        sectionTitle,
        label,
        'fieldType',
        oldField?.fieldType,
        newField?.fieldType,
      );
      pushIfDifferent(
        changes,
        'custom_sections',
        fieldId,
        sectionTitle,
        label,
        'value',
        oldField?.value.value,
        newField?.value.value,
        {
          previousUnit: oldField?.unit,
          currentUnit: newField?.unit,
          unitMismatchWarning:
            oldField && newField && (oldField.unit || '') !== (newField.unit || '') ? 'Unit changed.' : undefined,
        },
      );
      pushIfDifferent(
        changes,
        'custom_sections',
        fieldId,
        sectionTitle,
        label,
        'tableColumns',
        oldField?.tableColumns?.join(', '),
        newField?.tableColumns?.join(', '),
      );
      pushIfDifferent(
        changes,
        'custom_sections',
        fieldId,
        sectionTitle,
        label,
        'tableRows',
        customTableRows(oldField),
        customTableRows(newField),
      );
    }
  }

  const bySection: Record<string, number> = {};
  let added = 0;
  let removed = 0;
  let modified = 0;
  for (const ch of changes) {
    bySection[ch.section] = (bySection[ch.section] ?? 0) + 1;
    if (ch.changeKind === 'added') added++;
    else if (ch.changeKind === 'removed') removed++;
    else modified++;
  }

  const isIdenticalTechnicalContent = changes.length === 0;
  return {
    baseSubmissionId: params.baseSubmission.id,
    baseSubmissionSequence: params.baseSubmission.submissionSequence,
    baseRevision: params.baseSubmission.submittedRevision,
    baseRevisionLabel: baseProj.revisionLabel,
    targetSubmissionId: params.targetSubmission.id,
    targetSubmissionSequence: params.targetSubmission.submissionSequence,
    targetRevision: params.targetSubmission.submittedRevision,
    targetRevisionLabel: targetProj.revisionLabel,
    comparedAt: new Date().toISOString(),
    isIdenticalTechnicalContent,
    unchangedWarning: isIdenticalTechnicalContent
      ? 'No technical specification, drawing, or attachment differences detected between these two submissions. Do not assume previously requested revisions were resolved without inspecting the specification.'
      : null,
    summaryCounts: {
      totalChanges: changes.length,
      added,
      removed,
      modified,
      bySection,
    },
    changes,
    drawingComparisons,
  };
}

function customTableRows(field?: CustomField): string | undefined {
  return field?.tableRows
    ?.map((row) => field.tableColumns?.map((column) => `${column}: ${row[column] ?? '—'}`).join(' · '))
    .join('\n');
}

export interface FeedbackTargetFreshness {
  status: 'matched_unchanged' | 'matched_modified_in_draft' | 'stale_missing_in_draft' | 'general_unlinked';
  message: string;
  targetWorkspaceTab: string;
}

/**
 * Evaluates whether a technical entity or drawing element referenced by historical review feedback
 * still exists in the customer's current editable working draft (Prompt 09 §14).
 * Never silently redirects a deleted entity — preserves original reference and discloses staleness.
 */
export function evaluateFeedbackTargetFreshness(
  feedback: StructuredFeedbackItem,
  submittedProject: TechPackProject,
  workingDraftProject: TechPackProject,
): FeedbackTargetFreshness {
  const sectionToTab: Record<StructuredFeedbackItem['sectionId'], string> = {
    overview: 'overview',
    measurements: 'measurements',
    grading: 'measurements',
    materials: 'materials',
    bom: 'bom',
    construction: 'construction',
    colorways: 'colorways',
    artwork: 'artwork',
    labels_packaging: 'labels',
    quality: 'quality',
    drawings: 'drawings',
    attachments: 'review',
    general: 'overview',
  };
  const targetWorkspaceTab = sectionToTab[feedback.sectionId] ?? 'overview';

  // Check drawing reference first if present
  if (feedback.drawingRef) {
    const subDrawing = submittedProject.drawings.find((d) => d.id === feedback.drawingRef?.drawingId);
    const workDrawing = workingDraftProject.drawings.find((d) => d.id === feedback.drawingRef?.drawingId);
    if (!workDrawing) {
      return {
        status: 'stale_missing_in_draft',
        message: `Stale drawing reference: Drawing "${feedback.drawingRef.drawingTitle || feedback.drawingRef.drawingId}" (${feedback.drawingRef.viewType}) was removed from the current working draft.`,
        targetWorkspaceTab: 'drawings',
      };
    }
    if (feedback.drawingRef.drawingObjectId) {
      const workObj = workDrawing.vectorObjects.find((o) => o.id === feedback.drawingRef?.drawingObjectId);
      if (!workObj) {
        return {
          status: 'stale_missing_in_draft',
          message: `Stale drawing object reference: Object "${feedback.drawingRef.drawingObjectName || feedback.drawingRef.drawingObjectId}" no longer exists in the current working drawing.`,
          targetWorkspaceTab: 'drawings',
        };
      }
      const subObj = subDrawing?.vectorObjects.find((o) => o.id === feedback.drawingRef?.drawingObjectId);
      if (subObj && JSON.stringify(subObj) !== JSON.stringify(workObj)) {
        return {
          status: 'matched_modified_in_draft',
          message: `Drawing object "${workObj.name}" has been modified in the working draft since Submission Rev ${feedback.submittedRevision}.`,
          targetWorkspaceTab: 'drawings',
        };
      }
    }
    if (feedback.drawingRef.annotationId) {
      const workAnn = workDrawing.annotations.find((a) => a.id === feedback.drawingRef?.annotationId);
      if (!workAnn) {
        return {
          status: 'stale_missing_in_draft',
          message: `Stale callout reference: Drawing callout "${feedback.drawingRef.annotationLabel || feedback.drawingRef.annotationId}" no longer exists in the current working drawing.`,
          targetWorkspaceTab: 'drawings',
        };
      }
      const subAnn = subDrawing?.annotations.find((a) => a.id === feedback.drawingRef?.annotationId);
      if (subAnn && JSON.stringify(subAnn) !== JSON.stringify(workAnn)) {
        return {
          status: 'matched_modified_in_draft',
          message: `Drawing callout "${workAnn.label}" has been modified in the working draft since Submission Rev ${feedback.submittedRevision}.`,
          targetWorkspaceTab: 'drawings',
        };
      }
    }
    if (subDrawing && subDrawing.svgPayload !== workDrawing.svgPayload) {
      return {
        status: 'matched_modified_in_draft',
        message: `Drawing "${workDrawing.title}" has been updated in the working draft since submission.`,
        targetWorkspaceTab: 'drawings',
      };
    }
    return {
      status: 'matched_unchanged',
      message: `Linked drawing "${workDrawing.title}" matches the submitted snapshot.`,
      targetWorkspaceTab: 'drawings',
    };
  }

  if (!feedback.entityId || feedback.entityType === 'none') {
    return {
      status: 'general_unlinked',
      message: 'General section-level technical feedback.',
      targetWorkspaceTab,
    };
  }

  const findEntity = (proj: TechPackProject): unknown | undefined => {
    switch (feedback.entityType) {
      case 'pom':
        return proj.pointsOfMeasure.find((x) => x.id === feedback.entityId);
      case 'material':
        return (proj.materials ?? []).find((x) => x.id === feedback.entityId);
      case 'bom':
        return proj.bomEntries.find((x) => x.id === feedback.entityId);
      case 'construction':
        return proj.constructionSpecs.find((x) => x.id === feedback.entityId);
      case 'colorway':
        return proj.colorways.find((x) => x.id === feedback.entityId);
      case 'decoration':
        return proj.decorationSpecs.find((x) => x.id === feedback.entityId);
      case 'label_packaging':
        return proj.labelPackagingSpecs.find((x) => x.id === feedback.entityId);
      case 'quality':
        return (proj.qualityRequirements ?? []).find((x) => x.id === feedback.entityId);
      case 'drawing':
        return proj.drawings.find((x) => x.id === feedback.entityId);
      default:
        return undefined;
    }
  };

  const subEntity = findEntity(submittedProject);
  const workEntity = findEntity(workingDraftProject);

  if (!workEntity) {
    return {
      status: 'stale_missing_in_draft',
      message: `Stale reference: "${feedback.entityCodeOrLabel || feedback.entityId}" no longer exists in your current working draft (deleted or replaced after Rev ${feedback.submittedRevision}).`,
      targetWorkspaceTab,
    };
  }

  if (subEntity && JSON.stringify(subEntity) !== JSON.stringify(workEntity)) {
    return {
      status: 'matched_modified_in_draft',
      message: `"${feedback.entityCodeOrLabel || feedback.entityId}" has been edited in your working draft since Rev ${feedback.submittedRevision}.`,
      targetWorkspaceTab,
    };
  }

  return {
    status: 'matched_unchanged',
    message: `"${feedback.entityCodeOrLabel || feedback.entityId}" in the working draft currently matches Rev ${feedback.submittedRevision}.`,
    targetWorkspaceTab,
  };
}
