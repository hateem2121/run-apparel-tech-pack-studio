import { z } from 'zod';
import {
  DimensionTypeSchema,
  FiberComponentSchema,
  ImportFieldProvenanceSchema,
  MeasurementUnitSchema,
} from './schemas';

// ============================================================================
// 1. SUPPORTED IMPORT FORMATS & CAPABILITY MATRIX (Prompt 07 §§4–5, 19, 30.C)
// ============================================================================

export const ImportFileFormatSchema = z.enum([
  'csv',
  'xlsx',
  'pdf_searchable',
  'pdf_scanned_or_mixed',
  'svg',
  'raster_image', // png, jpeg, webp
  'runpack_archive', // .runpack.json
  'cad_reference_only', // .dxf and .rul attachments
]);
export type ImportFileFormat = z.infer<typeof ImportFileFormatSchema>;

export const FormatCapabilityStatusSchema = z.enum([
  'supported_verified',
  'supported_with_user_confirmation',
  'attachment_and_preview_only',
  'not_supported_in_v1',
]);
export type FormatCapabilityStatus = z.infer<typeof FormatCapabilityStatusSchema>;

export interface FormatCapabilityMatrixEntry {
  format: ImportFileFormat;
  label: string;
  extensions: string[];
  mimeTypes: string[];
  canAttach: FormatCapabilityStatus;
  canPreview: FormatCapabilityStatus;
  canParseStructured: FormatCapabilityStatus;
  canRunOcr: FormatCapabilityStatus;
  canMapToSpecs: FormatCapabilityStatus;
  canImportEditableVectors: FormatCapabilityStatus;
  truthfulLimitationNote: string;
}

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

export const IMPORT_FORMAT_CAPABILITY_MATRIX: Record<
  ImportFileFormat,
  FormatCapabilityMatrixEntry
> = {
  csv: {
    format: 'csv',
    label: 'Text spreadsheet',
    extensions: ['.csv', '.tsv', '.txt'],
    mimeTypes: ['text/csv', 'text/plain', 'application/csv', 'text/tab-separated-values'],
    canAttach: 'supported_verified',
    canPreview: 'supported_verified',
    canParseStructured: 'supported_verified',
    canRunOcr: 'not_supported_in_v1',
    canMapToSpecs: 'supported_verified',
    canImportEditableVectors: 'not_supported_in_v1',
    truthfulLimitationNote:
      'Reads columns separated by commas, semicolons or tabs, including Excel Unicode Text. Check the units before adding measurements.',
  },
  xlsx: {
    format: 'xlsx',
    label: 'Excel workbook',
    extensions: ['.xlsx'],
    mimeTypes: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/octet-stream',
    ],
    canAttach: 'supported_verified',
    canPreview: 'supported_verified',
    canParseStructured: 'supported_verified',
    canRunOcr: 'not_supported_in_v1',
    canMapToSpecs: 'supported_verified',
    canImportEditableVectors: 'not_supported_in_v1',
    truthfulLimitationNote:
      'Reads worksheets in an .xlsx file. It uses saved formula results when available. Save older .xls files as .xlsx or .csv first.',
  },
  pdf_searchable: {
    format: 'pdf_searchable',
    label: 'PDF with selectable text',
    extensions: ['.pdf'],
    mimeTypes: ['application/pdf'],
    canAttach: 'supported_verified',
    canPreview: 'supported_verified',
    canParseStructured: 'supported_with_user_confirmation',
    canRunOcr: 'supported_with_user_confirmation',
    canMapToSpecs: 'supported_with_user_confirmation',
    canImportEditableVectors: 'not_supported_in_v1',
    truthfulLimitationNote:
      'Reads selectable text on each page. Check that the suggested rows and values match the original.',
  },
  pdf_scanned_or_mixed: {
    format: 'pdf_scanned_or_mixed',
    label: 'Scanned PDF',
    extensions: ['.pdf'],
    mimeTypes: ['application/pdf'],
    canAttach: 'supported_verified',
    canPreview: 'supported_verified',
    canParseStructured: 'supported_with_user_confirmation',
    canRunOcr: 'supported_with_user_confirmation',
    canMapToSpecs: 'supported_with_user_confirmation',
    canImportEditableVectors: 'not_supported_in_v1',
    truthfulLimitationNote:
      'Choose a page to read its printed English text. You can also paste the chart text yourself.',
  },
  svg: {
    format: 'svg',
    label: 'SVG drawing',
    extensions: ['.svg'],
    mimeTypes: ['image/svg+xml'],
    canAttach: 'supported_verified',
    canPreview: 'supported_verified',
    canParseStructured: 'supported_verified',
    canRunOcr: 'not_supported_in_v1',
    canMapToSpecs: 'supported_with_user_confirmation',
    canImportEditableVectors: 'supported_verified',
    truthfulLimitationNote:
      'Simple shapes can become editable. Keep drawings with effects or other complex details as a visual reference.',
  },
  raster_image: {
    format: 'raster_image',
    label: 'Chart image',
    extensions: ['.png', '.jpg', '.jpeg', '.webp'],
    mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
    canAttach: 'supported_verified',
    canPreview: 'supported_verified',
    canParseStructured: 'supported_with_user_confirmation',
    canRunOcr: 'supported_verified',
    canMapToSpecs: 'supported_with_user_confirmation',
    canImportEditableVectors: 'not_supported_in_v1',
    truthfulLimitationNote:
      'Attach an image as a reference or read its printed English text. Enter measurements from the original chart.',
  },
  runpack_archive: {
    format: 'runpack_archive',
    label: 'Pack backup',
    extensions: ['.runpack.json', '.json'],
    mimeTypes: ['application/json', 'text/plain'],
    canAttach: 'supported_verified',
    canPreview: 'supported_verified',
    canParseStructured: 'supported_verified',
    canRunOcr: 'not_supported_in_v1',
    canMapToSpecs: 'supported_verified',
    canImportEditableVectors: 'supported_verified',
    truthfulLimitationNote:
      'Restores the saved pack as a new pack. Keep the original attachments separately.',
  },
  cad_reference_only: {
    format: 'cad_reference_only',
    label: 'Pattern or grading file',
    extensions: ['.dxf', '.rul'],
    mimeTypes: ['application/dxf', 'text/plain'],
    canAttach: 'attachment_and_preview_only',
    canPreview: 'attachment_and_preview_only',
    canParseStructured: 'not_supported_in_v1',
    canRunOcr: 'not_supported_in_v1',
    canMapToSpecs: 'not_supported_in_v1',
    canImportEditableVectors: 'not_supported_in_v1',
    truthfulLimitationNote:
      'Attaches the original file for reference. To import measurement rows, export a spreadsheet or PDF chart from your pattern software.',
  },
};

export const IMPORT_PICKER_ACCEPT = [...new Set(
  Object.values(IMPORT_FORMAT_CAPABILITY_MATRIX).flatMap(format => format.extensions),
)].join(',');

// ============================================================================
// 2. EXTRACTED INTERMEDIATE REPRESENTATIONS (Prompt 07 §§4, 5, 7, 9)
// ============================================================================

export const ExtractedCellSchema = z.object({
  colIndex: z.number().int().min(0),
  colHeader: z.string(),
  cellAddress: z.string(), // e.g., "B14" or "Row 3, Col 2"
  rawValue: z.string(),
  dataType: z.enum(['string', 'number', 'formula', 'empty', 'boolean']),
  numberStoredAsValue: z.boolean().optional(),
  formulaExpression: z.string().optional(),
  hasFormulaDangerPrefix: z.boolean().default(false),
  isMergedCell: z.boolean().default(false),
});
export type ExtractedCell = z.infer<typeof ExtractedCellSchema>;

export const ExtractedTableRowSchema = z.object({
  rowIndex: z.number().int().min(0),
  isHiddenRow: z.boolean().default(false),
  cells: z.array(ExtractedCellSchema),
});
export type ExtractedTableRow = z.infer<typeof ExtractedTableRowSchema>;

export const ExtractedTableSheetSchema = z.object({
  sheetId: z.string(),
  sheetName: z.string(),
  isHiddenSheet: z.boolean().default(false),
  detectedHeaderRowIndex: z.number().int().min(0).default(0),
  firstHeaderRowIndex: z.number().int().min(0).optional(),
  sourceRowCount: z.number().int().min(0).optional(),
  headers: z.array(z.string()),
  originalHeaders: z.array(z.string()).optional(),
  headingUnitConflictColumns: z.array(z.number().int().min(0)).optional(),
  rows: z.array(ExtractedTableRowSchema),
  totalRowCount: z.number().int().min(0),
  mergedCellRanges: z.array(z.string()).default([]),
  formulaCellCount: z.number().int().min(0).default(0),
  candidateTableType: z.enum([
    'pom_wide_matrix',
    'pom_long_table',
    'bom_table',
    'materials_table',
    'construction_table',
    'colorways_table',
    'artwork_table',
    'labels_packaging_table',
    'quality_table',
    'project_metadata_table',
    'generic_unclassified',
  ]),
  candidateConfidenceReason: z.string(),
});
export type ExtractedTableSheet = z.infer<typeof ExtractedTableSheetSchema>;

export const ExtractedPdfPageSchema = z.object({
  pageNumber: z.number().int().min(1),
  hasDigitalTextLayer: z.boolean(),
  extractedText: z.string(),
  textLines: z.array(z.string()),
  candidateTableRows: z.array(z.array(z.string())).default([]),
  requiresOcrForText: z.boolean(),
  needsTableReview: z.boolean().optional(),
  widthPt: z.number().optional(),
  heightPt: z.number().optional(),
});
export type ExtractedPdfPage = z.infer<typeof ExtractedPdfPageSchema>;

export const ExtractedSvgSummarySchema = z.object({
  viewBox: z.string(),
  width: z.number(),
  height: z.number(),
  editableShapesCount: z.number().int().min(0),
  editableTextCount: z.number().int().min(0),
  unsupportedConstructs: z.array(z.string()),
  strippedSecurityThreats: z.array(z.string()),
  sanitizedSvg: z.string(),
});
export type ExtractedSvgSummary = z.infer<typeof ExtractedSvgSummarySchema>;

export const OcrRecognitionLineSchema = z.object({
  lineIndex: z.number().int().min(0),
  text: z.string(),
  confidencePct: z.number().min(0).max(100).nullable(),
  bbox: z
    .object({
      x0: z.number(),
      y0: z.number(),
      x1: z.number(),
      y1: z.number(),
    })
    .optional(),
});
export type OcrRecognitionLine = z.infer<typeof OcrRecognitionLineSchema>;

export const OcrExtractionResultSchema = z.object({
  engineName: z.string(), // e.g., "Tesseract.js v7.0.0"
  executedAt: z.string(),
  sourcePageOrRegion: z.string().default('Full Image'),
  overallConfidencePct: z.number().min(0).max(100).nullable(),
  recognizedText: z.string(),
  userCorrectedText: z.string().optional(),
  lines: z.array(OcrRecognitionLineSchema),
  candidateRows: z.array(z.array(z.string())).default([]),
  warnings: z.array(z.string()).default([]),
  nonVerificationDisclosure: z
    .string()
    .default(
      'OCR confidence measures character recognition probability only — never manufacturing accuracy or unit validity. User must confirm units and target fields.'
    ),
});
export type OcrExtractionResult = z.infer<typeof OcrExtractionResultSchema>;

export const ParsedImportDocumentSchema = z.object({
  importSessionId: z.string().min(1),
  projectId: z.string().min(1),
  sourceAssetId: z.string().min(1),
  fileName: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().min(0),
  sha256Hex: z.string().min(8),
  detectedFormat: ImportFileFormatSchema,
  parserVersion: z.string().default('1.0.0'),
  parsedAt: z.string(),
  sheets: z.array(ExtractedTableSheetSchema).default([]),
  pdfPages: z.array(ExtractedPdfPageSchema).default([]),
  svgSummary: ExtractedSvgSummarySchema.optional(),
  ocrResult: OcrExtractionResultSchema.optional(),
  imageMetadata: z
    .object({
      widthPx: z.number().int().positive().optional(),
      heightPx: z.number().int().positive().optional(),
      format: z.string(),
    })
    .optional(),
  warnings: z.array(z.string()).default([]),
  errors: z.array(z.string()).default([]),
});
export type ParsedImportDocument = z.infer<typeof ParsedImportDocumentSchema>;

// ============================================================================
// 3. RULE-BASED FIELD MAPPING & SAVED PROFILES (Prompt 07 §§10–13)
// ============================================================================

export const ImportTargetDomainSchema = z.enum([
  'measurements_pom',
  'materials',
  'bom',
  'construction',
  'colorways',
  'artwork_decoration',
  'labels_packaging',
  'quality',
  'project_metadata',
  'drawing_svg_or_reference',
]);
export type ImportTargetDomain = z.infer<typeof ImportTargetDomainSchema>;

export const ColumnMappingTargetFieldSchema = z.enum([
  // Unmapped / Needs Review / Custom
  'unmapped_ignore',
  'needs_review_hold',
  'custom_field',
  // POM / Measurement fields
  'pom_code',
  'pom_name',
  'pom_measurement_method',
  'pom_dimension_type',
  'pom_tolerance_minus',
  'pom_tolerance_plus',
  'pom_tolerance_symmetric',
  'pom_unit',
  'pom_base_size_value',
  'pom_size_column', // Paired with sizeCode in ColumnMappingRule
  'pom_step_increment',
  'pom_notes',
  // Material fields
  'material_code',
  'material_name',
  'material_type',
  'material_fiber_composition',
  'material_weight_gsm',
  'material_width_cm',
  'material_supplier',
  // BOM fields
  'bom_part_code',
  'bom_component_name',
  'bom_category',
  'bom_placement',
  'bom_material_ref',
  'bom_consumption_per_unit',
  'bom_unit',
  'bom_wastage_pct',
  'bom_supplier',
  'bom_notes',
  // Construction fields
  'construction_op_code',
  'construction_category',
  'construction_area_seam',
  'construction_stitch_iso',
  'construction_seam_iso',
  'construction_seam_allowance_mm',
  'construction_spi',
  'construction_description',
  'construction_qc_checkpoint',
  // Colorway fields
  'colorway_code',
  'colorway_name',
  'colorway_pantone_ref',
  'colorway_hex',
  'colorway_status',
  // Artwork & Decoration fields
  'artwork_code',
  'artwork_name',
  'artwork_method',
  'artwork_placement',
  'artwork_dimensions',
  'artwork_colors',
  'artwork_notes',
  // Labels & Packaging fields
  'label_type',
  'label_material',
  'label_placement',
  'label_attachment_method',
  'label_care_content_text',
  'label_country_of_origin',
  'label_dimensions',
  'label_notes',
  // Quality & Test Requirement fields
  'quality_code',
  'quality_category',
  'quality_required_spec',
  'quality_planned_test',
  'quality_test_method',
  'quality_acceptance_criteria',
  'quality_actual_result',
  'quality_notes',
  // Project / Style Metadata fields
  'style_code',
  'style_name',
  'style_season',
  'style_customer_reference',
  'style_subcategory',
  'style_summary',
  'style_intended_use',
  'style_fit_description',
  'style_target_gender',
  'style_country_of_origin',
  'style_technical_notes',
]);
export type ColumnMappingTargetField = z.infer<typeof ColumnMappingTargetFieldSchema>;

export const ColumnMappingRuleSchema = z.object({
  sourceColIndex: z.number().int().min(0),
  sourceHeader: z.string(),
  targetField: ColumnMappingTargetFieldSchema,
  /** When `targetField === 'pom_size_column'`, specifies the target size code (e.g. "XS", "S", "M", "L"). */
  targetSizeCode: z.string().optional(),
  /** When `targetField === 'custom_field'`, specifies the user-defined field label. */
  customFieldLabel: z.string().optional(),
  matchedByRule: z
    .enum(['exact_header', 'alias_heuristic', 'user_manual', 'unmatched'])
    .default('unmatched'),
});
export type ColumnMappingRule = z.infer<typeof ColumnMappingRuleSchema>;

export const ImportNumberStyleSchema = z.enum(['auto', 'decimal_point', 'decimal_comma']);
export type ImportNumberStyle = z.infer<typeof ImportNumberStyleSchema>;

export const ImportMappingConfigurationSchema = z.object({
  targetDomain: ImportTargetDomainSchema,
  sheetId: z.string().default('sheet_0'),
  headerRowIndex: z.number().int().min(0).default(0),
  /**
   * Explicit unit confirmation for measurement imports (Prompt 07 §11).
   * If `sourceMeasurementUnit` is null/undefined when importing POMs, preview/commit blocks until confirmed.
   */
  sourceMeasurementUnit: MeasurementUnitSchema.nullable().default(null),
  convertToProjectBaseUnit: z.boolean().default(true),
  numberStyle: ImportNumberStyleSchema.optional(),
  defaultDimensionType: DimensionTypeSchema.default('finished_garment'),
  preserveImportedGradedValuesAsManual: z.boolean().default(true),
  columnRules: z.array(ColumnMappingRuleSchema),
  selectedRowIndices: z.array(z.number().int().min(0)).optional(),
});
export type ImportMappingConfiguration = z.infer<typeof ImportMappingConfigurationSchema>;

export const SavedMappingProfileSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  createdByUserId: z.string().min(1),
  name: z.string().min(1).max(120),
  description: z.string().max(300).default(''),
  targetDomain: ImportTargetDomainSchema,
  version: z.number().int().min(1).default(1),
  config: ImportMappingConfigurationSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SavedMappingProfile = z.infer<typeof SavedMappingProfileSchema>;

// ============================================================================
// 4. DRY-RUN RECONCILIATION PREVIEW & CONFLICT MODEL (Prompt 07 §§14–16)
// ============================================================================

export const ImportRowActionDecisionSchema = z.enum([
  'add_new',
  'update_existing',
  'keep_existing_skip',
  'create_custom_field',
  'reject_invalid',
]);
export type ImportRowActionDecision = z.infer<typeof ImportRowActionDecisionSchema>;

export const ReconciledFieldDiffSchema = z.object({
  fieldKey: z.string(),
  fieldLabel: z.string(),
  existingValue: z.union([z.string(), z.number(), z.null()]),
  incomingRawValue: z.union([z.string(), z.number(), z.null()]),
  incomingNormalizedValue: z.union([z.string(), z.number(), z.null()]),
  unitConversionApplied: z.string().optional(),
  hasConflictWithExisting: z.boolean(),
  invalidatesPriorVerification: z.boolean(),
  priorVerificationStatus: z.string().optional(),
  compositionFibers: z.array(FiberComponentSchema).optional(),
  customField: z.object({
    id: z.string(),
    label: z.string(),
  }).optional(),
  provenance: ImportFieldProvenanceSchema,
});
export type ReconciledFieldDiff = z.infer<typeof ReconciledFieldDiffSchema>;

export const ReconciledImportRecordSchema = z.object({
  recordIndex: z.number().int().min(0),
  sourceRowIndex: z.number().int().min(0),
  sourceLocationLabel: z.string(), // e.g., "Sheet 'POM Spec' · Row 4"
  entityKeyCode: z.string(), // e.g., "POM-A01" or "FAB-01"
  entityDisplayName: z.string(),
  targetDomain: ImportTargetDomainSchema,
  existingEntityId: z.string().nullable(),
  extraFieldsOnly: z.boolean().optional(),
  measurementUnit: MeasurementUnitSchema.optional(),
  recommendedAction: ImportRowActionDecisionSchema,
  userSelectedAction: ImportRowActionDecisionSchema,
  hasConflict: z.boolean(),
  invalidatesVerifiedData: z.boolean(),
  affectedDrawingAnnotationIds: z.array(z.string()).default([]),
  affectedFormulaPomCodes: z.array(z.string()).default([]),
  mayChangeCheckedGrades: z.boolean().optional(),
  fieldDiffs: z.array(ReconciledFieldDiffSchema),
  unmappedCells: z.array(
    z.object({
      header: z.string(),
      rawValue: z.string(),
      cellAddress: z.string(),
    })
  ),
  validationErrors: z.array(z.string()),
  validationWarnings: z.array(z.string()),
});
export type ReconciledImportRecord = z.infer<typeof ReconciledImportRecordSchema>;

export function canApplyImportRow(record: ReconciledImportRecord, action: ImportRowActionDecision): boolean {
  if (record.validationErrors.length > 0) return false;
  if (action === 'create_custom_field') {
    return record.fieldDiffs.some(diff => diff.customField && diff.existingValue !== diff.incomingNormalizedValue);
  }
  return !record.extraFieldsOnly && action === (record.existingEntityId ? 'update_existing' : 'add_new');
}

export function importRowChangesCheckedValues(record: ReconciledImportRecord, action: ImportRowActionDecision): boolean {
  if (action === 'create_custom_field') {
    return record.fieldDiffs.some(diff => diff.customField && diff.invalidatesPriorVerification);
  }
  return record.invalidatesVerifiedData || record.mayChangeCheckedGrades === true;
}

export const ImportPreviewPlanSchema = z.object({
  previewPlanId: z.string().min(1),
  importSessionId: z.string().min(1),
  projectId: z.string().min(1),
  basedOnProjectRevision: z.number().int().min(1),
  basedOnProjectUpdatedAt: z.string().optional(),
  sourceAssetId: z.string().min(1),
  fileName: z.string().min(1),
  fileSha256Hex: z.string().min(8),
  targetDomain: ImportTargetDomainSchema,
  generatedAt: z.string(),
  unitConfirmed: z.boolean(),
  sourceMeasurementUnit: MeasurementUnitSchema.nullable(),
  targetProjectUnit: MeasurementUnitSchema,
  previouslyImportedSameFileCount: z.number().int().min(0).default(0),
  summaryCounts: z.object({
    totalCandidateRows: z.number().int().min(0),
    newEntitiesCount: z.number().int().min(0),
    updatedEntitiesCount: z.number().int().min(0),
    unchangedOrSkippedCount: z.number().int().min(0),
    conflictingEntitiesCount: z.number().int().min(0),
    verificationInvalidationsCount: z.number().int().min(0),
    rejectedRowsCount: z.number().int().min(0),
    unmappedColumnsCount: z.number().int().min(0),
  }),
  blockingErrors: z.array(z.string()),
  warnings: z.array(z.string()),
  records: z.array(ReconciledImportRecordSchema),
});
export type ImportPreviewPlan = z.infer<typeof ImportPreviewPlanSchema>;

export const ImportCommitRequestSchema = z.object({
  previewPlanId: z.string().min(1),
  expectedProjectRevision: z.number().int().min(1),
  idempotencyKey: z.string().min(4).max(120),
  userConfirmedCommit: z.boolean(),
  userConfirmedVerificationInvalidation: z.boolean().default(false),
  rowActionOverrides: z.record(z.string(), ImportRowActionDecisionSchema).default({}),
});
export type ImportCommitRequest = z.infer<typeof ImportCommitRequestSchema>;

export const ImportHistoryJobRecordSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  organizationId: z.string().min(1),
  actorUserId: z.string().min(1),
  actorDisplayName: z.string().default(''),
  sourceAssetId: z.string().min(1),
  fileName: z.string().min(1),
  fileSha256Hex: z.string().min(8),
  detectedFormat: ImportFileFormatSchema,
  targetDomain: ImportTargetDomainSchema,
  parserVersion: z.string(),
  mappingProfileId: z.string().nullable().default(null),
  status: z.enum(['preview_ready', 'committed', 'rolled_back', 'failed', 'cancelled']),
  idempotencyKey: z.string().nullable().default(null),
  basedOnRevision: z.number().int().min(1),
  createdRevisionNumber: z.number().int().nullable().default(null),
  acceptedRecordsCount: z.number().int().min(0),
  rejectedRecordsCount: z.number().int().min(0),
  warningsCount: z.number().int().min(0),
  appliedChangesSummary: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  sheetNames: z.array(z.string()).default([]),
  createdAt: z.string(),
  committedAt: z.string().nullable().default(null),
});
export type ImportHistoryJobRecord = z.infer<typeof ImportHistoryJobRecordSchema>;

// ============================================================================
// 5. MULTI-SHEET WORKBOOK BATCH IMPORT & ONBOARDING INSPECTION SCHEMAS
// ============================================================================

export const SuggestedWorkbookSheetMappingSchema = z.object({
  sheetId: z.string().min(1),
  sheetName: z.string().min(1),
  included: z.boolean(),
  isHiddenSheet: z.boolean().default(false),
  totalRowCount: z.number().int().min(0),
  candidateTableType: ExtractedTableSheetSchema.shape.candidateTableType,
  candidateConfidenceReason: z.string(),
  mappingConfig: ImportMappingConfigurationSchema,
});
export type SuggestedWorkbookSheetMapping = z.infer<typeof SuggestedWorkbookSheetMappingSchema>;

export const BatchImportPreviewRequestSchema = z.object({
  sheetMappings: z.array(ImportMappingConfigurationSchema).min(1),
});
export type BatchImportPreviewRequest = z.infer<typeof BatchImportPreviewRequestSchema>;

export const BatchSheetPreviewPlanSchema = z.object({
  sheetId: z.string().min(1),
  sheetName: z.string().min(1),
  targetDomain: ImportTargetDomainSchema,
  previewPlan: ImportPreviewPlanSchema,
});
export type BatchSheetPreviewPlan = z.infer<typeof BatchSheetPreviewPlanSchema>;

export const BatchImportPreviewPlanSchema = z.object({
  batchPreviewPlanId: z.string().min(1),
  importSessionId: z.string().min(1),
  projectId: z.string().min(1),
  basedOnProjectRevision: z.number().int().min(1),
  basedOnProjectUpdatedAt: z.string().optional(),
  sourceAssetId: z.string().min(1),
  fileName: z.string().min(1),
  fileSha256Hex: z.string().min(8),
  generatedAt: z.string(),
  previouslyImportedSheetNames: z.array(z.string()).default([]),
  sheetPlans: z.array(BatchSheetPreviewPlanSchema),
  summaryCounts: z.object({
    includedSheetsCount: z.number().int().min(0),
    totalCandidateRows: z.number().int().min(0),
    newEntitiesCount: z.number().int().min(0),
    updatedEntitiesCount: z.number().int().min(0),
    unchangedOrSkippedCount: z.number().int().min(0),
    conflictingEntitiesCount: z.number().int().min(0),
    verificationInvalidationsCount: z.number().int().min(0),
    rejectedRowsCount: z.number().int().min(0),
  }),
  blockingErrors: z.array(z.string()),
  warnings: z.array(z.string()),
});
export type BatchImportPreviewPlan = z.infer<typeof BatchImportPreviewPlanSchema>;

export const BatchImportCommitRequestSchema = z.object({
  batchPreviewPlanId: z.string().min(1),
  expectedProjectRevision: z.number().int().min(1),
  idempotencyKey: z.string().min(4).max(120),
  userConfirmedCommit: z.boolean(),
  userConfirmedVerificationInvalidation: z.boolean().default(false),
  rowActionOverridesBySheet: z
    .record(z.string(), z.record(z.string(), ImportRowActionDecisionSchema))
    .default({}),
});
export type BatchImportCommitRequest = z.infer<typeof BatchImportCommitRequestSchema>;

export const OnboardingImportInspectionSchema = z.object({
  fileName: z.string().min(1),
  detectedFormat: ImportFileFormatSchema,
  suggestedStyleName: z.string(),
  suggestedStyleCode: z.string(),
  suggestedCategoryId: z.string().nullable().default(null),
  suggestedSeason: z.string().default(''),
  suggestedUnit: MeasurementUnitSchema.nullable().default(null),
  sheetCount: z.number().int().min(0),
  sheets: z.array(
    z.object({
      sheetId: z.string(),
      sheetName: z.string(),
      rowCount: z.number().int().min(0),
      suggestedDomain: ImportTargetDomainSchema,
      recognized: z.boolean(),
    })
  ),
  warnings: z.array(z.string()).default([]),
});
export type OnboardingImportInspection = z.infer<typeof OnboardingImportInspectionSchema>;
