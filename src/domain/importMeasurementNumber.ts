import type { ImportNumberStyle } from './importSchemas';

const glyphFractions: Record<string, string> = {
  '¼': '1/4',
  '½': '1/2',
  '¾': '3/4',
  '⅐': '1/7',
  '⅑': '1/9',
  '⅒': '1/10',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅕': '1/5',
  '⅖': '2/5',
  '⅗': '3/5',
  '⅘': '4/5',
  '⅙': '1/6',
  '⅚': '5/6',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
};

export function normalizeDecimalDigits(text: string) {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f]/gu, (character) => {
    const code = character.charCodeAt(0);
    const zero = code < 0x06f0 ? 0x0660 : code < 0x0966 ? 0x06f0 : 0x0966;
    return String(code - zero);
  });
}

export function removeDirectionMarks(text: string) {
  return text.replace(/[\u061c\u200e\u200f\u2066-\u2069]/gu, '');
}

export function normalizeMeasurementNumberText(raw: string) {
  return normalizeDecimalDigits(removeDirectionMarks(raw))
    .replace(/[\uff01-\uff5e]/gu, (character) => String.fromCharCode(character.charCodeAt(0) - 0xfee0))
    .replace(/[\u00a0\u2009\u202f]/gu, ' ')
    .replaceAll('\u2212', '-')
    .replaceAll('\u2044', '/')
    .replaceAll('\u2019', "'")
    .replace(/[\u201d\u2033]/gu, '"')
    .replace(
      /(\d?)([¼½¾⅐-⅞])/gu,
      (_, wholeDigit: string, fraction: string) =>
        `${wholeDigit ? `${wholeDigit} ` : ''}${glyphFractions[fraction] ?? fraction}`,
    )
    .trim();
}

function removeGrouping(integer: string, allowed: string[]) {
  if (/^\d*$/.test(integer)) return integer;
  const separator = integer.match(/[^\d]/)?.[0];
  if (!separator || !allowed.includes(separator)) return null;
  const groups = integer.split(separator);
  if (!/^[1-9]\d{0,2}$/.test(groups[0])) return null;
  const western = groups.slice(1).every((group) => /^\d{3}$/.test(group));
  const lastGroup = groups.at(-1) ?? '';
  const southAsian =
    groups[0].length <= 2 &&
    groups.length >= 3 &&
    /^\d{3}$/.test(lastGroup) &&
    groups.slice(1, -1).every((group) => /^\d{2}$/.test(group));
  return western || southAsian ? groups.join('') : null;
}

/** Parse a number without inferring the meaning of a separator that has two valid interpretations. */
export function readMeasurementNumber(text: string, style: ImportNumberStyle): number | 'ambiguous' | null {
  const sign = text.startsWith('-') ? -1 : 1;
  const magnitude = text.replace(/^[+-]/, '');
  const fraction = /^(?:(\d+)(?:\s+|-)\s*)?(\d+)\s*\/\s*(\d+)$/.exec(magnitude);
  if (fraction) {
    const whole = Number(fraction[1] ?? 0);
    const numerator = Number(fraction[2]);
    const denominator = Number(fraction[3]);
    if (
      ![whole, numerator, denominator].every(Number.isSafeInteger) ||
      !denominator ||
      (fraction[1] && numerator >= denominator)
    )
      return null;
    const value = sign * (whole + numerator / denominator);
    return Number.isFinite(value) ? value : null;
  }

  const arabicSeparators = /[\u066b\u066c]/u.test(magnitude);
  if (arabicSeparators && /[.,]/u.test(magnitude)) return null;
  let decimal: string | undefined;
  if (arabicSeparators) decimal = '\u066b';
  else if (style !== 'auto') decimal = style === 'decimal_comma' ? ',' : '.';
  else {
    const separators = [...magnitude.matchAll(/[.,]/g)];
    const last = separators.at(-1);
    if (separators.length === 1 && /^[1-9]\d{0,2}[.,]\d{3}$/.test(magnitude)) return 'ambiguous';
    if (separators.length === 1 || (magnitude.includes('.') && magnitude.includes(','))) decimal = last?.[0];
  }
  const parts = decimal ? magnitude.split(decimal) : [magnitude];
  if (parts.length > 2 || (parts.length === 2 && !/^\d+$/.test(parts[1]))) return null;
  const grouping = arabicSeparators ? ['\u066c'] : [' ', "'", ',', '.'].filter((separator) => separator !== decimal);
  const whole = removeGrouping(parts[0], grouping);
  if (whole === null || (!whole && parts.length === 1)) return null;
  const value = sign * Number(parts.length === 2 ? `${whole}.${parts[1]}` : whole);
  return Number.isFinite(value) ? value : null;
}
