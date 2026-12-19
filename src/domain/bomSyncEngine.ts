import {
  type BomComponentCategory,
  type BomConsumptionUnit,
  type BomEntry,
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableString,
  type GarmentLayer,
  type MaterialClass,
  type MaterialSpec,
  type MaterialType,
  type TechPackProject,
  type TrimSubtype,
} from './schemas';

/** Formats a material's structured fibre mix or plain composition summary. */
export function formatMaterialComposition(material: MaterialSpec): string | null {
  if (material.compositionFibers.length > 0) {
    const sorted = [...material.compositionFibers].sort((a, b) => b.percentage - a.percentage);
    return sorted.map((f) => `${f.percentage}% ${f.fiberName.trim()}`).join(' / ');
  }
  const summary = material.compositionSummary.value?.trim();
  return summary ? summary : null;
}

/** Determines whether a MaterialSpec is a trim/hardware item or a fabric layer. */
export function inferMaterialClass(material: Pick<MaterialSpec, 'materialClass' | 'materialType'>): MaterialClass {
  if (material.materialClass) return material.materialClass;
  if (
    material.materialType === 'hardware_metal_plastic' ||
    material.materialType === 'thread_yarn' ||
    material.materialType === 'packaging_material' ||
    material.materialType === 'webbing_strapping' ||
    material.materialType === 'elastomeric_trim'
  ) {
    return 'trim';
  }
  return 'fabric';
}

/** Maps a MaterialSpec (fabric layer or trim) to its corresponding BOM componentCategory. */
export function inferBomCategoryForMaterial(material: MaterialSpec): BomComponentCategory {
  if (inferMaterialClass(material) === 'trim') {
    const sub = material.trimSpecs?.subtype;
    switch (sub) {
      case 'zipper':
        return 'zipper_fastener';
      case 'button':
      case 'snap_stud':
        return 'button_snap';
      case 'drawcord':
      case 'cord_lock':
        return 'drawcord_cordlock';
      case 'elastic':
        return 'elastic_tape';
      case 'hook_loop':
        return 'hook_and_loop';
      case 'buckle_webbing':
        return 'webbing_buckle';
      case 'eyelet_rivet':
        return 'eyelet_rivet';
      case 'thread':
        return 'sewing_thread';
      case 'label_tag':
        return 'label_packaging';
      default:
        if (material.materialType === 'thread_yarn') return 'sewing_thread';
        if (material.materialType === 'packaging_material') return 'label_packaging';
        if (material.materialType === 'elastomeric_trim') return 'elastic_tape';
        if (material.materialType === 'webbing_strapping') return 'webbing_buckle';
        return 'hardware_trim';
    }
  }

  switch (material.garmentLayer) {
    case 'outer_shell':
    case 'contrast_shell':
    case 'membrane_backer':
      return 'shell_fabric';
    case 'lining':
    case 'interlining':
    case 'pocket_bag':
      return 'lining_interlining';
    case 'insulation_fill':
      return 'foam_padding';
    case 'rib_trim':
      return 'rib_trim_fabric';
    case 'seam_tape':
      return 'reinforcement_other';
    default:
      if (material.materialType === 'rib_trim_fabric') return 'rib_trim_fabric';
      if (material.materialType === 'nonwoven_interlining') return 'lining_interlining';
      if (material.materialType === 'foam_padding') return 'foam_padding';
      return 'shell_fabric';
  }
}

export function inferDefaultConsumptionUnit(material: MaterialSpec): BomConsumptionUnit {
  if (inferMaterialClass(material) === 'fabric') return 'm';
  const sub = material.trimSpecs?.subtype;
  if (sub === 'thread') return 'cones';
  if (sub === 'elastic' || sub === 'drawcord' || sub === 'hook_loop' || sub === 'buckle_webbing') return 'm';
  return 'pcs';
}

export function inferMaterialPropertiesFromBom(bom: BomEntry): {
  materialClass: MaterialClass;
  garmentLayer?: GarmentLayer;
  materialType: MaterialType;
  trimSubtype?: TrimSubtype;
} {
  const lower = `${bom.componentName} ${bom.placement}`.toLowerCase();
  switch (bom.componentCategory) {
    case 'shell_fabric':
      return {
        materialClass: 'fabric',
        garmentLayer: /contrast/.test(lower)
          ? 'contrast_shell'
          : /backer/.test(lower) && !/outer\s*shell/.test(lower)
            ? 'membrane_backer'
            : 'outer_shell',
        materialType: /woven|ripstop|denim|twill|poplin|canvas/.test(lower) ? 'woven_fabric' : 'knit_fabric',
      };
    case 'lining_interlining':
      return {
        materialClass: 'fabric',
        garmentLayer: /pocket/.test(lower) ? 'pocket_bag' : /interlin|fus/.test(lower) ? 'interlining' : 'lining',
        materialType: /interlin|fus/.test(lower) ? 'nonwoven_interlining' : 'woven_fabric',
      };
    case 'rib_trim_fabric':
      return { materialClass: 'fabric', garmentLayer: 'rib_trim', materialType: 'rib_trim_fabric' };
    case 'foam_padding':
      return { materialClass: 'fabric', garmentLayer: 'insulation_fill', materialType: 'foam_padding' };
    case 'reinforcement_other':
      return {
        materialClass: /tape|seam/.test(lower) ? 'fabric' : 'trim',
        garmentLayer: /tape|seam/.test(lower) ? 'seam_tape' : undefined,
        materialType: 'other',
        trimSubtype: /tape|seam/.test(lower) ? undefined : 'hardware_other',
      };
    case 'zipper_fastener':
      return { materialClass: 'trim', materialType: 'hardware_metal_plastic', trimSubtype: 'zipper' };
    case 'button_snap':
      return {
        materialClass: 'trim',
        materialType: 'hardware_metal_plastic',
        trimSubtype: /snap|stud/.test(lower) ? 'snap_stud' : 'button',
      };
    case 'drawcord_cordlock':
      return {
        materialClass: 'trim',
        materialType: 'hardware_metal_plastic',
        trimSubtype: /lock|stop/.test(lower) ? 'cord_lock' : 'drawcord',
      };
    case 'elastic_tape':
      return { materialClass: 'trim', materialType: 'elastomeric_trim', trimSubtype: 'elastic' };
    case 'hook_and_loop':
      return { materialClass: 'trim', materialType: 'other', trimSubtype: 'hook_loop' };
    case 'webbing_buckle':
      return { materialClass: 'trim', materialType: 'webbing_strapping', trimSubtype: 'buckle_webbing' };
    case 'eyelet_rivet':
      return { materialClass: 'trim', materialType: 'hardware_metal_plastic', trimSubtype: 'eyelet_rivet' };
    case 'sewing_thread':
      return { materialClass: 'trim', materialType: 'thread_yarn', trimSubtype: 'thread' };
    case 'label_packaging':
      return { materialClass: 'trim', materialType: 'packaging_material', trimSubtype: 'label_tag' };
    default:
      return { materialClass: 'trim', materialType: 'hardware_metal_plastic', trimSubtype: 'hardware_other' };
  }
}

/**
 * Keeps `project.bomEntries` synchronized 1-to-1 with `project.materials` so customers
 * edit Fabrics & Layers + Trims & Hardware once while the Factory BOM stays complete.
 * Never erases existing factory BOM consumption, waste %, colorwayMappings, or sizeVariants.
 */
export function syncBomEntriesFromMaterials(
  project: TechPackProject,
  actorId: string,
  nowIso: string,
): TechPackProject {
  const materials = project.materials ?? [];
  if (materials.length === 0 && !project.bomEntries.some((b) => Boolean(b.materialId))) {
    return project;
  }

  const existingByMaterialId = new Map<string, BomEntry>();
  const existingByPartCode = new Map<string, BomEntry>();
  for (const bom of project.bomEntries) {
    if (bom.materialId) existingByMaterialId.set(bom.materialId, bom);
    existingByPartCode.set(bom.partCode.trim().toUpperCase(), bom);
  }

  const syncedMaterialIds = new Set<string>();
  const usedBomIds = new Set<string>();
  const nextBomEntries: BomEntry[] = [];

  for (const mat of materials) {
    syncedMaterialIds.add(mat.id);
    const existing = existingByMaterialId.get(mat.id) ?? existingByPartCode.get(mat.materialCode.trim().toUpperCase());

    const formattedComp = formatMaterialComposition(mat);
    const formattedWeight =
      mat.weightSpec.value !== null
        ? `${mat.weightSpec.value} ${mat.weightUnit === 'oz_yd2' ? 'oz/yd²' : mat.weightUnit}`
        : null;
    const formattedWidth = mat.usableWidth.value !== null ? `${mat.usableWidth.value} ${mat.widthUnit}` : null;

    if (existing && !usedBomIds.has(existing.id)) {
      usedBomIds.add(existing.id);
      const alreadyLinked = existing.materialId === mat.id;
      nextBomEntries.push({
        ...existing,
        partCode: mat.materialCode,
        materialId: mat.id,
        materialCode: mat.materialCode,
        componentCategory: inferBomCategoryForMaterial(mat),
        componentName: mat.materialName || (alreadyLinked ? mat.materialCode : existing.componentName),
        placement: mat.placementUsage.trim() || (alreadyLinked ? 'Garment body' : existing.placement || 'Garment body'),
        composition: formattedComp
          ? createUserTraceableString(formattedComp, actorId, nowIso)
          : alreadyLinked
            ? createMissingTraceableString(actorId, nowIso)
            : existing.composition,
        weightSpec: formattedWeight
          ? createUserTraceableString(formattedWeight, actorId, nowIso)
          : alreadyLinked
            ? createMissingTraceableString(actorId, nowIso)
            : existing.weightSpec,
        widthSpec: formattedWidth
          ? createUserTraceableString(formattedWidth, actorId, nowIso)
          : alreadyLinked
            ? createMissingTraceableString(actorId, nowIso)
            : existing.widthSpec,
        finishAndPerformance: alreadyLinked
          ? mat.finishTreatment
          : mat.finishTreatment || existing.finishAndPerformance,
        supplierRef: alreadyLinked ? mat.supplierRef : mat.supplierRef || existing.supplierRef,
      });
    } else {
      const bomId = `bom_${mat.id.replace(/^mat_/, '')}`;
      usedBomIds.add(bomId);
      nextBomEntries.push({
        id: bomId,
        partCode: mat.materialCode,
        componentCategory: inferBomCategoryForMaterial(mat),
        componentName: mat.materialName || mat.materialCode,
        materialId: mat.id,
        placement: mat.placementUsage.trim() || 'Garment body',
        composition: formattedComp
          ? createUserTraceableString(formattedComp, actorId, nowIso)
          : createMissingTraceableString(actorId, nowIso),
        constructionType: mat.structureDescription || '',
        weightSpec: formattedWeight
          ? createUserTraceableString(formattedWeight, actorId, nowIso)
          : createMissingTraceableString(actorId, nowIso),
        widthSpec: formattedWidth
          ? createUserTraceableString(formattedWidth, actorId, nowIso)
          : createMissingTraceableString(actorId, nowIso),
        finishAndPerformance: mat.finishTreatment || '',
        supplierRef: mat.supplierRef || '',
        materialCode: mat.materialCode,
        consumptionPerUnit: createMissingTraceableNumber(actorId, nowIso),
        consumptionUnit: inferDefaultConsumptionUnit(mat),
        colorwayMappings: {},
        notes: mat.notes || '',
      });
    }
  }

  // Keep any legacy standalone BOM entries that were not linked to a deleted material
  for (const bom of project.bomEntries) {
    if (usedBomIds.has(bom.id)) continue;
    if (bom.materialId && !syncedMaterialIds.has(bom.materialId)) {
      // Linked material was explicitly deleted — prune its orphaned BOM row cleanly
      continue;
    }
    nextBomEntries.push(bom);
  }

  return {
    ...project,
    bomEntries: nextBomEntries,
    updatedAt: nowIso,
  };
}

/**
 * Losslessly migrates legacy BOM-only projects (where `bomEntries[]` existed without
 * corresponding `materials[]`) into linked `MaterialSpec` records while keeping every
 * original `BomEntry.id`, `consumptionPerUnit`, and reference intact.
 */
export function migrateLegacyBomOnlyProject(
  project: TechPackProject,
  actorId: string,
  nowIso: string,
): TechPackProject {
  const existingMaterials = [...(project.materials ?? [])];
  const existingMatIds = new Set(existingMaterials.map((m) => m.id));
  const existingMatCodes = new Map(existingMaterials.map((m) => [m.materialCode.trim().toUpperCase(), m]));

  let changed = false;
  const updatedBomEntries = project.bomEntries.map((bom) => {
    if (bom.materialId && existingMatIds.has(bom.materialId)) {
      return bom;
    }
    const byCode = existingMatCodes.get(bom.partCode.trim().toUpperCase());
    if (byCode) {
      changed = true;
      return { ...bom, materialId: byCode.id };
    }

    const inferred = inferMaterialPropertiesFromBom(bom);
    const matId = `mat_mig_${bom.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const created: MaterialSpec = {
      id: matId,
      materialCode: bom.partCode,
      materialName: bom.componentName,
      materialClass: inferred.materialClass,
      garmentLayer: inferred.garmentLayer,
      trimSpecs: inferred.trimSubtype ? { subtype: inferred.trimSubtype } : undefined,
      materialType: inferred.materialType,
      knitOrWoven:
        inferred.materialClass === 'trim'
          ? 'not_applicable'
          : inferred.materialType === 'woven_fabric'
            ? 'woven'
            : inferred.materialType === 'nonwoven_interlining'
              ? 'nonwoven'
              : 'knit',
      structureDescription: bom.constructionType || '',
      compositionFibers: [],
      compositionSummary: bom.composition,
      weightSpec: createMissingTraceableNumber(actorId, nowIso),
      weightUnit: inferred.materialClass === 'trim' ? 'not_applicable' : 'gsm',
      fullWidth: createMissingTraceableNumber(actorId, nowIso),
      usableWidth: createMissingTraceableNumber(actorId, nowIso),
      widthUnit: inferred.materialClass === 'trim' ? 'not_applicable' : 'cm',
      colorOrShadeNote: '',
      finishTreatment: bom.finishAndPerformance || '',
      coatingOrLamination: '',
      stretchProperties: '',
      shrinkageRequirement: createMissingTraceableString(actorId, nowIso),
      performanceProperties: '',
      placementUsage: bom.placement,
      supplierRef: bom.supplierRef || '',
      supplierMaterialCode: bom.materialCode || '',
      approvedAlternatives: [],
      testingRequirements: '',
      supportingAssetIds: [...(bom.supportingAssetIds ?? [])],
      verificationStatus: bom.verificationStatus ?? 'unverified',
      notes: bom.notes || '',
    };
    existingMaterials.push(created);
    existingMatIds.add(matId);
    existingMatCodes.set(created.materialCode.trim().toUpperCase(), created);
    changed = true;
    return { ...bom, materialId: matId };
  });

  if (!changed) return project;
  return {
    ...project,
    materials: existingMaterials,
    bomEntries: updatedBomEntries,
    updatedAt: nowIso,
  };
}
