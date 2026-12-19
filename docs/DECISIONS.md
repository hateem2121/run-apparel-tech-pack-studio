# Architectural Decision Log (ADR)

## ADR-001: Hybrid Relational + JSON Aggregate Schema in SQLite / Cloudflare D1
- Store indexed query metadata as SQLite columns in `projects`, while storing the Zod-validated `TechPackProject` aggregate in `payload_json` (and immutable snapshots in `project_revisions` and `submissions`).

## ADR-002: Async `ID1CompatibleSqlDriver` & Versioned Non-Destructive Migrations
- Standardize `ID1CompatibleSqlDriver` (`src/server/cloudStorageAbstraction.ts`) with atomic `batch(statements)` execution and versioned non-destructive SQL migrations (`0001_initial_foundation`, `0002_auth_sessions_rbac_assets`).

## ADR-003: Fixed-Point Arithmetic, Cross-POM Grading Formulas & Circular Dependency Detection
- Implement `src/domain/measurementEngine.ts` using fixed-point rounding (`roundFixed`), exact `1 in = 25.4 mm` conversion, a recursive-descent formula parser supporting cross-POM variables (`CHEST_WIDTH * 0.5 + 1.0`), and DFS circular dependency detection (`detectPomFormulaCircularDependencies`).

## ADR-004: Hybrid 2D Apparel CAD Engine (`svg_native_v1` + Precompiled VectorCraft `v0.23.0` WASM Co-Processor)
- Maintain canonical garment geometry and bidirectional POM/BOM/Construction links in `TechnicalDrawing` (`vectorCadEngine.ts`), while mounting precompiled VectorCraft `v0.23.0` (`webgl` + WebAssembly) at `/vendor/vectorcraft/` via `syncDrawingDocToVectorCraftWasm`.

## ADR-005: Option 1 Recommended Hybrid Design System (`Archivo` + `Instrument Serif` + `IBM Plex Mono`)
- Combine *Paper & Ink Evolution*, *3-Zone Precision Studio*, and *Guided Mode* over a single shared canonical `TechPackProject` state.

## ADR-006: Invitation-Only Auth, Opaque HttpOnly Sessions & Snapshot-Scoped Staff Access Boundary
- Enforce `scrypt` password hashing, SHA-256 token hashing, `HttpOnly; SameSite=Lax` cookies, CSRF protection, and snapshot-only staff access to submitted customer projects.

## ADR-007: Dual-Artifact Development Backup Remediation (Raw `VACUUM INTO` Security Snapshot vs. Scrubbed & Re-Vacuumed Sanitized SQLite Derivative)
- **Context (Milestone 5 §2):** SQLite `VACUUM INTO` creates a complete logical copy of the source database, including `users.password_hash`, `users.password_salt`, `sessions`, `invitations`, `password_recovery_tokens`, and `dev_email_outbox`.
- **Decision:** Explicitly classify raw `VACUUM INTO` snapshots as `SENSITIVE_FULL_SECURITY_BACKUP` (`/tmp/techpack-dev-backups/raw-security/`, mode `0600`) AND generate a separate, explicitly scrubbed and re-vacuumed **Sanitized SQLite Derivative** (`/tmp/techpack-dev-backups/sanitized/`, mode `0600`) verified by `verifySanitizedSqliteDerivative` so zero credentials or deleted freelist pages remain.


---

## Milestone 6 Architectural Decisions (ADR-016 to ADR-020)

- **ADR-016: Compact Seed Expansion with Strict Runtime Zod Validation for 79 Templates**:
  - *Decision*: Generate all 79 built-in templates deterministically from structured category/family blueprint seeds in `src/domain/templateCatalog.ts` and validate every expanded blueprint via `ProductTemplateBlueprintSchema.parse` at module load and test time.
- **ADR-017: Composable Component Blocks with Explicit Mutual-Exclusion & Dependency Graphs**:
  - *Decision*: Represent collars, sleeves, closures, pockets, waistbands, and bag hardware as typed `ReusableComponentBlock` records (`REUSABLE_COMPONENT_BLOCK_LIBRARY`) validated by `detectComponentCompositionConflicts` before blueprint composition.
- **ADR-018: Five-Pillar Quality Model Separating Structural Completeness from Factory Validation**:
  - *Decision*: Never collapse template readiness into a single "Verified" badge; report `schemaValidity`, `structuralCompleteness`, `implementationCorrectness`, `manufacturingContentVerification`, and `factoryValidationStatus` (`not_factory_validated`) independently.
- **ADR-019: Explicit `compositionMarkedComplete` Flag on Material Fiber Breakdowns**:
  - *Decision*: Preserve $\pm 0.05\%$ tolerance around $100\%$ (`[99.95%, 100.05%]`) while emitting a non-blocking warning (`incomplete_partial_draft`) when `compositionMarkedComplete === false` and a blocking error (`invalid_marked_complete_total`) when `compositionMarkedComplete === true` and sum $\notin [99.95\%, 100.05\%]$.
- **ADR-020: Opt-In Non-Destructive Project Template Migration with Pre-Migration Revision Snapshot**:
  - *Decision*: Publishing a newer template version never mutates existing projects. Project owners can preview structural diffs (`previewProjectTemplateMigration`) and apply additive updates (`applyProjectTemplateMigration`) only after an automatic pre-migration revision snapshot is recorded.

---

## Milestone 8 Architectural Decisions (ADR-021 to ADR-026)

- **ADR-021: Pure `pdf-lib` Server Rendering + Lazy Mozilla `pdfjs-dist` Binary Preview**:
  - *Decision*: Generate native PDF 1.7 vector and text streams directly via `pdf-lib` (zero headless Chromium HTML-to-PDF fragility, zero paid SaaS PDF APIs, Cloudflare Workers compatible) and preview the exact generated binary bytes in the browser via lazy-loaded Mozilla PDF.js (`pdfjs-dist` + dedicated Vite Web Worker) so preview and download remain 100% visually identical.
- **ADR-022: Two-Pass Layout & Pass-2 Exact TOC Stamping + `/Outlines` Bookmarks**:
  - *Decision*: Separate typed domain layout building (`buildTypedDocumentLayoutModel`) from `pdf-lib` serialization (`renderTechPackPdfDocument`). Pass 1 paginates sections, wraps cells, chunks super-tall rows, and captures exact section starting page indices; Pass 2 stamps real right-aligned TOC page numbers (`p. N`), width-fitted running headers/footers, `Page X of Y`, conditional non-approved watermarks, and native PDF `/Outlines` bookmarks.
- **ADR-023: Warning-Based Draft Export Policy (Never Block Drafts, Never Fabricate Zeros)**:
  - *Decision*: Ordinary working Draft PDFs always export regardless of incomplete POMs, tolerances, or BOM compositions. Missing numeric specs render explicitly as `—` (never `0`), readiness notices appear on Cover Page 1 and in the studio UI, and non-approved documents carry truthful status labels plus diagonal `DRAFT — NOT FACTORY APPROVED` watermarks.
- **ADR-024: Strict PDF Graphics-State Artboard Clipping & Pre-Hydration SVG Sanitization**:
  - *Decision*: Prioritize authentic sanitized `svgPayload` primitives before fallback category hydration when `vectorObjects` is empty; strip `<script>`, `<!ENTITY>`, `<foreignObject>`, `<iframe>`, `on*`, and `javascript:` constructs with explicit fallback disclosure; and wrap every `drawing_panel` in `pushGraphicsState / clip / endPath / popGraphicsState` so vector strokes never bleed outside artboard frames.
- **ADR-025: Tenant-Scoped & Snapshot-Shared Brand Logo Asset Authorization**:
  - *Decision*: Resolve `customerLogoAssetId` strictly through server-side tenant checks (`project_id` + `organization_id`) and enforce `is_submission_shared = 1` when external `staff` reviewers export customer `submitted_snapshot` PDFs, preventing cross-tenant or private draft asset leakage.
- **ADR-026: Client Bundle Isolation (`React.lazy` + `import type`)**:
  - *Decision*: Mount `PdfPublishingStudio` behind `React.lazy` + `<React.Suspense>` and use `import type` for `PdfDocumentLayoutModel` in `apiClient.ts`, keeping `PdfPublishingStudio`, `pdfjs-dist`, `pdf.worker.min.mjs`, `pdf-lib`, and `node:crypto` completely out of the initial SPA boot chunk.

---

## Milestone 9 Architectural Decisions (ADR-027 to ADR-030)

- **ADR-027: Frozen Snapshot Header Projection (`immutable_payload_json`) & Zero Live-Draft Leakage**:
  - *Decision*: Project submission queue and review workspace header fields (`styleName`, `styleCode`, `categoryId`) directly from `COALESCE(json_extract(s.immutable_payload_json, '$.style...'), p....)` rather than live `projects` columns, ensuring subsequent customer draft edits never leak into historical submission headers or staff review queues.
- **ADR-028: Strict `Staff Accepted` ≠ `Factory Approved` Semantic Boundary**:
  - *Decision*: Enforce `staff_accepted` (`is_factory_approved = 0`, `approval_scope = 'staff_technical_review_only'`) across database schema (`0006_submission_review_collaboration`), state machine transitions, staff/customer UI badges, and PDF watermarks/labels (`STAFF ACCEPTED — NOT FACTORY APPROVED`), prohibiting any code path from equating RUN APPAREL technical review acceptance with final factory production approval.
- **ADR-029: Immutable Submitted PDF vs. Separate On-Demand Review Summary PDF**:
  - *Decision*: Persist the original customer-submitted PDF once at submission commit time with a SHA-256 checksum verified on every download, and generate reviewer decision/feedback summaries strictly as a separate downstream PDF (`POST /api/v1/submissions/:id/review-summary-pdf`) so the original submitted record remains cryptographically unchanged across the full review lifecycle.
- **ADR-030: Idempotent Submission Commit, Staged R2 Rollback & Optimistic Concurrency**:
  - *Decision*: Require an `idempotencyKey` and server-authoritative `expectedProjectUpdatedAt` timestamp on submission commit; stage frozen asset copies and the submitted PDF before committing SQLite rows; delete staged R2 objects cleanly on any commit failure; and keep notification dispatch best-effort non-blocking so transient notification issues never fail or roll back a valid submission.


