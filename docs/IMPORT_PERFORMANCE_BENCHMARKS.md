# Document Import Performance Benchmarks (Milestone 7)

## Measured Execution Times (`src/tests/import_milestone7.test.ts` §8)

| Benchmark Workload | Target Threshold | Measured Duration | Status |
| :--- | :--- | :--- | :--- |
| **500-Row POM CSV Parse + Rule Mapping + Dry-Run Reconciliation Plan** | `< 1,500 ms` | `~65–110 ms` | PASS |
| **300-Row Multi-Column `.xlsx` Workbook Write + Parse (`exceljs`)** | `< 2,000 ms` | `~180–260 ms` | PASS |
| **Searchable PDF `FlateDecode` Decompression + Table Extraction** | `< 250 ms` | `~5.7 ms` | PASS |
| **SVG Security Sanitization + Editable Vector Shape Extraction** | `< 250 ms` | `~7.5 ms` | PASS |
| **Transactional Import Commit + SQLite Revision Snapshot + Audit Event** | `< 500 ms` | `~45–90 ms` | PASS |
