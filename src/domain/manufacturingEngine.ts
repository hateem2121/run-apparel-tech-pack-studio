import { ensureHydratedDrawingDoc } from '../services/drawingAdapter';
import { isPartSizeAmount, partAppliesToSize } from './bomUnits';
import { buildInitialCategoryStructures } from './categories';
import { indexPartsByReference } from './materialReferences';
import {
  fromScaledInt,
  recalculateAllProjectPoms,
  safeAddDimensions,
  safeMultiplyDimension,
  toScaledInt,
} from './measurementEngine';
import {
  type BomEntry,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  type MaterialSpec,
  type ProductCategoryId,
  type TechPackProject,
} from './schemas';
import { sharedStepName } from './stepNames';

// ============================================================================
// 1. OFFICIAL INDUSTRY STANDARDS METADATA CATALOG (Prompt 05 §23)
// ============================================================================

export interface StandardReferenceMetadata {
  code: string;
  editionYear: number;
  titleSummary: string;
  applicableDomains: Array<
    'measurements' | 'size_designation' | 'stitch_types' | 'seam_types' | 'care_labelling' | 'seam_tensile_testing'
  >;
  scopeAndLimitationsNote: string;
}

/**
 * Verified current editions of international apparel & textile standards (Prompt 05 §23).
 * Never reproduces proprietary licensed text/graphics and never claims automatic legal compliance.
 */
export const OFFICIAL_STANDARDS_REFERENCES: Record<string, StandardReferenceMetadata> = {
  'ISO 8559-1:2017': {
    code: 'ISO 8559-1:2017',
    editionYear: 2017,
    titleSummary: 'Size designation of clothes — Part 1: Anthropometric definitions for body measurement',
    applicableDomains: ['measurements'],
    scopeAndLimitationsNote:
      'Defines anatomical landmarks and body measurements (`body_reference`), which are distinct from finished garment pattern dimensions (`finished_garment`).',
  },
  'ISO 8559-2:2025': {
    code: 'ISO 8559-2:2025',
    editionYear: 2025,
    titleSummary: 'Size designation of clothes — Part 2: Primary and secondary dimension indicators',
    applicableDomains: ['size_designation'],
    scopeAndLimitationsNote:
      'Provides primary/secondary body dimension indicator conventions; does not mandate universal international size label equivalence.',
  },
  'ASTM D5219-25': {
    code: 'ASTM D5219-25',
    editionYear: 2025,
    titleSummary: 'Standard Terminology Relating to Body Dimensions for Apparel Sizing',
    applicableDomains: ['measurements', 'size_designation'],
    scopeAndLimitationsNote:
      'Standardizes body-dimension terminology for apparel sizing; finished garment ease and grading remain style-specific.',
  },
  'ISO 4915:1991': {
    code: 'ISO 4915:1991',
    editionYear: 1991,
    titleSummary: 'Textiles — Stitch types — Classification and terminology',
    applicableDomains: ['stitch_types'],
    scopeAndLimitationsNote:
      'Classifies stitch formations (Classes 100–600, e.g., 301 lockstitch, 406 two-needle bottom coverstitch, 504 three-thread overlock, 607 flatlock). Commercial stitch nicknames must be verified before asserting an ISO code.',
  },
  'ISO 4916:1991': {
    code: 'ISO 4916:1991',
    editionYear: 1991,
    titleSummary: 'Textiles — Seam types — Classification and terminology',
    applicableDomains: ['seam_types'],
    scopeAndLimitationsNote:
      'Classifies structural seam configurations (Classes 1–8, e.g., SSa-1 superimposed seam, LSc-2 lapped felled seam, EFb-1 bound edge finish), distinct from stitch formation class.',
  },
  'ISO 3758:2023': {
    code: 'ISO 3758:2023',
    editionYear: 2023,
    titleSummary: 'Textiles — Care labelling code using symbols',
    applicableDomains: ['care_labelling'],
    scopeAndLimitationsNote:
      'Defines care symbol sequences (wash, bleach, dry, iron, professional textile care). Graphical symbols are subject to trademark/licensing rules and regional legal variations (e.g. FTC 16 CFR Part 423, EU Textile Regulation).',
  },
  'ISO 13935-2:2026': {
    code: 'ISO 13935-2:2026',
    editionYear: 2026,
    titleSummary:
      'Textiles — Seam tensile properties of fabrics and made-up textile articles — Part 2: Determination of maximum force to seam rupture using the grab method',
    applicableDomains: ['seam_tensile_testing'],
    scopeAndLimitationsNote:
      'Applicable to specific woven/non-stretch seam constructions where grab-method seam rupture testing is specified; not universally applicable to elastomeric knit seams or non-textile hardware.',
  },
};

// ============================================================================
// 2. MATERIAL FIBER COMPOSITION VALIDATOR (Prompt 05 §7)
// ============================================================================

export const FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT = 0.05;

export function formatMaterialFiberComposition(fibers: MaterialSpec['compositionFibers']) {
  return fibers.map((fiber) => `${fiber.percentage}% ${fiber.fiberName}`).join(' / ');
}

export interface FiberCompositionAuditResult {
  status:
    | 'empty_draft'
    | 'valid_complete_100'
    | 'incomplete_partial_draft'
    | 'invalid_marked_complete_total'
    | 'invalid_exceeds_100'
    | 'invalid_negative_fiber';
  totalPercentage: number;
  toleranceUsedPct: number;
  compositionMarkedComplete: boolean;
  message: string;
}

export function validateMaterialFiberComposition(
  material: Pick<MaterialSpec, 'materialCode' | 'materialType' | 'compositionFibers' | 'compositionMarkedComplete'>,
): FiberCompositionAuditResult {
  const fibers = material.compositionFibers ?? [];
  const markedComplete = Boolean(material.compositionMarkedComplete);

  if (fibers.length === 0) {
    if (markedComplete) {
      return {
        status: 'invalid_marked_complete_total',
        totalPercentage: 0,
        toleranceUsedPct: FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT,
        compositionMarkedComplete: true,
        message: `Material "${material.materialCode}" is marked complete, but no fiber composition percentages have been supplied (0% vs required 100% ± ${FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT}%).`,
      };
    }
    return {
      status: 'empty_draft',
      totalPercentage: 0,
      toleranceUsedPct: FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT,
      compositionMarkedComplete: false,
      message: `Material "${material.materialCode}" has no structured fiber percentage breakdown entered yet.`,
    };
  }

  let scaledSum = 0;
  for (const f of fibers) {
    if (!Number.isFinite(f.percentage) || f.percentage <= 0) {
      return {
        status: 'invalid_negative_fiber',
        totalPercentage: f.percentage,
        toleranceUsedPct: FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT,
        compositionMarkedComplete: markedComplete,
        message: `Material "${material.materialCode}" contains invalid fiber percentage (${f.percentage}%) for "${f.fiberName}".`,
      };
    }
    scaledSum += toScaledInt(f.percentage);
  }

  const totalPct = fromScaledInt(scaledSum, 2);
  const diffFrom100 = Math.abs(totalPct - 100);

  if (diffFrom100 <= FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT + 1e-9) {
    return {
      status: 'valid_complete_100',
      totalPercentage: totalPct,
      toleranceUsedPct: FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT,
      compositionMarkedComplete: markedComplete,
      message: `Material "${material.materialCode}" fiber composition totals ${totalPct}% (valid within 100% ± ${FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT}%).`,
    };
  }

  if (totalPct > 100 + FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT) {
    return {
      status: 'invalid_exceeds_100',
      totalPercentage: totalPct,
      toleranceUsedPct: FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT,
      compositionMarkedComplete: markedComplete,
      message: `Material "${material.materialCode}" fiber composition totals ${totalPct}%, exceeding 100% + ${FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT}% tolerance.`,
    };
  }

  if (markedComplete) {
    return {
      status: 'invalid_marked_complete_total',
      totalPercentage: totalPct,
      toleranceUsedPct: FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT,
      compositionMarkedComplete: true,
      message: `Material "${material.materialCode}" is explicitly marked complete, but its fiber composition totals ${totalPct}% instead of 100% ± ${FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT}%.`,
    };
  }

  return {
    status: 'incomplete_partial_draft',
    totalPercentage: totalPct,
    toleranceUsedPct: FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT,
    compositionMarkedComplete: false,
    message: `Material "${material.materialCode}" fiber composition totals ${totalPct}% (incomplete draft; must equal 100% ± ${FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT}% when finalized).`,
  };
}

// ============================================================================
// 3. DETERMINISTIC BOM CALCULATION & VARIANT ENGINE (Prompt 05 §8)
// ============================================================================

export interface BomRequirementCalculation {
  bomId: string;
  partCode: string;
  unit: BomEntry['consumptionUnit'];
  netConsumptionPerUnit: number | null;
  wasteAllowancePct: number | null;
  grossRequirementPerUnit: number | null;
  sizeSpecificGrossRequirements: Record<
    string,
    {
      netQuantity: number | null;
      grossQuantity: number | null;
      dimensionOrLengthSpec?: string;
      partCodeEffective: string;
    }
  >;
}

/**
 * Calculates deterministic net and waste-adjusted gross material/component requirements
 * for a BOM entry across sizes without ever inventing consumption values (Prompt 05 §8).
 */
export function calculateBomEntryRequirement(entry: BomEntry, sizeCodes: string[]): BomRequirementCalculation {
  const baseNet =
    entry.consumptionPerUnit.value !== null ? entry.consumptionPerUnit.value : (entry.quantityPerUnit?.value ?? null);

  const suppliedWaste = entry.wasteAllowancePct?.value;
  const wastePct = suppliedWaste != null && suppliedWaste >= 0 && suppliedWaste <= 100 ? suppliedWaste : null;

  const computeGross = (net: number | null): number | null => {
    if (net === null || !isPartSizeAmount(net) || wastePct === null) return null;
    if (wastePct === 0) return fromScaledInt(toScaledInt(net), 4);
    const wasteMultiplier = safeAddDimensions(1, wastePct / 100, 4);
    return safeMultiplyDimension(net, wasteMultiplier, 4);
  };

  const grossBase = computeGross(baseNet);
  const sizeSpecificGrossRequirements: BomRequirementCalculation['sizeSpecificGrossRequirements'] = {};

  const targetSizes = sizeCodes.filter((size) => partAppliesToSize(entry, size));

  for (const szCode of targetSizes) {
    const variant = entry.sizeVariants?.[szCode];
    const effectiveNet =
      variant && variant.quantityOverride !== undefined && variant.quantityOverride !== null
        ? variant.quantityOverride
        : baseNet;
    sizeSpecificGrossRequirements[szCode] = {
      netQuantity: effectiveNet,
      grossQuantity: computeGross(effectiveNet),
      dimensionOrLengthSpec: variant?.dimensionOrLengthSpec,
      partCodeEffective: variant?.partCodeOverride?.trim() || entry.partCode,
    };
  }

  return {
    bomId: entry.id,
    partCode: entry.partCode,
    unit: entry.consumptionUnit,
    netConsumptionPerUnit: baseNet,
    wasteAllowancePct: wastePct,
    grossRequirementPerUnit: grossBase,
    sizeSpecificGrossRequirements,
  };
}

// ============================================================================
// 4. COLORWAY DEPENDENCY GUARD (Prompt 05 §10)
// ============================================================================

export interface ColorwayDependencyReport {
  colorwayId: string;
  colorwayCode: string;
  colorwayName: string;
  dependentBomEntryIds: string[];
  dependentDecorationIds: string[];
  dependentPackagingVariantKeys: string[];
  totalDependentReferences: number;
}

export function inspectColorwayDependencies(project: TechPackProject, colorwayId: string): ColorwayDependencyReport {
  const cw = project.colorways.find((c) => c.id === colorwayId);
  const dependentBomEntryIds: string[] = [];
  for (const bom of project.bomEntries) {
    if (bom.colorwayMappings?.[colorwayId]?.trim() || (bom.applicableColorwayIds ?? []).includes(colorwayId)) {
      dependentBomEntryIds.push(bom.id);
    }
  }

  const dependentDecorationIds: string[] = [];
  for (const dec of project.decorationSpecs) {
    if (
      (dec.applicableColorwayIds ?? []).includes(colorwayId) ||
      (dec.colorwayInkMappings ?? []).some((m) => m.colorwayId === colorwayId)
    ) {
      dependentDecorationIds.push(dec.id);
    }
  }

  const dependentPackagingVariantKeys: string[] = [];
  const pkgOverrides = project.packagingConfig?.variantPackagingOverrides ?? {};
  if (pkgOverrides[colorwayId]) {
    dependentPackagingVariantKeys.push(colorwayId);
  }

  return {
    colorwayId,
    colorwayCode: cw?.code ?? colorwayId,
    colorwayName: cw?.name ?? 'Unknown Colorway',
    dependentBomEntryIds,
    dependentDecorationIds,
    dependentPackagingVariantKeys,
    totalDependentReferences:
      dependentBomEntryIds.length + dependentDecorationIds.length + dependentPackagingVariantKeys.length,
  };
}

/**
 * Safely removes a colorway only if it has no dependent specification references,
 * or if `options.explicitResolution === 'detach_dependent_references'` is provided (Prompt 05 §10).
 */
export function removeColorwayWithSafeguard(
  project: TechPackProject,
  colorwayId: string,
  options: { explicitResolution?: 'block_if_referenced' | 'detach_dependent_references'; nowIso?: string } = {},
):
  | { ok: true; project: TechPackProject; detachedReport: ColorwayDependencyReport }
  | { ok: false; error: string; dependencyReport: ColorwayDependencyReport } {
  const depReport = inspectColorwayDependencies(project, colorwayId);
  const mode = options.explicitResolution ?? 'block_if_referenced';

  if (depReport.totalDependentReferences > 0 && mode === 'block_if_referenced') {
    return {
      ok: false,
      error: `Cannot delete colorway "${depReport.colorwayCode} (${depReport.colorwayName})" without explicit resolution because it is referenced by ${depReport.dependentBomEntryIds.length} BOM item(s), ${depReport.dependentDecorationIds.length} artwork spec(s), and ${depReport.dependentPackagingVariantKeys.length} packaging override(s).`,
      dependencyReport: depReport,
    };
  }

  const nowIso = options.nowIso ?? new Date().toISOString();
  const nextColorways = project.colorways.filter((c) => c.id !== colorwayId);
  const nextBom = project.bomEntries.map((b) => {
    const nextMap = { ...b.colorwayMappings };
    delete nextMap[colorwayId];
    return {
      ...b,
      colorwayMappings: nextMap,
      applicableColorwayIds: (b.applicableColorwayIds ?? []).filter((id) => id !== colorwayId),
    };
  });
  const nextDec = project.decorationSpecs.map((d) => ({
    ...d,
    applicableColorwayIds: (d.applicableColorwayIds ?? []).filter((id) => id !== colorwayId),
    ...(d.colorwayInkMappings
      ? { colorwayInkMappings: d.colorwayInkMappings.filter((m) => m.colorwayId !== colorwayId) }
      : {}),
  }));
  const nextPkg = project.packagingConfig
    ? {
        ...project.packagingConfig,
        variantPackagingOverrides: Object.fromEntries(
          Object.entries(project.packagingConfig.variantPackagingOverrides ?? {}).filter(([k]) => k !== colorwayId),
        ),
      }
    : undefined;

  return {
    ok: true,
    detachedReport: depReport,
    project: {
      ...project,
      colorways: nextColorways,
      bomEntries: nextBom,
      decorationSpecs: nextDec,
      packagingConfig: nextPkg,
      updatedAt: nowIso,
    },
  };
}

// ============================================================================
// 5. CROSS-MODULE RELATIONSHIP SYNCHRONIZATION & INTEGRITY (Prompt 05 §16)
// ============================================================================

export interface CrossModuleBrokenLink {
  id: string;
  relationshipType:
    | 'pom_to_drawing'
    | 'bom_to_drawing'
    | 'construction_to_drawing'
    | 'bom_to_material'
    | 'construction_to_bom'
    | 'bom_to_colorway'
    | 'artwork_to_colorway'
    | 'artwork_to_drawing'
    | 'packaging_to_variant'
    | 'quality_to_specification'
    | 'custom_field_to_entity';
  sourceSection: string;
  sourceId: string;
  sourceLabel: string;
  missingTargetId: string;
  description: string;
  remediationHint: string;
}

/**
 * Synchronizes bidirectional backlinks between DrawingAnnotations and POM, BOM, and Construction records
 * without mutating any authoritative dimension or material specification values (Prompt 05 §16).
 */
export function synchronizeCrossModuleLinks(
  project: TechPackProject,
  nowIso = new Date().toISOString(),
): TechPackProject {
  const pomBacklinks = new Map<string, string[]>();
  const bomBacklinks = new Map<string, string[]>();
  const conBacklinks = new Map<string, string[]>();
  const conDrawingIds = new Map<string, string[]>();

  for (const drw of project.drawings) {
    for (const ann of drw.annotations) {
      if (ann.linkedPomId) {
        const list = pomBacklinks.get(ann.linkedPomId) ?? [];
        if (!list.includes(ann.id)) list.push(ann.id);
        pomBacklinks.set(ann.linkedPomId, list);
      }
      if (ann.linkedBomId) {
        const list = bomBacklinks.get(ann.linkedBomId) ?? [];
        if (!list.includes(ann.id)) list.push(ann.id);
        bomBacklinks.set(ann.linkedBomId, list);
      }
      if (ann.linkedConstructionId) {
        const list = conBacklinks.get(ann.linkedConstructionId) ?? [];
        if (!list.includes(ann.id)) list.push(ann.id);
        conBacklinks.set(ann.linkedConstructionId, list);

        const dList = conDrawingIds.get(ann.linkedConstructionId) ?? [];
        if (!dList.includes(drw.id)) dList.push(drw.id);
        conDrawingIds.set(ann.linkedConstructionId, dList);
      }
    }
  }

  return {
    ...project,
    pointsOfMeasure: project.pointsOfMeasure.map((p) => ({
      ...p,
      linkedDrawingAnnotationIds: pomBacklinks.get(p.id) ?? [],
    })),
    bomEntries: project.bomEntries.map((b) => ({
      ...b,
      linkedDrawingAnnotationIds: bomBacklinks.get(b.id) ?? [],
    })),
    constructionSpecs: project.constructionSpecs.map((c) => ({
      ...c,
      linkedAnnotationIds: conBacklinks.get(c.id) ?? [],
      linkedDrawingIds: Array.from(new Set([...(c.linkedDrawingIds ?? []), ...(conDrawingIds.get(c.id) ?? [])])),
    })),
    updatedAt: nowIso,
  };
}

/**
 * Inspects all cross-module entity references across the entire TechPackProject (Prompt 05 §16).
 */
export function inspectCrossModuleRelationships(project: TechPackProject): CrossModuleBrokenLink[] {
  const broken: CrossModuleBrokenLink[] = [];
  let seq = 1;

  const validPomIds = new Set(project.pointsOfMeasure.map((p) => p.id));
  const validMaterialIds = new Set((project.materials ?? []).map((m) => m.id));
  const validBomIds = new Set(project.bomEntries.map((b) => b.id));
  const validConIds = new Set(project.constructionSpecs.map((c) => c.id));
  const validColorwayIds = new Set(project.colorways.map((c) => c.id));
  const validSizeCodes = new Set(project.sizeSystem.sizes.map((s) => s.code));
  const validDecorationIds = new Set(project.decorationSpecs.map((d) => d.id));
  const validLabelIds = new Set(project.labelPackagingSpecs.map((l) => l.id));
  const validDrawingIds = new Set(project.drawings.map((d) => d.id));
  const validAnnotationIds = new Set<string>();
  for (const d of project.drawings) {
    for (const a of d.annotations) {
      validAnnotationIds.add(a.id);
    }
  }

  // 1. BOM -> Material & BOM -> Colorway
  for (const bom of project.bomEntries) {
    if (bom.materialId && !validMaterialIds.has(bom.materialId)) {
      broken.push({
        id: `xref_${seq++}`,
        relationshipType: 'bom_to_material',
        sourceSection: 'bom',
        sourceId: bom.id,
        sourceLabel: `${bom.partCode} (${bom.componentName})`,
        missingTargetId: bom.materialId,
        description: `Part “${bom.partCode}” points to a material this pack no longer has.`,
        remediationHint: `Open ${sharedStepName('materials')}. Choose the correct material for this part or choose No linked material.`,
      });
    }
    for (const cwId of bom.applicableColorwayIds ?? []) {
      if (!validColorwayIds.has(cwId)) {
        broken.push({
          id: `xref_${seq++}`,
          relationshipType: 'bom_to_colorway',
          sourceSection: 'bom',
          sourceId: bom.id,
          sourceLabel: bom.partCode,
          missingTargetId: cwId,
          description: `BOM entry "${bom.partCode}" references deleted Colorway ID "${cwId}".`,
          remediationHint: 'Remove the stale colorway reference or relink to an active colorway.',
        });
      }
    }
  }

  // 2. Construction -> BOM Component Refs & Drawings
  const partsByReference = indexPartsByReference(project.bomEntries);
  for (const con of project.constructionSpecs) {
    for (const compId of con.componentRefs ?? []) {
      if (!partsByReference.has(compId)) {
        broken.push({
          id: `xref_${seq++}`,
          relationshipType: 'construction_to_bom',
          sourceSection: 'construction',
          sourceId: con.id,
          sourceLabel: `${con.operationCode} (${con.areaOrSeam})`,
          missingTargetId: compId,
          description: `Construction operation "${con.operationCode}" references non-existent BOM Component ID "${compId}".`,
          remediationHint: 'Update the operation component reference to an active BOM entry.',
        });
      }
    }
    for (const drwId of con.linkedDrawingIds ?? []) {
      if (!validDrawingIds.has(drwId)) {
        broken.push({
          id: `xref_${seq++}`,
          relationshipType: 'construction_to_drawing',
          sourceSection: 'construction',
          sourceId: con.id,
          sourceLabel: con.operationCode,
          missingTargetId: drwId,
          description: `Construction operation "${con.operationCode}" references deleted Drawing ID "${drwId}".`,
          remediationHint: 'Relink to an active Technical Drawing view.',
        });
      }
    }
  }

  // 3. Artwork -> Colorways & Drawing Annotations
  for (const dec of project.decorationSpecs) {
    for (const cwId of dec.applicableColorwayIds ?? []) {
      if (!validColorwayIds.has(cwId)) {
        broken.push({
          id: `xref_${seq++}`,
          relationshipType: 'artwork_to_colorway',
          sourceSection: 'artwork',
          sourceId: dec.id,
          sourceLabel: `${dec.code} (${dec.name})`,
          missingTargetId: cwId,
          description: `Artwork specification "${dec.code}" references deleted Colorway ID "${cwId}".`,
          remediationHint: 'Relink the decoration specification to an active colorway.',
        });
      }
    }
    for (const annId of dec.linkedDrawingAnnotationIds ?? []) {
      if (!validAnnotationIds.has(annId)) {
        broken.push({
          id: `xref_${seq++}`,
          relationshipType: 'artwork_to_drawing',
          sourceSection: 'artwork',
          sourceId: dec.id,
          sourceLabel: dec.code,
          missingTargetId: annId,
          description: `Artwork specification "${dec.code}" references deleted Drawing Callout ID "${annId}".`,
          remediationHint: 'Relink the artwork specification to an active drawing callout.',
        });
      }
    }
  }

  // 4. Packaging -> Product Variants (Colorway ID or Size Code)
  if (project.packagingConfig) {
    for (const variantKey of Object.keys(project.packagingConfig.variantPackagingOverrides ?? {})) {
      if (!validColorwayIds.has(variantKey) && !validSizeCodes.has(variantKey)) {
        broken.push({
          id: `xref_${seq++}`,
          relationshipType: 'packaging_to_variant',
          sourceSection: 'labels_packaging',
          sourceId: 'packaging_config',
          sourceLabel: 'Packaging Variant Overrides',
          missingTargetId: variantKey,
          description: `Packaging override references unknown colorway or size key "${variantKey}".`,
          remediationHint: 'Remove the orphaned packaging variant override or bind it to an active size/colorway.',
        });
      }
    }
  }

  // 5. Quality Requirements -> Referenced Specification
  for (const qa of project.qualityRequirements ?? []) {
    if (qa.linkedEntitySection !== 'none' && qa.linkedEntityId) {
      let exists = false;
      if (qa.linkedEntitySection === 'measurements') exists = validPomIds.has(qa.linkedEntityId);
      else if (qa.linkedEntitySection === 'materials') exists = validMaterialIds.has(qa.linkedEntityId);
      else if (qa.linkedEntitySection === 'bom') exists = validBomIds.has(qa.linkedEntityId);
      else if (qa.linkedEntitySection === 'construction') exists = validConIds.has(qa.linkedEntityId);
      else if (qa.linkedEntitySection === 'colorways') exists = validColorwayIds.has(qa.linkedEntityId);
      else if (qa.linkedEntitySection === 'artwork') exists = validDecorationIds.has(qa.linkedEntityId);
      else if (qa.linkedEntitySection === 'labels_packaging') exists = validLabelIds.has(qa.linkedEntityId);

      if (!exists) {
        broken.push({
          id: `xref_${seq++}`,
          relationshipType: 'quality_to_specification',
          sourceSection: 'quality',
          sourceId: qa.id,
          sourceLabel: `${qa.code} (${qa.requiredSpecification})`,
          missingTargetId: qa.linkedEntityId,
          description: `Quality requirement "${qa.code}" references non-existent ${qa.linkedEntitySection} record "${qa.linkedEntityId}".`,
          remediationHint: 'Relink the quality requirement to an active specification record.',
        });
      }
    }
  }

  // 6. Custom Fields -> Entity References
  for (const sec of project.customSections ?? []) {
    for (const fld of sec.fields) {
      if (fld.fieldType === 'entity_ref' && fld.referencedEntityType && fld.referencedEntityId) {
        let exists = false;
        if (fld.referencedEntityType === 'pom') exists = validPomIds.has(fld.referencedEntityId);
        else if (fld.referencedEntityType === 'material') exists = validMaterialIds.has(fld.referencedEntityId);
        else if (fld.referencedEntityType === 'bom') exists = validBomIds.has(fld.referencedEntityId);
        else if (fld.referencedEntityType === 'construction') exists = validConIds.has(fld.referencedEntityId);
        else if (fld.referencedEntityType === 'colorway') exists = validColorwayIds.has(fld.referencedEntityId);
        else if (fld.referencedEntityType === 'decoration') exists = validDecorationIds.has(fld.referencedEntityId);
        else exists = true;

        if (!exists) {
          broken.push({
            id: `xref_${seq++}`,
            relationshipType: 'custom_field_to_entity',
            sourceSection: 'custom_sections',
            sourceId: fld.id,
            sourceLabel: `${sec.title} → ${fld.label}`,
            missingTargetId: fld.referencedEntityId,
            description: `Custom field "${fld.label}" references non-existent ${fld.referencedEntityType} ID "${fld.referencedEntityId}".`,
            remediationHint: 'Update the custom field entity reference.',
          });
        }
      }
    }
  }

  return broken;
}

// ============================================================================
// 6. SIX UNIVERSAL PRODUCT CATEGORY DEMO FIXTURES (Prompt 05 §20)
// ============================================================================

export type DemoArchetypeId =
  | 'basic_knit_tshirt'
  | 'multipanel_sports_jersey'
  | 'performance_leggings'
  | 'technical_outerwear_jacket'
  | 'expedition_backpack_duffel'
  | 'structured_six_panel_cap';

export interface DemoArchetypeDefinition {
  archetypeId: DemoArchetypeId;
  categoryId: ProductCategoryId;
  styleCode: string;
  styleName: string;
  subcategory: string;
  summary: string;
}

export const MANUFACTURING_DEMO_ARCHETYPES: DemoArchetypeDefinition[] = [
  {
    archetypeId: 'basic_knit_tshirt',
    categoryId: 'tshirts_polos',
    styleCode: 'DEMO-TSH-101',
    styleName: '[FICTIONAL DEMO] Essential Combed Jersey Crewneck Tee',
    subcategory: 'Short-Sleeve Crewneck Knit Top',
    summary:
      'Fictional demonstration fixture for automated testing of a single-jersey knit T-shirt with 1x1 rib neckband, twin-needle hems, and water-based chest screen print.',
  },
  {
    archetypeId: 'multipanel_sports_jersey',
    categoryId: 'jerseys_uniforms',
    styleCode: 'DEMO-JSY-202',
    styleName: '[FICTIONAL DEMO] AeroMesh Multi-Panel Match Jersey',
    subcategory: 'Sublimated Raglan Team Jersey',
    summary:
      'Fictional demonstration fixture for automated testing of a multi-panel performance match jersey with engineered mesh side gussets, flatlock raglan seams, and sublimated team graphics.',
  },
  {
    archetypeId: 'performance_leggings',
    categoryId: 'shorts_trousers_leggings',
    styleCode: 'DEMO-LEG-303',
    styleName: '[FICTIONAL DEMO] Velocity High-Rise Compression Legging',
    subcategory: 'Full-Length Compression Tight',
    summary:
      'Fictional demonstration fixture for automated testing of an 8-panel warp-knit compression tight with bonded pocket, ISO 607 flatlock inseams, and asymmetric size grading.',
  },
  {
    archetypeId: 'technical_outerwear_jacket',
    categoryId: 'jackets_outerwear',
    styleCode: 'DEMO-JKT-404',
    styleName: '[FICTIONAL DEMO] Alpine 3L Seam-Sealed Storm Jacket',
    subcategory: '3-Layer Waterproof Breathable Hard-Shell',
    summary:
      'Fictional demonstration fixture for automated testing of a 3-layer laminated outerwear jacket with size-graded waterproof zippers, 20mm seam tape, cord locks, and ISO 13935-2 seam tensile test requirements.',
  },
  {
    archetypeId: 'expedition_backpack_duffel',
    categoryId: 'bags_packs',
    styleCode: 'DEMO-BAG-505',
    styleName: '[FICTIONAL DEMO] Nomad 45L Ballistic Cordura Duffel Pack',
    subcategory: 'Convertible Technical Duffel & Backpack',
    summary:
      'Fictional demonstration fixture for automated testing of a one-size dimensional sewn accessory pack with 1000D woven nylon shell, closed-cell EVA shoulder strap foam, acetal buckles, and box-X bartack reinforcements.',
  },
  {
    archetypeId: 'structured_six_panel_cap',
    categoryId: 'caps_headwear',
    styleCode: 'DEMO-CAP-606',
    styleName: '[FICTIONAL DEMO] Pro-Tour Structured 6-Panel Snapback Cap',
    subcategory: 'Structured 6-Panel Crown Headwear',
    summary:
      'Fictional demonstration fixture for automated testing of structured headwear with buckram crown interlining, 3D puff front embroidery, stitched ventilation eyelets, and moisture-wicking sweatband.',
  },
];

/**
 * Creates a clearly labeled fictional demonstration project (`isDemoFixture: true`) for
 * isolated automated testing and demonstration across all 6 required product categories (Prompt 05 §20).
 *
 * CRITICAL CONTRACT RULE (Prompt 05 §20):
 * Real customer projects created via `buildInitialCategoryStructures` NEVER copy these fictional values.
 */
export function createFictionalDemoProjectFixture(
  archetypeId: DemoArchetypeId,
  actorId = 'usr_cust_alpha_01',
  organizationId = 'org_customer_alpha',
  nowIso = new Date().toISOString(),
): TechPackProject {
  const def = MANUFACTURING_DEMO_ARCHETYPES.find((a) => a.archetypeId === archetypeId);
  if (!def) throw new Error(`Unknown demo archetype: ${archetypeId}`);
  const initial = buildInitialCategoryStructures(def.categoryId, actorId, nowIso);

  const cw1Id = `cw_${archetypeId}_01`;
  const cw2Id = `cw_${archetypeId}_02`;

  const colorways = [
    {
      id: cw1Id,
      code: 'BLK-01',
      name: 'Obsidian Carbon [DEMO]',
      pantoneOrColorRef: createUserTraceableString('PANTONE 19-4006 TCX [DEMO]', actorId, nowIso),
      colorStandardSystem: 'pantone_tcx' as const,
      hexPreview: '#1C1917',
      physicalSwatchApproved: false,
      status: 'active' as const,
      materialColorMappings: { 'MAT-01': 'Carbon Black Lab-Dip #LD-101 [DEMO]' },
      trimColorMappings: { 'TRM-01': 'Matte Black Anodized [DEMO]' },
      artworkVariationNotes: 'High-contrast white ink / thread on dark ground [DEMO]',
      labelVariationNotes: 'Charcoal woven label with white text',
      constructionVariantNotes: 'Match thread to shell shade',
      supportingAssetIds: [],
      verificationStatus: 'unverified' as const,
      notes: 'Fictional demonstration colorway — screen preview only.',
    },
    {
      id: cw2Id,
      code: 'SLT-02',
      name: 'Glacier Mineral [DEMO]',
      pantoneOrColorRef: createUserTraceableString('PANTONE 15-4305 TCX [DEMO]', actorId, nowIso),
      colorStandardSystem: 'pantone_tcx' as const,
      hexPreview: '#94A3B8',
      physicalSwatchApproved: false,
      status: 'active' as const,
      materialColorMappings: { 'MAT-01': 'Mineral Grey Lab-Dip #LD-102 [DEMO]' },
      trimColorMappings: { 'TRM-01': 'Brushed Gunmetal [DEMO]' },
      artworkVariationNotes: 'Obsidian ink / thread on light mineral ground [DEMO]',
      labelVariationNotes: 'Charcoal woven label with white text',
      constructionVariantNotes: 'Match thread to mineral grey shell',
      supportingAssetIds: [],
      verificationStatus: 'unverified' as const,
      notes: 'Fictional demonstration colorway — screen preview only.',
    },
  ];

  const isBagOrCap = archetypeId === 'expedition_backpack_duffel' || archetypeId === 'structured_six_panel_cap';

  const mat1Id = `mat_${archetypeId}_shell`;
  const mat2Id = `mat_${archetypeId}_trim`;

  const materials: MaterialSpec[] = [
    {
      id: mat1Id,
      materialCode: 'MAT-01',
      materialName: isBagOrCap
        ? '[DEMO] Heavy-Duty Woven Technical Shell'
        : '[DEMO] Primary Performance Knit / Woven Shell',
      materialType: isBagOrCap ? 'woven_fabric' : 'knit_fabric',
      knitOrWoven: isBagOrCap ? 'woven' : 'knit',
      structureDescription: isBagOrCap ? 'Ballistic plain weave / twill' : 'Double-knit interlock',
      compositionFibers: isBagOrCap
        ? [{ fiberName: 'Recycled Polyamide', percentage: 100 }]
        : [
            { fiberName: 'Recycled Polyester', percentage: 88 },
            { fiberName: 'Elastane', percentage: 12 },
          ],
      compositionSummary: createUserTraceableString(
        isBagOrCap ? '100% Recycled Polyamide [DEMO]' : '88% Recycled Polyester / 12% Elastane [DEMO]',
        actorId,
        nowIso,
      ),
      weightSpec: createUserTraceableNumber(isBagOrCap ? 320 : 210, actorId, nowIso),
      weightUnit: 'gsm',
      fullWidth: createUserTraceableNumber(152, actorId, nowIso),
      usableWidth: createUserTraceableNumber(148, actorId, nowIso),
      widthUnit: 'cm',
      colorOrShadeNote: 'Per colorway lab-dip matrix',
      finishTreatment: 'Moisture management / DWR C0 finish [DEMO]',
      coatingOrLamination: archetypeId === 'technical_outerwear_jacket' ? '3L hydrophilic PU membrane [DEMO]' : '',
      stretchProperties: isBagOrCap ? 'Rigid / non-stretch' : '4-way mechanical + elastane recovery [DEMO]',
      shrinkageRequirement: createUserTraceableString('Max +/- 3.0% Length & Width [DEMO]', actorId, nowIso),
      performanceProperties: 'Abrasion & pilling resistance [DEMO]',
      placementUsage: 'Main body panels',
      supplierRef: 'Demo Mill Co. [FICTIONAL]',
      supplierMaterialCode: `DM-${def.styleCode}-01`,
      approvedAlternatives: [],
      testingRequirements: 'Colorfastness & dimensional stability [DEMO]',
      supportingAssetIds: [],
      verificationStatus: 'unverified',
      notes: 'Fictional demonstration material specification.',
    },
    {
      id: mat2Id,
      materialCode: 'MAT-02',
      materialName: '[DEMO] Structural Trim / Secondary Component Material',
      materialType:
        archetypeId === 'expedition_backpack_duffel'
          ? 'webbing_strapping'
          : archetypeId === 'structured_six_panel_cap'
            ? 'nonwoven_interlining'
            : 'rib_trim_fabric',
      knitOrWoven: isBagOrCap ? 'woven' : 'knit',
      structureDescription: 'High-density structural trim component',
      compositionFibers: [{ fiberName: 'Polyester', percentage: 100 }],
      compositionSummary: createUserTraceableString('100% Polyester [DEMO]', actorId, nowIso),
      weightSpec: createUserTraceableNumber(240, actorId, nowIso),
      weightUnit: 'gsm',
      fullWidth: createUserTraceableNumber(140, actorId, nowIso),
      usableWidth: createUserTraceableNumber(136, actorId, nowIso),
      widthUnit: 'cm',
      colorOrShadeNote: 'Matched to shell',
      finishTreatment: 'Pre-shrunk',
      coatingOrLamination: '',
      stretchProperties: 'Mechanical recovery',
      shrinkageRequirement: createUserTraceableString('Max +/- 2.0% [DEMO]', actorId, nowIso),
      performanceProperties: '',
      placementUsage: 'Secondary trim / reinforcement',
      supplierRef: 'Demo Trim Supplier [FICTIONAL]',
      supplierMaterialCode: `DT-${def.styleCode}-02`,
      approvedAlternatives: [],
      testingRequirements: '',
      supportingAssetIds: [],
      verificationStatus: 'unverified',
      notes: 'Fictional demonstration trim material.',
    },
  ];

  // Populate fictional POM values and grading rules appropriate to the archetype
  const demoBaseValues = [52.0, 71.0, 44.0, 22.5, 18.0, 14.0];
  const rawPoms = initial.pointsOfMeasure.map((pom, idx) => {
    const baseVal = demoBaseValues[idx % demoBaseValues.length];
    const isOneSize = initial.sizeSystem.sizes.length === 1;
    const gradingMethod = isOneSize
      ? ('not_applicable' as const)
      : idx === 0 && archetypeId === 'performance_leggings'
        ? ('asymmetric_per_size' as const)
        : idx === 1
          ? ('formula' as const)
          : ('incremental' as const);

    const perSizeStepIncrements: Record<string, number> = {};
    if (gradingMethod === 'asymmetric_per_size') {
      for (const sz of initial.sizeSystem.sizes) {
        perSizeStepIncrements[sz.code] = sz.code === 'XL' ? 3.0 : sz.code === 'XS' || sz.code === 'S' ? -1.5 : 2.0;
      }
    }

    return {
      ...pom,
      definition: `Fictional demonstration definition for ${pom.name}`,
      measurementLocation: 'Standard flat table inspection landmark [DEMO]',
      applicableComponent: 'Main Assembly',
      dimensionType:
        archetypeId === 'expedition_backpack_duffel' ? ('packaging_accessory' as const) : ('finished_garment' as const),
      precisionDecimals: 2,
      allowNegativeValues: false,
      sortOrder: idx,
      toleranceMinus: createUserTraceableNumber(-0.5, actorId, nowIso),
      tolerancePlus: createUserTraceableNumber(0.5, actorId, nowIso),
      gradingMethod,
      stepIncrement: isOneSize ? null : 2.0,
      perSizeStepIncrements,
      manualSizeOverrides: {},
      gradingFormula: gradingMethod === 'formula' ? 'BASE + INDEX * 1.5' : undefined,
      baseSizeValue: createUserTraceableNumber(baseVal, actorId, nowIso),
    };
  });

  const { poms: gradedPoms } = recalculateAllProjectPoms(rawPoms, initial.sizeSystem.sizes, actorId, 1, nowIso);

  // Populate BOM entries linked to materials, colorways, and size variants
  const bomEntries: BomEntry[] = initial.bomEntries.map((bom, idx) => {
    const sizeVariants: BomEntry['sizeVariants'] = {};
    if (bom.componentCategory === 'zipper_fastener' || idx === 1) {
      for (const [sIdx, sz] of initial.sizeSystem.sizes.entries()) {
        sizeVariants[sz.code] = {
          sizeCode: sz.code,
          quantityOverride: 1,
          dimensionOrLengthSpec: `${18 + sIdx * 1.5} cm [DEMO]`,
          partCodeOverride: `${bom.partCode}-${sz.code}`,
        };
      }
    }

    return {
      ...bom,
      componentDescription: `Fictional demonstration BOM component for ${def.styleName}`,
      materialId: idx === 0 ? mat1Id : mat2Id,
      composition: createUserTraceableString(
        idx === 0 ? '88% Recycled Polyester / 12% Elastane [DEMO]' : '100% Polyester [DEMO]',
        actorId,
        nowIso,
      ),
      weightSpec: createUserTraceableString(idx === 0 ? '210 GSM [DEMO]' : 'N/A', actorId, nowIso),
      widthSpec: createUserTraceableString(idx === 0 ? '148 cm cuttable [DEMO]' : 'Standard', actorId, nowIso),
      supplierRef: 'Demo Supplier [FICTIONAL]',
      materialCode: idx === 0 ? 'MAT-01' : 'MAT-02',
      quantityPerUnit: createUserTraceableNumber(1, actorId, nowIso),
      consumptionPerUnit: createUserTraceableNumber(idx === 0 ? 1.35 : 1.0, actorId, nowIso),
      wasteAllowancePct: createUserTraceableNumber(idx === 0 ? 5.0 : 2.0, actorId, nowIso),
      applicableSizeCodes: initial.sizeSystem.sizes.map((s) => s.code),
      applicableColorwayIds: [cw1Id, cw2Id],
      sizeVariants,
      colorwayMappings: {
        [cw1Id]: 'Obsidian Carbon Shade #01 [DEMO]',
        [cw2Id]: 'Glacier Mineral Shade #02 [DEMO]',
      },
      alternateMaterials: ['ALT-MAT-99 [DEMO]'],
      linkedDrawingAnnotationIds: [],
      verificationStatus: 'unverified',
    };
  });

  const constructionSpecs = initial.constructionSpecs.map((con, idx) => ({
    ...con,
    sequenceNumber: idx + 1,
    description: `Fictional demonstration assembly operation #${idx + 1} (${con.areaOrSeam})`,
    componentRefs: bomEntries[0] ? [bomEntries[0].id] : [],
    iso4915Verified: false,
    iso4916Verified: false,
    threadSpec: 'Tex 27 Core-Spun Polyester [DEMO]',
    stitchesPerInchOrCm: createUserTraceableString('11 SPI (4.3 stitches/cm) [DEMO]', actorId, nowIso),
    seamAllowance: createUserTraceableString('7 mm [DEMO]', actorId, nowIso),
    machineOrProcessNotes: 'Differential feed calibrated for stretch recovery [DEMO]',
    assemblySequenceNote: `Step ${idx + 1} in standard room sequence`,
    qualityCheckpoints: 'Zero skipped stitches; uniform seam grinning check [DEMO]',
    standardReferenceNote: 'Reference ISO 4915 / ISO 4916 classifications [DEMO]',
    customOperationFields: (archetypeId === 'expedition_backpack_duffel'
      ? { bartackStitchCount: '42-stitch Box-X reinforcement [DEMO]' }
      : {}) as Record<string, string>,
    linkedDrawingIds: initial.drawings[0] ? [initial.drawings[0].id] : [],
    linkedAnnotationIds: [],
    supportingAssetIds: [],
    verificationStatus: 'unverified' as const,
  }));

  const decorationSpecs = [
    {
      id: `dec_${archetypeId}_01`,
      code: 'ART-01',
      name: '[DEMO] Primary Brand Chest / Front Mark',
      description: 'Fictional brand emblem placement for automated testing',
      method:
        archetypeId === 'structured_six_panel_cap'
          ? ('embroidery' as const)
          : archetypeId === 'multipanel_sports_jersey'
            ? ('sublimation' as const)
            : ('screen_print' as const),
      placement:
        archetypeId === 'structured_six_panel_cap'
          ? 'Center Front Crown Panel'
          : archetypeId === 'expedition_backpack_duffel'
            ? 'Front Pocket Upper Center'
            : 'Left Chest 8.5cm below shoulder seam [DEMO]',
      orientation: 'Horizontal level with floor',
      widthSpec: createUserTraceableNumber(6.5, actorId, nowIso),
      heightSpec: createUserTraceableNumber(2.4, actorId, nowIso),
      dimensionUnit: 'cm' as const,
      dimensionsSpec: createUserTraceableString('6.5 cm W × 2.4 cm H [DEMO]', actorId, nowIso),
      placementReferencePoint: 'High Point Shoulder (HPS) & Center Front (CF)',
      positioningMeasurements: createUserTraceableString(
        '8.5 cm down from HPS, 7.0 cm left of CF [DEMO]',
        actorId,
        nowIso,
      ),
      isPositionManufacturingApproved: false,
      artworkColors: ['White #FFFFFF [DEMO]', 'Carbon #1C1917 [DEMO]'],
      applicableColorwayIds: [cw1Id, cw2Id],
      applicableSizeCodes: initial.sizeSystem.sizes.map((s) => s.code),
      colorwayNote: 'Contrast logo colour per colorway chart [DEMO]',
      productionNotes: 'Cure / tension test required prior to bulk run [DEMO]',
      supportingAssetIds: [],
      linkedDrawingAnnotationIds: [],
      verificationStatus: 'unverified' as const,
    },
  ];

  const labelPackagingSpecs = [
    {
      id: `lbl_${archetypeId}_01`,
      type: 'main_brand_label' as const,
      labelMaterial: 'High-definition recycled polyester satin weave [DEMO]',
      placement: 'Centered at inside back neck / interior seam [DEMO]',
      attachmentMethod: 'Heat transfer or single-needle topstitch [DEMO]',
      careOrContentText: 'RUN APPAREL STUDIO · SIZE AS MARKED [DEMO]',
      countryOfOriginText: 'Origin TBD by Manufacturing Partner',
      iso3758ReferenceNote: 'Care symbol sequence per ISO 3758:2023 (subject to verified lab test)',
      languagesRequired: ['EN', 'FR'],
      regionalRequirements: ['US FTC Care Rule', 'EU Textile Regulation 1007/2011'],
      legalComplianceVerifiedByExpert: false,
      dimensionsSpec: createUserTraceableString('40 mm × 25 mm [DEMO]', actorId, nowIso),
      supportingAssetIds: [],
      verificationStatus: 'unverified' as const,
      notes: 'Fictional demonstration label record.',
    },
  ];

  const packagingConfig = {
    applicabilityMode:
      archetypeId === 'structured_six_panel_cap'
        ? ('headwear_structured' as const)
        : archetypeId === 'expedition_backpack_duffel'
          ? ('bag_accessory' as const)
          : ('apparel_folded' as const),
    foldingInstructions: createUserTraceableString(
      isBagOrCap
        ? 'Pack uncrushed with internal tissue support [DEMO]'
        : 'Standard 28cm × 35cm flat fold with acid-free tissue [DEMO]',
      actorId,
      nowIso,
    ),
    individualPackagingMaterial: createUserTraceableString(
      '100% recycled LDPE polybag with suffocation warning [DEMO]',
      actorId,
      nowIso,
    ),
    polybagDimensionsAndWarning: createUserTraceableString(
      '30 cm × 40 cm × 0.04 mm; multi-language warning print [DEMO]',
      actorId,
      nowIso,
    ),
    insertsAndTissueSpec: 'Recycled cardboard collar/crown support insert [DEMO]',
    hangtagAndStickerSpec: 'Attach swift-tack loop at left seam / zipper pull [DEMO]',
    sizeIdentificationStickerSpec: 'Contrasting size strip sticker on lower-right polybag corner',
    barcodeOrCustomerRefFormat: 'EAN-13 / GS1-128 carton label [DEMO]',
    masterCartonDimensionsSpec: createUserTraceableString(
      '60 cm × 40 cm × 30 cm 5-ply corrugated [DEMO]',
      actorId,
      nowIso,
    ),
    unitsPerCarton: createUserTraceableNumber(isBagOrCap ? 12 : 24, actorId, nowIso),
    assortmentRatioSpec: 'Solid colour / musical size ratio per PO [DEMO]',
    handlingAndMoistureInstructions: 'Keep dry; include 2× silicafree clay desiccant packs per carton [DEMO]',
    packingNotes: 'Fictional demonstration packaging specification.',
    variantPackagingOverrides: {
      [cw1Id]: 'Black matte hangtag string [DEMO]',
    },
    supportingAssetIds: [],
    linkedDrawingIds: initial.drawings[0] ? [initial.drawings[0].id] : [],
    verificationStatus: 'unverified' as const,
  };

  const qualityRequirements = [
    {
      id: `qa_${archetypeId}_01`,
      code: 'QA-DIM-01',
      category: 'dimensional_inspection' as const,
      requiredSpecification: `Verify base and graded dimensions for ${gradedPoms[0]?.pomCode ?? 'POM-01'} within +/- 0.5 cm tolerance`,
      plannedTest: 'Flat table pre-production sample measurement check',
      testMethodStandard: 'ISO 8559-1:2017 / ASTM D5219-25 reference landmarks',
      standardApplicabilityJustification: 'Applicable to finished garment dimensional verification against spec sheet.',
      acceptanceCriteria: createUserTraceableString(
        '100% of critical POMs within +/- tolerance [DEMO]',
        actorId,
        nowIso,
      ),
      actualResult: createMissingTraceableString(actorId, nowIso),
      supportingEvidenceNote: 'Pending physical PP sample measurement worksheet',
      supportingEvidenceAssetIds: [],
      reviewDecision: 'pending' as const,
      linkedEntitySection: 'measurements' as const,
      linkedEntityId: gradedPoms[0]?.id,
      notes: 'Fictional demonstration quality requirement.',
    },
    ...(archetypeId === 'technical_outerwear_jacket' || archetypeId === 'expedition_backpack_duffel'
      ? [
          {
            id: `qa_${archetypeId}_02`,
            code: 'QA-SEAM-02',
            category: 'seam_strength' as const,
            requiredSpecification: 'Verify structural load-bearing woven seam rupture resistance',
            plannedTest: 'Grab-method maximum force to seam rupture test',
            testMethodStandard: 'ISO 13935-2:2026',
            standardApplicabilityJustification:
              'Justified for non-stretch woven outerwear / ballistic pack structural seams.',
            acceptanceCriteria: createUserTraceableString(
              'Buyer target threshold to be confirmed by laboratory report [DEMO]',
              actorId,
              nowIso,
            ),
            actualResult: createMissingTraceableString(actorId, nowIso),
            supportingEvidenceNote: 'Requires accredited third-party lab test report',
            supportingEvidenceAssetIds: [],
            reviewDecision: 'pending' as const,
            linkedEntitySection: 'construction' as const,
            linkedEntityId: constructionSpecs[0]?.id,
            notes: 'Demonstrates justified reference to ISO 13935-2:2026 without inventing lab results.',
          },
        ]
      : []),
  ];

  const hydratedDrawings = initial.drawings.map((drw, dIdx) => {
    const hydrated = ensureHydratedDrawingDoc(drw, def.categoryId);
    if (dIdx === 0 && bomEntries[0] && constructionSpecs[0]) {
      return {
        ...hydrated,
        annotations: [
          ...hydrated.annotations,
          {
            id: `ann_demo_bom_${archetypeId}`,
            viewType: 'front' as const,
            label: `${bomEntries[0].partCode}: ${bomEntries[0].componentName}`,
            annotationKind: 'callout_bom' as const,
            badgeNumber: hydrated.annotations.length + 1,
            leaderStyle: 'elbow_arrow' as const,
            anchorX: 460,
            anchorY: 260,
            targetX: 620,
            targetY: 210,
            linkedBomId: bomEntries[0].id,
            notes: 'Linked BOM callout [DEMO]',
          },
          {
            id: `ann_demo_con_${archetypeId}`,
            viewType: 'front' as const,
            label: `${constructionSpecs[0].operationCode}: ${constructionSpecs[0].areaOrSeam}`,
            annotationKind: 'callout_construction' as const,
            badgeNumber: hydrated.annotations.length + 2,
            leaderStyle: 'elbow_arrow' as const,
            anchorX: 350,
            anchorY: 220,
            targetX: 230,
            targetY: 195,
            linkedConstructionId: constructionSpecs[0].id,
            notes: 'Linked Construction callout [DEMO]',
          },
        ],
      };
    }
    return hydrated;
  });

  const project: TechPackProject = {
    id: `prj_demo_${archetypeId}`,
    schemaVersion: '1.0.0',
    organizationId,
    ownerUserId: actorId,
    lifecycleState: 'in_progress',
    editingMode: 'professional',
    revisionNumber: 1,
    revisionLabel: 'Rev 1.0 (Demo Fixture)',
    revisionNotes: 'Fictional demonstration fixture for Milestone 5 automated verification.',
    style: {
      styleCode: def.styleCode,
      styleName: def.styleName,
      seasonOrCollection: 'FW26 DEMO ARCHETYPE',
      customerReference: `REF-${def.styleCode}`,
      categoryId: def.categoryId,
      productSubcategory: def.subcategory,
      productSummary: def.summary,
      intendedUse: 'Isolated automated testing and universal data model demonstration only.',
      fitDescription: isBagOrCap ? 'Structured dimensional accessory form' : 'Athletic ergonomic block [DEMO]',
      silhouetteDescription: def.subcategory,
      productVersion: 'v1.0-DEMO',
      targetGenderOrFit: isBagOrCap
        ? 'accessory_one_size'
        : initial.sizeSystem.sizes.length === 1
          ? 'accessory_one_size'
          : 'unisex',
      countryOfOriginTarget: 'Vietnam [DEMO]',
      technicalNotes: 'All numerical values in this fixture are explicitly fictional test data.',
      externalReferenceUrls: [],
      customMetadata: {
        fixtureArchetype: archetypeId,
        fictionalDisclaimer: 'true',
      },
    },
    organization: {
      folder: 'Demo Archetypes',
      collectionName: 'Milestone 5 Verification Suite',
      tags: ['demo-fixture', archetypeId],
      isFavorite: false,
    },
    baseMeasurementUnit: initial.sizeSystem.sizes[0]?.code === 'OS' ? 'cm' : 'cm',
    sizeSystem: {
      ...initial.sizeSystem,
      sizeType: initial.sizeSystem.sizes.length === 1 ? 'one_size' : 'alphabetic',
      version: '1.0',
    },
    colorways,
    materials,
    pointsOfMeasure: gradedPoms,
    bomEntries,
    constructionSpecs,
    decorationSpecs,
    labelPackagingSpecs,
    packagingConfig,
    qualityRequirements,
    drawings: hydratedDrawings,
    customSections: [
      {
        id: `csec_${archetypeId}_01`,
        title: 'Custom Manufacturing Protocol',
        description: 'Demonstrates extensible custom sections and entity-linked fields',
        sortOrder: 0,
        fields: [
          {
            id: `cfld_${archetypeId}_01`,
            key: 'sample_target_lead_days',
            label: 'Target Proto Sample Lead Time',
            groupName: 'Development Schedule',
            fieldType: 'unit_measure',
            value: createUserTraceableString('14', actorId, nowIso),
            unit: 'days',
            required: true,
            sortOrder: 0,
            selectOptions: [],
            tableColumns: [],
            tableRows: [],
            customExtraMetadataPreserved: 'preserved-across-migrations',
          },
          {
            id: `cfld_${archetypeId}_02`,
            key: 'primary_shell_ref',
            label: 'Primary Shell Material Entity Link',
            groupName: 'Traceability',
            fieldType: 'entity_ref',
            value: createUserTraceableString(mat1Id, actorId, nowIso),
            required: false,
            sortOrder: 1,
            selectOptions: [],
            tableColumns: [],
            tableRows: [],
            referencedEntityType: 'material',
            referencedEntityId: mat1Id,
          },
        ],
      },
    ],
    isDemoFixture: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    lastSavedByUserId: actorId,
  };

  return synchronizeCrossModuleLinks(project, nowIso);
}
