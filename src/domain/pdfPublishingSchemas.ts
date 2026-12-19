import { z } from 'zod';
import { WorkspaceRoleSchema } from './schemas';

export const CURRENT_PDF_CONFIG_SCHEMA_VERSION = '1.0.0' as const;
export const PDF_PUBLISHING_ENGINE_VERSION = 'run-pdf-publisher-1.0.0' as const;

export const PdfPaperSizeSchema = z.enum(['A4', 'LETTER']);
export type PdfPaperSize = z.infer<typeof PdfPaperSizeSchema>;

export const PdfPageOrientationSchema = z.enum(['portrait', 'landscape']);
export type PdfPageOrientation = z.infer<typeof PdfPageOrientationSchema>;

export const PdfPageOrientationModeSchema = z.enum(['portrait', 'landscape', 'mixed_auto_landscape_matrices']);
export type PdfPageOrientationMode = z.infer<typeof PdfPageOrientationModeSchema>;

export const PdfTableDensitySchema = z.enum(['compact', 'standard', 'comfortable']);
export type PdfTableDensity = z.infer<typeof PdfTableDensitySchema>;

export const PdfBrandingModeSchema = z.enum(['run_apparel', 'customer_brand', 'neutral_factory']);
export type PdfBrandingMode = z.infer<typeof PdfBrandingModeSchema>;

/**
 * Prompt 08 §6: Complete Tech-Pack Document Structure (Sections A through N).
 */
export const PdfSectionIdSchema = z.enum([
  'cover',
  'overview',
  'drawings',
  'measurements',
  'grading',
  'materials',
  'bom',
  'construction',
  'artwork',
  'labels_care',
  'label_sheets',
  'packaging',
  'quality',
  'compliance',
  'samples',
  'revisions',
  'custom_sections',
]);
export type PdfSectionId = z.infer<typeof PdfSectionIdSchema>;

export const PDF_SECTION_CATALOG: Array<{
  id: PdfSectionId;
  code: string;
  title: string;
  subtitle: string;
  defaultIncluded: boolean;
}> = [
  {
    id: 'cover',
    code: 'SEC-A',
    title: 'Cover & Style Identification',
    subtitle: 'Style code, product identity, revision, document status, and branding dossier sheet',
    defaultIncluded: true,
  },
  {
    id: 'overview',
    code: 'SEC-B',
    title: 'Product Overview & Colorways',
    subtitle: 'Style description, intended use, size architecture, base size, and colorway matrix',
    defaultIncluded: true,
  },
  {
    id: 'drawings',
    code: 'SEC-C',
    title: 'Technical Flat Drawings & Callout Legends',
    subtitle:
      'Vector front/back/side/detail illustrations, numbered callout pins, and resolved POM/BOM/Construction legends',
    defaultIncluded: true,
  },
  {
    id: 'measurements',
    code: 'SEC-D',
    title: 'Point of Measure (POM) Specifications',
    subtitle: 'Finished garment and component dimensional tables, tolerances, base size, and verification status',
    defaultIncluded: true,
  },
  {
    id: 'grading',
    code: 'SEC-E',
    title: 'Multi-Size Grading Specifications',
    subtitle: 'Size-dependent graded matrix, grading methods, step increments, formulas, and manual override flags',
    defaultIncluded: true,
  },
  {
    id: 'materials',
    code: 'SEC-F',
    title: 'Materials & Fabric Specifications',
    subtitle: 'Material codes, fiber compositions, GSM/weight, width, finishes, performance, and placement',
    defaultIncluded: true,
  },
  {
    id: 'bom',
    code: 'SEC-G',
    title: 'Bill of Materials (BOM) Schedule',
    subtitle: 'Component inventory, placement, net/gross consumption, waste allowance, and size/colorway applicability',
    defaultIncluded: true,
  },
  {
    id: 'construction',
    code: 'SEC-H',
    title: 'Seam & Construction Specifications',
    subtitle: 'Operation order, stitch and seam classes, stitch density, seam allowances, and quality checks',
    defaultIncluded: true,
  },
  {
    id: 'artwork',
    code: 'SEC-I',
    title: 'Artwork, Decoration & Placement',
    subtitle: 'Decoration methods, placement coordinates, dimensions, colorways, and approved vs illustrative status',
    defaultIncluded: true,
  },
  {
    id: 'labels_care',
    code: 'SEC-J',
    title: 'Labels, Care & Origin Marking',
    subtitle: 'Brand, size, composition, and ISO 3758 care instructions, attachment methods, and dimensions',
    defaultIncluded: true,
  },
  {
    id: 'packaging',
    code: 'SEC-K',
    title: 'Folding, Packing & Carton Specifications',
    subtitle: 'Category-aware individual packaging, folding/handling, polybag warnings, and master carton requirements',
    defaultIncluded: true,
  },
  {
    id: 'quality',
    code: 'SEC-L',
    title: 'Quality & Inspection Requirements',
    subtitle:
      'Inspection requirements, test methods (e.g. ISO 13935-2:2026), acceptance criteria, results, and review decisions',
    defaultIncluded: true,
  },
  {
    id: 'label_sheets',
    code: 'SEC-Q',
    title: 'Label Sheets per Market',
    subtitle:
      'Exact label text per target market: fibre names in the required languages, identity, origin, batch and care, with anything still missing',
    defaultIncluded: true,
  },
  {
    id: 'compliance',
    code: 'SEC-P',
    title: 'Compliance & Traceability',
    subtitle:
      'Target markets, garment weights, batch numbers, chemical status, certificates, test reports, recycled content and supply chain per material',
    defaultIncluded: true,
  },
  {
    id: 'samples',
    code: 'SEC-O',
    title: 'Samples & Fit History',
    subtitle: 'Latest sample round against the spec, open fit comments, agreed measurement changes, and earlier rounds',
    defaultIncluded: true,
  },
  {
    id: 'revisions',
    code: 'SEC-M',
    title: 'Revision & Change History',
    subtitle: 'Chronological revision log, responsible actors, change summaries, and submission review state',
    defaultIncluded: true,
  },
  {
    id: 'custom_sections',
    code: 'SEC-N',
    title: 'Customer-Defined Specification Sections',
    subtitle: 'Additional user-defined fields, custom tables, and supplementary technical notes',
    defaultIncluded: true,
  },
];

export const PdfLayoutPresetIdSchema = z.enum([
  'compact_sample_room',
  'comprehensive_factory_tech_pack',
  'condensed_factory_review',
  'measurement_grading_spec',
  'materials_bom_schedule',
  'construction_technical_details',
  'artwork_placement_sheet',
  'quality_packaging_review',
  'custom_configuration',
]);
export type PdfLayoutPresetId = z.infer<typeof PdfLayoutPresetIdSchema>;

/**
 * Prompt 08 §20: Truthful document statuses.
 * Never conflates software validation with factory approval.
 */
export const PdfDocumentStatusLabelSchema = z.enum([
  'Draft',
  'In Review',
  'Revision Requested',
  'Staff Accepted',
  'Reviewed',
  'Withdrawn',
  'Superseded',
  'Factory Approved',
  'Approved',
]);
export type PdfDocumentStatusLabel = z.infer<typeof PdfDocumentStatusLabelSchema>;

export const PdfExportSourceTypeSchema = z.enum(['live_draft', 'revision_snapshot', 'submitted_snapshot']);
export type PdfExportSourceType = z.infer<typeof PdfExportSourceTypeSchema>;

export const PdfSectionConfigItemSchema = z.object({
  sectionId: PdfSectionIdSchema,
  included: z.boolean().default(true),
  order: z.number().int().min(0),
  forceIncludeIfEmpty: z.boolean().default(false),
  pageOrientationOverride: PdfPageOrientationSchema.optional(),
});
export type PdfSectionConfigItem = z.infer<typeof PdfSectionConfigItemSchema>;

export const PdfEastAsianLocaleSchema = z.enum(['auto', 'ja', 'ko', 'zh-Hans']);
export type PdfEastAsianLocale = z.infer<typeof PdfEastAsianLocaleSchema>;

export const PdfDrawingViewFilterSchema = z.enum(['front', 'back', 'side', 'detail', 'interior']);
export type PdfDrawingViewFilter = z.infer<typeof PdfDrawingViewFilterSchema>;

export const PdfDocumentConfigurationSchema = z.object({
  schemaVersion: z.literal(CURRENT_PDF_CONFIG_SCHEMA_VERSION).default(CURRENT_PDF_CONFIG_SCHEMA_VERSION),
  presetId: PdfLayoutPresetIdSchema.default('comprehensive_factory_tech_pack'),
  paperSize: PdfPaperSizeSchema.default('A4'),
  orientationMode: PdfPageOrientationModeSchema.default('mixed_auto_landscape_matrices'),
  tableDensity: PdfTableDensitySchema.default('standard'),
  eastAsianLocale: PdfEastAsianLocaleSchema.default('auto'),
  coverLayoutStyle: z.enum(['dossier_grid', 'minimal_technical', 'split_visual']).default('dossier_grid'),
  brandingMode: PdfBrandingModeSchema.default('run_apparel'),
  customBrandName: z.string().max(120).default(''),
  customerLogoAssetId: z.string().max(120).optional(),
  confidentialityLabel: z
    .string()
    .max(160)
    .default('CONFIDENTIAL MANUFACTURING SPECIFICATION — DO NOT DISTRIBUTE WITHOUT AUTHORIZATION'),
  includeTableOfContents: z.boolean().default(true),
  includeDraftWatermark: z.boolean().default(true),
  includeProvenanceIndicators: z.boolean().default(true),
  includeMissingDataWarningSummary: z.boolean().default(true),
  /**
   * Print supplier, factory and certificate-holder names. Unset: the server decides per pack (off for
   * RUN APPAREL's own packs, on for customer packs, Hateem 29 Nov 2026).
   */
  showSupplierNames: z.boolean().optional(),
  includedDrawingViews: z.array(PdfDrawingViewFilterSchema).default(['front', 'back', 'side', 'detail', 'interior']),
  headerFooterConfig: z
    .object({
      showStyleCodeInHeader: z.boolean().default(true),
      showRevisionInHeader: z.boolean().default(true),
      showStatusInHeader: z.boolean().default(true),
      showExportTimestampInFooter: z.boolean().default(true),
      showPageNumbersInFooter: z.boolean().default(true),
      customFooterNote: z.string().max(180).default(''),
    })
    .default({
      showStyleCodeInHeader: true,
      showRevisionInHeader: true,
      showStatusInHeader: true,
      showExportTimestampInFooter: true,
      showPageNumbersInFooter: true,
      customFooterNote: '',
    }),
  optionalDocumentNotes: z.string().max(1000).default(''),
  sections: z.array(PdfSectionConfigItemSchema).min(1),
});
export type PdfDocumentConfiguration = z.infer<typeof PdfDocumentConfigurationSchema>;

export const PdfPublishRequestSchema = z.object({
  sourceType: PdfExportSourceTypeSchema.default('live_draft'),
  sourceReferenceId: z.string().optional(),
  configuration: PdfDocumentConfigurationSchema,
  recordAuditEvent: z.boolean().default(true),
});
export type PdfPublishRequest = z.infer<typeof PdfPublishRequestSchema>;
export type PdfPublishRequestInput = z.input<typeof PdfPublishRequestSchema>;

export const SavedPdfLayoutPresetRecordSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  createdByUserId: z.string().min(1),
  name: z.string().min(1).max(120),
  description: z.string().max(300).default(''),
  scope: z.enum(['workspace', 'system_shared']).default('workspace'),
  version: z.number().int().min(1).default(1),
  configuration: PdfDocumentConfigurationSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SavedPdfLayoutPresetRecord = z.infer<typeof SavedPdfLayoutPresetRecordSchema>;

export const PdfExportAuditRecordSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  organizationId: z.string().min(1),
  projectRevision: z.number().int().min(1),
  sourceType: PdfExportSourceTypeSchema,
  sourceReferenceId: z.string().nullable().default(null),
  actorUserId: z.string().min(1),
  actorDisplayName: z.string().default(''),
  actorRole: WorkspaceRoleSchema,
  exportedAt: z.string(),
  configSchemaVersion: z.string().default(CURRENT_PDF_CONFIG_SCHEMA_VERSION),
  publishingEngineVersion: z.string().default(PDF_PUBLISHING_ENGINE_VERSION),
  presetId: PdfLayoutPresetIdSchema,
  documentStatusLabel: PdfDocumentStatusLabelSchema,
  resultStatus: z.enum(['succeeded', 'failed']),
  fileSha256Hex: z.string().nullable().default(null),
  fileSizeBytes: z.number().int().nullable().default(null),
  pageCount: z.number().int().nullable().default(null),
  warningsCount: z.number().int().default(0),
  failureReason: z.string().nullable().default(null),
  configurationSnapshot: PdfDocumentConfigurationSchema,
});
export type PdfExportAuditRecord = z.infer<typeof PdfExportAuditRecordSchema>;

export interface BuiltInPdfPresetDefinition {
  presetId: Exclude<PdfLayoutPresetId, 'custom_configuration'>;
  name: string;
  description: string;
  recommendedOrientationMode: PdfPageOrientationMode;
  includedSections: PdfSectionId[];
}

const ALL_FACTORY_SECTIONS: PdfSectionId[] = [
  'cover',
  'overview',
  'drawings',
  'measurements',
  'grading',
  'materials',
  'bom',
  'construction',
  'artwork',
  'labels_care',
  'label_sheets',
  'packaging',
  'quality',
  'compliance',
  'samples',
  'revisions',
  'custom_sections',
];

export const BUILT_IN_PDF_PRESETS: BuiltInPdfPresetDefinition[] = [
  {
    presetId: 'compact_sample_room',
    name: 'Compact sample-room pack',
    description:
      'Every entered instruction, with empty required sections listed together as outstanding instructions on the cover and short sections sharing pages.',
    recommendedOrientationMode: 'mixed_auto_landscape_matrices',
    includedSections: ALL_FACTORY_SECTIONS,
  },
  {
    presetId: 'comprehensive_factory_tech_pack',
    name: 'Comprehensive Factory Tech Pack',
    description:
      'Complete factory production dossier including cover, overview, vector drawings, POMs, multi-size grading, materials, BOM, ISO construction, artwork, labels, packaging, quality, revisions, and custom sections.',
    recommendedOrientationMode: 'mixed_auto_landscape_matrices',
    includedSections: ALL_FACTORY_SECTIONS,
  },
  {
    presetId: 'condensed_factory_review',
    name: 'Condensed Factory Review',
    description:
      'Streamlined initial costing and sampling package: cover, overview, technical drawings, base measurements, and Bill of Materials.',
    recommendedOrientationMode: 'portrait',
    includedSections: ['cover', 'overview', 'drawings', 'measurements', 'bom'],
  },
  {
    presetId: 'measurement_grading_spec',
    name: 'Measurement & Grading Specification',
    description:
      'Pattern-maker and QC dimensional packet focusing on technical flats, POM tolerances, and full multi-size grading tables in landscape layout.',
    recommendedOrientationMode: 'landscape',
    includedSections: ['cover', 'drawings', 'measurements', 'grading', 'samples', 'revisions'],
  },
  {
    presetId: 'materials_bom_schedule',
    name: 'Materials and BOM Schedule',
    description:
      'Purchasing and sourcing schedule containing overview, colorways, fabric/material specifications, and full Bill of Materials with waste allowances.',
    recommendedOrientationMode: 'portrait',
    includedSections: ['cover', 'overview', 'materials', 'bom', 'compliance', 'revisions'],
  },
  {
    presetId: 'construction_technical_details',
    name: 'Construction & Technical Details',
    description:
      'Sewing-floor engineering guide with technical flats, callout legends, ISO 4915/4916 seam operations, and dimensional POM references.',
    recommendedOrientationMode: 'portrait',
    includedSections: ['cover', 'drawings', 'construction', 'measurements', 'quality'],
  },
  {
    presetId: 'artwork_placement_sheet',
    name: 'Artwork and Placement Sheet',
    description:
      'Embellishment, screen print, embroidery, and heat-transfer placement specification with colorway mappings and technical flats.',
    recommendedOrientationMode: 'portrait',
    includedSections: ['cover', 'overview', 'drawings', 'artwork', 'labels_care', 'label_sheets'],
  },
  {
    presetId: 'quality_packaging_review',
    name: 'Quality and Packaging Review',
    description:
      'Final inspection, laboratory testing, care labeling, polybag/carton packing, and POM tolerance verification packet.',
    recommendedOrientationMode: 'portrait',
    includedSections: [
      'cover',
      'measurements',
      'labels_care',
      'label_sheets',
      'packaging',
      'quality',
      'compliance',
      'revisions',
    ],
  },
];

export function createDefaultPdfConfigurationForPreset(
  presetId: PdfLayoutPresetId = 'compact_sample_room',
  overrides?: Partial<PdfDocumentConfiguration>,
): PdfDocumentConfiguration {
  const preset = BUILT_IN_PDF_PRESETS.find((p) => p.presetId === presetId) ?? BUILT_IN_PDF_PRESETS[0];
  const includedSet = new Set<PdfSectionId>(preset.includedSections);

  const orderedSections: PdfSectionConfigItem[] = [];
  let orderIndex = 0;

  // First add sections in the preset's specified order
  for (const secId of preset.includedSections) {
    orderedSections.push({
      sectionId: secId,
      included: true,
      order: orderIndex++,
      forceIncludeIfEmpty: false,
    });
  }
  // Then append remaining sections as excluded
  for (const meta of PDF_SECTION_CATALOG) {
    if (!includedSet.has(meta.id)) {
      orderedSections.push({
        sectionId: meta.id,
        included: false,
        order: orderIndex++,
        forceIncludeIfEmpty: false,
      });
    }
  }

  return PdfDocumentConfigurationSchema.parse({
    schemaVersion: CURRENT_PDF_CONFIG_SCHEMA_VERSION,
    presetId,
    paperSize: 'A4',
    orientationMode: preset.recommendedOrientationMode,
    tableDensity: 'standard',
    coverLayoutStyle: 'dossier_grid',
    brandingMode: 'run_apparel',
    customBrandName: '',
    confidentialityLabel: 'CONFIDENTIAL MANUFACTURING SPECIFICATION — DO NOT DISTRIBUTE WITHOUT AUTHORIZATION',
    includeTableOfContents: true,
    includeDraftWatermark: true,
    includeProvenanceIndicators: true,
    includeMissingDataWarningSummary: true,
    includedDrawingViews: ['front', 'back', 'side', 'detail', 'interior'],
    headerFooterConfig: {
      showStyleCodeInHeader: true,
      showRevisionInHeader: true,
      showStatusInHeader: true,
      showExportTimestampInFooter: true,
      showPageNumbersInFooter: true,
      customFooterNote: '',
    },
    optionalDocumentNotes: '',
    sections: orderedSections,
    ...overrides,
  });
}

/** Sections added after configurations could first be saved (29 Nov 2026 onwards). */
export const PDF_SECTIONS_ADDED_LATER: readonly PdfSectionId[] = ['samples', 'compliance', 'label_sheets'];

/**
 * A configuration saved before a section existed has no entry for it. Such a section is added
 * after the others: included when the configuration's built-in preset includes it, otherwise
 * left out. Older sections a caller left out on purpose stay out.
 */
export function completePdfSectionConfiguration(config: PdfDocumentConfiguration): PdfDocumentConfiguration {
  const present = new Set(config.sections.map((section) => section.sectionId));
  const missing = PDF_SECTION_CATALOG.filter(
    (meta) => PDF_SECTIONS_ADDED_LATER.includes(meta.id) && !present.has(meta.id),
  );
  if (missing.length === 0) return config;
  const preset = BUILT_IN_PDF_PRESETS.find((entry) => entry.presetId === config.presetId);
  let order = Math.max(-1, ...config.sections.map((section) => section.order)) + 1;
  return {
    ...config,
    sections: [
      ...config.sections,
      ...missing.map((meta) => ({
        sectionId: meta.id,
        included: preset ? preset.includedSections.includes(meta.id) : false,
        order: order++,
        forceIncludeIfEmpty: false,
      })),
    ],
  };
}
