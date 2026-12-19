# Architecture & Module Boundaries (Milestone 5)

## 1. Architectural Overview

**RUN APPAREL Tech Pack Studio** is architected as a modular, strict-TypeScript application designed for standalone execution in development and seamless future deployment to **Cloudflare Workers + Cloudflare D1 (SQLite) + Cloudflare R2**.

```text
+-----------------------------------------------------------------------------------+
|                        React 19 + TypeScript Frontend (SPA)                       |
|  - App.tsx (Top Bar Contract, Auth/CSRF Sync, Draft Recovery & 409 Controller)    |
|  - ProjectWorkspace.tsx (Guided Mode + 3-Zone Precision Studio + Spec Tree)       |
|  - ManufacturingSpecPanels.tsx (Material Library, Fiber Validator, Artwork,       |
|    ISO 3758 Care & Packaging, Quality Testing & 6 Fictional Product Archetypes)   |
|  - VectorCadStudio.tsx (2D Apparel CAD + VectorCraft v0.23.0 WASM Co-Processor)   |
+-----------------------------------------+-----------------------------------------+
                                          | REST JSON API (/api/v1/*) + HttpOnly Cookie + x-csrf-token
                                          v
+-----------------------------------------------------------------------------------+
|                 Server Security, Auth, Backup & Storage Services                  |
|  - securityService.ts (AccountSessionService, scrypt, SHA-256 Tokens, CSRF)       |
|  - devBackupService.ts (Raw Security Snapshot [0600] + Sanitized SQLite           |
|    Derivative [0600] + Isolated Restore Verifier)                                 |
|  - assetStorageService.ts (ProjectAssetStorageService, Deep SVG Sanitizer)        |
|  - sqliteRepository.ts (Async D1 Store, Snapshot-Scoped Staff Boundary)           |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|                        Pure Domain Layer (src/domain/)                            |
|  - schemas.ts (TechPackProject v2, TraceableNumber/String, Passthrough Custom)    |
|  - measurementEngine.ts (5 DimensionTypes, 5 GradingMethods, Cross-POM Formulas,  |
|    Circular Dependency Detection, Manual Override Locks, Exact 25.4mm Conversion) |
|  - manufacturingEngine.ts (Fiber 100% Validator, BOM Waste/Variant Matrix,        |
|    Colorway Deletion Guard, 8 Cross-Module Link Audits, 6 Archetype Fixtures)     |
|  - validationEngine.ts (Rule-ID Category-Aware Readiness & Completeness Engine)   |
|  - vectorCadEngine.ts & svgSecuritySanitizer.ts (2D CAD & SVG Security)           |
+-----------------------------------------------------------------------------------+
```


---

## Milestone 6 Addendum: Template Library, Component Composition & Governance Architecture

- **Template Domain Layer (`src/domain/templateSchemas.ts`, `src/domain/templateComponentsAndPoms.ts`, `src/domain/templateCatalog.ts`, `src/domain/templateEngine.ts`)**:
  - Adds **79 built-in product blueprints** across 10 product families (Groups A–J), **31 reusable technical component blocks**, and **75 canonical POM definitions**.
  - Provides deterministic component conflict detection (`detectComponentCompositionConflicts`), blueprint composition (`composeTemplateBlueprint`), 5-pillar template quality validation (`validateTemplateBlueprint`), project instantiation (`instantiateProjectFromTemplate`), and non-destructive template version migration (`previewProjectTemplateMigration`, `applyProjectTemplateMigration`).
- **Database Migration `0003_template_library_governance` (`migrations/0003_template_library_governance.sql`)**:
  - Adds `product_templates` and `template_versions` tables with server-side RBAC enforcement (`customer`, `staff`, `admin`) and security audit logging in `src/server/sqliteRepository.ts`.


## Milestone 7: Document Import Studio, Non-AI OCR, Field Mapping & Reconciliation Architecture

- **Document Import Engine (`src/domain/importSchemas.ts`, `src/domain/importEngine.ts`)**:
  - Multi-stage pipeline (Upload & Magic-Byte Validation → Format Parser / Conventional Non-AI OCR → Rule-Based Column Mapping → Dry-Run Reconciliation Preview → Transactional Commit with Revision Checkpoint).
  - Supports `.csv` (RFC 4180), `.xlsx` (`exceljs`), searchable & scanned `.pdf`, `.svg` vector shapes, raster images (`.png`, `.jpg`, `.webp`), and `.runpack.json` safe non-overwriting project cloning.
- **Database Migration `0004_document_import_engine` (`migrations/0004_document_import_engine.sql`)**:
  - Adds `import_sessions`, `import_jobs`, and `import_mapping_profiles` tables.
- **Document Import Studio UI (`src/components/DocumentImportStudio.tsx`)**:
  - Integrated into both Guided and Professional workspace modes with a 4-step workflow and Zone 3 field-level import provenance inspector cards.

---

## Milestone 8: Factory-Grade PDF Tech-Pack Publishing Engine & Mozilla PDF.js Studio

- **PDF Publishing Domain & Rendering Engine (`src/domain/pdfPublishingSchemas.ts`, `src/domain/pdfPublishingEngine.ts`)**:
  - Pure `pdf-lib` two-pass PDF 1.7 engine with frozen point-in-time `CapturedExportSourceSnapshot` capture (`live_draft`, `revision_snapshot`, `submitted_snapshot`), category-aware 14-section layout model (`SEC-A`–`SEC-N`), 8 built-in presets (default: compact sample-room pack), 3 cover layout styles (`dossier_grid`, `minimal_technical`, `split_visual`), A4/Letter Portrait/Landscape/Auto-Landscape matrices, horizontal column partitioning, super-tall single-row chunking, strict PDF graphics-state artboard clipping, raw SVG vector extraction & active-content neutralization, authorized PNG/JPEG brand logo embedding, Pass-2 exact TOC page stamping, native PDF `/Outlines` bookmarks, and SHA-256 checksum verification.
- **Database Migration `0005_pdf_publishing_engine` (`migrations/0005_pdf_publishing_engine.sql`)**:
  - Adds `project_pdf_configs`, `pdf_layout_presets`, and `pdf_export_audits` tables with strict tenant and staff snapshot-only RBAC boundaries.
- **Lazy-Loaded PDF Publishing Studio (`src/components/PdfPublishingStudio.tsx`)**:
  - Mounted via `React.lazy` + `<React.Suspense>` in `ProjectWorkspace.tsx`; lazy-loads Mozilla PDF.js (`pdfjs-dist` + `pdf.worker.min.mjs`) to render actual generated PDF binary pages (`data-renderer="pdfjs-dist-binary"`) with responsive fit-to-width scaling, zoom, keyboard navigation, direct download, and hidden-iframe print.



---

## Milestone 9: Customer Submissions, RUN APPAREL Technical Review & Revision Collaboration

- **Submission Workflow Domain & State Machine (`src/domain/submissionWorkflowSchemas.ts`, `src/domain/submissionStateMachine.ts`, `src/domain/submissionComparisonEngine.ts`)**:
  - Versioned workflow state machine (`1.0.0`) with explicit actor-guarded transitions (`submitted_awaiting_review`, `in_technical_review`, `revision_requested`, `staff_accepted`, `withdrawn`, `superseded`, `archived`), deterministic FIFO queue prioritization, strict separation between `Staff Accepted` and `Factory Approved`, deterministic 14-domain non-AI snapshot comparison, working-draft feedback target freshness detection, and 8-term Guided Mode glossary.
- **Database Migration `0006_submission_review_collaboration` (`migrations/0006_submission_review_collaboration.sql`)**:
  - Adds `submission_records_meta`, `submission_frozen_assets`, `submission_review_decisions`, `submission_feedback_items`, `submission_feedback_responses`, and `workflow_notifications` non-destructively on top of `0001`–`0005`.
- **Backend Workflow Service & 18 Authenticated API Routes (`src/server/submissionWorkflowService.ts`, `server.ts`)**:
  - Staged R2 frozen asset copies, committed immutable Milestone 8 PDFs verified via SHA-256, atomic SQLite batches with compensating R2 rollback on failure, idempotency replay, optimistic concurrency (`state_version` / `expectedUpdatedAt`), separate paginated Review Summary PDFs, tenant-isolated notifications + local dev email outbox capture, and frozen-snapshot summary projection (`json_extract(s.immutable_payload_json, ...)`).
- **Customer & Staff Collaboration UI (`CustomerSubmissionStudio.tsx`, `StaffReviewQueue.tsx`, `StaffReviewWorkspace.tsx`, `SubmissionComparisonView.tsx`, `NotificationsDrawer.tsx`)**:
  - 5-step Customer Submission Wizard with explicit private/shared attachment boundary, committed receipt, history, feedback response, and Guided Mode glossary; snapshot-only Staff Review Queue with pagination and FIFO ranking; read-only 3-Zone Staff Technical Review Workspace with non-destructive 2D SVG review overlay pins and append-only decisions; deterministic 14-domain comparison view; and top-nav `Alerts` notification drawer.

## Production readiness build (29 November 2026)

New domain modules in `src/domain/`, each with a schema file and a pure engine, wired into `validationEngine.ts` (findings by section) and the PDF engine:

| Area | Schema | Engine | Screen |
|---|---|---|---|
| Samples and fit | `sampleSchemas.ts` | `sampleEngine.ts` | `SampleRoundsPanel.tsx` |
| Compliance, label sheets, green claims | `complianceSchemas.ts`, `euFibreNames.ts`, `fibreNames.ts` | `complianceEngine.ts`, `labelSheetEngine.ts`, `greenClaimsEngine.ts` | `CompliancePanel.tsx`, `LabelSheetsTab.tsx` |
| Children's wear, packaging, take-back, size labels | `complianceSchemas.ts` | `productSafetyEngine.ts`, `labelComponents.ts` | `ProductSafetyTabs.tsx` |
| Colour approval and sign-off | `sampleSchemas.ts` | `colourApprovalEngine.ts` | `ColourApprovalPanel.tsx` |
| Costing (own table, staff only) | `costingSchemas.ts` | `costingEngine.ts` | `CostingPanel.tsx` |
| Factory comments | `factoryCommentSchemas.ts` | `factoryCommentEngine.ts` | `FactoryCommentsPanel.tsx` |
| Passport data | `complianceSchemas.ts` | `passportEngine.ts` | `ProductSafetyTabs.tsx` |
| 3D links | `threeDSchemas.ts` | `threeDEngine.ts` | `ThreeDPanel.tsx` |

Server side: `updateProject`, `restoreRevision` and both import paths run the save guards (`guardSampleRoundsOnSave`, `guardLabDipsOnSave`, `guardFactoryCommentsOnSave`, `stampThreeDImportsOnSave`), so who decided or imported what, and when, comes from the server. The `factory` role reads only shared, submitted packs. `src/server/autoBackupService.ts` makes the automatic backups; `storagePaths.ts` decides where they go and gives tests a temporary data folder.

