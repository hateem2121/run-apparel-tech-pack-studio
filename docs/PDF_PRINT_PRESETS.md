# PDF Print Presets & Reusable Configuration System

## 1. Built-In Production Presets (`BUILT_IN_PDF_PRESETS`)

RUN APPAREL Tech Pack Studio ships with **8 built-in PDF layout presets** defined in `src/domain/pdfPublishingSchemas.ts` and exposed via `GET /api/v1/pdf-presets`. This table was generated from that file on 29 November 2026; an earlier version of this page listed preset names that never existed in the code.

| Preset ID | Label | Orientation | Included Sections |
|---|---|---|---|
| `compact_sample_room` (**default**) | Compact sample-room pack | Mixed (auto-landscape matrices) | All 17 sections (`SEC-A`–`SEC-Q`). Empty required sections are listed once under **Outstanding instructions** on the cover instead of printing near-empty pages, and short sections share a page when at least 310 pt is left. The cover and drawings keep their own pages. |
| `comprehensive_factory_tech_pack` | Comprehensive Factory Tech Pack | Mixed (auto-landscape matrices) | All 17 sections (`SEC-A`–`SEC-Q`), each on its own pages, with a readiness box on the cover |
| `condensed_factory_review` | Condensed Factory Review | Portrait | Cover, Overview & Colorways, Drawings, POMs, BOM |
| `measurement_grading_spec` | Measurement & Grading Specification | Landscape | Cover, Drawings, POMs, Multi-Size Grading, Samples & Fit, Revisions |
| `materials_bom_schedule` | Materials and BOM Schedule | Portrait | Cover, Overview & Colorways, Materials, BOM, Compliance & Traceability, Revisions |
| `construction_technical_details` | Construction & Technical Details | Portrait | Cover, Drawings, Seam & Construction, POMs, Quality |
| `artwork_placement_sheet` | Artwork and Placement Sheet | Portrait | Cover, Overview & Colorways, Drawings, Artwork & Placement, Labels & Care, Label Sheets per Market |
| `quality_packaging_review` | Quality and Packaging Review | Portrait | Cover, POMs, Labels & Care, Label Sheets per Market, Packing & Cartons, Quality, Compliance & Traceability, Revisions |

Three sections were added on 29 November 2026 (`feature/production-readiness`): `SEC-O` Samples & Fit History, `SEC-P` Compliance & Traceability and `SEC-Q` Label Sheets per Market. Saved print settings from before that date gain them through `completePdfSectionConfiguration` (`PDF_SECTIONS_ADDED_LATER`); a section with nothing in it is left out rather than listed as missing. Preset contents above were read from `BUILT_IN_PDF_PRESETS` on 29 November 2026.

New exports, packs without saved print settings and new submissions start on the compact pack. Submissions made before 29 November keep the full pack when their reading copy is rebuilt, and every submitted PDF keeps its exact bytes.

---

## 2. Granular Customization Controls

Users can start from any built-in or saved custom preset and customize:

- **Paper Size Standard:** `A4` (`595.28 × 841.89 pt` / `210 × 297 mm`) or `LETTER` (`612.00 × 792.00 pt` / `8.5 × 11 in`).
- **Orientation Strategy:**
  - `mixed_auto_landscape_matrices` (Recommended): Portrait for narrative, cover, and drawings; automatic Landscape for wide grading (`>= 4` sizes) and colorway matrices (`>= 4` colorways).
  - `portrait`: Forces Portrait across all pages (partitioning wide tables cleanly across synchronized column slices).
  - `landscape`: Forces Landscape across all pages.
- **Table Density:** `compact` (`7.5 pt` body), `standard` (`8.2 pt` body), or `comfortable` (`9.0 pt` body).
- **Cover Layout Style:** `dossier_grid`, `minimal_technical`, or `split_visual`.
- **Technical Drawing Views Filter (`includedDrawingViews`):** Checkbox toggles for `front`, `back`, `side`, `detail`, and `interior`.
- **Per-Section Controls (`sections[]`):**
  - Include / Exclude toggle
  - Custom display order (`Move Up` / `Move Down`)
  - Per-section orientation override (`Auto`, `Portrait`, `Landscape`)
  - `Force Include Even If Empty` flag
- **Branding & Running Chrome Controls:**
  - Branding mode (`run_apparel_default`, `co_branded`, `customer_primary`, `neutral_factory`)
  - Authorized customer brand logo selector (PNG/JPEG project assets)
  - Running header toggles (`includeStyleCodeInHeader`, `includeRevisionInHeader`, `includeStatusInHeader`)
  - Running footer toggles (`includePageNumbers`, `includeTimestampInFooter`, `includeConfidentialityFooter`, `customFooterText`)
  - Draft watermark toggle (`includeDraftWatermark`)
  - Optional per-export `customDocumentNotes`
- **Supplier names (`showSupplierNames`, 29 Nov 2026):** one switch for material suppliers ("Supplier:"), parts-list references ("Ref:"), supply-chain names, production and sample factory names and certificate holders. Unset, the server decides from the pack owner: withheld on RUN APPAREL's own packs (workspace type `internal`), shown on customer packs. Withheld names print as "withheld". The reading copy follows the same switch.

---

## 3. Saving Project Configs & Organization Presets

- **Project-Level Config (`PUT /api/v1/projects/:id/pdf-config`):** Persists the project's active `PdfDocumentConfiguration` in `project_pdf_configs` without touching `projects.updated_at` or `revision_number`.
- **Workspace Custom Presets (`POST /api/v1/pdf-presets`, `DELETE /api/v1/pdf-presets/:presetId`):** Saves tenant-scoped reusable presets in `pdf_layout_presets` so teams can standardize factory packets across an entire season.
- **Role Restrictions:** Customers may save and delete presets within their own organization; external staff viewing a customer's submitted snapshot cannot mutate customer-owned project PDF configs.
