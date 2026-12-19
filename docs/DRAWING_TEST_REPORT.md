# Milestone 4 Drawing Engine & Regression Test Report

## 1. Automated Unit & Integration Test Suite Summary

Command: `npm test` (`npx --yes tsx --test src/tests/foundation.test.ts src/tests/security_milestone3.test.ts src/tests/drawing_milestone4.test.ts`)

- **Total Test Suites**: `3` (`16` top-level subtests)
- **Passing**: `16 / 16` (`100%`)
- **Failing**: `0`
- **Total Execution Duration**: `~2.80 seconds`

### 1.1 Milestone 4 Test Suite (`src/tests/drawing_milestone4.test.ts`)

| Subtest | Scope Covered | Result |
| --- | --- | --- |
| **Milestone 4.1** | Functional 2D Vector CAD Operations (`addVectorShape`, `bezier_path`, `updateAnchorPoint` with cubic Bézier handles, `insertComponentPreset`, `mirrorAcrossCenterline`, `alignObjects`, `groupObjects`, `ungroupObjects`, `duplicateObjects`, `deleteObjects`, and `DrawingHistoryStack` undo/redo) | **PASS** |
| **Milestone 4.2** | Bidirectional POM/BOM/Construction linking, strict separation of `visualCanvasDistancePx` (`280 px`) vs. authoritative `PointOfMeasure.baseSizeValue` (`38.5 cm`), orphan detection (`inspectProjectDrawingLinks`, `validateTechPackProject`), and explicit resolution (`relink_pom`, `convert_to_unlinked_note`, `delete_annotation`) | **PASS** |
| **Milestone 4.3** | Deep SVG Security Sanitizer (`sanitizeSvgContent`): `<script>`, `<foreignObject>`, `<iframe>`, `onload`/`onclick`, `javascript:` URI, external `https://` beacon stripping, XXE (`<!DOCTYPE`/`<!ENTITY`) rejection, node limit rejection, and malformed `<path d=...>` rejection | **PASS** |
| **Milestone 4.4** | SQLite persistence of complex vector drawings, immutable submission snapshot freeze verification (working draft cleared at Rev 3 while Staff snapshot remains frozen at Rev 2), revision restore to Rev 2, portable `.json` archive round-trip, and non-destructive `DevelopmentBackupRecoveryService` isolated restore verification | **PASS** |
| **Milestone 4.5** | 6-Fixture Apparel & Accessory Performance Benchmark Suite (including 272-object / 52-callout stress fixture `<150 ms`) + VectorCraft `v0.23.0` WASM RPC bridge (`syncDrawingDocToVectorCraftWasm`) + live `/tmp/techpack.sqlite` starter project preservation check | **PASS** |

### 1.2 Milestone 1–3 Regression Suites (`foundation.test.ts` & `security_milestone3.test.ts`)

- **Milestone 1 & 2 (`foundation.test.ts`, Subtests 1–8)**: All `8/8` passing (zero fabricated values, fixed-point grading math, schema migration, SQLite CRUD, RBAC & snapshots, validation engine, D1/R2 abstraction, and Guided/Professional workspace parity).
- **Milestone 3 (`security_milestone3.test.ts`, Subtests 3.1–3.3)**: All `3/3` passing (first-admin bootstrap lock, invitation lifecycle, password recovery outbox, tenant isolation, staff snapshot-only boundary, verification invalidation on edit, and R2 path traversal protection).
