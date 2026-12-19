# RUN APPAREL Tech Pack Studio — Governing Design System (`DESIGN_SYSTEM.md`)

**Status:** Approved & Implemented in Milestone 2, Phase B (Option 1 — Recommended Hybrid)  
**Governing Visual Identity:** Concept A (*Paper & Ink Evolution*)  
**Professional Editing Architecture:** Concept B (*Precision Studio 3-Zone Workbench*)  
**Beginner Onboarding Architecture:** Concept C (*Modern Creative Workspace Guided Mode*)

---

## 1. Typography System (Verified RUN APPAREL Stack)

Per verification of RUN APPAREL's actual brand identity, the design system uses three complementary typefaces loaded in `/index.html` and mapped to semantic CSS custom properties in `/src/index.css`. (`Public Sans` is **not** used.)

| Role | Font Family | CSS Variable | Usage & Rules |
| :--- | :--- | :--- | :--- |
| **Display & Primary UI Sans** | `Archivo` (400, 500, 600, 700) | `--font-display`, `--font-sans` | Workspace headers, table column labels, navigation controls, form labels, and general interface copy. Tight tracking (`-0.015em` to `-0.02em`) on headings. |
| **Editorial Chapter & Folio Serif** | `Instrument Serif` (400, 400 Italic) | `--font-serif` | Chapter numerals (`01.`–`06.`), Guided Mode chapter callouts, and specification dossier headers. |
| **Technical & Numeric Monospace** | `IBM Plex Mono` (400, 500, 600) | `--font-mono` | Style codes (`RUN-DEV-101`), POM codes (`POM-01`), tolerances (`-0.5 / +0.5`), graded size measurements, grading formulas (`BASE + INDEX * STEP`), revision labels, and SHA-256 checksums. Always paired with `font-variant-numeric: tabular-nums`. |

---

## 2. Color & Surface Token Architecture (Paper & Ink Evolution)

All colors are calibrated for WCAG 2.2 AA/AAA legibility on warm archival paper surfaces:

| Semantic Token | Hex Value | Contrast Ratio (vs `#FAF9F5` / `#FFFFFF`) | Purpose |
| :--- | :--- | :--- | :--- |
| `--surface-canvas` | `#FAF9F5` | — | Primary warm Alabaster paper background across the application. |
| `--surface-sheet` | `#FFFFFF` | — | Crisp white specification sheet surface for active tables and forms. |
| `--surface-subtle` | `#F3F1EC` | — | Stone paper header/toolbar strip and docked panel chrome. |
| `--surface-recessed` | `#EAE7DF` | — | Table header row and recessed structural bar surface. |
| `--ink-primary` | `#141413` | **16.2:1 (AAA)** | Primary carbon ink for headings, body text, and active numerals. |
| `--ink-secondary` | `#57534E` | **7.1:1 (AAA)** | Secondary metadata, helper descriptions, and inactive labels. |
| `--border-ink` | `#1C1917` | **14.8:1** | 1px structural architectural grid dividers and active input borders. |
| `--border-subtle` | `#D6D3CD` | — | Internal cell dividers and secondary field borders. |
| `--accent-sienna` | `#9A3412` | **6.4:1 (AA)** | Primary action emphasis (Unsaved Save button, Base Size highlight, active chapter numerals). |
| `--status-error-ink` / `--status-error-bg` | `#B91C1C` / `#FEF2F2` | **6.5:1 (AA)** | Missing required fields (`origin="missing"`), formula errors, and 409 conflict alerts. |
| `--status-warn-ink` / `--status-warn-bg` | `#B45309` / `#FFFBEB` | **5.1:1 (AA)** | Unsaved local draft buffer indicators and validation warnings. |
| `--status-ok-ink` / `--status-ok-bg` | `#15803D` / `#F0FDF4` | **5.2:1 (AA)** | Verified measurements (`verificationStatus="verified"`) and confirmed SQLite saves. |
| `--status-calc-ink` / `--status-calc-bg` | `#4338CA` / `#EEF2FF` | **7.4:1 (AAA)** | Formula/step-calculated graded cells (`origin="calculated"`). |

---

## 3. Data Provenance & Semantic Cell States

Every `TraceableNumber` and `TraceableString` renders both a **visual treatment** and an **explicit textual badge** so meaning never depends on color alone:

1. **`missing` (`MISS`)**: `#FEF2F2` background, `#B91C1C` border & text. Indicates a required or optional specification slot initialized by a category preset that has not yet been supplied by the user.
2. **`user_supplied` (`USER`)**: `#EFF6FF` badge with `#1D4ED8` border & text. Indicates an explicit measurement or specification entered by the user.
3. **`calculated` (`CALC`)**: `#EEF2FF` cell tint with `#4338CA` badge. Indicates a graded measurement deterministically derived via `Incremental Step` or `Explicit Formula` from the Base Size.
4. **`reference_derived` (`REF`)**: `#F5F5F4` badge with `#57534E` text. Indicates a structural reference inherited from a preset.
5. **`verified` (`✓ VER`)**: `#F0FDF4` badge with `#15803D` border & text. Indicates a specification verified against a physical sample or pattern block.

---

## 4. Component & Layout Primitives

- **1-Row Top Application Header**: Strictly three zones (Brand Wordmark, 5 Text Navigation Links, 1 Primary `New Tech Pack` CTA). No telemetry badges or clutter in the top bar.
- **Project Specification Ledger (`ProjectDashboard.tsx`)**: Supports toggling between **Ledger Table** view and **Folio Cards** view (persisted in `draftRecoveryService`), with an explicit **Archive Confirmation Modal** before moving any project to the archived state.
- **3-Zone Professional Workbench (`ProjectWorkspace.tsx`)**:
  - **Zone 1 (Left Specification Navigation Tree)**: Resizable (`180px`–`340px` via drag separator or `-`/`+` buttons) and collapsible (`44px` rail), with quick POM jump list and section issue indicators.
  - **Zone 2 (Center Technical Work Area)**: Sticky multi-size POM & Grading Matrix with pinned `POM Code` column, `Compact` / `Comfortable` density toggle, live Formula & Rule Bar (`fx`), and multi-row batch actions.
  - **Zone 3 (Right Contextual Inspector)**: Resizable (`260px`–`440px`) and collapsible (`44px` rail), displaying full `TraceableValue` provenance, multi-size formula derivation breakdown, linked 2D flat callout pins, and a live Validation Radar.
- **5-Chapter Guided Mode (`ProjectWorkspace.tsx`)**: Operates on the exact same `TechPackProject` record as Professional Mode, providing collapsible manufacturing primers, terminology definitions (*Finished Garment vs. Body Reference*, *ISO 4915 Stitch Classes*), and explicitly labeled non-applied examples (`Example Only — Not Applied to Your Spec`).
