import type { CostingSheetLike, CostLine } from './costingSchemas';
import type { TechPackProject } from './schemas';

/** Money is worked in hundredths of a cent and rounded to two decimals only for display. */
const SCALE = 10_000;
const toScaled = (value: number) => Math.round(value * SCALE);
const fromScaled = (scaled: number) => scaled / SCALE;
export const roundMoney = (value: number) => Math.round(value * 100) / 100;

interface CostLineResult {
  id: string;
  cost: number | null;
  missing: string[];
}

interface TierQuoteComparison {
  quoteId: string;
  party: string;
  incoterm: string;
  quotedFob: number;
  quotedLanded: number;
  fobVariancePct: number | null;
  landedVariancePct: number | null;
}

interface MoqTierResult {
  id: string;
  minQuantity: number;
  label: string;
  /** Effective unit FOB per garment in `landedCurrency`. */
  unitFob: number;
  freightPerUnit: number;
  dutyPct: number;
  dutyAmount: number;
  insurancePerUnit: number;
  /** Total landed cost per garment = unitFob + freightPerUnit + dutyAmount + insurancePerUnit. */
  landedCost: number;
  totalOrderFob: number;
  totalOrderLanded: number;
  matchedQuotes: TierQuoteComparison[];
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
  /** Currency used for MOQ tier FOB and landed-cost totals. */
  landedCurrency: string;
  /** Base unit FOB derived from the rollup in `landedCurrency`. */
  baseUnitFob: number;
  /** Duty amount per garment on `baseUnitFob`. */
  baseDutyAmount: number;
  /** Base landed cost per garment (FOB + freight + duty + insurance). */
  baseLandedCost: number;
  /** Calculated FOB, duty, and landed cost per garment for each MOQ tier. */
  moqTiers: MoqTierResult[];
  missing: string[];
  quotes: Array<{ id: string; price: number | null; differencePct: number | null }>;
}

function costLine(line: CostLine): CostLineResult {
  const missing: string[] = [];
  if (line.consumption === null) missing.push('consumption');
  if (line.unitPrice === null) missing.push('price');
  if (missing.length) return { id: line.id, cost: null, missing };
  const withWaste = (line.consumption as number) * (1 + line.wastePct / 100);
  return { id: line.id, cost: fromScaled(toScaled(withWaste * (line.unitPrice as number))), missing };
}

export function computeCosting(sheet: CostingSheetLike): CostingResult {
  const lines = sheet.materialLines.map(costLine);
  const missing: string[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.missing.length)
      missing.push(
        `Line ${index + 1} (${sheet.materialLines[index].description || 'unnamed'}): ${line.missing.join(' and ')}`,
      );
  }
  const hasStaffFields = 'labourCmt' in sheet;
  const labourCmt = hasStaffFields ? sheet.labourCmt : null;
  const overheadPct = 'overheadPct' in sheet ? sheet.overheadPct : 0;
  const marginPct = 'marginPct' in sheet ? sheet.marginPct : 0;

  const materials = fromScaled(lines.reduce((sum, line) => sum + toScaled(line.cost ?? 0), 0));
  const extras = [
    labourCmt,
    sheet.washingFinishing,
    sheet.embellishment,
    sheet.packaging,
    sheet.testing,
    sheet.otherDirect,
  ];
  if (hasStaffFields && labourCmt === null) missing.push('Cut, make and trim (labour) cost');
  const direct = fromScaled(toScaled(materials) + extras.reduce<number>((sum, value) => sum + toScaled(value ?? 0), 0));
  const overhead = fromScaled(toScaled(direct * (overheadPct / 100)));
  const cost = fromScaled(toScaled(direct) + toScaled(overhead));
  const price = marginPct > 0 ? fromScaled(toScaled(cost / (1 - marginPct / 100))) : cost;
  if (sheet.exchangeRate === null && sheet.costCurrency !== sheet.quoteCurrency) {
    missing.push('Exchange rate');
  }
  const quotePrice = sheet.exchangeRate ? fromScaled(toScaled(price / sheet.exchangeRate)) : null;

  const landedCurrency =
    sheet.exchangeRate !== null || sheet.costCurrency === sheet.quoteCurrency
      ? sheet.quoteCurrency
      : sheet.costCurrency;
  const baseUnitFob = quotePrice !== null ? quotePrice : price;

  const freightPerUnit = sheet.landedCosts?.freightPerUnit ?? 0;
  const dutyPct = sheet.landedCosts?.dutyPct ?? 0;
  const insurancePerUnit = sheet.landedCosts?.insurancePerUnit ?? 0;
  const baseDutyAmount = fromScaled(toScaled(baseUnitFob * (dutyPct / 100)));
  const baseLandedCost = fromScaled(
    toScaled(baseUnitFob) + toScaled(freightPerUnit) + toScaled(baseDutyAmount) + toScaled(insurancePerUnit),
  );

  const moqTiers: MoqTierResult[] = (sheet.moqTiers ?? []).map((tier) => {
    const rawFob =
      tier.targetUnitFob !== null
        ? tier.targetUnitFob + (tier.unitCostAdjustment ?? 0)
        : baseUnitFob + (tier.unitCostAdjustment ?? 0);
    const unitFob = fromScaled(toScaled(Math.max(0, rawFob)));
    const dutyAmount = fromScaled(toScaled(unitFob * (dutyPct / 100)));
    const landedCost = fromScaled(
      toScaled(unitFob) + toScaled(freightPerUnit) + toScaled(dutyAmount) + toScaled(insurancePerUnit),
    );
    const totalOrderFob = fromScaled(toScaled(unitFob * tier.minQuantity));
    const totalOrderLanded = fromScaled(toScaled(landedCost * tier.minQuantity));

    const matchedQuotes: TierQuoteComparison[] = sheet.quotes
      .filter((quote) => quote.price !== null && quote.moq !== null && quote.moq === tier.minQuantity)
      .map((quote) => {
        const quotedFob = quote.price as number;
        const quoteDuty = quote.incoterm === 'DDP' ? 0 : fromScaled(toScaled(quotedFob * (dutyPct / 100)));
        const quotedLanded =
          quote.incoterm === 'DDP'
            ? quotedFob
            : fromScaled(
                toScaled(quotedFob) + toScaled(freightPerUnit) + toScaled(quoteDuty) + toScaled(insurancePerUnit),
              );
        return {
          quoteId: quote.id,
          party: quote.party,
          incoterm:
            quote.incoterm === 'other' && quote.customIncotermLabel ? quote.customIncotermLabel : quote.incoterm,
          quotedFob,
          quotedLanded,
          fobVariancePct: unitFob > 0 ? roundMoney(((quotedFob - unitFob) / unitFob) * 100) : null,
          landedVariancePct: landedCost > 0 ? roundMoney(((quotedLanded - landedCost) / landedCost) * 100) : null,
        };
      });

    return {
      id: tier.id,
      minQuantity: tier.minQuantity,
      label: tier.label,
      unitFob,
      freightPerUnit,
      dutyPct,
      dutyAmount,
      insurancePerUnit,
      landedCost,
      totalOrderFob,
      totalOrderLanded,
      matchedQuotes,
    };
  });

  const quotes = sheet.quotes.map((quote) => {
    const matchingTier = quote.moq !== null ? moqTiers.find((tier) => tier.minQuantity === quote.moq) : undefined;
    const referencePrice =
      quotePrice !== null
        ? quotePrice
        : matchingTier && matchingTier.unitFob > 0
          ? matchingTier.unitFob
          : baseUnitFob > 0 && sheet.costCurrency === sheet.quoteCurrency
            ? baseUnitFob
            : null;
    return {
      id: quote.id,
      price: quote.price,
      differencePct:
        quote.price !== null && referencePrice
          ? roundMoney(((quote.price - referencePrice) / referencePrice) * 100)
          : null,
    };
  });

  return {
    lines,
    materials,
    direct,
    overhead,
    cost,
    price,
    quotePrice,
    landedCurrency,
    baseUnitFob,
    baseDutyAmount,
    baseLandedCost,
    moqTiers,
    missing,
    quotes,
  };
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

/** Adds a line for each part-list entry not yet costed, with its consumption, unit and waste; prices stay empty. */
export function fillCostLinesFromBom<T extends Pick<CostingSheetLike, 'materialLines'>>(
  sheet: T,
  project: TechPackProject,
  makeId: (prefix: string) => string = newId,
): T {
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
