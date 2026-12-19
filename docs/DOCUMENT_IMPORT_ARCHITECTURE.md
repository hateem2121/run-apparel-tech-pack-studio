# Document Import Architecture (Milestone 7)

## 1. Architectural Purpose & Non-AI Boundary
The RUN APPAREL Document Import Studio provides a deterministic, multi-stage ingestion pipeline for converting customer and supplier technical documents into structured, traceable Tech Pack specifications.

- **Strict Non-AI Boundary**: Zero generative AI, LLM interpretation, or vision-model guessing is used anywhere in the import pipeline.
- **Deterministic Extraction**: Parsing uses RFC 4180 CSV tokenization, `ExcelJS` (`^4.4.0`) for `.xlsx` workbooks, digital PDF stream extraction (`FlateDecode` + `BT/ET` text operators), `Tesseract.js` (`^7.0.0`) conventional non-AI OCR for printed charts, and deep SVG sanitization.
- **Dry-Run Preview Before Commit**: No imported file mutates project state on upload. Every import produces an inspectable `ImportPreviewPlan` (`ReconciledImportRecord[]`) requiring explicit user confirmation before atomic commit.

## 2. 9-Stage Import Pipeline
1. **Source Selection & Magic-Byte Gate (`detectAndValidateImportFormat`)**: Validates file extension, MIME type, binary magic signature (`%PDF-`, `PK\x03\x04`, PNG `89 50 4E 47`, JPEG `FF D8 FF`, WebP `RIFF....WEBP`), size limits (`<= 5 MB`), ZIP decompression bounds (`<= 15 MB`), and macro absence (`vbaProject.bin` rejected).
2. **Authorized Asset Storage (`ProjectAssetStorageService`)**: Stores the verified source binary in R2-compatible storage (`project_assets`) with SHA-256 digest and tenant ownership.
3. **Content / Sheet / Page Inspection (`ParsedImportDocument`)**: Surfaces worksheets, hidden rows/sheets, merged cell ranges, PDF pages (`hasDigitalTextLayer` vs `requiresOcrForText`), or SVG shape counts.
4. **Deterministic Extraction / Conventional Non-AI OCR (`executeNonAiOcr`)**: Tokenizes tabular cells or runs conventional character recognition with line-level confidence scores (`confidencePct`) and manual text correction.
5. **Rule-Based Column & Size Mapping (`proposeColumnMappings`)**: Matches headers and common apparel aliases to canonical target fields (`ColumnMappingTargetField`) and project size codes, while leaving unknown headers as `unmapped_ignore` or `needs_review_hold`.
6. **Explicit Unit Verification Gate**: Requires user confirmation of source measurement units (`cm`, `mm`, `in`) before any POM import can proceed, converting values via `convertDimensionUnit` fixed-point math (`SCALE_FACTOR = 10_000`).
7. **Dry-Run Reconciliation Preview (`buildImportPreviewPlan`)**: Computes field-by-field before/after diffs (`ReconciledFieldDiff`), flags existing verified values (`invalidatesPriorVerification`), and identifies affected 2D drawing callouts and formula POMs.
8. **Confirmed Transactional Commit (`commitImportPlanTransactionally`)**: Executes project update, revision checkpoint creation (`revisionNumber + 1`), and `import_jobs` history insertion in an atomic D1/SQLite batch transaction guarded by `expectedProjectRevision` (HTTP 409) and `idempotencyKey`.
9. **Import History & Provenance Audit (`import_jobs` & `ImportFieldProvenance`)**: Attaches permanent cell/page/asset provenance to every imported `TraceableNumber` and `TraceableString`.
