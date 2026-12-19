import type { CostingSheet, CostLine } from './costingSchemas';
import type { TechPackProject } from './schemas';

/** Money is worked in hundredths of a cent and rounded to two decimals only for display. */
const SCALE = 10_000;
const toScaled = (value: number) => Math.round(value * SCALE);
const fromScaled = (scaled: number) => scaled / SCALE;
export const roundMoney = (value: number) => Math.round(value * 100) / 100;

export interface CostLineResult {
  id: string;
  cost: number | null;
  missing: string[];
}

export interface CostingResult {
  lines: CostLineResult[];
  materials: number;
  direct: number;
  overhead: number;
  cost: number;
  price: number;
  /** Price in the quote currency, or null without an exchange rate. */
  quotePrice: number | null;
  missing: string[];
  quotes: Array<{ id: string; price: number | null; differencePct: number | null }>;
}

export function costLine(line: CostLine): CostLineResult {
  const missing: string[] = [];
  if (line.consumption === null) missing.push('consumption');
  if (line.unitPrice === null) missing.push('price');
  if (missing.length) return { id: line.id, cost: null, missing };
  const withWaste = (line.consumption as number) * (1 + line.wastePct / 100);
  return { id: line.id, cost: fromScaled(toScaled(withWaste * (line.unitPrice as number))), missing };
}

export function computeCosting(sheet: CostingSheet): CostingResult {
  const lines = sheet.materialLines.map(costLine);
  const missing: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.missing.length)
      missing.push(
        `Line ${index + 1} (${sheet.materialLines[index].description || 'unnamed'}): ${line.missing.join(' and ')}`,
      );
  }
  const materials = fromScaled(lines.reduce((sum, line) => sum + toScaled(line.cost ?? 0), 0));
  const extras = [
    sheet.labourCmt,
    sheet.washingFinishing,
    sheet.embellishment,
    sheet.packaging,
    sheet.testing,
    sheet.otherDirect,
  ];
  if (sheet.labourCmt === null) missing.push('Cut, make and trim (labour) cost');
  const direct = fromScaled(toScaled(materials) + extras.reduce<number>((sum, value) => sum + toScaled(value ?? 0), 0));
  const overhead = fromScaled(toScaled(direct * (sheet.overheadPct / 100)));
  const cost = fromScaled(toScaled(direct) + toScaled(overhead));
  const price = sheet.marginPct > 0 ? fromScaled(toScaled(cost / (1 - sheet.marginPct / 100))) : cost;
  if (sheet.exchangeRate === null) missing.push('Exchange rate');
  const quotePrice = sheet.exchangeRate ? fromScaled(toScaled(price / sheet.exchangeRate)) : null;
  const quotes = sheet.quotes.map((quote) => ({
    id: quote.id,
    price: quote.price,
    differencePct:
      quote.price !== null && quotePrice ? roundMoney(((quote.price - quotePrice) / quotePrice) * 100) : null,
  }));
  return { lines, materials, direct, overhead, cost, price, quotePrice, missing, quotes };
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

/** Adds a line for each part-list entry not yet costed, with its consumption, unit and waste; prices stay empty. */
export function fillCostLinesFromBom(
  sheet: CostingSheet,
  project: TechPackProject,
  makeId: (prefix: string) => string = newId,
): CostingSheet {
  const costed = new Set(sheet.materialLines.map((line) => line.bomEntryId).filter(Boolean));
  const added: CostLine[] = project.bomEntries
    .filter((entry) => !costed.has(entry.id))
    .map((entry) => ({
      id: makeId('cost'),
      bomEntryId: entry.id,
      description: `${entry.partCode} ${entry.componentName}`.trim(),
      consumption: entry.consumptionPerUnit.value ?? entry.quantityPerUnit?.value ?? null,
      unit: entry.consumptionUnit,
      wastePct: entry.wasteAllowancePct?.value ?? 0,
      unitPrice: null,
      supplierQuoteRef: '',
    }));
  return { ...sheet, materialLines: [...sheet.materialLines, ...added] };
}
