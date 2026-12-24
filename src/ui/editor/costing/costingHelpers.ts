import { type CostingResult, roundMoney } from '../../../domain/costingEngine';
import type { CostingAudience, CostingSheetLike } from '../../../domain/costingSchemas';
import type { TechPackProject } from '../../../domain/schemas';

export type CostingNumberOptions = {
  allowNegative?: boolean;
  allowZero?: boolean;
  integer?: boolean;
  min?: number;
  max?: number;
  required?: boolean;
};

export type CostingNumberResult = { value: number | null } | { error: string };

const COSTING_NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

/** Validates a numeric costing input and returns either the parsed number/null or a concise error message. */
export function validateCostingNumber(text: string, options: CostingNumberOptions = {}): CostingNumberResult {
  const { allowNegative = false, allowZero = true, integer = false, min, max, required = false } = options;
  const trimmed = text.trim();
  if (trimmed === '') {
    if (required) {
      return { error: min !== undefined ? `Enter at least ${min}.` : 'Enter a number.' };
    }
    return { value: null };
  }

  const normalized = trimmed.replace(',', '.');
  if (!COSTING_NUMBER_PATTERN.test(normalized)) {
    return { error: integer ? 'Enter a whole number.' : 'Enter a valid number.' };
  }

  const value = Number(normalized);
  if (!Number.isFinite(value)) {
    return { error: integer ? 'Enter a whole number.' : 'Enter a valid number.' };
  }

  if (min !== undefined && min > 0 && value < min) {
    return { error: `Enter at least ${min}.` };
  }
  if (!allowNegative && value < 0) {
    return { error: 'Enter 0 or more.' };
  }
  if (!allowZero && value === 0) {
    return { error: 'Enter a number above 0.' };
  }
  if (integer && !Number.isInteger(value)) {
    return { error: 'Enter a whole number.' };
  }
  if (min !== undefined && value < min) {
    return { error: `Enter at least ${min}.` };
  }
  if (max !== undefined && value > max) {
    return { error: `Enter ${max} or less.` };
  }

  return { value };
}

export function parseNonNegativeNumber(text: string): number | null {
  const parsed = validateCostingNumber(text);
  return 'value' in parsed ? parsed.value : null;
}

/** @testonly */
export function parseSignedNumber(text: string): number | null {
  const parsed = validateCostingNumber(text, { allowNegative: true });
  return 'value' in parsed ? parsed.value : null;
}

export function formatMoney(value: number | null, currency: string): string {
  return value === null ? '—' : `${roundMoney(value).toFixed(2)} ${currency}`;
}

export function formatQuantity(value: number, decimals = 2): string {
  const rounded = Math.round(value * 10 ** decimals) / 10 ** decimals;
  return Number.isInteger(rounded)
    ? rounded.toLocaleString('en-US')
    : rounded.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function csvCell(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Summarises the costing totals in plain words alongside the numbers. */
export function describeCostingTotals(
  sheet: CostingSheetLike,
  result: CostingResult,
  mode: CostingAudience = 'staff',
): string {
  const isPoSynced = result.orderQuantitySource === 'po' && result.poGrandTotal > 0;
  const qtyLabel = result.poGrandTotal.toLocaleString('en-US');

  if (mode === 'brand') {
    const materialsStr = formatMoney(result.materials, sheet.costCurrency);
    if (isPoSynced) {
      const fobStr = formatMoney(result.baseUnitFob, result.landedCurrency);
      const landedStr = formatMoney(result.baseLandedCost, result.landedCurrency);
      return `Weighted FOB is ${fobStr} and landed cost is ${landedStr} across ${qtyLabel} pcs from the PO size run (materials ${materialsStr} per garment).`;
    }
    if (result.moqTiers.length > 0) {
      const lowestLanded = result.moqTiers.reduce((min, tier) => (tier.landedCost < min.landedCost ? tier : min));
      return `Materials total ${materialsStr} per garment. Lowest landed cost is ${formatMoney(lowestLanded.landedCost, result.landedCurrency)} at ${lowestLanded.minQuantity} pcs.`;
    }
    const fobStr = formatMoney(result.baseUnitFob, result.landedCurrency);
    const landedStr = formatMoney(result.baseLandedCost, result.landedCurrency);
    return `Materials total ${materialsStr} per garment. Target FOB is ${fobStr} and landed cost is ${landedStr}.`;
  }

  const costStr = formatMoney(result.cost, sheet.costCurrency);
  const priceStr = formatMoney(result.price, sheet.costCurrency);
  if (isPoSynced) {
    const fobStr = formatMoney(result.baseUnitFob, result.landedCurrency);
    return `Weighted FOB is ${fobStr} across ${qtyLabel} pcs from the PO size run. Each garment costs ${costStr} to make (target price ${priceStr}).`;
  }
  if (result.quotePrice !== null) {
    const quoteStr = formatMoney(result.quotePrice, sheet.quoteCurrency);
    return `Each garment costs ${costStr} to make. Target selling price is ${priceStr} (${quoteStr}).`;
  }
  return `Each garment costs ${costStr} to make. Target selling price is ${priceStr}.`;
}

/** Builds a role-authorised CSV export. Brand mode never includes internal factory labour, overhead, margin, or staff notes. */
export function buildCostingCsv(
  project: Pick<TechPackProject, 'style'>,
  sheet: CostingSheetLike,
  result: CostingResult,
  mode: CostingAudience = 'staff',
): string {
  const isPoSynced = result.orderQuantitySource === 'po' && result.poGrandTotal > 0;
  const rows: Array<Array<string | number | null>> = [
    ['Style', project.style.styleCode, project.style.styleName],
    ['Cost currency', sheet.costCurrency, ''],
    ['Quote currency', sheet.quoteCurrency, ''],
    ['Order quantity source', isPoSynced ? 'PO size run' : 'Manual', result.effectiveOrderQuantity],
    [
      'Line',
      isPoSynced ? 'Weighted avg consumption' : 'Consumption',
      'Unit',
      'Waste %',
      `Unit price (${sheet.costCurrency})`,
      `Line cost (${sheet.costCurrency})`,
    ],
    ...sheet.materialLines.map((line, index) => {
      const lineResult = result.lines[index];
      const lineCost = lineResult?.cost;
      const effConsumption = lineResult?.effectiveConsumption ?? line.consumption;
      return [
        line.description,
        effConsumption === null ? null : Math.round(effConsumption * 10_000) / 10_000,
        line.unit,
        line.wastePct,
        line.unitPrice,
        lineCost === null || lineCost === undefined ? null : roundMoney(lineCost),
      ];
    }),
    [],
    ['Materials', roundMoney(result.materials)],
  ];

  if (mode === 'staff') {
    rows.push(
      ['Direct cost', roundMoney(result.direct)],
      ['Overhead', roundMoney(result.overhead)],
      ['Cost per garment', roundMoney(result.cost)],
      [`Price (${sheet.costCurrency})`, roundMoney(result.price)],
      [`Price (${sheet.quoteCurrency})`, result.quotePrice === null ? null : roundMoney(result.quotePrice)],
      ['Exchange rate', sheet.exchangeRate, sheet.exchangeRateDate ?? ''],
    );
  } else {
    rows.push(
      ['Direct cost', roundMoney(result.direct)],
      [`Base unit FOB (${result.landedCurrency})`, roundMoney(result.baseUnitFob)],
      [`Base duty (${result.landedCurrency})`, roundMoney(result.baseDutyAmount)],
      [`Base landed cost (${result.landedCurrency})`, roundMoney(result.baseLandedCost)],
      ['Exchange rate', sheet.exchangeRate, sheet.exchangeRateDate ?? ''],
    );
  }

  if (result.colorwaySummaries.length > 0) {
    rows.push(
      [],
      ['Colourway cost summary'],
      [
        'Colourway',
        'Code',
        'Order qty',
        `Unit materials (${sheet.costCurrency})`,
        `Unit FOB (${result.landedCurrency})`,
        `Unit landed cost (${result.landedCurrency})`,
        `Order FOB total (${result.landedCurrency})`,
        `Order landed total (${result.landedCurrency})`,
      ],
      ...result.colorwaySummaries.map((cw) => [
        cw.name,
        cw.code,
        cw.quantity,
        roundMoney(cw.unitMaterials),
        roundMoney(cw.unitFob),
        roundMoney(cw.unitLandedCost),
        roundMoney(cw.orderFobTotal),
        roundMoney(cw.orderLandedTotal),
      ]),
    );
  }

  if (result.mrpRows.length > 0) {
    rows.push(
      [],
      ['Material requirements (MRP)'],
      [
        'Component',
        'Colourway / shade',
        'Garment qty',
        'Unit',
        'Net qty',
        'Waste %',
        'Gross order qty',
        `Unit price (${sheet.costCurrency})`,
        `Estimated spend (${sheet.costCurrency})`,
      ],
      ...result.mrpRows.map((mrp) => [
        mrp.componentName,
        mrp.shadeMapping && mrp.shadeMapping.toLowerCase() !== mrp.colorwayLabel.toLowerCase()
          ? `${mrp.colorwayLabel} · ${mrp.shadeMapping}`
          : mrp.colorwayLabel,
        mrp.garmentQuantity,
        mrp.unit,
        roundMoney(mrp.netQuantity),
        mrp.wastePct,
        roundMoney(mrp.grossQuantity),
        mrp.unitPrice,
        mrp.estimatedSpend === null ? null : roundMoney(mrp.estimatedSpend),
      ]),
      ['Total MRP spend', '', '', '', '', '', '', '', roundMoney(result.totalMrpSpend)],
    );
  }

  const landed = sheet.landedCosts;
  if (landed && (landed.freightPerUnit !== null || landed.dutyPct !== null || landed.insurancePerUnit !== null)) {
    rows.push(
      [],
      ['Landed cost inputs', `Currency: ${result.landedCurrency}`],
      [`Freight per unit (${result.landedCurrency})`, landed.freightPerUnit],
      ['Duty %', landed.dutyPct],
      [`Insurance per unit (${result.landedCurrency})`, landed.insurancePerUnit],
    );
  }

  if (result.moqTiers.length > 0) {
    rows.push(
      [],
      [
        'MOQ tier',
        'Min quantity',
        `Unit FOB (${result.landedCurrency})`,
        `Duty (${result.landedCurrency})`,
        `Landed cost (${result.landedCurrency})`,
        `Order FOB total (${result.landedCurrency})`,
        `Order landed total (${result.landedCurrency})`,
      ],
      ...result.moqTiers.map((tier) => [
        tier.label || `${tier.minQuantity} pcs`,
        tier.minQuantity,
        roundMoney(tier.unitFob),
        roundMoney(tier.dutyAmount),
        roundMoney(tier.landedCost),
        roundMoney(tier.totalOrderFob),
        roundMoney(tier.totalOrderLanded),
      ]),
    );
  }

  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}
