# Implementation Status — RUN APPAREL Tech Pack Studio

## Current state (29 November 2026)

The studio runs on this Mac only, as a local app at `http://127.0.0.1:3100` (Hateem's decisions, 29 Nov 2026: this Mac only, and port 3100 because Twenty CRM holds 3000). Data lives in `.data/storage`. Version history (git, local, no remote) starts at the baseline commit `a7efefb`.

| Area | State | How it was checked |
| --- | --- | --- |
| Milestones 1–9 | Built in Google AI Studio (14–22 Nov), then audited and repaired by Codex (25–29 Nov): safer saving, phone layouts, scan reading with Tesseract, accessible PDFs, imports, staff review. Database steps `0001`–`0009`. | `npm test`: 101 of 101 pass (29 Nov) |
| Review steps | Start review, decisions, withdraw and archive write nothing when a colleague saved first. | `src/tests/security_regressions.test.ts` (fails on the old code) |
| Drawing editor | VectorCraft `v0.24.1` since 29 Nov (was `v0.23.0`, kept as fallback). Same output through the studio's handoff on a fictional drawing. | [VECTORCRAFT_INTEGRATION.md](VECTORCRAFT_INTEGRATION.md) |
| First load | 162,121 bytes of compressed code (was 166,582); dialogs load when first opened. Above the old 150 KB phone target, by choice for a Mac-only studio. | Measured from the production build |
| Password reset | A reset code appears on screen only when the studio runs on this Mac alone; production, a network address and forwarded requests never return it. | `src/tests/security_regressions.test.ts` (fails on the old code) |
| Reviewer assignment | Reviewer name and permissions always come from the account list; stale saves are refused without a stray history entry. | `src/tests/security_regressions.test.ts` (fails on the old code) |
| Printed packs | 8 presets; the compact sample-room pack is the default (fictional jacket: 14 → 10 pages). | `src/tests/pdf_compact_pack.test.ts`; pages inspected as images |
| Milestone 10 (cloud) | Built by Codex in a separate copy on 22–23 Nov, never deployed. Parked, switched off, in [`archive/`](../archive/README.md). | Not run |
| Production readiness build | Branch `feature/production-readiness` (29 Nov): gap-list items 1–11, 13–18, 20 and 22, AI leftovers archived, supplier-name switch. Database step `0010_project_costings`. See [CHANGELOG](CHANGELOG.md) and [BUILD_PLAN_2026-11-29.md](BUILD_PLAN_2026-11-29.md). | `npm test`, `npx tsc --noEmit`, production build, browser checks in a throwaway studio; numbers in the build plan's status |
| Automatic backups | At start, every 6 hours and at shutdown, into `~/Documents/Tech Pack Studio Backups`, 14 kept, each test-restored; `scripts/restore-backup.mts`. | `src/tests/auto_backup.test.ts`; start, Ctrl+C, stop and closed-window signals in a running studio |
| PDF accessibility | Language tags on label lines, lists, classified headers and footers, sections as peer headings. veraPDF 1.30.0: 105 of 106 PDF/UA-1 rules on 9 layouts; the identifier is not added. | `scripts/check-pdf-ua.mts`, `scripts/audit-pdf-structure.mts`, `src/tests/pdf_ua_structure.test.ts` |
| Redesign | Every screen to be rebuilt on today's engine (Hateem, 3 Dec 2026). Plan 1 (foundation, header, Measurements step and Expert table) done and merged into `main` on 3 Dec; gate in [REDESIGN_GATE_1.md](REDESIGN_GATE_1.md) (editor speed on a phone 85, against a pass mark of 90: a known miss). No hosting for now: a local Mac app. Map and rules: [REDESIGN_PROGRAMME_2026-12-03.md](REDESIGN_PROGRAMME_2026-12-03.md); findings: [reviews/HONEST_REVIEW_2026-12-03.html](reviews/HONEST_REVIEW_2026-12-03.html). | Check-up 3 Dec: `npm test` 160 of 160, type check and build exit 0, 7 screens × 5 widths measured |
| Still open | Paper print check (Hateem prints the compact pack); brand hosting (item 19, parked); a screen-reader check before the PDF/UA identifier; more supplier file layouts and languages; copying Arabic or Urdu labels out of a PDF. | — |

The milestone tables below are the Google AI Studio record of 22 November 2026, kept as history.

## Milestone Summary

| Milestone | Scope | Status | Verification |
| --- | --- | --- | --- |
| **Milestone 1** | Domain Model, Zero-Fabricated-Data Templates, Fixed-Point Grading Engine, SQLite/D1 & R2 Adapters | **COMPLETE** | `foundation.test.ts` (Subtests 1–7) |
| **Milestone 2** | Option 1 Recommended Hybrid UI/UX (`Paper & Ink Evolution` + `Precision Studio` + `Modern Creative Workspace`), Guided & Professional Modes | **COMPLETE** | `foundation.test.ts` (Subtest 8) + Playwright UI verification |
| **Milestone 3** | Production-Grade Authentication, RBAC, Multi-Tenant Isolation, Single-Use Admin Bootstrap, Invitations, Password Recovery, Signed R2 Assets | **COMPLETE** | `security_milestone3.test.ts` (Subtests 3.1–3.3) |
| **Milestone 4** | VectorCraft `v0.23.0` Feasibility Gate & WASM Co-Processor Integration, 2D Apparel Vector CAD Engine, Bidirectional POM/BOM/Construction Linking, Deep SVG Sanitizer | **COMPLETE** | `drawing_milestone4.test.ts` (Subtests 4.1–4.5) + Playwright E2E |
| **Milestone 5** | Complete Manufacturing Specification Engine, Backup Security Remediation (`VACUUM INTO` vs Sanitized SQLite Derivative), 5 Measurement Types, 5 Grading Modes (Asymmetric & Cross-POM Formulas with Circular Detection), Material Library & Fiber Validation, BOM Variant/Waste Engine, Construction & ISO 4915/4916, Colorway Deletion Guard, Artwork, ISO 3758 Care & Packaging, Quality Requirements (`ISO 13935-2:2026`), 6 Fictional Product Archetypes | **COMPLETE** | `manufacturing_milestone5.test.ts` (Subtests 5.1–5.5) + Playwright E2E (`21/21` total subtests passing) |
| **Milestone 6** | Comprehensive Apparel & Accessories Template Library (79 Built-In Templates across 10 Families, 31 Reusable Component Blocks, 75 Canonical POMs, Conflict Detection, 5-Pillar Quality Model, Staff Governance `0003_template_library_governance`, Non-Destructive Project Migration) | **COMPLETE** | `template_milestone6.test.ts` (6/6 PASS) |
| **Milestone 7** | Document Import Studio, Conventional Non-AI OCR, Multi-Format Parsing (`.csv`, `.xlsx`, `.pdf`, `.svg`, raster images, `.runpack.json`), Mapping Profiles, Field-Level Provenance, Transactional Reconciliation (`0004_document_import_engine`) | **COMPLETE** | `import_milestone7.test.ts` (8/8 PASS) |
| **Milestone 8** | Factory-Grade PDF Tech-Pack Publishing Engine (`pdf-lib` + Lazy Mozilla `pdfjs-dist` Preview Studio), 7 Built-In Presets, 3 Cover Styles, Auto-Landscape Matrices, Clipped Vector Flats + Arrowhead Callouts, SVG Neutralization, Authorized PNG/JPEG Brand Logo Embedding, Pass-2 Exact TOC & `/Outlines` Bookmarks, Warning-Based Draft Policy, SHA-256 Audit Ledger (`0005_pdf_publishing_engine`) | **COMPLETE** | `pdf_milestone8.test.ts` (10/10 PASS) + Real Benchmarks + 2-Round Headless Chromium PDF.js Visual QA (**45/45 total tests PASS**) |
| **Milestone 9+** | Production Cloudflare Workers + D1 + R2 Cloud Provisioning, Transactional Email Provider, Native Embedded Unicode/CJK Fonts & Tagged `PDF/UA` Accessibility | **PLANNED** | Pending future milestone |


---

## Milestone 6–8 Verified Platform Inventory

| Deliverable | Status | Implementation Evidence |
|---|---|---|
| **10-Family Product Taxonomy & 79 Built-In Templates** | Completed & Tested | `src/domain/templateSchemas.ts`, `src/domain/templateCatalog.ts` (79 templates across Groups A–J) |
| **31 Reusable Component Blocks & Conflict Engine** | Completed & Tested | `src/domain/templateComponentsAndPoms.ts`, `detectComponentCompositionConflicts`, `composeTemplateBlueprint` |
| **75 Canonical POM Definitions (Zero Invented Values)** | Completed & Tested | `POM_TEMPLATE_LIBRARY` in `src/domain/templateComponentsAndPoms.ts` |
| **5 Additive Non-Destructive Migrations (`0001`–`0005`)** | Completed & Tested | `migrations/0001_initial_foundation.sql` through `0005_pdf_publishing_engine.sql` & `src/server/migrations.ts` |
| **Document Import Studio & Non-AI OCR (`0004`)** | Completed & Tested | `src/domain/importEngine.ts`, `src/components/DocumentImportStudio.tsx` |
| **Factory-Grade PDF Publishing Engine (`0005`)** | Completed & Tested | `src/domain/pdfPublishingEngine.ts`, `src/domain/pdfPublishingSchemas.ts`, `src/components/PdfPublishingStudio.tsx` |
| **Full Platform Automated Test Suite (`45 / 45 PASS`)** | Completed & Tested | All 7 suites (`foundation` 8, `security_milestone3` 3, `drawing_milestone4` 5, `manufacturing_milestone5` 5, `template_milestone6` 6, `import_milestone7` 8, `pdf_milestone8` 10) |



---

## Milestone 9 Verified Platform Inventory

| Deliverable | Status | Implementation Evidence |
|---|---|---|
| **Migration `0006_submission_review_collaboration` (6 New Tables)** | Completed & Tested | `migrations/0006_submission_review_collaboration.sql` & `src/server/migrations.ts` (`0001`–`0006` applied cleanly; `RUN-DEV-101` preserved) |
| **Workflow State Machine, FIFO Queue Ranking & 8-Term Guided Glossary** | Completed & Tested | `src/domain/submissionStateMachine.ts`, `src/domain/submissionWorkflowSchemas.ts` |
| **Immutable Snapshot Capture, Frozen Assets & Staged Rollback Service** | Completed & Tested | `src/server/submissionWorkflowService.ts` + 18 `/api/v1/...` routes in `server.ts` |
| **Strict `Staff Accepted` ≠ `Factory Approved` Semantics & PDF Watermarks** | Completed & Tested | `src/domain/pdfPublishingEngine.ts`, `StaffReviewWorkspace.tsx`, `CustomerSubmissionStudio.tsx` |
| **Deterministic 14-Domain Comparison & Stale Feedback Target Detection** | Completed & Tested | `src/domain/submissionComparisonEngine.ts`, `src/components/SubmissionComparisonView.tsx` |
| **5-Step Customer Submission Studio, Staff Review Queue & 3-Zone Workspace** | Completed & Tested | `CustomerSubmissionStudio.tsx`, `StaffReviewQueue.tsx`, `StaffReviewWorkspace.tsx`, `NotificationsDrawer.tsx` |
| **Full Platform Automated Test Suite (`50 / 50 PASS`, 8 Suites)** | Completed & Tested | 45 Milestone 1–8 regression tests + 5 Milestone 9 tests (`src/tests/submission_review_milestone9.test.ts`) |
| **Real-Browser Multi-Account E2E Acceptance (`playwright-cli` Chromium)** | Completed & Verified | 32 / 32 assertions passed across Admin, Customer A, Customer B & Staff (see `docs/MILESTONE9_E2E_REPORT.md`) |
| **Live Production Infrastructure (Cloudflare D1/R2 & External Email)** | Planned (Milestone 10) | Local `/tmp` SQLite & R2 preview + local `dev_email_outbox` only; not yet connected to live cloud services |
