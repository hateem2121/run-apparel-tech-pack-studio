# PDF Studio accessibility and document readability

## 1. Publishing Studio Web UI Accessibility (`PdfPublishingStudio.tsx`)

The interactive PDF Publishing Studio interface includes keyboard, labelling, and readability features:

- **Semantic Labels & Form Controls:** Every preset selector, paper size dropdown, orientation strategy selector, cover layout style selector, drawing view checkbox, logo picker, and running header/footer toggle uses explicit `<label htmlFor="...">` or `aria-label` bindings.
- **Keyboard Navigation:**
  - Refresh preview, Save print settings, Open PDF to print, Download PDF, section reordering, zoom, and page selection are available from the keyboard.
  - Focus the PDF page preview and use the left or right arrow key, Page Up, or Page Down to move between pages.
  - Open **Read this page as text** to read or copy the current page. It uses the PDF’s headings, table labels, and drawing descriptions. It follows the selected page and can be opened with the keyboard. Each page of a long table keeps its column names and shows the rows printed on that page. When text needs more width, the reader labels the scrolling area and makes it available from the keyboard.
- **Status Announcements & Motion Safety:**
  - The page indicator announces page changes. File checks are available in the export history.
  - Error alerts and PDF.js viewer notices use `role="alert"`.
  - Loading spinners include `motion-reduce:animate-none` to respect `prefers-reduced-motion`.
- **High-Contrast Color Palette:** Primary ink `#141413` on `#FAF9F5` / `#FFFFFF` paper (`> 16:1` contrast ratio); terracotta `#9A3412` on `#FFFFFF` (`> 6.2:1`); error ink `#B91C1C` on `#FEF2F2` (`> 5.8:1`).
- **Printing:** Open PDF to print opens the generated file in the browser’s PDF reader. Use the reader’s Print control to choose the pages and printer. If the browser blocks the new tab, use Download PDF and open the file locally.

---

## 2. Generated PDF Document Readability & Honest Accessibility Boundaries

### Verified Strengths in Generated PDF 1.7 Output
- **Selectable Real Vector Text:** All titles, POM tables, BOM rows, grading values, callout legends, and footnotes are emitted as real selectable PDF text streams (verified via `pdfjs-dist` `page.getTextContent()` extraction in automated tests) rather than flattened raster images.
- **Logical Reading Order & Navigation:** Pages emit sections in strict logical reading sequence (`SEC-A` -> `SEC-M`), include a Cover Page Table of Contents with exact Pass-2 page numbers, and embed a native PDF 1.7 `/Outlines` bookmark tree for fast section jumping in Acrobat, Preview, Chrome, and Firefox.
- **Monochrome & Color-Blind Safety:** Status badges (`[VERIFIED]`, `[MISSING]`, `[M]`, `[BASE]`), dashed vs. solid seam lines, and numbered callout pins (`#1`, `#2`) never rely solely on color to convey technical meaning.

### Reading structure in the generated file

The factory pack contains a declared language, headings, and named tables. Measurement and material codes identify their rows as well as the column headings. Drawing descriptions include visible text labels and use the same numbers as the notes on the drawing. They point to the measurement table when the export includes one. The fonts are embedded. Running headers and decorative marks are identified separately from the content. The technical review summary also has a reading structure.

When the first exported section is something other than the cover, the first page puts the approval status, style and revision before the specifications. Screen readers can read those details from the page content. Turning off the running status or diagonal watermark still leaves the approval status in the document.

Japanese and Korean phrases with recognisable writing carry language labels in the factory PDF, the studio page reader and the offline reading copy. For phrases that use only shared characters, the **East Asian character shapes** setting supplies the language label when a language is selected. Automatic mode leaves ambiguous phrases unlabelled. A reader also needs the corresponding voice to speak a phrase in that language. [W3C guidance on language changes in PDFs](https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF19)

**Download reading copy** saves an HTML file you can open in a browser without a connection. It uses the same version, section choices, and written specifications as the preview. Each measurement table has one set of column headings and all its rows. The reading copy includes text from drawings and numbered notes. Use the factory PDF to view the drawing artwork and print the pack. [W3C table heading guidance](https://www.w3.org/WAI/WCAG22/Techniques/html/H63.html)

Customers can also download a reading copy from a submission receipt or its details. Reviewers can find it under **Downloads** in the review workspace. New submissions save the reading copy with the same content and section choices used for the original pack. Older submissions use a labeled copy rebuilt from the saved specifications. The studio shows the current review status.

On 29 November 2026 veraPDF 1.30.0 (PDF/UA-1 profile) checked a fictional jacket with five target markets, a sample round and compliance records in each of the eight built-in layouts plus one with every section: each file passed 105 of 106 rules, before and after the fixes below. The open rule is the formal PDF/UA identifier, which declares conformance; it is not added. The checks a person makes (the 44 conditions marked "H" in the PDF Association's [Matterhorn Protocol 1.1](https://pdfa.org/resource/the-matterhorn-protocol/)) were worked through from the tag tree and page images with `scripts/audit-pdf-structure.mts`. That found and fixed four gaps: label-sheet lines in French, German and Arabic now carry their language; notice boxes are tagged as lists; running headers and footers are classified as header and footer artifacts; and every section heading is level 1 with its sub-headings at level 2. The embedded fonts (Liberation, Noto) are under the SIL Open Font License with embedding allowed. A screen-reader check of the studio's PDF is still to be done before the identifier is added. Rebuild the files with `node --import tsx scripts/check-pdf-ua.mts` and check them with `verapdf --flavour ua1`. The studio’s text view kept the six column names and the twelve printed rows on a continuation page in Chrome, Firefox, and WebKit. Orca announced a column heading in the studio’s reading view and the new approval status in a measurement-only PDF opened in GNOME Document Viewer. That viewer exposed page text without table-cell navigation for both the studio file and a reference file that passed the automatic rules. Chrome’s PDF viewer exposed column headings as row headings in a separate check. Full table navigation in other standalone readers remains open. [veraPDF validation guide](https://docs.verapdf.org/validation/) · [Orca structural navigation guide](https://help.gnome.org/orca/howto_structural_navigation.html) · [W3C PDF reading order guidance](https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF3.html)
