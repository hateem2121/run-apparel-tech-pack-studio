# PDF Section Layouts & Visual Design System

## 1. Visual Design Grammar (Industrial Paper & Ink)

Every PDF page follows the RUN APPAREL **Paper & Ink Architectural Dossier** aesthetic optimized for both monochrome laser factory floor printers and color screen inspection:

- **Primary Ink:** Charcoal `#1C1917` / `rgb(0.11, 0.10, 0.09)` for section banners, borders, and body copy.
- **Secondary Rule / Grid Ink:** Warm stone gray `rgb(0.75, 0.72, 0.68)` (`0.6 pt` hairlines) and alternating row tints `rgb(0.98, 0.975, 0.965)` that remain legible in grayscale printing.
- **Accent Terracotta Ink:** `rgb(0.60, 0.20, 0.07)` (`#9A3412`) for right-aligned running header metadata (`STYLE / REV / STATUS`), callout badges, and critical warning accents.
- **Warning Callout Surface:** Warm amber tint `rgb(1.0, 0.965, 0.90)` with amber border `rgb(0.78, 0.45, 0.08)` so missing specs stand out immediately without obscuring text.

---

## 2. Cover Sheet Layout Styles (`coverLayoutStyle`)

`SEC-A · COVER & STYLE IDENTIFICATION` supports three selectable cover layouts configured via `config.coverLayoutStyle`:

1. **`dossier_grid` (Default — Architectural Dossier Grid):**
   - Optional authorized customer PNG/JPEG logo rendered cleanly above the identity grid (never stretched, aspect-ratio preserved).
   - 2-column `Document Identification & Authority Summary` grid (`Style Code`, `Product / Style Name`, `Product Category`, `Season / Collection`, `Customer / Brand Reference`, `Document Revision`, `Document Status`, `Source Snapshot`, `Export Timestamp (UTC)`, `Exported By Actor`, `Base Measurement Unit`, `Sample Base Size`).
   - Source Template Provenance box (when instantiated from a built-in blueprint).
   - Readiness and missing details summary (when warnings exist and the summary is enabled).
   - Included Tech-Pack Document Sections (Table of Contents) with Pass-2 stamped right-aligned page numbers (`p. 1`, `p. 2`, …).
2. **`minimal_technical` (Compact Engineering Sheet):**
   - Tight 3-column identity summary block with concise metadata density for fast sample-room binders, followed immediately by provenance, warnings, and the Table of Contents.
3. **`split_visual` (Visual Spec Cover with Embedded Front Flat):**
   - Embeds the project's primary **Front Technical Flat Specification** vector drawing panel (with callout pins and illustrative disclaimer) directly at the top of Cover Page 1 above a compact 3-column `Style Identification & Authority Summary (Split Visual Cover)` grid, followed by provenance, warnings, and TOC.

---

## 3. Section-by-Section Content Architecture

- **`SEC-B` Product Overview, Fit & Size Architecture:** Target silhouette, fit block, end-use intent, size scale summary (`S / M [BASE] / L / XL` or `OSFA`), and regional size label disclaimer.
- **`SEC-C` Technical Flat Drawings & Callout Legends:** Filtered by `config.includedDrawingViews` (`front`, `back`, `side`, `detail`, `interior`). Each included drawing renders inside a clipped `265 pt` vector artboard panel followed immediately by its numbered `Callout Legend` table (`Pin #`, `Callout Type`, `Linked Spec ID`, `Drawing Label`, `Resolved Specification / Status`).
- **`SEC-D` Points of Measure (POM) & Tolerance Specification:** Full POM code, name, measurement instruction/placement, dimension type (`finished_garment` vs `body_reference`), verification badge (`[USER]`, `[VERIFIED]`, `[UNVERIFIED]`, `[IMPORTED]`, `[MISSING]`), base size value (plus nearest `1/16"` imperial fraction when base unit is `IN`), and `- / +` tolerance bounds.
- **`SEC-E` Multi-Size Grading Specifications:** Auto-landscape wide matrix (`POM Code`, `POM Name`, `Grading Rule / Step`, `Unit / Tol`, plus ordered size columns with `[BASE]` highlight and `[M]` manual-override markers). Automatically splits wide size scales (`> 8` sizes) into synchronized multi-part tables (`Part 1 of N`, `Part 2 of N`) repeating identifier columns on every slice.
- **`SEC-F` Bill of Materials (BOM) & Consumption Schedule:** Component code, category, material name, fiber composition, GSM/weight, placement, consumption yield + unit, supplier/article reference, and verification origin.
- **`SEC-G` Colorways & Component Color Mapping:** Colorway code, colorway name, Pantone/TCX reference, illustrative RGB preview swatch disclosure, and per-BOM component color assignment table (auto-partitioned across wide colorway sets).
- **`SEC-H` Construction, Stitch Classes & Seam Standards:** Seam ID, garment zone, ISO 4915 stitch class, SPI/SPC stitch density, seam allowance, thread/needle spec, reinforcement/taping instructions.
- **`SEC-I` Artwork, Print, Embroidery & Decoration Specs:** Placement zone, technique, dimensions, color count/Pantone references, application notes, and wash/crocking durability requirements.
- **`SEC-J` Labels, Hangtags, Care & Packaging Standards:** Main woven/heat-transfer neck label, care/fiber content instructions, country of origin, hangtag/barcode placement, polybag/carton pack ratios.
- **`SEC-K` Quality Assurance, Testing & AQL Inspection:** Inspection standard (e.g., ISO 2859-1 / ANSI Z1.4 AQL levels), critical/major/minor defect definitions, wash/shrinkage/colorfastness tests, and final QC sign-off disclaimer.
- **`SEC-L` Revision History, Provenance & Submission Log:** Saved revision milestones, revision notes, submission snapshots, review decisions, and sanitized import provenance filenames (with local disk paths stripped).
- **`SEC-M` Custom Specification Sections & Document Notes:** Project custom sections/fields plus optional per-export `customDocumentNotes` entered in the PDF Publishing Studio.
