# RUN APPAREL Tech Pack Studio — Governing Design System (`DESIGN_SYSTEM.md`)

**Status:** Approved & Implemented in Milestone 2, Phase B (Option 1 — Recommended Hybrid)  
**Governing Visual Identity:** Concept A (*Paper & Ink Evolution*)  
**Professional Editing Architecture:** Concept B (*Precision Studio 3-Zone Workbench*)  
**Beginner Onboarding Architecture:** Concept C (*Modern Creative Workspace Guided Mode*)

---

## 1. Typography System (Verified RUN APPAREL Stack)

Per verification of RUN APPAREL's actual brand identity, the design system uses three complementary typefaces self-hosted in `/src/index.css` and defined as Tailwind CSS v4 `@theme static` tokens in `/src/ui/tokens.css`. (`Public Sans` is **not** used.)

### Font Families

| Role | Font Family | CSS Variable | Usage & Rules |
| :--- | :--- | :--- | :--- |
| **Display & Primary UI Sans** | `Archivo` (variable 100–900) | `--font-display`, `--font-sans` | Workspace headers, table column labels, navigation controls, form labels, and general interface copy. Tight tracking (`-0.015em` to `-0.02em`) on headings. |
| **Editorial Chapter & Folio Serif** | `Instrument Serif` (400, 400 Italic) | `--font-serif` | Chapter numerals (`01.`–`06.`), Guided Mode chapter callouts, and specification dossier headers. |
| **Technical & Numeric Monospace** | `IBM Plex Mono` (400, 500) | `--font-mono` | Style codes (`RUN-DEV-101`), POM codes (`POM-01`), tolerances (`-0.5 / +0.5`), graded size measurements, grading formulas (`BASE + INDEX * STEP`), revision labels, and SHA-256 checksums. Always paired with `font-variant-numeric: tabular-nums`. |

### Semantic `rem` Typography Scale (`src/ui/tokens.css`)

All UI typography uses `rem` tokens so copy, labels, chips, and headings scale proportionally with the user's browser root font-size preference. Arbitrary `text-[*px]` utilities are disallowed in non-test UI files (enforced by `npm run lint`).

| Token | Utility | Value (`rem`) | Default at `16px` root | Usage |
| :--- | :--- | :--- | :--- | :--- |
| `--text-micro` | `text-micro` | `0.75rem` | `12px` | Minimum legibility floor for micro labels, compact tags, and badges. |
| `--text-meta` | `text-meta` | `0.8125rem` | `13px` | Metadata, helper text, timestamps, and step counters. |
| `--text-compact` | `text-compact` | `0.875rem` | `14px` | Dense table cells and compact controls. |
| `--text-label` | `text-label` | `0.9375rem` | `15px` | Navigation links, small buttons, chips, and form labels. |
| `--text-body` | `text-body` | `1.0625rem` | `17px` (line-height `1.55`) | Primary body copy, regular buttons, and form inputs (`--text-body--line-height: 1.55`). |
| `--text-subhead` | `text-subhead` | `1.125rem` | `18px` | Subsection headings and card titles. |
| `--text-heading` | `text-heading` | `1.25rem` | `20px` | Section headings and panel titles. |
| `--text-title` | `text-title` | `1.375rem` | `22px` | Drawer (`Sheet`) titles, wizard step headings, and `MeasureField` values. |
| `--text-display` | `text-display` | `1.75rem` | `28px` | Page-level display headings. |

---

## 2. Color & Surface Token Architecture (Paper & Ink)

All active color tokens are defined in `src/ui/tokens.css` inside `@theme static` and adapt automatically across **Light ("The Workshop")**, **Dark ("The Night Shift")**, and **High Contrast** (`data-theme="high-contrast"` or `prefers-contrast: more`) themes.

| Semantic Token | Light (Workshop) | Dark (Night Shift) | High Contrast (Light) | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `--color-bg` | `#f1efea` | `#1c1f18` | `#f1efea` | Primary warm archival paper canvas background. |
| `--color-surface` | `#faf9f6` | `#23271f` | `#faf9f6` | Header, toolbar strip, and secondary panel surface. |
| `--color-wash` | `#e4e1d8` | `#2c3126` | `#e4e1d8` | Hover states, subtle chips, and recessed strip fills. |
| `--color-raised` | `#ffffff` | `#363c2f` | `#ffffff` | Elevated cards, drawers (`Sheet`), menus, and active specification sheets. |
| `--color-text` | `#1d1f1a` | `#ecebe4` | `#1d1f1a` | Primary ink for headings, body text, and active numerals. |
| `--color-muted` | `#62655a` | `#a2a695` | `#47493f` | Secondary metadata, helper descriptions, and inactive navigation links. |
| `--color-line` | `rgb(29 31 26 / 0.18)` | `rgb(236 235 228 / 0.18)` | `rgb(29 31 26 / 0.5)` | Structural dividers and subtle borders. |
| `--color-line-control` | `rgb(29 31 26 / 0.55)` | `rgb(236 235 228 / 0.55)` | `rgb(29 31 26 / 0.65)` | Interactive control borders (3:1 WCAG 1.4.11). |
| `--color-volt` | `#cdf345` | `#cdf345` | `#cdf345` | Brand volt highlight (active navigation bar, primary button ink on dark). |
| `--color-volt-deep` | `#586c05` | `#586c05` | `#3c4e00` | Deep high-contrast volt for light surfaces. |
| `--color-btn-bg` | `#1d1f1a` | `#cdf345` | `#1d1f1a` | Primary CTA button background. |
| `--color-btn-text` | `#cdf345` | `#1d1f1a` | `#cdf345` | Primary CTA button text. |
| `--color-focus` | `#586c05` | `#cdf345` | `#3c4e00` | Keyboard `:focus-visible` outline ring (WCAG 2.4.7 / 2.4.11). |
| `--color-accent` | `#586c05` | `#cdf345` | `#3c4e00` | Accent words, dimension lines, and active selection ticks. |
| `--color-done` | `#586c05` | `#cdf345` | `#3c4e00` | Completed step and verification indicators. |
| `--color-warning` | `#8a5300` | `#f6c465` | `#704000` | Unsaved draft indicators and validation warnings. |
| `--color-danger` | `#b3261e` | `#f2b8b5` | `#950000` | Missing required fields, formula errors, and destructive actions. |

### Safe-Area Insets (`index.html` & `src/index.css`)

`index.html` sets `viewport-fit=cover` so full-bleed surfaces extend cleanly to notched display edges. `src/index.css` provides reusable safe-area inset utilities (`pt-safe`, `pb-safe`, `pl-safe`, `pr-safe`, `px-safe`, plus spacing variants `pt-safe-*`, `pb-safe-*`, `pl-safe-*`, `pr-safe-*`, `px-safe-*`) backed by `env(safe-area-inset-*, 0px)`:

- **`AppHeader`**: Applies `pt-safe px-safe` on `<header>` so navigation clears status-bar notches and landscape cutouts while keeping a single 64px desktop row (56px on phones).
- **`Sheet`**: Applies `pt-safe-4 px-safe-6` on the drawer header and `pb-safe-8 px-safe-6` on the scrolling drawer body.
- **`StepFlow`**: Applies `pb-safe-3` on the sticky bottom action bar so Back/Next/Finish controls stay clear of mobile home indicators.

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
