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

export function parseSignedNumber(text: string): number | null {
  const parsed = validateCostingNumber(text, { allowNegative: true });
  return 'value' in parsed ? parsed.value : null;
}

export function formatMoney(value: number | null, currency: string): string {
  return value === null ? '—' : `${roundMoney(value).toFixed(2)} ${currency}`;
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
  if (mode === 'brand') {
    const materialsStr = formatMoney(result.materials, sheet.costCurrency);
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
  const rows: Array<Array<string | number | null>> = [
    ['Style', project.style.styleCode, project.style.styleName],
    ['Cost currency', sheet.costCurrency, ''],
    ['Quote currency', sheet.quoteCurrency, ''],
    [
      'Line',
      'Consumption',
      'Unit',
      'Waste %',
      `Unit price (${sheet.costCurrency})`,
      `Line cost (${sheet.costCurrency})`,
    ],
    ...sheet.materialLines.map((line, index) => {
      const lineCost = result.lines[index]?.cost;
      return [
        line.description,
        line.consumption,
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
