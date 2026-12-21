import type { MaterialClass, MaterialSpec, TechPackProject } from './schemas';

export const IMPORTED_EXTRA_FIELDS_SECTION_ID = 'csec_imported_specs';

export const LIBRARY_ASSET_ID_PREFIX = 'libast_';

export function isLibraryAssetId(assetId: string | undefined | null): boolean {
  return typeof assetId === 'string' && assetId.startsWith(LIBRARY_ASSET_ID_PREFIX);
}

export function hasMixedPomUnits(project: Pick<TechPackProject, 'baseMeasurementUnit' | 'pointsOfMeasure'>): boolean {
  return project.pointsOfMeasure.some((pom) => pom.unit !== project.baseMeasurementUnit);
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
