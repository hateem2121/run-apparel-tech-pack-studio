import { z } from 'zod';
import { IsoDateSchema } from './sampleSchemas';

/**
 * Market, traceability and chemical records (gap list items 2, 3, 5, 6, 13).
 * Kept free of imports from `schemas.ts` so that file can include these schemas.
 *
 * Sources read 29 Nov 2026: Commission Regulation (EU) 2024/2462 (PFHxA: 25 ppb, and 1 000 ppb
 * for related substances, in clothing from 10 Oct 2026, measured in homogeneous material);
 * CBP "Uyghur Forced Labor Prevention Act" page (rebuttable presumption for goods made wholly
 * or in part in the XUAR or by an entity on the UFLPA Entity List).
 */

export const TargetMarketSchema = z.enum(['EU', 'UK', 'US', 'CA', 'SA', 'AE', 'AU', 'NZ', 'JP', 'PK', 'ROW', 'CUSTOM']);
export type TargetMarket = z.infer<typeof TargetMarketSchema>;

export const TARGET_MARKET_LABELS: Record<TargetMarket, string> = {
  EU: 'European Union',
  UK: 'United Kingdom',
  US: 'United States',
  CA: 'Canada',
  SA: 'Saudi Arabia',
  AE: 'United Arab Emirates',
  AU: 'Australia',
  NZ: 'New Zealand',
  JP: 'Japan',
  PK: 'Pakistan (local)',
  ROW: 'Rest of world',
  CUSTOM: 'Not listed — type your own…',
};

/** ISO 3166-1 alpha-2, or empty while unknown. */
export const CountryCodeSchema = z.union([
  z.literal(''),
  z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country code such as PK'),
]);

export const EconomicOperatorSchema = z.object({
  name: z.string().max(140).default(''),
  /** Registered trade name or registered trade mark, when different from the name (GPSR Article 9(6)). */
  tradeName: z.string().max(140).default(''),
  postalAddress: z.string().max(400).default(''),
  countryCode: CountryCodeSchema.default(''),
  email: z.string().max(140).default(''),
  website: z.string().max(200).default(''),
  phone: z.string().max(40).default(''),
});
export type EconomicOperator = z.infer<typeof EconomicOperatorSchema>;

export const ProductionOrderSchema = z.object({
  id: z.string().min(1),
  orderReference: z.string().max(60).default(''),
  batchOrLotNumber: z.string().max(60).default(''),
  quantity: z.number().int().min(0).nullable().default(null),
  factoryName: z.string().max(140).default(''),
  factoryCountryCode: CountryCodeSchema.default(''),
  productionStartOn: IsoDateSchema.optional(),
  productionEndOn: IsoDateSchema.optional(),
  notes: z.string().max(300).default(''),
});
export type ProductionOrder = z.infer<typeof ProductionOrderSchema>;

export const CertificateSchemeSchema = z.enum([
  'oeko_tex_standard_100',
  'oeko_tex_made_in_green',
  'oeko_tex_eco_passport',
  'bluesign_product',
  'gots',
  'ocs',
  'grs',
  'rcs',
  'materials_matter',
  'rws',
  'rds',
  'fsc',
  'better_cotton',
  'cradle_to_cradle',
  'eu_ecolabel',
  'other',
]);
export type CertificateScheme = z.infer<typeof CertificateSchemeSchema>;

/**
 * Schemes offered in the studio UI. GOTS is intentionally omitted per RUN APPAREL's
 * 4 Nov 2026 policy (never imply RUN holds GOTS certification); legacy saved records
 * containing 'gots' still parse safely via CertificateSchemeSchema above.
 */
export const SELECTABLE_CERTIFICATE_SCHEMES: readonly CertificateScheme[] = CertificateSchemeSchema.options.filter(
  (scheme) => scheme !== 'gots',
);

export const CERTIFICATE_SCHEME_LABELS: Record<CertificateScheme, string> = {
  oeko_tex_standard_100: 'OEKO-TEX STANDARD 100',
  oeko_tex_made_in_green: 'OEKO-TEX MADE IN GREEN',
  oeko_tex_eco_passport: 'OEKO-TEX ECO PASSPORT',
  bluesign_product: 'bluesign PRODUCT',
  gots: 'GOTS (Global Organic Textile Standard)',
  ocs: 'OCS (Organic Content Standard)',
  grs: 'GRS (Global Recycled Standard)',
  rcs: 'RCS (Recycled Claim Standard)',
  materials_matter: 'Textile Exchange Materials Matter Standard',
  rws: 'RWS (Responsible Wool Standard)',
  rds: 'RDS (Responsible Down Standard)',
  fsc: 'FSC',
  better_cotton: 'Better Cotton',
  cradle_to_cradle: 'Cradle to Cradle Certified',
  eu_ecolabel: 'EU Ecolabel',
  other: 'Other scheme',
};

export const CertificateRecordSchema = z.object({
  id: z.string().min(1),
  scheme: CertificateSchemeSchema,
  schemeName: z.string().max(120).default(''),
  certificateNumber: z.string().max(80).default(''),
  holder: z.string().max(140).default(''),
  scope: z.string().max(300).default(''),
  validFrom: IsoDateSchema.optional(),
  validUntil: IsoDateSchema.optional(),
  assetId: z.string().optional(),
});
export type CertificateRecord = z.infer<typeof CertificateRecordSchema>;

export const TestScopeSchema = z.enum([
  'pfas_total_fluorine',
  'pfas_targeted',
  'pfhxa',
  'rsl_screening',
  'azo_dyes',
  'formaldehyde',
  'heavy_metals',
  'lead_substrate',
  'phthalates',
  'nickel_release',
  'apeo_npeo',
  'flammability',
  'colourfastness',
  'dimensional_stability',
  'other',
]);
export type TestScope = z.infer<typeof TestScopeSchema>;

export const TEST_SCOPE_LABELS: Record<TestScope, string> = {
  pfas_total_fluorine: 'PFAS: total fluorine',
  pfas_targeted: 'PFAS: targeted substances',
  pfhxa: 'PFHxA and related substances',
  rsl_screening: 'Restricted substances screening',
  azo_dyes: 'Azo dyes (arylamines)',
  formaldehyde: 'Formaldehyde',
  heavy_metals: 'Heavy metals',
  lead_substrate: 'Lead in substrate',
  phthalates: 'Phthalates',
  nickel_release: 'Nickel release',
  apeo_npeo: 'APEO / NPEO',
  flammability: 'Flammability',
  colourfastness: 'Colourfastness',
  dimensional_stability: 'Dimensional stability',
  other: 'Other test',
};

export const TestReportSchema = z.object({
  id: z.string().min(1),
  scope: TestScopeSchema,
  customScopeLabel: z.string().max(120).optional(),
  laboratory: z.string().max(140).default(''),
  reportNumber: z.string().max(80).default(''),
  issuedOn: IsoDateSchema.optional(),
  method: z.string().max(140).default(''),
  result: z.enum(['pass', 'fail', 'see_report']).default('see_report'),
  measuredValue: z.number().nullable().default(null),
  unit: z.enum(['ppb', 'ppm', 'mg_kg', 'percent', 'other']).default('ppm'),
  limitText: z.string().max(140).default(''),
  assetId: z.string().optional(),
});
export type TestReport = z.infer<typeof TestReportSchema>;

export const PfasStatusSchema = z.enum([
  'not_assessed',
  'no_intentionally_added_pfas',
  'tested_below_limits',
  'contains_pfas',
]);
export type PfasStatus = z.infer<typeof PfasStatusSchema>;

export const PFAS_STATUS_LABELS: Record<PfasStatus, string> = {
  not_assessed: 'Not assessed',
  no_intentionally_added_pfas: 'Supplier declares no intentionally added PFAS',
  tested_below_limits: 'Tested below the limits',
  contains_pfas: 'Contains PFAS',
};

export const RslStatusSchema = z.enum(['not_assessed', 'conforms', 'does_not_conform']);
export type RslStatus = z.infer<typeof RslStatusSchema>;

export const FiberSourcingSchema = z.object({
  /** Must match a fibre name in the material's composition. */
  fiberName: z.string().min(1).max(80),
  recycledPct: z.number().min(0).max(100).default(0),
  recycledSource: z.enum(['pre_consumer', 'post_consumer', 'mixed', 'unknown']).default('unknown'),
  organicPct: z.number().min(0).max(100).default(0),
  certificateId: z.string().optional(),
});
export type FiberSourcing = z.infer<typeof FiberSourcingSchema>;

export const SupplyChainTierSchema = z.enum([
  'garment_assembly',
  'printing_embroidery',
  'fabric_mill',
  'dyeing_finishing',
  'yarn_spinning',
  'fibre_processing',
  'raw_fibre_origin',
  'trim_supplier',
]);
export type SupplyChainTier = z.infer<typeof SupplyChainTierSchema>;

export const SUPPLY_CHAIN_TIER_LABELS: Record<SupplyChainTier, string> = {
  garment_assembly: 'Garment making',
  printing_embroidery: 'Printing or embroidery',
  fabric_mill: 'Fabric mill',
  dyeing_finishing: 'Dyeing and finishing',
  yarn_spinning: 'Yarn spinning',
  fibre_processing: 'Fibre processing',
  raw_fibre_origin: 'Raw fibre origin',
  trim_supplier: 'Trim supplier',
};

export const SupplyChainEntrySchema = z.object({
  id: z.string().min(1),
  tier: SupplyChainTierSchema,
  name: z.string().max(140).default(''),
  countryCode: CountryCodeSchema.default(''),
  region: z.string().max(100).default(''),
  notes: z.string().max(300).default(''),
  evidenceAssetIds: z.array(z.string()).default([]),
});
export type SupplyChainEntry = z.infer<typeof SupplyChainEntrySchema>;

export const MaterialComplianceSchema = z.object({
  pfasStatus: PfasStatusSchema.default('not_assessed'),
  rslStatus: RslStatusSchema.default('not_assessed'),
  rslReference: z.string().max(80).default('AFIRM RSL 2026 (version 11)'),
  fiberSourcing: z.array(FiberSourcingSchema).default([]),
  certificates: z.array(CertificateRecordSchema).default([]),
  testReports: z.array(TestReportSchema).default([]),
  supplyChain: z.array(SupplyChainEntrySchema).default([]),
});
export type MaterialCompliance = z.infer<typeof MaterialComplianceSchema>;

/**
 * Care instructions in the FTC's defined terms (16 CFR 423, Appendix A, read 29 Nov 2026):
 * cold is up to 30 °C, warm 31 to 44 °C, hot 45 to 63 °C.
 */
export const CareInstructionsSchema = z.object({
  wash: z.enum(['machine', 'hand', 'do_not_wash']).default('machine'),
  waterTemperature: z.enum(['any', 'hot', 'warm', 'cold']).default('cold'),
  cycle: z.enum(['normal', 'permanent_press', 'delicate']).default('normal'),
  bleach: z.enum(['any', 'non_chlorine', 'none']).default('non_chlorine'),
  drying: z
    .enum([
      'tumble_any',
      'tumble_medium',
      'tumble_low',
      'tumble_no_heat',
      'line_dry',
      'line_dry_shade',
      'drip_dry',
      'dry_flat',
    ])
    .default('tumble_low'),
  ironing: z.enum(['not_needed', 'any', 'warm', 'cool', 'do_not_iron']).default('cool'),
  dryCleaning: z.enum(['not_stated', 'any_solvent', 'petroleum_only', 'do_not']).default('not_stated'),
  extraInstructions: z.array(z.string().max(80)).max(6).default([]),
  /** The ISO 3758 symbol row as the label supplier should draw it, written by the user. */
  iso3758SymbolNote: z.string().max(160).default(''),
});
export type CareInstructions = z.infer<typeof CareInstructionsSchema>;

/**
 * Children's sizes in US order, used to work out which drawstring and sleepwear rules apply.
 * Read 29 Nov 2026: CPSC "Drawstrings in Children's Upper Outerwear" and 16 CFR 1120.3(b) (hood and neck
 * drawstrings banned in 2T to 12; waist and bottom drawstrings in 2T to 16 at most 3 in outside the channel,
 * no toggles or knots, continuous strings bar-tacked); Health Canada notice of 4 July 2023 (hood and neck
 * banned from newborn to 12; the same waist and bottom limits, 76.2 mm); 16 CFR 1615 and 1616 (children's
 * sleepwear up to 6X and 7 to 14); 16 CFR 1610 (Class 3 fabric may not be used in clothing).
 */
export const CHILD_SIZE_SCALE = [
  'NB',
  '0-3M',
  '3-6M',
  '6-9M',
  '9-12M',
  '12-18M',
  '18-24M',
  '2T',
  '3T',
  '4T',
  '5T',
  '4',
  '5',
  '6',
  '6X',
  '7',
  '8',
  '10',
  '12',
  '14',
  '16',
] as const;
export type ChildSize = (typeof CHILD_SIZE_SCALE)[number];

export const DrawstringSchema = z.object({
  id: z.string().min(1),
  location: z.enum(['hood_neck', 'waist', 'bottom_hem', 'other']),
  customLocationLabel: z.string().max(120).optional(),
  /** Length outside the channel with the garment expanded to its fullest width. */
  lengthOutsideChannelMm: z.number().min(0).nullable().default(null),
  hasToggleOrKnot: z.boolean().default(false),
  isContinuous: z.boolean().default(false),
  bartacked: z.boolean().default(false),
  notes: z.string().max(200).default(''),
});
export type Drawstring = z.infer<typeof DrawstringSchema>;

export const ChildSafetySchema = z.object({
  isChildrensProduct: z.boolean().default(false),
  youngestSize: z.enum(CHILD_SIZE_SCALE).optional(),
  oldestSize: z.enum(CHILD_SIZE_SCALE).optional(),
  isUpperOuterwear: z.boolean().default(false),
  drawstrings: z.array(DrawstringSchema).default([]),
  isSleepwear: z.boolean().default(false),
  isTightFitting: z.boolean().default(false),
  /** Children's Product Certificate (US). */
  cpcReference: z.string().max(80).default(''),
  cpcIssuedOn: IsoDateSchema.optional(),
  cpcLaboratory: z.string().max(140).default(''),
  cpcAssetId: z.string().optional(),
});
export type ChildSafety = z.infer<typeof ChildSafetySchema>;

export const PackagingComponentSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['polybag', 'carton', 'hangtag', 'tissue', 'sticker', 'hanger', 'clip', 'insert', 'other']),
  customKindLabel: z.string().max(120).optional(),
  material: z
    .enum([
      'ldpe',
      'hdpe',
      'pp',
      'pet',
      'other_plastic',
      'paper',
      'cardboard',
      'textile',
      'metal',
      'wood',
      'mixed',
      'unknown',
    ])
    .default('unknown'),
  customMaterialLabel: z.string().max(120).optional(),
  weightGrams: z.number().min(0).nullable().default(null),
  /** Share of post-consumer recycled content (PPWR Article 7 counts post-consumer plastic only). */
  postConsumerRecycledPct: z.number().min(0).max(100).default(0),
  recyclable: z.enum(['yes', 'no', 'unknown']).default('unknown'),
  reusable: z.boolean().default(false),
  /** What is printed on it: maker, batch, material marking. */
  marking: z.string().max(200).default(''),
  supplier: z.string().max(140).default(''),
});
export type PackagingComponent = z.infer<typeof PackagingComponentSchema>;

export const PLASTIC_PACKAGING_MATERIALS = new Set<PackagingComponent['material']>([
  'ldpe',
  'hdpe',
  'pp',
  'pet',
  'other_plastic',
]);

export const EndOfLifeSchema = z.object({
  designedForDisassembly: z.boolean().default(false),
  trimsRemovable: z.enum(['yes', 'no', 'unknown']).default('unknown'),
  durabilityNote: z.string().max(300).default(''),
  repairInformation: z.string().max(300).default(''),
  recyclabilityNote: z.string().max(300).default(''),
});
export type EndOfLife = z.infer<typeof EndOfLifeSchema>;

export const BODY_DIMENSIONS = [
  'height',
  'chest_girth',
  'bust_girth',
  'waist_girth',
  'hip_girth',
  'inside_leg_length',
  'neck_girth',
  'head_girth',
  'hand_girth',
  'foot_length',
] as const;
export type BodyDimension = (typeof BODY_DIMENSIONS)[number];

export const BODY_DIMENSION_LABELS: Record<BodyDimension, string> = {
  height: 'Height',
  chest_girth: 'Chest',
  bust_girth: 'Bust',
  waist_girth: 'Waist',
  hip_girth: 'Hip',
  inside_leg_length: 'Inside leg',
  neck_girth: 'Neck',
  head_girth: 'Head',
  hand_girth: 'Hand',
  foot_length: 'Foot',
};

export const BodyRangeSchema = z.object({
  min: z.number().positive().nullable().default(null),
  max: z.number().positive().nullable().default(null),
});

/** Size label body dimensions in centimetres, chosen by the user (the ISO 8559-2:2025 text was not read). */
export const SizeLabelSchema = z.object({
  dimensions: z.array(z.enum(BODY_DIMENSIONS)).max(3).default([]),
  valuesBySize: z.record(z.string(), z.record(z.string(), BodyRangeSchema)).default({}),
});
export type SizeLabel = z.infer<typeof SizeLabelSchema>;

export const ComplianceProfileSchema = z.object({
  targetMarkets: z.array(TargetMarketSchema).default([]),
  /** EU countries the style is sold in; their official languages go on the EU label. Empty means all 24. */
  euMemberStates: z.array(z.string().regex(/^[A-Z]{2}$/)).default([]),
  countryOfOriginCode: CountryCodeSchema.default(''),
  manufacturer: EconomicOperatorSchema.optional(),
  euResponsiblePerson: EconomicOperatorSchema.optional(),
  ukResponsiblePerson: EconomicOperatorSchema.optional(),
  usRnNumber: z.string().max(12).default(''),
  usCompanyName: z.string().max(140).default(''),
  canadaCaNumber: z.string().max(12).default(''),
  canadaDealer: EconomicOperatorSchema.optional(),
  saudiSupplier: EconomicOperatorSchema.optional(),
  saudiCommercialRegistration: z.string().max(20).default(''),
  saudiImporter: EconomicOperatorSchema.optional(),
  uaeImporter: EconomicOperatorSchema.optional(),
  /** Finishing or treatment named on the Saudi label, such as "water-repellent finish". */
  treatmentDescription: z.string().max(140).default(''),
  careInstructions: CareInstructionsSchema.optional(),
  childSafety: ChildSafetySchema.optional(),
  /** US flammability class of the outer fabric (16 CFR 1610). */
  flammabilityClass: z.enum(['not_tested', 'class_1', 'class_2', 'class_3']).default('not_tested'),
  packagingComponents: z.array(PackagingComponentSchema).default([]),
  endOfLife: EndOfLifeSchema.optional(),
  sizeLabel: SizeLabelSchema.optional(),
  /** Identifiers for a product passport (ESPR (EU) 2024/1781, Annex III points (b), (c), (d), (g), (j)). */
  passportIdentifiers: z
    .object({
      uniqueProductIdentifier: z.string().max(80).default(''),
      gtin: z
        .string()
        .regex(/^(\d{8}|\d{12,14})?$/, 'A GTIN has 8, 12, 13 or 14 digits')
        .default(''),
      commodityCode: z
        .string()
        .regex(/^(\d{6,10})?$/, 'Use the 6 to 10 digit HS or TARIC code')
        .default(''),
      manufacturerOperatorId: z.string().max(40).default(''),
      importerName: z.string().max(140).default(''),
      importerEori: z.string().max(17).default(''),
    })
    .optional(),
  /** Who checked the drafted Arabic headings and country names, and when. */
  arabicReviewedBy: z.string().max(120).default(''),
  arabicReviewedOn: IsoDateSchema.optional(),
  /** Which studio account recorded the Arabic check, and when: written only by the server. */
  arabicReviewRecordedByUserId: z.string().max(80).optional(),
  arabicReviewRecordedAt: z.string().max(40).optional(),
  /** Grams per finished garment, keyed by size code. */
  garmentWeightsGrams: z.record(z.string(), z.number().positive()).default({}),
  productionOrders: z.array(ProductionOrderSchema).default([]),
  /** Custom market name when CUSTOM is selected. */
  customMarketLabel: z.string().max(120).optional(),
  /** Certificates for the finished garment. */
  productCertificates: z.array(CertificateRecordSchema).default([]),
});
export type ComplianceProfile = z.infer<typeof ComplianceProfileSchema>;

/**
 * The person who checked the Arabic text is typed in (it may be a translator outside the studio); the
 * account that recorded it and the time are stamped here on the server, never taken from the browser.
 */
export function stampArabicReviewOnSave(
  existing: ComplianceProfile | undefined,
  incoming: ComplianceProfile | undefined,
  actorUserId: string,
  nowIso: string,
): ComplianceProfile | undefined {
  if (!incoming) return incoming;
  const { arabicReviewRecordedByUserId: _by, arabicReviewRecordedAt: _at, ...rest } = incoming;
  const reviewer = incoming.arabicReviewedBy.trim();
  if (!reviewer) return rest;
  const unchanged =
    existing &&
    existing.arabicReviewedBy.trim() === reviewer &&
    existing.arabicReviewedOn === incoming.arabicReviewedOn;
  return unchanged && existing.arabicReviewRecordedByUserId
    ? {
        ...rest,
        arabicReviewRecordedByUserId: existing.arabicReviewRecordedByUserId,
        arabicReviewRecordedAt: existing.arabicReviewRecordedAt,
      }
    : { ...rest, arabicReviewRecordedByUserId: actorUserId, arabicReviewRecordedAt: nowIso };
}
