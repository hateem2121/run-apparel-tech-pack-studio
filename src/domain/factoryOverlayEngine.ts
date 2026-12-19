import type { FactoryEngineeringOverlay } from './factoryOverlaySchemas';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  type TechPackProject,
} from './schemas';

/**
 * Pure, non-mutating merge of RUN APPAREL's staff factory-engineering overlay onto
 * a customer tech pack or immutable submission snapshot. Customer fields stay intact
 * wherever staff have not provided a factory override.
 */
export function mergeFactoryOverlayIntoProject(
  project: TechPackProject,
  overlay: FactoryEngineeringOverlay | null | undefined,
  staffActorId = 'run_staff_overlay',
  nowIso = new Date().toISOString(),
): TechPackProject {
  if (!overlay) return project;

  const pointsOfMeasure = project.pointsOfMeasure.map((pom) => {
    const ov = overlay.pomOverrides[pom.id];
    if (!ov) return pom;
    return {
      ...pom,
      toleranceMinus:
        ov.toleranceMinus !== undefined
          ? createUserTraceableNumber(ov.toleranceMinus, staffActorId, nowIso)
          : pom.toleranceMinus,
      tolerancePlus:
        ov.tolerancePlus !== undefined
          ? createUserTraceableNumber(ov.tolerancePlus, staffActorId, nowIso)
          : pom.tolerancePlus,
      notes: ov.notes !== undefined && ov.notes.trim() !== '' ? ov.notes : pom.notes,
    };
  });

  const materials = (project.materials ?? []).map((mat) => {
    const ov = overlay.materialOverrides[mat.id];
    if (!ov) return mat;
    return {
      ...mat,
      usableWidth:
        ov.usableWidth !== undefined
          ? createUserTraceableNumber(ov.usableWidth, staffActorId, nowIso)
          : mat.usableWidth,
      widthUnit: ov.widthUnit ?? mat.widthUnit,
      shrinkageRequirement:
        ov.shrinkageRequirement !== undefined && ov.shrinkageRequirement.trim() !== ''
          ? createUserTraceableString(ov.shrinkageRequirement, staffActorId, nowIso)
          : mat.shrinkageRequirement,
      supplierRef: ov.supplierRef !== undefined && ov.supplierRef.trim() !== '' ? ov.supplierRef : mat.supplierRef,
      supplierMaterialCode:
        ov.supplierMaterialCode !== undefined && ov.supplierMaterialCode.trim() !== ''
          ? ov.supplierMaterialCode
          : mat.supplierMaterialCode,
    };
  });

  const bomEntries = project.bomEntries.map((bom) => {
    const ov = overlay.bomOverrides[bom.id];
    if (!ov) return bom;
    return {
      ...bom,
      consumptionPerUnit:
        ov.consumptionPerUnit !== undefined
          ? createUserTraceableNumber(ov.consumptionPerUnit, staffActorId, nowIso)
          : bom.consumptionPerUnit,
      wasteAllowancePct:
        ov.wasteAllowancePct !== undefined
          ? createUserTraceableNumber(ov.wasteAllowancePct, staffActorId, nowIso)
          : bom.wasteAllowancePct,
      widthSpec:
        ov.widthSpec !== undefined && ov.widthSpec.trim() !== ''
          ? createUserTraceableString(ov.widthSpec, staffActorId, nowIso)
          : bom.widthSpec,
      supplierRef: ov.supplierRef !== undefined && ov.supplierRef.trim() !== '' ? ov.supplierRef : bom.supplierRef,
      notes: ov.notes !== undefined && ov.notes.trim() !== '' ? ov.notes : bom.notes,
    };
  });

  const constructionSpecs = project.constructionSpecs.map((spec) => {
    const ov = overlay.constructionOverrides[spec.id];
    if (!ov) return spec;
    return {
      ...spec,
      stitchTypeIsoCode:
        ov.stitchTypeIsoCode !== undefined && ov.stitchTypeIsoCode.trim() !== ''
          ? ov.stitchTypeIsoCode
          : spec.stitchTypeIsoCode,
      seamType: ov.seamType !== undefined && ov.seamType.trim() !== '' ? ov.seamType : spec.seamType,
      stitchesPerInchOrCm:
        ov.stitchesPerInchOrCm !== undefined && ov.stitchesPerInchOrCm.trim() !== ''
          ? createUserTraceableString(ov.stitchesPerInchOrCm, staffActorId, nowIso)
          : spec.stitchesPerInchOrCm,
      seamAllowance:
        ov.seamAllowance !== undefined && ov.seamAllowance.trim() !== ''
          ? createUserTraceableString(ov.seamAllowance, staffActorId, nowIso)
          : spec.seamAllowance,
      edgeFinish: ov.edgeFinish !== undefined && ov.edgeFinish.trim() !== '' ? ov.edgeFinish : spec.edgeFinish,
      reinforcementDetail:
        ov.reinforcementDetail !== undefined && ov.reinforcementDetail.trim() !== ''
          ? ov.reinforcementDetail
          : spec.reinforcementDetail,
      workmanshipNote:
        ov.workmanshipNote !== undefined && ov.workmanshipNote.trim() !== ''
          ? ov.workmanshipNote
          : spec.workmanshipNote,
    };
  });

  let packagingConfig = project.packagingConfig;
  if (overlay.packagingOverride) {
    const basePack = packagingConfig ?? {
      applicabilityMode: 'apparel_folded' as const,
      foldingInstructions: createMissingTraceableString(staffActorId, nowIso),
      individualPackagingMaterial: createMissingTraceableString(staffActorId, nowIso),
      polybagDimensionsAndWarning: createMissingTraceableString(staffActorId, nowIso),
      insertsAndTissueSpec: '',
      hangtagAndStickerSpec: '',
      sizeIdentificationStickerSpec: '',
      barcodeOrCustomerRefFormat: '',
      masterCartonDimensionsSpec: createMissingTraceableString(staffActorId, nowIso),
      unitsPerCarton: createMissingTraceableNumber(staffActorId, nowIso),
      assortmentRatioSpec: '',
      handlingAndMoistureInstructions: '',
      variantPackagingOverrides: {},
      supportingAssetIds: [],
      linkedDrawingIds: [],
      packingNotes: '',
      verificationStatus: 'unverified' as const,
    };
    packagingConfig = {
      ...basePack,
      masterCartonDimensionsSpec:
        overlay.packagingOverride.masterCartonDimensions !== undefined &&
        overlay.packagingOverride.masterCartonDimensions.trim() !== ''
          ? createUserTraceableString(overlay.packagingOverride.masterCartonDimensions, staffActorId, nowIso)
          : basePack.masterCartonDimensionsSpec,
      unitsPerCarton:
        overlay.packagingOverride.unitsPerCarton !== undefined
          ? createUserTraceableNumber(overlay.packagingOverride.unitsPerCarton, staffActorId, nowIso)
          : basePack.unitsPerCarton,
      packingNotes:
        overlay.packagingOverride.notes !== undefined && overlay.packagingOverride.notes.trim() !== ''
          ? overlay.packagingOverride.notes
          : basePack.packingNotes,
    };
  }

  return {
    ...project,
    pointsOfMeasure,
    materials,
    bomEntries,
    constructionSpecs,
    packagingConfig,
    style:
      overlay.engineeringNotes.trim() !== ''
        ? {
            ...project.style,
            technicalNotes: project.style.technicalNotes
              ? `${project.style.technicalNotes}\n\n[RUN Apparel Factory Engineering]\n${overlay.engineeringNotes}`
              : `[RUN Apparel Factory Engineering]\n${overlay.engineeringNotes}`,
          }
        : project.style,
  };
}
