import type { OrderQuantities, TechPackProject } from './schemas';

export interface OrderQuantitySummary {
  byColorway: Record<string, number>;
  bySize: Record<string, number>;
  grandTotal: number;
}

/**
 * Aggregates Colourway × Size order quantities strictly across active colorways
 * and applicable sizes so stale/deleted IDs never distort PO totals.
 */
export function summarizeOrderQuantities(project: TechPackProject): OrderQuantitySummary {
  const byColorway: Record<string, number> = {};
  const bySize: Record<string, number> = {};
  let grandTotal = 0;

  const activeColorwayIds = new Set(project.colorways.map((c) => c.id));
  const activeSizeCodes = new Set(project.sizeSystem.sizes.filter((s) => s.applicable !== false).map((s) => s.code));
  const raw = project.orderQuantities?.byColorwaySize ?? {};

  for (const cw of project.colorways) {
    byColorway[cw.id] = 0;
  }
  for (const size of project.sizeSystem.sizes) {
    if (size.applicable !== false) {
      bySize[size.code] = 0;
    }
  }

  for (const [colorwayId, sizeMap] of Object.entries(raw)) {
    if (!activeColorwayIds.has(colorwayId) || !sizeMap) continue;
    for (const [sizeCode, count] of Object.entries(sizeMap)) {
      if (!activeSizeCodes.has(sizeCode)) continue;
      const qty = Number.isFinite(count) && count > 0 ? Math.trunc(count) : 0;
      byColorway[colorwayId] = (byColorway[colorwayId] ?? 0) + qty;
      bySize[sizeCode] = (bySize[sizeCode] ?? 0) + qty;
      grandTotal += qty;
    }
  }

  return { byColorway, bySize, grandTotal };
}

/** Sets one Colourway × Size quantity cell cleanly (0 or empty removes the cell). */
export function setOrderQuantityCell(
  project: TechPackProject,
  colorwayId: string,
  sizeCode: string,
  value: number | null,
  nowIso: string,
): TechPackProject {
  const current: OrderQuantities = project.orderQuantities ?? { byColorwaySize: {} };
  const nextRow = { ...(current.byColorwaySize[colorwayId] ?? {}) };
  if (value === null || !Number.isFinite(value) || value <= 0) {
    delete nextRow[sizeCode];
  } else {
    nextRow[sizeCode] = Math.trunc(value);
  }
  const nextMap = { ...current.byColorwaySize };
  if (Object.keys(nextRow).length === 0) {
    delete nextMap[colorwayId];
  } else {
    nextMap[colorwayId] = nextRow;
  }
  return {
    ...project,
    orderQuantities: {
      ...current,
      byColorwaySize: nextMap,
    },
    updatedAt: nowIso,
  };
}

/** Removes any stale colorwayId / sizeCode keys after a colorway or size is deleted. */
export function pruneOrderQuantities(project: TechPackProject): OrderQuantities | undefined {
  if (!project.orderQuantities) return undefined;
  const activeColorwayIds = new Set(project.colorways.map((c) => c.id));
  const activeSizeCodes = new Set(project.sizeSystem.sizes.map((s) => s.code));
  const cleaned: Record<string, Record<string, number>> = {};
  for (const [cwId, row] of Object.entries(project.orderQuantities.byColorwaySize)) {
    if (!activeColorwayIds.has(cwId) || !row) continue;
    const cleanedRow: Record<string, number> = {};
    for (const [code, qty] of Object.entries(row)) {
      if (activeSizeCodes.has(code) && Number.isFinite(qty) && qty > 0) {
        cleanedRow[code] = Math.trunc(qty);
      }
    }
    if (Object.keys(cleanedRow).length > 0) {
      cleaned[cwId] = cleanedRow;
    }
  }
  return { ...project.orderQuantities, byColorwaySize: cleaned };
}
