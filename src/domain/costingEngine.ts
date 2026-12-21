import type { CostingSheetLike, CostLine, OrderQuantitySource } from './costingSchemas';
import { summarizeOrderQuantities } from './orderQuantities';
import type { BomEntry, TechPackProject } from './schemas';

/** Money is worked in hundredths of a cent and rounded to two decimals only for display. */
const SCALE = 10_000;
const toScaled = (value: number) => Math.round(value * SCALE);
const fromScaled = (scaled: number) => scaled / SCALE;
export const roundMoney = (value: number) => Math.round(value * 100) / 100;

type CostingProjectContext = Pick<TechPackProject, 'bomEntries' | 'colorways' | 'sizeSystem' | 'orderQuantities'>;

interface CostLineResult {
  id: string;
  cost: number | null;
  missing: string[];
  /** Effective per-garment consumption (size-weighted average when PO-synced, otherwise flat line consumption). */
  effectiveConsumption: number | null;
  /** True when at least one active PO size used a BOM sizeVariants.quantityOverride. */
  hasSizeVariantOverride: boolean;
  /** True when applicableColorwayIds or applicableSizeCodes restricted this line to a subset of PO units. */
  isScoped: boolean;
}

interface ColorwayCostSummary {
  colorwayId: string;
  code: string;
  name: string;
  hexPreview?: string;
  quantity: number;
  unitMaterials: number;
  unitDirect: number;
  unitCost: number;
  unitPrice: number;
  /** Unit FOB per garment in `landedCurrency`. */
  unitFob: number;
  unitDuty: number;
  /** Total landed cost per garment in `landedCurrency`. */
  unitLandedCost: number;
  orderFobTotal: number;
  orderLandedTotal: number;
}

interface MrpRequirementRow {
  id: string;
  lineId: string;
  bomEntryId?: string;
  componentName: string;
  colorwayId: string | null;
  colorwayLabel: string;
  shadeMapping: string;
  hexPreview?: string;
  garmentQuantity: number;
  unit: string;
  netQuantity: number;
  wastePct: number;
  grossQuantity: number;
  unitPrice: number | null;
  estimatedSpend: number | null;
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
  /** Active order quantity mode ('po' when synced to project.orderQuantities, 'manual' otherwise). */
  orderQuantitySource: OrderQuantitySource;
  /** Effective total garment order quantity driving weighted costing and MRP. */
  effectiveOrderQuantity: number | null;
  /** Total active PO units from project.orderQuantities (0 when empty or no project context). */
  poGrandTotal: number;
  /** Per-colorway weighted unit cost, FOB, landed cost, and order totals when PO-synced. */
  colorwaySummaries: ColorwayCostSummary[];
  /** Aggregated Material Requirements Planning (MRP) purchasing quantities. */
  mrpRows: MrpRequirementRow[];
  /** Total estimated material purchasing spend across all priced MRP rows in costCurrency. */
  totalMrpSpend: number;
  /** Calculated FOB, duty, and landed cost per garment for each MOQ tier. */
  moqTiers: MoqTierResult[];
  missing: string[];
  quotes: Array<{ id: string; price: number | null; differencePct: number | null }>;
}

function flatCostLine(line: CostLine): CostLineResult {
  const missing: string[] = [];
  if (line.consumption === null) missing.push('consumption');
  if (line.unitPrice === null) missing.push('price');
  if (missing.length) {
    return {
      id: line.id,
      cost: null,
      missing,
      effectiveConsumption: line.consumption,
      hasSizeVariantOverride: false,
      isScoped: false,
    };
  }
  const withWaste = (line.consumption as number) * (1 + line.wastePct / 100);
  return {
    id: line.id,
    cost: fromScaled(toScaled(withWaste * (line.unitPrice as number))),
    missing,
    effectiveConsumption: line.consumption,
    hasSizeVariantOverride: false,
    isScoped: false,
  };
}

function resolveSizeUsage(
  line: CostLine,
  bomEntry: BomEntry | undefined,
  sizeCode: string,
): {
  usage: number | null;
  fromOverride: boolean;
} {
  const override = bomEntry?.sizeVariants?.[sizeCode]?.quantityOverride;
  if (override !== null && override !== undefined && Number.isFinite(override) && override >= 0) {
    return { usage: override, fromOverride: true };
  }
  return { usage: line.consumption, fromOverride: false };
}

export function computeCosting(sheet: CostingSheetLike, project?: CostingProjectContext): CostingResult {
  const poSummary = project ? summarizeOrderQuantities(project as TechPackProject) : null;
  const poGrandTotal = poSummary?.grandTotal ?? 0;
  const isPoSynced = poGrandTotal > 0 && sheet.orderQuantitySource !== 'manual';
  const orderQuantitySource: OrderQuantitySource = isPoSynced ? 'po' : 'manual';
  const effectiveOrderQuantity = isPoSynced ? poGrandTotal : sheet.orderQuantity;

  const activeColorways = project?.colorways ?? [];
  const activeColorwaysWithPo = activeColorways.filter((cw) => (poSummary?.byColorway[cw.id] ?? 0) > 0);
  const activeSizes = (project?.sizeSystem.sizes ?? []).filter((s) => s.applicable !== false);
  const rawOrderMatrix = project?.orderQuantities?.byColorwaySize ?? {};
  const bomById = new Map<string, BomEntry>();
  for (const entry of project?.bomEntries ?? []) {
    bomById.set(entry.id, entry);
  }

  // Track per-colorway material cost in scaled integers
  const colorwayMaterialScaled = new Map<string, number>();
  for (const cw of activeColorwaysWithPo) {
    colorwayMaterialScaled.set(cw.id, 0);
  }

  const lines: CostLineResult[] = [];
  const mrpRows: MrpRequirementRow[] = [];

  if (isPoSynced) {
    for (const line of sheet.materialLines) {
      const bomEntry = line.bomEntryId ? bomById.get(line.bomEntryId) : undefined;
      const applicableColorwaySet =
        bomEntry?.applicableColorwayIds && bomEntry.applicableColorwayIds.length > 0
          ? new Set(bomEntry.applicableColorwayIds)
          : null;
      const applicableSizeSet =
        bomEntry?.applicableSizeCodes && bomEntry.applicableSizeCodes.length > 0
          ? new Set(bomEntry.applicableSizeCodes)
          : null;

      let totalNetUsage = 0;
      let applicableUnits = 0;
      let missingConsumption = false;
      let hasSizeVariantOverride = false;
      let excludedAnyUnit = false;

      const netUsageByColorway = new Map<string, number>();
      const applicableUnitsByColorway = new Map<string, number>();

      for (const cw of activeColorwaysWithPo) {
        const sizeMap = rawOrderMatrix[cw.id] ?? {};
        const cwAllowed = !applicableColorwaySet || applicableColorwaySet.has(cw.id);
        let cwNet = 0;
        let cwApplicable = 0;

        for (const sz of activeSizes) {
          const rawQty = sizeMap[sz.code] ?? 0;
          const qty = Number.isFinite(rawQty) && rawQty > 0 ? Math.trunc(rawQty) : 0;
          if (qty <= 0) continue;

          const szAllowed = !applicableSizeSet || applicableSizeSet.has(sz.code);
          if (!cwAllowed || !szAllowed) {
            excludedAnyUnit = true;
            continue;
          }

          cwApplicable += qty;
          applicableUnits += qty;
          const { usage, fromOverride } = resolveSizeUsage(line, bomEntry, sz.code);
          if (usage === null) {
            missingConsumption = true;
          } else {
            if (fromOverride) hasSizeVariantOverride = true;
            cwNet += qty * usage;
            totalNetUsage += qty * usage;
          }
        }

        if (cwApplicable > 0) {
          netUsageByColorway.set(cw.id, cwNet);
          applicableUnitsByColorway.set(cw.id, cwApplicable);
        }
      }

      const missing: string[] = [];
      if (missingConsumption || (applicableUnits === 0 && line.consumption === null && !excludedAnyUnit)) {
        missing.push('consumption');
      }
      if (line.unitPrice === null) {
        missing.push('price');
      }

      const effectiveConsumption = missingConsumption ? null : fromScaled(toScaled(totalNetUsage / poGrandTotal));
      const wasteFactor = 1 + line.wastePct / 100;

      if (missing.length > 0) {
        lines.push({
          id: line.id,
          cost: null,
          missing,
          effectiveConsumption,
          hasSizeVariantOverride,
          isScoped: excludedAnyUnit,
        });
      } else {
        const weightedCost = fromScaled(
          toScaled((totalNetUsage / poGrandTotal) * wasteFactor * (line.unitPrice as number)),
        );
        lines.push({
          id: line.id,
          cost: weightedCost,
          missing,
          effectiveConsumption,
          hasSizeVariantOverride,
          isScoped: excludedAnyUnit,
        });

        // Add per-colorway material unit cost contribution
        for (const cw of activeColorwaysWithPo) {
          const cwTotalQty = poSummary?.byColorway[cw.id] ?? 0;
          if (cwTotalQty <= 0) continue;
          const cwNet = netUsageByColorway.get(cw.id) ?? 0;
          if (cwNet <= 0) continue;
          const cwUnitLineCostScaled = toScaled((cwNet / cwTotalQty) * wasteFactor * (line.unitPrice as number));
          colorwayMaterialScaled.set(cw.id, (colorwayMaterialScaled.get(cw.id) ?? 0) + cwUnitLineCostScaled);
        }
      }

      // Build MRP rollup rows for this line when consumption is resolved and applicableUnits > 0
      if (!missingConsumption && applicableUnits > 0) {
        const participatingColorways = activeColorwaysWithPo.filter(
          (cw) => (applicableUnitsByColorway.get(cw.id) ?? 0) > 0,
        );
        const shadeByCw = new Map<string, string>();
        const distinctNonEmptyShades = new Set<string>();
        for (const cw of participatingColorways) {
          const shade = (bomEntry?.colorwayMappings?.[cw.id] ?? '').trim();
          shadeByCw.set(cw.id, shade);
          if (shade) distinctNonEmptyShades.add(shade);
        }

        const restrictedByColorway =
          applicableColorwaySet !== null && participatingColorways.length < activeColorwaysWithPo.length;
        const splitByColorway =
          participatingColorways.length > 1 && (distinctNonEmptyShades.size > 1 || restrictedByColorway);

        const componentName = line.description.trim() || bomEntry?.componentName || 'Unnamed material';
        const unit = line.unit || bomEntry?.consumptionUnit || '';

        if (splitByColorway || (participatingColorways.length === 1 && restrictedByColorway)) {
          for (const cw of participatingColorways) {
            const cwNet = netUsageByColorway.get(cw.id) ?? 0;
            const cwGarments = applicableUnitsByColorway.get(cw.id) ?? 0;
            const netQuantity = fromScaled(toScaled(cwNet));
            const grossQuantity = fromScaled(toScaled(cwNet * wasteFactor));
            const estimatedSpend =
              line.unitPrice !== null ? fromScaled(toScaled(grossQuantity * line.unitPrice)) : null;
            const shade = shadeByCw.get(cw.id) ?? '';
            mrpRows.push({
              id: `${line.id}__${cw.id}`,
              lineId: line.id,
              bomEntryId: line.bomEntryId,
              componentName,
              colorwayId: cw.id,
              colorwayLabel: cw.name || cw.code,
              shadeMapping: shade,
              hexPreview: cw.hexPreview ?? undefined,
              garmentQuantity: cwGarments,
              unit,
              netQuantity,
              wastePct: line.wastePct,
              grossQuantity,
              unitPrice: line.unitPrice,
              estimatedSpend,
            });
          }
        } else {
          const sharedShade = distinctNonEmptyShades.size === 1 ? [...distinctNonEmptyShades][0] : '';
          const singleCw = participatingColorways.length === 1 ? participatingColorways[0] : null;
          const netQuantity = fromScaled(toScaled(totalNetUsage));
          const grossQuantity = fromScaled(toScaled(totalNetUsage * wasteFactor));
          const estimatedSpend = line.unitPrice !== null ? fromScaled(toScaled(grossQuantity * line.unitPrice)) : null;
          mrpRows.push({
            id: `${line.id}__all`,
            lineId: line.id,
            bomEntryId: line.bomEntryId,
            componentName,
            colorwayId: singleCw ? singleCw.id : null,
            colorwayLabel: singleCw ? singleCw.name || singleCw.code : 'All colourways',
            shadeMapping: sharedShade,
            hexPreview: singleCw?.hexPreview ?? undefined,
            garmentQuantity: applicableUnits,
            unit,
            netQuantity,
            wastePct: line.wastePct,
            grossQuantity,
            unitPrice: line.unitPrice,
            estimatedSpend,
          });
        }
      }
    }
  } else {
    // Manual mode or empty PO quantities: flat per-unit consumption
    const manualQty = effectiveOrderQuantity && effectiveOrderQuantity > 0 ? effectiveOrderQuantity : 0;
    for (const line of sheet.materialLines) {
      lines.push(flatCostLine(line));
      if (manualQty > 0 && line.consumption !== null) {
        const bomEntry = line.bomEntryId ? bomById.get(line.bomEntryId) : undefined;
        const wasteFactor = 1 + line.wastePct / 100;
        const netQuantity = fromScaled(toScaled(line.consumption * manualQty));
        const grossQuantity = fromScaled(toScaled(line.consumption * manualQty * wasteFactor));
        const estimatedSpend = line.unitPrice !== null ? fromScaled(toScaled(grossQuantity * line.unitPrice)) : null;
        mrpRows.push({
          id: `${line.id}__manual`,
          lineId: line.id,
          bomEntryId: line.bomEntryId,
          componentName: line.description.trim() || bomEntry?.componentName || 'Unnamed material',
          colorwayId: null,
          colorwayLabel: 'Manual order run',
          shadeMapping: '',
          garmentQuantity: manualQty,
          unit: line.unit || bomEntry?.consumptionUnit || '',
          netQuantity,
          wastePct: line.wastePct,
          grossQuantity,
          unitPrice: line.unitPrice,
          estimatedSpend,
        });
      }
    }
  }

  const totalMrpSpend = fromScaled(mrpRows.reduce((sum, row) => sum + toScaled(row.estimatedSpend ?? 0), 0));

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
  const extrasScaled = extras.reduce<number>((sum, value) => sum + toScaled(value ?? 0), 0);
  const direct = fromScaled(toScaled(materials) + extrasScaled);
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

  // Per-colorway summary when PO-synced
  const colorwaySummaries: ColorwayCostSummary[] = isPoSynced
    ? activeColorwaysWithPo.map((cw) => {
        const quantity = poSummary?.byColorway[cw.id] ?? 0;
        const unitMaterials = fromScaled(colorwayMaterialScaled.get(cw.id) ?? 0);
        const unitDirect = fromScaled(toScaled(unitMaterials) + extrasScaled);
        const cwOverhead = fromScaled(toScaled(unitDirect * (overheadPct / 100)));
        const unitCost = fromScaled(toScaled(unitDirect) + toScaled(cwOverhead));
        const unitPrice = marginPct > 0 ? fromScaled(toScaled(unitCost / (1 - marginPct / 100))) : unitCost;
        const cwQuotePrice = sheet.exchangeRate ? fromScaled(toScaled(unitPrice / sheet.exchangeRate)) : null;
        const unitFob = cwQuotePrice !== null ? cwQuotePrice : unitPrice;
        const unitDuty = fromScaled(toScaled(unitFob * (dutyPct / 100)));
        const unitLandedCost = fromScaled(
          toScaled(unitFob) + toScaled(freightPerUnit) + toScaled(unitDuty) + toScaled(insurancePerUnit),
        );
        return {
          colorwayId: cw.id,
          code: cw.code,
          name: cw.name || cw.code,
          hexPreview: cw.hexPreview ?? undefined,
          quantity,
          unitMaterials,
          unitDirect,
          unitCost,
          unitPrice,
          unitFob,
          unitDuty,
          unitLandedCost,
          orderFobTotal: fromScaled(toScaled(unitFob * quantity)),
          orderLandedTotal: fromScaled(toScaled(unitLandedCost * quantity)),
        };
      })
    : [];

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
    orderQuantitySource,
    effectiveOrderQuantity,
    poGrandTotal,
    colorwaySummaries,
    mrpRows,
    totalMrpSpend,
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
