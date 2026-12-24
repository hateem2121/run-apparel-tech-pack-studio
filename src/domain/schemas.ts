import { z } from 'zod';
import { ComplianceProfileSchema, MaterialComplianceSchema } from './complianceSchemas';
import { FactoryCommentSchema } from './factoryCommentSchemas';
import { ColourToleranceSchema, LabDipRoundSchema, SampleRoundSchema } from './sampleSchemas';
import { ThreeDLinkSchema, ThreeDMaterialSchema } from './threeDSchemas';

export const CURRENT_SCHEMA_VERSION = '1.0.0' as const;

/** `factory` accounts read shared, submitted packs and add comments; they never edit (gap list item 9). */
export const WorkspaceRoleSchema = z.enum(['customer', 'staff', 'admin', 'factory']);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

/** Brand-level sub-roles for `customer` workspace accounts. */
export const BrandRoleSchema = z.enum(['owner', 'editor', 'viewer']);
export type BrandRole = z.infer<typeof BrandRoleSchema>;

const DataOriginSchema = z.enum(['missing', 'user_supplied', 'calculated', 'reference_derived', 'verified']);

const VerificationStatusSchema = z.enum([
  'unverified',
  'customer_checked',
  'pending_review',
  'staff_reviewed',
  'verified',
  'factory_approved',
  'rejected',
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

const VerificationMethodSchema = z.enum([
  'customer_self_check',
  'sample_garment_measure',
  'pattern_cad_check',
  'supplier_datasheet',
  'laboratory_test_report',
  'staff_technical_review',
  'factory_pp_sample',
]);
export type VerificationMethod = z.infer<typeof VerificationMethodSchema>;

const VerificationProvenanceMetaSchema = z.object({
  verifiedBy: z.string(),
  verifiedByName: z.string().optional(),
  verifiedByRole: WorkspaceRoleSchema,
  verifiedAt: z.string(),
  verificationBasis: z.string().min(1).max(300),
  verificationMethod: VerificationMethodSchema,
  verifiedRevision: z.number().int().min(1),
  verifiedValueSnapshot: z.union([z.number(), z.string(), z.null()]).optional(),
  supportingEvidenceRef: z.string().max(240).optional(),
  isFactoryApproved: z.boolean().default(false),
  invalidatedAt: z.string().optional(),
  invalidatedBy: z.string().optional(),
  invalidationReason: z.string().optional(),
});

const CalculationMetadataSchema = z.object({
  method: z.enum(['manual', 'incremental_step', 'asymmetric_per_size', 'formula', 'unit_conversion']),
  ruleVersion: z.string().default('1.0.0'),
  formulaExpression: z.string().optional(),
  inputs: z.record(z.string(), z.union([z.number(), z.string()])).default({}),
  sourceRevision: z.number().int().min(1),
  calculatedAt: z.string(),
});

export const ImportFieldProvenanceSchema = z.object({
  sourceAssetId: z.string().min(1),
  fileName: z.string().min(1),
  mimeFormat: z.string().min(1),
  fileSha256Hex: z.string().min(8),
  importedBy: z.string().min(1),
  importedAt: z.string(),
  importOperationId: z.string().min(1),
  sourceWorksheet: z.string().optional(),
  sourceCellOrRange: z.string().optional(),
  pdfPageNumber: z.number().int().min(1).optional(),
  textSpanOrRegion: z.string().optional(),
  ocrConfidence: z.number().min(0).max(100).optional(),
  originalExtractedValue: z.union([z.string(), z.number(), z.null()]),
  normalizedValue: z.union([z.string(), z.number(), z.null()]),
  originalUnit: z.string().optional(),
  targetUnit: z.string().optional(),
  transformationRule: z.string().optional(),
  userVerificationDecision: z
    .enum(['unverified_source_derived', 'user_confirmed_mapping', 'needs_manual_review'])
    .default('user_confirmed_mapping'),
});
export type ImportFieldProvenance = z.infer<typeof ImportFieldProvenanceSchema>;

function createTraceableValueSchema<T extends z.ZodTypeAny>(valueSchema: T) {
  return z.object({
    value: valueSchema.nullable(),
    origin: DataOriginSchema,
    verificationStatus: VerificationStatusSchema.default('unverified'),
    verifiedBy: z.string().optional(),
    verifiedAt: z.string().optional(),
    sourceNote: z.string().optional(),
    verificationMeta: VerificationProvenanceMetaSchema.optional(),
    calculationMeta: CalculationMetadataSchema.optional(),
    importProvenance: ImportFieldProvenanceSchema.optional(),
    updatedAt: z.string(),
    updatedBy: z.string(),
  });
}

const TraceableNumberSchema = createTraceableValueSchema(z.number());
export type TraceableNumber = z.infer<typeof TraceableNumberSchema>;

const TraceableStringSchema = createTraceableValueSchema(z.string());
export type TraceableString = z.infer<typeof TraceableStringSchema>;

export const ProductCategoryIdSchema = z.enum([
  'tshirts_polos',
  'jerseys_uniforms',
  'training_apparel',
  'activewear_compression',
  'shorts_trousers_leggings',
  'hoodies_sweatshirts',
  'jackets_outerwear',
  'caps_headwear',
  'bags_packs',
  'sewn_accessories',
  'custom_category',
]);
export type ProductCategoryId = z.infer<typeof ProductCategoryIdSchema>;

export const ProjectLifecycleStateSchema = z.enum(['draft', 'in_progress', 'submitted', 'reviewed', 'archived']);
export type ProjectLifecycleState = z.infer<typeof ProjectLifecycleStateSchema>;

const EditingModeSchema = z.enum(['guided', 'professional']);
export type EditingMode = z.infer<typeof EditingModeSchema>;

export const MeasurementUnitSchema = z.enum(['cm', 'mm', 'in']);
export type MeasurementUnit = z.infer<typeof MeasurementUnitSchema>;

/**
 *Prompt 05 §5.2: Clearly distinguish:
 * 1. Body measurements (`body_reference`)
 * 2. Finished-garment measurements (`finished_garment`)
 * 3. Component measurements (`component_measurement`)
 * 4. Packaging or accessory dimensions (`packaging_accessory`)
 * 5. Visual drawing measurements (`visual_drawing_reference`)
 */
export const DimensionTypeSchema = z.enum([
  'finished_garment',
  'body_reference',
  'component_measurement',
  'packaging_accessory',
  'visual_drawing_reference',
]);
export type DimensionType = z.infer<typeof DimensionTypeSchema>;

/**
 * Prompt 05 §6: Complete Size Grading Engine methods.
 */
const GradingMethodSchema = z.enum(['manual', 'incremental', 'asymmetric_per_size', 'formula', 'not_applicable']);
export type GradingMethod = z.infer<typeof GradingMethodSchema>;

const SizeEntrySchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1).max(24),
  label: z.string().min(1).max(64),
  sortOrder: z.number().int().min(0),
  isBaseSize: z.boolean(),
  applicable: z.boolean().optional(),
  /**
   * Regional or customer size mappings (e.g. `{ EU: "48", UK: "38" }`).
   * Prompt 05 §5.1: Only stored when explicitly supplied or approved — never auto-assumed.
   */
  regionalMappings: z.record(z.string(), z.string()).optional(),
  notes: z.string().max(240).optional(),
});
export type SizeEntry = z.infer<typeof SizeEntrySchema>;

const SizeSystemSchema = z.object({
  systemName: z.string().min(1).max(100),
  sizeType: z.enum(['alphabetic', 'numeric', 'dimensional', 'one_size', 'custom']).optional(),
  version: z.string().max(32).optional(),
  regionReference: z.string().max(64).default('Universal Custom'),
  authoritativeDisclaimer: z
    .string()
    .default('Display size labels only; never assume automatic regional conversion is factory-validated.'),
  sizes: z.array(SizeEntrySchema).min(1),
});
export type SizeSystem = z.infer<typeof SizeSystemSchema>;

export const MEASUREMENT_CODE_LIMIT = 32;
export const MEASUREMENT_FORMULA_LIMIT = 240;

export const LibrarySyncModeSchema = z.enum(['linked', 'detached']);
export type LibrarySyncMode = z.infer<typeof LibrarySyncModeSchema>;

export const PointOfMeasureSchema = z.object({
  id: z.string().min(1),
  pomCode: z.string().min(1).max(MEASUREMENT_CODE_LIMIT),
  name: z.string().min(1).max(140),
  definition: z.string().max(400).optional(),
  measurementMethod: z.string().max(500).default(''),
  measurementLocation: z.string().max(200).optional(),
  applicableComponent: z.string().max(140).optional(),
  referenceAssetId: z.string().optional(),
  htmLibraryAssetId: z.string().min(1).optional(),
  dimensionType: DimensionTypeSchema.default('finished_garment'),
  unit: MeasurementUnitSchema.default('cm'),
  precisionDecimals: z.number().int().min(0).max(4).optional(),
  allowNegativeValues: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
  toleranceMinus: TraceableNumberSchema,
  tolerancePlus: TraceableNumberSchema,
  gradingMethod: GradingMethodSchema.default('manual'),
  stepIncrement: z.number().nullable().default(null),
  /**
   * Asymmetric / non-uniform grading increments between adjacent sizes (keyed by target `size.code`).
   * Prompt 05 §6: A grading increment must not be presumed constant across all sizes.
   */
  perSizeStepIncrements: z.record(z.string(), z.number()).optional(),
  /**
   * Tracks explicit manual overrides on specific size codes so grading recalculation
   * does not silently overwrite manual overrides without user confirmation (Prompt 05 §6).
   */
  manualSizeOverrides: z.record(z.string(), z.boolean()).optional(),
  gradingFormula: z.string().max(MEASUREMENT_FORMULA_LIMIT).optional(),
  gradingFormulaUnit: MeasurementUnitSchema.optional(),
  baseSizeValue: TraceableNumberSchema,
  gradedValues: z.record(z.string(), TraceableNumberSchema).default({}),
  linkedDrawingAnnotationIds: z.array(z.string()).default([]),
  supportingAssetIds: z.array(z.string()).optional(),
  notes: z.string().max(500).default(''),
  /** Optional linkage to a brand-scoped shared POM library record. */
  libraryItemId: z.string().min(1).optional(),
  libraryVersion: z.number().int().min(1).optional(),
  syncMode: LibrarySyncModeSchema.optional(),
});
export type PointOfMeasure = z.infer<typeof PointOfMeasureSchema>;

// ============================================================================
// MATERIAL SPECIFICATION ENGINE (Prompt 05 §7)
// ============================================================================

export const FiberComponentSchema = z.object({
  fiberName: z.string().min(1).max(80),
  percentage: z.number().min(0).max(100),
});
export type FiberComponent = z.infer<typeof FiberComponentSchema>;

export const MaterialTypeSchema = z.enum([
  'knit_fabric',
  'woven_fabric',
  'nonwoven_interlining',
  'mesh_netting',
  'rib_trim_fabric',
  'webbing_strapping',
  'foam_padding',
  'membrane_laminate',
  'hardware_metal_plastic',
  'thread_yarn',
  'elastomeric_trim',
  'packaging_material',
  'other',
]);
export type MaterialType = z.infer<typeof MaterialTypeSchema>;

export const MaterialClassSchema = z.enum(['fabric', 'trim']);
export type MaterialClass = z.infer<typeof MaterialClassSchema>;

const GarmentLayerSchema = z.enum([
  'outer_shell',
  'lining',
  'insulation_fill',
  'interlining',
  'contrast_shell',
  'rib_trim',
  'pocket_bag',
  'membrane_backer',
  'seam_tape',
  'other_layer',
]);
export type GarmentLayer = z.infer<typeof GarmentLayerSchema>;

export const GARMENT_LAYER_LABELS: Record<GarmentLayer, string> = {
  outer_shell: 'Outer shell (main fabric)',
  lining: 'Inner lining',
  insulation_fill: 'Insulation / padding / fill',
  interlining: 'Interlining / fusing (collar, cuff, placket)',
  contrast_shell: 'Contrast / secondary outer fabric',
  rib_trim: 'Ribbing / collar / cuff knit',
  pocket_bag: 'Pocket bag fabric',
  membrane_backer: 'Waterproof membrane / backer',
  seam_tape: 'Seam-sealing tape / bonding film',
  other_layer: 'Other garment layer',
};

const TrimSubtypeSchema = z.enum([
  'zipper',
  'button',
  'snap_stud',
  'drawcord',
  'cord_lock',
  'elastic',
  'hook_loop',
  'buckle_webbing',
  'eyelet_rivet',
  'thread',
  'label_tag',
  'hardware_other',
]);
export type TrimSubtype = z.infer<typeof TrimSubtypeSchema>;

export const TRIM_SUBTYPE_LABELS: Record<TrimSubtype, string> = {
  zipper: 'Zipper',
  button: 'Button',
  snap_stud: 'Snap / press stud',
  drawcord: 'Drawcord / drawstring',
  cord_lock: 'Cord lock / stopper / aglet',
  elastic: 'Elastic band / tape',
  hook_loop: 'Hook & loop (Velcro)',
  buckle_webbing: 'Buckle / strap / webbing',
  eyelet_rivet: 'Eyelet / grommet / rivet',
  thread: 'Sewing thread',
  label_tag: 'Label / hang tag / trim badge',
  hardware_other: 'Other trim or hardware',
};

const TrimSpecsSchema = z.object({
  subtype: TrimSubtypeSchema.default('hardware_other'),
  customSubtypeLabel: z.string().max(120).optional(),
  sizeOrGauge: z.string().max(80).optional(),
  lengthSpec: z.string().max(80).optional(),
  finishNote: z.string().max(140).optional(),
  attachmentNote: z.string().max(200).optional(),
});

export const MaterialSpecSchema = z.object({
  id: z.string().min(1),
  materialCode: z.string().min(1).max(48),
  materialName: z.string().min(1).max(140),
  materialClass: MaterialClassSchema.optional(),
  garmentLayer: GarmentLayerSchema.optional(),
  customLayerLabel: z.string().max(120).optional(),
  trimSpecs: TrimSpecsSchema.optional(),
  materialType: MaterialTypeSchema.default('knit_fabric'),
  customMaterialTypeLabel: z.string().max(120).optional(),
  knitOrWoven: z.enum(['knit', 'woven', 'nonwoven', 'not_applicable']).default('knit'),
  structureDescription: z.string().max(160).default(''),
  compositionFibers: z.array(FiberComponentSchema).default([]),
  compositionMarkedComplete: z.boolean().optional(),
  compositionSummary: TraceableStringSchema,
  weightSpec: TraceableNumberSchema,
  weightUnit: z.enum(['gsm', 'oz_yd2', 'g_m', 'not_applicable']).default('gsm'),
  fullWidth: TraceableNumberSchema,
  usableWidth: TraceableNumberSchema,
  widthUnit: z.enum(['cm', 'in', 'mm', 'not_applicable']).default('cm'),
  colorOrShadeNote: z.string().max(160).default(''),
  finishTreatment: z.string().max(200).default(''),
  coatingOrLamination: z.string().max(200).default(''),
  stretchProperties: z.string().max(200).default(''),
  shrinkageRequirement: TraceableStringSchema,
  performanceProperties: z.string().max(300).default(''),
  placementUsage: z.string().max(200).default(''),
  supplierRef: z.string().max(140).default(''),
  supplierMaterialCode: z.string().max(80).default(''),
  /** Optional sourcing metadata for brand material library & costing defaults. */
  defaultUnitCost: z.number().min(0).optional(),
  currency: z.string().trim().max(12).optional(),
  moq: z.string().trim().max(80).optional(),
  leadTimeDays: z.number().int().min(0).optional(),
  approvedAlternatives: z.array(z.string().max(140)).default([]),
  testingRequirements: z.string().max(400).default(''),
  supportingAssetIds: z.array(z.string()).default([]),
  verificationStatus: VerificationStatusSchema.default('unverified'),
  notes: z.string().max(500).default(''),
  /** Chemicals, certificates, recycled content and supply chain (gap list items 3, 6, 13). */
  compliance: MaterialComplianceSchema.optional(),
  /** The fabric's U3M 3D material file, when one was imported (gap list item 18). */
  threeDMaterial: ThreeDMaterialSchema.optional(),
  /** Optional brand material library linkage fields (additive for legacy compatibility). */
  libraryItemId: z.string().min(1).optional(),
  libraryVersion: z.number().int().min(1).optional(),
  syncMode: LibrarySyncModeSchema.optional(),
});
export type MaterialSpec = z.infer<typeof MaterialSpecSchema>;

// ============================================================================
// COLORWAYS & PRODUCT VARIANTS (Prompt 05 §10)
// ============================================================================

export const ColorwayStatusSchema = z.enum(['active', 'planned', 'dropped']);

export const ColorwayVariantSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1).max(32),
  name: z.string().min(1).max(100),
  pantoneOrColorRef: TraceableStringSchema,
  colorStandardSystem: z
    .enum([
      'pantone_tcx',
      'pantone_tpx',
      'pantone_c',
      'ral',
      'archroma',
      'csi',
      'customer_physical_swatch',
      'screen_preview_only',
    ])
    .optional(),
  /**
   * Prompt 05 §10: Digital RGB/HEX values are strictly screen previews and never
   * automatically signify an approved physical fabric lab-dip or colour standard.
   */
  hexPreview: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .nullable()
    .default(null),
  physicalSwatchApproved: z.boolean().optional(),
  status: ColorwayStatusSchema.default('active'),
  materialColorMappings: z.record(z.string(), z.string()).optional(),
  trimColorMappings: z.record(z.string(), z.string()).optional(),
  artworkVariationNotes: z.string().max(300).optional(),
  labelVariationNotes: z.string().max(300).optional(),
  constructionVariantNotes: z.string().max(300).optional(),
  supportingAssetIds: z.array(z.string()).optional(),
  verificationStatus: VerificationStatusSchema.optional(),
  notes: z.string().max(400).default(''),
  /** Buyer colour tolerance and lab-dip rounds (gap list item 8). */
  colourTolerance: ColourToleranceSchema.optional(),
  labDips: z.array(LabDipRoundSchema).optional(),
  /** Optional brand colorway library linkage fields (additive for legacy compatibility). */
  libraryItemId: z.string().min(1).optional(),
  libraryVersion: z.number().int().min(1).optional(),
  syncMode: LibrarySyncModeSchema.optional(),
});
export type ColorwayVariant = z.infer<typeof ColorwayVariantSchema>;

export function updateColorwayReference(
  colorway: ColorwayVariant,
  reference: TraceableString,
  options?: {
    colorStandardSystem?: ColorwayVariant['colorStandardSystem'];
    hexPreview?: string | null;
  },
): ColorwayVariant {
  const refChanged = colorway.pantoneOrColorRef.value !== reference.value;
  const systemChanged =
    options?.colorStandardSystem !== undefined && options.colorStandardSystem !== colorway.colorStandardSystem;
  const hexChanged = options?.hexPreview !== undefined && options.hexPreview !== colorway.hexPreview;
  if (!refChanged && !systemChanged && !hexChanged) return colorway;

  const value = (reference.value ?? '').trim();
  const inferredSystem: ColorwayVariant['colorStandardSystem'] = /\bTCX\b/i.test(value)
    ? 'pantone_tcx'
    : /\bTPX\b/i.test(value)
      ? 'pantone_tpx'
      : /^(?:PANTONE\s+)?(?:\d{3,4}|Black(?:\s+\d)?|White|Cool\s+Gray\s+\d{1,2}|Warm\s+Gray\s+\d{1,2}|Process\s+[A-Za-z]+)\s+C(?:\s+.+)?$/i.test(
            value,
          )
        ? 'pantone_c'
        : /^RAL\s+\d/i.test(value)
          ? 'ral'
          : /\bArchroma\b/i.test(value)
            ? 'archroma'
            : /\bCSI\b/i.test(value)
              ? 'csi'
              : undefined;

  const nextSystem = options?.colorStandardSystem ?? inferredSystem ?? colorway.colorStandardSystem;
  const nextHex = options?.hexPreview !== undefined ? options.hexPreview : colorway.hexPreview;

  return {
    ...colorway,
    pantoneOrColorRef: reference,
    colorStandardSystem: refChanged ? (options?.colorStandardSystem ?? inferredSystem) : nextSystem,
    hexPreview: nextHex,
    physicalSwatchApproved: refChanged ? false : colorway.physicalSwatchApproved,
    verificationStatus: refChanged ? 'unverified' : colorway.verificationStatus,
  };
}

// ============================================================================
// COMPLETE BILL OF MATERIALS ENGINE (Prompt 05 §§7.2 & 8)
// ============================================================================

export const BomComponentCategorySchema = z.enum([
  'shell_fabric',
  'lining_interlining',
  'rib_trim_fabric',
  'sewing_thread',
  'zipper_fastener',
  'button_snap',
  'elastic_tape',
  'drawcord_cordlock',
  'hook_and_loop',
  'webbing_buckle',
  'foam_padding',
  'eyelet_rivet',
  'hardware_trim',
  'label_packaging',
  'reinforcement_other',
  'custom_component',
]);
export type BomComponentCategory = z.infer<typeof BomComponentCategorySchema>;

export const BOM_COMPONENT_CATEGORY_LABELS: Record<BomComponentCategory, string> = {
  shell_fabric: 'Shell Fabric',
  lining_interlining: 'Lining / Interlining',
  rib_trim_fabric: 'Rib / Trim Fabric',
  sewing_thread: 'Sewing Thread',
  zipper_fastener: 'Zipper / Fastener',
  button_snap: 'Button / Snap',
  elastic_tape: 'Elastic / Tape',
  drawcord_cordlock: 'Drawcord / Cordlock',
  hook_and_loop: 'Hook and Loop',
  webbing_buckle: 'Webbing / Buckle',
  foam_padding: 'Foam / Padding',
  eyelet_rivet: 'Eyelet / Rivet',
  hardware_trim: 'Hardware / Trim',
  label_packaging: 'Label / Packaging',
  reinforcement_other: 'Reinforcement',
  custom_component: 'Other Component',
};

export const BomConsumptionUnitSchema = z.enum([
  'pcs',
  'pairs',
  'm',
  'cm',
  'mm',
  'yd',
  'in',
  'sqm',
  'sqft',
  'g',
  'kg',
  'oz',
  'cones',
  'sets',
]);
export type BomConsumptionUnit = z.infer<typeof BomConsumptionUnitSchema>;

const BomSizeVariantSpecSchema = z.object({
  sizeCode: z.string().min(1),
  quantityOverride: z.number().nullable().optional(),
  dimensionOrLengthSpec: z.string().max(100).optional(),
  partCodeOverride: z.string().max(48).optional(),
});

export const BomEntrySchema = z.object({
  id: z.string().min(1),
  partCode: z.string().min(1).max(32),
  componentCategory: BomComponentCategorySchema,
  customPartCategoryLabel: z.string().max(120).optional(),
  componentName: z.string().min(1).max(140),
  componentDescription: z.string().max(300).optional(),
  /**
   * Optional link to an authoritative `MaterialSpec` in `project.materials`.
   */
  materialId: z.string().optional(),
  placement: z.string().min(1).max(160),
  composition: TraceableStringSchema,
  constructionType: z.string().max(100).default(''),
  weightSpec: TraceableStringSchema,
  widthSpec: TraceableStringSchema,
  finishAndPerformance: z.string().max(300).default(''),
  supplierRef: z.string().max(120).default(''),
  materialCode: z.string().max(80).default(''),
  quantityPerUnit: TraceableNumberSchema.optional(),
  consumptionPerUnit: TraceableNumberSchema,
  wasteAllowancePct: TraceableNumberSchema.optional(),
  consumptionUnit: BomConsumptionUnitSchema.default('pcs'),
  applicableSizeCodes: z.array(z.string()).optional(),
  applicableColorwayIds: z.array(z.string()).optional(),
  sizeVariants: z.record(z.string(), BomSizeVariantSpecSchema).optional(),
  colorwayMappings: z.record(z.string(), z.string()).default({}),
  alternateMaterials: z.array(z.string().max(140)).optional(),
  linkedDrawingAnnotationIds: z.array(z.string()).optional(),
  supportingAssetIds: z.array(z.string()).optional(),
  verificationStatus: VerificationStatusSchema.optional(),
  notes: z.string().max(400).default(''),
});
export type BomEntry = z.infer<typeof BomEntrySchema>;

// ============================================================================
// CONSTRUCTION SPECIFICATION ENGINE (Prompt 05 §9)
// ============================================================================

export const CONSTRUCTION_TEXT_LIMITS = {
  areaOrSeam: 140,
  operationCategory: 120,
  stitchTypeIsoCode: 64,
  seamType: 100,
  description: 400,
  qualityCheckpoints: 300,
} as const;
export const CONSTRUCTION_OPERATION_CODE_LIMIT = 32;

export const ConstructionSpecSchema = z.object({
  id: z.string().min(1),
  sequenceNumber: z.number().int().min(1).optional(),
  operationCode: z.string().min(1).max(CONSTRUCTION_OPERATION_CODE_LIMIT),
  areaOrSeam: z.string().min(1).max(CONSTRUCTION_TEXT_LIMITS.areaOrSeam),
  operationCategory: z.string().max(CONSTRUCTION_TEXT_LIMITS.operationCategory).optional(),
  description: z.string().max(CONSTRUCTION_TEXT_LIMITS.description).optional(),
  componentRefs: z.array(z.string()).optional(),
  stitchTypeIsoCode: z.string().max(CONSTRUCTION_TEXT_LIMITS.stitchTypeIsoCode).default(''),
  seamType: z.string().max(CONSTRUCTION_TEXT_LIMITS.seamType).default(''),
  iso4915Verified: z.boolean().optional(),
  iso4916Verified: z.boolean().optional(),
  threadSpec: z.string().max(160).optional(),
  stitchesPerInchOrCm: TraceableStringSchema,
  seamAllowance: TraceableStringSchema,
  edgeFinish: z.string().max(140).default(''),
  machineOrProcessNotes: z.string().max(300).optional(),
  reinforcementDetail: z.string().max(240).default(''),
  assemblySequenceNote: z.string().max(300).optional(),
  qualityCheckpoints: z.string().max(CONSTRUCTION_TEXT_LIMITS.qualityCheckpoints).optional(),
  workmanshipNote: z.string().max(500).default(''),
  standardReferenceNote: z.string().max(240).default(''),
  customOperationFields: z.record(z.string(), z.string()).optional(),
  linkedDrawingIds: z.array(z.string()).optional(),
  linkedAnnotationIds: z.array(z.string()).optional(),
  supportingAssetIds: z.array(z.string()).optional(),
  verificationStatus: VerificationStatusSchema.optional(),
});
export type ConstructionSpec = z.infer<typeof ConstructionSpecSchema>;

// ============================================================================
// ARTWORK, EMBELLISHMENT & PLACEMENT SPECIFICATIONS (Prompt 05 §11)
// ============================================================================

export const DecorationMethodSchema = z.enum([
  'screen_print',
  'heat_transfer',
  'embroidery',
  'sublimation',
  'silicon_print',
  'woven_patch',
  'patch',
  'applique',
  'reflective_transfer',
  'deboss_emboss',
  'other',
]);
export type DecorationMethod = z.infer<typeof DecorationMethodSchema>;

const DecorationColorwayInkMappingSchema = z.object({
  colorwayId: z.string().min(1),
  inkColors: z.array(z.string().max(80)).default([]),
  note: z.string().max(240).default(''),
});
export type DecorationColorwayInkMapping = z.infer<typeof DecorationColorwayInkMappingSchema>;

export const DecorationSpecSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1).max(32),
  name: z.string().min(1).max(120),
  description: z.string().max(300).optional(),
  method: DecorationMethodSchema,
  customMethodLabel: z.string().max(120).optional(),
  placement: z.string().max(160),
  orientation: z.string().max(100).optional(),
  widthSpec: TraceableNumberSchema.optional(),
  heightSpec: TraceableNumberSchema.optional(),
  dimensionUnit: MeasurementUnitSchema.optional(),
  dimensionsSpec: TraceableStringSchema,
  placementReferencePoint: z.string().max(160).optional(),
  positioningMeasurements: TraceableStringSchema.optional(),
  /**
   * Prompt 05 §11: Distinguish visual placement preview from manufacturing-approved position.
   */
  isPositionManufacturingApproved: z.boolean().optional(),
  artworkColors: z.array(z.string().max(80)).optional(),
  applicableColorwayIds: z.array(z.string()).optional(),
  applicableSizeCodes: z.array(z.string()).optional(),
  colorwayInkMappings: z.array(DecorationColorwayInkMappingSchema).optional(),
  colorwayNote: z.string().max(240).default(''),
  productionNotes: z.string().max(400).default(''),
  artworkAssetId: z.string().optional(),
  supportingAssetIds: z.array(z.string()).optional(),
  linkedDrawingAnnotationIds: z.array(z.string()).optional(),
  verificationStatus: VerificationStatusSchema.optional(),
});
export type DecorationSpec = z.infer<typeof DecorationSpecSchema>;

// ============================================================================
// LABELING, CARE & PACKAGING SPECIFICATIONS (Prompt 05 §§12 & 13)
// ============================================================================

export const LabelPackagingSpecSchema = z.object({
  id: z.string().min(1),
  type: z.enum([
    'main_brand_label',
    'size_label',
    'care_content_label',
    'composition_label',
    'country_of_origin_label',
    'hangtag',
    'polybag',
    'carton_packing',
    'regional_compliance',
    'custom_label',
  ]),
  customLabelTypeLabel: z.string().max(120).optional(),
  labelMaterial: z.string().max(160).optional(),
  placement: z.string().max(160),
  attachmentMethod: z.string().max(160).default(''),
  careOrContentText: z.string().max(500).default(''),
  countryOfOriginText: z.string().max(100).optional(),
  iso3758ReferenceNote: z.string().max(240).optional(),
  languagesRequired: z.array(z.string().max(48)).optional(),
  regionalRequirements: z.array(z.string().max(80)).optional(),
  legalComplianceVerifiedByExpert: z.boolean().optional(),
  dimensionsSpec: TraceableStringSchema,
  artworkAssetId: z.string().optional(),
  supportingAssetIds: z.array(z.string()).optional(),
  verificationStatus: VerificationStatusSchema.optional(),
  notes: z.string().max(400).default(''),
});
export type LabelPackagingSpec = z.infer<typeof LabelPackagingSpecSchema>;

export const PackagingConfigurationSchema = z.object({
  applicabilityMode: z
    .enum(['apparel_folded', 'apparel_hanging', 'headwear_structured', 'bag_accessory', 'custom', 'not_applicable'])
    .default('apparel_folded'),
  customPackingStyleLabel: z.string().max(120).optional(),
  foldingInstructions: TraceableStringSchema,
  individualPackagingMaterial: TraceableStringSchema,
  polybagDimensionsAndWarning: TraceableStringSchema,
  insertsAndTissueSpec: z.string().max(300).default(''),
  hangtagAndStickerSpec: z.string().max(300).default(''),
  sizeIdentificationStickerSpec: z.string().max(200).default(''),
  barcodeOrCustomerRefFormat: z.string().max(160).default(''),
  masterCartonDimensionsSpec: TraceableStringSchema,
  unitsPerCarton: TraceableNumberSchema,
  assortmentRatioSpec: z.string().max(240).default(''),
  handlingAndMoistureInstructions: z.string().max(300).default(''),
  packingNotes: z.string().max(500).default(''),
  variantPackagingOverrides: z.record(z.string(), z.string()).default({}),
  supportingAssetIds: z.array(z.string()).default([]),
  linkedDrawingIds: z.array(z.string()).default([]),
  verificationStatus: VerificationStatusSchema.default('unverified'),
});
export type PackagingConfiguration = z.infer<typeof PackagingConfigurationSchema>;

// ============================================================================
// QUALITY & TEST REQUIREMENTS MODULE (Prompt 05 §14)
// ============================================================================

export const QualityRequirementCategorySchema = z.enum([
  'dimensional_inspection',
  'tolerance_checks',
  'seam_strength',
  'stitch_quality',
  'fabric_performance',
  'colorfastness',
  'shrinkage',
  'print_durability',
  'artwork_placement',
  'label_accuracy',
  'component_attachment',
  'packaging_inspection',
  'visual_workmanship',
]);
export type QualityRequirementCategory = z.infer<typeof QualityRequirementCategorySchema>;

const QualityReviewDecisionSchema = z.enum([
  'pending',
  'accepted_verified',
  'conditional_waiver',
  'rejected',
  'not_applicable',
]);
export type QualityReviewDecision = z.infer<typeof QualityReviewDecisionSchema>;

/**
 * Prompt 05 §14: Structured quality-requirements module distinguishing:
 * 1. Required specification (`requiredSpecification`)
 * 2. Planned test (`plannedTest`)
 * 3. Test method (`testMethodStandard`)
 * 4. Acceptance criteria (`acceptanceCriteria`)
 * 5. Actual result (`actualResult`)
 * 6. Supporting evidence (`supportingEvidenceNote` / `supportingEvidenceAssetIds`)
 * 7. Review decision (`reviewDecision`)
 */
export const QualityTestRequirementSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1).max(32),
  category: QualityRequirementCategorySchema,
  requiredSpecification: z.string().max(300),
  plannedTest: z.string().max(240).default(''),
  /**
   * Example reference where properly justified: `ISO 13935-2:2026` (seam tensile grab method
   * for applicable woven/knit seam constructions — never universally assumed across all products).
   */
  testMethodStandard: z.string().max(160).default(''),
  standardApplicabilityJustification: z.string().max(300).default(''),
  acceptanceCriteria: TraceableStringSchema,
  actualResult: TraceableStringSchema,
  supportingEvidenceNote: z.string().max(300).default(''),
  supportingEvidenceAssetIds: z.array(z.string()).default([]),
  reviewDecision: QualityReviewDecisionSchema.default('pending'),
  linkedEntitySection: z
    .enum(['measurements', 'materials', 'bom', 'construction', 'colorways', 'artwork', 'labels_packaging', 'none'])
    .default('none'),
  linkedEntityId: z.string().optional(),
  notes: z.string().max(400).default(''),
});
export type QualityTestRequirement = z.infer<typeof QualityTestRequirementSchema>;

// ============================================================================
// 2D TECHNICAL DRAWING & VECTOR CAD SCHEMAS (Milestone 4 — Preserved)
// ============================================================================

const VectorAnchorPointSchema = z.object({
  id: z.string().min(1),
  x: z.number(),
  y: z.number(),
  handleInX: z.number().optional(),
  handleInY: z.number().optional(),
  handleOutX: z.number().optional(),
  handleOutY: z.number().optional(),
  pointType: z.enum(['corner', 'smooth', 'symmetric']).default('corner'),
});
export type VectorAnchorPoint = z.infer<typeof VectorAnchorPointSchema>;

const SeamStitchStyleSchema = z.enum([
  'solid_contour',
  'single_needle_topstitch',
  'double_needle_coverstitch',
  'flatlock_seam',
  'overlock_edge',
  'bartack_reinforcement',
  'zipper_teeth',
  'rib_knit_texture',
  'grainline_arrow',
  'construction_guide',
]);
export type SeamStitchStyle = z.infer<typeof SeamStitchStyleSchema>;

const VectorObjectKindSchema = z.enum([
  'rect',
  'ellipse',
  'line',
  'polygon',
  'path',
  'bezier_path',
  'text',
  'garment_component',
  'group',
]);
export type VectorObjectKind = z.infer<typeof VectorObjectKindSchema>;

const DrawingVectorObjectSchema = z.object({
  id: z.string().min(1),
  layerId: z.string().min(1).default('lyr_silhouette'),
  name: z.string().min(1).max(140),
  kind: VectorObjectKindSchema,
  x: z.number().default(0),
  y: z.number().default(0),
  width: z.number().default(100),
  height: z.number().default(100),
  x2: z.number().optional(),
  y2: z.number().optional(),
  rotation: z.number().default(0),
  scaleX: z.number().default(1),
  scaleY: z.number().default(1),
  flipX: z.boolean().default(false),
  flipY: z.boolean().default(false),
  radius: z.number().min(0).default(0),
  sides: z.number().int().min(3).max(24).default(6),
  points: z.array(VectorAnchorPointSchema).default([]),
  closed: z.boolean().default(false),
  svgPathD: z.string().optional(),
  strokeColor: z.string().default('#1C1917'),
  strokeWidth: z.number().min(0).max(40).default(2.5),
  seamStyle: SeamStitchStyleSchema.default('solid_contour'),
  fillColor: z.string().default('none'),
  opacity: z.number().min(0).max(1).default(1),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  groupId: z.string().optional(),
  childIds: z.array(z.string()).default([]),
  componentKey: z.string().optional(),
  textValue: z.string().max(400).optional(),
  fontSize: z.number().min(6).max(120).optional(),
  linkedPomId: z.string().optional(),
  linkedBomId: z.string().optional(),
  linkedConstructionId: z.string().optional(),
});
export type DrawingVectorObject = z.infer<typeof DrawingVectorObjectSchema>;

const DrawingLayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(100),
  role: z
    .enum(['silhouette_contour', 'seams_stitching', 'trims_hardware', 'callouts_dimensions', 'custom'])
    .default('custom'),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  opacity: z.number().min(0).max(1).default(1),
  order: z.number().int().min(0).default(0),
});
export type DrawingLayer = z.infer<typeof DrawingLayerSchema>;

const DrawingArtboardConfigSchema = z.object({
  width: z.number().int().min(200).max(4000).default(1000),
  height: z.number().int().min(200).max(4000).default(620),
  units: z.enum(['px', 'mm', 'cm', 'in']).default('px'),
  gridSize: z.number().min(2).max(200).default(20),
  showGrid: z.boolean().default(true),
  snapToGrid: z.boolean().default(true),
  showCenterGuide: z.boolean().default(true),
  illustrativeDisclaimer: z
    .string()
    .default('Illustrative 2D Technical Flat — Visual canvas coordinates are not graded production patterns.'),
});

const DrawingAnnotationKindSchema = z.enum([
  'callout_pom',
  'callout_bom',
  'callout_construction',
  'dimension_line',
  'detail_marker',
  'text_note',
]);
export type DrawingAnnotationKind = z.infer<typeof DrawingAnnotationKindSchema>;

const DrawingLeaderStyleSchema = z.enum(['elbow_arrow', 'straight_arrow', 'double_dimension_arrow', 'pin_badge']);
export type DrawingLeaderStyle = z.infer<typeof DrawingLeaderStyleSchema>;

export const DrawingAnnotationSchema = z.object({
  id: z.string().min(1),
  viewType: z.enum(['front', 'back', 'side', 'detail', 'interior']),
  label: z.string().min(1).max(120),
  annotationKind: DrawingAnnotationKindSchema.default('callout_pom'),
  badgeNumber: z.number().int().min(1).optional(),
  leaderStyle: DrawingLeaderStyleSchema.default('elbow_arrow'),
  anchorX: z.number().min(0).max(2000),
  anchorY: z.number().min(0).max(2000),
  targetX: z.number().min(0).max(2000),
  targetY: z.number().min(0).max(2000),
  attachedObjectId: z.string().optional(),
  visualCanvasDistancePx: z.number().optional(),
  linkedPomId: z.string().optional(),
  linkedBomId: z.string().optional(),
  linkedConstructionId: z.string().optional(),
  notes: z.string().max(400).default(''),
});
export type DrawingAnnotation = z.infer<typeof DrawingAnnotationSchema>;

export const TechnicalDrawingDocSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(120),
  viewType: z.enum(['front', 'back', 'side', 'detail', 'interior']),
  engineAdapter: z
    .enum(['svg_native_v1', 'vectorcraft_wasm_planned', 'vectorcraft_wasm_v023'])
    .default('svg_native_v1'),
  engineVersion: z.string().default('run-cad-2.0.0+vc-0.23.0'),
  artboard: DrawingArtboardConfigSchema.default({
    width: 1000,
    height: 620,
    units: 'px',
    gridSize: 20,
    showGrid: true,
    snapToGrid: true,
    showCenterGuide: true,
    illustrativeDisclaimer:
      'Illustrative 2D Technical Flat — Visual canvas coordinates are not graded production patterns.',
  }),
  layers: z.array(DrawingLayerSchema).default([]),
  vectorObjects: z.array(DrawingVectorObjectSchema).default([]),
  svgPayload: z.string().default(''),
  layersCount: z.number().int().min(1).default(1),
  annotations: z.array(DrawingAnnotationSchema).default([]),
  /** Optional customer-uploaded garment photo or flat sketch rendered beneath vector pins. */
  backgroundAssetId: z.string().optional(),
  vectorcraftNativeJson: z.string().optional(),
  contentSha256: z.string().optional(),
  updatedAt: z.string(),
});
export type TechnicalDrawingDoc = z.infer<typeof TechnicalDrawingDocSchema>;

// ============================================================================
// ADVANCED CUSTOM SECTIONS & FIELDS (Prompt 05 §15)
// ============================================================================

const CustomFieldTypeSchema = z.enum([
  'text',
  'number',
  'unit_measure',
  'boolean',
  'select',
  'date',
  'file_ref',
  'table',
  'notes',
  'entity_ref',
]);

export const CustomFieldSchema = z.looseObject({
  id: z.string().min(1),
  key: z.string().min(1).max(64),
  label: z.string().min(1).max(100),
  groupName: z.string().max(80).optional(),
  fieldType: CustomFieldTypeSchema,
  value: TraceableStringSchema,
  unit: z.string().max(24).optional(),
  required: z.boolean().default(false),
  sortOrder: z.number().int().min(0).optional(),
  selectOptions: z.array(z.string().max(80)).optional(),
  tableColumns: z.array(z.string().max(80)).optional(),
  tableRows: z.array(z.record(z.string(), z.string())).optional(),
  referencedEntityType: z
    .enum(['pom', 'material', 'bom', 'construction', 'colorway', 'decoration', 'asset'])
    .optional(),
  referencedEntityId: z.string().optional(),
});
export type CustomField = z.infer<typeof CustomFieldSchema>;
export { IMPORTED_EXTRA_FIELDS_SECTION_ID } from './projectHelpers';

export const CustomSectionSchema = z.looseObject({
  id: z.string().min(1),
  title: z.string().min(1).max(100),
  description: z.string().max(300).optional(),
  sortOrder: z.number().int().min(0).optional(),
  fields: z.array(CustomFieldSchema).default([]),
});
export type CustomSection = z.infer<typeof CustomSectionSchema>;

// ============================================================================
// PRODUCT IDENTITY & PRODUCT STRUCTURE (Prompt 05 §4)
// ============================================================================

export const StyleIdentificationSchema = z.object({
  styleCode: z.string().min(1, 'Style code is required').max(48),
  styleName: z.string().min(1, 'Project / Style name is required').max(140),
  seasonOrCollection: z.string().max(64).default(''),
  customerReference: z.string().max(80).default(''),
  categoryId: ProductCategoryIdSchema,
  productSubcategory: z.string().max(100).optional(),
  customCategoryName: z.string().max(80).optional(),
  productSummary: z.string().max(1000).default(''),
  intendedUse: z.string().max(400).optional(),
  fitDescription: z.string().max(400).optional(),
  silhouetteDescription: z.string().max(400).optional(),
  productVersion: z.string().max(32).optional(),
  targetGenderOrFit: z
    .enum(['unisex', 'mens', 'womens', 'youth', 'accessory_one_size', 'not_applicable', 'custom'])
    .default('unisex'),
  customFitLabel: z.string().max(120).optional(),
  countryOfOriginTarget: z.string().max(64).default(''),
  referenceImageAssetIds: z.array(z.string()).optional(),
  technicalNotes: z.string().max(1000).optional(),
  externalReferenceUrls: z.array(z.string().max(300)).optional(),
  customMetadata: z.record(z.string(), z.string()).optional(),
});

const ProjectOrganizationMetaSchema = z.object({
  folder: z.string().min(1).max(64).default('General Development'),
  collectionName: z.string().max(64).default(''),
  tags: z.array(z.string().min(1).max(32)).max(15).default([]),
  isFavorite: z.boolean().default(false),
});

const StaffReviewFeedbackSchema = z.object({
  id: z.string().min(1),
  submissionId: z.string().min(1),
  projectRevision: z.number().int().min(1),
  reviewerUserId: z.string().min(1),
  reviewerName: z.string().min(1),
  decision: z.enum(['accepted', 'revision_requested', 'comment_only']),
  summaryNotes: z.string().min(1).max(2000),
  createdAt: z.string(),
});

const SubmissionSnapshotRecordSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  submittedRevision: z.number().int().min(1),
  submittedByUserId: z.string().min(1),
  submittedByName: z.string().min(1),
  submittedAt: z.string(),
  customerNotes: z.string().max(1000).default(''),
  reviewStatus: z.enum(['pending_staff_review', 'accepted', 'revision_requested']).default('pending_staff_review'),
  immutablePayloadJson: z.string().min(2),
  feedbackEntries: z.array(StaffReviewFeedbackSchema).default([]),
});
export type SubmissionSnapshotRecord = z.infer<typeof SubmissionSnapshotRecordSchema>;

export const SubmissionSnapshotSummarySchema = SubmissionSnapshotRecordSchema.omit({
  immutablePayloadJson: true,
});
export type SubmissionSnapshotSummary = z.infer<typeof SubmissionSnapshotSummarySchema>;

export const SectionApplicabilityLevelSchema = z.enum([
  'required',
  'optional',
  'conditionally_required',
  'not_applicable',
]);
export type SectionApplicabilityLevel = z.infer<typeof SectionApplicabilityLevelSchema>;

const ProjectTemplateProvenanceSchema = z.object({
  templateId: z.string().min(1),
  templateName: z.string().min(1),
  templateVersion: z.number().int().min(1),
  templateVersionLabel: z.string().min(1),
  productFamily: z.string().min(1),
  productType: z.string().min(1),
  productSubtype: z.string().default(''),
  includedComponentBlockIds: z.array(z.string()).default([]),
  excludedSectionIds: z.array(z.string()).default([]),
  instantiatedAt: z.string(),
  instantiatedByUserId: z.string(),
  templateOriginType: z.enum(['builtin_system_template', 'staff_master_template', 'custom_product_blank']),
});

const OrderQuantitiesSchema = z.object({
  byColorwaySize: z.record(z.string(), z.record(z.string(), z.number().int().min(0))).default({}),
  targetTotalUnits: z.number().int().min(0).optional(),
  notes: z.string().max(400).optional(),
});
export type OrderQuantities = z.infer<typeof OrderQuantitiesSchema>;

export const TechPackProjectSchema = z.object({
  id: z.string().min(1),
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  organizationId: z.string().min(1),
  ownerUserId: z.string().min(1),
  lifecycleState: ProjectLifecycleStateSchema,
  previousLifecycleState: ProjectLifecycleStateSchema.optional(),
  editingMode: EditingModeSchema.default('guided'),
  revisionNumber: z.number().int().min(1),
  revisionLabel: z.string().min(1).max(32).default('Rev 1.0'),
  revisionNotes: z.string().max(500).default('Initial project specification created.'),
  style: StyleIdentificationSchema,
  organization: ProjectOrganizationMetaSchema,
  baseMeasurementUnit: MeasurementUnitSchema.default('cm'),
  sizeSystem: SizeSystemSchema,
  colorways: z.array(ColorwayVariantSchema).default([]),
  orderQuantities: OrderQuantitiesSchema.optional(),
  materials: z.array(MaterialSpecSchema).optional(),
  pointsOfMeasure: z.array(PointOfMeasureSchema).default([]),
  bomEntries: z.array(BomEntrySchema).default([]),
  constructionSpecs: z.array(ConstructionSpecSchema).default([]),
  decorationSpecs: z.array(DecorationSpecSchema).default([]),
  labelPackagingSpecs: z.array(LabelPackagingSpecSchema).default([]),
  packagingConfig: PackagingConfigurationSchema.optional(),
  qualityRequirements: z.array(QualityTestRequirementSchema).optional(),
  drawings: z.array(TechnicalDrawingDocSchema).default([]),
  customSections: z.array(CustomSectionSchema).default([]),
  /** Sample rounds and fit sessions (gap list item 1). */
  sampleRounds: z.array(SampleRoundSchema).optional(),
  /** Target markets, garment weights, production batches and other market data (gap list items 2, 5). */
  compliance: ComplianceProfileSchema.optional(),
  /** Comments from factories (gap list item 9). */
  factoryComments: z.array(FactoryCommentSchema).optional(),
  /** Factory workspaces allowed to read the submitted pack once hosting exists; set by staff only. */
  sharedWithFactoryOrganizationIds: z.array(z.string().max(80)).optional(),
  /** CLO, Browzwear and Style3D files for this style, recorded as links (gap list item 18). */
  threeDLinks: z.array(ThreeDLinkSchema).max(40).optional(),
  sourceTemplate: ProjectTemplateProvenanceSchema.optional(),
  sectionApplicability: z.record(z.string(), SectionApplicabilityLevelSchema).optional(),
  activeComponentBlockIds: z.array(z.string()).optional(),
  isDemoFixture: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastSavedByUserId: z.string(),
});
export type TechPackProject = z.infer<typeof TechPackProjectSchema>;

export const ProjectRevisionRecordSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  organizationId: z.string().min(1),
  revisionNumber: z.number().int().min(1),
  revisionLabel: z.string(),
  revisionNotes: z.string(),
  createdByUserId: z.string(),
  createdAt: z.string(),
  snapshotJson: z.string(),
});
export type ProjectRevisionRecord = z.infer<typeof ProjectRevisionRecordSchema>;

export const ProjectRevisionSummarySchema = ProjectRevisionRecordSchema.omit({
  snapshotJson: true,
});
export type ProjectRevisionSummary = z.infer<typeof ProjectRevisionSummarySchema>;

const AuditActionSchema = z.enum([
  'project.created',
  'project.updated',
  'project.renamed',
  'project.duplicated',
  'project.archived',
  'project.restored',
  'project.deleted_draft',
  'project.revision_saved',
  'project.revision_restored',
  'project.submitted',
  'project.reviewed',
  'project.backup_exported',
  'project.backup_imported',
  'auth.unauthorized_rejected',
  'auth.admin_bootstrapped',
  'auth.invitation_created',
  'auth.invitation_accepted',
  'auth.invitation_cancelled',
  'auth.invitation_rejected',
  'auth.login_succeeded',
  'auth.login_failed',
  'auth.logout',
  'auth.session_revoked',
  'auth.password_recovery_requested',
  'auth.password_reset_completed',
  'auth.account_suspended',
  'auth.account_activated',
  'auth.role_changed',
  'auth.member_removed',
  'auth.ownership_transferred',
  'auth.self_serve_signup',
  'auth.csrf_rejected',
  'auth.rate_limited',
  'billing.checkout_started',
  'billing.portal_opened',
  'billing.webhook_processed',
  'billing.seat_limit_rejected',
  'asset.uploaded',
  'asset.downloaded',
  'asset.deleted',
  'asset.access_rejected',
  'measurement.verified',
  'measurement.verification_invalidated',
  'specification.verified',
  'specification.verification_invalidated',
  'drawing.updated',
  'drawing.exported',
  'drawing.link_resolved',
  'system.dev_backup_created',
  'template.created',
  'template.updated',
  'template.submitted_for_review',
  'template.published',
  'template.unpublished',
  'template.archived',
  'template.deprecated',
  'template.instantiated',
  'template.migrated_to_project',
  'import.asset_uploaded',
  'import.parsed',
  'import.file_parsed',
  'import.ocr_executed',
  'import.preview_generated',
  'import.committed',
  'import.rolled_back',
  'import.rejected',
  'import.mapping_profile_saved',
  'import.mapping_profile_deleted',
  'project.archive_imported',
  'pdf.exported',
  'pdf.export_failed',
  'pdf.config_saved',
  'pdf.preset_saved',
  'pdf.preset_deleted',
  'submission.created',
  'submission.idempotent_replay',
  'submission.review_started',
  'submission.reviewer_assigned',
  'submission.decision_recorded',
  'submission.feedback_created',
  'submission.feedback_customer_responded',
  'submission.feedback_reviewer_verified',
  'submission.withdrawn',
  'submission.superseded',
  'submission.archived',
  'submission.compared',
  'submission.pdf_downloaded',
  'submission.review_summary_exported',
  'submission.frozen_asset_downloaded',
  'submission.invalid_transition_rejected',
  'costing.saved',
  'factory_overlay.saved',
  'library.material_created',
  'library.material_updated',
  'library.material_archived',
  'library.colorway_created',
  'library.colorway_updated',
  'library.colorway_archived',
  'library.pom_created',
  'library.pom_updated',
  'library.pom_archived',
  'library.asset_uploaded',
  'library.asset_downloaded',
  'library.asset_deleted',
  'library.item_propagated',
  'library.materials_imported',
  'workspace.care_symbol_pack_saved',
  'workspace.care_symbol_source_changed',
  'workspace.care_symbol_pack_deleted',
  'factory.sharing_updated',
  'factory.invitation_created',
  'guest_link.created',
  'guest_link.revoked',
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const AuditEventSchema = z.object({
  id: z.string().min(1),
  timestamp: z.string(),
  actorUserId: z.string().min(1),
  actorRole: WorkspaceRoleSchema,
  organizationId: z.string().min(1),
  action: AuditActionSchema,
  targetProjectId: z.string().optional(),
  summary: z.string(),
  metadata: z.record(z.string(), z.unknown()).default({}),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const ProjectAssetCategorySchema = z.enum([
  'technical_drawing',
  'reference_image',
  'artwork_graphic',
  'pattern_cad',
  'color_swatch',
  'specification_doc',
  'other_attachment',
]);
export type ProjectAssetCategory = z.infer<typeof ProjectAssetCategorySchema>;

export const ProjectAssetRecordSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  organizationId: z.string().min(1),
  uploadedByUserId: z.string().min(1),
  uploadedByName: z.string().default(''),
  fileName: z.string().min(1).max(180),
  sanitizedName: z.string().min(1).max(180),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().min(0),
  sha256Hex: z.string().min(8),
  r2ObjectKey: z.string().min(1),
  assetCategory: ProjectAssetCategorySchema.default('other_attachment'),
  isSubmissionShared: z.boolean().default(true),
  sanitizedSvgApplied: z.boolean().default(false),
  createdAt: z.string(),
});
export type ProjectAssetRecord = z.infer<typeof ProjectAssetRecordSchema>;

export const PortableProjectArchiveSchema = z.object({
  archiveFormat: z.literal('run-apparel-techpack-archive-v1'),
  exportedAt: z.string(),
  exportedByUserId: z.string(),
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  checksumSha256Hex: z.string().min(8),
  project: TechPackProjectSchema,
  revisionHistory: z.array(ProjectRevisionRecordSchema).default([]),
  attachedAssetsManifest: z
    .array(
      ProjectAssetRecordSchema.extend({
        binaryPayloadIncludedInJson: z.boolean().default(false),
        portabilityDisclosure: z
          .string()
          .default(
            'JSON archive references binary R2/filesystem object keys; binary payloads must be exported separately unless embedded.',
          ),
      }),
    )
    .optional(),
});
export type PortableProjectArchive = z.infer<typeof PortableProjectArchiveSchema>;

export function createMissingTraceableNumber(actorId: string, nowIso = new Date().toISOString()): TraceableNumber {
  return {
    value: null,
    origin: 'missing',
    verificationStatus: 'unverified',
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

export function createUserTraceableNumber(
  value: number | null,
  actorId: string,
  nowIso = new Date().toISOString(),
): TraceableNumber {
  return {
    value,
    origin: value === null ? 'missing' : 'user_supplied',
    verificationStatus: 'unverified',
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

/**
 * Updates a numeric value while automatically invalidating any prior verification
 * if the value was materially changed (Prompt 03 §11 & Prompt 05 §17).
 */
export function updateTraceableNumberWithInvalidation(
  existing: TraceableNumber,
  newValue: number | null,
  actorId: string,
  nowIso = new Date().toISOString(),
): TraceableNumber {
  const valueChanged = existing.value !== newValue;
  const hadPriorVerification = existing.verificationStatus !== 'unverified' || Boolean(existing.verificationMeta);

  if (!valueChanged) {
    return existing;
  }

  return {
    value: newValue,
    origin: newValue === null ? 'missing' : 'user_supplied',
    verificationStatus: 'unverified',
    verifiedBy: undefined,
    verifiedAt: undefined,
    sourceNote:
      hadPriorVerification && existing.verificationStatus !== 'unverified'
        ? `Prior ${existing.verificationStatus} status invalidated by edit on ${nowIso.slice(0, 10)}`
        : existing.sourceNote,
    verificationMeta:
      hadPriorVerification && existing.verificationMeta
        ? {
            ...existing.verificationMeta,
            isFactoryApproved: false,
            invalidatedAt: nowIso,
            invalidatedBy: actorId,
            invalidationReason: `Material value change from ${existing.value ?? 'null'} to ${newValue ?? 'null'}`,
          }
        : undefined,
    calculationMeta: undefined,
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

type VerificationActor = { userId: string; displayName?: string; role: WorkspaceRole };
type VerificationOptions = {
  method: VerificationMethod;
  basis: string;
  supportingEvidenceRef?: string;
  revisionNumber: number;
  nowIso?: string;
};

function buildVerification(value: number | string, actor: VerificationActor, options: VerificationOptions) {
  const basis = options.basis.trim();
  if (basis.length < 3) {
    throw new Error('A declared verification basis or reference source (minimum 3 characters) is required.');
  }

  const isCustomer = actor.role === 'customer';
  const isFactorySample = options.method === 'factory_pp_sample';
  const isStaffReview = options.method === 'staff_technical_review';
  if (isCustomer && (isFactorySample || isStaffReview)) {
    throw new Error(
      `Role "customer" cannot record "${options.method}". Only authorized RUN APPAREL staff may record staff or factory sample approvals.`,
    );
  }

  const nowIso = options.nowIso ?? new Date().toISOString();
  const verificationStatus: VerificationStatus = isCustomer
    ? 'customer_checked'
    : isFactorySample
      ? 'factory_approved'
      : isStaffReview
        ? 'staff_reviewed'
        : 'verified';
  const sourceNote = isCustomer
    ? `Customer Check (${options.method}): ${basis} [Not Manufacturer Verified]`
    : `${
        isFactorySample ? 'Factory Sample Approved' : isStaffReview ? 'RUN Staff Reviewed' : 'RUN Staff Verified'
      } (${options.method}): ${basis}`;

  return {
    basis,
    fields: {
      verificationStatus,
      verifiedBy: actor.userId,
      verifiedAt: nowIso,
      sourceNote,
      verificationMeta: {
        verifiedBy: actor.userId,
        verifiedByName: actor.displayName,
        verifiedByRole: actor.role,
        verifiedAt: nowIso,
        verificationBasis: basis,
        verificationMethod: options.method,
        verifiedRevision: options.revisionNumber,
        verifiedValueSnapshot: value,
        supportingEvidenceRef: options.supportingEvidenceRef,
        isFactoryApproved: isFactorySample,
      },
      updatedAt: nowIso,
      updatedBy: actor.userId,
    },
  };
}

/** Records a measurement check while preserving the origin of calculated values. */
export function applyTraceableNumberVerification(
  existing: TraceableNumber,
  actor: VerificationActor,
  options: VerificationOptions,
): TraceableNumber {
  if (existing.value === null) {
    throw new Error('Cannot verify or check a missing (null) measurement value.');
  }
  const { basis, fields } = buildVerification(existing.value, actor, options);

  if (actor.role === 'customer') {
    const isSourceReferenced =
      options.method === 'sample_garment_measure' ||
      options.method === 'pattern_cad_check' ||
      options.method === 'supplier_datasheet' ||
      options.method === 'laboratory_test_report';

    return {
      ...existing,
      ...fields,
      origin:
        existing.origin === 'calculated' ? 'calculated' : isSourceReferenced ? 'reference_derived' : 'user_supplied',
      sourceNote: isSourceReferenced
        ? `Customer Source Check (${options.method}): ${basis} [Not Manufacturer Verified]`
        : `Customer Self-Check: ${basis} [Not Manufacturer Verified]`,
    };
  }

  return {
    ...existing,
    ...fields,
    origin: existing.origin === 'calculated' && !fields.verificationMeta.isFactoryApproved ? 'calculated' : 'verified',
  };
}

export function createMissingTraceableString(actorId: string, nowIso = new Date().toISOString()): TraceableString {
  return {
    value: null,
    origin: 'missing',
    verificationStatus: 'unverified',
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

export function createUserTraceableString(
  value: string | null,
  actorId: string,
  nowIso = new Date().toISOString(),
): TraceableString {
  const trimmed = value?.trim() ?? '';
  return {
    value: trimmed.length > 0 ? trimmed : null,
    origin: trimmed.length > 0 ? 'user_supplied' : 'missing',
    verificationStatus: 'unverified',
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

/**
 * Updates a string specification value while automatically invalidating any prior
 * verification if the string was materially changed (Prompt 05 §17).
 */
export function updateTraceableStringWithInvalidation(
  existing: TraceableString,
  newValue: string | null,
  actorId: string,
  nowIso = new Date().toISOString(),
): TraceableString {
  const normalizedNew = newValue?.trim() ? newValue.trim() : null;
  const valueChanged = existing.value !== normalizedNew;
  const hadPriorVerification = existing.verificationStatus !== 'unverified' || Boolean(existing.verificationMeta);

  if (!valueChanged) {
    return existing;
  }

  return {
    value: normalizedNew,
    origin: normalizedNew === null ? 'missing' : 'user_supplied',
    verificationStatus: 'unverified',
    verifiedBy: undefined,
    verifiedAt: undefined,
    sourceNote:
      hadPriorVerification && existing.verificationStatus !== 'unverified'
        ? `Prior ${existing.verificationStatus} status invalidated by edit on ${nowIso.slice(0, 10)}`
        : existing.sourceNote,
    verificationMeta:
      hadPriorVerification && existing.verificationMeta
        ? {
            ...existing.verificationMeta,
            isFactoryApproved: false,
            invalidatedAt: nowIso,
            invalidatedBy: actorId,
            invalidationReason: `Specification value changed from "${existing.value ?? 'null'}" to "${normalizedNew ?? 'null'}"`,
          }
        : undefined,
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

/** Records a check on a written specification. */
export function applyTraceableStringVerification(
  existing: TraceableString,
  actor: VerificationActor,
  options: VerificationOptions,
): TraceableString {
  if (!existing.value || existing.value.trim().length === 0) {
    throw new Error('Cannot verify or check a missing (empty) specification value.');
  }
  const { fields } = buildVerification(existing.value, actor, options);
  return {
    ...existing,
    ...fields,
    origin:
      actor.role === 'customer'
        ? options.method === 'supplier_datasheet'
          ? 'reference_derived'
          : 'user_supplied'
        : 'verified',
  };
}

/**
 * Versioned schema migration gate (Prompt 05 §22).
 * Converts older or unversioned project payloads to CURRENT_SCHEMA_VERSION safely
 * while preserving unknown custom field properties.
 */
export function migrateProjectSchema(raw: unknown): TechPackProject {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid project payload: expected an object.');
  }
  const candidate = { ...(raw as Record<string, unknown>) };
  if (!candidate.schemaVersion || candidate.schemaVersion === '0.9.0') {
    candidate.schemaVersion = CURRENT_SCHEMA_VERSION;
  }
  if (!Array.isArray(candidate.materials)) {
    candidate.materials = [];
  }
  if (!Array.isArray(candidate.qualityRequirements)) {
    candidate.qualityRequirements = [];
  }
  return TechPackProjectSchema.parse(candidate);
}
