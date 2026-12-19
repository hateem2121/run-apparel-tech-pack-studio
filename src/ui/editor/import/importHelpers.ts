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
  artwork_decoration: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'artwork_code', label: 'Artwork code' },
    { value: 'artwork_name', label: 'Artwork name' },
    { value: 'artwork_method', label: 'Print or embroidery method' },
    { value: 'artwork_placement', label: 'Placement on garment' },
    { value: 'artwork_dimensions', label: 'Artwork size or dimensions' },
    { value: 'artwork_colors', label: 'Artwork colours' },
    { value: 'artwork_notes', label: 'Production notes' },
    EXTRA_FIELD_CHOICE,
  ],
  labels_packaging: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'label_type', label: 'Label or packing type' },
    { value: 'label_material', label: 'Label material' },
    { value: 'label_placement', label: 'Placement' },
    { value: 'label_attachment_method', label: 'Attachment method' },
    { value: 'label_care_content_text', label: 'Care and fibre text' },
    { value: 'label_country_of_origin', label: 'Country of origin' },
    { value: 'label_dimensions', label: 'Dimensions' },
    { value: 'label_notes', label: 'Label or packing notes' },
    EXTRA_FIELD_CHOICE,
  ],
  quality: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'quality_code', label: 'Check code' },
    { value: 'quality_category', label: 'Check category' },
    { value: 'quality_required_spec', label: 'Required specification' },
    { value: 'quality_planned_test', label: 'Planned test' },
    { value: 'quality_test_method', label: 'Test standard (ISO / AATCC)' },
    { value: 'quality_acceptance_criteria', label: 'Pass criteria' },
    { value: 'quality_actual_result', label: 'Test result' },
    { value: 'quality_notes', label: 'Quality notes' },
    EXTRA_FIELD_CHOICE,
  ],
  project_metadata: [
    { value: 'unmapped_ignore', label: 'Ignore this column' },
    { value: 'needs_review_hold', label: 'Hold for review' },
    { value: 'style_code', label: 'Style code' },
    { value: 'style_name', label: 'Style name' },
    { value: 'style_season', label: 'Season or collection' },
    { value: 'style_customer_reference', label: 'Customer reference' },
    { value: 'style_subcategory', label: 'Subcategory' },
    { value: 'style_summary', label: 'Product summary' },
    { value: 'style_intended_use', label: 'Intended use' },
    { value: 'style_fit_description', label: 'Fit description' },
    { value: 'style_target_gender', label: 'Target gender or fit' },
    { value: 'style_country_of_origin', label: 'Country of origin' },
    { value: 'style_technical_notes', label: 'Technical notes' },
    EXTRA_FIELD_CHOICE,
  ],
};

export const NUMBER_FORMAT_LABELS: Partial<Record<ImportTargetDomain, string>> = {
  measurements_pom: 'Number format',
  materials: 'Number format for weights and widths',
  construction: 'Number format for stitches and seam widths',
  bom: 'Number format for amounts and waste',
};

export const SAMPLE_CSV_POM_CM = `POM Code,Point of Measure,How to Measure,Tol -,Tol +,XS,S,M,L,XL,Notes
POM-A01,1/2 Chest Width (1 inch below armhole),Measure flat across chest 2.5cm below armhole seam,0.8,0.8,48.5,50.5,52.5,55.0,57.5,Updated customer fit block
POM-A02,Center Back Length (HPS to Hem),Measure from high point shoulder to bottom hem edge,1.0,1.0,67.0,69.0,71.0,73.0,75.0,Verify after wash test
POM-009,Neckband Rib Height,Measure collar rib height at center back,0.2,0.2,1.8,1.8,1.8,2.0,2.0,Preserves leading zeros in code`;

export const SAMPLE_CSV_BOM = `Part Code,Component Name,Placement,Consumption,Unit,Wastage %,Supplier,Notes
BOM-FAB-01,AeroMesh Recycled Interlock 145gsm,Main Front & Back Body Panels,1.18,m,4.5,Formosa Performance Mills,Primary moisture-wicking shell
BOM-TRM-02,Reflective Heat-Transfer Chest Bar,Left Chest 4cm above hem,2,pcs,2.0,Avery Dennison Sports,ISO 20471 retroreflective trim
BOM-THD-03,Core-Spun Recycled Polyester Thread Tex 27,All Structural Overlock Seams,165,m,5.0,Coats Epic EcoVerde,Match body colorway`;

export const SAMPLE_SVG_DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 620" width="1000" height="620">
  <rect x="340" y="90" width="320" height="430" rx="14" stroke="#1C1917" stroke-width="3" fill="none" />
  <path d="M 340 120 L 235 215 L 270 265 L 340 195 Z" stroke="#1C1917" stroke-width="2.5" fill="none" />
  <path d="M 660 120 L 765 215 L 730 265 L 660 195 Z" stroke="#1C1917" stroke-width="2.5" fill="none" />
  <line x1="340" y1="210" x2="660" y2="210" stroke="#0F766E" stroke-width="2" />
  <text x="430" y="202" font-size="14">POM-A01 Chest Width Callout</text>
  <text x="440" y="545" font-size="14">Imported Raglan Training Shell Flat</text>
</svg>`;

export const SAMPLE_PDF_CHART = [
  'POM Code | Point of Measure | Tol - | Tol + | S | M | L',
  'POM-PDF01 | Across Shoulder Seam to Seam | 0.5 | 0.5 | 43.0 | 45.0 | 47.0',
  'POM-PDF02 | Sleeve Opening Half Width | 0.4 | 0.4 | 15.5 | 16.5 | 17.5',
];
