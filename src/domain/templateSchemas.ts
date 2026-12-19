import { z } from 'zod';
import {
  BomComponentCategorySchema,
  BomConsumptionUnitSchema,
  CustomFieldSchema,
  CustomSectionSchema,
  DecorationMethodSchema,
  DimensionTypeSchema,
  MaterialTypeSchema,
  MeasurementUnitSchema,
  ProductCategoryIdSchema,
  QualityRequirementCategorySchema,
  SectionApplicabilityLevelSchema,
} from './schemas';

export const LabelTypeSchema = z.enum([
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
]);

export const PackagingApplicabilityModeSchema = z.enum([
  'apparel_folded',
  'apparel_hanging',
  'headwear_structured',
  'bag_accessory',
  'custom',
  'not_applicable',
]);

// ============================================================================
// 1. PRODUCT TAXONOMY & FAMILY CLASSIFICATIONS (Prompt 06 §§3–4)
// ============================================================================

export const TemplateProductFamilyIdSchema = z.enum([
  'tshirts_polos_knit_tops', // Group A
  'teamwear_sports_uniforms', // Group B
  'activewear_compression', // Group C
  'shorts_trousers_bottoms', // Group D
  'sweatshirts_hoodies', // Group E
  'jackets_vests_outerwear', // Group F
  'workwear_uniforms', // Group G
  'headwear', // Group H
  'bags_carrying_accessories', // Group I
  'other_apparel_sewn_accessories', // Group J
]);
export type TemplateProductFamilyId = z.infer<typeof TemplateProductFamilyIdSchema>;

export interface TemplateProductFamilyMeta {
  id: TemplateProductFamilyId;
  groupCode: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';
  code: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J';
  label: string;
  shortLabel: string;
  description: string;
  defaultCanonicalCategoryId: z.infer<typeof ProductCategoryIdSchema>;
  canonicalCategories: Array<z.infer<typeof ProductCategoryIdSchema>>;
  isApparelGarment: boolean;
}

export const TEMPLATE_PRODUCT_FAMILY_METADATA: Record<
  TemplateProductFamilyId,
  TemplateProductFamilyMeta
> = {
  tshirts_polos_knit_tops: {
    id: 'tshirts_polos_knit_tops',
    groupCode: 'A',
    code: 'A',
    label: 'A. T-Shirts, Polos & Knit Tops',
    shortLabel: 'T-Shirts & Knit Tops',
    description:
      'Crewnecks, V-necks, long-sleeve tees, sleeveless tanks, raglans, piqué polos, quarter-zips, and base-layer knit tops.',
    defaultCanonicalCategoryId: 'tshirts_polos',
    canonicalCategories: ['tshirts_polos'],
    isApparelGarment: true,
  },
  teamwear_sports_uniforms: {
    id: 'teamwear_sports_uniforms',
    groupCode: 'B',
    code: 'B',
    label: 'B. Teamwear & Sports Uniforms',
    shortLabel: 'Teamwear & Uniforms',
    description:
      'Soccer, basketball, rugby, baseball, cricket, hockey, volleyball, goalkeeper, and team uniform bottoms.',
    defaultCanonicalCategoryId: 'jerseys_uniforms',
    canonicalCategories: ['jerseys_uniforms'],
    isApparelGarment: true,
  },
  activewear_compression: {
    id: 'activewear_compression',
    groupCode: 'C',
    code: 'C',
    label: 'C. Activewear & Compression Apparel',
    shortLabel: 'Activewear & Compression',
    description:
      'Running tops, sports bras, compression shorts/tights, studio leggings, cycling bibs, and rashguards.',
    defaultCanonicalCategoryId: 'activewear_compression',
    canonicalCategories: ['activewear_compression'],
    isApparelGarment: true,
  },
  shorts_trousers_bottoms: {
    id: 'shorts_trousers_bottoms',
    groupCode: 'D',
    code: 'D',
    label: 'D. Shorts, Trousers & Lower-Body Products',
    shortLabel: 'Shorts & Trousers',
    description:
      'Running shorts, training shorts, basketball shorts, joggers, track pants, woven trousers, cargo pants, and skorts.',
    defaultCanonicalCategoryId: 'shorts_trousers_leggings',
    canonicalCategories: ['shorts_trousers_leggings', 'training_apparel'],
    isApparelGarment: true,
  },
  sweatshirts_hoodies: {
    id: 'sweatshirts_hoodies',
    groupCode: 'E',
    code: 'E',
    label: 'E. Sweatshirts, Hoodies & Fleece',
    shortLabel: 'Sweatshirts & Hoodies',
    description:
      'Pullover hoodies, full-zip hoodies, quarter-zip sweatshirts, crewnecks, grid fleece, and training pullovers.',
    defaultCanonicalCategoryId: 'hoodies_sweatshirts',
    canonicalCategories: ['hoodies_sweatshirts'],
    isApparelGarment: true,
  },
  jackets_vests_outerwear: {
    id: 'jackets_vests_outerwear',
    groupCode: 'F',
    code: 'F',
    label: 'F. Jackets, Vests & Technical Outerwear',
    shortLabel: 'Jackets & Outerwear',
    description:
      'Windbreakers, 3-layer storm shells, softshells, insulated baffle jackets, track jackets, fleeces, vests, and parkas.',
    defaultCanonicalCategoryId: 'jackets_outerwear',
    canonicalCategories: ['jackets_outerwear'],
    isApparelGarment: true,
  },
  workwear_uniforms: {
    id: 'workwear_uniforms',
    groupCode: 'G',
    code: 'G',
    label: 'G. Workwear, Medical & Service Uniforms',
    shortLabel: 'Workwear & Service',
    description:
      'Industrial work shirts, reinforced work trousers, coveralls, medical scrubs, chef jackets, aprons, and hi-vis structures.',
    defaultCanonicalCategoryId: 'jackets_outerwear',
    canonicalCategories: ['jackets_outerwear', 'shorts_trousers_leggings', 'tshirts_polos'],
    isApparelGarment: true,
  },
  headwear: {
    id: 'headwear',
    groupCode: 'H',
    code: 'H',
    label: 'H. Headwear & Caps',
    shortLabel: 'Headwear & Caps',
    description:
      'Structured 6-panel caps, unstructured dad caps, 5-panel runner caps, trucker caps, bucket hats, beanies, and visors.',
    defaultCanonicalCategoryId: 'caps_headwear',
    canonicalCategories: ['caps_headwear'],
    isApparelGarment: false,
  },
  bags_carrying_accessories: {
    id: 'bags_carrying_accessories',
    groupCode: 'I',
    code: 'I',
    label: 'I. Bags & Carrying Accessories',
    shortLabel: 'Bags & Packs',
    description:
      'Commuter backpacks, expedition duffels, gym bags, drawstring packs, canvas totes, waist packs, laptop briefs, and kit bags.',
    defaultCanonicalCategoryId: 'bags_packs',
    canonicalCategories: ['bags_packs'],
    isApparelGarment: false,
  },
  other_apparel_sewn_accessories: {
    id: 'other_apparel_sewn_accessories',
    groupCode: 'J',
    code: 'J',
    label: 'J. Other Apparel, Sewn Accessories & Custom',
    shortLabel: 'Sewn Accessories & Custom',
    description:
      'Running gloves, neck gaiters, compression arm/leg sleeves, wristbands, tech pouches, protective sleeves, and custom products.',
    defaultCanonicalCategoryId: 'sewn_accessories',
    canonicalCategories: ['sewn_accessories', 'bags_packs', 'custom_category'],
    isApparelGarment: false,
  },
};

// ============================================================================
// 2. TEMPLATE PUBLICATION, GOVERNANCE & QUALITY STATUSES (Prompt 06 §§3, 13, 19)
// ============================================================================

export const TemplatePublicationStatusSchema = z.enum([
  'draft',
  'pending_review',
  'in_review',
  'published',
  'unpublished',
  'archived',
  'deprecated',
]);
export type TemplatePublicationStatus = z.infer<typeof TemplatePublicationStatusSchema>;
export type TemplateLifecycleState = TemplatePublicationStatus;

export const TemplateOriginKindSchema = z.enum([
  'builtin_system',
  'staff_master',
]);
export type TemplateOriginKind = z.infer<typeof TemplateOriginKindSchema>;

/**
 * Prompt 06 §19: Five distinct template quality & validation pillars.
 * Never collapsed into a single "Ready" or "Verified" badge.
 */
export const TemplateQualityStatusMatrixSchema = z.object({
  schemaValidity: z.enum(['valid', 'invalid']),
  structuralCompleteness: z.enum(['complete', 'partial_draft', 'incomplete']),
  implementationCorrectness: z.enum(['verified_instantiable', 'untested', 'broken_references']),
  manufacturingContentVerification: z.enum([
    'unreviewed_system_blueprint',
    'staff_reviewed_guidance',
    'specialist_verified_guidance',
  ]),
  factoryValidationStatus: z.enum([
    'not_factory_validated',
    'sample_stage_tested',
    'factory_production_validated',
  ]),
});
export type TemplateQualityStatusMatrix = z.infer<typeof TemplateQualityStatusMatrixSchema>;

// ============================================================================
// 3. POM TEMPLATE DEFINITION LIBRARY SCHEMA (Prompt 06 §8)
// ============================================================================

export const PomTemplateDefinitionSchema = z.object({
  pomDefinitionId: z.string().min(1),
  pomCode: z.string().min(1).max(32),
  name: z.string().min(1).max(140),
  measurementInstructions: z.string().min(1).max(400),
  dimensionType: DimensionTypeSchema.default('finished_garment'),
  unitCategory: MeasurementUnitSchema.default('cm'),
  applicableFamilies: z.array(TemplateProductFamilyIdSchema).min(1),
  applicableProductTypes: z.array(z.string()).default([]),
  suggestedView: z.enum(['front', 'back', 'side', 'detail', 'interior']).default('front'),
  suggestedAnnotationCoords: z
    .object({
      anchorX: z.number(),
      anchorY: z.number(),
      targetX: z.number(),
      targetY: z.number(),
    })
    .optional(),
  applicabilityCondition: z.enum(['required', 'optional', 'component_dependent']).default('required'),
  requiredByComponentId: z.string().optional(),
  verificationRequirementNote: z
    .string()
    .default('Requires physical sample or pattern measurement verification; never auto-filled.'),
});
export type PomTemplateDefinition = z.infer<typeof PomTemplateDefinitionSchema>;

// ============================================================================
// 4. MATERIAL, BOM, CONSTRUCTION, ARTWORK, LABEL & QUALITY SLOTS (Prompt 06 §§9–11)
// ============================================================================

export const MaterialSlotTemplateSchema = z.object({
  slotId: z.string().min(1),
  materialCode: z.string().min(1).max(48),
  slotName: z.string().min(1).max(140),
  materialType: MaterialTypeSchema,
  knitOrWoven: z.enum(['knit', 'woven', 'nonwoven', 'not_applicable']).default('knit'),
  placementUsage: z.string().max(200),
  guidanceNote: z.string().max(400),
  applicability: SectionApplicabilityLevelSchema.default('required'),
});
export type MaterialSlotTemplate = z.infer<typeof MaterialSlotTemplateSchema>;

export const BomSlotTemplateSchema = z.object({
  slotId: z.string().min(1),
  partCode: z.string().min(1).max(32),
  componentCategory: BomComponentCategorySchema,
  componentName: z.string().min(1).max(140),
  placement: z.string().min(1).max(160),
  consumptionUnit: BomConsumptionUnitSchema.default('m'),
  linkedMaterialSlotCode: z.string().optional(),
  applicability: SectionApplicabilityLevelSchema.default('required'),
  guidanceNote: z.string().max(300).default(''),
});
export type BomSlotTemplate = z.infer<typeof BomSlotTemplateSchema>;

export const ConstructionBlockTemplateSchema = z.object({
  blockId: z.string().min(1),
  operationCode: z.string().min(1).max(32),
  operationCategory: z.string().min(1).max(80),
  areaOrSeam: z.string().min(1).max(140),
  descriptionGuidance: z.string().min(1).max(400),
  suggestedStitchTypeIso: z.string().max(64).default(''),
  suggestedSeamTypeIso: z.string().max(100).default(''),
  edgeFinishGuidance: z.string().max(140).default(''),
  qualityCheckpointGuidance: z.string().max(300).default(''),
  relevantBomPartCodes: z.array(z.string()).default([]),
  applicability: SectionApplicabilityLevelSchema.default('required'),
});
export type ConstructionBlockTemplate = z.infer<typeof ConstructionBlockTemplateSchema>;

export const DecorationSlotTemplateSchema = z.object({
  slotId: z.string().min(1),
  code: z.string().min(1).max(32),
  name: z.string().min(1).max(120),
  suggestedMethod: DecorationMethodSchema,
  placementGuidance: z.string().min(1).max(160),
  referenceLandmarkGuidance: z.string().max(160).default(''),
  applicability: SectionApplicabilityLevelSchema.default('optional'),
});
export type DecorationSlotTemplate = z.infer<typeof DecorationSlotTemplateSchema>;

export const LabelSlotTemplateSchema = z.object({
  slotId: z.string().min(1),
  type: LabelTypeSchema,
  placementGuidance: z.string().min(1).max(160),
  attachmentGuidance: z.string().max(160).default(''),
  iso3758GuidanceNote: z
    .string()
    .default('Care symbols per ISO 3758:2023 must be confirmed after fabric testing.'),
  applicability: SectionApplicabilityLevelSchema.default('required'),
});
export type LabelSlotTemplate = z.infer<typeof LabelSlotTemplateSchema>;

export const QualitySlotTemplateSchema = z.object({
  slotId: z.string().min(1),
  code: z.string().min(1).max(32),
  category: QualityRequirementCategorySchema,
  requiredSpecificationGuidance: z.string().min(1).max(300),
  plannedTestGuidance: z.string().max(240).default(''),
  suggestedStandardRef: z.string().max(160).default(''),
  standardJustificationNote: z.string().max(300).default(''),
  applicability: SectionApplicabilityLevelSchema.default('optional'),
});
export type QualitySlotTemplate = z.infer<typeof QualitySlotTemplateSchema>;

// ============================================================================
// 5. REUSABLE COMPONENT BLOCK LIBRARY SCHEMA (Prompt 06 §§5–6)
// ============================================================================

export const ComponentBlockCategorySchema = z.enum([
  'necklines_collars',
  'sleeves_armholes',
  'closures',
  'pockets',
  'waistbands_hems',
  'bags_accessories_hardware',
]);
export type ComponentBlockCategory = z.infer<typeof ComponentBlockCategorySchema>;

export const ReusableComponentBlockSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  category: ComponentBlockCategorySchema,
  description: z.string().min(1).max(400),
  applicableFamilies: z.array(TemplateProductFamilyIdSchema).min(1),
  mutuallyExclusiveWith: z.array(z.string()).default([]),
  requiresComponents: z.array(z.string()).default([]),
  pomDefinitionIds: z.array(z.string()).default([]),
  bomSlots: z.array(BomSlotTemplateSchema).default([]),
  constructionBlocks: z.array(ConstructionBlockTemplateSchema).default([]),
  decorationSlots: z.array(DecorationSlotTemplateSchema).default([]),
  drawingComponentKey: z.string().optional(),
  guidanceNotes: z.string().max(400).default(''),
});
export type ReusableComponentBlock = z.infer<typeof ReusableComponentBlockSchema>;

// ============================================================================
// 6. MASTER PRODUCT TEMPLATE BLUEPRINT SCHEMA (Prompt 06 §§3, 7, 12, 14)
// ============================================================================

export const SpecificationSectionKeySchema = z.enum([
  'identity',
  'size_system',
  'measurements',
  'materials',
  'bom',
  'construction',
  'colorways',
  'artwork',
  'labels_packaging',
  'quality',
  'drawings',
  'custom_sections',
]);
export type SpecificationSectionKey = z.infer<typeof SpecificationSectionKeySchema>;

export const GuidedChapterBlueprintSchema = z.object({
  chapterNumber: z.number().int().min(1).max(5),
  title: z.string().min(1).max(120),
  beginnerWhyItMatters: z.string().min(1).max(400),
  terminologyTip: z.string().min(1).max(400),
  illustrativeExampleNeverApplied: z.string().min(1).max(400),
  focusChecklist: z.array(z.string()).min(1),
});
export type GuidedChapterBlueprint = z.infer<typeof GuidedChapterBlueprintSchema>;

const RawProductTemplateBlueprintSchema = z.object({
  id: z.string().min(1),
  slug: z.string().optional(),
  version: z.number().int().min(1).default(1),
  versionNumber: z.number().int().min(1).optional(),
  versionLabel: z.string().min(1).max(32).default('1.0.0'),
  name: z.string().min(1).max(140),
  productFamily: TemplateProductFamilyIdSchema.optional(),
  familyId: TemplateProductFamilyIdSchema.optional(),
  canonicalCategoryId: ProductCategoryIdSchema,
  productType: z.string().min(1).max(100),
  productSubtype: z.string().min(1).max(100),
  productClassification: z
    .enum([
      'apparel_knit',
      'apparel_woven',
      'apparel_hybrid',
      'compression_performance',
      'outerwear_technical',
      'workwear_uniform',
      'headwear_structured',
      'headwear_soft',
      'bag_pack_softgood',
      'sewn_accessory',
      'custom_user_defined',
    ])
    .default('apparel_knit'),
  description: z.string().min(1).max(600),
  intendedUse: z.string().min(1).max(400),
  tags: z.array(z.string().min(1).max(40)).default([]),
  recommendedBaseUnit: MeasurementUnitSchema.default('cm'),
  defaultTargetFit: z
    .enum([
      'unisex',
      'mens',
      'womens',
      'youth',
      'accessory_one_size',
      'not_applicable',
      'custom',
    ])
    .default('unisex'),
  sizeScaleType: z
    .enum(['alphabetic', 'numeric', 'one_size', 'custom', 'not_applicable'])
    .default('alphabetic'),
  defaultBaseSizeCode: z.string().optional(),
  defaultSizeScale: z
    .array(
      z.object({
        code: z.string().min(1),
        label: z.string().min(1),
        isBaseSize: z.boolean(),
      })
    )
    .min(1),
  sectionApplicability: z.record(
    SpecificationSectionKeySchema,
    SectionApplicabilityLevelSchema
  ),
  defaultComponentBlockIds: z.array(z.string()).default([]),
  compatibleComponentBlockIds: z.array(z.string()).default([]),
  pomDefinitionIds: z.array(z.string()).default([]),
  materialSlots: z.array(MaterialSlotTemplateSchema).default([]),
  bomSlots: z.array(BomSlotTemplateSchema).default([]),
  constructionBlocks: z.array(ConstructionBlockTemplateSchema).default([]),
  decorationSlots: z.array(DecorationSlotTemplateSchema).default([]),
  labelSlots: z.array(LabelSlotTemplateSchema).default([]),
  packagingMode: PackagingApplicabilityModeSchema.default('apparel_folded'),
  packagingGuidance: z.string().max(300).default(''),
  qualitySlots: z.array(QualitySlotTemplateSchema).default([]),
  drawingPreset: z.object({
    hasEditableTechnicalDrawing: z.boolean().default(true),
    silhouetteVariant: z.string().default('standard'),
    supportedViews: z
      .array(z.enum(['front', 'back', 'side', 'detail', 'interior']))
      .default(['front', 'back']),
    licenseAndSourceAttribution: z
      .string()
      .default(
        'Original RUN APPAREL Studio procedural 2D vector schematic (First-Party MIT/Proprietary-Clean — zero external unlicensed geometry).'
      ),
  }),
  drawingProvenance: z
    .object({
      sourceType: z.enum(['first_party_created', 'procedural_generated']).default('first_party_created'),
      license: z.string().default('First-Party MIT/Proprietary-Clean'),
      author: z.string().default('RUN APPAREL Studio'),
    })
    .optional(),
  customSections: z.array(CustomSectionSchema).default([]),
  customFields: z.array(CustomFieldSchema).default([]),
  guidedChapters: z.array(GuidedChapterBlueprintSchema).default([]),
  terminologyGlossary: z
    .array(
      z.object({
        term: z.string().min(1),
        definition: z.string().min(1),
      })
    )
    .default([]),
  whatMustStillBeSupplied: z.array(z.string()).min(1),
  originKind: TemplateOriginKindSchema.default('builtin_system'),
  isBuiltin: z.boolean().optional(),
  ownerOrganizationId: z.string().default('org_run_apparel_internal'),
  createdByUserId: z.string().default('system_architect'),
  updatedByUserId: z.string().optional(),
  publishedByUserId: z.string().optional(),
  publicationStatus: TemplatePublicationStatusSchema.default('published'),
  lifecycleState: TemplatePublicationStatusSchema.optional(),
  isDeprecated: z.boolean().default(false),
  deprecationNote: z.string().optional(),
  supersededByTemplateId: z.string().optional(),
  qualityStatus: TemplateQualityStatusMatrixSchema,
  qualityPillars: TemplateQualityStatusMatrixSchema.optional(),
  revisionNotes: z.string().default('Initial versioned template blueprint.'),
  changeSummary: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  publishedAt: z.string().optional(),
});

export const ProductTemplateBlueprintSchema = RawProductTemplateBlueprintSchema.transform((raw) => {
  const resolvedFamily = raw.productFamily ?? raw.familyId ?? 'tshirts_polos_knit_tops';
  const resolvedVersion = raw.versionNumber ?? raw.version ?? 1;
  const resolvedLifecycle = raw.lifecycleState ?? raw.publicationStatus ?? 'published';
  const resolvedQuality = raw.qualityPillars ?? raw.qualityStatus;
  const resolvedSummary = raw.changeSummary ?? raw.revisionNotes ?? 'Initial versioned template blueprint.';
  const resolvedBaseSize =
    raw.defaultBaseSizeCode ??
    raw.defaultSizeScale.find((s) => s.isBaseSize)?.code ??
    raw.defaultSizeScale[0]?.code ??
    'M';

  return {
    ...raw,
    slug: raw.slug ?? raw.id,
    version: resolvedVersion,
    versionNumber: resolvedVersion,
    productFamily: resolvedFamily,
    familyId: resolvedFamily,
    publicationStatus: resolvedLifecycle,
    lifecycleState: resolvedLifecycle,
    isBuiltin: raw.isBuiltin ?? raw.originKind === 'builtin_system',
    updatedByUserId: raw.updatedByUserId ?? raw.createdByUserId,
    qualityStatus: resolvedQuality,
    qualityPillars: resolvedQuality,
    revisionNotes: resolvedSummary,
    changeSummary: resolvedSummary,
    defaultBaseSizeCode: resolvedBaseSize,
    drawingProvenance: raw.drawingProvenance ?? {
      sourceType: 'first_party_created' as const,
      license: 'First-Party MIT/Proprietary-Clean',
      author: 'RUN APPAREL Studio',
    },
  };
});
export type ProductTemplateBlueprint = z.output<typeof ProductTemplateBlueprintSchema>;
export type TemplateCatalogEntry = Pick<ProductTemplateBlueprint,
  'id' | 'name' | 'slug' | 'familyId' | 'productType' | 'productSubtype' | 'description' |
  'tags' | 'versionLabel' | 'lifecycleState' | 'sizeScaleType' | 'defaultBaseSizeCode'
> & { measurementCount: number; materialCount: number; defaultComponentCount: number };


export const TemplateVersionRecordSchema = z.object({
  id: z.string().min(1),
  templateId: z.string().min(1),
  version: z.number().int().min(1).optional(),
  versionNumber: z.number().int().min(1).optional(),
  versionLabel: z.string().min(1),
  publicationStatus: TemplatePublicationStatusSchema.optional(),
  lifecycleState: TemplatePublicationStatusSchema.optional(),
  changeSummary: z.string(),
  createdByUserId: z.string(),
  publishedByUserId: z.string().optional(),
  createdAt: z.string(),
  publishedAt: z.string().optional(),
  snapshotJson: z.string().optional(),
  snapshotPayload: z.any().optional(),
});
export type TemplateVersionRecord = z.infer<typeof TemplateVersionRecordSchema>;

export const TemplateVersionSnapshotSchema = z
  .object({
    id: z.string().min(1),
    templateId: z.string().min(1),
    versionNumber: z.number().int().min(1),
    versionLabel: z.string().min(1),
    lifecycleState: TemplatePublicationStatusSchema,
    changeSummary: z.string(),
    createdByUserId: z.string(),
    publishedByUserId: z.string().optional(),
    createdAt: z.string(),
    publishedAt: z.string().optional(),
    snapshotPayload: ProductTemplateBlueprintSchema,
  });
export type TemplateVersionSnapshot = z.output<typeof TemplateVersionSnapshotSchema>;

export interface TemplateValidationReport {
  templateId: string;
  isValidForPublish: boolean;
  pillars: TemplateQualityStatusMatrix;
  errors: string[];
  warnings: string[];
}
