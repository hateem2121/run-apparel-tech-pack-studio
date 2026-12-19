# PDF Extraction Engine (Milestone 7)

## 1. Overview & Truthful Boundaries
`parsePdfBuffer` (`src/domain/importEngine.ts`) inspects uploaded PDF documents (`%PDF-` magic header verified) and differentiates searchable digital PDFs from scanned/image-only PDFs without promising magical layout reconstruction.

## 2. Capabilities
1. **Encryption Gate**: Detects `/Encrypt` dictionaries and rejects password-protected or encrypted PDFs with a clear actionable error message.
2. **Stream Decompression & Text Operators**: Decompresses `/FlateDecode` content streams via `zlib.inflateSync` and parses PDF text blocks (`BT ... ET`), literal string operators (`Tj`, `'`, `"`), kerning arrays (`TJ`), and line-break operators (`T*`, `TD`, `Td`).
3. **Page-by-Page Classification (`ExtractedPdfPage`)**:
   - `hasDigitalTextLayer: true` / `requiresOcrForText: false`: Digital text is extracted into `textLines` and tokenized via `tokenizeTextLineIntoCells` into `candidateTableRows` and virtual `ExtractedTableSheet` tables (`pdf_page_N`).
   - `hasDigitalTextLayer: false` / `requiresOcrForText: true`: Explicitly flagged as a scanned or image-only page requiring Conventional Non-AI OCR (`executeNonAiOcr`) or visual reference attachment.
