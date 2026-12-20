import { removeDirectionMarks } from './importMeasurementNumber';
import type { MeasurementUnit } from './schemas';

const unitNames = new Map<string, MeasurementUnit>([
  ...[
    'cm',
    'centimeter',
    'centimeters',
    'centimetre',
    'centimetres',
    'centimètre',
    'centimètres',
    'centímetro',
    'centímetros',
    '厘米',
    '公分',
    'سم',
    'سنتيمتر',
    'سنتيمترات',
    'سینٹی میٹر',
    'سنٹی میٹر',
  ].map((name) => [name, 'cm'] as const),
  ...[
    'mm',
    'millimeter',
    'millimeters',
    'millimetre',
    'millimetres',
    'millimètre',
    'millimètres',
    'milímetro',
    'milímetros',
    '毫米',
    'مم',
    'ملم',
    'مليمتر',
    'مليمترات',
    'ملليمتر',
    'ملی میٹر',
  ].map((name) => [name, 'mm'] as const),
  ...[
    'in',
    'inch',
    'inches',
    'pouce',
    'pouces',
    'pulgada',
    'pulgadas',
    '英寸',
    'بوصة',
    'بوصات',
    'إنش',
    'انش',
    'انچ',
  ].map((name) => [name, 'in'] as const),
]);

const unitPattern = [...unitNames.keys()]
  .sort((left, right) => right.length - left.length)
  .map((name) => name.replace(/ /g, '\\s+'))
  .join('|');
const headingSuffix = new RegExp(
  `(?:\\s*\\(\\s*(${unitPattern})\\s*\\)|\\s*\\[\\s*(${unitPattern})\\s*\\]|\\s+(${unitPattern})|\\s*(厘米|公分|毫米|英寸))\\s*$`,
  'iu',
);
const valueSuffix = new RegExp(`(${unitPattern}|")$`, 'iu');

export function readSupplierMeasurementUnit(input: string): MeasurementUnit | undefined {
  return unitNames.get(removeDirectionMarks(input).normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' '));
}

export function splitSupplierHeadingUnit(input: string): { heading: string; unit?: MeasurementUnit } {
  const text = removeDirectionMarks(input).normalize('NFKC');
  const suffix = headingSuffix.exec(text);
  const name = suffix?.slice(1).find(Boolean);
  return {
    heading: text.slice(0, suffix?.index ?? text.length).trim(),
    unit: name ? readSupplierMeasurementUnit(name) : undefined,
  };
}

export function splitSupplierValueUnit(text: string): { number: string; unit?: MeasurementUnit } {
  const normalized = text.normalize('NFC');
  const suffix = valueSuffix.exec(normalized);
  const name = suffix?.[1];
  return {
    number: normalized.slice(0, suffix?.index ?? normalized.length).trim(),
    unit: name === '"' ? 'in' : name ? readSupplierMeasurementUnit(name) : undefined,
  };
}
