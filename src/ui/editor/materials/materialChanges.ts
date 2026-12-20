import { inferMaterialClass, syncBomEntriesFromMaterials } from '../../../domain/bomSyncEngine';
import {
  BOM_QUANTITY_UNIT_LABELS,
  changePartQuantityUnit,
  type PartSizeAmount,
  updatePartSizeAmounts,
} from '../../../domain/bomUnits';
import { createLabDipRound } from '../../../domain/colourApprovalEngine';
import { formatMaterialFiberComposition, removeColorwayWithSafeguard } from '../../../domain/manufacturingEngine';
import { indexPartsByReference, normalizeMaterialCode } from '../../../domain/materialReferences';
import { pruneOrderQuantities } from '../../../domain/orderQuantities';
import { listPartReferences, removePartAndClearReferences } from '../../../domain/partReferences';
import {
  type ColourTolerance,
  ColourToleranceSchema,
  type LabDipOption,
  type LabDipRound,
} from '../../../domain/sampleSchemas';
import {
  type BomConsumptionUnit,
  type BomEntry,
  type ColorwayVariant,
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  type GarmentLayer,
  type MaterialSpec,
  type MaterialType,
  type TechPackProject,
  type TrimSubtype,
  updateColorwayReference,
  updateTraceableNumberWithInvalidation,
  updateTraceableStringWithInvalidation,
} from '../../../domain/schemas';
import { parseMeasureInput } from '../../components/measureInput';

export const MATERIAL_TYPE_NAMES: Record<MaterialType, string> = {
  knit_fabric: 'Knit fabric',
  woven_fabric: 'Woven fabric',
  mesh_netting: 'Mesh or netting',
  rib_trim_fabric: 'Rib or trim fabric',
  membrane_laminate: 'Membrane or laminate',
  webbing_strapping: 'Webbing or strapping',
  foam_padding: 'Foam or padding',
  nonwoven_interlining: 'Interlining',
  hardware_metal_plastic: 'Hardware',
  thread_yarn: 'Thread or yarn',
  elastomeric_trim: 'Elastic trim',
  packaging_material: 'Packaging material',
  other: 'Other',
};

export const COLOUR_STATUS_NAMES: Record<ColorwayVariant['status'], string> = {
  planned: 'Planned',
  active: 'Active',
  dropped: 'Dropped',
};

export const LAB_DIP_DECISION_NAMES: Record<LabDipRound['decision'], string> = {
  pending: 'Waiting for decision',
  approved: 'Approved',
  rejected: 'Rejected, new dip needed',
  cancelled: 'Cancelled',
};

export const UNIT_SELECT_LABELS: Record<BomConsumptionUnit, string> = {
  pcs: 'Pieces (pcs)',
  pairs: 'Pairs',
  m: 'Metre (m)',
  cm: 'Centimetre (cm)',
  mm: 'Millimetre (mm)',
  yd: 'Yard (yd)',
  in: 'Inch (in)',
  sqm: 'Square metre (sqm)',
  sqft: 'Square foot (sqft)',
  g: 'Gram (g)',
  kg: 'Kilogram (kg)',
  oz: 'Ounce (oz)',
  cones: 'Cones',
  sets: 'Sets',
};

export type PartPasteColumn =
  'partCode' | 'componentName' | 'placement' | 'composition' | 'weightSpec' | 'amount' | 'wastePct';

const PART_PASTE_COLUMNS: readonly PartPasteColumn[] = [
  'partCode',
  'componentName',
  'placement',
  'composition',
  'weightSpec',
  'amount',
  'wastePct',
];

export type MaterialPasteColumn = 'materialCode' | 'materialName' | 'weightSpec' | 'usableWidth';

const MATERIAL_PASTE_COLUMNS: readonly MaterialPasteColumn[] = [
  'materialCode',
  'materialName',
  'weightSpec',
  'usableWidth',
];

function parseGrid(text: string): string[][] {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
    .map((row) => row.split('\t'));
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

export function addMaterial(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
  options?: { garmentLayer?: GarmentLayer; materialName?: string; materialType?: MaterialType },
): { project: TechPackProject; created: MaterialSpec } {
  const existing = project.materials ?? [];
  const usedCodes = new Set(existing.map((m) => normalizeMaterialCode(m.materialCode)));
  let seq = existing.length + 1;
  while (usedCodes.has(`MAT-${String(seq).padStart(2, '0')}`)) seq += 1;
  const layer = options?.garmentLayer ?? 'outer_shell';
  const defaultType: MaterialType =
    options?.materialType ??
    (layer === 'rib_trim'
      ? 'rib_trim_fabric'
      : layer === 'insulation_fill'
        ? 'foam_padding'
        : layer === 'interlining'
          ? 'nonwoven_interlining'
          : layer === 'lining' || layer === 'pocket_bag'
            ? 'woven_fabric'
            : 'knit_fabric');
  const created: MaterialSpec = {
    id: `mat_${Date.now()}_${seq}`,
    materialCode: `MAT-${String(seq).padStart(2, '0')}`,
    materialName: options?.materialName ?? 'New fabric',
    materialClass: 'fabric',
    garmentLayer: layer,
    materialType: defaultType,
    knitOrWoven:
      defaultType === 'woven_fabric' ? 'woven' : defaultType === 'nonwoven_interlining' ? 'nonwoven' : 'knit',
    structureDescription: '',
    compositionFibers: [],
    compositionSummary: createMissingTraceableString(actorId, now),
    weightSpec: createMissingTraceableNumber(actorId, now),
    weightUnit: 'gsm',
    fullWidth: createMissingTraceableNumber(actorId, now),
    usableWidth: createMissingTraceableNumber(actorId, now),
    widthUnit: project.baseMeasurementUnit === 'in' ? 'in' : 'cm',
    colorOrShadeNote: '',
    finishTreatment: '',
    coatingOrLamination: '',
    stretchProperties: '',
    shrinkageRequirement: createMissingTraceableString(actorId, now),
    performanceProperties: '',
    placementUsage: '',
    supplierRef: '',
    supplierMaterialCode: '',
    approvedAlternatives: [],
    testingRequirements: '',
    supportingAssetIds: [],
    verificationStatus: 'unverified',
    notes: '',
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

export function addTrim(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
  options?: { subtype?: TrimSubtype; materialName?: string },
): { project: TechPackProject; created: MaterialSpec } {
  const existing = project.materials ?? [];
  const usedCodes = new Set(existing.map((m) => normalizeMaterialCode(m.materialCode)));
  let seq = existing.filter((m) => inferMaterialClass(m) === 'trim').length + 1;
  while (usedCodes.has(`TRM-${String(seq).padStart(2, '0')}`)) seq += 1;
  const subtype = options?.subtype ?? 'zipper';
  const created: MaterialSpec = {
    id: `trm_${Date.now()}_${seq}`,
    materialCode: `TRM-${String(seq).padStart(2, '0')}`,
    materialName: options?.materialName ?? 'New trim or hardware',
    materialClass: 'trim',
    trimSpecs: { subtype },
    materialType:
      subtype === 'thread' ? 'thread_yarn' : subtype === 'elastic' ? 'elastomeric_trim' : 'hardware_metal_plastic',
    knitOrWoven: 'not_applicable',
    structureDescription: '',
    compositionFibers: [],
    compositionSummary: createMissingTraceableString(actorId, now),
    weightSpec: createMissingTraceableNumber(actorId, now),
    weightUnit: 'not_applicable',
    fullWidth: createMissingTraceableNumber(actorId, now),
    usableWidth: createMissingTraceableNumber(actorId, now),
    widthUnit: 'not_applicable',
    colorOrShadeNote: '',
    finishTreatment: '',
    coatingOrLamination: '',
    stretchProperties: '',
    shrinkageRequirement: createMissingTraceableString(actorId, now),
    performanceProperties: '',
    placementUsage: '',
    supplierRef: '',
    supplierMaterialCode: '',
    approvedAlternatives: [],
    testingRequirements: '',
    supportingAssetIds: [],
    verificationStatus: 'unverified',
    notes: '',
  };
  const withTrim: TechPackProject = {
    ...project,
    materials: [...existing, created],
    updatedAt: now,
  };
  return {
    created,
    project: syncBomEntriesFromMaterials(withTrim, actorId, now),
  };
}

export function updateMaterial(
  project: TechPackProject,
  matId: string,
  updater: (material: MaterialSpec) => MaterialSpec,
  now = new Date().toISOString(),
  actorId?: string,
): TechPackProject {
  const existing = project.materials ?? [];
  let changed = false;
  const materials = existing.map((material) => {
    if (material.id !== matId) return material;
    const next = updater(material);
    if (next !== material) changed = true;
    return next;
  });
  if (!changed) return project;
  const nextProject: TechPackProject = { ...project, materials, updatedAt: now };
  return actorId ? syncBomEntriesFromMaterials(nextProject, actorId, now) : nextProject;
}

export function updateMaterialCode(
  project: TechPackProject,
  matId: string,
  materialCode: string,
  now = new Date().toISOString(),
): TechPackProject {
  const existing = project.materials ?? [];
  const target = existing.find((m) => m.id === matId);
  if (!target || target.materialCode === materialCode) return project;
  return {
    ...project,
    materials: existing.map((m) => (m.id === matId ? { ...m, materialCode } : m)),
    bomEntries: project.bomEntries.map((part) =>
      part.materialId === matId ? { ...part, partCode: materialCode, materialCode } : part,
    ),
    updatedAt: now,
  };
}

export function deleteMaterial(
  project: TechPackProject,
  matId: string,
  now = new Date().toISOString(),
  options?: { cascade?: boolean },
): { project: TechPackProject } | { error: string } {
  const mat = (project.materials ?? []).find((m) => m.id === matId);
  const linkedBom = project.bomEntries.filter((part) => part.materialId === matId);
  const matCodeNorm = mat ? normalizeMaterialCode(mat.materialCode) : '';
  const extraLinked = linkedBom.filter((part) => normalizeMaterialCode(part.partCode) !== matCodeNorm);
  if (!options?.cascade && extraLinked.length > 0) {
    return {
      error: `Used by ${extraLinked
        .slice(0, 4)
        .map((p) => p.partCode)
        .join(', ')}. Change those part links before removing this material.`,
    };
  }
  let next: TechPackProject = project;
  for (const bom of linkedBom) {
    next = removePartAndClearReferences(next, bom.id, now);
  }
  return {
    project: {
      ...next,
      materials: (next.materials ?? []).filter((m) => m.id !== matId),
      updatedAt: now,
    },
  };
}

export function remainingFiberPercentage(material: Pick<MaterialSpec, 'compositionFibers'>): number {
  const sum = material.compositionFibers.reduce((acc, f) => acc + f.percentage, 0);
  const rem = Math.round((100 - sum) * 100) / 100;
  return rem <= 0.05 ? 0 : rem;
}

function applyFibers(
  material: MaterialSpec,
  compositionFibers: MaterialSpec['compositionFibers'],
  actorId: string,
): MaterialSpec {
  const total = compositionFibers.reduce((sum, f) => sum + f.percentage, 0);
  const isComplete = compositionFibers.length > 0 && Math.abs(total - 100) <= 0.05;
  return {
    ...material,
    compositionFibers,
    compositionMarkedComplete: isComplete,
    compositionSummary: updateTraceableStringWithInvalidation(
      material.compositionSummary,
      formatMaterialFiberComposition(compositionFibers),
      actorId,
    ),
    verificationStatus: 'unverified',
  };
}

export function addMaterialFiber(
  project: TechPackProject,
  matId: string,
  fiberName: string,
  percentage: number,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject } | { error: string } {
  const name = fiberName.trim();
  if (!name) return { error: 'Choose or type a fibre name.' };
  if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
    return { error: 'Type a share between 0 and 100.' };
  }
  const target = (project.materials ?? []).find((m) => m.id === matId);
  if (target) {
    const lowerName = name.toLowerCase();
    if (target.compositionFibers.some((f) => f.fiberName.trim().toLowerCase() === lowerName)) {
      return { error: `${name} is already listed in this fibre mix.` };
    }
    const currentTotal = target.compositionFibers.reduce((sum, f) => sum + f.percentage, 0);
    if (currentTotal + percentage > 100.05) {
      const rem = Math.max(0, Math.round((100 - currentTotal) * 100) / 100);
      return {
        error: rem === 0 ? 'This fibre mix is already at 100%.' : `Total cannot exceed 100%. Only ${rem}% remains.`,
      };
    }
  }
  const updated = updateMaterial(
    project,
    matId,
    (material) => applyFibers(material, [...material.compositionFibers, { fiberName: name, percentage }], actorId),
    now,
  );
  return {
    project: syncBomEntriesFromMaterials(updated, actorId, now),
  };
}

export function updateMaterialFiber(
  project: TechPackProject,
  matId: string,
  index: number,
  patch: { fiberName?: string; percentage?: number },
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject } | { error: string } {
  const target = (project.materials ?? []).find((m) => m.id === matId);
  if (!target || index < 0 || index >= target.compositionFibers.length) {
    return { project };
  }
  const current = target.compositionFibers[index];
  const nextName = (patch.fiberName ?? current.fiberName).trim();
  const nextPct = patch.percentage ?? current.percentage;
  if (!nextName) return { error: 'Choose or type a fibre name.' };
  if (!Number.isFinite(nextPct) || nextPct <= 0 || nextPct > 100) {
    return { error: 'Type a share between 0 and 100.' };
  }
  const lower = nextName.toLowerCase();
  if (target.compositionFibers.some((f, idx) => idx !== index && f.fiberName.trim().toLowerCase() === lower)) {
    return { error: `${nextName} is already listed in this fibre mix.` };
  }
  const otherTotal = target.compositionFibers.reduce((sum, f, idx) => (idx === index ? sum : sum + f.percentage), 0);
  if (otherTotal + nextPct > 100.05) {
    const maxAllowed = Math.max(0, Math.round((100 - otherTotal) * 100) / 100);
    return { error: `Total cannot exceed 100%. Maximum for this row is ${maxAllowed}%.` };
  }
  const nextFibers = target.compositionFibers.map((f, idx) =>
    idx === index ? { fiberName: nextName, percentage: nextPct } : f,
  );
  const updated = updateMaterial(project, matId, (material) => applyFibers(material, nextFibers, actorId), now);
  return {
    project: syncBomEntriesFromMaterials(updated, actorId, now),
  };
}

export function removeMaterialFiber(
  project: TechPackProject,
  matId: string,
  index: number,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  const updated = updateMaterial(
    project,
    matId,
    (material) =>
      applyFibers(
        material,
        material.compositionFibers.filter((_, i) => i !== index),
        actorId,
      ),
    now,
  );
  return syncBomEntriesFromMaterials(updated, actorId, now);
}

export function pasteMaterialsFromGrid(
  project: TechPackProject,
  startRow: number,
  startCol: MaterialPasteColumn,
  clipboardText: string,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; changed: number } {
  const colOffset = MATERIAL_PASTE_COLUMNS.indexOf(startCol);
  if (colOffset < 0) return { project, changed: 0 };
  const grid = parseGrid(clipboardText);
  let next = project;
  let changed = 0;

  for (let r = 0; r < grid.length; r += 1) {
    const rowIdx = startRow + r;
    const mat = (next.materials ?? [])[rowIdx];
    if (!mat) break;
    for (let c = 0; c < grid[r].length; c += 1) {
      const col = MATERIAL_PASTE_COLUMNS[colOffset + c];
      if (!col) break;
      const cell = grid[r][c].trim();
      if (col === 'materialCode') {
        next = updateMaterialCode(next, mat.id, cell.slice(0, 48), now);
        changed += 1;
      } else if (col === 'materialName') {
        next = updateMaterial(next, mat.id, (m) => ({ ...m, materialName: cell }), now, actorId);
        changed += 1;
      } else if (col === 'weightSpec') {
        const parsed = parseMeasureInput(cell, false);
        if (!('error' in parsed)) {
          next = updateMaterial(
            next,
            mat.id,
            (m) => ({ ...m, weightSpec: createUserTraceableNumber(parsed.value, actorId, now) }),
            now,
            actorId,
          );
          changed += 1;
        }
      } else if (col === 'usableWidth') {
        const parsed = parseMeasureInput(cell, false);
        if (!('error' in parsed)) {
          next = updateMaterial(
            next,
            mat.id,
            (m) => ({ ...m, usableWidth: createUserTraceableNumber(parsed.value, actorId, now) }),
            now,
            actorId,
          );
          changed += 1;
        }
      }
    }
  }
  return { project: next, changed };
}

// ---------------------------------------------------------------------------
// Parts (BOM)
// ---------------------------------------------------------------------------

export function addPart(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: BomEntry } {
  const used = new Set(project.bomEntries.map((entry) => entry.partCode.trim().toUpperCase()));
  let seq = project.bomEntries.length + 1;
  while (used.has(`BOM-${String(seq).padStart(2, '0')}`)) seq += 1;
  const created: BomEntry = {
    id: `bom_${Date.now()}_${seq}`,
    partCode: `BOM-${String(seq).padStart(2, '0')}`,
    componentCategory: 'shell_fabric',
    componentName: 'New part',
    placement: 'Main body',
    composition: createMissingTraceableString(actorId, now),
    constructionType: '',
    weightSpec: createMissingTraceableString(actorId, now),
    widthSpec: createMissingTraceableString(actorId, now),
    finishAndPerformance: '',
    supplierRef: '',
    materialCode: '',
    consumptionPerUnit: createMissingTraceableNumber(actorId, now),
    consumptionUnit: 'm',
    colorwayMappings: {},
    notes: '',
  };
  return {
    created,
    project: {
      ...project,
      bomEntries: [...project.bomEntries, created],
      updatedAt: now,
    },
  };
}

export function updatePart(
  project: TechPackProject,
  partId: string,
  updater: (part: BomEntry) => BomEntry,
  now = new Date().toISOString(),
): TechPackProject {
  const part = project.bomEntries.find((entry) => entry.id === partId);
  if (!part) return project;
  const updated = updater(part);
  if (updated === part) return project;
  const oldCodeWasAUniqueReference =
    part.partCode !== updated.partCode && indexPartsByReference(project.bomEntries).get(part.partCode) === partId;
  const constructionSpecs = oldCodeWasAUniqueReference
    ? project.constructionSpecs.map((operation) =>
        operation.componentRefs?.includes(part.partCode)
          ? {
              ...operation,
              componentRefs: [...new Set(operation.componentRefs.map((ref) => (ref === part.partCode ? partId : ref)))],
            }
          : operation,
      )
    : project.constructionSpecs;
  return {
    ...project,
    bomEntries: project.bomEntries.map((entry) => (entry.id === partId ? updated : entry)),
    constructionSpecs,
    updatedAt: now,
  };
}

export function setPartAmount(
  project: TechPackProject,
  partId: string,
  amount: number | null,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updatePart(
    project,
    partId,
    (part) => {
      const current =
        part.consumptionPerUnit.value === null && part.quantityPerUnit?.value != null
          ? part.quantityPerUnit
          : part.consumptionPerUnit;
      if (current.value === amount) return part;
      return {
        ...part,
        consumptionPerUnit: updateTraceableNumberWithInvalidation(current, amount, actorId),
        quantityPerUnit:
          part.quantityPerUnit && updateTraceableNumberWithInvalidation(part.quantityPerUnit, null, actorId),
        verificationStatus: 'unverified',
      };
    },
    now,
  );
}

export function setPartWaste(
  project: TechPackProject,
  partId: string,
  amount: number | null,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updatePart(
    project,
    partId,
    (part) => {
      if ((part.wasteAllowancePct?.value ?? null) === amount) return part;
      return {
        ...part,
        wasteAllowancePct: part.wasteAllowancePct
          ? updateTraceableNumberWithInvalidation(part.wasteAllowancePct, amount, actorId)
          : createUserTraceableNumber(amount, actorId, now),
        verificationStatus: 'unverified',
      };
    },
    now,
  );
}

export function setPartSizeAmounts(
  project: TechPackProject,
  partId: string,
  amounts: PartSizeAmount[],
  now = new Date().toISOString(),
): TechPackProject {
  return updatePart(project, partId, (entry) => updatePartSizeAmounts(entry, amounts), now);
}

export function needsPartUnitConfirm(part: BomEntry, nextUnit: BomConsumptionUnit): boolean {
  if (part.consumptionUnit === nextUnit) return false;
  const amount = part.consumptionPerUnit.value ?? part.quantityPerUnit?.value ?? null;
  const hasSizeQuantities = Object.values(part.sizeVariants ?? {}).some((size) => size.quantityOverride != null);
  const partWasChecked = Boolean(part.verificationStatus && part.verificationStatus !== 'unverified');
  return amount !== null || hasSizeQuantities || partWasChecked;
}

export function partUnitDetails(
  part: BomEntry,
  nextUnit: BomConsumptionUnit,
): {
  title: string;
  body: string;
} {
  const amount = part.consumptionPerUnit.value ?? part.quantityPerUnit?.value ?? null;
  const hasSizeQuantities = Object.values(part.sizeVariants ?? {}).some((size) => size.quantityOverride != null);
  const currentLabel = BOM_QUANTITY_UNIT_LABELS[part.consumptionUnit];
  const nextLabel = BOM_QUANTITY_UNIT_LABELS[nextUnit];
  const lead =
    amount === null
      ? `Change the unit for ${part.partCode} from ${currentLabel} to ${nextLabel}?`
      : `Keep ${amount} for ${part.partCode} and change the unit from ${currentLabel} to ${nextLabel}?`;
  const sizeNote = hasSizeQuantities ? ' Numbers saved for single sizes will keep their values too.' : '';
  return {
    title: `Change unit for ${part.partCode}?`,
    body: `${lead}${sizeNote} Checked amounts will need a new check.`,
  };
}

export function applyPartUnit(
  project: TechPackProject,
  partId: string,
  unit: BomConsumptionUnit,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updatePart(project, partId, (entry) => changePartQuantityUnit(entry, unit, actorId), now);
}

export function partRemovalDetails(
  project: TechPackProject,
  part: BomEntry,
): {
  title: string;
  references: string[];
  summary: string;
} {
  const references = listPartReferences(project, part.id);
  const summary =
    references.length === 0
      ? 'Nothing else in this pack links to this part.'
      : `This clears ${references.length === 1 ? '1 link' : `${references.length} links`} to this part. Drawings, notes and other items stay. Affected sewing or quality checks will need a new review.`;
  return {
    title: `Remove ${part.partCode} from the parts list?`,
    references,
    summary,
  };
}

export function removePart(project: TechPackProject, partId: string, now = new Date().toISOString()): TechPackProject {
  return removePartAndClearReferences(project, partId, now);
}

export function pastePartsFromGrid(
  project: TechPackProject,
  startRow: number,
  startCol: PartPasteColumn,
  clipboardText: string,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; changed: number } {
  const colOffset = PART_PASTE_COLUMNS.indexOf(startCol);
  if (colOffset < 0) return { project, changed: 0 };
  const grid = parseGrid(clipboardText);
  let next = project;
  let changed = 0;

  for (let r = 0; r < grid.length; r += 1) {
    const rowIdx = startRow + r;
    const part = next.bomEntries[rowIdx];
    if (!part) break;
    for (let c = 0; c < grid[r].length; c += 1) {
      const col = PART_PASTE_COLUMNS[colOffset + c];
      if (!col) break;
      const cell = grid[r][c].trim();
      if (col === 'partCode') {
        next = updatePart(next, part.id, (p) => ({ ...p, partCode: cell }), now);
        changed += 1;
      } else if (col === 'placement') {
        next = updatePart(next, part.id, (p) => ({ ...p, placement: cell }), now);
        changed += 1;
      } else if (col === 'componentName') {
        next = updatePart(next, part.id, (p) => ({ ...p, componentName: cell }), now);
        changed += 1;
      } else if (col === 'composition') {
        next = updatePart(
          next,
          part.id,
          (p) => ({ ...p, composition: createUserTraceableString(cell, actorId, now) }),
          now,
        );
        changed += 1;
      } else if (col === 'weightSpec') {
        next = updatePart(
          next,
          part.id,
          (p) => ({ ...p, weightSpec: createUserTraceableString(cell, actorId, now) }),
          now,
        );
        changed += 1;
      } else if (col === 'amount') {
        const parsed = parseMeasureInput(cell, false);
        if (!('error' in parsed)) {
          next = setPartAmount(next, part.id, parsed.value, actorId, now);
          changed += 1;
        }
      } else if (col === 'wastePct') {
        const parsed = parseMeasureInput(cell, false);
        if (!('error' in parsed) && (parsed.value === null || parsed.value <= 100)) {
          next = setPartWaste(next, part.id, parsed.value, actorId, now);
          changed += 1;
        }
      }
    }
  }
  return { project: next, changed };
}

// ---------------------------------------------------------------------------
// Colours & Lab dips
// ---------------------------------------------------------------------------

export function addColour(
  project: TechPackProject,
  actorId: string,
  now = new Date().toISOString(),
): { project: TechPackProject; created: ColorwayVariant } {
  const used = new Set(project.colorways.map((c) => c.code.trim().toUpperCase()));
  let seq = project.colorways.length + 1;
  while (used.has(`CW-${String(seq).padStart(2, '0')}`)) seq += 1;
  const created: ColorwayVariant = {
    id: `cw_${Date.now()}_${seq}`,
    code: `CW-${String(seq).padStart(2, '0')}`,
    name: `Colour ${String(seq).padStart(2, '0')}`,
    pantoneOrColorRef: createMissingTraceableString(actorId, now),
    hexPreview: null,
    status: 'planned',
    notes: '',
  };
  return {
    created,
    project: {
      ...project,
      colorways: [...project.colorways, created],
      updatedAt: now,
    },
  };
}

export function updateColour(
  project: TechPackProject,
  colourId: string,
  updater: (colour: ColorwayVariant) => ColorwayVariant,
  now = new Date().toISOString(),
): TechPackProject {
  const previous = project.colorways.find((c) => c.id === colourId);
  if (!previous) return project;
  const next = updater(previous);
  if (next === previous) return project;
  return {
    ...project,
    colorways: project.colorways.map((c) => (c.id === colourId ? next : c)),
    updatedAt: now,
  };
}

/**
 * Safely deletes a colourway, detaching any dependent BOM/artwork/packaging mappings
 * and pruning order quantity entries so zero orphan references remain.
 */
export function deleteColour(
  project: TechPackProject,
  colourId: string,
  now = new Date().toISOString(),
): TechPackProject {
  const res = removeColorwayWithSafeguard(project, colourId, {
    explicitResolution: 'detach_dependent_references',
    nowIso: now,
  });
  if (!res.ok) return project;
  return {
    ...res.project,
    orderQuantities: pruneOrderQuantities(res.project),
    updatedAt: now,
  };
}

export function removeLabDip(
  project: TechPackProject,
  colourId: string,
  roundId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updateColour(
    project,
    colourId,
    (colour) => ({
      ...colour,
      labDips: (colour.labDips ?? []).filter((round) => round.id !== roundId),
    }),
    now,
  );
}

/**
 * Assigns a shade/finish for one Colourway × Fabric/Trim pair in the Colourway Matrix.
 * Synchronizes both `colorway.materialColorMappings`/`trimColorMappings` and the synced
 * `bomEntry.colorwayMappings[colorwayId]` so VAL-CW-002 clears immediately.
 */
export function updateColorwayComponentShade(
  project: TechPackProject,
  colorwayId: string,
  materialId: string,
  shade: string,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  const synced = syncBomEntriesFromMaterials(project, actorId, now);
  const mat = (synced.materials ?? []).find((m) => m.id === materialId);
  if (!mat) return synced;

  const isTrim = inferMaterialClass(mat) === 'trim';
  const trimmed = shade.trim();

  const nextColorways = synced.colorways.map((cw) => {
    if (cw.id !== colorwayId) return cw;
    if (isTrim) {
      const nextMap = { ...(cw.trimColorMappings ?? {}) };
      if (trimmed) nextMap[mat.materialCode] = shade;
      else delete nextMap[mat.materialCode];
      return { ...cw, trimColorMappings: nextMap };
    }
    const nextMap = { ...(cw.materialColorMappings ?? {}) };
    if (trimmed) nextMap[mat.materialCode] = shade;
    else delete nextMap[mat.materialCode];
    return { ...cw, materialColorMappings: nextMap };
  });

  const nextBom = synced.bomEntries.map((bom) => {
    if (bom.materialId !== materialId && bom.partCode !== mat.materialCode) return bom;
    const nextMap = { ...bom.colorwayMappings };
    if (trimmed) nextMap[colorwayId] = shade;
    else delete nextMap[colorwayId];
    return { ...bom, colorwayMappings: nextMap };
  });

  return {
    ...synced,
    colorways: nextColorways,
    bomEntries: nextBom,
    updatedAt: now,
  };
}

export function setColourReference(
  project: TechPackProject,
  colourId: string,
  value: string,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updateColour(
    project,
    colourId,
    (colour) =>
      updateColorwayReference(colour, updateTraceableStringWithInvalidation(colour.pantoneOrColorRef, value, actorId)),
    now,
  );
}

export function applyColourSwatchSelection(
  project: TechPackProject,
  colourId: string,
  selection: {
    reference: string;
    colorStandardSystem?: ColorwayVariant['colorStandardSystem'];
    hexPreview?: string | null;
  },
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updateColour(
    project,
    colourId,
    (colour) =>
      updateColorwayReference(
        colour,
        updateTraceableStringWithInvalidation(colour.pantoneOrColorRef, selection.reference, actorId),
        {
          colorStandardSystem: selection.colorStandardSystem,
          hexPreview: selection.hexPreview,
        },
      ),
    now,
  );
}

export function updateColourTolerance(
  project: TechPackProject,
  colourId: string,
  patch: Partial<ColourTolerance> | null,
  now = new Date().toISOString(),
): TechPackProject {
  return updateColour(
    project,
    colourId,
    (colour) => {
      if (patch === null) {
        const { colourTolerance: _removed, ...rest } = colour;
        return rest;
      }
      return {
        ...colour,
        colourTolerance: { ...(colour.colourTolerance ?? ColourToleranceSchema.parse({})), ...patch },
      };
    },
    now,
  );
}

export function addLabDip(
  project: TechPackProject,
  colourId: string,
  actorId: string,
  now = new Date().toISOString(),
): TechPackProject {
  return updateColour(
    project,
    colourId,
    (colour) => ({
      ...colour,
      labDips: [...(colour.labDips ?? []), createLabDipRound(colour, {}, actorId)],
    }),
    now,
  );
}

export function updateLabDip(
  project: TechPackProject,
  colourId: string,
  roundId: string,
  patch: Partial<LabDipRound>,
  now = new Date().toISOString(),
): TechPackProject {
  return updateColour(
    project,
    colourId,
    (colour) => ({
      ...colour,
      labDips: (colour.labDips ?? []).map((round) => (round.id === roundId ? { ...round, ...patch } : round)),
    }),
    now,
  );
}

export function updateLabDipOption(
  project: TechPackProject,
  colourId: string,
  roundId: string,
  code: string,
  patch: Partial<LabDipOption>,
  now = new Date().toISOString(),
): TechPackProject {
  return updateColour(
    project,
    colourId,
    (colour) => ({
      ...colour,
      labDips: (colour.labDips ?? []).map((round) =>
        round.id !== roundId
          ? round
          : {
              ...round,
              options: round.options.map((option) => (option.code === code ? { ...option, ...patch } : option)),
            },
      ),
    }),
    now,
  );
}
