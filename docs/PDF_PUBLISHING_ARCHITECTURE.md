# PDF Publishing Architecture — RUN APPAREL Tech Pack Studio

## 1. Architectural Goals & Principles

The Milestone 8 PDF Tech-Pack Publishing System transforms a RUN APPAREL `TechPackProject` (working draft, historical revision snapshot, or immutable submitted snapshot) into a deterministic, print-ready **PDF 1.7** vector and tabular manufacturing dossier without external paid SaaS dependencies or headless browser print hacks.

Core architectural principles:

1. **Zero Source Mutation:** Exporting or previewing a PDF is strictly a read-only projection from a frozen point-in-time `CapturedExportSourceSnapshot`. Publishing never alters `projects.updated_at`, `revision_number`, POM values, BOM quantities, or approval states.
2. **Typed Layout Model Before Byte Rendering:** All domain resolution, category-aware section applicability, multi-size column partitioning, callout-to-spec cross-referencing, and warning disclosure happen in a pure, testable `PdfDocumentLayoutModel` layer before `pdf-lib` emits any drawing operators.
3. **Warning-Based Draft Policy:** Incomplete working drafts are NEVER blocked from PDF export. Missing numeric values render explicitly as `—` (never `0`), missing specs generate explicit readiness notices on Cover Page 1 and in the studio UI, and non-approved documents carry truthful status labels plus an optional diagonal `DRAFT — NOT FACTORY APPROVED` watermark.
4. **Actual Generated PDF Preview:** The browser studio lazy-loads Mozilla PDF.js (`pdfjs-dist` + dedicated Web Worker) and renders the exact `Uint8Array` PDF bytes returned by the server (`data-renderer="pdfjs-dist-binary"`), ensuring 100% visual parity between preview, downloaded file, and browser print.
5. **Lazy-Loaded Bundle Isolation:** Neither `PdfPublishingStudio` nor `pdfjs-dist` loads on initial workspace boot; `ProjectWorkspace.tsx` mounts `<LazyPdfPublishingStudio />` via `React.lazy` + `<React.Suspense>`, and `apiClient.ts` uses `import type` for PDF domain types so `pdf-lib` and `node:crypto` never enter the client bundle.

---

## 2. End-to-End Publishing Pipeline

```
[Client UI: LazyPdfPublishingStudio]
   │  POST /api/v1/projects/:id/pdf-publish (JSON or ?format=binary)
   ▼
[Express Server: server.ts]
   │  1. Authenticate HttpOnly session cookie (or authorized test fixture)
   │  2. Enforce CSRF token + Origin check
   │  3. Delegate to SqliteTechPackStore.publishProjectTechPackPdf(...)
   ▼
[Repository & Authorization Layer: src/server/sqliteRepository.ts]
   │  4. Enforce tenant organization & staff snapshot-only RBAC boundaries
   │  5. Load immutable source (live_draft | revision_snapshot | submitted_snapshot)
   │  6. Optionally load authorized PNG/JPEG brand logo bytes from R2 driver
   │     (strict tenant & is_submission_shared check)
   ▼
[Pure Domain PDF Engine: src/domain/pdfPublishingEngine.ts]
   │  7. captureConsistentExportSource(...) -> frozen point-in-time snapshot
   │  8. buildTypedDocumentLayoutModel(...) -> sections, tables, vector flats, warnings
   │  9. renderTechPackPdfDocument(...)     -> Pass 1 (flow/wrap/paginate/clip)
   │                                           Pass 2 (exact TOC page numbers, headers,
   │                                           footers, Page X of Y, watermark, PDF Outlines)
   │ 10. verifyGeneratedPdfBuffer(...)      -> structural integrity & page count check
   ▼
[Persistence & Response]
   │ 11. Compute SHA-256 checksum & record immutable row in pdf_export_audits + audit_events
   │ 12. Return PDF bytes (application/pdf or base64 JSON) with Cache-Control: private, no-store
   ▼
[Client Real PDF.js Preview & Download]
   │ 13. Lazy-load pdfjs-dist + pdf.worker.min.mjs -> decode actual PDF bytes
   │ 14. Render DPR-scaled active page to <canvas> with responsive fit-to-width scaling
   │ 15. Download exact PDF binary or print via isolated hidden iframe (no window.open)
```

---

## 3. Codebase Module Boundaries

| Module | Layer | Responsibility |
|---|---|---|
| `src/domain/pdfPublishingSchemas.ts` | Shared Schema | Zod schemas for `PdfDocumentConfiguration`, presets (`BUILT_IN_PDF_PRESETS`), section IDs, cover styles, drawing view filters, and export audit records |
| `src/domain/pdfPublishingEngine.ts` | Server/Domain Engine | Snapshot capture, status authority, category applicability, SVG vector sanitizer & parser, typed layout builder, `pdf-lib` renderer, bookmark outline writer, and PDF verification |
| `src/server/migrations.ts` & `migrations/0005_pdf_publishing_engine.sql` | Persistence Schema | `project_pdf_configs`, `pdf_layout_presets`, and `pdf_export_audits` tables (Cloudflare D1 compatible SQL) |
| `src/server/sqliteRepository.ts` | Repository & RBAC | Tenant-scoped config/preset CRUD, snapshot resolution, logo asset authorization, PDF publish orchestration, and immutable audit logging |
| `server.ts` | HTTP API Layer | `/api/v1/pdf-presets`, `/api/v1/projects/:id/pdf-config`, `/api/v1/projects/:id/pdf-publish` (`json` & `?format=binary`), `/api/v1/projects/:id/pdf-exports` |
| `src/services/apiClient.ts` | Typed Client | Type-safe fetch wrappers using `import type` to keep server PDF libraries out of browser chunks |
| `src/components/PdfPublishingStudio.tsx` | Lazy Frontend Studio | Preset/config/section/branding studio, real Mozilla PDF.js viewer (`pdfjs-dist`), responsive fit-to-width & zoom, keyboard nav, download, and iframe print |

---

## 4. Storage & Persistence Tables (`0005_pdf_publishing_engine`)

- **`project_pdf_configs`**: Stores each project's saved `PdfDocumentConfiguration` JSON without touching the project's manufacturing payload or revision counter.
- **`pdf_layout_presets`**: Stores organization-scoped reusable custom layout presets (`scope = 'workspace' | 'organization' | 'user'`).
- **`pdf_export_audits`**: Append-only export ledger storing `project_id`, `organization_id`, `project_revision`, `source_type`, `source_reference_id`, `preset_id`, `document_status_label`, `page_count`, `file_size_bytes`, `file_sha256_hex`, `warning_count`, `exported_by_user_id`, `exported_at`, and sanitized summary metadata.
