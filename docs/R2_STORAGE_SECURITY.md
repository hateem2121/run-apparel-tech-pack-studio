# R2 Storage & Technical Asset Security (Milestone 3)

## 1. Storage Abstraction (`IR2CompatibleObjectStorageDriver`)
Binary and vector technical assets (sketches, CAD/pattern previews, construction callouts, BOM swatches, and reference PDFs) are stored via `ProjectAssetStorageService` (`src/server/assetStorageService.ts`) backed by `IR2CompatibleObjectStorageDriver`:
- **Local Preview Adapter**: `EphemeralFilesystemR2Driver` (`/tmp/techpack-r2-preview`) with strict key validation and sidecar metadata.
- **Database Metadata**: Stored in SQLite/D1 `project_assets` table (`sha256_hex`, `storage_object_key`, `mime_type`, `size_bytes`, `shared_with_submission`).

---

## 2. Upload Validation & Sanitization Controls
Every upload to `POST /api/v1/projects/:id/assets` enforces:
1. **Strict Size Limit**: Maximum 5 MB (`MAX_ASSET_SIZE_BYTES = 5 * 1024 * 1024`) per asset.
2. **Allowlisted MIME Types**:
   - `image/png`, `image/jpeg`, `image/webp`, `image/svg+xml`, `application/pdf`.
3. **Dangerous Extension Blocklist**:
   - Files ending in `.exe`, `.dll`, `.bat`, `.cmd`, `.sh`, `.bash`, `.ps1`, `.js`, `.mjs`, `.cjs`, `.ts`, `.jsx`, `.tsx`, `.html`, `.htm`, `.php`, `.py`, `.rb`, `.jar`, `.msi`, `.vbs`, `.scr`, or `.com` are rejected with `400 Bad Request` regardless of declared MIME type.
4. **Filename & Storage Key Sanitization**:
   - `validateAndSanitizeFileName` strips directory components and non-alphanumeric characters.
   - `validateSafeStorageObjectKey` rejects `..`, leading `/`, backslashes, and control characters, preventing path traversal outside the storage bucket/directory.
   - Object keys follow deterministic tenant-scoped partitioning: `tenants/<orgId>/projects/<projectId>/assets/<assetId>_<sanitizedFileName>`.
5. **Active SVG Sanitization (`sanitizeSvgContent`)**:
   - Validates `<svg` root element presence.
   - Strips `<script>`, `<foreignObject>`, `<iframe>`, `<object>`, `<embed>` elements.
   - Strips inline event handlers (`onload=`, `onclick=`, `onerror=`, etc.) and `javascript:` / `data:text/html` URIs.

---

## 3. Download Authorization & Response Headers
Downloads via `GET /api/v1/projects/:id/assets/:assetId/download` enforce:
- **Object-Level Authorization**:
  - Customers can only download assets belonging to their `organizationId`.
  - RUN APPAREL Staff (`staff`/`admin`) can only download an asset if the parent project has been formally submitted (`hasSubmittedSnapshot = true`) AND the asset has `sharedWithSubmission = true`.
- **Hardened HTTP Headers**:
  - `X-Content-Type-Options: nosniff`
  - `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`
  - `Content-Disposition: inline; filename="<sanitized>"`
