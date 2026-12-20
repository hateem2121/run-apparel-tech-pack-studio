import type { BomComponentCategory, GarmentLayer, MaterialSpec, TechPackProject } from './schemas';

export interface LabelComponent {
  name: string;
  material: MaterialSpec;
}

const LAYER_LABEL_NAMES: Partial<Record<GarmentLayer, string>> = {
  outer_shell: 'Shell',
  contrast_shell: 'Contrast shell',
  lining: 'Lining',
  insulation_fill: 'Filling / Wadding',
  rib_trim: 'Rib',
  pocket_bag: 'Pocket bag',
  membrane_backer: 'Membrane',
};

const COMPONENT_NAMES: Partial<Record<BomComponentCategory, string>> = {
  shell_fabric: 'Shell',
  lining_interlining: 'Lining',
  rib_trim_fabric: 'Rib',
  foam_padding: 'Filling / Wadding',
};

function isExemptFromCareLabel(material: MaterialSpec): boolean {
  if (material.materialClass === 'trim') return true;
  // EU Reg 1007/2011 Annex V & US 16 CFR 303: fusible interlinings/seam tapes are exempt from fibre-content labels
  if (material.garmentLayer === 'interlining' || material.garmentLayer === 'seam_tape') return true;
  if (!material.garmentLayer && material.materialType === 'nonwoven_interlining') return true;
  return false;
}

/**
 * The garment layers whose fibre composition must be printed on legal care labels:
 * Shell, Lining, Filling / Wadding, Rib, Pocket bag — automatically excluding exempt interlining and hardware trims.
 */
export function labelComponents(project: TechPackProject): LabelComponent[] {
  const materialsList = project.materials ?? [];
  const materials = new Map(materialsList.map((material) => [material.id, material]));
  const components: LabelComponent[] = [];
  const seenMaterialIds = new Set<string>();

  // 1. Prefer explicit garmentLayer ordering on Materials (Shell -> Contrast -> Lining -> Filling -> Rib -> Pocket bag -> Membrane)
  const orderedLayers: GarmentLayer[] = [
    'outer_shell',
    'contrast_shell',
    'lining',
    'insulation_fill',
    'rib_trim',
    'pocket_bag',
    'membrane_backer',
  ];
  for (const layer of orderedLayers) {
    for (const material of materialsList) {
      if (material.garmentLayer !== layer) continue;
      if (isExemptFromCareLabel(material) || material.compositionFibers.length === 0) continue;
      if (seenMaterialIds.has(material.id)) continue;
      seenMaterialIds.add(material.id);
      components.push({ name: LAYER_LABEL_NAMES[layer] ?? 'Shell', material });
    }
  }

  // 2. Fallback / supplement via BOM componentCategory links for legacy packs without garmentLayer
  for (const category of Object.keys(COMPONENT_NAMES) as BomComponentCategory[]) {
    for (const entry of project.bomEntries) {
      if (entry.componentCategory !== category || !entry.materialId || seenMaterialIds.has(entry.materialId)) continue;
      const material = materials.get(entry.materialId);
      if (!material || isExemptFromCareLabel(material) || material.compositionFibers.length === 0) continue;
      const componentName = COMPONENT_NAMES[category];
      if (!componentName) continue;
      seenMaterialIds.add(material.id);
      components.push({ name: componentName, material });
    }
  }

  // 3. Final fallback: any remaining textile fabric with compositionFibers
  if (components.length === 0) {
    const main = materialsList.find(
      (material) =>
        !isExemptFromCareLabel(material) &&
        (material.materialType === 'knit_fabric' || material.materialType === 'woven_fabric') &&
        material.compositionFibers.length > 0,
    );
    if (main) components.push({ name: 'Main fabric', material: main });
  }

  // Two materials in the same part are numbered so they stay distinct.
  const counts = new Map<string, number>();
  for (const component of components) counts.set(component.name, (counts.get(component.name) ?? 0) + 1);
  const seenNames = new Map<string, number>();
  return components.map((component) => {
    if ((counts.get(component.name) ?? 0) < 2) return component;
    const index = (seenNames.get(component.name) ?? 0) + 1;
    seenNames.set(component.name, index);
    return { ...component, name: `${component.name} ${index}` };
  });
}
