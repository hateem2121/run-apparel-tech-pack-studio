import { z } from 'zod';
import {
  ColorwayVariantSchema,
  LibrarySyncModeSchema,
  MaterialClassSchema,
  MaterialSpecSchema,
  ProjectLifecycleStateSchema,
} from './schemas';

const LibraryItemTypeSchema = z.enum(['material', 'colorway']);
export type LibraryItemType = z.infer<typeof LibraryItemTypeSchema>;

/**
 * Reusable material spec stored inside `library_materials.spec_json`.
 * Omits project-local `id` and library linkage fields.
 */
const LibraryMaterialSpecSchema = MaterialSpecSchema.omit({
  id: true,
  libraryItemId: true,
  libraryVersion: true,
  syncMode: true,
});
export type LibraryMaterialSpec = z.infer<typeof LibraryMaterialSpecSchema>;

/**
 * Reusable colorway spec stored inside `library_colorways.spec_json`.
 * Omits project-local `id`, project-local mappings/lab-dips, and library linkage fields.
 */
const LibraryColorwaySpecSchema = ColorwayVariantSchema.omit({
  id: true,
  libraryItemId: true,
  libraryVersion: true,
  syncMode: true,
});
export type LibraryColorwaySpec = z.infer<typeof LibraryColorwaySpecSchema>;

const LibraryWhereUsedEntrySchema = z.object({
  projectId: z.string().min(1),
  styleCode: z.string(),
  styleName: z.string(),
  lifecycleState: ProjectLifecycleStateSchema,
  isDraftEligible: z.boolean(),
  hasSubmittedSnapshot: z.boolean(),
  projectItemId: z.string().min(1),
  projectItemCode: z.string(),
  linkedVersion: z.number().int().min(1),
  syncMode: LibrarySyncModeSchema,
  updatedAt: z.string(),
});
export type LibraryWhereUsedEntry = z.infer<typeof LibraryWhereUsedEntrySchema>;

export const LibraryMaterialRecordSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  materialClass: MaterialClassSchema,
  materialCode: z.string().min(1).max(48),
  materialName: z.string().min(1).max(140),
  version: z.number().int().min(1),
  isArchived: z.boolean(),
  spec: LibraryMaterialSpecSchema,
  createdByUserId: z.string().min(1),
  updatedByUserId: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  whereUsedCount: z.number().int().min(0).default(0),
  linkedDraftCount: z.number().int().min(0).default(0),
  whereUsed: z.array(LibraryWhereUsedEntrySchema).optional(),
});
export type LibraryMaterialRecord = z.infer<typeof LibraryMaterialRecordSchema>;

export const LibraryColorwayRecordSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  code: z.string().min(1).max(32),
  name: z.string().min(1).max(100),
  pantoneOrColorRef: z.string().default(''),
  hexPreview: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .nullable()
    .default(null),
  version: z.number().int().min(1),
  isArchived: z.boolean(),
  spec: LibraryColorwaySpecSchema,
  createdByUserId: z.string().min(1),
  updatedByUserId: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  whereUsedCount: z.number().int().min(0).default(0),
  linkedDraftCount: z.number().int().min(0).default(0),
  whereUsed: z.array(LibraryWhereUsedEntrySchema).optional(),
});
export type LibraryColorwayRecord = z.infer<typeof LibraryColorwayRecordSchema>;

export const CreateLibraryMaterialInputSchema = z.object({
  spec: LibraryMaterialSpecSchema,
});
export type CreateLibraryMaterialInput = z.infer<typeof CreateLibraryMaterialInputSchema>;

export const UpdateLibraryMaterialInputSchema = z.object({
  spec: LibraryMaterialSpecSchema,
});
export type UpdateLibraryMaterialInput = z.infer<typeof UpdateLibraryMaterialInputSchema>;

export const CreateLibraryColorwayInputSchema = z.object({
  spec: LibraryColorwaySpecSchema,
});
export type CreateLibraryColorwayInput = z.infer<typeof CreateLibraryColorwayInputSchema>;

export const UpdateLibraryColorwayInputSchema = z.object({
  spec: LibraryColorwaySpecSchema,
});
export type UpdateLibraryColorwayInput = z.infer<typeof UpdateLibraryColorwayInputSchema>;

export const PropagateLibraryItemInputSchema = z.object({
  itemType: LibraryItemTypeSchema.optional(),
  projectIds: z.array(z.string().min(1)).optional(),
});
export type PropagateLibraryItemInput = z.infer<typeof PropagateLibraryItemInputSchema>;

const PropagateLibraryItemResultSchema = z.object({
  libraryItemId: z.string().min(1),
  itemType: LibraryItemTypeSchema,
  libraryVersion: z.number().int().min(1),
  updatedProjectIds: z.array(z.string()),
  skippedProjects: z.array(
    z.object({
      projectId: z.string(),
      styleCode: z.string(),
      reason: z.enum(['not_draft', 'detached', 'unauthorized', 'concurrency_conflict', 'not_found']),
    }),
  ),
});
export type PropagateLibraryItemResult = z.infer<typeof PropagateLibraryItemResultSchema>;

export const LIBRARY_ASSET_ID_PREFIX = 'libast_';

export function isLibraryAssetId(assetId: string | undefined | null): boolean {
  return typeof assetId === 'string' && assetId.startsWith(LIBRARY_ASSET_ID_PREFIX);
}

export const LibraryAssetRecordSchema = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  uploadedByUserId: z.string().min(1),
  uploadedByName: z.string().default(''),
  fileName: z.string().min(1),
  sanitizedName: z.string().min(1),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  sizeBytes: z.number().int().min(1),
  sha256Hex: z.string().min(1),
  r2ObjectKey: z.string().min(1),
  createdAt: z.string(),
});
export type LibraryAssetRecord = z.infer<typeof LibraryAssetRecordSchema>;

export const LibraryImportDuplicateStrategySchema = z.enum(['skip', 'update']);
export type LibraryImportDuplicateStrategy = z.infer<typeof LibraryImportDuplicateStrategySchema>;

const LibraryImportRowErrorSchema = z.object({
  rowNumber: z.number().int().min(1),
  materialCode: z.string().optional(),
  field: z.string().optional(),
  message: z.string(),
});
export type LibraryImportRowError = z.infer<typeof LibraryImportRowErrorSchema>;

const LibraryImportPreviewRowSchema = z.object({
  rowNumber: z.number().int().min(1),
  action: z.enum(['create', 'update', 'skip', 'error']),
  materialClass: MaterialClassSchema,
  materialCode: z.string(),
  materialName: z.string(),
  supplierRef: z.string().optional(),
  error: z.string().optional(),
});
export type LibraryImportPreviewRow = z.infer<typeof LibraryImportPreviewRowSchema>;

export const LibraryImportResultSchema = z.object({
  dryRun: z.boolean(),
  headers: z.array(z.string()),
  detectedMapping: z.record(z.string(), z.string()),
  totalRows: z.number().int().min(0),
  validRows: z.number().int().min(0),
  createdCount: z.number().int().min(0),
  updatedCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  errors: z.array(LibraryImportRowErrorSchema),
  previewRows: z.array(LibraryImportPreviewRowSchema),
  createdIds: z.array(z.string()),
  updatedIds: z.array(z.string()),
});
export type LibraryImportResult = z.infer<typeof LibraryImportResultSchema>;
