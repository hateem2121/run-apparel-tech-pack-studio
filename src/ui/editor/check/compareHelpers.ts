import type { FieldChangeEntry } from '../../../domain/submissionComparisonEngine';
import type { StatusTone } from '../../components/StatusChip';
import { groupByStep, STEP_OF_CHANGE_SECTION } from '../steps';

export const COMPARISON_SECTION_LABELS: Record<FieldChangeEntry['section'], string> = {
  product_metadata: 'Style details',
  pom_values: 'Measurements',
  size_grading: 'Other sizes and formulas',
  tolerances: 'Allowed differences',
  materials: 'Materials',
  bom: 'Parts (BOM)',
  construction: 'Sewing steps',
  colorways: 'Colours',
  artwork: 'Artwork',
  labels: 'Labels and care',
  packaging: 'Packing',
  quality: 'Quality checks',
  custom_sections: 'Extra details',
  drawings: 'Flat drawings',
  attachments: 'Files',
};

/** The "Show changes in" list, grouped under the seven shared STEPS names (Plan 3 & 4). */
export const COMPARISON_SECTION_GROUPS = groupByStep(COMPARISON_SECTION_LABELS, STEP_OF_CHANGE_SECTION);

const FIELD_LABELS: Record<string, string> = {
  allowNegativeValues: 'Allow zero or negative values',
  attachmentContentSha256: 'File contents',
  baseSizeValue: 'Starting size measurement',
  componentCategory: 'Part type',
  customSection: 'Extra section',
  description: 'Notes',
  drawingContent: 'Drawing contents',
  gradingFormulaUnit: 'Formula unit',
  hexPreview: 'Screen colour',
  materialCode: 'Material code',
  pantoneOrColorRef: 'Colour code',
  physicalSwatchApproved: 'Swatch approved',
  pom: 'Measurement',
  precisionDecimals: 'Decimal places shown',
  qualityCheckpoints: 'What to check',
  stitchesPerInchOrCm: 'Stitch density',
  'sizeSystem.sizes': 'Sizes',
  'sizeSystem.systemName': 'Size system',
  toleranceMinus: 'Allowed below target',
  tolerancePlus: 'Allowed above target',
};

const SIZE_FIELD_LABELS: Record<string, string> = {
  gradedValues: 'Measurement for size',
  manualSizeOverrides: 'Value rule for size',
  perSizeStepIncrements: 'Custom step for size',
  quantityBySize: 'Part amount for size',
};

export const CHANGE_KIND_LABELS: Record<FieldChangeEntry['changeKind'] | 'unchanged', string> = {
  added: 'Added',
  removed: 'Removed',
  modified: 'Changed',
  unchanged: 'Unchanged',
};

export function changeKindTone(kind: FieldChangeEntry['changeKind'] | 'unchanged'): StatusTone {
  if (kind === 'added') return 'done';
  if (kind === 'removed') return 'error';
  if (kind === 'modified') return 'warning';
  return 'todo';
}

export function formatCompareFieldLabel(path: string): string {
  if (FIELD_LABELS[path]) return FIELD_LABELS[path];
  const separator = path.indexOf('.');
  const sizeField = separator >= 0 ? SIZE_FIELD_LABELS[path.slice(0, separator)] : undefined;
  if (sizeField) return `${sizeField} ${path.slice(separator + 1)}`;
  const [field, bracket] = path.replace(/^style\./, '').split(/(?=\[)/, 2);
  const label = field.replaceAll('_', ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return label.charAt(0).toUpperCase() + label.slice(1) + (bracket ? ` ${bracket}` : '');
}

export function formatCompareValue(field: string, value: FieldChangeEntry['previousValue'], unit?: string): string {
  if (value === null || value === '') {
    if (field.startsWith('perSizeStepIncrements.')) return 'No custom step';
    if (field.startsWith('quantityBySize.')) return 'Uses usual amount';
    return unit ? `Missing (${unit})` : 'Missing';
  }
  return unit ? `${value} ${unit}` : String(value);
}

/**
 * Formats a saved revision label without duplicating the revision number
 * (e.g. avoids `Rev 4.0 (Rev #4)`). Never appends nested parentheses.
 */
export function formatRevisionLabel(revisionLabel: string | undefined, revisionNumber: number): string {
  const trimmed = revisionLabel?.trim() ?? '';
  if (!trimmed) return `Rev ${revisionNumber}.0`;
  const includesNumber = new RegExp(
    `(?:\\brev(?:ision)?\\.?\\s*#?\\s*|#|\\bv)${revisionNumber}(?:\\.0+)?\\b`,
    'i',
  ).test(trimmed);
  return includesNumber ? trimmed : `${trimmed} · Rev ${revisionNumber}`;
}

/**
 * Formats a comparison column header (`Before` / `After`) without nested parentheses.
 */
export function formatComparisonColumnLabel(prefix: string, versionLabel?: string): string {
  const trimmed = versionLabel?.trim();
  return trimmed ? `${prefix} · ${trimmed}` : prefix;
}
