import { normalizeMeasurementNumberText, readMeasurementNumber } from '../../domain/importMeasurementNumber';

export type MeasureInputResult = { value: number | null } | { error: string };

export type MeasureInputOptions =
  | boolean
  | {
      allowNegative?: boolean;
      allowZero?: boolean;
    };

/**
 * Reads what a person typed in a measurement box, with the same reader the
 * import tool uses: "52.5" and "52,5" are both 52.5, Arabic digits and "½"
 * work, and an empty box is "no value". A number that could be read two ways
 * ("1,250") is refused with a question, never guessed.
 */
export function parseMeasureInput(text: string, options: MeasureInputOptions = false): MeasureInputResult {
  const allowNegative = typeof options === 'boolean' ? options : Boolean(options.allowNegative);
  const allowZero = typeof options === 'boolean' ? true : options.allowZero !== false;
  const cleaned = normalizeMeasurementNumberText(text);
  if (cleaned === '') return { value: null };
  let read = readMeasurementNumber(cleaned, 'auto');
  if (read === 'ambiguous' && cleaned.includes('.') && !cleaned.includes(',')) {
    // Dot with 3 fractional digits (e.g. 20.125 = 20 1/8", 1.375, 22.625) is standard
    // decimal-inch apparel notation; only comma-separated "1,250" stays ambiguous.
    read = readMeasurementNumber(cleaned, 'decimal_point');
  }
  if (read === 'ambiguous') {
    return { error: `Is "${text.trim()}" a whole number or a decimal? Type it with a dot, like 1.25 or 1250.` };
  }
  if (read === null) return { error: 'Type a number, like 52.5.' };
  if (read < 0 && !allowNegative) return { error: 'This number cannot be below zero.' };
  if (read === 0 && !allowZero) return { error: 'Enter a measurement above zero, or leave it blank.' };
  return { value: read };
}

/** Converts empty/whitespace date text to undefined so optional IsoDateSchema fields never fail Save. */
export function normalizeOptionalIsoDate(raw: string | undefined | null): string | undefined {
  const trimmed = (raw ?? '').trim();
  return trimmed === '' ? undefined : trimmed;
}
