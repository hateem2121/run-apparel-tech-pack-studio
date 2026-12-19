# PDF Publishing & Platform Test Report (Milestone 8)

## 1. Automated Test Suite Summary (`npm test`)

All 7 test suites across Milestones 1 through 8 pass with **0 failures** and **0 skipped tests** using Node's built-in `node:test` runner against isolated temp-directory SQLite databases (`os.tmpdir()`):

| Test Suite File | Scope Covered | Result |
|---|---|---|
| `src/tests/foundation.test.ts` | Core schemas, measurement engine, validation engine, SQLite/D1 repository, revisions, submissions | **8 / 8 PASS** |
| `src/tests/security_milestone3.test.ts` | First-admin bootstrap, HttpOnly sessions, CSRF, RBAC (`customer`/`staff`/`admin`), R2 asset isolation, dev backup restore | **3 / 3 PASS** |
| `src/tests/drawing_milestone4.test.ts` | Vector drawing studio, callout linking, SVG validation, annotation fidelity | **5 / 5 PASS** |
| `src/tests/manufacturing_milestone5.test.ts` | BOM, colorways, ISO 4915 seams, artwork, labels, packaging, quality standards | **5 / 5 PASS** |
| `src/tests/template_milestone6.test.ts` | 79 built-in templates, 31 component blocks, 75 canonical POMs, non-destructive migration | **6 / 6 PASS** |
| `src/tests/import_milestone7.test.ts` | Document import / OCR staging, mapping profiles, provenance tracking, non-destructive merge | **8 / 8 PASS** |
| `src/tests/pdf_milestone8.test.ts` | Milestone 8 PDF engine, layout model, presets, SVG neutralization, binary API, RBAC, branding logo, PDF.js text extraction | **10 / 10 PASS** |
| **TOTAL** | **All Platform Milestones (1–8)** | **45 / 45 PASS (100%)** |

---

## 2. Detailed Milestone 8 PDF Test Coverage (`src/tests/pdf_milestone8.test.ts`)

1. **`Milestone 8.1` — Deterministic Layout, Warning-Based Draft Policy & Zero-Value Safety:** Verifies incomplete drafts export cleanly without blocking, missing POMs render explicitly as `-`/`MISSING` (never `0`), imperial fractions render alongside decimals (`formatImperialFractionDisplay`), and source project metadata is not mutated.
2. **`Milestone 8.2` — All 7 Built-In Presets, 4 Paper/Orientation Modes & Multi-Archetype Rendering:** Verifies `A4`/`LETTER` × `portrait`/`landscape`/`mixed_auto_landscape_matrices` produce valid PDF 1.7 documents with `/Outlines` bookmarks, exact Pass-2 TOC page numbers, and `0` blank pages.
3. **`Milestone 8.3` — Wide Matrix Horizontal Column Partitioning & Super-Tall Row Continuation:** Verifies 10+ size grading tables split cleanly into synchronized parts repeating identifier columns, and multi-paragraph table cells chunk cleanly across continuation pages without footer overlap.
4. **`Milestone 8.4` — Immutable Snapshot Fidelity (`live_draft`, `revision_snapshot`, `submitted_snapshot`) & Authoritative Status:** Verifies Approved Snapshot suppresses the `DRAFT` watermark while Draft/Submitted/Revision Requested retain truthful watermarks and historical revisions match frozen payloads.
5. **`Milestone 8.5` — Live Express HTTP API (`?format=binary` & JSON), CSRF, `Cache-Control: private, no-store`, and SHA-256 Audit Persistence:** Verifies live HTTP publish routes return real `%PDF-` bytes with `application/pdf`, `Content-Disposition: attachment`, `Cache-Control: private, no-store`, and immutable `pdf_export_audits` entries.
6. **`Milestone 8.6` — Multi-Tenant RBAC Isolation & External Staff Snapshot Boundary:** Verifies `customer_beta` is rejected (403) from `customer_alpha` projects/configs/exports; external `staff` is rejected from customer drafts/revisions and permitted only on `submitted_snapshot`.
7. **`Milestone 8.7` — Raw SVG Vector Extraction, Strict Artboard Clipping, Malicious Construct Neutralization & PDF.js Real Text Extraction:** Verifies imported `<svg>` containing `<script>`, `<!ENTITY>`, `<foreignObject>`, `onload=`, `<filter>`, and real `<path>/<rect>/<line>/<circle>/<text>` primitives strips all unsafe constructs, discloses fallbacks, emits real PDF vector primitives, and extracts `"CENTER FRONT ZIP"` via Mozilla `pdfjs-dist`.
8. **`Milestone 8.8` — Cover Layout Styles (`dossier_grid`, `minimal_technical`, `split_visual`) & Drawing View Filtering (`includedDrawingViews`):** Verifies `split_visual` embeds the Front Technical Flat on Cover Page 1 and view filtering accurately includes/excludes `front`/`back`/`side`/`detail`/`interior` drawings.
9. **`Milestone 8.9` — Running Header/Footer Collision Protection & Provenance Path Stripping:** Verifies extraordinarily long customer brand names clamp cleanly with `fitSingleLineToWidth` without colliding with `STYLE / REV / STATUS` or `Page X of Y`, and `/tmp/...` / `C:\...` file paths strip cleanly from provenance.
10. **`Milestone 8.10` — Authorized Customer Brand Logo PNG Embedding & Cross-Tenant/Unshared Asset Rejection:** Verifies real PNG logo upload into `EphemeralFilesystemR2Driver` embeds cleanly on Cover Page 1 for the owning customer, while cross-tenant logo IDs and unshared draft assets requested by external staff are strictly rejected (`AuthorizationError`).

---

## 3. Build, Lint & Browser E2E Verification Gates

- **TypeScript + Vite Production Build (`compile_applet`):** PASS (lazy chunks verified for `PdfPublishingStudio`, `pdfjs-dist`, and `pdf.worker.min.mjs`).
- **Static Lint Verification (`lint_applet`):** Executed alongside final build check.
- **Headless Chromium Browser E2E & Visual Inspection (`playwright-cli`):** Verified real Mozilla PDF.js rendering (`data-renderer="pdfjs-dist-binary"`) across Cover (`dossier_grid`), Technical Drawing + Callout Legend, Landscape Multi-Size Grading Matrix, `split_visual` Cover, US Letter switch, and second product category (**Structured 6-Panel Cap**) with zero console/page errors and zero mutation of `RUN-DEV-101`.
