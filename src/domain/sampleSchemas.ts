import { z } from 'zod';

/**
 * Sample rounds and fit sessions (gap list item 1, with item 20 sign-off and the
 * item 18 virtual sample reusing the same record).
 *
 * Kept free of imports from `schemas.ts` so that file can include these schemas
 * without a circular import.
 *
 * Practice followed (read 29 Nov 2026): Wave PLM "How to Run a Fit Session" (log each
 * round against the pack version the sample was cut from; actual next to target;
 * comments as section, issue, requested change and priority; photos on the
 * measurement), and Techpacker "End to end garment fitting and fit sign off
 * process" (the spec sheet must reflect every measurement change).
 */

export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const IsoDateSchema = z.string().regex(ISO_DATE_PATTERN, 'Use the date format YYYY-MM-DD');

export const SampleStageSchema = z.enum([
  'proto',
  'fit',
  'salesman',
  'size_set',
  'pre_production',
  'top_of_production',
  'shipment',
  'virtual',
]);
export type SampleStage = z.infer<typeof SampleStageSchema>;

export const SAMPLE_STAGE_LABELS: Record<SampleStage, string> = {
  proto: 'Proto sample',
  fit: 'Fit sample',
  salesman: 'Salesman sample',
  size_set: 'Size set',
  pre_production: 'Pre-production (PP) sample',
  top_of_production: 'Top of production (TOP) sample',
  shipment: 'Shipment sample',
  virtual: 'Virtual (3D) sample',
};

export const SampleDecisionSchema = z.enum(['pending', 'approved', 'approved_with_changes', 'rejected', 'cancelled']);
export type SampleDecision = z.infer<typeof SampleDecisionSchema>;

export const SAMPLE_DECISION_LABELS: Record<SampleDecision, string> = {
  pending: 'Waiting for review',
  approved: 'Approved',
  approved_with_changes: 'Approved with changes',
  rejected: 'Rejected, new sample needed',
  cancelled: 'Cancelled',
};

export const FitCommentCategorySchema = z.enum([
  'fit',
  'pattern',
  'construction',
  'fabric',
  'design_change',
  'preference',
]);
export type FitCommentCategory = z.infer<typeof FitCommentCategorySchema>;

export const FIT_COMMENT_CATEGORY_LABELS: Record<FitCommentCategory, string> = {
  fit: 'Fit',
  pattern: 'Pattern',
  construction: 'Construction',
  fabric: 'Fabric',
  design_change: 'Design change',
  preference: 'Preference (not a fit fault)',
};

export const FitCommentPrioritySchema = z.enum(['high', 'medium', 'low']);
export type FitCommentPriority = z.infer<typeof FitCommentPrioritySchema>;

export const PhotoAnnotationKindSchema = z.enum(['pin', 'arrow']);
export type PhotoAnnotationKind = z.infer<typeof PhotoAnnotationKindSchema>;

export const PhotoAnnotationSchema = z.object({
  id: z.string().min(1),
  kind: PhotoAnnotationKindSchema,
  number: z.number().int().min(1),
  /** Normalized 0..100 percentage coordinates on the photo. */
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  /** Optional normalized 0..100 arrow tip coordinates when kind is "arrow". */
  x2: z.number().min(0).max(100).optional(),
  y2: z.number().min(0).max(100).optional(),
  note: z.string().max(300).default(''),
});
export type PhotoAnnotation = z.infer<typeof PhotoAnnotationSchema>;

export const PhotoAnnotationsMapSchema = z.record(z.string(), z.array(PhotoAnnotationSchema));
export type PhotoAnnotationsMap = z.infer<typeof PhotoAnnotationsMapSchema>;

export const SampleSizeMeasurementSchema = z.object({
  specValue: z.number().nullable(),
  measuredValue: z.number().nullable().default(null),
  requestedSpecValue: z.number().nullable().default(null),
  changeAppliedAt: z.string().optional(),
  changeAppliedByUserId: z.string().optional(),
});
export type SampleSizeMeasurement = z.infer<typeof SampleSizeMeasurementSchema>;

export const SampleMeasurementSchema = z.object({
  pomId: z.string().min(1),
  /** Snapshots taken when the round was created, so later spec edits never rewrite the record. */
  pomCode: z.string().max(32),
  pomName: z.string().max(140),
  unit: z.enum(['cm', 'mm', 'in']),
  specValue: z.number().nullable(),
  toleranceMinus: z.number().nullable(),
  tolerancePlus: z.number().nullable(),
  measuredValue: z.number().nullable().default(null),
  note: z.string().max(300).default(''),
  /** The new spec value asked for after this round; written into the pack by "apply changes". */
  requestedSpecValue: z.number().nullable().default(null),
  changeAppliedAt: z.string().optional(),
  changeAppliedByUserId: z.string().optional(),
  photoAssetIds: z.array(z.string()).default([]),
  /** Per-size measurement snapshots and values for multi-size rounds, keyed by size code. */
  bySize: z.record(z.string(), SampleSizeMeasurementSchema).optional(),
});
export type SampleMeasurement = z.infer<typeof SampleMeasurementSchema>;

export const FitCommentSchema = z.object({
  id: z.string().min(1),
  section: z.string().max(80).default(''),
  issue: z.string().min(1).max(400),
  requestedChange: z.string().max(400).default(''),
  priority: FitCommentPrioritySchema.default('medium'),
  category: FitCommentCategorySchema.default('fit'),
  pomId: z.string().optional(),
  photoAssetIds: z.array(z.string()).default([]),
  photoAnnotations: PhotoAnnotationsMapSchema.optional(),
  status: z.enum(['open', 'resolved']).default('open'),
  /** Set when an open comment from an earlier round is copied forward to be re-checked. */
  carriedFromCommentId: z.string().optional(),
});
export type FitComment = z.infer<typeof FitCommentSchema>;

/** One decision change, written only by the server. */
export const SampleDecisionEventSchema = z.object({
  decision: SampleDecisionSchema,
  byUserId: z.string(),
  byName: z.string(),
  byRole: z.enum(['customer', 'staff', 'admin', 'factory']),
  at: z.string(),
  note: z.string().max(120).optional(),
});
export type SampleDecisionEvent = z.infer<typeof SampleDecisionEventSchema>;

export const SampleRoundSchema = z.object({
  id: z.string().min(1),
  roundNumber: z.number().int().min(1),
  stage: SampleStageSchema,
  label: z.string().max(80).default(''),
  sizeCode: z.string().min(1).max(24),
  /** Optional list of sizes evaluated in a multi-size round (e.g. size_set). */
  sizeCodes: z.array(z.string().min(1).max(24)).min(1).optional(),
  colorwayId: z.string().optional(),
  /** The pack version the sample was cut from. */
  cutFromRevisionNumber: z.number().int().min(1),
  cutFromRevisionLabel: z.string().max(32).default(''),
  factoryName: z.string().max(120).default(''),
  requestedOn: IsoDateSchema.optional(),
  dueOn: IsoDateSchema.optional(),
  receivedOn: IsoDateSchema.optional(),
  reviewedOn: IsoDateSchema.optional(),
  fitModel: z.string().max(120).default(''),
  /** The fabric actually used, when it differs from the specified one (for example a substitute). */
  fabricUsed: z.string().max(200).default(''),
  measurements: z.array(SampleMeasurementSchema).default([]),
  comments: z.array(FitCommentSchema).default([]),
  photoAssetIds: z.array(z.string()).default([]),
  photoAnnotations: PhotoAnnotationsMapSchema.optional(),
  decision: SampleDecisionSchema.default('pending'),
  decisionNote: z.string().max(600).default(''),
  /** Stamped by the server from the signed-in person; values sent by a browser are ignored. */
  decidedByUserId: z.string().optional(),
  decidedByName: z.string().optional(),
  decidedByRole: z.enum(['customer', 'staff', 'admin', 'factory']).optional(),
  decidedAt: z.string().optional(),
  /** Every decision change, oldest first, kept by the server. */
  decisionHistory: z.array(SampleDecisionEventSchema).default([]),
  /** Pre-production and top-of-production sign-off per area (item 20). */
  signOff: z.record(z.string(), z.enum(['pending', 'ok', 'not_ok', 'not_applicable'])).optional(),
  /** Who set each sign-off area and when, written only by the server. */
  signOffHistory: z
    .array(
      z.object({
        area: z.string(),
        state: z.enum(['pending', 'ok', 'not_ok', 'not_applicable']),
        byUserId: z.string(),
        byName: z.string(),
        byRole: z.enum(['customer', 'staff', 'admin', 'factory']),
        at: z.string(),
      }),
    )
    .default([]),
  createdAt: z.string(),
  createdByUserId: z.string(),
});
export type SampleRound = z.infer<typeof SampleRoundSchema>;

/**
 * Factory sign-off on pre-production and top-of-production samples (gap list item 20). Each area
 * is marked as checked against the pack before bulk goes ahead.
 */
export const SIGN_OFF_AREAS = [
  'fabric',
  'colour',
  'trims',
  'construction',
  'measurements',
  'artwork',
  'labels',
  'packaging',
] as const;
export type SignOffArea = (typeof SIGN_OFF_AREAS)[number];
export const SIGN_OFF_AREA_LABELS: Record<SignOffArea, string> = {
  fabric: 'Fabric',
  colour: 'Colour',
  trims: 'Trims',
  construction: 'Construction',
  measurements: 'Measurements',
  artwork: 'Artwork',
  labels: 'Labels',
  packaging: 'Packaging',
};
export const SignOffStateSchema = z.enum(['pending', 'ok', 'not_ok', 'not_applicable']);
export type SignOffState = z.infer<typeof SignOffStateSchema>;

/**
 * Colour approval by lab dips (gap list item 8). No formal standard sets one lab-dip process; buyers
 * set their own tolerance and light sources (for example Kohl's Color Review Process: CMC 2:1, 0.8 under
 * the primary light, 1.2 under the secondary; seen in a search summary on 29 Nov 2026).
 */
export const LightSourceSchema = z.enum(['D65', 'TL84', 'A', 'CWF', 'U30', 'U35', 'LED', 'other']);
export type LightSource = z.infer<typeof LightSourceSchema>;

export const ColourToleranceSchema = z.object({
  formula: z.enum(['cmc_2_1', 'cie_de2000', 'cie_lab']).default('cmc_2_1'),
  primaryLight: LightSourceSchema.default('D65'),
  customPrimaryLightLabel: z.string().max(80).optional(),
  primaryMax: z.number().positive().default(1),
  secondaryLight: LightSourceSchema.optional(),
  customSecondaryLightLabel: z.string().max(80).optional(),
  secondaryMax: z.number().positive().optional(),
});
export type ColourTolerance = z.infer<typeof ColourToleranceSchema>;

export const LabDipOptionSchema = z.object({
  code: z.string().min(1).max(8),
  deltaEPrimary: z.number().min(0).nullable().default(null),
  deltaESecondary: z.number().min(0).nullable().default(null),
  note: z.string().max(200).default(''),
});
export type LabDipOption = z.infer<typeof LabDipOptionSchema>;

export const LabDipDecisionSchema = z.enum(['pending', 'approved', 'rejected', 'cancelled']);
export type LabDipDecision = z.infer<typeof LabDipDecisionSchema>;

export const LabDipRoundSchema = z.object({
  id: z.string().min(1),
  roundNumber: z.number().int().min(1),
  materialId: z.string().optional(),
  millName: z.string().max(140).default(''),
  submittedOn: IsoDateSchema.optional(),
  options: z.array(LabDipOptionSchema).default([]),
  decision: LabDipDecisionSchema.default('pending'),
  approvedOptionCode: z.string().max(8).optional(),
  decisionNote: z.string().max(400).default(''),
  /** Reflectance or spectral files (CxF, QTX) and photos, stored as project files. */
  spectralAssetIds: z.array(z.string()).default([]),
  /** Stamped by the server; browser values are ignored. */
  decidedByUserId: z.string().optional(),
  decidedByName: z.string().optional(),
  decidedAt: z.string().optional(),
  decisionHistory: z.array(SampleDecisionEventSchema.extend({ decision: LabDipDecisionSchema })).default([]),
  createdAt: z.string(),
  createdByUserId: z.string(),
});
export type LabDipRound = z.infer<typeof LabDipRoundSchema>;
