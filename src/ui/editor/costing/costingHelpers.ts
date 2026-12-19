import { roundMoney, type CostingResult } from '../../../domain/costingEngine';
import type { CostingSheet } from '../../../domain/costingSchemas';

export function parseNonNegativeNumber(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export function formatMoney(value: number | null, currency: string): string {
  return value === null ? '—' : `${roundMoney(value).toFixed(2)} ${currency}`;
}

export function csvCell(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Summarises the costing totals in plain words alongside the numbers. */
export function describeCostingTotals(sheet: CostingSheet, result: CostingResult): string {
  const costStr = formatMoney(result.cost, sheet.costCurrency);
  const priceStr = formatMoney(result.price, sheet.costCurrency);
  if (result.quotePrice !== null) {
    const quoteStr = formatMoney(result.quotePrice, sheet.quoteCurrency);
    return `Each garment costs ${costStr} to make. Target selling price is ${priceStr} (${quoteStr}).`;
  }
  return `Each garment costs ${costStr} to make. Target selling price is ${priceStr}.`;
}
