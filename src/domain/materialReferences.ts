import type { BomEntry, MaterialSpec } from './schemas';

export function indexPartsByReference(parts: BomEntry[]): Map<string, string> {
  const byReference = new Map<string, string>();
  const seenCodes = new Set<string>();
  for (const part of parts) {
    if (seenCodes.has(part.partCode)) byReference.delete(part.partCode);
    else byReference.set(part.partCode, part.id);
    seenCodes.add(part.partCode);
  }
  for (const part of parts) byReference.set(part.id, part.id);
  return byReference;
}

export function normalizeMaterialCode(code: string) {
  return code.trim().toUpperCase();
}

export function getDuplicateMaterialCodes(materials: MaterialSpec[]) {
  const known = new Set<string>();
  const duplicates = new Set<string>();
  for (const material of materials) {
    const code = normalizeMaterialCode(material.materialCode);
    if (!code) continue;
    if (known.has(code)) duplicates.add(code);
    known.add(code);
  }
  return duplicates;
}

export function getBomMaterialLabel(bom: BomEntry, linkedMaterial?: MaterialSpec) {
  if (linkedMaterial) return `Material code ${linkedMaterial.materialCode}`;
  if (bom.materialId) {
    return bom.materialCode ? `Missing linked material (${bom.materialCode})` : 'Missing linked material';
  }
  return bom.materialCode ? `Material code ${bom.materialCode} (code only)` : '';
}
