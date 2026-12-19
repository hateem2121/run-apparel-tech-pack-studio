# Import Provenance & Field-Level Traceability (Milestone 7)

## 1. `ImportFieldProvenance` Schema

Every `TraceableNumber` and `TraceableString` created or updated by the Document Import Studio carries an `importProvenance` object (`ImportFieldProvenanceSchema` in `src/domain/schemas.ts`):

- `sourceAssetId`: ID of the immutable source file stored in `project_assets` / R2.
- `fileName`: Sanitized original filename (e.g., `supplier_inches_spec.csv`).
- `mimeFormat`: Validated MIME type (`text/csv`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `application/pdf`, `image/png`, `image/svg+xml`).
- `fileSha256Hex`: Full SHA-256 hex digest of the source file bytes.
- `importedBy`: Actor `userId` who committed the import.
- `importedAt`: ISO-8601 timestamp of the import commit.
- `importOperationId`: Unique preview/commit operation identifier linking back to `import_jobs`.
- `sourceWorksheet`: Worksheet or extracted table name (e.g., `POM Spec Sheet`).
- `sourceCellOrRange`: Cell coordinate or row locator (e.g., `G3`, `Row 2`).
- `pdfPageNumber`: 1-based PDF page number when extracted from a PDF table.
- `ocrConfidence`: Character recognition confidence percentage (`0–100`) when derived via Conventional Non-AI OCR.
- `originalExtractedValue`: Raw string value before numeric normalization or unit conversion (e.g., `"21.0"`).
- `normalizedValue`: Normalized value committed to the project (e.g., `53.34`).
- `originalUnit` / `targetUnit`: Source and target measurement units (`in` → `cm`).
- `transformationRule`: Fixed-point conversion rule applied.
- `userVerificationDecision`: `'user_confirmed_mapping' | 'user_corrected_ocr' | 'user_overrode_conflict'`.

## 2. Inspector Provenance Visibility

- All imported values are assigned `origin: 'reference_derived'` and `verificationStatus: 'unverified'`.
- Selecting any imported POM in the Zone 3 Contextual Inspector displays its **Document Import Provenance** card showing source filename, worksheet/cell coordinate, raw value vs converted value, SHA-256 prefix, and OCR confidence if applicable.
