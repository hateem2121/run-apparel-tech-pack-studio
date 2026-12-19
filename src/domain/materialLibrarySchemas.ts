import { z } from 'zod';
import {
  ColorwayVariantSchema,
  LibrarySyncModeSchema,
  MaterialClassSchema,
  MaterialSpecSchema,
  ProjectLifecycleStateSchema,
} from './schemas';

export const LibraryItemTypeSchema = z.enum(['material', 'colorway']);
export type LibraryItemType = z.infer<typeof LibraryItemTypeSchema>;

/**
 * Reusable material spec stored inside `library_materials.spec_json`.
 * Omits project-local `id` and library linkage fields.
 */
export const LibraryMaterialSpecSchema = MaterialSpecSchema.omit({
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
export const LibraryColorwaySpecSchema = ColorwayVariantSchema.omit({
  id: true,
  libraryItemId: true,
  libraryVersion: true,
  syncMode: true,
});
export type LibraryColorwaySpec = z.infer<typeof LibraryColorwaySpecSchema>;

export const LibraryWhereUsedEntrySchema = z.object({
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

export const PropagateLibraryItemResultSchema = z.object({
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
