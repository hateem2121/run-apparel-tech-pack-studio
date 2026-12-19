import { inferMaterialClass, syncBomEntriesFromMaterials } from './bomSyncEngine';
import { normalizeMaterialCode } from './materialReferences';
import type {
  LibraryColorwayRecord,
  LibraryColorwaySpec,
  LibraryMaterialRecord,
  LibraryMaterialSpec,
} from './materialLibrarySchemas';
import type {
  ColorwayVariant,
  LibrarySyncMode,
  MaterialSpec,
  TechPackProject,
} from './schemas';

/**
 * Only working drafts (`draft` and `in_progress`) are eligible for library propagation.
 * Submitted, reviewed, and archived styles are strictly skipped.
 */
export function isProjectEligibleForPropagation(
  project: Pick<TechPackProject, 'lifecycleState'>,
): boolean {
  return project.lifecycleState === 'draft' || project.lifecycleState === 'in_progress';
}

/**
 * Extracts a clean reusable library material spec from a project's `MaterialSpec`.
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
    supportingAssetIds: [],
  };
}

/**
 * Extracts a clean reusable library colorway spec from a project's `ColorwayVariant`.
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
    supportingAssetIds: _assets,
    ...rest
  } = colorway;
  return {
    ...rest,
  };
}

function allocateUniqueMaterialCode(existing: MaterialSpec[], preferredCode: string, isTrim: boolean): string {
  const used = new Set(existing.map(m => normalizeMaterialCode(m.materialCode)));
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
  const used = new Set(existing.map(c => c.code.trim().toUpperCase()));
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
    supportingAssetIds: [],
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
  const created: ColorwayVariant = {
    ...libraryItem.spec,
    id: `cw_${Date.now()}_${existing.length + 1}`,
    code,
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
 * preserving project-local `id`, `materialCode`, `supportingAssetIds`, and `threeDMaterial`.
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
    supportingAssetIds: localMaterial.supportingAssetIds,
    threeDMaterial: localMaterial.threeDMaterial,
    libraryItemId: libraryItem.id,
    libraryVersion: libraryItem.version,
    syncMode: 'linked',
  };
}

/**
 * Applies an updated brand library colorway spec to a linked project colorway,
 * preserving project-local `id`, `code`, mappings, `labDips`, and `supportingAssetIds`.
 */
export function applyLibraryColorwayToLinkedItem(
  localColorway: ColorwayVariant,
  libraryItem: LibraryColorwayRecord,
): ColorwayVariant {
  return {
    ...localColorway,
    ...libraryItem.spec,
    id: localColorway.id,
    code: localColorway.code,
    materialColorMappings: localColorway.materialColorMappings,
    trimColorMappings: localColorway.trimColorMappings,
    labDips: localColorway.labDips,
    supportingAssetIds: localColorway.supportingAssetIds,
    libraryItemId: libraryItem.id,
    libraryVersion: libraryItem.version,
    syncMode: 'linked',
  };
}
