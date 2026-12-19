# PDF Pagination, Overflow & Multi-Page Continuation Rules

## 1. Page Geometry & Safe Printable Margins

All printable coordinates derive strictly from `PAPER_DIMENSIONS_PT` and deterministic margin constants in `src/domain/pdfPublishingEngine.ts`:

| Constant / Metric | Value | Purpose |
|---|---|---|
| `A4` Portrait | `595.28 × 841.89 pt` (`210 × 297 mm`) | Standard international factory binder |
| `A4` Landscape | `841.89 × 595.28 pt` (`297 × 210 mm`) | Wide grading & colorway matrices |
| `LETTER` Portrait | `612.00 × 792.00 pt` (`8.5 × 11 in`) | Standard North American binder |
| `LETTER` Landscape | `792.00 × 612.00 pt` (`11 × 8.5 in`) | Wide North American matrices |
| `PAGE_MARGIN_PT` | `36 pt` (`0.5 in` / `12.7 mm`) | Safe printer non-printable edge buffer on all 4 sides |
| `HEADER_ZONE_HEIGHT_PT` | `40 pt` | Reserved running header band (title, subtitle, style/rev/status, divider rule) |
| `FOOTER_ZONE_HEIGHT_PT` | `30 pt` | Reserved running footer band (confidentiality note, UTC timestamp, engine, `Page X of Y`) |
| Safe Content Window | `contentBottomY = 36 + 30 = 66 pt` up to `contentTopY = heightPt - 36 - 40` | Strict invariant: no body text, border, or artboard may draw outside `[contentBottomY, contentTopY]` |

---

## 2. Deterministic Pagination Rules

1. **Section Start Boundaries:** Each major section (`SEC-A` through `SEC-M`) starts on a fresh page when `startsOnNewPage: true` or when its `preferredOrientation` differs from the preceding page's orientation.
2. **Orphan Header Prevention:**
   - Before drawing any table title + subtitle + column header bar, the engine verifies `cursorY - (headerBlockH + colHeaderH + 24) >= tracked.contentBottomY`. If insufficient vertical height remains for the header plus at least one data row, the entire table starts cleanly on a new continuation page.
   - Before drawing any `drawing_panel` (`265 pt` height + `16 pt` bottom safety buffer), the engine checks `cursorY - (panelHeight + 16) >= tracked.contentBottomY` so a drawing title bar is never stranded at the bottom of a page without its artboard.
   - Before drawing any `key_value_grid` row, the engine computes wrapped row height dynamically and breaks cleanly to a continuation page if `cursorY - rowHeight < tracked.contentBottomY`.
3. **Automatic Continuation Headers:** Whenever a table spills onto a subsequent page, `drawTableHeader(true)` automatically redraws `"<Table Title> (Continued)"` and the full shaded column header bar at the top of the new page.
4. **Super-Tall Single Row Chunking:** If an individual table cell contains an extraordinarily long multi-paragraph construction or testing note (exceeding a single page's usable content height), `renderTechPackPdfDocument` chunks the wrapped lines into page-sized slices (`maxLinesPerChunk`), repeating the table column header on each continuation page so text never clips or collides with the running footer.
5. **Wide Column Matrix Partitioning (`partitionSizeColumns`):**
   - For grading matrices with large size scales (e.g., 10–14 sizes) or BOM/colorway matrices with many colorways, `partitionSizeColumns` calculates how many data columns fit cleanly inside `contentWidthPt` alongside locked identifier columns (`POM Code`, `POM Name`, `Grading Rule / Step`, `Unit / Tol`).
   - Excess size columns automatically split into synchronized continuation tables (`Part 1 of N`, `Part 2 of N`) repeating the locked identifier columns on every slice so factories can read every row without misaligning columns.
6. **Zero Blank Pages Invariant:** Pages are allocated lazily only when a section or content block has drawable content. Every automated test and benchmark asserts `blankPageCount === 0`.
7. **Warnings Across Pages:** The cover summary keeps each notice together when it fits on one page. A long summary continues above the next page’s footer with a repeated visual heading. A notice taller than a page remains one paragraph in the reading order.

---

## 3. Running Header & Footer Collision Protection

During Pass 2, the renderer measures the style, revision, and status together. If they need more room, it puts each on its own line inside the right side of the header. The left title and subtitle fit within their own area with a 16-point gap between columns. The footer reserves separate space for the page number.
