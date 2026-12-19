# PDF Rendering Engine Specification (`pdf-lib` + Mozilla `pdfjs-dist`)

## 1. Engine Stack & Selection Rationale

RUN APPAREL Tech Pack Studio intentionally avoids headless-browser HTML-to-PDF rendering (such as Puppeteer `page.pdf()`) and paid external PDF APIs in favor of a **100% deterministic, zero-external-API, native vector PDF pipeline**:

- **Server-Side PDF Generation (`pdf-lib` `^1.17.1`):**
  - Pure JavaScript/TypeScript PDF 1.7 writer that runs identically in Node.js (local dev/Cloud Run) and Cloudflare Workers (future production target).
  - Emits true mathematical vector paths (`drawSvgPath`, `drawLine`, `drawRectangle`, `drawEllipse`, `drawCircle`), native PDF clipping states (`pushGraphicsState`/`clip`/`endPath`/`popGraphicsState`), selectable vector text, embedded PNG/JPEG raster assets, and standard PDF `/Outlines` bookmark trees.
  - Sub-second execution across all standard garment archetypes (`~100–350 ms`) and even 210-POM stress cases (`~759 ms`).
- **Client-Side Preview Verification (`pdfjs-dist`):**
  - Lazy-loaded Mozilla PDF.js engine with dedicated Vite Web Worker (`pdf.worker.min.mjs`).
  - Parses and renders the **exact generated PDF binary bytes** returned by the server onto an HTML `<canvas>` at up to `2× DPR`, guaranteeing zero visual divergence between the studio preview and the downloaded PDF.

---

## 2. Two-Pass Deterministic Rendering Architecture

`renderTechPackPdfDocument(...)` executes in two deterministic passes over `PDFDocument`:

### Pass 1 — Section Flow, Pagination, Vector Drawing & Table Layout
1. Initializes Standard PostScript PDF fonts:
   - `Helvetica` / `Helvetica-Bold` (primary technical sans-serif)
   - `Times-Roman` / `Times-Bold` (editorial dossier headings)
   - `Courier` / `Courier-Bold` (monospace codes, measurements, tolerances, SHA-256 digests)
2. Iterates through every included `PdfLogicalSectionModel` in user-configured order.
3. Resolves per-section page geometry (`A4` or `LETTER`, `portrait` or `landscape`) via `getPageDimensionsPt(paperSize, orientation)`.
4. Records each section's exact starting `PDFPage` reference and 1-based page number (`sectionStartPages.set(sec.sectionId, ...)`).
5. Renders typed content blocks:
   - **`key_value_grid`:** 2-column or 3-column architectural specification tables with dynamic word-wrapped cell heights and optional authorized PNG/JPEG brand logo embedding on Cover Page 1.
   - **`warning_callout`:** High-visibility amber disclosure panels listing critical missing specs, unverified POMs, and broken callout references.
   - **`drawing_panel`:** Native vector artboard box with strict PDF graphics-state clipping (`pushGraphicsState` -> `moveTo/lineTo/closePath/clip/endPath` -> vector primitives & arrowhead callout pins -> `popGraphicsState`) so curves and strokes can never bleed outside the panel frame.
   - **`table`:** Multi-page specification tables with wrapped titles/subtitles, width-fitted column headers (`fitSingleLineToWidth`), alternating subtle row shading, word-wrapped cell lines (`wrapTextToLines`), automatic continuation page breaks with repeated `"Table Title (Continued)"` headers, and super-tall single-row chunking so multi-paragraph notes never overlap footers.
   - Registers exact Table of Contents page-number anchor slots (`__TOC_PAGE_<sectionId>__`) during Pass 1.

### Pass 2 — Exact TOC Stamping, Running Chrome, Watermarks & Bookmarks
1. **Exact TOC Page Numbers:** Walks all recorded TOC anchor slots on Cover Page 1 and stamps the real Pass-1 starting page number (`p. N`, right-aligned) in `Courier-Bold`.
2. **Running Headers & Footers:** Stamps every page with:
   - Top header rule, width-fitted left branding title + subtitle (`fitSingleLineToWidth` guarantees zero collision with right-aligned metadata), and right-aligned `STYLE: <code> · REV: <rev> · STATUS: <badge>`.
   - Bottom footer rule, optional confidentiality/custom footer note, export UTC timestamp + engine identifier (`run-pdf-publisher-1.0.0`), and right-aligned `Page X of Y`.
3. **Truthful Non-Approved Watermark:** When `includeDraftWatermark` is enabled and `isDraftOrUnapproved === true`, stamps a diagonal translucent watermark (`DRAFT — NOT FACTORY APPROVED` or `DRAFT (<STATUS>) — NOT FACTORY APPROVED`) across each page.
4. **Native PDF Bookmark Outlines (`/Outlines`):** Writes a valid PDF 1.7 `Outlines` dictionary linked to the document catalog with one clickable `XYZ` destination item per included section, verified by `verifyGeneratedPdfBuffer(...)`.

---

## 3. Typography & Character Encoding Hygiene

The factory file uses embedded Liberation and Noto fonts. `preparePdfText` standardizes selected punctuation. The renderer checks character coverage before laying out the text and reports an unsupported character.

Japanese kana and Korean Hangul use Noto Sans JP and Noto Sans KR. In the factory file, **East Asian character shapes** controls the shapes of shared characters. **Automatic** uses Japanese kana or Korean Hangul in the same text as a guide and uses Simplified Chinese shapes when the language is unclear. Choose a language for labels written only with shared characters.

---

## 4. Client-Side Mozilla PDF.js Preview Engine

`src/components/PdfPublishingStudio.tsx` decodes `generatedPdf.pdfBase64` into a `Uint8Array` and passes it to `pdfjs-dist`:

- **Worker Resolution:** `pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()` — bundled by Vite as an independent `.mjs` worker asset (`dist/assets/pdf.worker.min-*.mjs`).
- **Responsive Fit-to-Width & Zoom:** Measures `previewViewportRef.current.clientWidth` and computes `fitWidthScale = Math.min(1.2, containerW / baseViewport.width)` so both Portrait (`595×842 pt`) and Landscape (`842×595 pt`) pages display 100% uncropped at `100%` zoom, while `75% / 100% / 125% / 150%` zoom controls allow close inspection with non-clipping horizontal scroll.
- **Safe Cleanup Lifecycle:** Uses `safeDestroyDoc(doc, loadingTask)` to guard `destroy()`/`cleanup()` across `pdfjs-dist` v5+ worker proxies, cancels in-flight `page.render()` tasks on rapid navigation, and tracks `pdfDocVersion` so regenerating a PDF with an identical page count always forces a fresh canvas redraw.
