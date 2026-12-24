import type {
  LibraryColorwayRecord,
  LibraryColorwaySpec,
  LibraryMaterialRecord,
  LibraryMaterialSpec,
} from '../../../domain/materialLibrarySchemas';
import { type ColorStandardSystem, inferColorStandardSystem } from '../../../domain/pantoneCatalog';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  type GarmentLayer,
  type MaterialType,
  type TrimSubtype,
} from '../../../domain/schemas';

export type FabricConstruction = 'knit' | 'woven' | 'nonwoven';

export const FABRIC_CONSTRUCTION_LABELS: Record<FabricConstruction, string> = {
  knit: 'Knit',
  woven: 'Woven',
  nonwoven: 'Non-woven',
};

export const FABRIC_MATERIAL_TYPE_ORDER: readonly MaterialType[] = [
  'knit_fabric',
  'woven_fabric',
  'nonwoven_interlining',
  'mesh_netting',
  'rib_trim_fabric',
  'membrane_laminate',
  'foam_padding',
  'webbing_strapping',
  'elastomeric_trim',
  'thread_yarn',
  'hardware_metal_plastic',
  'packaging_material',
  'other',
];

export const TRIM_MATERIAL_TYPE_ORDER: readonly MaterialType[] = [
  'hardware_metal_plastic',
  'elastomeric_trim',
  'webbing_strapping',
  'thread_yarn',
  'rib_trim_fabric',
  'woven_fabric',
  'knit_fabric',
  'nonwoven_interlining',
  'mesh_netting',
  'membrane_laminate',
  'foam_padding',
  'packaging_material',
  'other',
];

export type MaterialFormDraft = {
  garmentLayer: GarmentLayer;
  knitOrWoven: FabricConstruction;
  materialType: MaterialType;
  trimSubtype: TrimSubtype;
  materialCode: string;
  materialName: string;
  composition: string;
  weightGsm: string;
  supplierRef: string;
  supplierMaterialCode: string;
  defaultUnitCost: string;
  currency: string;
  moq: string;
  leadTimeDays: string;
  finishTreatment: string;
  shrinkageNote: string;
  placementUsage: string;
  notes: string;
  supportingAssetIds: string[];
};

export type ColorwayFormDraft = {
  code: string;
  name: string;
  pantoneRef: string;
  colorStandardSystem?: ColorStandardSystem;
  hexPreview: string;
  notes: string;
  supportingAssetIds: string[];
};

export function defaultMaterialTypeForConstruction(construction: FabricConstruction): MaterialType {
  if (construction === 'woven') return 'woven_fabric';
  if (construction === 'nonwoven') return 'nonwoven_interlining';
  return 'knit_fabric';
}

export function defaultMaterialTypeForTrimSubtype(subtype: TrimSubtype): MaterialType {
  if (subtype === 'thread') return 'thread_yarn';
  if (subtype === 'elastic') return 'elastomeric_trim';
  if (subtype === 'buckle_webbing' || subtype === 'drawcord') return 'webbing_strapping';
  return 'hardware_metal_plastic';
}

export function emptyMaterialDraft(kind: 'fabric' | 'trim'): MaterialFormDraft {
  return {
    garmentLayer: 'outer_shell',
    knitOrWoven: 'knit',
    materialType: kind === 'trim' ? 'hardware_metal_plastic' : 'knit_fabric',
    trimSubtype: 'zipper',
    materialCode: kind === 'trim' ? 'LIB-TRM-01' : 'LIB-FAB-01',
    materialName: '',
    composition: '',
    weightGsm: '',
    supplierRef: '',
    supplierMaterialCode: '',
    defaultUnitCost: '',
    currency: 'USD',
    moq: '',
    leadTimeDays: '',
    finishTreatment: '',
    shrinkageNote: '',
    placementUsage: '',
    notes: '',
    supportingAssetIds: [],
  };
}

function formatCompositionFromSpec(spec: LibraryMaterialSpec): string {
  if (spec.compositionFibers.length > 0) {
    return spec.compositionFibers.map((f) => `${f.percentage}% ${f.fiberName}`).join(', ');
  }
  return spec.compositionSummary.value ?? '';
}

export function draftFromMaterialRecord(record: LibraryMaterialRecord): MaterialFormDraft {
  const construction: FabricConstruction =
    record.spec.knitOrWoven === 'woven' || record.spec.knitOrWoven === 'nonwoven' ? record.spec.knitOrWoven : 'knit';
  return {
    garmentLayer: record.spec.garmentLayer ?? 'outer_shell',
    knitOrWoven: construction,
    materialType:
      record.spec.materialType ?? (record.materialClass === 'trim' ? 'hardware_metal_plastic' : 'knit_fabric'),
    trimSubtype: record.spec.trimSpecs?.subtype ?? 'hardware_other',
    materialCode: record.spec.materialCode,
    materialName: record.spec.materialName,
    composition: formatCompositionFromSpec(record.spec),
    weightGsm: record.spec.weightSpec.value !== null ? String(record.spec.weightSpec.value) : '',
    supplierRef: record.spec.supplierRef ?? '',
    supplierMaterialCode: record.spec.supplierMaterialCode ?? '',
    defaultUnitCost: record.spec.defaultUnitCost !== undefined ? String(record.spec.defaultUnitCost) : '',
    currency: record.spec.currency ?? 'USD',
    moq: record.spec.moq ?? '',
    leadTimeDays: record.spec.leadTimeDays !== undefined ? String(record.spec.leadTimeDays) : '',
    finishTreatment: record.spec.finishTreatment ?? '',
    shrinkageNote: record.spec.shrinkageRequirement.value ?? '',
    placementUsage: record.spec.placementUsage ?? '',
    notes: record.spec.notes ?? '',
    supportingAssetIds: [...(record.spec.supportingAssetIds ?? [])],
  };
}

export function emptyColorwayDraft(): ColorwayFormDraft {
  return {
    code: 'LIB-CW-01',
    name: '',
    pantoneRef: '',
    colorStandardSystem: undefined,
    hexPreview: '',
    notes: '',
    supportingAssetIds: [],
  };
}

export function draftFromColorwayRecord(record: LibraryColorwayRecord): ColorwayFormDraft {
  return {
    code: record.spec.code,
    name: record.spec.name,
    pantoneRef: record.spec.pantoneOrColorRef.value ?? '',
    colorStandardSystem: record.spec.colorStandardSystem,
    hexPreview: record.spec.hexPreview ?? '',
    notes: record.spec.notes ?? '',
    supportingAssetIds: [...(record.spec.supportingAssetIds ?? [])],
  };
}

export function buildMaterialSpecFromDraft(
  draft: MaterialFormDraft,
  kind: 'fabric' | 'trim',
  actorId: string,
  baseSpec?: LibraryMaterialSpec,
  timestamp = new Date().toISOString(),
): LibraryMaterialSpec {
  const parsedWeight = draft.weightGsm.trim() ? Number(draft.weightGsm.trim()) : null;
  const weightSpec =
    parsedWeight !== null && Number.isFinite(parsedWeight)
      ? createUserTraceableNumber(parsedWeight, actorId, timestamp)
      : (baseSpec?.weightSpec ?? createMissingTraceableNumber(actorId, timestamp));

  const compText = draft.composition.trim();
  const compositionSummary = compText
    ? createUserTraceableString(compText, actorId, timestamp)
    : createMissingTraceableString(actorId, timestamp);

  const baseFormattedComposition = baseSpec ? formatCompositionFromSpec(baseSpec) : '';
  const compositionFibers = baseSpec && compText === baseFormattedComposition ? baseSpec.compositionFibers : [];

  const shrinkText = draft.shrinkageNote.trim();
  const shrinkageRequirement = shrinkText
    ? createUserTraceableString(shrinkText, actorId, timestamp)
    : createMissingTraceableString(actorId, timestamp);

  const parsedCost = draft.defaultUnitCost.trim() ? Number(draft.defaultUnitCost.trim()) : undefined;
  const parsedLead = draft.leadTimeDays.trim() ? Number.parseInt(draft.leadTimeDays.trim(), 10) : undefined;

  return {
    ...(baseSpec ?? {
      materialClass: kind,
      structureDescription: '',
      compositionFibers: [],
      weightUnit: kind === 'trim' ? 'not_applicable' : 'gsm',
      fullWidth: createMissingTraceableNumber(actorId, timestamp),
      usableWidth: createMissingTraceableNumber(actorId, timestamp),
      widthUnit: kind === 'trim' ? 'not_applicable' : 'cm',
      colorOrShadeNote: '',
      coatingOrLamination: '',
      stretchProperties: '',
      performanceProperties: '',
      approvedAlternatives: [],
      testingRequirements: '',
      verificationStatus: 'unverified',
    }),
    materialCode: draft.materialCode.trim() || (kind === 'trim' ? 'LIB-TRM' : 'LIB-FAB'),
    materialName: draft.materialName.trim() || (kind === 'trim' ? 'Library Trim' : 'Library Fabric'),
    materialClass: kind,
    garmentLayer: kind === 'fabric' ? draft.garmentLayer : undefined,
    trimSpecs:
      kind === 'trim'
        ? {
            ...(baseSpec?.trimSpecs ?? {}),
            subtype: draft.trimSubtype,
          }
        : undefined,
    materialType: draft.materialType,
    knitOrWoven: kind === 'trim' ? 'not_applicable' : draft.knitOrWoven,
    compositionFibers,
    compositionSummary,
    weightSpec,
    finishTreatment: draft.finishTreatment.trim(),
    shrinkageRequirement,
    placementUsage: draft.placementUsage.trim(),
    supplierRef: draft.supplierRef.trim(),
    supplierMaterialCode: draft.supplierMaterialCode.trim(),
    defaultUnitCost:
      parsedCost !== undefined && Number.isFinite(parsedCost) && parsedCost >= 0 ? parsedCost : undefined,
    currency: draft.currency.trim() ? draft.currency.trim().toUpperCase() : undefined,
    moq: draft.moq.trim() || undefined,
    leadTimeDays:
      parsedLead !== undefined && Number.isFinite(parsedLead) && parsedLead >= 0 ? Math.trunc(parsedLead) : undefined,
    supportingAssetIds: draft.supportingAssetIds,
    notes: draft.notes.trim(),
  };
}

export function buildColorwaySpecFromDraft(
  draft: ColorwayFormDraft,
  actorId: string,
  baseSpec?: LibraryColorwaySpec,
  timestamp = new Date().toISOString(),
): LibraryColorwaySpec {
  const ref = draft.pantoneRef.trim();
  const hex = /^#[0-9A-Fa-f]{6}$/.test(draft.hexPreview.trim()) ? draft.hexPreview.trim().toUpperCase() : null;
  const colorStandardSystem = draft.colorStandardSystem ?? inferColorStandardSystem(ref);
  return {
    ...(baseSpec ?? {
      status: 'active' as const,
      notes: '',
    }),
    code: draft.code.trim() || 'LIB-CW',
    name: draft.name.trim() || 'Library Colour',
    pantoneOrColorRef: ref
      ? createUserTraceableString(ref, actorId, timestamp)
      : createMissingTraceableString(actorId, timestamp),
    colorStandardSystem,
    hexPreview: hex,
    physicalSwatchApproved: baseSpec?.physicalSwatchApproved ?? false,
    verificationStatus: baseSpec?.verificationStatus ?? 'unverified',
    supportingAssetIds: draft.supportingAssetIds.length > 0 ? draft.supportingAssetIds : undefined,
    notes: draft.notes.trim(),
  };
}

export function formatArchiveWarning(whereUsedCount: number, linkedDraftCount: number): string {
  const styleLabel = whereUsedCount === 1 ? 'style' : 'styles';
  const draftLabel = linkedDraftCount === 1 ? 'linked draft' : 'linked drafts';
  if (whereUsedCount > 0) {
    return `Used in ${whereUsedCount} ${styleLabel} (${linkedDraftCount} ${draftLabel}). Archiving hides this item from new picks while keeping existing tech packs intact.`;
  }
  return `Used in 0 styles (0 linked drafts). Archiving hides this item from new picks, and you can restore it anytime from archived items.`;
}
