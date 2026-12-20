import { z } from 'zod';

/**
 * 3D links (gap list item 18). U3M fields from Browzwear's published schemas, read 29 Nov 2026:
 * u3m_schema_1_0.json (schema, material id, name, description, created, modified, front, back, custom)
 * and u3m_schema_1_1.json (adds material.physics with thickness in mm, weight in g/m2 and composition parts
 * of fibre type and ratio). CLO and Browzwear style files are recorded as links, not uploaded.
 */

export const ThreeDMaterialSchema = z.object({
  name: z.string().max(140),
  u3mId: z.string().max(60).default(''),
  schemaVersion: z.string().max(8),
  weightGsm: z.number().min(0).nullable().default(null),
  thicknessMm: z.number().min(0).nullable().default(null),
  composition: z.array(z.object({ fibre: z.string().max(60), percentage: z.number().min(0).max(100) })).default([]),
  /** The pack keeps the data read from the file; the file itself stays in the 3D library. */
  fileName: z.string().max(180).default(''),
  importedAt: z.string(),
  importedByUserId: z.string(),
});
export type ThreeDMaterial = z.infer<typeof ThreeDMaterialSchema>;

export const ThreeDLinkSchema = z.object({
  id: z.string().min(1),
  software: z.enum(['clo', 'browzwear', 'style3d', 'other']),
  customSoftwareLabel: z.string().max(120).optional(),
  purpose: z.enum(['style_file', 'avatar', 'virtual_sample', 'render', 'other']).default('style_file'),
  customPurposeLabel: z.string().max(120).optional(),
  fileName: z.string().max(180).default(''),
  location: z.string().max(400).default(''),
  version: z.string().max(40).default(''),
  notes: z.string().max(300).default(''),
});
export type ThreeDLink = z.infer<typeof ThreeDLinkSchema>;

export const THREE_D_SOFTWARE_LABELS: Record<ThreeDLink['software'], string> = {
  clo: 'CLO 3D',
  browzwear: 'Browzwear VStitcher',
  style3d: 'Style3D',
  other: 'Other',
};
