import { inferMaterialClass, syncBomEntriesFromMaterials } from './bomSyncEngine';
import {
  isLibraryAssetId,
  type LibraryColorwayRecord,
  type LibraryColorwaySpec,
  type LibraryMaterialRecord,
  type LibraryMaterialSpec,
  type LibraryPomRecord,
  type LibraryPomSpec,
} from './materialLibrarySchemas';
import { normalizeMaterialCode } from './materialReferences';
import { measurementCodeKey, nextUnusedMeasurementCode } from './measurementCodes';
import {
  type ColorwayVariant,
  createMissingTraceableNumber,
  type LibrarySyncMode,
  type MaterialSpec,
  type PointOfMeasure,
  type TechPackProject,
} from './schemas';

function uniqueStrings(ids: readonly string[] | undefined): string[] {
  if (!ids || ids.length === 0) return [];
  return Array.from(new Set(ids.filter((id) => id.trim().length > 0)));
}

function extractLibraryAssetIds(ids: readonly string[] | undefined): string[] {
  return uniqueStrings(ids).filter(isLibraryAssetId);
}

function mergeLibraryAndProjectAssetIds(
  libraryIds: readonly string[] | undefined,
  localIds: readonly string[] | undefined,
): string[] {
  const fromLibrary = extractLibraryAssetIds(libraryIds);
  const projectLocalOnly = uniqueStrings(localIds).filter((id) => !isLibraryAssetId(id));
  return uniqueStrings([...fromLibrary, ...projectLocalOnly]);
}

/**
 * Only working drafts (`draft` and `in_progress`) are eligible for library propagation.
 * Submitted, reviewed, and archived styles are strictly skipped.
 */
export function isProjectEligibleForPropagation(project: Pick<TechPackProject, 'lifecycleState'>): boolean {
  return project.lifecycleState === 'draft' || project.lifecycleState === 'in_progress';
}

/**
 * Extracts a clean reusable library material spec from a project's `MaterialSpec`,
 * retaining organization-scoped library swatch asset IDs while stripping project-local assets.
 */
export function extractLibraryMaterialSpec(material: MaterialSpec): LibraryMaterialSpec {
  const {
    id: _id,
    libraryItemId: _libraryItemId,
    libraryVersion: _libraryVersion,
    syncMode: _syncMode,
    ...rest
  } = material;
  return {
    ...rest,
    materialClass: inferMaterialClass(material),
    supportingAssetIds: extractLibraryAssetIds(material.supportingAssetIds),
  };
}

/**
 * Extracts a clean reusable library colorway spec from a project's `ColorwayVariant`,
 * retaining organization-scoped library swatch asset IDs while stripping project-local assets.
 */
export function extractLibraryColorwaySpec(colorway: ColorwayVariant): LibraryColorwaySpec {
  const {
    id: _id,
    libraryItemId: _libraryItemId,
    libraryVersion: _libraryVersion,
    syncMode: _syncMode,
    materialColorMappings: _matMap,
    trimColorMappings: _trimMap,
    labDips: _labDips,
    supportingAssetIds,
    ...rest
  } = colorway;
  const libAssets = extractLibraryAssetIds(supportingAssetIds);
  return {
    ...rest,
    ...(libAssets.length > 0 ? { supportingAssetIds: libAssets } : {}),
  };
}

function allocateUniqueMaterialCode(existing: MaterialSpec[], preferredCode: string, isTrim: boolean): string {
  const used = new Set(existing.map((m) => normalizeMaterialCode(m.materialCode)));
  const cleaned = preferredCode.trim();
  if (cleaned && !used.has(normalizeMaterialCode(cleaned))) {
    return cleaned;
  }
  const prefix = isTrim ? 'TRM' : 'MAT';
  if (cleaned) {
    let suffix = 2;
    while (used.has(normalizeMaterialCode(`${cleaned}-${suffix}`))) suffix += 1;
    return `${cleaned}-${suffix}`;
  }
  let seq = existing.length + 1;
  while (used.has(`${prefix}-${String(seq).padStart(2, '0')}`)) seq += 1;
  return `${prefix}-${String(seq).padStart(2, '0')}`;
}

function allocateUniqueColorwayCode(existing: ColorwayVariant[], preferredCode: string): string {
  const used = new Set(existing.map((c) => c.code.trim().toUpperCase()));
  const cleaned = preferredCode.trim();
  if (cleaned && !used.has(cleaned.toUpperCase())) {
    return cleaned;
  }
  if (cleaned) {
    let suffix = 2;
    while (used.has(`${cleaned}-${suffix}`.toUpperCase())) suffix += 1;
    return `${cleaned}-${suffix}`;
  }
  let seq = existing.length + 1;
  while (used.has(`CW-${String(seq).padStart(2, '0')}`)) seq += 1;
  return `CW-${String(seq).padStart(2, '0')}`;
}

/**
 * Inserts a brand library fabric or trim into a project as either a linked record
 * or an independent detached copy, and automatically refreshes synced BOM entries.
 */
export function instantiateMaterialFromLibrary(
  project: TechPackProject,
  libraryItem: LibraryMaterialRecord,
  syncMode: LibrarySyncMode,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: MaterialSpec } {
  const existing = project.materials ?? [];
  const isTrim = libraryItem.materialClass === 'trim';
  const materialCode = allocateUniqueMaterialCode(existing, libraryItem.spec.materialCode, isTrim);
  const idPrefix = isTrim ? 'trm' : 'mat';
  const created: MaterialSpec = {
    ...libraryItem.spec,
    id: `${idPrefix}_${Date.now()}_${existing.length + 1}`,
    materialCode,
    materialClass: libraryItem.materialClass,
    supportingAssetIds: extractLibraryAssetIds(libraryItem.spec.supportingAssetIds),
    libraryItemId: libraryItem.id,
    libraryVersion: libraryItem.version,
    syncMode,
  };

  const withMaterial: TechPackProject = {
    ...project,
    materials: [...existing, created],
    updatedAt: now,
  };

  return {
    created,
    project: syncBomEntriesFromMaterials(withMaterial, actorId, now),
  };
}

/**
 * Inserts a brand library colorway into a project as either a linked record
 * or an independent detached copy.
 */
export function instantiateColorwayFromLibrary(
  project: TechPackProject,
  libraryItem: LibraryColorwayRecord,
  syncMode: LibrarySyncMode,
  now = new Date().toISOString(),
): { project: TechPackProject; created: ColorwayVariant } {
  const existing = project.colorways ?? [];
  const code = allocateUniqueColorwayCode(existing, libraryItem.spec.code);
  const libAssets = extractLibraryAssetIds(libraryItem.spec.supportingAssetIds);
  const created: ColorwayVariant = {
    ...libraryItem.spec,
    id: `cw_${Date.now()}_${existing.length + 1}`,
    code,
    ...(libAssets.length > 0 ? { supportingAssetIds: libAssets } : {}),
    libraryItemId: libraryItem.id,
    libraryVersion: libraryItem.version,
    syncMode,
  };

  return {
    created,
    project: {
      ...project,
      colorways: [...existing, created],
      updatedAt: now,
    },
  };
}

/**
 * Applies an updated brand library material spec to a linked project material,
 * preserving project-local `id`, `materialCode`, project-local attachments, and `threeDMaterial`
 * while syncing updated library swatch asset IDs.
 */
export function applyLibraryMaterialToLinkedItem(
  localMaterial: MaterialSpec,
  libraryItem: LibraryMaterialRecord,
): MaterialSpec {
  return {
    ...localMaterial,
    ...libraryItem.spec,
    id: localMaterial.id,
    materialCode: localMaterial.materialCode,
    materialClass: libraryItem.materialClass,
    supportingAssetIds: mergeLibraryAndProjectAssetIds(
      libraryItem.spec.supportingAssetIds,
      localMaterial.supportingAssetIds,
    ),
    threeDMaterial: localMaterial.threeDMaterial,
    libraryItemId: libraryItem.id,
    libraryVersion: libraryItem.version,
    syncMode: 'linked',
  };
}

/**
 * Applies an updated brand library colorway spec to a linked project colorway,
 * preserving project-local `id`, `code`, mappings, `labDips`, and project-local attachments
 * while syncing updated library swatch asset IDs.
 */
export function applyLibraryColorwayToLinkedItem(
  localColorway: ColorwayVariant,
  libraryItem: LibraryColorwayRecord,
): ColorwayVariant {
  const mergedAssets = mergeLibraryAndProjectAssetIds(
    libraryItem.spec.supportingAssetIds,
    localColorway.supportingAssetIds,
  );
  return {
    ...localColorway,
    ...libraryItem.spec,
    id: localColorway.id,
    code: localColorway.code,
    materialColorMappings: localColorway.materialColorMappings,
    trimColorMappings: localColorway.trimColorMappings,
    labDips: localColorway.labDips,
    ...(mergedAssets.length > 0 ? { supportingAssetIds: mergedAssets } : { supportingAssetIds: undefined }),
    libraryItemId: libraryItem.id,
    libraryVersion: libraryItem.version,
    syncMode: 'linked',
  };
}

/**
 * Extracts a clean reusable brand library POM spec from a project's `PointOfMeasure`,
 * stripping project-local measurements, overrides, drawing pins, and linkage fields.
 */
export function extractLibraryPomSpec(pom: PointOfMeasure): LibraryPomSpec {
  const {
    id: _id,
    baseSizeValue: _baseSizeValue,
    gradedValues: _gradedValues,
    manualSizeOverrides: _manualSizeOverrides,
    linkedDrawingAnnotationIds: _linkedDrawingAnnotationIds,
    referenceAssetId: _referenceAssetId,
    supportingAssetIds: _supportingAssetIds,
    sortOrder: _sortOrder,
    libraryItemId: _libraryItemId,
    libraryVersion: _libraryVersion,
    syncMode: _syncMode,
    ...rest
  } = pom;
  return {
    ...rest,
    perSizeStepIncrements: rest.perSizeStepIncrements ? { ...rest.perSizeStepIncrements } : undefined,
  };
}

function allocateUniquePomCode(existing: PointOfMeasure[], preferredCode: string): string {
  const used = new Set(existing.map((p) => measurementCodeKey(p.pomCode)));
  const cleaned = preferredCode.trim();
  if (cleaned && !used.has(measurementCodeKey(cleaned))) {
    return cleaned;
  }
  if (cleaned) {
    let suffix = 2;
    while (used.has(measurementCodeKey(`${cleaned}-${suffix}`))) suffix += 1;
    return `${cleaned}-${suffix}`;
  }
  return nextUnusedMeasurementCode(used, existing.length + 1);
}

/**
 * Inserts a brand library POM into a project as either a linked record or a detached copy,
 * pre-filling standardized instructions, tolerances, grading defaults, and HTM sketch linkage.
 */
export function instantiatePomFromLibrary(
  project: TechPackProject,
  libraryItem: LibraryPomRecord,
  syncMode: LibrarySyncMode,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: PointOfMeasure } {
  const existing = project.pointsOfMeasure ?? [];
  const pomCode = allocateUniquePomCode(existing, libraryItem.spec.pomCode);
  const created: PointOfMeasure = {
    ...libraryItem.spec,
    perSizeStepIncrements: libraryItem.spec.perSizeStepIncrements
      ? { ...libraryItem.spec.perSizeStepIncrements }
      : undefined,
    id: `pom_${Date.now()}_${existing.length + 1}`,
    pomCode,
    sortOrder: existing.length,
    baseSizeValue: createMissingTraceableNumber(actorId, now),
    gradedValues: {},
    linkedDrawingAnnotationIds: [],
    htmLibraryAssetId: libraryItem.htmLibraryAssetId ?? libraryItem.spec.htmLibraryAssetId,
    libraryItemId: libraryItem.id,
    libraryVersion: libraryItem.version,
    syncMode,
  };

  return {
    created,
    project: {
      ...project,
      pointsOfMeasure: [...existing, created],
      updatedAt: now,
    },
  };
}

/**
 * Applies an updated brand library POM spec to a linked project POM,
 * updating standardized fields (name, method, dimension type, unit, tolerances,
 * grading defaults, HTM sketch asset) while strictly preserving project-local
 * `id`, `pomCode`, `baseSizeValue`, `gradedValues`, `manualSizeOverrides`,
 * `linkedDrawingAnnotationIds`, `referenceAssetId`, `supportingAssetIds`, and `sortOrder`.
 */
export function applyLibraryPomToLinkedItem(localPom: PointOfMeasure, libraryItem: LibraryPomRecord): PointOfMeasure {
  return {
    ...localPom,
    ...libraryItem.spec,
    perSizeStepIncrements: libraryItem.spec.perSizeStepIncrements
      ? { ...libraryItem.spec.perSizeStepIncrements }
      : undefined,
    id: localPom.id,
    pomCode: localPom.pomCode,
    baseSizeValue: localPom.baseSizeValue,
    gradedValues: localPom.gradedValues,
    manualSizeOverrides: localPom.manualSizeOverrides,
    linkedDrawingAnnotationIds: localPom.linkedDrawingAnnotationIds,
    referenceAssetId: localPom.referenceAssetId,
    supportingAssetIds: localPom.supportingAssetIds,
    sortOrder: localPom.sortOrder,
    htmLibraryAssetId: libraryItem.htmLibraryAssetId ?? libraryItem.spec.htmLibraryAssetId,
    libraryItemId: libraryItem.id,
    libraryVersion: libraryItem.version,
    syncMode: 'linked',
  };
}
