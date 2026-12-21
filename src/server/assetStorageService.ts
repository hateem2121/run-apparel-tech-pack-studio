import crypto from 'node:crypto';
import path from 'node:path';
import { scrubDeletedAssetReferences } from '../domain/assetReferences';
import {
  LIBRARY_ASSET_ID_PREFIX,
  type LibraryAssetKind,
  type LibraryAssetRecord,
  LibraryAssetRecordSchema,
} from '../domain/materialLibrarySchemas';
import {
  type AuditAction,
  AuditEventSchema,
  type ProjectAssetCategory,
  ProjectAssetCategorySchema,
  type ProjectAssetRecord,
  ProjectAssetRecordSchema,
  type TechPackProject,
  type WorkspaceRole,
} from '../domain/schemas';
import { AuthorizationError, identityAccessService } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import {
  type ID1CompatibleSqlDriver,
  type IR2CompatibleObjectStorageDriver,
  validateSafeStorageObjectKey,
} from './cloudStorageAbstraction';
import { NotFoundError, type SqliteTechPackStore } from './sqliteRepository';
import { sanitizeSvgWithXmlAllowlist } from './svgSanitizer';

const MAX_ASSET_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_ASSET_MIME_TYPES = new Set<string>([
  'image/svg+xml',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/tiff',
  'application/pdf',
  'application/postscript',
  'application/eps',
  'application/illustrator',
  'image/vnd.adobe.photoshop',
  'text/plain',
  'text/csv',
  'application/csv',
  'application/json',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/dxf',
]);

/** Apparel vector, embroidery, and layered artwork extensions allowed with safe binary download. */
const ALLOWED_APPAREL_DESIGN_EXTENSIONS = new Set<string>([
  '.ai',
  '.eps',
  '.dst',
  '.emb',
  '.pes',
  '.psd',
  '.tiff',
  '.tif',
  '.dxf',
]);

const BLOCKED_DANGEROUS_EXTENSIONS = new Set<string>([
  '.exe',
  '.sh',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.dll',
  '.so',
  '.dylib',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.html',
  '.htm',
  '.xhtml',
  '.php',
  '.phtml',
  '.py',
  '.rb',
  '.pl',
  '.ps1',
  '.vbs',
  '.jar',
  '.war',
  '.scr',
  '.xlsm',
  '.xlsb',
  '.xls',
  '.docm',
  '.pptm',
]);

const MAX_SVG_NODE_COUNT = 5000;
const MAX_SVG_PATH_LENGTH = 65536;

export interface SvgSecurityAuditResult {
  sanitizedSvg: string;
  modified: boolean;
  nodeCount: number;
  strippedThreats: string[];
}

/**
 * Deep SVG Security Validator & Sanitizer (Prompt 04 §13).
 *
 * Parses SVG input with a strict XML 1.0 parser and re-serializes only
 * allowlisted static SVG elements, attributes, and internal fragment URIs.
 *
 * Rejects outright:
 * - XML DOCTYPE / ENTITY declarations (XXE / Billion Laughs)
 * - Malformed or truncated XML (including nested tag reconstruction and slash-delimited attributes)
 * - Excessive XML/SVG element counts (> 5,000 nodes)
 * - Oversized payloads (> 5 MB)
 * - Malformed or excessively long `<path d="...">` data (> 65,536 chars or illegal syntax)
 *
 * Strips and records threats for:
 * - `<script>`, `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, `<applet>`, `<meta>`, `<link>`, `<base>`, `<animate*>`, `<set>`, `<handler>`
 * - Inline `on*` event handler attributes (`onload`, `onerror`, `onclick`, `onbegin`, etc.)
 * - Unsafe URI schemes (`javascript:`, `vbscript:`, `data:`, `file:`, `blob:`) including XML entity-encoded variants
 * - External network resource leaks (`http://`, `https://`, `//`) in `href`, `xlink:href`, `@import`, and CSS `url(...)`
 */
export function sanitizeSvgContent(
  rawSvg: string,
  options: { maxNodes?: number; maxBytes?: number } = {},
): SvgSecurityAuditResult {
  const maxBytes = options.maxBytes ?? MAX_ASSET_SIZE_BYTES;
  const maxNodes = options.maxNodes ?? MAX_SVG_NODE_COUNT;

  return sanitizeSvgWithXmlAllowlist(rawSvg, {
    maxBytes,
    maxNodes,
    maxPathLength: MAX_SVG_PATH_LENGTH,
  });
}

/**
 * Validates and normalizes an uploaded file name, rejecting path traversal attempts
 * and dangerous executable extensions.
 */
export function validateAndSanitizeFileName(rawFileName: string): {
  originalName: string;
  sanitizedName: string;
  extension: string;
} {
  const trimmed = (rawFileName ?? '').trim();
  if (!trimmed || trimmed.length > 180) {
    throw new Error('File name must be between 1 and 180 characters.');
  }
  if (trimmed.includes('\0') || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new Error(`Unsafe file name "${trimmed}": path separators and traversal sequences are prohibited.`);
  }

  const ext = path.extname(trimmed).toLowerCase();
  if (!ext) {
    throw new Error('Uploaded file must include a valid file extension (e.g. .svg, .png, .pdf, .csv).');
  }

  // Check all dot-separated extensions to prevent double-extension bypasses like file.exe.png or file.html.svg
  const lowerBase = trimmed.toLowerCase();
  for (const blocked of BLOCKED_DANGEROUS_EXTENSIONS) {
    if (lowerBase.endsWith(blocked) || lowerBase.includes(`${blocked}.`)) {
      throw new Error(`File extension "${blocked}" is blocked by security policy.`);
    }
  }

  const sanitizedName = trimmed.replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    originalName: trimmed,
    sanitizedName,
    extension: ext,
  };
}

/**
 * R2-Compatible Project Asset Storage Service (Prompt 03 §9 & §18).
 */
export class ProjectAssetStorageService {
  constructor(
    private readonly driver: ID1CompatibleSqlDriver,
    private readonly r2Driver: IR2CompatibleObjectStorageDriver,
    private readonly projectStore: SqliteTechPackStore,
  ) {}

  private async recordAssetAudit(params: {
    actorUserId: string;
    actorRole: WorkspaceRole;
    organizationId: string;
    action: AuditAction;
    targetProjectId?: string;
    summary: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const ev = AuditEventSchema.parse({
      id: `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      organizationId: params.organizationId,
      action: params.action,
      targetProjectId: params.targetProjectId,
      summary: params.summary,
      metadata: params.metadata ?? {},
    });

    await this.driver
      .prepare(
        `INSERT INTO audit_events (
          id, timestamp, actor_user_id, actor_role, organization_id,
          action, target_project_id, summary, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        ev.id,
        ev.timestamp,
        ev.actorUserId,
        ev.actorRole,
        ev.organizationId,
        ev.action,
        ev.targetProjectId ?? null,
        ev.summary,
        JSON.stringify(ev.metadata),
      )
      .run();
  }

  /**
   * Uploads and persists a project asset after enforcing RBAC, size, MIME, extension,
   * and SVG active-content sanitization policies.
   */
  async uploadProjectAsset(
    actor: ActorIdentity,
    input: {
      projectId: string;
      fileName: string;
      mimeType: string;
      contentBase64OrUtf8: string;
      encoding?: 'base64' | 'utf8';
      assetCategory?: ProjectAssetCategory;
      isSubmissionShared?: boolean;
    },
  ): Promise<ProjectAssetRecord> {
    const project = await this.projectStore.getProjectById(actor, input.projectId);
    if (!identityAccessService.canUploadProjectAsset(actor, project)) {
      await this.recordAssetAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'asset.access_rejected',
        targetProjectId: project.id,
        summary: `Rejected unauthorized asset upload attempt by ${actor.userId} (${actor.role}) on project ${project.id}`,
      });
      throw new AuthorizationError('You do not have permission to upload assets to this project.');
    }

    const { originalName, sanitizedName, extension } = validateAndSanitizeFileName(input.fileName);
    let mimeType = (input.mimeType ?? '').trim().toLowerCase();

    if ((!mimeType || mimeType === 'application/octet-stream') && ALLOWED_APPAREL_DESIGN_EXTENSIONS.has(extension)) {
      mimeType =
        extension === '.ai' || extension === '.eps'
          ? 'application/postscript'
          : extension === '.psd'
            ? 'image/vnd.adobe.photoshop'
            : extension === '.tiff' || extension === '.tif'
              ? 'image/tiff'
              : 'application/octet-stream';
    }

    const isAllowedDesignBinary =
      mimeType === 'application/octet-stream' && ALLOWED_APPAREL_DESIGN_EXTENSIONS.has(extension);

    if (!ALLOWED_ASSET_MIME_TYPES.has(mimeType) && !isAllowedDesignBinary) {
      throw new Error(
        `Unsupported MIME type "${mimeType}". Allowed types: ${Array.from(ALLOWED_ASSET_MIME_TYPES).join(', ')}`,
      );
    }

    const encoding = input.encoding ?? 'base64';
    let buffer: Buffer =
      encoding === 'utf8'
        ? Buffer.from(input.contentBase64OrUtf8 ?? '', 'utf8')
        : Buffer.from(input.contentBase64OrUtf8 ?? '', 'base64');

    if (buffer.byteLength === 0) {
      throw new Error('Cannot upload an empty (0-byte) asset file.');
    }
    if (buffer.byteLength > MAX_ASSET_SIZE_BYTES) {
      throw new Error(
        `Asset file size (${buffer.byteLength} bytes) exceeds maximum limit of ${MAX_ASSET_SIZE_BYTES} bytes (5 MB).`,
      );
    }

    let sanitizedSvgApplied = false;
    if (mimeType === 'image/svg+xml' || extension === '.svg') {
      const textContent = buffer.toString('utf8');
      if (!textContent.includes('<svg')) {
        throw new Error('Invalid SVG file: missing <svg> root element.');
      }
      const { sanitizedSvg, modified } = sanitizeSvgContent(textContent);
      buffer = Buffer.from(sanitizedSvg, 'utf8');
      sanitizedSvgApplied = modified;
    }

    const sha256Hex = crypto.createHash('sha256').update(buffer).digest('hex');
    const assetId = `ast_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const safeOrgSegment = project.organizationId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const safePrjSegment = project.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const r2ObjectKey = validateSafeStorageObjectKey(
      `orgs/${safeOrgSegment}/projects/${safePrjSegment}/assets/${assetId}_${sanitizedName}`,
    );

    const category = ProjectAssetCategorySchema.parse(input.assetCategory ?? 'other_attachment');
    const isSubmissionShared = input.isSubmissionShared ?? true;
    const nowIso = new Date().toISOString();

    await this.r2Driver.put(r2ObjectKey, new Uint8Array(buffer), {
      contentType: mimeType,
      customMetadata: {
        assetId,
        projectId: project.id,
        organizationId: project.organizationId,
        sha256Hex,
      },
    });

    try {
      await this.driver
        .prepare(
          `INSERT INTO project_assets (
            id, project_id, organization_id, uploaded_by_user_id, uploaded_by_name,
            file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
            r2_object_key, asset_category, is_submission_shared, sanitized_svg_applied, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          assetId,
          project.id,
          project.organizationId,
          actor.userId,
          actor.displayName,
          originalName,
          sanitizedName,
          mimeType,
          buffer.byteLength,
          sha256Hex,
          r2ObjectKey,
          category,
          isSubmissionShared ? 1 : 0,
          sanitizedSvgApplied ? 1 : 0,
          nowIso,
        )
        .run();
    } catch (dbErr) {
      // Compensating cleanup if DB metadata insert fails after R2 object upload
      await this.r2Driver.delete(r2ObjectKey).catch(() => false);
      throw dbErr;
    }

    const record = ProjectAssetRecordSchema.parse({
      id: assetId,
      projectId: project.id,
      organizationId: project.organizationId,
      uploadedByUserId: actor.userId,
      uploadedByName: actor.displayName,
      fileName: originalName,
      sanitizedName,
      mimeType,
      sizeBytes: buffer.byteLength,
      sha256Hex,
      r2ObjectKey,
      assetCategory: category,
      isSubmissionShared,
      sanitizedSvgApplied,
      createdAt: nowIso,
    });

    await this.recordAssetAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'asset.uploaded',
      targetProjectId: project.id,
      summary: `Uploaded technical asset "${originalName}" (${buffer.byteLength} bytes) to project ${project.style.styleCode}`,
      metadata: {
        assetId,
        mimeType,
        sizeBytes: buffer.byteLength,
        sha256Hex,
        sanitizedSvgApplied,
      },
    });

    return record;
  }

  /**
   * Lists non-deleted assets for a project, enforcing tenant & submission visibility rules.
   */
  async listProjectAssets(actor: ActorIdentity, projectId: string): Promise<ProjectAssetRecord[]> {
    const project = await this.projectStore.getProjectById(actor, projectId);
    const isOwningOrg = project.organizationId === actor.organizationId;

    const rows = await this.driver
      .prepare(
        `SELECT id, project_id, organization_id, uploaded_by_user_id, uploaded_by_name,
                file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
                r2_object_key, asset_category, is_submission_shared, sanitized_svg_applied, created_at
         FROM project_assets
         WHERE project_id = ? AND deleted_at IS NULL
         ORDER BY created_at DESC`,
      )
      .bind(projectId)
      .all<{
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
      }>();

    return rows
      .filter((r) => isOwningOrg || r.is_submission_shared === 1)
      .map((r) =>
        ProjectAssetRecordSchema.parse({
          id: r.id,
          projectId: r.project_id,
          organizationId: r.organization_id,
          uploadedByUserId: r.uploaded_by_user_id,
          uploadedByName: r.uploaded_by_name,
          fileName: r.file_name,
          sanitizedName: r.sanitized_name,
          mimeType: r.mime_type,
          sizeBytes: r.size_bytes,
          sha256Hex: r.sha256_hex,
          r2ObjectKey: r.r2_object_key,
          assetCategory: r.asset_category,
          isSubmissionShared: r.is_submission_shared === 1,
          sanitizedSvgApplied: r.sanitized_svg_applied === 1,
          createdAt: r.created_at,
        }),
      );
  }

  /**
   * Lists non-deleted assets across multiple already-authorized projects in one batched
   * `IN (...)` SQL pass without re-calling `getProjectById` per project.
   * Enforces the exact same tenant and submission-sharing visibility rules as `listProjectAssets`.
   */
  async listProjectAssetsForProjects(
    actor: ActorIdentity,
    projects: readonly TechPackProject[],
  ): Promise<Map<string, ProjectAssetRecord[]>> {
    const result = new Map<string, ProjectAssetRecord[]>();
    if (projects.length === 0) {
      return result;
    }

    const isOwningOrgByProjectId = new Map<string, boolean>();
    const uniqueProjectIds: string[] = [];
    for (const project of projects) {
      if (!isOwningOrgByProjectId.has(project.id)) {
        isOwningOrgByProjectId.set(project.id, project.organizationId === actor.organizationId);
        uniqueProjectIds.push(project.id);
        result.set(project.id, []);
      }
    }

    const CHUNK_SIZE = 50;
    for (let i = 0; i < uniqueProjectIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueProjectIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      const rows = await this.driver
        .prepare(
          `SELECT id, project_id, organization_id, uploaded_by_user_id, uploaded_by_name,
                  file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
                  r2_object_key, asset_category, is_submission_shared, sanitized_svg_applied, created_at
           FROM project_assets
           WHERE project_id IN (${placeholders}) AND deleted_at IS NULL
           ORDER BY created_at DESC`,
        )
        .bind(...chunk)
        .all<{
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
        }>();

      for (const r of rows) {
        const isOwningOrg = isOwningOrgByProjectId.get(r.project_id) ?? false;
        if (!isOwningOrg && r.is_submission_shared !== 1) {
          continue;
        }
        const bucket = result.get(r.project_id);
        if (!bucket) continue;
        bucket.push(
          ProjectAssetRecordSchema.parse({
            id: r.id,
            projectId: r.project_id,
            organizationId: r.organization_id,
            uploadedByUserId: r.uploaded_by_user_id,
            uploadedByName: r.uploaded_by_name,
            fileName: r.file_name,
            sanitizedName: r.sanitized_name,
            mimeType: r.mime_type,
            sizeBytes: r.size_bytes,
            sha256Hex: r.sha256_hex,
            r2ObjectKey: r.r2_object_key,
            assetCategory: r.asset_category,
            isSubmissionShared: r.is_submission_shared === 1,
            sanitizedSvgApplied: r.sanitized_svg_applied === 1,
            createdAt: r.created_at,
          }),
        );
      }
    }

    return result;
  }

  /**
   * Retrieves an asset's binary payload and metadata after verifying object-level authorization.
   */
  async downloadProjectAsset(
    actor: ActorIdentity,
    assetId: string,
  ): Promise<{ asset: ProjectAssetRecord; body: Uint8Array; safeHeaders: Record<string, string> }> {
    const row = await this.driver
      .prepare(
        `SELECT id, project_id, organization_id, uploaded_by_user_id, uploaded_by_name,
                file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
                r2_object_key, asset_category, is_submission_shared, sanitized_svg_applied, created_at
         FROM project_assets
         WHERE id = ? AND deleted_at IS NULL`,
      )
      .bind(assetId)
      .first<{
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
      }>();

    if (!row) {
      throw new NotFoundError(`Asset "${assetId}" not found.`);
    }

    const asset = ProjectAssetRecordSchema.parse({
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

    // Verify project and asset access
    let project: Awaited<ReturnType<typeof this.projectStore.getProjectById>>;
    try {
      project = await this.projectStore.getProjectById(actor, asset.projectId);
    } catch (err) {
      await this.recordAssetAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'asset.access_rejected',
        targetProjectId: asset.projectId,
        summary: `Rejected unauthorized download of asset ${asset.id} by ${actor.userId} (${actor.role})`,
        metadata: { assetId: asset.id },
      });
      throw err;
    }

    const hasSubmission = await this.projectStore.hasSubmittedSnapshotAsync(asset.projectId);
    if (!identityAccessService.canDownloadProjectAsset(actor, project, asset, hasSubmission)) {
      await this.recordAssetAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'asset.access_rejected',
        targetProjectId: asset.projectId,
        summary: `Rejected unauthorized download of private asset ${asset.id} by ${actor.userId}`,
        metadata: { assetId: asset.id },
      });
      throw new AuthorizationError('Access denied: you are not authorized to download this asset.');
    }

    const r2Object = await this.r2Driver.get(asset.r2ObjectKey);
    if (!r2Object) {
      throw new NotFoundError(`Storage object for asset "${asset.id}" is missing from the R2 storage driver.`);
    }

    await this.recordAssetAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'asset.downloaded',
      targetProjectId: asset.projectId,
      summary: `Downloaded asset "${asset.fileName}" (${asset.id})`,
      metadata: { assetId: asset.id },
    });

    const safeHeaders: Record<string, string> = {
      'Content-Type': asset.mimeType,
      'Content-Length': String(r2Object.body.byteLength),
      'Content-Disposition': `attachment; filename="${asset.sanitizedName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    };

    return {
      asset,
      body: r2Object.body,
      safeHeaders,
    };
  }

  /**
   * Deletes a project asset from both R2 object storage and the database (owning org only).
   */
  async deleteProjectAsset(
    actor: ActorIdentity,
    projectId: string,
    assetId: string,
  ): Promise<{ scrubbedProject?: import('../domain/schemas').TechPackProject; projectUpdatedAt?: string }> {
    const project = await this.projectStore.getProjectById(actor, projectId);
    if (!identityAccessService.canDeleteProjectAsset(actor, project)) {
      await this.recordAssetAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'asset.access_rejected',
        targetProjectId: project.id,
        summary: `Rejected unauthorized asset deletion attempt on ${assetId} by ${actor.userId}`,
        metadata: { assetId },
      });
      throw new AuthorizationError('You do not have permission to delete assets from this project.');
    }

    const row = await this.driver
      .prepare(
        'SELECT id, file_name, r2_object_key FROM project_assets WHERE id = ? AND project_id = ? AND deleted_at IS NULL',
      )
      .bind(assetId, projectId)
      .first<{ id: string; file_name: string; r2_object_key: string }>();

    if (!row) {
      throw new NotFoundError(`Asset "${assetId}" not found in project "${projectId}".`);
    }

    const nowIso = new Date().toISOString();
    await this.driver.prepare('UPDATE project_assets SET deleted_at = ? WHERE id = ?').bind(nowIso, assetId).run();

    await this.r2Driver.delete(row.r2_object_key);

    // Best-effort cleanup of dangling references inside the draft project payload
    let scrubbedProject: import('../domain/schemas').TechPackProject | undefined;
    let projectUpdatedAt: string | undefined;
    try {
      const scrubbed = scrubDeletedAssetReferences(project, assetId, nowIso);
      if (scrubbed !== project) {
        await this.driver
          .prepare('UPDATE projects SET payload_json = ?, updated_at = ? WHERE id = ?')
          .bind(JSON.stringify(scrubbed), nowIso, projectId)
          .run();
        scrubbedProject = scrubbed;
        projectUpdatedAt = nowIso;
      }
    } catch {
      // Non-fatal: asset is already deleted from storage and project_assets.
    }

    await this.recordAssetAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'asset.deleted',
      targetProjectId: projectId,
      summary: `Deleted asset "${row.file_name}" (${assetId}) from project ${project.style.styleCode}`,
      metadata: { assetId },
    });

    return { scrubbedProject, projectUpdatedAt };
  }

  /**
   * Uploads an organization-scoped library asset (material swatch or How-to-Measure sketch)
   * into `library_assets` (owned by `actor.organizationId`).
   * Stored independently of project_assets so deleting a tech pack never removes shared brand assets.
   */
  async uploadLibraryAsset(
    actor: ActorIdentity,
    input: {
      fileName: string;
      mimeType: string;
      contentBase64OrUtf8: string;
      encoding?: 'base64' | 'utf8';
      assetKind?: LibraryAssetKind;
    },
  ): Promise<LibraryAssetRecord> {
    const assetKind: LibraryAssetKind = input.assetKind ?? 'material_swatch';
    if (!identityAccessService.canManageLibrary(actor)) {
      await this.recordAssetAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'asset.access_rejected',
        summary: `Rejected unauthorized library asset upload by ${actor.userId} (${actor.role})`,
      });
      throw new AuthorizationError('You do not have permission to upload library assets.');
    }

    const { originalName, sanitizedName, extension } = validateAndSanitizeFileName(input.fileName);
    let mimeType = (input.mimeType ?? '').trim().toLowerCase();
    if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
    if (!mimeType || mimeType === 'application/octet-stream') {
      if (extension === '.png') mimeType = 'image/png';
      else if (extension === '.jpg' || extension === '.jpeg') mimeType = 'image/jpeg';
      else if (extension === '.webp') mimeType = 'image/webp';
      else if (extension === '.svg' && assetKind === 'htm_sketch') mimeType = 'image/svg+xml';
    }

    if (assetKind === 'htm_sketch') {
      const allowedImageMimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);
      if (!allowedImageMimes.has(mimeType)) {
        throw new Error(
          `Unsupported HTM sketch image type "${mimeType}". Allowed types: ${Array.from(allowedImageMimes).join(', ')}`,
        );
      }
    } else {
      const allowedSwatchExtensions = new Set(['.png', '.jpg', '.jpeg', '.webp']);
      const allowedSwatchMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
      if (!allowedSwatchMimes.has(mimeType) || !allowedSwatchExtensions.has(extension)) {
        throw new Error('Library swatches must be PNG, JPEG, or WebP raster images.');
      }
    }

    const encoding = input.encoding ?? 'base64';
    let buffer: Buffer =
      encoding === 'utf8'
        ? Buffer.from(input.contentBase64OrUtf8 ?? '', 'utf8')
        : Buffer.from(input.contentBase64OrUtf8 ?? '', 'base64');

    if (buffer.byteLength === 0) {
      throw new Error(
        assetKind === 'htm_sketch'
          ? 'Cannot upload an empty (0-byte) HTM sketch.'
          : 'Cannot upload an empty (0-byte) swatch image.',
      );
    }
    if (buffer.byteLength > MAX_ASSET_SIZE_BYTES) {
      throw new Error(
        assetKind === 'htm_sketch'
          ? `HTM sketch file size (${buffer.byteLength} bytes) exceeds maximum limit of ${MAX_ASSET_SIZE_BYTES} bytes (5 MB).`
          : `Swatch image size (${buffer.byteLength} bytes) exceeds maximum limit of ${MAX_ASSET_SIZE_BYTES} bytes (5 MB).`,
      );
    }

    let sanitizedSvgApplied = false;
    if (assetKind === 'htm_sketch' && (mimeType === 'image/svg+xml' || extension === '.svg')) {
      const textContent = buffer.toString('utf8');
      if (!textContent.includes('<svg')) {
        throw new Error('Invalid SVG file: missing <svg> root element.');
      }
      const { sanitizedSvg, modified } = sanitizeSvgContent(textContent);
      buffer = Buffer.from(sanitizedSvg, 'utf8');
      sanitizedSvgApplied = modified;
    }

    const sha256Hex = crypto.createHash('sha256').update(buffer).digest('hex');
    const assetId = `${LIBRARY_ASSET_ID_PREFIX}${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
    const safeOrgSegment = actor.organizationId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const r2ObjectKey = validateSafeStorageObjectKey(
      `orgs/${safeOrgSegment}/library/assets/${assetId}_${sanitizedName}`,
    );
    const nowIso = new Date().toISOString();

    await this.r2Driver.put(r2ObjectKey, new Uint8Array(buffer), {
      contentType: mimeType,
      customMetadata: {
        assetId,
        organizationId: actor.organizationId,
        assetKind,
        sha256Hex,
      },
    });

    try {
      await this.driver
        .prepare(
          `INSERT INTO library_assets (
            id, organization_id, uploaded_by_user_id, uploaded_by_name,
            file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
            r2_object_key, asset_kind, sanitized_svg_applied, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          assetId,
          actor.organizationId,
          actor.userId,
          actor.displayName,
          originalName,
          sanitizedName,
          mimeType,
          buffer.byteLength,
          sha256Hex,
          r2ObjectKey,
          assetKind,
          sanitizedSvgApplied ? 1 : 0,
          nowIso,
        )
        .run();
    } catch (dbErr) {
      await this.r2Driver.delete(r2ObjectKey).catch(() => false);
      throw dbErr;
    }

    const record = LibraryAssetRecordSchema.parse({
      id: assetId,
      organizationId: actor.organizationId,
      uploadedByUserId: actor.userId,
      uploadedByName: actor.displayName,
      fileName: originalName,
      sanitizedName,
      mimeType,
      sizeBytes: buffer.byteLength,
      sha256Hex,
      r2ObjectKey,
      assetKind,
      sanitizedSvgApplied,
      createdAt: nowIso,
    });

    await this.recordAssetAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.asset_uploaded',
      summary:
        assetKind === 'htm_sketch'
          ? `Uploaded brand library HTM sketch "${originalName}" (${buffer.byteLength} bytes)`
          : `Uploaded library swatch "${originalName}" (${buffer.byteLength} bytes)`,
      metadata: {
        assetId,
        assetKind,
        mimeType,
        sizeBytes: buffer.byteLength,
        sha256Hex,
        sanitizedSvgApplied,
      },
    });

    return record;
  }

  /**
   * Retrieves an organization-scoped library asset (material swatch or HTM sketch),
   * strictly enforcing organization isolation.
   */
  async downloadLibraryAsset(
    actor: ActorIdentity,
    assetId: string,
  ): Promise<{ asset: LibraryAssetRecord; body: Uint8Array; safeHeaders: Record<string, string> }> {
    if (!identityAccessService.canReadLibrary(actor)) {
      throw new AuthorizationError('You do not have permission to view library assets.');
    }

    const row = await this.driver
      .prepare(
        `SELECT id, organization_id, uploaded_by_user_id, uploaded_by_name,
                file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
                r2_object_key, asset_kind, sanitized_svg_applied, created_at
         FROM library_assets
         WHERE id = ? AND organization_id = ? AND deleted_at IS NULL`,
      )
      .bind(assetId, actor.organizationId)
      .first<{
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
        asset_kind: LibraryAssetKind;
        sanitized_svg_applied: number;
        created_at: string;
      }>();

    if (!row) {
      throw new NotFoundError(`Library asset "${assetId}" not found.`);
    }

    const asset = LibraryAssetRecordSchema.parse({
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

    const r2Object = await this.r2Driver.get(asset.r2ObjectKey);
    if (!r2Object) {
      throw new NotFoundError(`Storage object for library asset "${asset.id}" is missing from storage.`);
    }

    const safeHeaders: Record<string, string> = {
      'Content-Type': asset.mimeType,
      'Content-Length': String(r2Object.body.byteLength),
      'Content-Disposition': `inline; filename="${asset.sanitizedName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'Cache-Control': 'private, max-age=3600',
    };

    return { asset, body: r2Object.body, safeHeaders };
  }

  /**
   * Soft-deletes an organization-scoped library asset and removes it from R2 storage.
   */
  async deleteLibraryAsset(actor: ActorIdentity, assetId: string): Promise<void> {
    if (!identityAccessService.canManageLibrary(actor)) {
      await this.recordAssetAudit({
        actorUserId: actor.userId,
        actorRole: actor.role,
        organizationId: actor.organizationId,
        action: 'asset.access_rejected',
        summary: `Rejected unauthorized library swatch deletion attempt on ${assetId} by ${actor.userId}`,
        metadata: { assetId },
      });
      throw new AuthorizationError('You do not have permission to delete library swatch images.');
    }

    const row = await this.driver
      .prepare(
        `SELECT id, organization_id, file_name, r2_object_key
         FROM library_assets
         WHERE id = ? AND organization_id = ? AND deleted_at IS NULL`,
      )
      .bind(assetId, actor.organizationId)
      .first<{ id: string; organization_id: string; file_name: string; r2_object_key: string }>();

    if (!row) {
      throw new NotFoundError(`Library asset "${assetId}" not found.`);
    }

    const nowIso = new Date().toISOString();
    await this.driver
      .prepare('UPDATE library_assets SET deleted_at = ? WHERE id = ? AND organization_id = ?')
      .bind(nowIso, assetId, actor.organizationId)
      .run();

    await this.r2Driver.delete(row.r2_object_key);

    await this.recordAssetAudit({
      actorUserId: actor.userId,
      actorRole: actor.role,
      organizationId: actor.organizationId,
      action: 'library.asset_deleted',
      summary: `Deleted library swatch "${row.file_name}" (${assetId})`,
      metadata: { assetId },
    });
  }
}
