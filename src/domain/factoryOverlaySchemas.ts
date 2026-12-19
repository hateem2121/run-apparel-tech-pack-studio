import { z } from 'zod';

export const FactoryPomOverrideSchema = z.object({
  toleranceMinus: z.number().min(0).nullable().optional(),
  tolerancePlus: z.number().min(0).nullable().optional(),
  notes: z.string().max(400).optional(),
});
export type FactoryPomOverride = z.infer<typeof FactoryPomOverrideSchema>;

export const FactoryMaterialOverrideSchema = z.object({
  usableWidth: z.number().positive().nullable().optional(),
  widthUnit: z.enum(['cm', 'in', 'mm', 'not_applicable']).optional(),
  shrinkageRequirement: z.string().max(200).optional(),
  supplierRef: z.string().max(140).optional(),
  supplierMaterialCode: z.string().max(80).optional(),
});
export type FactoryMaterialOverride = z.infer<typeof FactoryMaterialOverrideSchema>;

export const FactoryBomOverrideSchema = z.object({
  consumptionPerUnit: z.number().min(0).nullable().optional(),
  wasteAllowancePct: z.number().min(0).max(100).nullable().optional(),
  widthSpec: z.string().max(120).optional(),
  supplierRef: z.string().max(140).optional(),
  notes: z.string().max(400).optional(),
});
export type FactoryBomOverride = z.infer<typeof FactoryBomOverrideSchema>;

export const FactoryConstructionOverrideSchema = z.object({
  stitchTypeIsoCode: z.string().max(80).optional(),
  seamType: z.string().max(80).optional(),
  stitchesPerInchOrCm: z.string().max(80).optional(),
  seamAllowance: z.string().max(80).optional(),
  edgeFinish: z.string().max(160).optional(),
  reinforcementDetail: z.string().max(200).optional(),
  workmanshipNote: z.string().max(400).optional(),
});
export type FactoryConstructionOverride = z.infer<typeof FactoryConstructionOverrideSchema>;

export const FactoryPackagingOverrideSchema = z.object({
  masterCartonDimensions: z.string().max(200).optional(),
  unitsPerCarton: z.number().int().positive().nullable().optional(),
  notes: z.string().max(400).optional(),
});
export type FactoryPackagingOverride = z.infer<typeof FactoryPackagingOverrideSchema>;

export const FactoryEngineeringOverlaySchema = z.object({
  pomOverrides: z.record(z.string(), FactoryPomOverrideSchema).default({}),
  materialOverrides: z.record(z.string(), FactoryMaterialOverrideSchema).default({}),
  bomOverrides: z.record(z.string(), FactoryBomOverrideSchema).default({}),
  constructionOverrides: z.record(z.string(), FactoryConstructionOverrideSchema).default({}),
  packagingOverride: FactoryPackagingOverrideSchema.optional(),
  engineeringNotes: z.string().max(2000).default(''),
});
export type FactoryEngineeringOverlay = z.infer<typeof FactoryEngineeringOverlaySchema>;

export interface StoredFactoryOverlayRecord {
  projectId: string;
  organizationId: string;
  overlay: FactoryEngineeringOverlay;
  stateVersion: number;
  updatedByUserId: string | null;
  updatedAt: string | null;
}
