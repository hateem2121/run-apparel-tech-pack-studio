# PDF Export Security, Tenant Isolation & Content Sanitization

## 1. Authentication, CSRF & Fail-Closed Route Protection

Every PDF publishing, configuration, preset, and audit history endpoint in `server.ts` enforces strict server-side authentication and CSRF protection before touching any repository or rendering code:

- `GET /api/v1/pdf-presets` — Authenticated session required (scoped strictly to caller's `organizationId`).
- `POST /api/v1/pdf-presets` — Authenticated session + verified `X-CSRF-Token` + Origin/Host check.
- `DELETE /api/v1/pdf-presets/:presetId` — Authenticated session + CSRF + ownership/organization check.
- `GET /api/v1/projects/:id/pdf-config` — Authenticated session + project/snapshot RBAC check.
- `PUT /api/v1/projects/:id/pdf-config` — Authenticated session + CSRF + customer/admin edit ownership check (external staff snapshot readers rejected).
- `POST /api/v1/projects/:id/pdf-publish` (`json` & `?format=binary`) — Authenticated session + CSRF + strict source-mode RBAC check.
- `GET /api/v1/projects/:id/pdf-exports` — Authenticated session + tenant/staff snapshot access check.

Unauthenticated requests fail closed with **HTTP 401**. Missing or mismatched CSRF headers on mutating/publish `POST`/`PUT`/`DELETE` routes fail closed with **HTTP 403**.

---

## 2. Multi-Tenant & Role-Based Access Boundaries (`customer`, `staff`, `admin`)

Original Version 1 roles are strictly preserved and enforced in `src/server/sqliteRepository.ts`:

| Role | Live Draft Export | Historical Revision Export | Submitted Snapshot Export | Cross-Tenant Customer Project | Customer Logo Asset Access |
|---|---|---|---|---|---|
| `customer` | Own org only | Own org only | Own org only | **DENIED (403)** | Own org project assets only |
| `staff` | Own internal org only (**DENIED** on external customer drafts!) | Own internal org only (**DENIED** on external customer revisions!) | Allowed on submitted customer snapshots | External drafts/revisions **DENIED (403)** | Only `is_submission_shared = 1` assets on submitted snapshots |
| `admin` | Allowed (audited) | Allowed (audited) | Allowed (audited) | Allowed (audited) | Allowed (audited) |

---

## 3. SVG Sanitization & Active-Content Neutralization

Customer-authored or imported SVG artwork passed to `extractRawSvgPayloadPrimitives` is treated as untrusted input and neutralized before any geometry is parsed:

- Strips `<script>...</script>` blocks and reports neutralization.
- Strips XML entity declarations (`<!ENTITY ...>`) and internal DTD subsets (`<!DOCTYPE ... [...]>`) to prevent entity expansion / XXE patterns.
- Strips `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, and `<applet>` elements.
- Strips inline event handler attributes (`on*=`) and `javascript:` URI payloads.
- Never executes SVG in a browser DOM or headless Chromium during PDF generation; geometry is parsed purely as inert numeric coordinates emitted as `pdf-lib` vector operators.

---

## 4. Filename, Header & Provenance Sanitization

- **Download Filename Sanitization:** Style codes, revision labels, and dates are scrubbed to `[A-Za-z0-9._-]` so `Content-Disposition: attachment; filename="..."` cannot suffer header injection or path traversal.
- **Internal Path Stripping (`sanitizeProvenanceFilename`):** Strips Unix/Windows directory prefixes (`/tmp/...`, `C:\Users\...`) from imported document provenance names so server or workstation file paths never leak into published PDFs.
- **Private No-Store Caching:** All PDF binary downloads and JSON publish responses emit `Cache-Control: private, no-store, max-age=0` and `X-Content-Type-Options: nosniff` so sensitive customer manufacturing specifications are never cached in shared proxies or CDNs.
- **Raw Backup Isolation:** Development database backups created by `devBackupRecoveryService` reside outside `public/` and `dist/` with restricted `0600` file permissions and are never exposed via HTTP routes.

---

## 5. Milestone 9 Submission PDF & Review Summary PDF Controls

- **Submitted PDF Integrity & Access (`GET /api/v1/submissions/:id/submitted-pdf`):**
  - Strictly enforces authentication, tenant isolation (customers may only download submissions belonging to their own `organization_id`; cross-tenant attempts return **HTTP 403/404**), and snapshot-only staff access (`staff` / `admin` may download submitted snapshots only).
  - Recomputes `SHA-256` on the stored object bytes against `submissions.submitted_pdf_sha256` before streaming and rejects tampered/mismatched blobs with an integrity error rather than serving corrupted bytes.
  - Serves `Cache-Control: private, no-store, max-age=0`, `X-Content-Type-Options: nosniff`, and sanitized `Content-Disposition` headers.
- **Separate Review Summary PDF (`POST /api/v1/submissions/:id/review-summary-pdf`):**
  - Enforces authenticated session + `X-CSRF-Token` + Origin/Host verification + submission RBAC.
  - Emits truthful non-factory-approved status labels (`STAFF ACCEPTED — NOT FACTORY APPROVED`) and never overwrites or mutates the immutable original submitted PDF.
- **Frozen Shared-Asset Isolation (`submission_assets`):**
  - Only assets explicitly marked `is_submission_shared = 1` at submission commit time are copied into frozen submission storage keys and referenced in `submission_assets`; private customer working assets (`is_submission_shared = 0`) are excluded from snapshots, staff review downloads, and submitted PDFs.

