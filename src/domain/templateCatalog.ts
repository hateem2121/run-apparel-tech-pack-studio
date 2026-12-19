import {
  BomSlotTemplate,
  ConstructionBlockTemplate,
  DecorationSlotTemplate,
  GuidedChapterBlueprint,
  LabelSlotTemplate,
  MaterialSlotTemplate,
  ProductTemplateBlueprint,
  ProductTemplateBlueprintSchema,
  QualitySlotTemplate,
  SpecificationSectionKey,
  TEMPLATE_PRODUCT_FAMILY_METADATA,
  TemplateProductFamilyId,
} from './templateSchemas';
import { ProductCategoryId, SectionApplicabilityLevel } from './schemas';

const SYSTEM_TIMESTAMP = '2026-11-15T00:00:00.000Z';

const ALPHA_SIZES_UNISEX = [
  { code: 'XS', label: 'XS', isBaseSize: false },
  { code: 'S', label: 'S', isBaseSize: false },
  { code: 'M', label: 'M', isBaseSize: true },
  { code: 'L', label: 'L', isBaseSize: false },
  { code: 'XL', label: 'XL', isBaseSize: false },
  { code: 'XXL', label: '2XL', isBaseSize: false },
];

const ALPHA_SIZES_WOMENS = [
  { code: 'XXS', label: '2XS', isBaseSize: false },
  { code: 'XS', label: 'XS', isBaseSize: false },
  { code: 'S', label: 'S', isBaseSize: true },
  { code: 'M', label: 'M', isBaseSize: false },
  { code: 'L', label: 'L', isBaseSize: false },
  { code: 'XL', label: 'XL', isBaseSize: false },
];

const NUMERIC_WAIST_SIZES = [
  { code: '28', label: 'W28', isBaseSize: false },
  { code: '30', label: 'W30', isBaseSize: false },
  { code: '32', label: 'W32', isBaseSize: true },
  { code: '34', label: 'W34', isBaseSize: false },
  { code: '36', label: 'W36', isBaseSize: false },
  { code: '38', label: 'W38', isBaseSize: false },
];

const HEADWEAR_OSFA_SCALE = [
  { code: 'OSFA', label: 'One Size Fits All (Adjustable)', isBaseSize: true },
];

const HEADWEAR_DUAL_SCALE = [
  { code: 'S_M', label: 'S/M (56–58 cm)', isBaseSize: true },
  { code: 'L_XL', label: 'L/XL (59–61 cm)', isBaseSize: false },
];

const BAG_ONE_SIZE_SCALE = [
  { code: 'OS', label: 'Standard Volume / One Size', isBaseSize: true },
];

const DUAL_COMPRESSION_SCALE = [
  { code: 'S_M', label: 'S/M', isBaseSize: true },
  { code: 'L_XL', label: 'L/XL', isBaseSize: false },
];

function buildApplicability(
  overrides: Partial<Record<SpecificationSectionKey, SectionApplicabilityLevel>> = {}
): Record<SpecificationSectionKey, SectionApplicabilityLevel> {
  return {
    identity: 'required',
    size_system: 'required',
    measurements: 'required',
    materials: 'required',
    bom: 'required',
    construction: 'required',
    colorways: 'required',
    artwork: 'optional',
    labels_packaging: 'required',
    quality: 'required',
    drawings: 'required',
    custom_sections: 'optional',
    ...overrides,
  };
}

function buildGuidedChaptersForFamily(
  family: TemplateProductFamilyId,
  productName: string
): GuidedChapterBlueprint[] {
  const isBag = family === 'bags_carrying_accessories';
  const isHeadwear = family === 'headwear';
  const isAccessory = family === 'other_apparel_sewn_accessories';

  return [
    {
      chapterNumber: 1,
      title: 'Product Identity, Fit & Size Range',
      beginnerWhyItMatters: isBag
        ? `Establishes the style code, target carry capacity, and base unit for your ${productName} before factory costing.`
        : `Defines your ${productName} style code, base sample size, and size range so the pattern maker knows what sample to build first.`,
      terminologyTip: isBag
        ? 'One-Size (OS) softgoods still require a designated base sample column for dimensional tolerances.'
        : 'Base Size is the primary fit sample size (such as M or W32) before grading to smaller and larger sizes.',
      illustrativeExampleNeverApplied: isBag
        ? 'Example (illustrative only — never auto-applied): Style RUN-BAG-204, Base Size OS, Unit cm.'
        : 'Example (illustrative only — never auto-applied): Style RUN-TOP-108, Base Size M, Scale XS–2XL.',
      focusChecklist: [
        'Confirm style code, product title, and season',
        'Verify base sample size and active size scale',
        'Review section applicability for this product type',
      ],
    },
    {
      chapterNumber: 2,
      title: '2D Technical Flat & Callout Architecture',
      beginnerWhyItMatters:
        'Provides the visual schematic of front, back, and detail views so measurement arrows and seam callouts point to exact locations.',
      terminologyTip:
        'A 2D Technical Flat is an unshaded orthographic line drawing showing seams, topstitching, hardware, and proportions.',
      illustrativeExampleNeverApplied:
        'Example (illustrative only): Front & Back vector views with linked POM callouts A1–A6.',
      focusChecklist: [
        'Inspect Front and Back technical drawing views',
        'Verify active component blocks (collar, pockets, closures, straps)',
        'Check bidirectional POM and construction callout pins',
      ],
    },
    {
      chapterNumber: 3,
      title: isBag
        ? 'Dimensional Spec, Capacity & Strap Geometry'
        : isHeadwear
        ? 'Crown, Visor & Head Circumference POMs'
        : 'Points of Measure (POM) & Multi-Size Grading',
      beginnerWhyItMatters:
        'Without explicit measurement methods, tolerances, and base dimensions, factories cannot verify whether a sewn sample fits correctly.',
      terminologyTip:
        'Tolerance (+/-) is the permissible manufacturing variance during quality inspection (must be verified by your pattern technician).',
      illustrativeExampleNeverApplied:
        'Example (illustrative only — never auto-filled): Base measurement and +/- tolerance entered after pattern or sample verification.',
      focusChecklist: [
        'Supply base-size measurements for every required POM row',
        'Set explicit +/- tolerances for each POM',
        'Confirm multi-size graded values or per-step increments',
      ],
    },
    {
      chapterNumber: 4,
      title: 'Materials, Fiber Composition & Bill of Materials (BOM)',
      beginnerWhyItMatters:
        'Every fabric, trim, zipper, thread, and hardware piece must be listed with placement and colorway assignment so nothing is omitted in purchasing.',
      terminologyTip:
        'BOM (Bill of Materials) is the complete recipe of fabrics, trims, hardware, labels, and packaging required to manufacture one unit.',
      illustrativeExampleNeverApplied:
        'Example (illustrative only — never auto-filled): Shell fabric GSM, supplier reference, and fiber percentages totaling 100%.',
      focusChecklist: [
        'Specify shell, lining, and trim materials with weight and width',
        'Complete fiber composition percentages and mark complete when totaling 100%',
        'Supply BOM supplier references, consumption estimates, and colorway matrix values',
      ],
    },
    {
      chapterNumber: 5,
      title: 'Construction Seams, Labeling, Packaging & QC',
      beginnerWhyItMatters:
        'Specifies ISO 4915 stitch types, ISO 4916 seam configurations, care labeling, and quality checkpoints to prevent seam failure in wear.',
      terminologyTip:
        isBag || isAccessory
          ? 'Box-X Stitch and Bar-Tack (ISO 304) reinforce high-load strap and handle anchors.'
          : 'ISO 4915 classifies stitch formations (e.g., 301 lockstitch, 514 4-thread overlock, 406 2-needle bottom coverstitch, 607 flatlock).',
      illustrativeExampleNeverApplied:
        'Example (illustrative only — never auto-filled): Seam allowance (mm) and SPI (stitches per inch) confirmed with factory sewing line.',
      focusChecklist: [
        'Supply seam allowance and SPI for each construction operation',
        'Complete care label fiber & ISO 3758:2023 care symbol guidance',
        'Confirm quality inspection checkpoints and applicable test methods',
      ],
    },
  ];
}

type SeedMaterialRole =
  | 'shell_fabric'
  | 'trim'
  | 'mesh'
  | 'lining'
  | 'membrane_laminate'
  | 'insulation'
  | 'reinforcement'
  | 'interlining'
  | 'foam_padding';

type SeedBomCategory =
  | BomSlotTemplate['componentCategory']
  | 'seam_tape_bonding'
  | 'metal_plastic_hardware'
  | 'reflective_trim';

type SeedPackagingMode =
  | ProductTemplateBlueprint['packagingMode']
  | 'apparel_hanger'
  | 'headwear_boxed'
  | 'bag_flat_packed'
  | 'accessory_hanging_card';

interface CompactTemplateSeed {
  id: string;
  name: string;
  productFamily: TemplateProductFamilyId;
  canonicalCategoryId: ProductCategoryId;
  productType: string;
  productSubtype: string;
  productClassification: ProductTemplateBlueprint['productClassification'];
  description: string;
  intendedUse: string;
  tags: string[];
  defaultTargetFit: ProductTemplateBlueprint['defaultTargetFit'];
  sizeScaleType: ProductTemplateBlueprint['sizeScaleType'];
  defaultSizeScale: ProductTemplateBlueprint['defaultSizeScale'];
  sectionApplicabilityOverrides?: Partial<Record<SpecificationSectionKey, SectionApplicabilityLevel>>;
  defaultComponentBlockIds: string[];
  compatibleComponentBlockIds: string[];
  pomDefinitionIds: string[];
  primaryMaterialSlot: {
    code: string;
    name: string;
    type: SeedMaterialRole;
    knitOrWoven: MaterialSlotTemplate['knitOrWoven'];
    placement: string;
    guidance: string;
  };
  secondaryMaterialSlot?: {
    code: string;
    name: string;
    type: SeedMaterialRole;
    knitOrWoven: MaterialSlotTemplate['knitOrWoven'];
    placement: string;
    guidance: string;
    applicability?: SectionApplicabilityLevel;
  };
  extraMaterialSlots?: Array<{
    code: string;
    name: string;
    type: SeedMaterialRole;
    knitOrWoven: MaterialSlotTemplate['knitOrWoven'];
    placement: string;
    guidance: string;
    applicability?: SectionApplicabilityLevel;
  }>;
  extraBomSlots?: Array<{
    partCode: string;
    category: SeedBomCategory;
    name: string;
    placement: string;
    unit: BomSlotTemplate['consumptionUnit'];
    guidance: string;
  }>;
  coreConstruction: Array<{
    code: string;
    category: string;
    area: string;
    description: string;
    stitchIso: string;
    seamIso: string;
    edgeFinish: string;
    qc: string;
  }>;
  packagingMode: SeedPackagingMode;
  silhouetteVariant: string;
  supportedViews?: Array<'front' | 'back' | 'side' | 'detail' | 'interior'>;
  customSections?: ProductTemplateBlueprint['customSections'];
  customFields?: ProductTemplateBlueprint['customFields'];
}

function mapMaterialRoleToSchemaType(
  role: SeedMaterialRole,
  knitOrWoven: MaterialSlotTemplate['knitOrWoven']
): MaterialSlotTemplate['materialType'] {
  switch (role) {
    case 'trim':
      return 'rib_trim_fabric';
    case 'mesh':
      return 'mesh_netting';
    case 'lining':
      return knitOrWoven === 'knit' ? 'knit_fabric' : 'woven_fabric';
    case 'interlining':
      return 'nonwoven_interlining';
    case 'insulation':
      return 'foam_padding';
    case 'membrane_laminate':
      return 'membrane_laminate';
    case 'foam_padding':
      return 'foam_padding';
    case 'reinforcement':
      return 'woven_fabric';
    case 'shell_fabric':
    default:
      return knitOrWoven === 'woven' ? 'woven_fabric' : 'knit_fabric';
  }
}

function mapSeedBomCategory(cat: SeedBomCategory): BomSlotTemplate['componentCategory'] {
  if (cat === 'seam_tape_bonding' || cat === 'reflective_trim') {
    return 'reinforcement_other';
  }
  if (cat === 'metal_plastic_hardware') {
    return 'hardware_trim';
  }
  return cat;
}

function mapSeedPackagingMode(
  mode: SeedPackagingMode
): ProductTemplateBlueprint['packagingMode'] {
  if (mode === 'apparel_hanger') return 'apparel_hanging';
  if (mode === 'headwear_boxed') return 'headwear_structured';
  if (mode === 'bag_flat_packed' || mode === 'accessory_hanging_card') return 'bag_accessory';
  return mode;
}

function expandSeedToBlueprint(seed: CompactTemplateSeed): ProductTemplateBlueprint {
  const materialSlots: MaterialSlotTemplate[] = [
    {
      slotId: `${seed.id}_mat_primary`,
      materialCode: seed.primaryMaterialSlot.code,
      slotName: seed.primaryMaterialSlot.name,
      materialType: mapMaterialRoleToSchemaType(
        seed.primaryMaterialSlot.type,
        seed.primaryMaterialSlot.knitOrWoven
      ),
      knitOrWoven: seed.primaryMaterialSlot.knitOrWoven,
      placementUsage: seed.primaryMaterialSlot.placement,
      guidanceNote: `${seed.primaryMaterialSlot.guidance} (User must supply actual GSM/oz, width, fiber composition %, and mill reference).`,
      applicability: 'required',
    },
  ];

  if (seed.secondaryMaterialSlot) {
    materialSlots.push({
      slotId: `${seed.id}_mat_secondary`,
      materialCode: seed.secondaryMaterialSlot.code,
      slotName: seed.secondaryMaterialSlot.name,
      materialType: mapMaterialRoleToSchemaType(
        seed.secondaryMaterialSlot.type,
        seed.secondaryMaterialSlot.knitOrWoven
      ),
      knitOrWoven: seed.secondaryMaterialSlot.knitOrWoven,
      placementUsage: seed.secondaryMaterialSlot.placement,
      guidanceNote: `${seed.secondaryMaterialSlot.guidance} (User must supply actual specification values).`,
      applicability: seed.secondaryMaterialSlot.applicability ?? 'required',
    });
  }

  for (let i = 0; i < (seed.extraMaterialSlots ?? []).length; i++) {
    const extra = seed.extraMaterialSlots![i];
    materialSlots.push({
      slotId: `${seed.id}_mat_extra_${i + 1}`,
      materialCode: extra.code,
      slotName: extra.name,
      materialType: mapMaterialRoleToSchemaType(extra.type, extra.knitOrWoven),
      knitOrWoven: extra.knitOrWoven,
      placementUsage: extra.placement,
      guidanceNote: `${extra.guidance} (User must supply actual specification values).`,
      applicability: extra.applicability ?? 'optional',
    });
  }

  const bomSlots: BomSlotTemplate[] = [
    {
      slotId: `${seed.id}_bom_shell`,
      partCode: seed.primaryMaterialSlot.code,
      componentCategory: 'shell_fabric',
      componentName: seed.primaryMaterialSlot.name,
      placement: seed.primaryMaterialSlot.placement,
      consumptionUnit: 'm',
      linkedMaterialSlotCode: seed.primaryMaterialSlot.code,
      applicability: 'required',
      guidanceNote: 'Primary structural material slot. Marker consumption and wastage % must be supplied by user/factory.',
    },
  ];

  if (seed.secondaryMaterialSlot) {
    bomSlots.push({
      slotId: `${seed.id}_bom_sec`,
      partCode: seed.secondaryMaterialSlot.code,
      componentCategory:
        seed.secondaryMaterialSlot.type === 'trim'
          ? 'rib_trim_fabric'
          : seed.secondaryMaterialSlot.type === 'lining' ||
            seed.secondaryMaterialSlot.type === 'interlining' ||
            seed.secondaryMaterialSlot.type === 'insulation'
          ? 'lining_interlining'
          : seed.secondaryMaterialSlot.type === 'foam_padding'
          ? 'foam_padding'
          : 'shell_fabric',
      componentName: seed.secondaryMaterialSlot.name,
      placement: seed.secondaryMaterialSlot.placement,
      consumptionUnit: 'm',
      linkedMaterialSlotCode: seed.secondaryMaterialSlot.code,
      applicability: seed.secondaryMaterialSlot.applicability ?? 'required',
      guidanceNote: 'Secondary material/trim slot. Supply actual consumption and supplier reference.',
    });
  }

  for (let i = 0; i < (seed.extraBomSlots ?? []).length; i++) {
    const ext = seed.extraBomSlots![i];
    bomSlots.push({
      slotId: `${seed.id}_bom_ext_${i + 1}`,
      partCode: ext.partCode,
      componentCategory: mapSeedBomCategory(ext.category),
      componentName: ext.name,
      placement: ext.placement,
      consumptionUnit: ext.unit,
      applicability: 'required',
      guidanceNote: ext.guidance,
    });
  }

  // Always include sewing thread and main label + care label in BOM
  bomSlots.push(
    {
      slotId: `${seed.id}_bom_thd`,
      partCode: 'THD-CORE-01',
      componentCategory: 'sewing_thread',
      componentName: 'Core-Spun / Texturized Sewing Thread Package',
      placement: 'All structural and finishing seams',
      consumptionUnit: 'cones',
      applicability: 'required',
      guidanceNote: 'Specify ticket/tex number (e.g., Tex 27 / Tex 40 / Tex 70) and color matching rule.',
    },
    {
      slotId: `${seed.id}_bom_lbl`,
      partCode: 'LBL-SET-01',
      componentCategory: 'label_packaging',
      componentName: 'Main Brand & Care/Origin Label Set',
      placement: 'Interior label placement zone',
      consumptionUnit: 'sets',
      applicability: 'required',
      guidanceNote: 'Specify woven damask, satin care loop, or heat-transfer label construction.',
    },
    {
      slotId: `${seed.id}_bom_pkg`,
      partCode: 'PKG-UNIT-01',
      componentCategory: 'label_packaging',
      componentName: 'Individual Protective Polybag / Hangtag & Barcode Sticker',
      placement: 'Finished unit packaging',
      consumptionUnit: 'sets',
      applicability: 'required',
      guidanceNote: 'Confirm polybag dimensions, suffocation warning language, and carton pack ratio.',
    }
  );

  const constructionBlocks: ConstructionBlockTemplate[] = seed.coreConstruction.map((c, idx) => ({
    blockId: `${seed.id}_con_${idx + 1}`,
    operationCode: c.code,
    operationCategory: c.category,
    areaOrSeam: c.area,
    descriptionGuidance: c.description,
    suggestedStitchTypeIso: c.stitchIso,
    suggestedSeamTypeIso: c.seamIso,
    edgeFinishGuidance: c.edgeFinish,
    qualityCheckpointGuidance: c.qc,
    relevantBomPartCodes: [seed.primaryMaterialSlot.code, 'THD-CORE-01'],
    applicability: 'required',
  }));

  const decorationSlots: DecorationSlotTemplate[] = [
    {
      slotId: `${seed.id}_dec_primary`,
      code: 'ART-01',
      name: 'Primary Brand Mark / Graphic Placement Slot',
      suggestedMethod:
        seed.productFamily === 'headwear'
          ? 'embroidery'
          : seed.productFamily === 'teamwear_sports_uniforms'
          ? 'sublimation'
          : 'screen_print',
      placementGuidance:
        seed.productFamily === 'headwear'
          ? 'Center Front Crown Panel'
          : seed.productFamily === 'bags_carrying_accessories'
          ? 'Front Exterior Panel Center'
          : seed.productFamily === 'shorts_trousers_bottoms'
          ? 'Left Thigh Hem'
          : 'Left Chest or Center Chest',
      referenceLandmarkGuidance: 'Supply exact horizontal and vertical distance from nearest seam landmark.',
      applicability: 'optional',
    },
  ];

  const labelSlots: LabelSlotTemplate[] = [
    {
      slotId: `${seed.id}_lbl_main`,
      type: 'main_brand_label',
      placementGuidance:
        seed.productFamily === 'bags_carrying_accessories'
          ? 'Interior back wall pocket facing'
          : seed.productFamily === 'headwear'
          ? 'Interior sweatband left rear seam'
          : 'Center back neck / interior waistband below seam',
      attachmentGuidance: 'Heat-transfer, woven label, or perimeter lockstitch.',
      iso3758GuidanceNote: 'Brand, size, and country of origin must be confirmed by user.',
      applicability: 'required',
    },
    {
      slotId: `${seed.id}_lbl_care`,
      type: 'care_content_label',
      placementGuidance:
        seed.productFamily === 'bags_carrying_accessories'
          ? 'Interior side seam binding'
          : 'Left interior side seam / hip seam',
      attachmentGuidance: 'Caught in overlock/lockstitch seam.',
      iso3758GuidanceNote: 'Care symbols per ISO 3758:2023 must be confirmed after fabric testing.',
      applicability: 'required',
    },
  ];

  const qualitySlots: QualitySlotTemplate[] = [
    {
      slotId: `${seed.id}_qc_dim`,
      code: 'QC-DIM-01',
      category: 'dimensional_inspection',
      requiredSpecificationGuidance:
        'Measure base and graded sample dimensions flat and relaxed against POM table tolerances.',
      plannedTestGuidance: 'Pre-production and inline table measurement audit.',
      suggestedStandardRef: 'ISO 3759 / ASTM D3770 (where applicable)',
      standardJustificationNote: 'Standard dimensional verification workflow; user must specify pass/fail tolerances.',
      applicability: 'required',
    },
    {
      slotId: `${seed.id}_qc_seam`,
      code: 'QC-SEAM-02',
      category: 'seam_strength',
      requiredSpecificationGuidance:
        'Inspect stitch density (SPI), thread tension, bar-tack security, and absence of skipped or broken stitches.',
      plannedTestGuidance: 'Visual & tensile seam inspection at high-stress junctions.',
      suggestedStandardRef: 'ISO 4915 / ISO 4916 / ISO 13935-2:2026 (where applicable)',
      standardJustificationNote: 'User must confirm minimum seam strength force targets with lab/factory.',
      applicability: 'required',
    },
  ];

  return ProductTemplateBlueprintSchema.parse({
    id: seed.id,
    version: 1,
    versionLabel: '1.0.0',
    name: seed.name,
    productFamily: seed.productFamily,
    canonicalCategoryId: seed.canonicalCategoryId,
    productType: seed.productType,
    productSubtype: seed.productSubtype,
    productClassification: seed.productClassification,
    description: seed.description,
    intendedUse: seed.intendedUse,
    tags: seed.tags,
    recommendedBaseUnit: 'cm',
    defaultTargetFit: seed.defaultTargetFit,
    sizeScaleType: seed.sizeScaleType,
    defaultSizeScale: seed.defaultSizeScale,
    sectionApplicability: buildApplicability(seed.sectionApplicabilityOverrides),
    defaultComponentBlockIds: seed.defaultComponentBlockIds,
    compatibleComponentBlockIds: seed.compatibleComponentBlockIds,
    pomDefinitionIds: seed.pomDefinitionIds,
    materialSlots,
    bomSlots,
    constructionBlocks,
    decorationSlots,
    labelSlots,
    packagingMode: mapSeedPackagingMode(seed.packagingMode),
    packagingGuidance:
      'Confirm folding method, polybag dimensions, carton pack ratio, and barcode placement with logistics team.',
    qualitySlots,
    drawingPreset: {
      hasEditableTechnicalDrawing: true,
      silhouetteVariant: seed.silhouetteVariant,
      supportedViews: seed.supportedViews ?? ['front', 'back'],
      licenseAndSourceAttribution:
        'Original RUN APPAREL Studio procedural 2D vector schematic (First-Party MIT/Proprietary-Clean — zero external unlicensed geometry).',
    },
    customSections: seed.customSections ?? [],
    customFields: seed.customFields ?? [],
    guidedChapters: buildGuidedChaptersForFamily(seed.productFamily, seed.name),
    terminologyGlossary: [
      {
        term: 'POM (Point of Measure)',
        definition: 'Standardized anatomical or structural measurement location with start/end landmarks and tolerance.',
      },
      {
        term: 'BOM (Bill of Materials)',
        definition: 'Complete itemized list of fabrics, trims, hardware, thread, labels, and packaging.',
      },
      {
        term: 'ISO 4915 / ISO 4916',
        definition: 'International standards classifying industrial stitch formations and seam configurations.',
      },
    ],
    whatMustStillBeSupplied: [
      'Base-size measurements, +/- tolerances, and multi-size grading values for every POM row',
      'Actual material GSM/weight, width, supplier references, and verified 100% fiber composition',
      'BOM unit consumptions, wastage allowances, and per-colorway color codes',
      'Seam allowances (mm) and stitch densities (SPI) for every construction operation',
      'Care label text, ISO 3758:2023 care symbols, and factory QC sample sign-off',
    ],
    originKind: 'builtin_system',
    ownerOrganizationId: 'org_run_apparel_internal',
    createdByUserId: 'system_architect',
    publishedByUserId: 'system_architect',
    publicationStatus: 'published',
    isDeprecated: false,
    qualityStatus: {
      schemaValidity: 'valid',
      structuralCompleteness: 'complete',
      implementationCorrectness: 'verified_instantiable',
      manufacturingContentVerification: 'unreviewed_system_blueprint',
      factoryValidationStatus: 'not_factory_validated',
    },
    revisionNotes: 'Milestone 6 canonical master blueprint — zero fabricated manufacturing measurements.',
    createdAt: SYSTEM_TIMESTAMP,
    updatedAt: SYSTEM_TIMESTAMP,
    publishedAt: SYSTEM_TIMESTAMP,
  });
}

// ============================================================================
// BUILT-IN TEMPLATE SEEDS ACROSS ALL 10 PRODUCT FAMILIES (79 TEMPLATES)
// ============================================================================

const BUILTIN_TEMPLATE_SEEDS: CompactTemplateSeed[] = [
  // ==========================================================================
  // GROUP A: T-SHIRTS, POLOS & KNIT TOPS (10 Templates)
  // ==========================================================================
  {
    id: 'tpl_a01_crewneck_tshirt',
    name: 'Classic Short-Sleeve Crewneck T-Shirt',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'tshirts_polos',
    productType: 'Short-Sleeve Crewneck T-Shirt',
    productSubtype: 'Set-In Sleeve Rib-Collar Tee',
    productClassification: 'apparel_knit',
    description: 'Essential short-sleeve circular-knit crewneck T-shirt with 1x1 rib neckband, back-neck reinforcement tape, set-in sleeves, and twin-needle coverstitched hems.',
    intendedUse: 'Everyday athletic, lifestyle, and brand blank knitwear.',
    tags: ['t-shirt', 'crewneck', 'short-sleeve', 'knit', 'essential', 'cotton', 'jersey'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_set_in', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_neck_v_rib', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_front_neck_drop', 'pom_top_collar_height'],
    primaryMaterialSlot: { code: 'FAB-JRS-01', name: 'Combed Cotton / Blended Single Jersey Shell', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front, back, and short sleeves', guidance: 'Circular-knit single jersey.' },
    secondaryMaterialSlot: { code: 'RIB-NCK-01', name: '1x1 Rib Knit Collar Band', type: 'trim', knitOrWoven: 'knit', placement: 'Crewneck collar band', guidance: 'Matching 1x1 rib knit with elastane recovery.' },
    coreConstruction: [
      { code: 'CON-TOP-01', category: 'Seam Construction', area: 'Shoulder Seams with Stabilizer Tape', description: 'Join front and back shoulders with 4-thread overlock feeding clear elastic or twill tape.', stitchIso: 'ISO 514 (4-Thread Overlock)', seamIso: 'SSa-1 Superimposed Seam', edgeFinish: 'Overlocked with stabilizer tape', qc: 'Zero shoulder seam stretching on hanger.' },
      { code: 'CON-TOP-02', category: 'Seam Construction', area: 'Side & Underarm Continuous Seams', description: 'Close sleeve and body side seams in one continuous pass matching underarm junction.', stitchIso: 'ISO 514 (4-Thread Overlock)', seamIso: 'SSa-1 Superimposed Seam', edgeFinish: 'Overlocked raw edge', qc: 'Underarm cross-seam alignment within 2mm.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tshirt_crew_ss',
  },
  {
    id: 'tpl_a02_vneck_tshirt',
    name: 'Mitered V-Neck Short-Sleeve T-Shirt',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'tshirts_polos',
    productType: 'Short-Sleeve V-Neck T-Shirt',
    productSubtype: 'Mitered Rib V-Neck Tee',
    productClassification: 'apparel_knit',
    description: 'Short-sleeve jersey tee featuring a precision-mitered center-front V-neck rib band, back-neck shoulder-to-shoulder tape, and twin-needle coverstitch hems.',
    intendedUse: 'Retail casualwear, layering base tops, and athletic lifestyle tees.',
    tags: ['t-shirt', 'v-neck', 'short-sleeve', 'knit', 'mitered'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_v_rib', 'cmp_slv_set_in', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_v_rib', 'cmp_neck_crew_rib', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_front_neck_drop', 'pom_top_collar_height'],
    primaryMaterialSlot: { code: 'FAB-JRS-01', name: 'Single Jersey Knit Body Fabric', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front, back, and sleeves', guidance: 'Ringspun or modal-blend single jersey.' },
    secondaryMaterialSlot: { code: 'RIB-VNK-01', name: 'Mitered V-Neck 1x1 Rib Trim', type: 'trim', knitOrWoven: 'knit', placement: 'V-neck collar band', guidance: '1x1 rib with spandex.' },
    coreConstruction: [
      { code: 'CON-VNK-01', category: 'Collar Attachment', area: 'Center-Front V-Point Miter & Back Neck Tape', description: 'Lockstitch V-apex miter precisely at center front; overlock rib into neckline and coverstitch back neck tape.', stitchIso: 'ISO 301 + ISO 514 + ISO 406', seamIso: 'Mitered V-Inset Seam', edgeFinish: 'Taped back neck, overlocked front V', qc: 'V-point must be symmetrical and free of puckers.' },
      { code: 'CON-VNK-02', category: 'Seam Construction', area: 'Set-In Sleeves & Side Seams', description: 'Set sleeves into armholes and close continuous underarm/side seams.', stitchIso: 'ISO 514', seamIso: 'SSa-1', edgeFinish: '4-thread overlock', qc: 'Match underarm seams.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tshirt_vneck_ss',
  },
  {
    id: 'tpl_a03_longsleeve_tee',
    name: 'Long-Sleeve Rib-Cuff Crewneck Tee',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'tshirts_polos',
    productType: 'Long-Sleeve T-Shirt',
    productSubtype: 'Long-Sleeve Tee with Rib Cuffs',
    productClassification: 'apparel_knit',
    description: 'Long-sleeve knit T-shirt with double-folded 1x1 rib neckband, full-length sleeves with recovery rib wrist cuffs, and twin-needle bottom hem.',
    intendedUse: 'Transitional layering, streetwear graphics, and cool-weather training.',
    tags: ['long-sleeve', 't-shirt', 'rib-cuff', 'crewneck', 'knit'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_set_in', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_slv_thumbhole_cuff', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height'],
    primaryMaterialSlot: { code: 'FAB-JRS-LS', name: 'Midweight Single Jersey / Interlock Shell', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body and long sleeves', guidance: 'Combed cotton or cotton-poly jersey.' },
    secondaryMaterialSlot: { code: 'RIB-1X1-LS', name: '1x1 Elastane Rib for Collar & Wrist Cuffs', type: 'trim', knitOrWoven: 'knit', placement: 'Neckband and wrist cuffs', guidance: 'Matching dye-lot rib.' },
    coreConstruction: [
      { code: 'CON-LST-01', category: 'Seam Construction', area: 'Shoulder, Sleeve Set & Side Seams', description: 'Reinforce shoulders with tape; set long sleeves and close full sleeve-to-hem side seams.', stitchIso: 'ISO 514', seamIso: 'SSa-1', edgeFinish: '4-thread overlock', qc: 'Check sleeve length symmetry left vs right.' },
      { code: 'CON-LST-02', category: 'Cuff Attachment', area: 'Tubular Rib Wrist Cuffs', description: 'Attach folded rib cuffs to sleeve openings with 4-thread overlock.', stitchIso: 'ISO 514', seamIso: 'SSa-1', edgeFinish: 'Overlocked interior', qc: 'Verify wrist recovery.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tshirt_longsleeve',
  },
  {
    id: 'tpl_a04_performance_training_tee',
    name: 'Performance Moisture-Wicking Training Tee',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'training_apparel',
    productType: 'Performance Training T-Shirt',
    productSubtype: 'Forward-Shoulder Gusseted Gym Tee',
    productClassification: 'apparel_knit',
    description: 'High-output athletic training tee with rolled-forward shoulder seams, breathable underarm mesh gussets, self-fabric neckband, and side-vent drop-tail hem.',
    intendedUse: 'Gym training, cross-conditioning, and endurance workouts.',
    tags: ['training', 'performance', 'moisture-wicking', 'gusset', 'athletic-tee'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_set_in', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_neck_width'],
    primaryMaterialSlot: { code: 'FAB-PERF-01', name: 'Recycled Poly/Elastane Pinhole Mesh or Jersey', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Main body and sleeves', guidance: 'Moisture-wicking knit with anti-odor finish.' },
    secondaryMaterialSlot: { code: 'MSH-GUS-01', name: 'High-Airflow Underarm Gusset Mesh', type: 'mesh', knitOrWoven: 'knit', placement: 'Underarm mobility gusset panels', guidance: 'Open-hole breathable jacquard or eyelet mesh.' },
    coreConstruction: [
      { code: 'CON-TRN-01', category: 'Seam Construction', area: 'Rolled-Forward Shoulder & Underarm Gusset Seams', description: 'Assemble rolled-forward shoulder seams and 4-needle flatlock underarm diamond gussets for chafe-free overhead reach.', stitchIso: 'ISO 607 Flatlock / ISO 514', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Chafe-free flatlock interior', qc: 'Inspect gusset points for zero puckering.' },
      { code: 'CON-TRN-02', category: 'Hem Construction', area: 'Split Side-Vent Drop-Tail Hem', description: 'Face side-seam hem vents with twill tape and bar-tack top of side slits.', stitchIso: 'ISO 406 + ISO 304 Bar-Tack', seamIso: 'Faced Slit Vent', edgeFinish: 'Clean taped side vents', qc: 'Verify front/back drop differential.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'training_tee_gusset',
  },
  {
    id: 'tpl_a05_sleeveless_muscle_tank',
    name: 'Sleeveless Athletic Muscle Tank Top',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'training_apparel',
    productType: 'Sleeveless Tank Top',
    productSubtype: 'Bound-Armhole Muscle Tank',
    productClassification: 'apparel_knit',
    description: 'Sleeveless athletic muscle tank with dropped bound armholes, wide shoulder straps, crewneck collar binding, and twin-needle bottom sweep.',
    intendedUse: 'Strength training, basketball warm-ups, and summer running.',
    tags: ['sleeveless', 'muscle-tank', 'singlet', 'training', 'knit'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_sleeveless_bound', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_sleeveless_bound', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_strap_width', 'pom_top_armhole_straight', 'pom_top_neck_width', 'pom_top_front_neck_drop'],
    primaryMaterialSlot: { code: 'FAB-TNK-01', name: 'Lightweight Jersey or Pinhole Athletic Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front and back tank body', guidance: 'Drapey breathable single jersey.' },
    secondaryMaterialSlot: { code: 'TRM-BND-01', name: 'Self-Fabric or 1x1 Rib Neck & Armhole Binding', type: 'trim', knitOrWoven: 'knit', placement: 'Neckline and left/right armholes', guidance: 'Cut for folder binding attachment.' },
    coreConstruction: [
      { code: 'CON-TNK-01', category: 'Armhole & Neck Binding', area: 'Folder-Bound Neckline & Armholes', description: 'Apply self-fabric binding to neckline and armholes with 2-needle bottom coverstitch (ISO 406); bar-tack underarm joins.', stitchIso: 'ISO 406 + ISO 304 Bar-Tack', seamIso: 'BSa-1 Folder Binding', edgeFinish: 'Enclosed raw edges', qc: 'Armholes must lie flat without curling.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tank_sleeveless',
  },
  {
    id: 'tpl_a06_racerback_performance_tank',
    name: 'Contoured Racerback Performance Tank',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Racerback Tank Top',
    productSubtype: 'Ergonomic Y-Back Studio & Running Tank',
    productClassification: 'apparel_knit',
    description: 'Sculpted Y-back racerback tank top with scoop neckline, contoured side panels, and curved hem for full scapular freedom.',
    intendedUse: 'Running, studio training, tennis, and warm-weather athletics.',
    tags: ['racerback', 'tank', 'womens', 'running', 'studio', 'sleeveless'],
    defaultTargetFit: 'womens',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_WOMENS,
    defaultComponentBlockIds: ['cmp_slv_sleeveless_bound', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_slv_sleeveless_bound', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_strap_width', 'pom_top_armhole_straight', 'pom_top_neck_width', 'pom_top_front_neck_drop'],
    primaryMaterialSlot: { code: 'FAB-RCR-01', name: 'Peached Poly/Elastane 4-Way Stretch Jersey', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front and racerback panels', guidance: 'Soft-hand moisture-wicking stretch jersey.' },
    coreConstruction: [
      { code: 'CON-RCR-01', category: 'Armhole & Neck Binding', area: 'Scoop Neck & Racerback Armhole Binding', description: 'Bind scoop neck and deep racerback armholes using narrow folder attachment with differential feed.', stitchIso: 'ISO 406 Coverstitch', seamIso: 'BSa-1 Bound Edge', edgeFinish: 'Clean enclosed folder binding', qc: 'Check Y-back strap centering and recovery.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tank_racerback',
  },
  {
    id: 'tpl_a07_raglan_baseball_tee',
    name: 'Contrast Raglan-Sleeve Performance Top',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'tshirts_polos',
    productType: 'Raglan Sleeve Top',
    productSubtype: 'Diagonal Raglan-Seam Knit Top',
    productClassification: 'apparel_knit',
    description: 'Athletic knit top built with diagonal raglan sleeve seams from neckband to underarm for unrestricted shoulder rotation and two-tone colorblocking.',
    intendedUse: 'Team training, baseball/softball base layers, and casual sportswear.',
    tags: ['raglan', 'colorblock', 'training', 'baseball-tee', 'knit'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height'],
    primaryMaterialSlot: { code: 'FAB-RAG-01', name: 'Main Torso Knit Jersey', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front and back torso panels', guidance: 'Primary torso fabric.' },
    secondaryMaterialSlot: { code: 'FAB-RAG-02', name: 'Contrast Raglan Sleeve Knit Jersey', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Left and right raglan sleeves', guidance: 'Match shrinkage and weight to main torso fabric.' },
    coreConstruction: [
      { code: 'CON-RAG-01', category: 'Sleeve Assembly', area: 'Diagonal Front & Back Raglan Seams', description: 'Join raglan sleeves to front and back torso along diagonal seams with 4-thread overlock or flatlock.', stitchIso: 'ISO 514 / ISO 607', seamIso: 'SSa-1 / FSa-1', edgeFinish: 'Clean overlock or flatlock', qc: 'Ensure raglan seams meet neckband symmetrically.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tshirt_raglan',
  },
  {
    id: 'tpl_a08_pique_polo_shirt',
    name: 'Classic Piqué Polo Shirt with Flat-Knit Collar & Box Placket',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'tshirts_polos',
    productType: 'Polo Shirt',
    productSubtype: 'Piqué Knit Polo with 2/3-Button Placket',
    productClassification: 'apparel_knit',
    description: 'Tailored piqué polo shirt featuring a rectilinear flat-knit collar, fused 3-button box placket, ribbed sleeve welt cuffs, and reinforced side-vent drop-tail hem.',
    intendedUse: 'Golf, tennis, team travel uniforms, corporate hospitality, and retail polo programs.',
    tags: ['polo', 'pique', 'collar', 'placket', 'golf', 'uniform'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_polo_collar', 'cmp_cls_button_placket', 'cmp_slv_set_in', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_polo_collar', 'cmp_cls_button_placket', 'cmp_cls_quarter_zip', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height', 'pom_top_collar_point_length', 'pom_top_placket_length', 'pom_top_placket_width'],
    primaryMaterialSlot: { code: 'FAB-PIQ-01', name: 'Double-Piqué Knit Shell (Cotton or Poly-Performance)', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front, back, sleeves, and placket', guidance: 'Textured piqué knit.' },
    secondaryMaterialSlot: { code: 'TRM-COL-01', name: 'Flat-Knit Collar & Sleeve Cuff Welt Set', type: 'trim', knitOrWoven: 'knit', placement: 'Collar and sleeve cuffs', guidance: 'No-curl rectilinear flat-knit trim.' },
    coreConstruction: [
      { code: 'CON-POL-01', category: 'Placket & Collar', area: 'Fused Box Placket & Flat-Knit Collar Inset', description: 'Construct fused center-front box placket with reinforced lower X-box; set flat-knit collar with twill back-neck tape.', stitchIso: 'ISO 301 + ISO 304', seamIso: 'Box Placket & Taped Neck', edgeFinish: 'Clean enclosed placket base', qc: 'Placket must hang plumb with zero twisting.' },
      { code: 'CON-POL-02', category: 'Hem Construction', area: 'Twill-Taped Split Side Vents', description: 'Finish bottom hem and face side slits with herringbone twill tape and horizontal bar-tack.', stitchIso: 'ISO 406 + ISO 301 + ISO 304', seamIso: 'Taped Side Vent', edgeFinish: 'Herringbone tape facing', qc: 'Verify vent height and bar-tack security.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'polo_shirt',
  },
  {
    id: 'tpl_a09_quarter_zip_knit_top',
    name: 'Performance Quarter-Zip Stand-Collar Training Top',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'training_apparel',
    productType: 'Quarter-Zip Knit Top',
    productSubtype: 'Stand-Collar Long-Sleeve Quarter-Zip',
    productClassification: 'apparel_knit',
    description: 'Athletic long-sleeve quarter-zip training top with self-lined stand collar, zipper chin garage, articulated raglan sleeves, and optional thumbhole cuffs.',
    intendedUse: 'Running midlayer, warm-up top, and golf layering.',
    tags: ['quarter-zip', 'midlayer', 'stand-collar', 'long-sleeve', 'training'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_quarter_zip', 'cmp_slv_raglan', 'cmp_slv_thumbhole_cuff', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_quarter_zip', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_slv_thumbhole_cuff', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height', 'pom_top_placket_length'],
    primaryMaterialSlot: { code: 'FAB-QZ-01', name: 'Brushed-Back Stretch Jersey / Micro-Grid Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body, sleeves, and stand collar', guidance: '4-way stretch thermal or moisture-wicking interlock.' },
    coreConstruction: [
      { code: 'CON-QZT-01', category: 'Zipper & Collar', area: 'Quarter-Zip Placket, Stand Collar & Chin Guard', description: 'Set reverse-coil quarter zipper through stand collar top edge with folded self-fabric chin guard garage.', stitchIso: 'ISO 301 Lockstitch', seamIso: 'Faced Quarter-Zip', edgeFinish: 'Bound interior neck seam', qc: 'Verify collar top edge symmetry when zipped.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'top_quarter_zip',
  },
  {
    id: 'tpl_a10_thermal_baselayer_top',
    name: 'Next-to-Skin Thermal Base-Layer Crew Top',
    productFamily: 'tshirts_polos_knit_tops',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Base-Layer Top',
    productSubtype: 'Flatlock Seamless-Feel Thermal Crew',
    productClassification: 'compression_performance',
    description: 'Contoured cold-weather base-layer top engineered with 6-thread flatlock seams (ISO 607), underarm gussets, and low-profile collar binding for zero chafing under outer layers.',
    intendedUse: 'Alpine sports, cold-weather running, and winter field sports.',
    tags: ['baselayer', 'thermal', 'flatlock', 'merino', 'winter', 'next-to-skin'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_slv_thumbhole_cuff', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_slv_thumbhole_cuff', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width'],
    primaryMaterialSlot: { code: 'FAB-THM-01', name: 'Merino-Blend or Waffle-Grid Thermal Stretch Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Full garment body and sleeves', guidance: 'High-recovery thermal knit.' },
    coreConstruction: [
      { code: 'CON-BSL-01', category: 'Flatlock Assembly', area: 'All Structural Seams (Raglan, Side & Gusset)', description: 'Assemble all body and sleeve seams with 4-needle 6-thread flatlock (ISO 607) using soft texturized looper thread.', stitchIso: 'ISO 607 (Flatlock)', seamIso: 'FSa-1 Flat Abbreviated Seam', edgeFinish: 'Zero-bulk flatlock', qc: 'Seam elongation must match fabric stretch without thread cracking.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'baselayer_longsleeve',
  },

  // ==========================================================================
  // GROUP B: TEAMWEAR & SPORTS UNIFORMS (9 Templates)
  // ==========================================================================
  {
    id: 'tpl_b01_soccer_match_jersey',
    name: 'Pro Sublimated Football / Soccer Match Jersey',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'jerseys_uniforms',
    productType: 'Football / Soccer Match Jersey',
    productSubtype: 'Multi-Panel Sublimated Raglan Match Shirt',
    productClassification: 'apparel_knit',
    description: 'Match-grade football/soccer jersey with engineered raglan sleeves, ventilated micro-mesh back and side panels, crossover V-rib collar, and full-panel sublimation print readiness.',
    intendedUse: 'Club, federation, and academy competitive soccer/football kits.',
    tags: ['soccer', 'football', 'jersey', 'teamwear', 'sublimation', 'raglan'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    sectionApplicabilityOverrides: { artwork: 'required' },
    defaultComponentBlockIds: ['cmp_neck_v_rib', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_v_rib', 'cmp_neck_crew_rib', 'cmp_neck_polo_collar', 'cmp_cls_button_placket', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_front_neck_drop', 'pom_top_collar_height'],
    primaryMaterialSlot: { code: 'FAB-SOC-01', name: '100% Polyester Interlock / Jacquard Sublimation Base', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front torso and raglan sleeves', guidance: 'Optical white PFD (Prepared for Dye/Sublimation) polyester knit.' },
    secondaryMaterialSlot: { code: 'MSH-SOC-02', name: 'Ventilated Eyelet Mesh Back & Side Gussets', type: 'mesh', knitOrWoven: 'knit', placement: 'Back panel and side ventilation strips', guidance: 'High-wicking breathable polyester mesh.' },
    coreConstruction: [
      { code: 'CON-SOC-01', category: 'Panel Assembly', area: 'Sublimated Front, Mesh Back & Side Ventilation Panels', description: 'Match sublimated panel notches across raglan and side-mesh inserts; assemble with 4-thread overlock.', stitchIso: 'ISO 514 (4-Thread Overlock)', seamIso: 'SSa-1 Superimposed Seam', edgeFinish: 'Overlocked interior', qc: 'Verify sublimation graphic continuity across seams and zero heat-press ghosting.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jersey_soccer_raglan',
  },
  {
    id: 'tpl_b02_basketball_tank_jersey',
    name: 'Pro Court Basketball Sleeveless Jersey',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'jerseys_uniforms',
    productType: 'Basketball Jersey',
    productSubtype: 'Striped Rib-Trim Sleeveless Court Singlet',
    productClassification: 'apparel_knit',
    description: 'Sleeveless basketball uniform jersey featuring yarn-dyed 1x1 rib neck and armhole trim, breathable pinhole mesh body, and side-slit split hem.',
    intendedUse: 'Competitive basketball leagues, tournaments, and reversible/court uniforms.',
    tags: ['basketball', 'jersey', 'singlet', 'mesh', 'teamwear', 'sleeveless'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_v_rib', 'cmp_slv_sleeveless_bound', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_v_rib', 'cmp_neck_crew_rib', 'cmp_slv_sleeveless_bound', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_strap_width', 'pom_top_armhole_straight', 'pom_top_neck_width', 'pom_top_front_neck_drop'],
    primaryMaterialSlot: { code: 'MSH-BB-01', name: 'Dazzle / Pinhole Warp-Knit Basketball Mesh', type: 'mesh', knitOrWoven: 'knit', placement: 'Front and back jersey panels', guidance: 'Snag-resistant athletic polyester mesh.' },
    secondaryMaterialSlot: { code: 'RIB-BB-02', name: 'Yarn-Dyed Striped 1x1 Flat-Knit Neck & Armhole Trim', type: 'trim', knitOrWoven: 'knit', placement: 'Neckline and armhole bands', guidance: 'Heavyweight striped rib trim.' },
    coreConstruction: [
      { code: 'CON-BBJ-01', category: 'Trim Application', area: 'Ribbed Neckband & Deep Basketball Armholes', description: 'Set striped flat-knit rib into neckline and armholes; straddle coverstitch interior seam allowance.', stitchIso: 'ISO 514 + ISO 406', seamIso: 'SSa-1 with Coverstitch', edgeFinish: 'Taped back neck, flat coverstitched armholes', qc: 'Stripe alignment at shoulder and V-point.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jersey_basketball',
  },
  {
    id: 'tpl_b03_rugby_contact_jersey',
    name: 'Heavyweight Reinforced Contact Rugby Jersey',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'jerseys_uniforms',
    productType: 'Rugby Match Jersey',
    productSubtype: 'Reinforced-Seam Contact Rugby Shirt',
    productClassification: 'apparel_knit',
    description: 'High-tensile contact rugby jersey with reinforced collar stand, bar-tacked chest placket, trapezius shoulder yoke panels, and lockstitched + coverstitched high-grab seams.',
    intendedUse: 'Rugby Union, Rugby League, and contact team sports.',
    tags: ['rugby', 'jersey', 'contact-sport', 'reinforced', 'teamwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_polo_collar', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_polo_collar', 'cmp_neck_v_rib', 'cmp_cls_button_placket', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height'],
    primaryMaterialSlot: { code: 'FAB-RUG-01', name: 'Heavyweight High-Tenacity Polyester Piqué / Warp Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Torso, yoke, and sleeves', guidance: 'High burst-strength warp-knit or double-knit.' },
    coreConstruction: [
      { code: 'CON-RUG-01', category: 'High-Strength Seams', area: 'Shoulder Yoke, Raglan & Side Grab Seams', description: 'Sew all structural seams with 4-thread overlock reinforced with twin-needle lockstitch/coverstitch and bar-tacks at collar and underarm junctions.', stitchIso: 'ISO 514 + ISO 406 + ISO 304 Bar-Tack', seamIso: 'Reinforced Safety Seam', edgeFinish: 'Taped and bar-tacked stress points', qc: 'Seam tensile grab test per rugby contact specification.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jersey_rugby',
  },
  {
    id: 'tpl_b04_baseball_button_jersey',
    name: 'Full-Button Front Baseball Jersey',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'jerseys_uniforms',
    productType: 'Baseball Jersey',
    productSubtype: 'Full-Button Piping Baseball Top',
    productClassification: 'apparel_knit',
    description: 'Traditional full-button front baseball jersey with curved V-neck braid piping, raglan sleeves, and contoured shirt-tail bottom hem.',
    intendedUse: 'Baseball and fastpitch softball diamond uniforms.',
    tags: ['baseball', 'softball', 'button-front', 'jersey', 'piping', 'teamwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_cls_button_placket', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_cls_button_placket', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_front_neck_drop', 'pom_top_placket_width'],
    primaryMaterialSlot: { code: 'FAB-BSB-01', name: 'Textured Double-Knit / Pinhole Mock-Mesh Polyester', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Left/right fronts, back, and sleeves', guidance: 'Mid-to-heavyweight baseball double-knit.' },
    coreConstruction: [
      { code: 'CON-BSB-01', category: 'Placket & Piping', area: 'Full-Front Button Placket & Soutache Piping', description: 'Fuse center-front button plackets; apply 3mm soutache braid piping along neck and placket edge; space 6 buttons leaving chest lettering zone clear.', stitchIso: 'ISO 301 + ISO 304', seamIso: 'Fused Full Front Placket', edgeFinish: 'Clean turned placket facing', qc: 'Confirm button spacing leaves clean gap for across-chest team Tackle-Twill/print.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jersey_baseball',
  },
  {
    id: 'tpl_b05_cricket_match_shirt',
    name: 'Ventilated Cricket Match Polo Shirt',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'jerseys_uniforms',
    productType: 'Cricket Shirt',
    productSubtype: 'Stand/Turn-Down Collar Cricket Match Top',
    productClassification: 'apparel_knit',
    description: 'Cricket match shirt (Test whites or ODI/T20 sublimated) with sun-protective collar, chest placket, and full-length underarm-to-hem ventilation mesh panels.',
    intendedUse: 'First-class, club, and limited-overs cricket uniforms.',
    tags: ['cricket', 'polo', 'teamwear', 'ventilated', 'uniform'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_polo_collar', 'cmp_cls_button_placket', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_polo_collar', 'cmp_cls_button_placket', 'cmp_cls_quarter_zip', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height', 'pom_top_placket_length'],
    primaryMaterialSlot: { code: 'FAB-CRK-01', name: 'UV-Protective Moisture-Wicking Jacquard Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Main body and sleeves', guidance: 'Breathable cricket knit.' },
    secondaryMaterialSlot: { code: 'MSH-CRK-02', name: 'Side & Underarm Cooling Mesh Gussets', type: 'mesh', knitOrWoven: 'knit', placement: 'Side body and underarm panels', guidance: 'High-airflow mesh.' },
    coreConstruction: [
      { code: 'CON-CRK-01', category: 'Panel & Placket', area: 'Side Mesh Gussets & Placket Assembly', description: 'Join side ventilation mesh panels to front/back torso and set fused chest placket.', stitchIso: 'ISO 514 + ISO 301', seamIso: 'SSa-1', edgeFinish: 'Overlocked interior', qc: 'Placket squareness and mesh seam smoothness.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'polo_shirt',
  },
  {
    id: 'tpl_b06_ice_hockey_jersey',
    name: 'Box-Cut Pro Ice Hockey Over-Pad Jersey',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'jerseys_uniforms',
    productType: 'Ice Hockey Jersey',
    productSubtype: 'Double-Shoulder Yoke & Fight-Strap Hockey Sweater',
    productClassification: 'apparel_knit',
    description: 'Oversized over-pad ice hockey jersey featuring double-layer reinforced shoulder yokes, double-layer elbows, lace-up/shield V-neck collar, and interior rear tie-down fight strap.',
    intendedUse: 'Ice hockey, inline hockey, and rink team uniforms.',
    tags: ['hockey', 'ice-hockey', 'jersey', 'yoke', 'teamwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_v_rib', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_v_rib', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_front_neck_drop'],
    primaryMaterialSlot: { code: 'FAB-HCK-01', name: 'Heavyweight Air-Knit / Snag-Resistant Hockey Polyester', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body, sleeves, double shoulder yokes, and elbow patches', guidance: 'Abrasion-resistant heavyweight warp-knit.' },
    extraBomSlots: [
      { partCode: 'STR-FGT-01', category: 'webbing_buckle', name: 'Interior Rear Tie-Down Fight Strap with Snap & Hook-and-Loop', placement: 'Interior center back lower hem', unit: 'pcs', guidance: 'Reinforced webbing strap anchored with Box-X stitch.' },
    ],
    coreConstruction: [
      { code: 'CON-HCK-01', category: 'Reinforcement Assembly', area: 'Double Shoulder Yoke, Elbow Patches & Shield V-Collar', description: 'Topstitch double-layer shoulder yokes and elbow reinforcements with twin-needle lockstitch; set pentagon shield V-neck insert.', stitchIso: 'ISO 301 Double-Needle + ISO 514', seamIso: 'LSd-2 Overlay Seam', edgeFinish: 'Overlocked and topstitched', qc: 'Check yoke symmetry and fight-strap anchor strength.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jersey_hockey',
  },
  {
    id: 'tpl_b07_volleyball_court_jersey',
    name: 'Articulated Overhead-Reach Volleyball Match Jersey',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'jerseys_uniforms',
    productType: 'Volleyball Jersey',
    productSubtype: 'High-Mobility Cap/Short-Sleeve Court Jersey',
    productClassification: 'apparel_knit',
    description: 'Stretch-knit volleyball match jersey with high-lift underarm gussets, low-friction shoulder panels, and longer back hem to stay tucked or covered during diving plays.',
    intendedUse: 'Indoor court volleyball uniforms.',
    tags: ['volleyball', 'jersey', 'court', 'stretch', 'teamwear'],
    defaultTargetFit: 'womens',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_WOMENS,
    defaultComponentBlockIds: ['cmp_neck_v_rib', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_v_rib', 'cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_slv_sleeveless_bound', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_sleeve_opening', 'pom_top_neck_width'],
    primaryMaterialSlot: { code: 'FAB-VLB-01', name: 'Polyester/Elastane 4-Way Stretch Court Interlock', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body and sleeves', guidance: 'Matte opaque stretch interlock.' },
    coreConstruction: [
      { code: 'CON-VLB-01', category: 'Seam Construction', area: 'High-Lift Underarm Gusset & Raglan Seams', description: 'Join raglan sleeves and underarm gussets with 4-thread overlock or flatlock for zero overhead restriction.', stitchIso: 'ISO 514 / ISO 607', seamIso: 'SSa-1 / FSa-1', edgeFinish: 'Stretch seam finish', qc: 'Test vertical arm extension lift.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jersey_soccer_raglan',
  },
  {
    id: 'tpl_b08_goalkeeper_padded_jersey',
    name: 'Long-Sleeve Goalkeeper Jersey with Impact Elbow Zones',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'jerseys_uniforms',
    productType: 'Goalkeeper Jersey',
    productSubtype: 'Padded-Forearm Long-Sleeve Keeper Top',
    productClassification: 'apparel_knit',
    description: 'Long-sleeve goalkeeper jersey with articulated EVA foam elbow/forearm impact pads, rib wrist cuffs, and high-visibility sublimated torso.',
    intendedUse: 'Football/soccer and futsal goalkeeper match kits.',
    tags: ['goalkeeper', 'padded', 'long-sleeve', 'soccer', 'teamwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_v_rib', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_v_rib', 'cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width'],
    primaryMaterialSlot: { code: 'FAB-GK-01', name: 'Abrasion-Resistant Interlock Sublimation Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body and sleeves', guidance: 'Turf-abrasion resistant polyester knit.' },
    extraBomSlots: [
      { partCode: 'PAD-ELB-01', category: 'foam_padding', name: 'Segmented Closed-Cell EVA Elbow Impact Pads', placement: 'Left and right outer elbow/forearm zones', unit: 'pairs', guidance: 'Articulated flex channels for elbow bend.' },
    ],
    coreConstruction: [
      { code: 'CON-GKJ-01', category: 'Pad Quilting', area: 'Articulated Elbow Foam Pad Pocket & Flex Channels', description: 'Quilt segmented EVA foam pads between outer sleeve abrasion patch and interior sleeve lining along flex lines.', stitchIso: 'ISO 301 Lockstitch', seamIso: 'Quilted Pad Pocket', edgeFinish: 'Enclosed pad edges', qc: 'Ensure pad stays centered over olecranon during elbow flexion.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tshirt_longsleeve',
  },
  {
    id: 'tpl_b09_team_uniform_match_shorts',
    name: 'Team Uniform Match Shorts with Gusset & Drawcord',
    productFamily: 'teamwear_sports_uniforms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Team Uniform Shorts',
    productSubtype: 'Gusseted Match Shorts (Pocketless Competition Spec)',
    productClassification: 'apparel_knit',
    description: 'Competition team match shorts (soccer/rugby/basketball) with multi-needle encased elastic waistband, internal drawcord, breathable crotch gusset, and pocketless safety construction.',
    intendedUse: 'On-field competition uniform bottoms matching team jerseys.',
    tags: ['team-shorts', 'match-shorts', 'soccer-shorts', 'uniform', 'bottoms'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_hem_turned_coverstitch', 'cmp_pck_side_seam', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height'],
    primaryMaterialSlot: { code: 'FAB-TMS-01', name: 'Lightweight Knit Interlock or 4-Way Stretch Woven Shell', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Left/right leg panels and gusset', guidance: 'Quick-dry match short fabric.' },
    coreConstruction: [
      { code: 'CON-TMS-01', category: 'Rise & Gusset', area: 'Reinforced Front/Back Rise & Inseam Gusset', description: 'Join front and back rises and diamond crotch gusset with 4-thread overlock + safety chainstitch for tear resistance.', stitchIso: 'ISO 514 + ISO 401', seamIso: 'SSa-2 Reinforced Rise', edgeFinish: 'Overlocked interior', qc: 'Crotch cross-seam tensile check.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'shorts_athletic',
  },

  // ==========================================================================
  // GROUP C: ACTIVEWEAR & COMPRESSION APPAREL (8 Templates)
  // ==========================================================================
  {
    id: 'tpl_c01_featherweight_running_singlet',
    name: 'Featherweight Marathon Running Singlet / Top',
    productFamily: 'activewear_compression',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Running Top',
    productSubtype: 'Bonded-Edge Featherweight Race Singlet',
    productClassification: 'compression_performance',
    description: 'Ultra-lightweight endurance running singlet with micro-perforated body, low-chafe bonded or narrow-bound armholes, reflective visibility hits, and deep side hem splits.',
    intendedUse: 'Road racing, track & field, and warm-weather marathon running.',
    tags: ['running', 'marathon', 'singlet', 'race-top', 'reflective'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_slv_sleeveless_bound', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_slv_sleeveless_bound', 'cmp_slv_set_in', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_strap_width', 'pom_top_armhole_straight', 'pom_top_neck_width', 'pom_top_front_neck_drop'],
    primaryMaterialSlot: { code: 'FAB-RUN-01', name: 'Ultra-Light Micro-Perforated Recycled Polyester Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front and back body', guidance: 'Sub-110 GSM moisture-dispersing race mesh/jersey.' },
    coreConstruction: [
      { code: 'CON-RUN-01', category: 'Low-Chafe Seams', area: 'Side Seams & Split Hem Vents', description: 'Close side seams with fine micro-overlock or ultrasonic bond; bar-tack top of 5cm side hem splits.', stitchIso: 'ISO 504 / ISO 406 + ISO 304', seamIso: 'Low-Profile Running Seam', edgeFinish: 'Chafe-free interior', qc: 'Zero rough thread ends at underarm and nipple zones.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tank_sleeveless',
  },
  {
    id: 'tpl_c02_high_impact_sports_bra',
    name: 'High-Impact Encapsulated Racerback Sports Bra',
    productFamily: 'activewear_compression',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Sports Bra / Crop Top',
    productSubtype: 'Molded/Removable-Cup Brushed Underband Sports Bra',
    productClassification: 'compression_performance',
    description: 'Supportive athletic sports bra with dual-layer front compression, power-mesh stabilizing frame, removable cup pocket openings, and brushed plush elastic chest underband.',
    intendedUse: 'Running, HIIT, studio conditioning, and court sports.',
    tags: ['sports-bra', 'crop-top', 'high-impact', 'womens', 'activewear'],
    defaultTargetFit: 'womens',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_WOMENS,
    defaultComponentBlockIds: ['cmp_slv_sleeveless_bound'],
    compatibleComponentBlockIds: ['cmp_slv_sleeveless_bound'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_underbust_band', 'pom_top_strap_width', 'pom_top_armhole_straight', 'pom_top_neck_width', 'pom_top_front_neck_drop'],
    primaryMaterialSlot: { code: 'FAB-BRA-01', name: 'High-Support Interlock Nylon/Lycra Outer Shell', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Outer front, straps, and racerback', guidance: 'High-modulus 4-way stretch interlock.' },
    secondaryMaterialSlot: { code: 'MSH-BRA-02', name: 'Stabilizing Power-Mesh & Moisture-Wicking Cup Lining', type: 'lining', knitOrWoven: 'knit', placement: 'Internal stabilizing frame and cup pockets', guidance: 'Soft skin-contact lining with cup-insert envelope slits.' },
    extraBomSlots: [
      { partCode: 'ELA-UND-01', category: 'elastic_tape', name: 'Plush Brushed Underband Chest Elastic & Cup Pads', placement: 'Bottom chest band and internal cup pockets', unit: 'sets', guidance: 'Specify underband width (e.g. 32mm–38mm) and stretch modulus.' },
    ],
    coreConstruction: [
      { code: 'CON-BRA-01', category: 'Support Frame & Underband', area: 'Plush Underband Attachment & Flatlock Support Seams', description: 'Attach plush underband elastic with 4-needle 6-thread flatlock (ISO 607); finish internal removable-cup slit openings with clean binding.', stitchIso: 'ISO 607 Flatlock + ISO 406', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Chafe-free interior', qc: 'Check underband recovery and strap tensile strength.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'sports_bra',
  },
  {
    id: 'tpl_c03_compression_base_shorts',
    name: '6-Inch Gusseted Compression Base Shorts',
    productFamily: 'activewear_compression',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Compression Shorts',
    productSubtype: 'Flatlock Jacqaurd-Waist Compression Shorts',
    productClassification: 'compression_performance',
    description: 'Anatomical 4-way stretch compression shorts featuring an ergonomic 3-piece gusset, exposed jacquard elastic waistband, thigh phone pocket option, and silicone gripper leg hems.',
    intendedUse: 'Field sport base layer, weightlifting, and combat/track athletics.',
    tags: ['compression-shorts', 'baselayer', 'flatlock', 'gusset', 'activewear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_hem_turned_coverstitch', 'cmp_pck_side_seam'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-CMP-01', name: 'High-Gauge Warp-Knit / Tricot Compression Nylon-Elastane', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Leg panels and gusset', guidance: '20–25% elastane graduated compression knit.' },
    extraBomSlots: [
      { partCode: 'ELA-JCQ-01', category: 'elastic_tape', name: 'Exposed Soft-Back Jacquard Waistband Elastic', placement: 'Top waistband edge', unit: 'm', guidance: 'Low-roll brushed-back elastic.' },
    ],
    coreConstruction: [
      { code: 'CON-CMS-01', category: 'Flatlock Assembly', area: 'Ergonomic Gusset, Rises & Exposed Waistband Join', description: 'Assemble all panels and attach exposed waistband elastic using 6-thread flatlock (ISO 607) so zero seam ridge contacts skin.', stitchIso: 'ISO 607 Flatlock', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Flatlock throughout', qc: 'Stretch seams to 130% extension to verify zero thread breakage.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'shorts_compression',
  },
  {
    id: 'tpl_c04_full_length_compression_tights',
    name: 'Graduated Full-Length Athletic Compression Tights',
    productFamily: 'activewear_compression',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Compression Tights',
    productSubtype: 'Mapped-Panel Full-Length Recovery & Training Tights',
    productClassification: 'compression_performance',
    description: 'Full-length anatomical compression tights with mapped muscle-support paneling, articulated knee zones, gusseted crotch, and internal waist drawcord.',
    intendedUse: 'Track running, winter training, and post-exercise muscle support.',
    tags: ['compression-tights', 'tights', 'running', 'flatlock', 'activewear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_hem_turned_coverstitch', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-TGT-01', name: 'High-Recovery Compression Interlock / Tricot', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Main leg panels, yoke, and gusset', guidance: 'Squat-proof high-recovery compression knit.' },
    coreConstruction: [
      { code: 'CON-TGT-01', category: 'Flatlock Paneling', area: 'Mapped Leg Panels, Gusset & Ankle Hems', description: 'Join anatomical leg panels and diamond gusset with 6-thread flatlock (ISO 607); finish ankle openings with twin-needle stretch coverstitch.', stitchIso: 'ISO 607 + ISO 406', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Chafe-free flatlock', qc: 'Check ankle opening stretch over heel.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'leggings_full',
  },
  {
    id: 'tpl_c05_high_rise_studio_leggings',
    name: 'Sculpted High-Rise No-Front-Seam Studio Leggings',
    productFamily: 'activewear_compression',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Leggings',
    productSubtype: 'High-Waist Contoured Yoke Studio & Training Leggings',
    productClassification: 'compression_performance',
    description: 'High-rise 7/8 or full-length studio leggings engineered with a folded self-fabric power-mesh waistband, contoured back V-yoke, triangular diamond gusset, and side thigh pockets.',
    intendedUse: 'Yoga, pilates, studio fitness, and everyday athleisure.',
    tags: ['leggings', 'high-rise', 'studio', 'yoga', 'womens', 'activewear'],
    defaultTargetFit: 'womens',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_WOMENS,
    defaultComponentBlockIds: ['cmp_pck_side_seam', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_pck_side_seam', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-LEG-01', name: 'Double-Brushed Matte Nylon/Lycra Interlock', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'High-rise waistband, leg panels, side pockets, and gusset', guidance: 'Opaque squat-proof 4-way stretch interlock.' },
    secondaryMaterialSlot: { code: 'MSH-WST-02', name: 'Internal Waistband Stabilizing Power-Mesh', type: 'lining', knitOrWoven: 'knit', placement: 'Inside folded high-rise waistband', guidance: 'Prevents waistband roll-down.' },
    coreConstruction: [
      { code: 'CON-LEG-01', category: 'Waistband & Gusset', area: 'Folded High-Rise Waistband, Back V-Yoke & Diamond Gusset', description: 'Construct clean-folded top waistband edge without exposed seam; assemble back V-yoke and gusset with 6-thread flatlock (ISO 607).', stitchIso: 'ISO 607 Flatlock + ISO 514', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Flatlock exterior seams', qc: 'Squat-opacity check and waistband recovery test.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'leggings_full',
  },
  {
    id: 'tpl_c06_thermal_ankle_zip_running_tights',
    name: 'Cold-Weather Running Tights with Ankle Zippers & Rear Zip Pocket',
    productFamily: 'activewear_compression',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Running Tights',
    productSubtype: 'Brushed Thermal Running Tights with Ankle Zips',
    productClassification: 'compression_performance',
    description: 'Endurance running tights with brushed thermal interior, sweat-resistant center-back zippered phone pocket, reflective calf strips, and locking ankle zippers.',
    intendedUse: 'Road and trail running in cool/cold conditions.',
    tags: ['running-tights', 'ankle-zip', 'thermal', 'trail-running', 'activewear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_welt_zip', 'cmp_pck_side_seam', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-RTG-01', name: 'Brushed-Back Thermal Stretch Tricot', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Main leg panels and waistband', guidance: 'Thermal stretch knit.' },
    extraBomSlots: [
      { partCode: 'ZIP-ANK-01', category: 'zipper_fastener', name: 'Locking Reverse-Coil Ankle Zippers with Interior Gusset Guard', placement: 'Lower outer ankle seams (left & right)', unit: 'pairs', guidance: 'Auto-lock slider prevents bouncing during run.' },
    ],
    coreConstruction: [
      { code: 'CON-RTG-01', category: 'Ankle Zipper & Pocket', area: 'Lower Leg Ankle Zippers & Center-Back Bounce-Free Zip Pocket', description: 'Set locking ankle zippers with soft interior backing guard; construct center-back waist welt pocket with waterproof membrane bag.', stitchIso: 'ISO 607 + ISO 301', seamIso: 'Faced Ankle Zip + Flatlock Legs', edgeFinish: 'Soft zipper garage at ankle hem', qc: 'Verify zero ankle zipper chafing.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'leggings_full',
  },
  {
    id: 'tpl_c07_cycling_bib_shorts',
    name: 'Pro Endurance Cycling Bib Shorts with Chamois Pad',
    productFamily: 'activewear_compression',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Cycling Shorts / Bibs',
    productSubtype: 'Mesh-Strap Chamois Cycling Bib Shorts',
    productClassification: 'compression_performance',
    description: 'Multi-panel aerodynamic cycling bib shorts with breathable perforated bib straps, multi-density anatomical chamois pad, and laser-cut silicone leg grippers.',
    intendedUse: 'Road cycling, gravel riding, and indoor triathlon training.',
    tags: ['cycling', 'bib-shorts', 'chamois', 'triathlon', 'compression'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_slv_sleeveless_bound'],
    compatibleComponentBlockIds: ['cmp_slv_sleeveless_bound'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_hip_width', 'pom_btm_thigh_width', 'pom_btm_inseam', 'pom_btm_leg_opening', 'pom_top_strap_width'],
    primaryMaterialSlot: { code: 'FAB-CYC-01', name: 'High-Compression Abrasion-Resistant Cycling Lycra', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Lower short panels and saddle contact zone', guidance: 'High-gauge warp-knit nylon/elastane.' },
    secondaryMaterialSlot: { code: 'MSH-BIB-02', name: 'Seamless-Edge Breathable Mesh Upper Bib Straps', type: 'mesh', knitOrWoven: 'knit', placement: 'Upper bib harness straps and back panel', guidance: 'High-recovery breathable bib mesh.' },
    extraBomSlots: [
      { partCode: 'PAD-CHM-01', category: 'foam_padding', name: 'Multi-Density Anatomical Cycling Chamois Insert & Leg Silicone Gripper Band', placement: 'Saddle crotch zone and lower thigh hems', unit: 'sets', guidance: 'Specify chamois foam density (kg/m³) and bacteriostatic top sheet.' },
    ],
    coreConstruction: [
      { code: 'CON-CYC-01', category: 'Chamois & Gripper', area: '3-Step Zig-Zag Chamois Pad Set & Silicone Gripper Hems', description: 'Anchor anatomical chamois pad strictly along perimeter sewing channel using 3-step zig-zag (ISO 321) or flatlock; attach 45mm silicone leg gripper bands.', stitchIso: 'ISO 321 / ISO 607 Flatlock', seamIso: 'Chamois Perimeter Stitch', edgeFinish: 'Flat chamois transition', qc: 'Chamois must be centered within 1mm along center saddle line.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'shorts_compression',
  },
  {
    id: 'tpl_c08_grappling_surf_rashguard',
    name: 'UPF 50+ Flatlock Surf & Grappling Rashguard',
    productFamily: 'activewear_compression',
    canonicalCategoryId: 'activewear_compression',
    productType: 'Rashguard',
    productSubtype: 'Mock-Neck Flatlock Compression Rashguard',
    productClassification: 'compression_performance',
    description: 'Second-skin compression rashguard with mock-neck sun/mat collar, 6-thread flatlock raglan seams, boardshort connector loop, and silicone anti-ride-up bottom hem.',
    intendedUse: 'Surfing, Brazilian Jiu-Jitsu (No-Gi), MMA, and water sports.',
    tags: ['rashguard', 'bjj', 'surf', 'compression', 'upf50', 'flatlock'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height'],
    primaryMaterialSlot: { code: 'FAB-RSH-01', name: 'Chlorine/Saltwater-Resistant Polyester-Spandex Tricot', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body, raglan sleeves, and mock neck', guidance: 'Heavy-gauge pill-resistant sublimation/compression tricot.' },
    coreConstruction: [
      { code: 'CON-RSH-01', category: 'Flatlock Construction', area: 'Mock Collar, Raglan Panels & Silicone Gripper Hem', description: 'Construct all seams with 6-thread flatlock (ISO 607); insert internal silicone gripper elastic into bottom hem coverstitch.', stitchIso: 'ISO 607 + ISO 406', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Silicone anti-ride hem', qc: 'Verify mat-abrasion resistance and seam stretch.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'baselayer_longsleeve',
  },

  // ==========================================================================
  // GROUP D: SHORTS, TROUSERS & LOWER-BODY PRODUCTS (8 Templates)
  // ==========================================================================
  {
    id: 'tpl_d01_split_running_shorts',
    name: '2-in-1 Lined Split Marathon Running Shorts',
    productFamily: 'shorts_trousers_bottoms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Running Shorts',
    productSubtype: 'Split-Hem Woven Running Shorts with Internal Liner',
    productClassification: 'apparel_woven',
    description: 'Featherweight 4-way stretch woven running shorts with overlapped split side hems, laser-perforated rear yoke, internal brief/compression liner, and rear zip key pocket.',
    intendedUse: 'Track, road, and trail running.',
    tags: ['running-shorts', 'split-shorts', 'lined', 'woven', 'bottoms'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_welt_zip', 'cmp_pck_side_seam', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height'],
    primaryMaterialSlot: { code: 'FAB-RSH-W01', name: 'Featherweight 4-Way Stretch Recycled Ripstop/Plain Weave', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Outer short panels and rear yoke', guidance: 'Quick-dry DWR-free or PFC-free stretch woven.' },
    secondaryMaterialSlot: { code: 'LIN-BRF-02', name: 'Anti-Chafe Micro-Mesh Brief or Boxer Liner', type: 'lining', knitOrWoven: 'knit', placement: 'Internal support liner anchored into waistband', guidance: 'Soft plush elastic leg openings.' },
    coreConstruction: [
      { code: 'CON-RSH-W01', category: 'Liner & Split Hem', area: 'Internal Liner Join & Overlapped Side Split Hems', description: 'Anchor internal brief liner into multi-needle waistband seam; bind or narrow-hem overlapped petal side splits and bar-tack overlap junction.', stitchIso: 'ISO 406 + ISO 301 + ISO 304 Bar-Tack', seamIso: 'Overlapped Split Seam', edgeFinish: 'Clean bound or bonded hem', qc: 'Check liner drop clearance from outer hem.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'shorts_athletic',
  },
  {
    id: 'tpl_d02_woven_training_shorts',
    name: '7-Inch 4-Way Stretch Woven Gym Training Shorts',
    productFamily: 'shorts_trousers_bottoms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Training Shorts',
    productSubtype: 'Gusseted Stretch-Woven Workout Shorts',
    productClassification: 'apparel_woven',
    description: 'Versatile unlined gym training shorts in 4-way stretch woven fabric with full inseam mobility gusset, side-seam hand pockets, zippered security pocket, and notched side vents.',
    intendedUse: 'Strength training, functional fitness, and everyday athletic wear.',
    tags: ['training-shorts', 'gym-shorts', 'stretch-woven', 'unlined', 'bottoms'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-TRN-W01', name: 'Durable 4-Way Stretch Woven Nylon/Poly-Spandex', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Main leg panels, waistband, and gusset', guidance: 'Abrasion-resistant stretch woven for barbell contact.' },
    coreConstruction: [
      { code: 'CON-TRS-01', category: 'Gusset & Pockets', area: 'Full-Length Crotch Gusset & Bar-Tacked Side Vents', description: 'Double-needle topstitch crotch gusset and rises; reinforce side pocket mouths and notched hem vents with horizontal bar-tacks.', stitchIso: 'ISO 514 + ISO 301 + ISO 304', seamIso: 'SSa-1 with Topstitch', edgeFinish: 'Overlocked interior', qc: 'Deep squat seam stress check.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'shorts_athletic',
  },
  {
    id: 'tpl_d03_basketball_mesh_shorts',
    name: 'Heavyweight Double-Layer Mesh Basketball Shorts',
    productFamily: 'shorts_trousers_bottoms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Basketball Shorts',
    productSubtype: 'Striped-Rib Trim Court Mesh Shorts',
    productClassification: 'apparel_knit',
    description: 'Court-ready basketball shorts constructed with heavyweight open-hole polyester mesh, tricot lining, deep side pockets, striped knit hem trim, and extra-long tipped drawcords.',
    intendedUse: 'Basketball court play and streetwear.',
    tags: ['basketball-shorts', 'mesh-shorts', 'tricot-lined', 'court', 'bottoms'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height'],
    primaryMaterialSlot: { code: 'MSH-BBS-01', name: 'Heavyweight Open-Hole Polyester Basketball Mesh', type: 'mesh', knitOrWoven: 'knit', placement: 'Outer short panels', guidance: 'Heavyweight athletic mesh.' },
    secondaryMaterialSlot: { code: 'LIN-TRC-02', name: 'Opaque Warp-Knit Tricot Lining', type: 'lining', knitOrWoven: 'knit', placement: 'Full interior short lining and pocket bags', guidance: 'Prevents see-through under court lighting.' },
    coreConstruction: [
      { code: 'CON-BBS-01', category: 'Lined Assembly', area: 'Double-Layer Mesh/Tricot Join & 4-Needle Waistband', description: 'Baste mesh shell and tricot lining prior to rise assembly; attach 50mm 4-needle elastic waistband and striped hem rib.', stitchIso: 'ISO 514 + ISO 406', seamIso: 'Lined Short Seam', edgeFinish: 'Enclosed waist and bound hem trim', qc: 'Ensure lining does not hang below outer mesh hem.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'shorts_athletic',
  },
  {
    id: 'tpl_d04_tapered_fleece_joggers',
    name: 'Tapered-Leg Fleece Joggers with Rib Ankle Cuffs',
    productFamily: 'shorts_trousers_bottoms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Joggers',
    productSubtype: 'Rib-Cuff French Terry / Brushed Fleece Sweatpants',
    productClassification: 'apparel_knit',
    description: 'Tapered athletic fleece joggers with 3-channel elastic drawcord waistband, full-length inseam gusset panel, side-seam pockets, rear patch/welt pocket, and tall 2x2 rib ankle cuffs.',
    intendedUse: 'Warm-up suits, team travel, recovery wear, and lifestyle fleece collections.',
    tags: ['joggers', 'sweatpants', 'fleece', 'french-terry', 'rib-cuff', 'bottoms'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_slv_rib_cuff'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_pck_welt_zip', 'cmp_pck_cargo_bellow', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-FLC-J01', name: '3-End Brushed Fleece or Loopback French Terry', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Leg panels, gusset, and waistband', guidance: 'Low-shrinkage pre-shrunk fleece knit.' },
    secondaryMaterialSlot: { code: 'RIB-2X2-J02', name: '2x2 Elastane Rib Knit for Ankle Cuffs', type: 'trim', knitOrWoven: 'knit', placement: 'Ankle cuffs', guidance: 'High-recovery 2x2 rib.' },
    coreConstruction: [
      { code: 'CON-JOG-01', category: 'Gusset & Cuff Assembly', area: 'Full-Inseam Gusset Panel & Rib Ankle Cuffs', description: 'Join full-length crotch/inseam panel with 4-thread overlock and straddle coverstitch; attach folded 2x2 rib ankle cuffs.', stitchIso: 'ISO 514 + ISO 406', seamIso: 'SSa-1 with Straddle Topstitch', edgeFinish: 'Overlocked interior', qc: 'Check inseam length and left/right leg twisting after wash.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'pants_joggers',
  },
  {
    id: 'tpl_d05_ankle_zip_track_pants',
    name: 'Tapered Warm-Up Track Pants with Lower-Leg Zippers',
    productFamily: 'shorts_trousers_bottoms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Track Pants',
    productSubtype: 'Tricot / Stretch-Woven Warm-Up Pants with Cleat Zips',
    productClassification: 'apparel_knit',
    description: 'Team warm-up track pants with articulated knees, zippered side hand pockets, and long lower-leg ankle zippers allowing easy removal over cleats or training shoes.',
    intendedUse: 'Soccer, track & field, and team warm-up kits.',
    tags: ['track-pants', 'warm-up', 'ankle-zip', 'tricot', 'teamwear', 'bottoms'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_welt_zip', 'cmp_pck_side_seam', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height'],
    primaryMaterialSlot: { code: 'FAB-TRK-P01', name: 'Double-Knit Poly Piqué / Brushed Tricot Track Fabric', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front/back leg panels and calf gussets', guidance: 'Smooth snag-resistant warm-up knit.' },
    extraBomSlots: [
      { partCode: 'ZIP-CALF-01', category: 'zipper_fastener', name: '25cm Reverse-Coil Lower-Leg Outseam Zippers', placement: 'Left and right lower outseams', unit: 'pairs', guidance: 'Locking sliders for over-boot clearance.' },
    ],
    coreConstruction: [
      { code: 'CON-TRK-01', category: 'Outseam & Zipper', area: 'Lower-Leg Outseam Zippers & Articulated Knee Darts', description: 'Sew knee articulation darts; set 25cm lower outseam zippers with internal fabric guard and bar-tack top of zipper.', stitchIso: 'ISO 514 + ISO 301 + ISO 304', seamIso: 'Faced Outseam Zipper', edgeFinish: 'Clean turned ankle hem across zipper bottom stops', qc: 'Test zipper clearance over size-45 athletic shoe.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'pants_joggers',
  },
  {
    id: 'tpl_d06_tailored_stretch_woven_trousers',
    name: '5-Pocket Tailored Stretch-Woven Commuter & Golf Trousers',
    productFamily: 'shorts_trousers_bottoms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Woven Trousers',
    productSubtype: 'Zip-Fly Tailored Technical Commuter Pants',
    productClassification: 'apparel_woven',
    description: 'Tailored technical trousers with J-stitch zip fly, belt-loop structured waistband, hidden security zip pocket, articulated gusset, and clean blind/lockstitched ankle hems.',
    intendedUse: 'Golf, technical commuter wear, coaching attire, and corporate casual.',
    tags: ['trousers', 'pants', 'woven', 'zip-fly', 'golf', 'commuter'],
    defaultTargetFit: 'mens',
    sizeScaleType: 'numeric',
    defaultSizeScale: NUMERIC_WAIST_SIZES,
    defaultComponentBlockIds: ['cmp_wst_zip_fly_tailored', 'cmp_pck_side_seam', 'cmp_pck_welt_zip'],
    compatibleComponentBlockIds: ['cmp_wst_zip_fly_tailored', 'cmp_pck_side_seam', 'cmp_pck_welt_zip', 'cmp_pck_cargo_bellow'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-WVN-T01', name: 'Warp-Stretch Technical Twill / Plain-Weave Nylon-Elastane', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Trouser body, waistband, and belt loops', guidance: 'Wrinkle-resistant 2-way or 4-way stretch woven.' },
    secondaryMaterialSlot: { code: 'FAB-PCK-T02', name: 'Breathable Pocketing Twill / Mesh & Waistband Curtain', type: 'lining', knitOrWoven: 'woven', placement: 'Front/back pocket bags and interior waistband curtain', guidance: 'Non-snag pocketing fabric.' },
    coreConstruction: [
      { code: 'CON-WVT-01', category: 'Tailored Waist & Fly', area: 'Structured Waistband, J-Fly & Bar-Tacked Belt Loops', description: 'Construct structured waistband with interior grip tape; double-stitch J-fly with 2 base bar-tacks and bar-tack 6 belt loops.', stitchIso: 'ISO 301 + ISO 516 + ISO 304', seamIso: 'Tailored Trouser Seam', edgeFinish: 'Bound or 5-thread safety overlock interior seams', qc: 'Verify waist button alignment and fly smoothness.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'pants_joggers',
  },
  {
    id: 'tpl_d07_tactical_utility_cargo_pants',
    name: 'Articulated Ripstop Utility Cargo Trousers',
    productFamily: 'shorts_trousers_bottoms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Cargo Pants',
    productSubtype: 'Bellow-Pocket Ripstop Utility Trousers',
    productClassification: 'apparel_woven',
    description: 'Heavy-duty utility cargo trousers with bellowed thigh pockets, double-layer articulated knees, gusseted crotch, zip-fly belt-loop waist, and reinforced kick-plate hems.',
    intendedUse: 'Outdoor trekking, field crews, tactical utility, and work-inspired streetwear.',
    tags: ['cargo-pants', 'ripstop', 'utility', 'outdoor', 'woven', 'bottoms'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'numeric',
    defaultSizeScale: NUMERIC_WAIST_SIZES,
    defaultComponentBlockIds: ['cmp_wst_zip_fly_tailored', 'cmp_pck_side_seam', 'cmp_pck_cargo_bellow'],
    compatibleComponentBlockIds: ['cmp_wst_zip_fly_tailored', 'cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_pck_cargo_bellow', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-CRG-01', name: 'Stretch Ripstop / Canvas Cotton-Nylon-Elastane', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Legs, cargo pockets, flaps, and knee reinforcements', guidance: 'High tear-strength ripstop or canvas.' },
    coreConstruction: [
      { code: 'CON-CRG-P01', category: 'Heavy-Duty Seams', area: 'Triple/Double-Needle Inseam, Outseam & Cargo Pockets', description: 'Assemble main rise and leg seams with twin-needle chainstitch felled seam (ISO 401 LSc-2); bar-tack all pocket flap and knee corners.', stitchIso: 'ISO 401 + ISO 301 + ISO 304 Bar-Tack', seamIso: 'LSc-2 Felled Seam', edgeFinish: 'Enclosed felled seams', qc: 'Inspect all 28+ stress-point bar-tacks.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'pants_joggers',
  },
  {
    id: 'tpl_d08_athletic_court_skort',
    name: 'Pleated / A-Line Court Skort with Integrated Compression Shorts',
    productFamily: 'shorts_trousers_bottoms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Skirts / Skorts',
    productSubtype: 'Tennis / Padel / Golf Athletic Skort',
    productClassification: 'apparel_hybrid',
    description: 'Athletic court skort combining a lightweight stretch-woven or pleated outer skirt with an integrated 4-way stretch inner short featuring inverted ball/phone pockets.',
    intendedUse: 'Tennis, padel, pickleball, golf, and field hockey.',
    tags: ['skort', 'skirt', 'tennis', 'golf', 'pickleball', 'womens'],
    defaultTargetFit: 'womens',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_WOMENS,
    defaultComponentBlockIds: ['cmp_pck_side_seam', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_pck_side_seam', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_outseam', 'pom_btm_inseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height'],
    primaryMaterialSlot: { code: 'FAB-SKT-01', name: 'Lightweight 4-Way Stretch Woven Outer Skirt', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Outer skirt panels and contoured waistband', guidance: 'Fluid drape quick-dry stretch woven.' },
    secondaryMaterialSlot: { code: 'FAB-SKT-02', name: 'Compression Knit Inner Short with Ball Pocket', type: 'lining', knitOrWoven: 'knit', placement: 'Attached internal short and thigh ball pockets', guidance: 'Non-riding stretch jersey/interlock.' },
    coreConstruction: [
      { code: 'CON-SKT-01', category: 'Dual-Layer Waist Join', area: 'Outer Skirt & Inner Compression Short Waistband Join', description: 'Join outer skirt and inner short into contoured wide waistband with 4-thread overlock and flatlock inner short seams.', stitchIso: 'ISO 514 + ISO 607 Flatlock', seamIso: 'Dual-Layer Waistband Join', edgeFinish: 'Narrow baby-hem or bonded outer skirt sweep', qc: 'Inner short must stay concealed at rest while providing full coverage in motion.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'shorts_athletic',
  },

  // ==========================================================================
  // GROUP E: SWEATSHIRTS, HOODIES & FLEECE (6 Templates)
  // ==========================================================================
  {
    id: 'tpl_e01_pullover_fleece_hoodie',
    name: 'Heavyweight 3-Panel Pullover Fleece Hoodie',
    productFamily: 'sweatshirts_hoodies',
    canonicalCategoryId: 'hoodies_sweatshirts',
    productType: 'Pullover Hoodie',
    productSubtype: '3-Panel Hood & Kangaroo Pocket Sweatshirt',
    productClassification: 'apparel_knit',
    description: 'Signature pullover fleece hoodie built with a double-lined 3-panel hood, bar-tacked kangaroo patch pocket, 2x2 rib side gussets, cuffs, and bottom waistband.',
    intendedUse: 'Premium streetwear, team travel fleece, and athletic warm-up layers.',
    tags: ['hoodie', 'pullover', 'fleece', 'french-terry', 'kangaroo-pocket', 'sweatshirt'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_slv_set_in', 'cmp_slv_rib_cuff', 'cmp_pck_kangaroo', 'cmp_hem_rib_waistband'],
    compatibleComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_slv_thumbhole_cuff', 'cmp_pck_kangaroo', 'cmp_pck_welt_zip', 'cmp_hem_rib_waistband'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_hood_height', 'pom_top_hood_width', 'pom_top_kangaroo_pocket_width', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-HOD-01', name: 'Heavyweight 3-End Brushed Fleece / French Terry', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body, sleeves, hood, and kangaroo pocket', guidance: 'Cotton or cotton-poly heavyweight fleece.' },
    secondaryMaterialSlot: { code: 'RIB-HOD-02', name: 'Heavyweight 2x2 Elastane Rib Knit', type: 'trim', knitOrWoven: 'knit', placement: 'Cuffs, bottom hem band, and side rib panels', guidance: 'Matching dye-lot 2x2 rib.' },
    coreConstruction: [
      { code: 'CON-HOD-01', category: 'Hood & Pocket', area: 'Double-Lined 3-Panel Hood & Kangaroo Pocket Application', description: 'Assemble outer and lining 3-panel hoods; attach to neckline with back-neck twill tape; topstitch kangaroo pocket with corner bar-tacks.', stitchIso: 'ISO 514 + ISO 406 + ISO 301 + ISO 304', seamIso: 'SSa-1 with Straddle Coverstitch', edgeFinish: 'Taped neck, enclosed hood seams', qc: 'Check hood crossover symmetry and pocket bar-tack placement.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'hoodie_pullover',
  },
  {
    id: 'tpl_e02_full_zip_fleece_hoodie',
    name: 'Full-Zip Fleece Hoodie with Split Kangaroo / Welt Pockets',
    productFamily: 'sweatshirts_hoodies',
    canonicalCategoryId: 'hoodies_sweatshirts',
    productType: 'Full-Zip Hoodie',
    productSubtype: 'Separating Center-Front Zipper Hooded Sweatshirt',
    productClassification: 'apparel_knit',
    description: 'Full-zip hooded sweatshirt with #5 metal or molded separating zipper, split front welt/patch pockets, 3-panel lined hood, and 2x2 rib cuffs and waistband.',
    intendedUse: 'Layering outerwear, warm-up hoodies, and everyday fleece.',
    tags: ['full-zip', 'hoodie', 'zip-hoodie', 'fleece', 'sweatshirt'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_slv_set_in', 'cmp_slv_rib_cuff', 'cmp_pck_welt_zip', 'cmp_hem_rib_waistband'],
    compatibleComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_pck_welt_zip', 'cmp_pck_side_seam', 'cmp_hem_rib_waistband'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_hood_height', 'pom_top_hood_width', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-FZH-01', name: 'Brushed Fleece / Loopback French Terry Shell', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Left/right fronts, back, sleeves, and hood', guidance: 'Pre-shrunk low-torque fleece prevents zipper wave.' },
    secondaryMaterialSlot: { code: 'RIB-FZH-02', name: '2x2 Elastane Rib Trim', type: 'trim', knitOrWoven: 'knit', placement: 'Wrist cuffs and bottom waistband', guidance: 'High-recovery 2x2 rib.' },
    coreConstruction: [
      { code: 'CON-FZH-01', category: 'Zipper Alignment', area: 'Center-Front Separating Zipper Across Pocket & Rib Seams', description: 'Stabilize front zipper edges with fusible stay tape; set separating zipper matching pocket top and bottom rib joins across left and right fronts within 2mm.', stitchIso: 'ISO 301 + ISO 514', seamIso: 'Taped Front Zipper Facing', edgeFinish: 'Twill-taped interior zipper edge', qc: 'Zero zipper wave after wash test.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'hoodie_full_zip',
  },
  {
    id: 'tpl_e03_quarter_zip_sweatshirt',
    name: 'Stand-Collar Quarter-Zip Fleece Sweatshirt',
    productFamily: 'sweatshirts_hoodies',
    canonicalCategoryId: 'hoodies_sweatshirts',
    productType: 'Quarter-Zip Sweatshirt',
    productSubtype: 'Cadet-Collar Half-Zip Pullover Sweatshirt',
    productClassification: 'apparel_knit',
    description: 'Refined cadet-collar quarter-zip sweatshirt in heavyweight French terry or brushed fleece with concealed side-seam pockets and 2x2 rib cuffs and hem.',
    intendedUse: 'Coaching staff, golf/tennis warm-up, and smart-casual team apparel.',
    tags: ['quarter-zip', 'half-zip', 'sweatshirt', 'cadet-collar', 'fleece'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_quarter_zip', 'cmp_slv_set_in', 'cmp_slv_rib_cuff', 'cmp_pck_side_seam', 'cmp_hem_rib_waistband'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_quarter_zip', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_pck_side_seam', 'cmp_pck_welt_zip', 'cmp_hem_rib_waistband'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height', 'pom_top_placket_length'],
    primaryMaterialSlot: { code: 'FAB-QZS-01', name: 'Heavyweight Loopback French Terry / Fleece', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body, sleeves, and cadet stand collar', guidance: 'Structured knit fleece.' },
    secondaryMaterialSlot: { code: 'RIB-QZS-02', name: '2x2 Rib Cuffs & Hem Band', type: 'trim', knitOrWoven: 'knit', placement: 'Wrist cuffs and bottom waistband', guidance: '2x2 rib with elastane.' },
    coreConstruction: [
      { code: 'CON-QZS-01', category: 'Collar & Zipper', area: 'Cadet Stand Collar & Quarter-Zip Placket', description: 'Set closed-end metal or coil zipper through self-lined stand collar with clean interior facing and back-neck tape.', stitchIso: 'ISO 301 + ISO 514', seamIso: 'Faced Quarter-Zip', edgeFinish: 'Taped interior neck seam', qc: 'Collar top corners must match evenly.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'top_quarter_zip',
  },
  {
    id: 'tpl_e04_crewneck_fleece_sweatshirt',
    name: 'Heritage V-Notch Crewneck Fleece Sweatshirt',
    productFamily: 'sweatshirts_hoodies',
    canonicalCategoryId: 'hoodies_sweatshirts',
    productType: 'Crewneck Sweatshirt',
    productSubtype: 'Rib-Gusset Crewneck Sweatshirt',
    productClassification: 'apparel_knit',
    description: 'Classic athletic crewneck sweatshirt with inlaid 2x2 rib V-notch at center-front neck, straddle-stitched seams, rib cuffs, and rib bottom band.',
    intendedUse: 'Collegiate sportswear, lifestyle fleece, and team warm-ups.',
    tags: ['crewneck', 'sweatshirt', 'fleece', 'v-notch', 'heritage'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_set_in', 'cmp_slv_rib_cuff', 'cmp_hem_rib_waistband'],
    compatibleComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_hem_rib_waistband'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height'],
    primaryMaterialSlot: { code: 'FAB-CRW-01', name: 'Heavyweight Cross-Grain Brushed Fleece', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front, back, and sleeves', guidance: '3-end fleece.' },
    secondaryMaterialSlot: { code: 'RIB-CRW-02', name: '2x2 Rib Knit for Collar, V-Insert, Cuffs & Hem', type: 'trim', knitOrWoven: 'knit', placement: 'Collar, front V-triangle, cuffs, and hem', guidance: 'Heavyweight 2x2 rib.' },
    coreConstruction: [
      { code: 'CON-CRW-01', category: 'Collar & Straddle Stitch', area: 'Inlaid Rib V-Notch & Straddle-Coverstitched Armholes', description: 'Inset triangular rib V-notch below front neckband; straddle-coverstitch all collar, shoulder, armhole, cuff, and waistband seams.', stitchIso: 'ISO 514 + ISO 406 (2-Needle Straddle)', seamIso: 'SSa-1 with Coverstitch', edgeFinish: 'Taped back neck', qc: 'Verify V-notch triangle symmetry at center front.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'sweatshirt_crew',
  },
  {
    id: 'tpl_e05_performance_grid_fleece_hoodie',
    name: 'Technical Waffle-Grid Fleece Alpine Midlayer Hoodie',
    productFamily: 'sweatshirts_hoodies',
    canonicalCategoryId: 'hoodies_sweatshirts',
    productType: 'Performance Fleece',
    productSubtype: 'Scuba-Hood Technical Grid-Fleece Midlayer',
    productClassification: 'apparel_knit',
    description: 'High-warmth-to-weight lofted grid-fleece midlayer featuring an under-helmet scuba hood, half-zip chest ventilation, bonded/zippered chest pocket, and thumbhole cuffs.',
    intendedUse: 'Alpine climbing, trail running, ski touring, and cold-weather training.',
    tags: ['grid-fleece', 'midlayer', 'alpine', 'scuba-hood', 'technical-fleece'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_quarter_zip', 'cmp_slv_raglan', 'cmp_slv_thumbhole_cuff', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_quarter_zip', 'cmp_cls_cf_full_zip', 'cmp_slv_raglan', 'cmp_slv_thumbhole_cuff', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_hood_height', 'pom_top_hood_width', 'pom_top_placket_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-GRD-01', name: 'High-Loft Channel-Grid Polyester/Elastane Fleece', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body, sleeves, and scuba hood', guidance: 'Breathable geometric grid fleece.' },
    secondaryMaterialSlot: { code: 'FAB-OVL-02', name: 'Stretch-Woven Chest Pocket Overlay & Elastic Binding', type: 'trim', knitOrWoven: 'woven', placement: 'Left chest zip pocket and hood/hem stretch binding', guidance: 'Abrasion-resistant woven pocket patch.' },
    coreConstruction: [
      { code: 'CON-GRD-01', category: 'Flatlock & Binding', area: 'Flatlock Raglan Seams & Elastic-Bound Scuba Hood', description: 'Assemble body and hood with 6-thread flatlock (ISO 607); bind hood perimeter and drop-tail hem with Lycra foldover binding.', stitchIso: 'ISO 607 + ISO 406', seamIso: 'FSa-1 Flat Seam + Bound Edge', edgeFinish: 'Zero-bulk flatlock interior', qc: 'Check helmet-compatible hood stretch.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'hoodie_pullover',
  },
  {
    id: 'tpl_e06_spacer_knit_training_pullover',
    name: '3D Spacer-Knit Scuba Crew Training Pullover',
    productFamily: 'sweatshirts_hoodies',
    canonicalCategoryId: 'hoodies_sweatshirts',
    productType: 'Training Pullover',
    productSubtype: 'Articulated Spacer-Fleece Crewneck',
    productClassification: 'apparel_knit',
    description: 'Modern architectural training pullover in smooth 3D air-layer spacer knit with forward shoulder seams, concealed zip side pockets, and laser-perforated underarm vents.',
    intendedUse: 'Team travel, stadium sideline apparel, and modern performance sportswear.',
    tags: ['spacer-knit', 'scuba', 'training-pullover', 'modern-fleece', 'sweatshirt'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_crew_rib', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch', 'cmp_hem_rib_waistband'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-SPC-01', name: 'Double-Face 3D Air-Layer Spacer Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body, sleeves, and self-fabric cuffs/band', guidance: 'Smooth dual-surface spacer interlock.' },
    coreConstruction: [
      { code: 'CON-SPC-01', category: 'Architectural Seams', area: 'Topstitched Raglan & Self-Faced Cuffs/Hem', description: 'Join spacer panels with 4-thread overlock and twin-needle straddle lockstitch; finish cuffs and bottom band with clean folded self-facing.', stitchIso: 'ISO 514 + ISO 301', seamIso: 'SSa-1 Straddle Topstitched', edgeFinish: 'Clean enclosed self-faced bands', qc: 'Prevent needle cutting on smooth spacer face.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'sweatshirt_crew',
  },

  // ==========================================================================
  // GROUP F: JACKETS, VESTS & TECHNICAL OUTERWEAR (8 Templates)
  // ==========================================================================
  {
    id: 'tpl_f01_packable_running_windbreaker',
    name: 'Ultralight Packable Ripstop Running Windbreaker',
    productFamily: 'jackets_vests_outerwear',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Windbreaker',
    productSubtype: 'Self-Stowing Hooded Wind Shell',
    productClassification: 'outerwear_technical',
    description: 'Featherweight wind-resistant running shell with back ventilation yoke cape, elastic-bound hood and cuffs, shock-cord hem, and self-stowing reversible chest pocket.',
    intendedUse: 'Trail running, cycling, and emergency packable weather protection.',
    tags: ['windbreaker', 'packable', 'ripstop', 'running-jacket', 'outerwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_slv_raglan', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    compatibleComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_cls_quarter_zip', 'cmp_slv_raglan', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_hood_height', 'pom_top_hood_width', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-WND-01', name: '20D/30D Recycled Micro-Ripstop Nylon with PFC-Free DWR', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Full jacket shell and hood', guidance: 'Ultralight windproof woven ripstop.' },
    coreConstruction: [
      { code: 'CON-WND-01', category: 'Lightweight Shell Seams', area: 'French/Bound Interior Seams & Back Ventilation Cape', description: 'Construct unlined structural seams with clean French seams or narrow grosgrain binding; bar-tack back yoke ventilation overlap.', stitchIso: 'ISO 301 Fine Needle + ISO 304', seamIso: 'French Seam / Bound Seam', edgeFinish: 'Zero exposed raw woven edges inside unlined shell', qc: 'Verify jacket packs cleanly into reversible chest pocket.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jacket_shell',
  },
  {
    id: 'tpl_f02_3layer_waterproof_storm_shell',
    name: '3-Layer Seam-Taped Waterproof Breathable Storm Jacket',
    productFamily: 'jackets_vests_outerwear',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Rain / Waterproof Jacket',
    productSubtype: '3L Seam-Sealed Technical Hardshell',
    productClassification: 'outerwear_technical',
    description: 'Expedition-grade 3-layer waterproof breathable hardshell featuring 100% heat-sealed interior seam tape, AquaGuard water-resistant zippers, underarm pit zips, storm-tab cuffs, and 3-way adjustable helmet hood.',
    intendedUse: 'Mountaineering, severe wet-weather training, and technical outdoor outerwear.',
    tags: ['waterproof', 'hardshell', '3-layer', 'seam-taped', 'rain-jacket', 'outerwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_cls_storm_flap_velcro', 'cmp_slv_set_in', 'cmp_slv_velcro_storm_tab', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    compatibleComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_cls_storm_flap_velcro', 'cmp_cls_snap_placket', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_velcro_storm_tab', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_hood_height', 'pom_top_hood_width', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-3L-01', name: '3-Layer Waterproof Breathable Laminate (Face + Membrane + Tricot Backer)', type: 'membrane_laminate', knitOrWoven: 'woven', placement: 'Full exterior shell and storm hood', guidance: 'User must specify hydrostatic head (mm) and MVTR breathability targets.' },
    extraBomSlots: [
      { partCode: 'TPE-SEAL-01', category: 'seam_tape_bonding', name: '20mm 3-Layer Waterproof Heat-Activated Seam Sealing Tape', placement: 'All stitched needle-perforated interior seams', unit: 'm', guidance: 'Match tape adhesive chemistry to tricot backer.' },
    ],
    coreConstruction: [
      { code: 'CON-3LS-01', category: 'Seam Sealing', area: '100% Hot-Air Seam Taping & Cross-Seam Junctions', description: 'Sew shell seams with fine ball-point/microtex needle; apply 20mm waterproof seam tape with calibrated hot-air welder across 100% of seams.', stitchIso: 'ISO 301 + Hot-Air Thermal Seam Tape', seamIso: 'SSa-1 Taped Waterproof Seam', edgeFinish: 'Fully sealed under 20mm tape', qc: 'Hydrostatic seam tape peel and cross-junction water column check.' },
    ],
    packagingMode: 'apparel_hanger',
    silhouetteVariant: 'jacket_shell',
  },
  {
    id: 'tpl_f03_bonded_softshell_jacket',
    name: '3-Layer Bonded Fleece-Back Softshell Jacket',
    productFamily: 'jackets_vests_outerwear',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Softshell Jacket',
    productSubtype: 'Wind-Resistant Stretch Softshell with Stand Collar',
    productClassification: 'outerwear_technical',
    description: 'Weather-resistant stretch softshell jacket bonding a durable woven face, wind membrane, and micro-fleece backer with zippered chest and hand pockets, cuff tabs, and shock-cord hem.',
    intendedUse: 'Sideline coaching, outdoor workwear, and alpine hiking.',
    tags: ['softshell', 'windproof', 'bonded', 'jacket', 'outerwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_slv_set_in', 'cmp_slv_velcro_storm_tab', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_slv_set_in', 'cmp_slv_raglan', 'cmp_slv_velcro_storm_tab', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_collar_height', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-SFT-01', name: '4-Way Stretch Woven Softshell Bonded to Micro-Fleece Backer', type: 'membrane_laminate', knitOrWoven: 'woven', placement: 'Body, sleeves, and stand collar', guidance: 'Bonded 3-layer softshell.' },
    coreConstruction: [
      { code: 'CON-SFT-01', category: 'Softshell Assembly', area: 'Bound Interior Seams & Articulated Elbows', description: 'Overlock or tricot-bind interior softshell seams to reduce bulk; single-needle edgestitch collar and center-front zipper.', stitchIso: 'ISO 301 + ISO 514', seamIso: 'SSa-1 with Topstitch', edgeFinish: 'Tricot-bound or clean overlocked interior', qc: 'Prevent delamination around pocket welts.' },
    ],
    packagingMode: 'apparel_hanger',
    silhouetteVariant: 'jacket_shell',
  },
  {
    id: 'tpl_f04_insulated_baffle_puffer_jacket',
    name: 'Quilted Synthetic/Down Baffle Insulated Puffer Jacket',
    productFamily: 'jackets_vests_outerwear',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Insulated / Puffer Jacket',
    productSubtype: 'Horizontal-Baffle Quilted Thermal Jacket',
    productClassification: 'outerwear_technical',
    description: 'High-loft insulated puffer jacket with downproof ripstop shell, quilted horizontal insulation baffles, internal draft tube behind center-front zipper, and zippered hand-warmer pockets.',
    intendedUse: 'Winter stadium sidelines, alpine basecamp, and cold-weather lifestyle.',
    tags: ['puffer', 'insulated', 'quilted', 'baffle', 'winter-jacket', 'outerwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_slv_set_in', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    compatibleComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_slv_set_in', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_hood_height', 'pom_top_hood_width', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-PUF-01', name: 'Calendered Downproof Ripstop Nylon/Polyester Shell', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Exterior quilted panels and hood', guidance: 'Tightly woven calendered shell.' },
    secondaryMaterialSlot: { code: 'INS-PUF-02', name: 'High-Loft Synthetic Sheet/Blown Insulation or Down Fill + Taffeta Lining', type: 'insulation', knitOrWoven: 'nonwoven', placement: 'Internal quilted baffles and interior lining', guidance: 'Specify insulation GSM or fill power/fill weight per size.' },
    coreConstruction: [
      { code: 'CON-PUF-01', category: 'Baffle Quilting', area: 'Horizontal Baffle Quilting Alignment & Anti-Snag Draft Tube', description: 'Quilt horizontal baffles matching left/right front and side seams within 2mm; construct stiffened anti-snag tape along internal wind guard.', stitchIso: 'ISO 301 Fine Needle', seamIso: 'Quilted Baffle Seam', edgeFinish: 'Fully lined interior with bound seams', qc: 'Zero fiber/feather migration through needle holes.' },
    ],
    packagingMode: 'apparel_hanger',
    silhouetteVariant: 'jacket_puffer',
  },
  {
    id: 'tpl_f05_tricot_warmup_track_jacket',
    name: 'Full-Zip Retro & Team Warm-Up Track Jacket',
    productFamily: 'jackets_vests_outerwear',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Track Jacket',
    productSubtype: 'Rib-Collar Raglan Warm-Up Track Top',
    productClassification: 'apparel_knit',
    description: 'Iconic team warm-up track jacket with 2x2 rib stand collar, cuffs, and waistband, raglan sleeves with shoulder piping/tape slot, and zippered welt hand pockets.',
    intendedUse: 'Team podium/warm-up suits, athletics, and heritage sportswear.',
    tags: ['track-jacket', 'warm-up', 'tricot', 'raglan', 'teamwear', 'outerwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_slv_raglan', 'cmp_slv_rib_cuff', 'cmp_pck_welt_zip', 'cmp_hem_rib_waistband'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_slv_rib_cuff', 'cmp_pck_welt_zip', 'cmp_hem_rib_waistband'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_collar_height', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-TRJ-01', name: 'Brushed-Back Polyester Tricot Double-Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Body and raglan sleeves', guidance: 'Smooth face, softly brushed interior tricot.' },
    secondaryMaterialSlot: { code: 'RIB-TRJ-02', name: '2x2 Rib Knit for Stand Collar, Cuffs & Waistband', type: 'trim', knitOrWoven: 'knit', placement: 'Collar, cuffs, and bottom hem band', guidance: 'Optional yarn-dyed tipping stripes.' },
    coreConstruction: [
      { code: 'CON-TRJ-01', category: 'Track Assembly', area: 'Raglan Sleeve Piping & Full-Zip Rib Alignment', description: 'Insert contrast piping or jacquard tape along raglan sleeves; align center-front separating zipper across rib collar and bottom rib band.', stitchIso: 'ISO 514 + ISO 301', seamIso: 'Piped Raglan Seam', edgeFinish: 'Taped back neck and zipper facing', qc: 'Collar and waistband rib seams must align across zipper.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jacket_shell',
  },
  {
    id: 'tpl_f06_high_pile_sherpa_fleece_jacket',
    name: 'Full-Zip High-Pile Fleece Jacket with Woven Chest Pocket',
    productFamily: 'jackets_vests_outerwear',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Fleece Jacket',
    productSubtype: 'High-Pile / Micro-Fleece Zip Jacket',
    productClassification: 'outerwear_technical',
    description: 'Cozy full-zip fleece jacket combining high-pile or double-sided polar fleece with an abrasion-resistant woven chest pocket overlay, wind-blocking mesh lining, and elastic-bound cuffs.',
    intendedUse: 'Outdoor lifestyle, hiking midlayer, and cold-weather casual.',
    tags: ['fleece-jacket', 'high-pile', 'sherpa', 'polar-fleece', 'outerwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_slv_raglan', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_slv_raglan', 'cmp_slv_set_in', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch', 'cmp_hem_shockcord_adjustable'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_raglan_sleeve_hps', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_collar_height', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-PLR-01', name: 'High-Pile Sherpa or Anti-Pill Double-Sided Fleece', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Main body, sleeves, and stand collar', guidance: 'Specify pile height and anti-pilling grade.' },
    secondaryMaterialSlot: { code: 'FAB-WOV-02', name: 'Nylon Taslan Chest Pocket Overlay & Collar Facing', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Left chest pocket patch and exterior collar stand', guidance: 'Contrast woven nylon overlay.' },
    coreConstruction: [
      { code: 'CON-FLJ-01', category: 'Overlay & Binding', area: 'Woven Chest Pocket Overlay & Lycra-Bound Hem/Cuffs', description: 'Topstitch woven chest pocket with vertical zipper onto left chest prior to fleece lining join; bind cuffs and hem with foldover elastic.', stitchIso: 'ISO 301 + ISO 406 + ISO 514', seamIso: 'Overlay Patch + Bound Edge', edgeFinish: 'Anti-snag tape beside center-front zipper teeth', qc: 'Ensure high-pile fibers do not catch in zipper slider.' },
    ],
    packagingMode: 'apparel_hanger',
    silhouetteVariant: 'jacket_shell',
  },
  {
    id: 'tpl_f07_insulated_core_gilet_vest',
    name: 'Quilted Core-Warmth Insulated Vest / Gilet',
    productFamily: 'jackets_vests_outerwear',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Vest / Gilet',
    productSubtype: 'Sleeveless Insulated Hybrid Core Vest',
    productClassification: 'outerwear_technical',
    description: 'Sleeveless core-warmth vest with quilted insulated front and back baffles, stretch-knit side mobility panels, stand collar, and zippered hand pockets.',
    intendedUse: 'Golf, running, coaching, and corporate outerwear programs.',
    tags: ['vest', 'gilet', 'sleeveless', 'insulated', 'hybrid', 'outerwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_slv_sleeveless_bound', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_slv_sleeveless_bound', 'cmp_pck_welt_zip', 'cmp_hem_shockcord_adjustable', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_armhole_straight', 'pom_top_collar_height', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-VST-01', name: 'Quilted Ripstop Shell with Synthetic Sheet Insulation', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Front and back core baffles', guidance: 'Windproof woven shell.' },
    secondaryMaterialSlot: { code: 'FAB-VST-02', name: 'Stretch Fleece Side Panels & Elastic Armhole Binding', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Side torso panels and armhole binding', guidance: 'Breathable stretch side panels.' },
    coreConstruction: [
      { code: 'CON-VST-01', category: 'Vest Assembly', area: 'Bound Armholes & Quilted-to-Stretch Side Panel Join', description: 'Join quilted core panels to stretch side panels; bind armholes cleanly with elastic folder tape.', stitchIso: 'ISO 301 + ISO 406 + ISO 514', seamIso: 'Hybrid Panel Join', edgeFinish: 'Lined core, bound armholes', qc: 'Armholes must contour closely without gaping.' },
    ],
    packagingMode: 'apparel_hanger',
    silhouetteVariant: 'vest_gilet',
  },
  {
    id: 'tpl_f08_insulated_stadium_parka',
    name: 'Long-Line Insulated Stadium & Sideline Parka',
    productFamily: 'jackets_vests_outerwear',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Hooded Parka',
    productSubtype: 'Two-Way Zip Storm-Flap Sideline Parka',
    productClassification: 'outerwear_technical',
    description: 'Mid-thigh stadium parka engineered with a weather-resistant shell, heavy synthetic insulation, 2-way separating zipper under a press-stud storm placket, fleece-lined hand pockets, and internal rib storm cuffs.',
    intendedUse: 'Winter sideline bench coats, expedition cold weather, and team staff outerwear.',
    tags: ['parka', 'stadium-coat', 'bench-coat', 'insulated', 'storm-flap', 'outerwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_cls_snap_placket', 'cmp_slv_set_in', 'cmp_slv_velcro_storm_tab', 'cmp_pck_welt_zip', 'cmp_pck_cargo_bellow'],
    compatibleComponentBlockIds: ['cmp_neck_hood_3panel', 'cmp_cls_cf_full_zip', 'cmp_cls_snap_placket', 'cmp_slv_set_in', 'cmp_slv_velcro_storm_tab', 'cmp_pck_welt_zip', 'cmp_pck_cargo_bellow', 'cmp_hem_shockcord_adjustable'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_bicep_width', 'pom_top_sleeve_opening', 'pom_top_hood_height', 'pom_top_hood_width', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-PRK-01', name: 'Heavy-Duty Waterproof-Breathable 2-Layer Oxford/Taslan Shell', type: 'membrane_laminate', knitOrWoven: 'woven', placement: 'Full parka exterior, hood, and storm flap', guidance: 'Durable coated or laminated outer shell.' },
    secondaryMaterialSlot: { code: 'INS-PRK-02', name: 'Heavyweight Synthetic Thermal Insulation & Quilted Taffeta Lining', type: 'insulation', knitOrWoven: 'nonwoven', placement: 'Body, sleeves, and hood insulation layer', guidance: 'Specify body vs. sleeve insulation weight.' },
    coreConstruction: [
      { code: 'CON-PRK-01', category: 'Storm Placket & Cuffs', area: '2-Way Center-Front Zipper, Snap Storm Flap & Internal Rib Cuffs', description: 'Set 2-way heavy-gauge molded zipper covered by fused press-stud storm placket; recessed internal rib cuffs inside outer storm-tab sleeves.', stitchIso: 'ISO 301 + Mechanical Snap Press', seamIso: 'Double Storm Placket', edgeFinish: 'Fully lined and seam-taped critical seams', qc: 'Check 2-way bottom slider release and snap alignment.' },
    ],
    packagingMode: 'apparel_hanger',
    silhouetteVariant: 'jacket_puffer',
  },

  // ==========================================================================
  // GROUP G: WORKWEAR, MEDICAL & SERVICE UNIFORMS (8 Templates)
  // ==========================================================================
  {
    id: 'tpl_g01_industrial_work_shirt',
    name: 'Two-Pocket Button-Front Industrial Work Shirt',
    productFamily: 'workwear_uniforms',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Work Shirt',
    productSubtype: 'Double-Needle Twill / Ripstop Utility Shirt',
    productClassification: 'workwear_uniform',
    description: 'Durable woven work shirt with two-piece collar stand, button-front placket, dual utility chest pockets with pen slot, back box pleat, and double-needle felled seams.',
    intendedUse: 'Industrial maintenance, automotive technicians, and field service uniforms.',
    tags: ['work-shirt', 'industrial', 'uniform', 'twill', 'button-up', 'workwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_polo_collar', 'cmp_cls_button_placket', 'cmp_slv_set_in', 'cmp_pck_cargo_bellow'],
    compatibleComponentBlockIds: ['cmp_neck_polo_collar', 'cmp_cls_button_placket', 'cmp_cls_snap_placket', 'cmp_slv_set_in', 'cmp_pck_cargo_bellow'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_collar_height', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-WRK-S01', name: 'Industrial-Wash Poly/Cotton Twill or Ripstop', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Body, sleeves, collar, and pockets', guidance: 'Colorfast industrial-laundry rated woven twill.' },
    coreConstruction: [
      { code: 'CON-WSH-01', category: 'Felled Seams', area: 'Double-Needle Felled Armholes, Side Seams & Pen-Slot Chest Pockets', description: 'Assemble armholes and side seams with 2-needle felled chainstitch (ISO 401 LSc-2); bar-tack chest pocket corners and left-pocket pen division.', stitchIso: 'ISO 401 + ISO 301 + ISO 304 Bar-Tack', seamIso: 'LSc-2 Felled Seam', edgeFinish: '100% enclosed felled edges', qc: 'Industrial wash shrinkage and seam puckering check.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'polo_shirt',
  },
  {
    id: 'tpl_g02_reinforced_work_trousers',
    name: 'Triple-Stitched Knee-Pad Pocket Industrial Work Trousers',
    productFamily: 'workwear_uniforms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Work Trousers',
    productSubtype: 'Cordura-Knee Multi-Pocket Tradesman Pants',
    productClassification: 'workwear_uniform',
    description: 'Heavyweight tradesman work trousers featuring triple-needle inseams/outseams, abrasion-resistant bottom-loading knee-pad pockets, ruler/tool pockets, hammer loop, and diamond crotch gusset.',
    intendedUse: 'Construction, carpentry, logistics, and heavy industrial trades.',
    tags: ['work-trousers', 'work-pants', 'knee-pad', 'triple-stitch', 'workwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'numeric',
    defaultSizeScale: NUMERIC_WAIST_SIZES,
    defaultComponentBlockIds: ['cmp_wst_zip_fly_tailored', 'cmp_pck_side_seam', 'cmp_pck_cargo_bellow'],
    compatibleComponentBlockIds: ['cmp_wst_zip_fly_tailored', 'cmp_pck_side_seam', 'cmp_pck_cargo_bellow', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-WRK-P01', name: 'Heavyweight Canvas / Twill Workwear Shell', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Main trouser panels', guidance: 'Heavyweight abrasion-resistant canvas or twill.' },
    secondaryMaterialSlot: { code: 'FAB-KNE-02', name: 'High-Denier Abrasion-Resistant Knee-Pad Pocket & Kick-Hem Fabric', type: 'reinforcement', knitOrWoven: 'woven', placement: 'Articulated knee-pad pouches and back ankle kick guards', guidance: '500D/1000D nylon reinforcement.' },
    coreConstruction: [
      { code: 'CON-WTR-01', category: 'Triple-Needle Assembly', area: 'Triple-Needle Felled Rise/Inseam & Articulated Knee-Pad Pouches', description: 'Sew rises, inseams, and outseams with 3-needle felled chainstitch; attach articulated knee-pad pockets with hook-and-loop bottom closure and heavy bar-tacks.', stitchIso: 'ISO 401 3-Needle + ISO 304 Bar-Tack', seamIso: 'LSc-3 Triple Felled Seam', edgeFinish: 'Felled and bar-tacked', qc: 'Verify knee pad insertion opening and bar-tack count.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'pants_joggers',
  },
  {
    id: 'tpl_g03_mechanics_boiler_coverall',
    name: 'Two-Way Zip Action-Back Mechanics Coverall / Overall',
    productFamily: 'workwear_uniforms',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Coverall / Overall',
    productSubtype: 'Full-Body Action-Pleat Industrial Coverall',
    productClassification: 'workwear_uniform',
    description: 'One-piece industrial coverall with concealed 2-way brass/molded front zipper, bi-swing action back pleats, elasticized back waist, pass-through side vents, and chest/thigh tool pockets.',
    intendedUse: 'Mechanics, aviation ground crews, oil/gas, and manufacturing plants.',
    tags: ['coverall', 'overall', 'boiler-suit', 'mechanics', 'industrial', 'workwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_cls_snap_placket', 'cmp_slv_set_in', 'cmp_slv_velcro_storm_tab', 'cmp_pck_cargo_bellow'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_cf_full_zip', 'cmp_cls_snap_placket', 'cmp_slv_set_in', 'cmp_slv_velcro_storm_tab', 'cmp_pck_cargo_bellow', 'cmp_pck_side_seam'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_sleeve_opening', 'pom_btm_waist_relaxed', 'pom_btm_hip_width', 'pom_btm_inseam', 'pom_btm_leg_opening'],
    primaryMaterialSlot: { code: 'FAB-COV-01', name: 'Heavyweight Industrial Twill / Flame-Resistant Optional Base', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Full upper and lower coverall body', guidance: 'If FR compliance is required, user must specify certified FR fabric, FR thread, and testing standard.' },
    coreConstruction: [
      { code: 'CON-COV-01', category: 'Coverall Join', area: 'Waist Join Seam, Action-Back Pleats & 2-Way Concealed Zipper', description: 'Join upper bodice and lower trouser through reinforced elastic-back waist seam; construct deep bi-swing shoulder pleats and concealed 2-way front zipper.', stitchIso: 'ISO 401 Felled + ISO 301 + ISO 304', seamIso: 'LSc-2 Felled Seam', edgeFinish: 'Felled structural seams', qc: 'Check trunk torso length (HPS to crotch) for bending mobility.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jacket_shell',
  },
  {
    id: 'tpl_g04_medical_vneck_scrub_top',
    name: 'Antimicrobial 4-Way Stretch V-Neck Medical Scrub Top',
    productFamily: 'workwear_uniforms',
    canonicalCategoryId: 'tshirts_polos',
    productType: 'Medical Scrub Top',
    productSubtype: 'Mitered V-Neck Clinical Tunic with Badge Loop & Pockets',
    productClassification: 'workwear_uniform',
    description: 'Modern healthcare scrub tunic with overlapped V-neck facing, shoulder ID badge bungee loop, chest pocket or double patch pockets with internal instrument dividers, and side-vent hem.',
    intendedUse: 'Hospitals, surgical teams, dental/veterinary clinics, and laboratory staff.',
    tags: ['scrubs', 'medical', 'healthcare', 'v-neck', 'uniform', 'workwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_slv_set_in', 'cmp_pck_cargo_bellow', 'cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_slv_set_in', 'cmp_pck_cargo_bellow', 'cmp_pck_welt_zip', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_cb_length', 'pom_top_chest_width', 'pom_top_waist_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_neck_width', 'pom_top_front_neck_drop', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-SCR-T01', name: '4-Way Stretch Woven Poplin/Twill with Fluid-Repellent & Antimicrobial Finish', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Body, sleeves, V-neck facing, and pockets', guidance: 'High-temperature wash durable stretch woven.' },
    coreConstruction: [
      { code: 'CON-SCT-01', category: 'Neck & Pockets', area: 'Clean-Faced V-Neck, Shoulder Badge Loop & Divided Patch Pockets', description: 'Turn and topstitch V-neck facing with bar-tack at V-base; insert grosgrain badge loop into right shoulder seam; double-stitch patch pockets with pen/instrument slots.', stitchIso: 'ISO 301 + ISO 514 + ISO 304 Bar-Tack', seamIso: 'Faced V-Neck & Patch Pockets', edgeFinish: 'Clean turned vents and overlocked seams', qc: 'Verify pocket corner bar-tacks withstand repeated clinical use.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'tshirt_vneck_ss',
  },
  {
    id: 'tpl_g05_medical_jogger_scrub_pants',
    name: 'Multi-Pocket Cargo Medical Scrub Trousers / Joggers',
    productFamily: 'workwear_uniforms',
    canonicalCategoryId: 'shorts_trousers_leggings',
    productType: 'Medical Scrub Pants',
    productSubtype: '6-Pocket Stretch Clinical Scrub Pants',
    productClassification: 'workwear_uniform',
    description: 'Ergonomic clinical scrub pants featuring a knit/elastic drawcord waistband, angled front pockets, double thigh cargo pockets with scissors/pen sleeve, back welt pockets, and rib or straight ankle hems.',
    intendedUse: 'Healthcare professionals, nursing, and clinical staff.',
    tags: ['scrub-pants', 'medical', 'cargo', 'healthcare', 'uniform', 'workwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_pck_cargo_bellow', 'cmp_slv_rib_cuff'],
    compatibleComponentBlockIds: ['cmp_wst_encased_elastic_drawcord', 'cmp_pck_side_seam', 'cmp_pck_cargo_bellow', 'cmp_pck_welt_zip', 'cmp_slv_rib_cuff', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_btm_waist_relaxed', 'pom_btm_waist_extended', 'pom_btm_hip_width', 'pom_btm_front_rise', 'pom_btm_back_rise', 'pom_btm_thigh_width', 'pom_btm_knee_width', 'pom_btm_inseam', 'pom_btm_outseam', 'pom_btm_leg_opening', 'pom_btm_waistband_height', 'pom_btm_gusset_length'],
    primaryMaterialSlot: { code: 'FAB-SCR-P01', name: '4-Way Stretch Clinical Woven Twill', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Leg panels and multi-compartment cargo pockets', guidance: 'Match dye-lot and stretch to scrub top.' },
    secondaryMaterialSlot: { code: 'RIB-SCR-P02', name: 'Soft Stretch Rib Knit for Waistband & Ankle Cuffs', type: 'trim', knitOrWoven: 'knit', placement: 'Waistband and jogger cuffs', guidance: 'Pilling-resistant stretch rib.' },
    coreConstruction: [
      { code: 'CON-SCP-01', category: 'Pocket & Gusset', area: 'Multi-Tier Thigh Cargo Pockets & Inseam Gusset', description: 'Topstitch layered thigh pockets with instrument dividers and bar-tack all 12 pocket corners; assemble diamond crotch gusset.', stitchIso: 'ISO 301 + ISO 514 + ISO 304', seamIso: 'Reinforced Clinical Seam', edgeFinish: 'Overlocked interior', qc: 'Check drawcord security bar-tack at center back.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'pants_joggers',
  },
  {
    id: 'tpl_g06_hospitality_bib_apron',
    name: 'Heavy Canvas & Webbing Cross-Back Hospitality Bib Apron',
    productFamily: 'workwear_uniforms',
    canonicalCategoryId: 'sewn_accessories',
    productType: 'Service Uniform / Apron',
    productSubtype: 'Adjustable Webbing-Strap Utility Bib Apron',
    productClassification: 'workwear_uniform',
    description: 'Professional culinary, barista, and workshop bib apron in heavy canvas or twill with brass/stainless grommets, detachable/adjustable webbing neck and waist straps, towel loop, and divided lap/chest pockets.',
    intendedUse: 'Hospitality, culinary kitchens, roasteries, and studio workshops.',
    tags: ['apron', 'bib-apron', 'hospitality', 'culinary', 'canvas', 'workwear'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_pck_cargo_bellow'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_pck_cargo_bellow'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_pocket_opening', 'pom_bag_strap_length_max'],
    primaryMaterialSlot: { code: 'FAB-APR-01', name: 'Heavyweight Duck Canvas / Denim / Stain-Release Twill', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Main apron bib, skirt, and divided pockets', guidance: '280–400 GSM woven canvas or twill.' },
    extraBomSlots: [
      { partCode: 'GRM-APR-01', category: 'metal_plastic_hardware', name: 'Anti-Corrosion Corner Grommets, Snap Hooks & Neck Adjuster Buckle', placement: 'Upper bib corners and left/right waist corners', unit: 'sets', guidance: 'Reinforce behind grommets with double-layer fabric patch.' },
    ],
    coreConstruction: [
      { code: 'CON-APR-01', category: 'Perimeter & Pockets', area: 'Mitered Double-Turned Perimeter Hem, Grommet Patches & Divided Pockets', description: 'Double-turn 15mm perimeter hems with mitered corners; stitch triangular corner reinforcement patches and set brass grommets; bar-tack pocket dividers and side towel loop.', stitchIso: 'ISO 301 + ISO 304 Bar-Tack', seamIso: 'EFb-1 Double-Turned Hem', edgeFinish: 'Zero exposed raw edges on reverse side', qc: 'Grommet pull test and pocket divider bar-tack inspection.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'vest_gilet',
  },
  {
    id: 'tpl_g07_chef_double_breasted_jacket',
    name: 'Ventilated Double-Breasted Culinary Chef Jacket',
    productFamily: 'workwear_uniforms',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'Chef Jacket',
    productSubtype: 'Mandarin-Collar Double-Breasted Chef Coat',
    productClassification: 'workwear_uniform',
    description: 'Executive culinary chef jacket featuring a contoured Mandarin stand collar, reversible double-breasted front button/snap closure, left-sleeve thermometer/pen pocket, and breathable mesh back panel.',
    intendedUse: 'Commercial kitchens, culinary academies, and hospitality brigades.',
    tags: ['chef-jacket', 'chef-coat', 'culinary', 'double-breasted', 'hospitality', 'workwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_button_placket', 'cmp_slv_set_in'],
    compatibleComponentBlockIds: ['cmp_neck_stand_collar', 'cmp_cls_button_placket', 'cmp_cls_snap_placket', 'cmp_slv_set_in'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_sleeve_length_sp', 'pom_top_armhole_straight', 'pom_top_sleeve_opening', 'pom_top_collar_height', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-CHF-01', name: 'High-Temperature Wash Poly/Cotton Twill', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Double-breasted fronts, sleeves, and Mandarin collar', guidance: 'Stain-release culinary twill.' },
    secondaryMaterialSlot: { code: 'MSH-CHF-02', name: 'Heat-Ventilating Back Yoke / Upper Back Mesh', type: 'mesh', knitOrWoven: 'knit', placement: 'Upper back heat-release panel', guidance: 'High-temp wash durable polyester mesh.' },
    coreConstruction: [
      { code: 'CON-CHF-01', category: 'Double-Breasted Front', area: 'Reversible Double-Breasted Placket, Mandarin Collar & Sleeve Thermometer Pocket', description: 'Construct symmetrical left-over-right / right-over-left double-breasted front panels with 2 columns of 5 buttons/snaps; attach divided thermometer pocket on left bicep.', stitchIso: 'ISO 301 + ISO 304 + ISO 401', seamIso: 'Felled Seam + Faced Front', edgeFinish: 'Enclosed felled seams', qc: 'Both front overlap directions must button smoothly.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'jacket_shell',
  },
  {
    id: 'tpl_g08_hivis_safety_vest_jacket',
    name: 'High-Visibility Reflective-Tape Safety Structure Vest / Shell',
    productFamily: 'workwear_uniforms',
    canonicalCategoryId: 'jackets_outerwear',
    productType: 'High-Visibility Structure',
    productSubtype: 'Segmented/Sewn Retroreflective Tape Safety Garment',
    productClassification: 'workwear_uniform',
    description: 'High-visibility safety garment structure featuring 50mm horizontal and over-shoulder retroreflective tape placement bands, zip front closure, mic tabs, and clear ID badge pocket.',
    intendedUse: 'Roadway crews, logistics hubs, marshal uniforms, and night running/cycling safety.',
    tags: ['hi-vis', 'reflective', 'safety-vest', 'visibility', 'workwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    defaultComponentBlockIds: ['cmp_cls_cf_full_zip', 'cmp_slv_sleeveless_bound', 'cmp_pck_cargo_bellow'],
    compatibleComponentBlockIds: ['cmp_cls_cf_full_zip', 'cmp_slv_sleeveless_bound', 'cmp_slv_set_in', 'cmp_pck_cargo_bellow', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_top_hps_length', 'pom_top_chest_width', 'pom_top_bottom_sweep', 'pom_top_across_shoulder', 'pom_top_armhole_straight', 'pom_top_cf_zip_length', 'pom_top_pocket_opening'],
    primaryMaterialSlot: { code: 'FAB-HIV-01', name: 'Fluorescent Yellow/Orange Warp-Knit Mesh or Woven Oxford', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Main background panels', guidance: 'User must specify certified fluorescent chromaticity/luminance material if regulatory hi-vis compliance (e.g. EN ISO 20471 / ANSI/ISEA 107) is required.' },
    extraBomSlots: [
      { partCode: 'TPE-REF-01', category: 'reflective_trim', name: '50mm Retroreflective Silver Tape (Sewn or Heat-Applied Segmented)', placement: '360-degree horizontal torso bands and vertical shoulder braces', unit: 'm', guidance: 'Specify wash-cycle rating and photometric class.' },
    ],
    coreConstruction: [
      { code: 'CON-HIV-01', category: 'Reflective Tape Application', area: '360° Retroreflective Tape Bands & Shoulder Mic Loops', description: 'Apply 50mm retroreflective tape with twin-needle lockstitch 2mm from both tape edges (or calibrated heat press for segmented tape), maintaining continuous 360° alignment across side seams.', stitchIso: 'ISO 301 Double-Needle + ISO 304 Bar-Tack', seamIso: 'Reflective Tape Overlay', edgeFinish: 'Bound perimeter edges', qc: 'Verify minimum background fabric area and continuous band alignment per size.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'vest_gilet',
  },

  // ==========================================================================
  // GROUP H: HEADWEAR & CAPS (7 Templates)
  // ==========================================================================
  {
    id: 'tpl_h01_structured_6panel_cap',
    name: 'Structured 6-Panel Buckram Baseball Cap',
    productFamily: 'headwear',
    canonicalCategoryId: 'caps_headwear',
    productType: 'Structured 6-Panel Cap',
    productSubtype: 'Fused-Buckram Crown & Pre-Curved Visor Cap',
    productClassification: 'headwear_structured',
    description: 'Classic structured 6-panel cap featuring hard buckram-fused front panels, 6 embroidered/metal ventilation eyelets, top squatchee button, 6-row stitched pre-curved PE visor, internal moisture sweatband, and snapback or buckle closure.',
    intendedUse: 'Team headwear, retail merchandise, golf caps, and embroidered brand caps.',
    tags: ['cap', '6-panel', 'structured', 'baseball-cap', 'snapback', 'headwear'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: HEADWEAR_OSFA_SCALE,
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    pomDefinitionIds: ['pom_hdw_inside_circumference', 'pom_hdw_crown_height_front', 'pom_hdw_visor_length', 'pom_hdw_visor_width', 'pom_hdw_sweatband_height', 'pom_hdw_back_arch_width'],
    primaryMaterialSlot: { code: 'FAB-CAP-01', name: 'Heavy Cotton Chino Twill / Wool-Blend Serge / Performance Woven', type: 'shell_fabric', knitOrWoven: 'woven', placement: '6 crown panels, upper/under visor, and fabric strap', guidance: 'Structured headwear twill.' },
    secondaryMaterialSlot: { code: 'INT-BCK-02', name: 'Hard Buckram Front Crown Interlining & 3-Ply Sweatband', type: 'interlining', knitOrWoven: 'nonwoven', placement: 'Front 2 crown panels and interior forehead sweatband', guidance: 'Maintains vertical front crown profile for 3D embroidery.' },
    extraBomSlots: [
      { partCode: 'VIS-PE-01', category: 'reinforcement_other', name: 'Virgin Polyethylene (PE) Pre-Curved Visor Board, Top Button & Snapback/Strap Closure', placement: 'Visor bill, crown apex, and rear keyhole', unit: 'sets', guidance: 'Specify visor board thickness (e.g. 2.5mm–3.0mm) and closure hardware.' },
    ],
    coreConstruction: [
      { code: 'CON-CAP-01', category: 'Crown & Visor Assembly', area: '6-Panel Crown Taping, 6-Row Visor Bill & Sweatband Join', description: 'Join 6 crown panels and cover interior seams with branded cotton seam tape; sew visor envelope with 6 concentric rows of lockstitch; set sweatband and rear snapback/buckle strap.', stitchIso: 'ISO 301 + ISO 304 Eyelet', seamIso: 'Taped Crown Seam', edgeFinish: '100% taped interior crown seams', qc: 'Verify center-front seam aligns dead-center with visor peak.' },
    ],
    packagingMode: 'headwear_boxed',
    silhouetteVariant: 'cap_structured',
  },
  {
    id: 'tpl_h02_unstructured_dad_cap',
    name: 'Unstructured Low-Profile Washed Twill Dad Cap',
    productFamily: 'headwear',
    canonicalCategoryId: 'caps_headwear',
    productType: 'Unstructured Cap',
    productSubtype: 'Soft-Crown 6-Panel Strapback Cap',
    productClassification: 'headwear_soft',
    description: 'Relaxed low-profile unstructured 6-panel cap with soft cotton forehead backing instead of stiff buckram, curved bill, self-fabric tuck-in strap, and antique brass tri-glide buckle.',
    intendedUse: 'Casual lifestyle headwear, resort apparel, and vintage washed caps.',
    tags: ['dad-cap', 'unstructured', 'low-profile', 'strapback', 'twill', 'headwear'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: HEADWEAR_OSFA_SCALE,
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    pomDefinitionIds: ['pom_hdw_inside_circumference', 'pom_hdw_crown_height_front', 'pom_hdw_visor_length', 'pom_hdw_visor_width', 'pom_hdw_sweatband_height', 'pom_hdw_back_arch_width'],
    primaryMaterialSlot: { code: 'FAB-DAD-01', name: 'Garment-Washed Brushed Cotton Chino Twill', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Soft 6-panel crown, visor, and self-fabric back strap', guidance: 'Pre-washed soft-hand cotton twill.' },
    coreConstruction: [
      { code: 'CON-DAD-01', category: 'Soft Crown & Tuck Strap', area: 'Soft-Lined Front Panels & Brass Tri-Glide Tuck-In Strap', description: 'Line front two panels with soft woven cotton sheeting; construct self-fabric rear strap with brass slide buckle and metal tuck-in grommet tunnel.', stitchIso: 'ISO 301 Lockstitch', seamIso: 'Taped Soft Crown', edgeFinish: 'Taped interior seams', qc: 'Ensure relaxed crown drape without puckering along front center seam.' },
    ],
    packagingMode: 'headwear_boxed',
    silhouetteVariant: 'cap_structured',
  },
  {
    id: 'tpl_h03_5panel_runner_camper_cap',
    name: 'Ultralight 5-Panel Running & Camper Cap',
    productFamily: 'headwear',
    canonicalCategoryId: 'caps_headwear',
    productType: '5-Panel Cap',
    productSubtype: 'Seamless-Front 5-Panel Runner / Camper Hat',
    productClassification: 'headwear_soft',
    description: 'Lightweight 5-panel running cap built with a single uninterrupted front panel, laser-perforated side panels, crushable EVA soft visor bill, internal wicking sweatband, and quick-release webbing clip or bungee adjuster.',
    intendedUse: 'Marathon running, trail running, cycling, and outdoor streetwear.',
    tags: ['5-panel', 'running-cap', 'camper-cap', 'crushable', 'ultralight', 'headwear'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: HEADWEAR_OSFA_SCALE,
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    pomDefinitionIds: ['pom_hdw_inside_circumference', 'pom_hdw_crown_height_front', 'pom_hdw_visor_length', 'pom_hdw_visor_width', 'pom_hdw_sweatband_height'],
    primaryMaterialSlot: { code: 'FAB-5PN-01', name: 'Lightweight Ripstop Nylon / Perforated Stretch Woven', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Front panel, top crown, side panels, and soft bill', guidance: 'Quick-dry water-repellent running woven.' },
    extraBomSlots: [
      { partCode: 'VIS-EVA-01', category: 'foam_padding', name: 'Crushable Closed-Cell EVA Soft Visor Insert & Low-Profile Webbing Buckle', placement: 'Visor bill and rear adjustment strap', unit: 'sets', guidance: 'Machine-washable crushable EVA foam bill.' },
    ],
    coreConstruction: [
      { code: 'CON-5PN-01', category: '5-Panel Assembly', area: 'Horizontal Front-to-Top Crown Join & Crushable EVA Bill', description: 'Join front trapezoid panel to top and side panels with bound interior seams; bind soft EVA bill edge or multi-row lockstitch; attach quick-release rear webbing adjuster.', stitchIso: 'ISO 301 Lockstitch', seamIso: 'Bound 5-Panel Crown', edgeFinish: 'Grosgrain-bound interior seams', qc: 'Verify bill recovers flat after folding into pocket.' },
    ],
    packagingMode: 'headwear_boxed',
    silhouetteVariant: 'cap_structured',
  },
  {
    id: 'tpl_h04_mesh_back_trucker_cap',
    name: 'Structured Front / Mesh-Back Snapback Trucker Cap',
    productFamily: 'headwear',
    canonicalCategoryId: 'caps_headwear',
    productType: 'Trucker Cap',
    productSubtype: 'Foam/Twill Front & Monofilament Mesh-Back Cap',
    productClassification: 'headwear_structured',
    description: 'High-crown or mid-crown trucker cap combining a structured twill or foam-laminated front panel with 4 breathable monofilament trucker mesh rear panels and a 7-hole plastic snapback closure.',
    intendedUse: 'Outdoor brands, surf/skate, team merchandise, and promotional headwear.',
    tags: ['trucker-cap', 'mesh-cap', 'snapback', 'structured', 'headwear'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: HEADWEAR_OSFA_SCALE,
    defaultComponentBlockIds: [],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    pomDefinitionIds: ['pom_hdw_inside_circumference', 'pom_hdw_crown_height_front', 'pom_hdw_visor_length', 'pom_hdw_visor_width', 'pom_hdw_sweatband_height', 'pom_hdw_back_arch_width'],
    primaryMaterialSlot: { code: 'FAB-TRK-C01', name: 'Cotton Twill or Foam-Laminated Front Crown & Visor Fabric', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Front crown panel(s) and visor bill', guidance: 'Structured front crown fabric.' },
    secondaryMaterialSlot: { code: 'MSH-TRK-C02', name: 'Stiff Monofilament Polyester Trucker Mesh', type: 'mesh', knitOrWoven: 'knit', placement: '4 rear/side crown panels', guidance: 'Shape-retaining trucker cap mesh.' },
    coreConstruction: [
      { code: 'CON-TRC-01', category: 'Mesh & Snapback', area: 'Front-to-Mesh Crown Join & 7-Post Plastic Snapback', description: 'Tape interior mesh-to-twill crown seams; bind rear keyhole arch and double-stitch 2-part plastic snapback strap with bar-tacked ends.', stitchIso: 'ISO 301 + ISO 304 Bar-Tack', seamIso: 'Taped Trucker Crown', edgeFinish: 'Taped crown and bound rear arch', qc: 'Snapback pull strength and mesh symmetry.' },
    ],
    packagingMode: 'headwear_boxed',
    silhouetteVariant: 'cap_structured',
  },
  {
    id: 'tpl_h05_360_brim_bucket_hat',
    name: '360-Degree Stitched-Brim Sun & Street Bucket Hat',
    productFamily: 'headwear',
    canonicalCategoryId: 'caps_headwear',
    productType: 'Bucket Hat',
    productSubtype: 'Flat-Top Crown & Multi-Row Stitched Brim Hat',
    productClassification: 'headwear_soft',
    description: '360-degree bucket hat constructed with a flat oval top panel, angled side crown band with eyelets or daisy-chain webbing, multi-row concentric stitched brim, and optional detachable chin cord.',
    intendedUse: 'Cricket/golf sun protection, outdoor trekking, and streetwear.',
    tags: ['bucket-hat', 'boonie', 'sun-hat', '360-brim', 'headwear'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: HEADWEAR_DUAL_SCALE,
    defaultComponentBlockIds: [],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    pomDefinitionIds: ['pom_hdw_inside_circumference', 'pom_hdw_crown_height_front', 'pom_hdw_visor_length', 'pom_hdw_sweatband_height'],
    primaryMaterialSlot: { code: 'FAB-BCK-01', name: 'Heavy Cotton Twill / Ripstop Nylon / UPF Woven Shell', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Top crown, side crown band, and upper/lower 360° brim', guidance: 'Fuse brim with non-woven interlining for ripple-free multi-row stitching.' },
    coreConstruction: [
      { code: 'CON-BCK-01', category: 'Brim & Crown', area: 'Concentric 360° Brim Stitching & Taped Crown Join', description: 'Fuse interlining between upper and under brim; stitch 6–8 concentric rings at 5mm spacing around brim; join brim to crown with internal sweatband.', stitchIso: 'ISO 301 Lockstitch', seamIso: 'Concentric Quilted Brim', edgeFinish: 'Taped interior crown seams', qc: 'Verify brim width uniformity all 360 degrees around hat.' },
    ],
    packagingMode: 'headwear_boxed',
    silhouetteVariant: 'hat_bucket',
  },
  {
    id: 'tpl_h06_cuffed_rib_knit_beanie',
    name: '4-Dart Crown Cuffed Rib-Knit Watch Cap Beanie',
    productFamily: 'headwear',
    canonicalCategoryId: 'caps_headwear',
    productType: 'Beanie / Knit Hat',
    productSubtype: 'Double-Layer Fold-Up Cuff Knit Beanie',
    productClassification: 'headwear_soft',
    description: 'Double-layer circular-knit cuffed beanie with 4 or 6 fashioned crown darts at apex, fold-up turn-back cuff for woven clamp label or embroidery, and optional micro-fleece ear-band lining.',
    intendedUse: 'Winter training, alpine outerwear collections, and team sideline cold weather.',
    tags: ['beanie', 'knit-hat', 'watch-cap', 'cuffed', 'winter', 'headwear'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: HEADWEAR_OSFA_SCALE,
    defaultComponentBlockIds: [],
    compatibleComponentBlockIds: [],
    pomDefinitionIds: ['pom_hdw_inside_circumference', 'pom_hdw_beanie_total_height', 'pom_hdw_beanie_cuff_height'],
    primaryMaterialSlot: { code: 'KNT-BNE-01', name: 'Merino Wool / Acrylic / Recycled Poly Circular Rib Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Double-layer tubular knit body and fold-up cuff', guidance: 'Specify yarn gauge (e.g. 7GG / 9GG / 12GG) and rib structure.' },
    coreConstruction: [
      { code: 'CON-BNE-01', category: 'Crown Fashioning', area: '4-Dart / 6-Dart Crown Apex Closure & Double-Layer Turn', description: 'Close inner and outer tubular knit layers with 4 symmetrical crown darts; tack inner apex to outer apex so layers cannot separate.', stitchIso: 'ISO 504 / Linking Stitch', seamIso: 'Fashioned Crown Dart', edgeFinish: 'Enclosed between double knit layers', qc: 'Crown apex must lie flat without cone point.' },
    ],
    packagingMode: 'apparel_folded',
    silhouetteVariant: 'beanie_cuffed',
  },
  {
    id: 'tpl_h07_athletic_sun_visor',
    name: 'Open-Crown Moisture-Wicking Athletic Sun Visor',
    productFamily: 'headwear',
    canonicalCategoryId: 'caps_headwear',
    productType: 'Visor',
    productSubtype: 'Pre-Curved Bill Open-Top Sports Visor',
    productClassification: 'headwear_structured',
    description: 'Open-top athletic sun visor featuring a contoured forehead panel, dark anti-glare underbill, terry/moisture-wicking interior sweatband, and hook-and-loop or coil-elastic rear strap.',
    intendedUse: 'Tennis, golf, road running, and beach volleyball.',
    tags: ['visor', 'sun-visor', 'tennis', 'golf', 'running', 'headwear'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: HEADWEAR_OSFA_SCALE,
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system'],
    pomDefinitionIds: ['pom_hdw_inside_circumference', 'pom_hdw_crown_height_front', 'pom_hdw_visor_length', 'pom_hdw_visor_width', 'pom_hdw_sweatband_height'],
    primaryMaterialSlot: { code: 'FAB-VIS-01', name: 'Performance Stretch Woven Forehead Band & Bill Fabric', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Front band, upper bill, and dark anti-glare underbill', guidance: 'Sweat-stain resistant performance woven.' },
    coreConstruction: [
      { code: 'CON-VIS-01', category: 'Visor & Headband', area: 'Bound Forehead Crown Band, Pre-Curved Bill & Rear Adjuster', description: 'Bind top edge of contoured forehead band; join to 6-row stitched pre-curved PE bill with padded wicking sweatband and rear hook-and-loop strap.', stitchIso: 'ISO 301 Lockstitch', seamIso: 'Bound Headband Join', edgeFinish: 'Enclosed sweatband seam', qc: 'Check side temple curvature for pinch-free fit.' },
    ],
    packagingMode: 'headwear_boxed',
    silhouetteVariant: 'cap_structured',
  },

  // ==========================================================================
  // GROUP I: BAGS & CARRYING ACCESSORIES (8 Templates)
  // ==========================================================================
  {
    id: 'tpl_i01_commuter_tech_backpack',
    name: '24L Technical Commuter & Team Daypack Backpack',
    productFamily: 'bags_carrying_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Backpack',
    productSubtype: 'Padded-Harness Dual-Compartment Laptop Backpack',
    productClassification: 'bag_pack_softgood',
    description: 'Structured 24L commuter and team backpack featuring S-curve EVA padded shoulder straps, sternum strap, suspended padded 16" laptop sleeve, front organizer pocket, side stretch bottle pockets, and ballistic base boot.',
    intendedUse: 'Daily commuter carry, team travel daypack, and athletic gear pack.',
    tags: ['backpack', 'daypack', 'laptop-bag', 'commuter', 'softgoods', 'bags'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_padded_ergonomic_strap', 'cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel', 'cmp_bag_internal_laptop_sleeve'],
    compatibleComponentBlockIds: ['cmp_bag_padded_ergonomic_strap', 'cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel', 'cmp_bag_internal_laptop_sleeve', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_base_depth', 'pom_bag_strap_length_max', 'pom_bag_strap_width', 'pom_bag_handle_drop', 'pom_bag_main_zip_opening', 'pom_bag_laptop_sleeve_opening'],
    primaryMaterialSlot: { code: 'FAB-BPK-01', name: '600D / 840D Recycled Cordura / Ballistic Nylon with PU Back Coating', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Main exterior panels and gussets', guidance: 'Water-resistant PU/TPU-backed heavy woven nylon/polyester.' },
    secondaryMaterialSlot: { code: 'LIN-BPK-02', name: '210D High-Visibility Ripstop Lining & Closed-Cell Back-Panel Foam', type: 'lining', knitOrWoven: 'woven', placement: 'Interior lining, organizer pockets, and back panel padding', guidance: 'Light-colored interior lining improves visibility inside pack.' },
    extraBomSlots: [
      { partCode: 'ZIP-BPK-01', category: 'zipper_fastener', name: '#8 Reverse-Coil Dual-Slider Main Zippers & #5 Front Pocket Zipper', placement: 'Main clamshell gusset and front organizer compartment', unit: 'sets', guidance: 'Double kissing sliders on main and laptop compartments.' },
    ],
    coreConstruction: [
      { code: 'CON-BPK-01', category: 'Load-Bearing & Seam Binding', area: 'Shoulder Harness Yoke Box-X, #8 Gusset Zipper & 100% Grosgrain Interior Binding', description: 'Anchor S-curve shoulder straps and top haul loop into reinforced back-panel yoke with Box-X lockstitch and 42-stitch bar-tacks; bind 100% of interior raw seams with 20mm grosgrain tape.', stitchIso: 'ISO 301 Heavy Lockstitch + ISO 304 Bar-Tack', seamIso: 'BSa-1 Grosgrain-Bound Interior Seam', edgeFinish: '100% bound interior seams; hot-cut folded webbing ends', qc: 'Dynamic handle & shoulder harness jerk load test.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'bag_backpack',
    supportedViews: ['front', 'back', 'side'],
  },
  {
    id: 'tpl_i02_expedition_duffel_bag',
    name: '60L Weather-Resistant U-Zip Expedition & Team Duffel Bag',
    productFamily: 'bags_carrying_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Duffel Bag',
    productSubtype: 'U-Shaped Lid & Convertible Strap Expedition Duffel',
    productClassification: 'bag_pack_softgood',
    description: 'Heavy-duty 60L team and expedition duffel bag featuring a wide U-shaped #10 main zipper opening with storm flap, wrap-around webbing carry handles, detachable padded shoulder strap, end haul handles, and reinforced tarpaulin base.',
    intendedUse: 'Team kit transport, gym travel, and outdoor expeditions.',
    tags: ['duffel', 'duffel-bag', 'kit-bag', 'travel', 'tarpaulin', 'bags'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel'],
    compatibleComponentBlockIds: ['cmp_bag_padded_ergonomic_strap', 'cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_base_depth', 'pom_bag_strap_length_max', 'pom_bag_strap_width', 'pom_bag_handle_drop', 'pom_bag_main_zip_opening'],
    primaryMaterialSlot: { code: 'FAB-DUF-01', name: '900D TPU-Laminated Tarpaulin / Heavy Ripstop Shell', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Barrel body, U-lid, and end caps', guidance: 'Abrasion-resistant weather-proof shell.' },
    extraBomSlots: [
      { partCode: 'ZIP-DUF-10', category: 'zipper_fastener', name: '#10 Heavy-Duty Lockable Dual-Slider U-Lid Zipper & Metal D-Rings', placement: 'Top U-shaped lid opening and shoulder-strap anchor ends', unit: 'sets', guidance: 'Specify #10 molded or coil zipper and D-ring tensile load.' },
    ],
    coreConstruction: [
      { code: 'CON-DUF-01', category: 'Cradle Webbing & End Caps', area: 'Continuous Cradle Webbing Straps, End-Cap Piping & Grosgrain Seam Binding', description: 'Run 38mm webbing continuously under base and up sides with Box-X anchors; pipe and bind circular/oval end caps to main barrel.', stitchIso: 'ISO 301 Heavy + ISO 304 Bar-Tack', seamIso: 'Piped & Bound Gusset Seam', edgeFinish: '22mm grosgrain interior seam binding', qc: 'Test full 25kg static and dynamic load on handles and D-rings.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'bag_duffel',
    supportedViews: ['front', 'back', 'side'],
  },
  {
    id: 'tpl_i03_ventilated_gym_shoe_bag',
    name: '35L Gym Training Bag with Ventilated Shoe Tunnel',
    productFamily: 'bags_carrying_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Gym Bag',
    productSubtype: 'Shoe-Tunnel & Wet-Pocket Locker Gym Bag',
    productClassification: 'bag_pack_softgood',
    description: 'Compact 35L locker-sized gym bag featuring a dedicated side-entry ventilated shoe/wet-gear tunnel, padded crossbody strap, dual grab handles with padded wrap, and structured wipe-clean base.',
    intendedUse: 'Daily gym training, locker room carry, and court sports.',
    tags: ['gym-bag', 'holdall', 'shoe-compartment', 'training-bag', 'bags'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_base_depth', 'pom_bag_strap_length_max', 'pom_bag_strap_width', 'pom_bag_handle_drop', 'pom_bag_main_zip_opening'],
    primaryMaterialSlot: { code: 'FAB-GYM-01', name: '600D Melange / Ripstop Polyester with Water-Repellent Backing', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Main body panels and end panels', guidance: 'Durable gym holdall woven.' },
    secondaryMaterialSlot: { code: 'LIN-SHOE-02', name: 'Waterproof Seam-Bound Shoe Tunnel Sack & Ventilation Grommets/Mesh', type: 'lining', knitOrWoven: 'woven', placement: 'Internal floating shoe compartment extending from left end cap', guidance: 'Isolates dirty footwear from clean apparel.' },
    coreConstruction: [
      { code: 'CON-GYM-01', category: 'Shoe Tunnel & Handles', area: 'Side-Zip Shoe Tunnel Bag & Box-X Webbing Handles', description: 'Sew floating waterproof shoe sack into left end-cap zipper opening; reinforce main grab handles and D-ring tabs with Box-X stitching.', stitchIso: 'ISO 301 + ISO 304 Bar-Tack', seamIso: 'Bound Interior Seam', edgeFinish: 'Bound interior seams', qc: 'Ensure shoe tunnel fits up to EU 47 / US 13 athletic shoes.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'bag_duffel',
  },
  {
    id: 'tpl_i04_drawstring_cinch_gymsack',
    name: 'Reinforced-Corner Drawstring Cinch Gymsack Pack',
    productFamily: 'bags_carrying_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Drawstring Bag',
    productSubtype: 'Grommet-Corner Cinch Sack with Front Zip Pocket',
    productClassification: 'bag_pack_softgood',
    description: 'Lightweight athletic cinch sack with thick 8mm braided drawcord shoulder ropes, PU/hypalon corner reinforcement triangles with metal grommets, sternum clip, and front vertical zip pocket.',
    intendedUse: 'Event race packs, swim/track cleats bag, and youth team gear.',
    tags: ['drawstring-bag', 'gymsack', 'cinch-pack', 'swim-bag', 'bags'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_pck_welt_zip'],
    compatibleComponentBlockIds: ['cmp_pck_welt_zip', 'cmp_bag_ballistic_base_panel'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_strap_length_max', 'pom_bag_main_zip_opening'],
    primaryMaterialSlot: { code: 'FAB-DRW-01', name: '420D Ripstop Nylon / Polyester Oxford', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Front and back sack body and top drawcord casing', guidance: 'Tear-resistant woven nylon/poly.' },
    extraBomSlots: [
      { partCode: 'CRD-CIN-01', category: 'drawcord_cordlock', name: '8mm Braided Drawcord Rope, Hypalon Corner Patches & #24 Brass Grommets', placement: 'Top cinch tunnel and bottom corner anchors', unit: 'sets', guidance: 'Heat-seal rope ends inside metal/plastic aglets.' },
    ],
    coreConstruction: [
      { code: 'CON-DRW-01', category: 'Casing & Corner Grommets', area: 'Top Drawcord Casing, Corner Reinforcement Triangles & Grommet Press', description: 'Fold and double-stitch top 35mm drawcord casing with reinforced exit slits; stitch double-layer hypalon/PU triangles at bottom corners and set grommets.', stitchIso: 'ISO 301 + ISO 304 Bar-Tack', seamIso: 'Bound Interior Side Seams', edgeFinish: 'Bound interior seams, heat-cut rope ends', qc: 'Corner grommet pull-out force test.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'bag_tote',
  },
  {
    id: 'tpl_i05_heavy_canvas_gusset_tote',
    name: 'Heavyweight Gusseted Canvas & Webbing Utility Tote Bag',
    productFamily: 'bags_carrying_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Tote Bag',
    productSubtype: 'Box-Bottom Heavy Canvas Tote with Interior Zip Pocket',
    productClassification: 'bag_pack_softgood',
    description: 'Structured gusseted tote bag in heavyweight duck canvas or ballistic nylon with full wrap-around webbing handles, recessed top zipper closure, padded laptop divider option, and interior hanging zip pocket.',
    intendedUse: 'Studio carryall, retail tote, beach/boat bag, and travel tote.',
    tags: ['tote', 'tote-bag', 'canvas', 'carryall', 'gusset', 'bags'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel'],
    compatibleComponentBlockIds: ['cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel', 'cmp_bag_internal_laptop_sleeve', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_base_depth', 'pom_bag_handle_drop', 'pom_bag_strap_width', 'pom_bag_main_zip_opening'],
    primaryMaterialSlot: { code: 'FAB-TOT-01', name: '16oz / 540 GSM Heavy Cotton Duck Canvas or Recycled Nylon', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Front, back, side gussets, and double-layer base boot', guidance: 'Heavy self-standing canvas or nylon.' },
    coreConstruction: [
      { code: 'CON-TOT-01', category: 'Handle & Gusset', area: 'Wrap-Around Webbing Handles & Boxed Base Gusset', description: 'Topstitch 38mm cotton/nylon webbing handles down front/back panels with Box-X and bar-tacks at top collar edge; bind all interior gusset seams.', stitchIso: 'ISO 301 Heavy + ISO 304 Bar-Tack', seamIso: 'Boxed Gusset & Bound Interior', edgeFinish: 'Cottonherringbone or grosgrain bound interior seams', qc: 'Check handle drop symmetry and top collar reinforcement.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'bag_tote',
  },
  {
    id: 'tpl_i06_crossbody_waist_belt_pack',
    name: '2.5L Crossbody Sling & Running Waist Belt Pack',
    productFamily: 'bags_carrying_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Waist Pack / Crossbody Bag',
    productSubtype: 'Winged-Gusset Belt Bag with Rear Security Pocket',
    productClassification: 'bag_pack_softgood',
    description: 'Compact 2.5L waist/crossbody sling pack featuring contoured side-wing strap mounts, 38mm quick-release buckle belt, two-way main zipper, internal mesh divider pockets, key tether clip, and padded air-mesh back panel.',
    intendedUse: 'Running, travel security, festival/everyday crossbody carry.',
    tags: ['waist-pack', 'belt-bag', 'crossbody', 'sling', 'fanny-pack', 'bags'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_pck_welt_zip'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_base_depth', 'pom_bag_strap_length_max', 'pom_bag_strap_width', 'pom_bag_main_zip_opening'],
    primaryMaterialSlot: { code: 'FAB-WPK-01', name: '420D Crinkle Nylon / Ripstop with Water-Repellent Coating', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Front, top/bottom gussets, and side wings', guidance: 'Durable water-repellent woven shell.' },
    secondaryMaterialSlot: { code: 'MSH-WPK-02', name: '3D Spacer Air-Mesh Back Panel & Ripstop Interior Lining', type: 'lining', knitOrWoven: 'knit', placement: 'Body-contact back panel and interior divider pockets', guidance: 'Breathable padded back panel.' },
    coreConstruction: [
      { code: 'CON-WPK-01', category: 'Wing Anchors & Belt', area: 'Side-Wing Webbing Box-X & Elastic Strap Keeper Loops', description: 'Anchor 38mm webbing belt into reinforced side wings with Box-X lockstitch and bar-tacks; include elastic keeper loops so excess strap tail stays flat.', stitchIso: 'ISO 301 + ISO 304 Bar-Tack', seamIso: 'Bound Interior Gusset', edgeFinish: '100% bound interior seams', qc: 'Buckle engagement and side-wing tear test.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'bag_duffel',
  },
  {
    id: 'tpl_i07_padded_laptop_brief_sleeve',
    name: '360-Padded Technical Laptop Briefcase & Messenger Sleeve',
    productFamily: 'bags_carrying_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Laptop / Brief Bag',
    productSubtype: 'Foam-Bumper Executive Tech Brief with Luggage Pass-Through',
    productClassification: 'bag_pack_softgood',
    description: 'Protective laptop brief bag with 360-degree high-density foam bumper edging, plush brushed-tricot laptop compartment, front charger/cable organizer gusset, luggage trolley pass-through strap, and detachable shoulder strap.',
    intendedUse: 'Executive travel, coaching staff tech carry, and daily commuter protection.',
    tags: ['laptop-bag', 'briefcase', 'messenger', 'tech-sleeve', 'padded', 'bags'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_internal_laptop_sleeve'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_internal_laptop_sleeve', 'cmp_bag_ballistic_base_panel'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_base_depth', 'pom_bag_strap_length_max', 'pom_bag_handle_drop', 'pom_bag_main_zip_opening', 'pom_bag_laptop_sleeve_opening'],
    primaryMaterialSlot: { code: 'FAB-BRF-01', name: '840D Ballistic Nylon or Coated Canvas Exterior', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Front, back, gusset, and trolley strap', guidance: 'Structured abrasion-resistant exterior.' },
    secondaryMaterialSlot: { code: 'LIN-BRF-02', name: 'Scratch-Free Brushed Micro-Tricot Lining & 8mm Closed-Cell PE Foam', type: 'foam_padding', knitOrWoven: 'knit', placement: 'Main device compartment and perimeter impact bumper', guidance: 'Non-scratch fleece/tricot device lining.' },
    coreConstruction: [
      { code: 'CON-BRF-01', category: 'Padded Gusset & Trolley Strap', area: '360° Foam-Piped Perimeter Gusset & Rear Luggage Pass-Through', description: 'Construct perimeter gusset with internal foam bumper strip; bar-tack rear horizontal trolley pass-through band and metal swivel-hook D-rings.', stitchIso: 'ISO 301 + ISO 304 Bar-Tack', seamIso: 'Piped & Bound Gusset', edgeFinish: 'Grosgrain bound interior seams', qc: 'Verify 16-inch laptop clearance and corner impact padding.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'bag_tote',
  },
  {
    id: 'tpl_i08_wheeled_team_equipment_kit_bag',
    name: '90L Heavy-Duty Team Equipment & Match Kit Bag',
    productFamily: 'bags_carrying_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Sports Kit Bag',
    productSubtype: 'Structured Base-Skid Team Equipment Holdall',
    productClassification: 'bag_pack_softgood',
    description: 'High-volume 90L team equipment kit bag with PE board-stiffened bottom tray, external PVC skid rails, dual end-grab handles, top U-zip lid, internal mesh laundry pocket, and clear team ID window.',
    intendedUse: 'Club kit managers, matchday ball/uniform transport, and protective equipment.',
    tags: ['kit-bag', 'equipment-bag', 'team-bag', 'holdall', '90L', 'bags'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel'],
    compatibleComponentBlockIds: ['cmp_bag_webbing_buckle_system', 'cmp_bag_reinforced_haul_handle', 'cmp_bag_ballistic_base_panel'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_base_depth', 'pom_bag_strap_length_max', 'pom_bag_strap_width', 'pom_bag_handle_drop', 'pom_bag_main_zip_opening'],
    primaryMaterialSlot: { code: 'FAB-KIT-01', name: '1200D Heavy Polyester Oxford with PVC/TPU Backing', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Main kit bag body, lid, and end pockets', guidance: 'Heavy-gauge tear-resistant woven.' },
    extraBomSlots: [
      { partCode: 'BRD-BASE-01', category: 'reinforcement_other', name: '2.0mm Rigid PE Bottom Stiffener Board & Molded Base Skid Cleats', placement: 'Base tray floor', unit: 'sets', guidance: 'Prevents base sagging under heavy team kit load.' },
    ],
    coreConstruction: [
      { code: 'CON-KIT-01', category: 'Rigid Base & Heavy Webbing', area: 'Stiffened Base Tray, Molded Rivet/Stitch Skid Rails & End Haul Loops', description: 'Enclose PE stiffener board inside padded bottom floor sleeve; rivet/lockstitch exterior base skid rails and Box-X stitch all 4 carry handles.', stitchIso: 'ISO 301 Heavy Tex-70 Thread + ISO 304', seamIso: 'Piped Heavy Gusset', edgeFinish: 'Heavy woven binding on all interior edges', qc: '35kg drop and handle tensile load check.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'bag_duffel',
  },

  // ==========================================================================
  // GROUP J: OTHER APPAREL, SEWN ACCESSORIES & CUSTOM (7 Templates)
  // ==========================================================================
  {
    id: 'tpl_j01_touchscreen_running_gloves',
    name: 'Conductive-Tip Thermal Stretch Running & Field Gloves',
    productFamily: 'other_apparel_sewn_accessories',
    canonicalCategoryId: 'sewn_accessories',
    productType: 'Gloves',
    productSubtype: 'Fourchette-Finger Touchscreen Athletic Gloves',
    productClassification: 'sewn_accessory',
    description: 'Anatomical 5-finger athletic training and running gloves featuring conductive thumb/index fingertip panels, silicone grip palm print, articulated finger fourchettes, and double-layer fitted wrist cuff.',
    intendedUse: 'Cold-weather running, soccer field players, and cycling.',
    tags: ['gloves', 'running-gloves', 'touchscreen', 'accessories', 'winter'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: DUAL_COMPRESSION_SCALE,
    defaultComponentBlockIds: ['cmp_slv_rib_cuff'],
    compatibleComponentBlockIds: ['cmp_slv_rib_cuff'],
    pomDefinitionIds: ['pom_acc_length_total', 'pom_acc_width_top', 'pom_acc_width_bottom', 'pom_acc_palm_width', 'pom_acc_middle_finger_length'],
    primaryMaterialSlot: { code: 'FAB-GLV-01', name: 'Brushed-Back 4-Way Stretch Thermal Tricot', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Back of hand, palm, fourchettes, and wrist cuff', guidance: 'High-recovery 4-way stretch thermal knit.' },
    secondaryMaterialSlot: { code: 'TRM-CND-02', name: 'Conductive Touchscreen PU/Microfiber Fingertip Fabric & Pairing Clip', type: 'trim', knitOrWoven: 'woven', placement: 'Thumb and index fingertip pads + wrist pairing clip', guidance: 'Capacitive screen compatible.' },
    coreConstruction: [
      { code: 'CON-GLV-01', category: 'Glove Finger Fourchettes', area: 'Finger Fourchette Gussets, Set-In Thumb & Wrist Cuff', description: 'Sew narrow 2mm overlock/lockstitch finger fourchette strips between dorsal and palm panels; set articulated thumb piece and attach double-folded wrist cuff with mini pairing buckle.', stitchIso: 'ISO 504 Fine Overlock + ISO 301', seamIso: 'Narrow Glove Fourchette Seam', edgeFinish: 'Low-bulk interior fingertip seams', qc: 'Check finger stall lengths and conductive tip responsiveness.' },
    ],
    packagingMode: 'accessory_hanging_card',
    silhouetteVariant: 'accessory_pouch',
  },
  {
    id: 'tpl_j02_thermal_neck_gaiter_warmer',
    name: 'Contoured Fleece & Wind-Block Neck Gaiter / Warmer',
    productFamily: 'other_apparel_sewn_accessories',
    canonicalCategoryId: 'sewn_accessories',
    productType: 'Neck Gaiter / Warmer',
    productSubtype: 'Tubular Contoured-Hem Winter Neck Warmer',
    productClassification: 'sewn_accessory',
    description: 'Ergonomic cold-weather neck gaiter with contoured longer front bib drop, laser-perforated mouth breathing zone, flatlock rear seam, and rear toggle shock-cord cinch.',
    intendedUse: 'Winter running, cycling, alpine skiing, and outdoor training.',
    tags: ['neck-gaiter', 'neck-warmer', 'snood', 'winter', 'accessories'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    defaultComponentBlockIds: ['cmp_hem_shockcord_adjustable'],
    compatibleComponentBlockIds: ['cmp_hem_shockcord_adjustable', 'cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_acc_length_total', 'pom_acc_width_top', 'pom_acc_width_bottom'],
    primaryMaterialSlot: { code: 'FAB-GTR-01', name: 'Brushed Thermal Micro-Fleece or Merino Interlock', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Tubular neck gaiter body', guidance: 'Soft skin-friendly stretch thermal knit.' },
    coreConstruction: [
      { code: 'CON-GTR-01', category: 'Tubular Assembly', area: 'Center-Back Flatlock Seam & Top Shock-Cord Tunnel', description: 'Close center-back vertical seam with 6-thread flatlock (ISO 607); finish top edge with shock-cord casing and bottom edge with stretch coverstitch.', stitchIso: 'ISO 607 + ISO 406', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Chafe-free flatlock', qc: 'Verify stretch over head circumference.' },
    ],
    packagingMode: 'accessory_hanging_card',
    silhouetteVariant: 'accessory_pouch',
  },
  {
    id: 'tpl_j03_compression_arm_sleeves',
    name: 'Graduated UV & Muscle-Support Compression Arm Sleeves (Pair)',
    productFamily: 'other_apparel_sewn_accessories',
    canonicalCategoryId: 'sewn_accessories',
    productType: 'Arm Sleeves',
    productSubtype: 'Silicone-Gripper Bicep Tapered Arm Sleeves',
    productClassification: 'compression_performance',
    description: 'Anatomically tapered left/right compression arm sleeves with internal silicone bicep gripper elastic, flatlock seam construction, and UPF 50+ moisture-wicking stretch tricot.',
    intendedUse: 'Basketball, baseball, road cycling, marathon running, and sun protection.',
    tags: ['arm-sleeves', 'compression-sleeves', 'basketball', 'cycling', 'accessories'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: DUAL_COMPRESSION_SCALE,
    defaultComponentBlockIds: ['cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_hem_turned_coverstitch', 'cmp_slv_thumbhole_cuff'],
    pomDefinitionIds: ['pom_acc_length_total', 'pom_acc_width_top', 'pom_acc_width_bottom'],
    primaryMaterialSlot: { code: 'FAB-ARM-01', name: 'Warp-Knit Nylon/Spandex Compression Tricot', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Left and right tapered sleeve bodies', guidance: '4-way stretch compression tricot.' },
    extraBomSlots: [
      { partCode: 'ELA-SIL-01', category: 'elastic_tape', name: '15mm Soft Silicone-Dot Bicep Gripper Elastic', placement: 'Upper bicep opening interior', unit: 'm', guidance: 'Prevents sleeve slip during perspiration.' },
    ],
    coreConstruction: [
      { code: 'CON-ARM-01', category: 'Flatlock & Gripper', area: 'Lengthwise Flatlock Seam & Upper Bicep Silicone Elastic', description: 'Close tapered sleeve tube with 6-thread flatlock (ISO 607); attach silicone gripper elastic at upper bicep opening and twin-needle coverstitch wrist hem.', stitchIso: 'ISO 607 + ISO 406', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Flatlock interior', qc: 'Check graduated compression tension from wrist to bicep.' },
    ],
    packagingMode: 'accessory_hanging_card',
    silhouetteVariant: 'accessory_pouch',
  },
  {
    id: 'tpl_j04_compression_calf_leg_sleeves',
    name: 'Graduated Shin & Calf Compression Leg Sleeves (Pair)',
    productFamily: 'other_apparel_sewn_accessories',
    canonicalCategoryId: 'sewn_accessories',
    productType: 'Leg / Calf Sleeves',
    productSubtype: '2-Panel Ergonomic Calf & Shin Guard Sleeves',
    productClassification: 'compression_performance',
    description: '2-panel anatomical calf and shin compression sleeves combining a high-support calf back panel with a breathable shin panel (or shin-guard pocket slot) and upper/lower stay-put bands.',
    intendedUse: 'Running recovery, trail running, and soccer shin-guard retention.',
    tags: ['calf-sleeves', 'leg-sleeves', 'shin-sleeves', 'compression', 'accessories'],
    defaultTargetFit: 'unisex',
    sizeScaleType: 'alphabetic',
    defaultSizeScale: DUAL_COMPRESSION_SCALE,
    defaultComponentBlockIds: ['cmp_hem_turned_coverstitch'],
    compatibleComponentBlockIds: ['cmp_hem_turned_coverstitch'],
    pomDefinitionIds: ['pom_acc_length_total', 'pom_acc_width_top', 'pom_acc_width_bottom'],
    primaryMaterialSlot: { code: 'FAB-CLF-01', name: 'High-Modulus Graduated Compression Knit', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Front shin and rear calf panels', guidance: 'Firm graduated recovery compression knit.' },
    coreConstruction: [
      { code: 'CON-CLF-01', category: '2-Panel Flatlock', area: 'Medial & Lateral Flatlock Seams & Top/Bottom Bands', description: 'Join sculpted front shin and rear calf panels with medial/lateral 6-thread flatlock seams; finish top below-knee band and ankle cuff.', stitchIso: 'ISO 607 + ISO 406', seamIso: 'FSa-1 Flat Seam', edgeFinish: 'Chafe-free flatlock', qc: 'Verify ankle opening stretches over heel without seam cracking.' },
    ],
    packagingMode: 'accessory_hanging_card',
    silhouetteVariant: 'accessory_pouch',
  },
  {
    id: 'tpl_j05_terry_athletic_wristbands',
    name: 'Heavyweight Loop-Terry Sweatbands / Wristbands',
    productFamily: 'other_apparel_sewn_accessories',
    canonicalCategoryId: 'sewn_accessories',
    productType: 'Wristbands / Headbands',
    productSubtype: 'Double-Layer Tubular Elastic Terry Sweatbands',
    productClassification: 'sewn_accessory',
    description: 'Absorbent double-layer cotton-blend loop-terry athletic wristbands/headbands with high-recovery elastane plaiting and direct embroidery branding slot.',
    intendedUse: 'Tennis, basketball, fitness training, and team accessories.',
    tags: ['wristband', 'sweatband', 'headband', 'terry', 'tennis', 'accessories'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    defaultComponentBlockIds: [],
    compatibleComponentBlockIds: [],
    pomDefinitionIds: ['pom_acc_length_total', 'pom_acc_width_top', 'pom_acc_width_bottom'],
    primaryMaterialSlot: { code: 'KNT-TRY-01', name: 'Heavyweight Combed Cotton / Nylon / Elastane Loop Terry', type: 'shell_fabric', knitOrWoven: 'knit', placement: 'Double-layer tubular sweatband body', guidance: 'High-absorbency elastic loop terry.' },
    coreConstruction: [
      { code: 'CON-WRS-01', category: 'Tubular Closing', area: 'Invisible Turned Closing Seam', description: 'Fold tubular terry band into double layer and close transverse seam on interior so no seam edge contacts wrist.', stitchIso: 'ISO 504 / Linking Stitch', seamIso: 'Enclosed Tubular Join', edgeFinish: 'Concealed interior seam', qc: 'Verify recovery after 150% stretch.' },
    ],
    packagingMode: 'accessory_hanging_card',
    silhouetteVariant: 'accessory_pouch',
  },
  {
    id: 'tpl_j06_zippered_tech_organizer_pouch',
    name: 'Structured Clamshell Tech & First-Aid Organizer Pouch',
    productFamily: 'other_apparel_sewn_accessories',
    canonicalCategoryId: 'bags_packs',
    productType: 'Pouches / Organizers',
    productSubtype: 'Padded Zip-Around Utility & Cable Pouch',
    productClassification: 'sewn_accessory',
    description: 'Compact structured zip-around utility pouch with foam-padded walls, internal elastic cable/tool loops, zippered mesh divider pocket, and exterior webbing grab loop.',
    intendedUse: 'Tech cable organizer, athletic trainer first-aid kit, dopp kit, and travel pouch.',
    tags: ['pouch', 'organizer', 'tech-pouch', 'dopp-kit', 'softgoods', 'accessories'],
    defaultTargetFit: 'accessory_one_size',
    sizeScaleType: 'one_size',
    defaultSizeScale: BAG_ONE_SIZE_SCALE,
    sectionApplicabilityOverrides: { size_system: 'optional' },
    defaultComponentBlockIds: ['cmp_bag_ballistic_base_panel', 'cmp_pck_welt_zip'],
    compatibleComponentBlockIds: ['cmp_bag_ballistic_base_panel', 'cmp_bag_webbing_buckle_system', 'cmp_pck_welt_zip'],
    pomDefinitionIds: ['pom_bag_height', 'pom_bag_width', 'pom_bag_base_depth', 'pom_bag_main_zip_opening'],
    primaryMaterialSlot: { code: 'FAB-PCH-01', name: '500D Cordura / Ripstop Nylon with EVA Foam Wall Padding', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'Exterior clamshell shells and zipper gusset', guidance: 'Water-resistant structured woven.' },
    secondaryMaterialSlot: { code: 'LIN-PCH-02', name: '210D Ripstop Lining, Mesh Pocket & Woven Elastic Organizer Loops', type: 'lining', knitOrWoven: 'woven', placement: 'Interior wall dividers and elastic loops', guidance: 'Contrast interior lining.' },
    coreConstruction: [
      { code: 'CON-PCH-01', category: 'Clamshell & Elastic Loops', area: 'Zip-Around Gusset, Internal Elastic Loops & Grosgrain Seam Binding', description: 'Bar-tack segmented elastic loops onto interior backing panel; assemble clamshell zipper gusset and bind all interior raw edges with 18mm grosgrain tape.', stitchIso: 'ISO 301 + ISO 304 Bar-Tack', seamIso: 'BSa-1 Bound Clamshell Seam', edgeFinish: '100% bound interior seams', qc: 'Smooth zipper corner radius movement.' },
    ],
    packagingMode: 'bag_flat_packed',
    silhouetteVariant: 'accessory_pouch',
  },
  {
    id: 'tpl_j07_custom_blank_sewn_product',
    name: 'User-Defined Custom Apparel or Sewn Product Blueprint',
    productFamily: 'other_apparel_sewn_accessories',
    canonicalCategoryId: 'custom_category',
    productType: 'Custom Sewn Product',
    productSubtype: 'Configurable Blank Technical Specification Blueprint',
    productClassification: 'custom_user_defined',
    description: 'Flexible, fully configurable master blueprint for specialized apparel, protective gear, softgoods, or novel sewn products not covered by standard silhouettes — includes custom specification section and custom field extensibility.',
    intendedUse: 'Bespoke technical garments, specialized protective sleeves, novel softgoods, and R&D prototypes.',
    tags: ['custom', 'bespoke', 'prototype', 'blank-blueprint', 'sewn-product'],
    defaultTargetFit: 'custom',
    sizeScaleType: 'custom',
    defaultSizeScale: ALPHA_SIZES_UNISEX,
    sectionApplicabilityOverrides: { custom_sections: 'required' },
    defaultComponentBlockIds: [],
    compatibleComponentBlockIds: [
      'cmp_neck_crew_rib',
      'cmp_neck_stand_collar',
      'cmp_cls_cf_full_zip',
      'cmp_pck_welt_zip',
      'cmp_bag_webbing_buckle_system',
      'cmp_bag_ballistic_base_panel',
    ],
    pomDefinitionIds: ['pom_acc_length_total', 'pom_acc_width_top', 'pom_acc_width_bottom'],
    primaryMaterialSlot: { code: 'FAB-CST-01', name: 'Primary Custom Shell / Substrate Material', type: 'shell_fabric', knitOrWoven: 'woven', placement: 'User-defined primary structural panels', guidance: 'Define exact substrate type, weight, width, and performance requirements.' },
    coreConstruction: [
      { code: 'CON-CST-01', category: 'Custom Structural Assembly', area: 'Primary Structural Seam & Reinforcement', description: 'Define exact ISO 4915 stitch formation, ISO 4916 seam configuration, seam allowance, and SPI for your custom product.', stitchIso: 'ISO 301 / ISO 514 (User-Specified)', seamIso: 'SSa-1 / Custom Seam', edgeFinish: 'User-specified edge finish', qc: 'User-defined prototype inspection criteria.' },
    ],
    packagingMode: 'custom',
    silhouetteVariant: 'accessory_pouch',
    customSections: [
      {
        id: 'csec_custom_proto_01',
        title: 'Custom Product Engineering & Prototype Notes',
        description: 'Dedicated specification section for novel product geometry, hardware interfaces, or specialized assembly steps.',
        fields: [
          {
            id: 'cfld_proto_substrate',
            key: 'specialized_substrate_interface',
            label: 'Specialized Substrate / Hardware Interface Requirement',
            fieldType: 'text',
            value: {
              value: null,
              origin: 'missing',
              verificationStatus: 'unverified',
              updatedAt: SYSTEM_TIMESTAMP,
              updatedBy: 'system_architect',
            },
            unit: '',
            required: false,
          },
        ],
      },
    ],
  },
];

export const BUILTIN_PRODUCT_TEMPLATE_CATALOG: ProductTemplateBlueprint[] =
  BUILTIN_TEMPLATE_SEEDS.map((seed) =>
    ProductTemplateBlueprintSchema.parse(expandSeedToBlueprint(seed))
  );

export const BUILTIN_TEMPLATES_BY_ID: Record<string, ProductTemplateBlueprint> = Object.fromEntries(
  BUILTIN_PRODUCT_TEMPLATE_CATALOG.map((tpl) => [tpl.id, tpl])
);

export function getBuiltinTemplateById(
  templateId: string
): ProductTemplateBlueprint | undefined {
  return BUILTIN_TEMPLATES_BY_ID[templateId];
}

export function getTemplateCatalogCoverageSummary(): {
  totalTemplates: number;
  publishedTemplates: number;
  byFamily: Record<TemplateProductFamilyId, number>;
} {
  const byFamily = {} as Record<TemplateProductFamilyId, number>;
  for (const famId of Object.keys(TEMPLATE_PRODUCT_FAMILY_METADATA) as TemplateProductFamilyId[]) {
    byFamily[famId] = 0;
  }
  for (const tpl of BUILTIN_PRODUCT_TEMPLATE_CATALOG) {
    byFamily[tpl.productFamily] = (byFamily[tpl.productFamily] ?? 0) + 1;
  }
  return {
    totalTemplates: BUILTIN_PRODUCT_TEMPLATE_CATALOG.length,
    publishedTemplates: BUILTIN_PRODUCT_TEMPLATE_CATALOG.filter(
      (t) => t.publicationStatus === 'published'
    ).length,
    byFamily,
  };
}

export { TEMPLATE_PRODUCT_FAMILY_METADATA };

