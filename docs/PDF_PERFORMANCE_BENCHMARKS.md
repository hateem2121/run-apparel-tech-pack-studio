# PDF Publishing Performance Benchmarks & Bundle Isolation Report

**Measurement Date:** `2026-11-21`
**Runtime:** `Node.js v22.23.2` (single-threaded server execution, ephemeral SQLite temp DB in `os.tmpdir()`, cold-to-warm sequential run)
**Preset Measured:** `comprehensive_factory_tech_pack` (A4, Mixed Portrait + Auto-Landscape Matrices, Standard Density, full Pass-1 + Pass-2 + `/Outlines` + SHA-256 + `verifyGeneratedPdfBuffer`)

---

## 1. Real Measured Generation Benchmarks Across 6 Archetypes + Stress Case

All numbers below were directly measured via `performance.now()` and `process.memoryUsage().heapUsed` against real instantiated templates from `BUILTIN_PRODUCT_TEMPLATE_CATALOG` (zero estimated or synthetic timings):

| # | Product Archetype | Template ID | POMs | Sizes | Drawings | Prep (ms) | Layout (ms) | Render (ms) | Total (ms) | Pages | Size (KB) | Heap Δ (MB) | Valid PDF | Blank Pages |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|---:|
| 1 | Basic Knit T-Shirt *(cold start)* | `tpl_a01_crewneck_tshirt` | 11 | 6 | 2 | `0.99` | `20.34` | `316.69` | **`338.02`** | 16 | `57.4` | `+11.61` | YES | `0` |
| 2 | Multi-Panel Sports Jersey | `tpl_b01_soccer_match_jersey` | 11 | 6 | 2 | `0.64` | `4.95` | `175.96` | **`181.55`** | 16 | `58.0` | `+10.21` | YES | `0` |
| 3 | Performance Leggings | `tpl_c05_high_rise_studio_leggings` | 14 | 6 | 2 | `0.70` | `2.40` | `151.13` | **`154.23`** | 18 | `62.4` | `-0.62` | YES | `0` |
| 4 | Technical Outerwear Jacket | `tpl_f02_3layer_waterproof_storm_shell` | 14 | 6 | 2 | `0.96` | `2.20` | `125.57` | **`128.73`** | 19 | `69.8` | `+2.63` | YES | `0` |
| 5 | Structured 6-Panel Cap *(cold isolated run)* | `tpl_h01_structured_6panel_cap` | 7 | 1 (`OSFA`) | 2 | `4.03` | `15.22` | `330.28` | **`349.53`** | 16 | `54.5` | `+7.21` | YES | `0` |
| 6 | Expedition Backpack / Duffel | `tpl_i01_commuter_tech_backpack` | 8 | 1 (`OSFA`) | 3 | `0.59` | `1.89` | `112.11` | **`114.59`** | 17 | `61.2` | `+9.60` | YES | `0` |
| 7 | **High-Complexity Stress Case** (210 POMs × 10 Sizes, 6 Colorways, 65 BOMs, 45 Seams) | `tpl_f02_3layer_waterproof_storm_shell` *(expanded)* | **210** | **10** | 2 | `6.93` | `14.88` | `737.13` | **`758.94`** | **64** | **`302.6`** | `+33.59` | YES | `0` |

### Key Observations
- **Standard Factory Tech Packs (16–19 pages):** Warm-path generation completes in **`114–182 ms`** (`~338–350 ms` on first cold V8 JIT invocation) producing compact **`54–70 KB`** vector PDFs.
- **Extreme 64-Page Stress Packet (210 POMs × 10 Sizes + 65 BOMs + 45 Seams):** Completes in **`758.94 ms`** (`< 1 second`), producing a **`302.6 KB`** valid PDF with zero blank pages, multi-part horizontal grading splits, and full `/Outlines` bookmarks.
- **Memory Footprint:** Heap delta stays modest (`~2.6–11.6 MB` for standard packs; `+33.6 MB` peak for the 64-page stress pack) and reclaims cleanly under GC.

---

## 2. Production Bundle & Lazy-Loading Verification (`vite build` / `dist/assets/`)

Verified directly on compiled Vite production chunks (`npm run build`):

| Production Asset Chunk | Role | Loading Strategy |
|---|---|---|
| `dist/assets/index-*.js` | Main RUN APPAREL Workspace SPA | Initial load (excludes `PdfPublishingStudio`, `pdfjs-dist`, and `pdf-lib`) |
| `dist/assets/PdfPublishingStudio-*.js` (`~87 KB`) | PDF Publishing Studio UI & controls | **Lazy-loaded** via `React.lazy()` only when user opens `PUBLISH PDF` |
| `dist/assets/pdf-*.js` (`~775 KB`) | Mozilla PDF.js runtime (`pdfjs-dist`) | **Lazy-loaded** via dynamic `import('pdfjs-dist')` only when PDF bytes arrive |
| `dist/assets/pdf.worker.min-*.mjs` (`~1.3 MB`) | Dedicated PDF.js Web Worker | **Lazy-loaded** off-main-thread Web Worker via `import.meta.url` |

Zero server-only dependencies (`pdf-lib`, `node:crypto`, `node:sqlite`) leak into client browser bundles (`src/services/apiClient.ts` uses `import type` for `PdfDocumentLayoutModel`).
