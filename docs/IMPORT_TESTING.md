# Document Import & Non-AI OCR Automated Test Suite (Milestone 7)

## 1. Test Suite Coverage (`src/tests/import_milestone7.test.ts`)

`src/tests/import_milestone7.test.ts` verifies all Milestone 7 requirements across 8 comprehensive subtests (running alongside the 27 tests from Milestones 2–6 for 35 total passing tests):

1. **§1: Format Capability Matrix & RFC 4180 CSV Parser**:
   - Verifies `IMPORT_FORMAT_CAPABILITY_MATRIX`, UTF-8 BOM stripping, quoted commas and multiline cells, escaped quotes (`""`), duplicate header disambiguation, leading-zero preservation (`"0012"`), and formula-injection detection (`=`, `+`, `-`, `@`) without false-positively flagging signed tolerances (`-0.8`, `+1.25`).
2. **§2: Excel (`.xlsx`) Multi-Sheet Parser & Macro Blocking**:
   - Verifies multi-worksheet extraction, merged cell range reporting, hidden worksheet and hidden row detection, formula cell cached-result extraction (`F3+2` → `52`), and rejection of `.xlsm` extensions and embedded `vbaProject.bin` macro streams.
3. **§3: Searchable & Scanned PDF Parser**:
   - Verifies compressed `FlateDecode` digital text extraction into structured tables, scanned/image-only PDF detection (`requiresOcrForText: true`), encrypted PDF (`/Encrypt`) rejection, and magic-byte validation (`%PDF-`).
4. **§4: Conventional Non-AI OCR**:
   - Verifies printed spec chart line recognition, low-confidence (`< 75%`) glyph warnings, manual user text override, `AbortController` cancellation, and strict non-fabrication on plain product photos.
5. **§5: SVG Vector Import & Security Sanitization**:
   - Verifies extraction of editable `<rect>`, `<path>`, `<circle>`, `<line>`, and `<text>` shapes, unsupported `<filter>` construct disclosure, `<script>`/`onload` stripping, and XXE (`<!DOCTYPE`/`<!ENTITY`) rejection.
6. **§6: Field Mapping, Unit Confirmation Gate, Fixed-Point Conversion, Verification Protection & Idempotent Commit**:
   - Verifies mandatory unit confirmation (`in` → `cm` exact fixed-point `7.0 in = 17.78 cm`), protection of verified POMs (`keep_existing_skip` by default, explicit `userConfirmedVerificationInvalidation` required to overwrite), provenance storage, idempotent replay (`wasIdempotentReplay: true`), and `409 OptimisticConcurrencyError` on stale revisions.
7. **§7: RBAC, Cross-Tenant Isolation, Mapping Profiles & `.runpack.json` Safe Clone**:
   - Verifies organization-scoped mapping profiles, cross-tenant `AuthorizationError` blocks, and non-overwriting `.runpack.json` project cloning with remapped IDs and checksum verification.
8. **§8: Performance Benchmarks**:
   - Verifies 500-row CSV parse + reconciliation preview (`< 1500 ms`) and 300-row `.xlsx` workbook parse (`< 2000 ms`).
