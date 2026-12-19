import {
  BOM_COMPONENT_CATEGORY_LABELS,
  BomComponentCategorySchema,
} from '../../../domain/schemas';
import {
  MAX_IMPORT_FILE_BYTES,
  type ColumnMappingRule,
  type ColumnMappingTargetField,
  type ImportTargetDomain,
  type ParsedImportDocument,
} from '../../../domain/importSchemas';
import { IMPORT_FLOW } from '../../copy/terms';
import type { StepKey } from '../steps';

export const IMPORT_STEP_TITLES = [
  IMPORT_FLOW.stepChoose,
  IMPORT_FLOW.stepRead,
  IMPORT_FLOW.stepMatch,
  IMPORT_FLOW.stepChanges,
  IMPORT_FLOW.stepApply,
] as const;

export function validateImportFileSize(bytes: number): string | null {
  if (bytes <= 0) return IMPORT_FLOW.fileEmpty;
  if (bytes > MAX_IMPORT_FILE_BYTES) return IMPORT_FLOW.fileTooBig;
  return null;
}

export function stepForImportDomain(domain: ImportTargetDomain): StepKey {
  switch (domain) {
    case 'measurements_pom':
      return 'measurements';
    case 'materials':
    case 'bom':
    case 'colorways':
      return 'materials';
    case 'construction':
    case 'artwork_decoration':
    case 'labels_packaging':
    case 'quality':
      return 'sewing';
    case 'drawing_svg_or_reference':
      return 'drawings';
    default:
      return 'style';
  }
}

export function isSpreadsheet(format: ParsedImportDocument['detectedFormat']): boolean {
  return format === 'csv' || format === 'xlsx';
}

export function canMatchImportDocument(doc: ParsedImportDocument): boolean {
  return (
    doc.detectedFormat === 'svg' ||
    doc.sheets.some(
      sheet =>
        sheet.totalRowCount > 0 ||
        (isSpreadsheet(doc.detectedFormat) && (sheet.sourceRowCount ?? 0) > 1),
    )
  );
}

export function importValueLabel(field: string, value: string | number | null): string | number {
  if (field === 'componentCategory') {
    const parsed = BomComponentCategorySchema.safeParse(value);
    if (parsed.success) return BOM_COMPONENT_CATEGORY_LABELS[parsed.data];
  }
  return value ?? '—';
}

export const TARGET_DOMAIN_LABELS: Record<ImportTargetDomain, string> = {
  measurements_pom: 'Measurements (POM)',
  materials: 'Materials and fabrics',
  bom: 'Parts and trims (BOM)',
  construction: 'Sewing steps',
  colorways: 'Colours',
  drawing_svg_or_reference: 'Flat drawing (SVG)',
  artwork_decoration: 'Artwork and prints',
  labels_packaging: 'Labels and packing',
  quality: 'Quality checks',
  project_metadata: 'Style details',
};

export const COLUMN_MATCH_LABELS: Record<ColumnMappingRule['matchedByRule'], string> = {
  exact_header: 'Matched by name',
  alias_heuristic: 'Suggested match',
  user_manual: 'Chosen by you',
  unmatched: 'No match yet',
};

const EXTRA_FIELD_CHOICE = { value: 'custom_field', label: 'Save as extra field' } as const;
const EXTRA_FIELD_OPTIONS = [
  { value: 'unmapped_ignore', label: 'Ignore this column' },
  EXTRA_FIELD_CHOICE,
] satisfies Array<{ value: ColumnMappingTargetField; label: string }>;

export const TARGET_FIELD_OPTIONS_BY_DOMAIN: Record<
  ImportTargetDomain,
  Array<{ value: ColumnMappingTargetField; label: string }>
> = {
  measurements_pom: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'pom_code', label: 'Measurement code' },
    { value: 'pom_name', label: 'Measurement name' },
    { value: 'pom_measurement_method', label: 'How to measure' },
    { value: 'pom_tolerance_minus', label: 'Allowed difference (−)' },
    { value: 'pom_tolerance_plus', label: 'Allowed difference (+)' },
    { value: 'pom_tolerance_symmetric', label: 'Allowed difference (±)' },
    { value: 'pom_unit', label: 'Measurement unit' },
    { value: 'pom_base_size_value', label: 'Starting size value' },
    { value: 'pom_size_column', label: 'Size measurement' },
    { value: 'pom_step_increment', label: 'Size step' },
    { value: 'pom_notes', label: 'Measurement notes' },
    EXTRA_FIELD_CHOICE,
  ],
  materials: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'material_code', label: 'Material code' },
    { value: 'material_name', label: 'Material name' },
    { value: 'material_type', label: 'Material type' },
    { value: 'material_fiber_composition', label: 'Fibre mix' },
    { value: 'material_weight_gsm', label: 'Weight (gsm)' },
    { value: 'material_width_cm', label: 'Usable width (cm)' },
    { value: 'material_supplier', label: 'Supplier or mill' },
    EXTRA_FIELD_CHOICE,
  ],
  bom: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'bom_part_code', label: 'Part code' },
    { value: 'bom_component_name', label: 'Part name' },
    { value: 'bom_category', label: 'Part type' },
    { value: 'bom_placement', label: 'Where it goes' },
    { value: 'bom_material_ref', label: 'Linked material code' },
    { value: 'bom_consumption_per_unit', label: 'Amount per garment' },
    { value: 'bom_unit', label: 'Unit' },
    { value: 'bom_wastage_pct', label: 'Extra for cutting (%)' },
    { value: 'bom_supplier', label: 'Supplier' },
    { value: 'bom_notes', label: 'Part notes' },
    EXTRA_FIELD_CHOICE,
  ],
  construction: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'construction_op_code', label: 'Step code' },
    { value: 'construction_category', label: 'Step type' },
    { value: 'construction_area_seam', label: 'Seam area' },
    { value: 'construction_stitch_iso', label: 'Stitch code (ISO 4915)' },
    { value: 'construction_seam_iso', label: 'Seam class (ISO 4916)' },
    { value: 'construction_seam_allowance_mm', label: 'Seam width (mm)' },
    { value: 'construction_spi', label: 'Stitch density' },
    { value: 'construction_description', label: 'Sewing instructions' },
    { value: 'construction_qc_checkpoint', label: 'What to check' },
    EXTRA_FIELD_CHOICE,
  ],
  colorways: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'colorway_code', label: 'Colour code' },
    { value: 'colorway_name', label: 'Colour name' },
    { value: 'colorway_pantone_ref', label: 'Colour reference' },
    { value: 'colorway_hex', label: 'Screen colour code' },
    { value: 'colorway_status', label: 'Colour status' },
    EXTRA_FIELD_CHOICE,
  ],
  drawing_svg_or_reference: [{ value: 'unmapped_ignore', label: 'Flat drawing shapes' }],
  artwork_decoration: EXTRA_FIELD_OPTIONS,
  labels_packaging: EXTRA_FIELD_OPTIONS,
  quality: EXTRA_FIELD_OPTIONS,
  project_metadata: EXTRA_FIELD_OPTIONS,
};

export const NUMBER_FORMAT_LABELS: Partial<Record<ImportTargetDomain, string>> = {
  measurements_pom: 'Number format',
  materials: 'Number format for weights and widths',
  construction: 'Number format for stitches and seam widths',
  bom: 'Number format for amounts and waste',
};
