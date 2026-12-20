import { MAX_DIMENSION_MAGNITUDE } from './measurementEngine';
import {
  type BomConsumptionUnit,
  type BomEntry,
  createUserTraceableNumber,
  type SizeEntry,
  type TraceableNumber,
} from './schemas';

export const BOM_QUANTITY_UNIT_LABELS: Record<BomConsumptionUnit, string> = {
  pcs: 'pieces',
  pairs: 'pairs',
  m: 'metres',
  cm: 'centimetres',
  mm: 'millimetres',
  yd: 'yards',
  in: 'inches',
  sqm: 'square metres',
  sqft: 'square feet',
  g: 'grams',
  kg: 'kilograms',
  oz: 'ounces',
  cones: 'cones',
  sets: 'sets',
};

export function partAppliesToSize(part: BomEntry, sizeCode: string) {
  return !part.applicableSizeCodes?.length || part.applicableSizeCodes.includes(sizeCode);
}

export function getApplicablePartSizes(part: BomEntry, sizes: SizeEntry[]) {
  return sizes
    .filter((size) => size.applicable !== false && partAppliesToSize(part, size.code))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export type PartSizeAmount = { sizeCode: string; amount: number | null };

export function isPartSizeAmount(amount: number) {
  return Number.isFinite(amount) && amount >= 0 && amount <= MAX_DIMENSION_MAGNITUDE;
}

export function updatePartSizeAmounts(part: BomEntry, amounts: PartSizeAmount[]): BomEntry {
  const variants = { ...part.sizeVariants };
  let changed = false;
  for (const { sizeCode, amount } of amounts) {
    const previous = variants[sizeCode];
    if ((previous?.quantityOverride ?? null) === amount) continue;
    variants[sizeCode] = { ...previous, sizeCode, quantityOverride: amount };
    changed = true;
  }
  return changed ? { ...part, sizeVariants: variants, verificationStatus: 'unverified' } : part;
}

export function changePartQuantityUnit(part: BomEntry, unit: BomConsumptionUnit, actorId: string): BomEntry {
  if (part.consumptionUnit === unit) return part;
  const now = new Date().toISOString();
  const reason = `Quantity unit changed from ${part.consumptionUnit} to ${unit}. The number was kept.`;
  const relabel = (amount: TraceableNumber): TraceableNumber =>
    amount.value === null
      ? amount
      : {
          ...createUserTraceableNumber(amount.value, actorId, now),
          sourceNote: reason,
          verificationMeta: amount.verificationMeta && {
            ...amount.verificationMeta,
            isFactoryApproved: false,
            invalidatedAt: now,
            invalidatedBy: actorId,
            invalidationReason: reason,
          },
        };
  return {
    ...part,
    consumptionUnit: unit,
    consumptionPerUnit: relabel(part.consumptionPerUnit),
    quantityPerUnit: part.quantityPerUnit && relabel(part.quantityPerUnit),
    verificationStatus: 'unverified',
  };
}
