# PDF Print & Visual Quality Verification Report

## 1. Real PDF Structural & Multi-Format QA Samples

Four complete factory tech-pack PDFs were generated from `RUN-DEV-101` / full template specifications across every supported page size and orientation mode, saved to `/tmp/pdf-qa-samples/` (non-public `0700` temp directory), and parsed structurally with `pdf-lib` and Mozilla `pdfjs-dist`:

| QA Sample File | Page Count | Page 1 Geometry (pt) | File Size | Valid PDF 1.7 | `/Outlines` Bookmarks | Blank Pages |
|---|---:|---|---:|:---:|:---:|---:|
| `/tmp/pdf-qa-samples/A4_Portrait.pdf` | 16 | `595.28 × 841.89 pt` (portrait) | `59.4 KB` | YES | YES | `0` |
| `/tmp/pdf-qa-samples/A4_Landscape.pdf` | 18 | `841.89 × 595.28 pt` (landscape) | `58.2 KB` | YES | YES | `0` |
| `/tmp/pdf-qa-samples/Letter_Portrait.pdf` | 16 | `612.00 × 792.00 pt` (portrait) | `57.7 KB` | YES | YES | `0` |
| `/tmp/pdf-qa-samples/Letter_Landscape.pdf` | 18 | `792.00 × 612.00 pt` (landscape) | `57.6 KB` | YES | YES | `0` |

---

## 2. Live Headless Chromium + Mozilla PDF.js Visual Inspection

The running web application (`http://localhost:3000`) was verified across two visual inspection rounds in headless Chromium (`1440×900`) rendering actual generated PDF binary bytes through `pdfjs-dist` + `pdf.worker.min.mjs`.

### Defects Discovered in Round 1 Visual Inspection & Fixed Before Completion

1. **Landscape Page Preview Horizontal Clipping (`PdfPublishingStudio.tsx`):**
   - *Observed in Round 1 (`r1-pdf-grading-landscape.png`):* A4 Landscape pages (`841.89 pt` wide) rendered wider than the right studio preview column inside a flex `items-center` container, clipping the leftmost (`POM Code`) and rightmost (`XL`) columns in the browser preview.
   - *Fix Applied:* Added `previewViewportRef` responsive fit-to-width scaling (`fitWidthScale = Math.min(1.2, containerW / baseViewport.width)`) and replaced `flex-col items-center` with a non-clipping `overflow-auto` container + `w-fit mx-auto` page frame.
   - *Verified in Round 2 (`r2-pdf-grading-landscape.png`):* All 8 columns (`POM Code`, `POM Name`, `Grading Rule / ...`, `Unit / Tol`, `S`, `M [BASE]`, `L`, `XL`), running headers, and footers rendered 100% uncropped edge-to-edge (`721×510px` crisp 2× DPR canvas).
2. **Table Subtitle Truncation (`pdfPublishingEngine.ts`):**
   - *Observed in Round 1:* Long table subtitles truncated mid-word at 145 characters (`"...shown a"`).
   - *Fix Applied:* Replaced `.slice(0, 145)` with full `wrapTextToLines(block.tableSubtitle, fontSansRegular, 7.0, tracked.contentWidthPt)` and dynamic `headerBlockH` height computation.
   - *Verified in Round 2:* Full subtitle text rendered completely without truncation.
3. **Table Column Header Overflow (`pdfPublishingEngine.ts`):**
   - *Observed in Round 1:* Narrow column header labels could touch adjacent column borders (`Grading Rule / Ste`).
   - *Fix Applied:* Hoisted `fitSingleLineToWidth` to module scope and fitted every column header string cleanly inside `col.widthPt - 6`.
4. **Redundant Draft Watermark Text (`pdfPublishingEngine.ts`):**
   - *Observed in Round 1:* Draft documents rendered `"DRAFT (DRAFT) — NOT FACTORY APPROVED"`.
   - *Fix Applied:* Simplified cleanly to `"DRAFT — NOT FACTORY APPROVED"` whenever `documentStatusLabel === 'Draft'`.
5. **PDF.js v5+ Document Cleanup Crash on Live Option Switching (`PdfPublishingStudio.tsx`):**
   - *Observed during live E2E test:* Switching `coverLayoutStyle` from `dossier_grid` to `split_visual` threw `TypeError: loadedDoc.destroy is not a function` in the `useEffect` cleanup, unmounting `<PdfPublishingStudio>`.
   - *Fix Applied:* Added `safeDestroyDoc(doc, loadingTask)` guarding `destroy()` / `cleanup()` and added `pdfDocVersion` state so same-page-count regenerations always trigger a clean canvas redraw.
   - *Verified in Round 2 (`r2-pdf-split-visual.png`, `r2-pdf-cap-draft.png`):* Switching `coverLayoutStyle` -> `split_visual`, switching `A4` -> `LETTER`, and previewing a second product category (**Structured 6-Panel Cap**) all completed with zero React crashes and clean real PDF.js rendering.

---

## 3. Honest Verification Boundaries (What Was & Was Not Physically Tested)

- **Verified:** Real PDF 1.7 binary syntax, `pdf-lib` round-trip parsing, Mozilla `pdfjs-dist` rasterization & text extraction, Chromium visual pixel inspection on Portrait/Landscape/Split-Visual/Cap pages, A4 & US Letter geometry, `/Outlines` bookmarks, zero blank pages, zero text/header collisions.
- **NOT Physically Tested / Not Claimed:**
  - PDFs were **NOT** physically printed on paper via a hardware laser/inkjet printer or offset press.
  - PDFs are RGB standard PDF 1.7 office/factory dossiers — **NOT** `PDF/A` archival, **NOT** `PDF/X` commercial prepress, **NOT** `CMYK` or Pantone spot-ink separated, and **NOT** configured with trim/bleed/crop marks.
  - Colorway hex swatches are illustrative RGB screen previews unless physically lab-dip / swatch approved.
