import { type LibraryAssetRecord, LibraryAssetRecordSchema } from '../domain/materialLibrarySchemas';
import { type ProjectAssetCategory, type ProjectAssetRecord, ProjectAssetRecordSchema } from '../domain/schemas';

export const PROJECT_ASSET_SELECT_COLUMNS =
  'id, project_id, organization_id, uploaded_by_user_id, uploaded_by_name, file_name, sanitized_name, mime_type, size_bytes, sha256_hex, r2_object_key, asset_category, is_submission_shared, sanitized_svg_applied, created_at';

export interface ProjectAssetRow {
  id: string;
  project_id: string;
  organization_id: string;
  uploaded_by_user_id: string;
  uploaded_by_name: string;
  file_name: string;
  sanitized_name: string;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  r2_object_key: string;
  asset_category: ProjectAssetCategory;
  is_submission_shared: number;
  sanitized_svg_applied: number;
  created_at: string;
}

export function parseProjectAssetRow(row: ProjectAssetRow): ProjectAssetRecord {
  return ProjectAssetRecordSchema.parse({
    id: row.id,
    projectId: row.project_id,
    organizationId: row.organization_id,
    uploadedByUserId: row.uploaded_by_user_id,
    uploadedByName: row.uploaded_by_name,
    fileName: row.file_name,
    sanitizedName: row.sanitized_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256Hex: row.sha256_hex,
    r2ObjectKey: row.r2_object_key,
    assetCategory: row.asset_category,
    isSubmissionShared: row.is_submission_shared === 1,
    sanitizedSvgApplied: row.sanitized_svg_applied === 1,
    createdAt: row.created_at,
  });
}

export const LIBRARY_ASSET_SELECT_COLUMNS =
  'id, organization_id, uploaded_by_user_id, uploaded_by_name, file_name, sanitized_name, mime_type, size_bytes, sha256_hex, r2_object_key, asset_kind, sanitized_svg_applied, created_at';

export interface LibraryAssetRow {
  id: string;
  organization_id: string;
  uploaded_by_user_id: string;
  uploaded_by_name: string;
  file_name: string;
  sanitized_name: string;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  r2_object_key: string;
  asset_kind: 'htm_sketch';
  sanitized_svg_applied: number;
  created_at: string;
}

export function parseLibraryAssetRow(row: LibraryAssetRow): LibraryAssetRecord {
  return LibraryAssetRecordSchema.parse({
    id: row.id,
    organizationId: row.organization_id,
    uploadedByUserId: row.uploaded_by_user_id,
    uploadedByName: row.uploaded_by_name,
    fileName: row.file_name,
    sanitizedName: row.sanitized_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256Hex: row.sha256_hex,
    r2ObjectKey: row.r2_object_key,
    assetKind: row.asset_kind,
    sanitizedSvgApplied: row.sanitized_svg_applied === 1,
    createdAt: row.created_at,
  });
}
