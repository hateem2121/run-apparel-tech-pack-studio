# Material Specification Engine (`MaterialSpec` — Prompt 05 §7)

## 1. Reusable Project Material Library

`project.materials` (`MaterialSpec[]`) stores structured textile, membrane, insulation, trim, and hardware material specifications that can be referenced by one or more BOM lines (`bomItem.materialSpecId`).

### Supported Material Fields
- **Identity**: `id`, `code` (e.g. `MAT-SHELL-3L`), `name`, `materialType` (`woven_shell`, `knit_shell`, `lining`, `interlining_fusible`, `rib_trim`, `insulation`, `membrane_laminate`, `webbing_tape`, `mesh`, `hardware_metal_plastic`, `thread`, `packaging_material`, `other`).
- **Fiber Composition (`fiberComposition[]`)**: Array of `{ fiberName: string, percentage: number }` with deterministic sum validation (`validateMaterialFiberComposition`).
- **Physical Construction**: `constructionDetail` (e.g., `3-Layer Plain Weave Ripstop with ePTFE Membrane`), `yarnSizeOrDenier` (`40D x 40D`), `gaugeOrcpi` (`28 GG`), `weightValue` (`TraceableNumber`), `weightUnit` (`gsm` | `oz_yd2` | `g_m` | `g_pc`), `cuttableWidthCm` (`TraceableNumber`), `usableWidthCm` (`TraceableNumber`).
- **Performance & Finishes**: `stretchPercentageWarp`, `stretchPercentageWeft`, `stretchRecoveryPercentage`, `shrinkageWarpPct`, `shrinkageWeftPct`, `surfaceFinish` (`C0 PFAS-Free DWR`), `coatingOrLamination`, `handfeelNotes`, `colorfastnessNotes`.
- **Sourcing & Compliance**: `supplierReference`, `millReference`, `countryOfOrigin`, `complianceNotes` (with provenance tracking so certifications are never assumed without documentation).

---

## 2. Fiber Composition Validation Rules

`validateMaterialFiberComposition(material)` (`src/domain/manufacturingEngine.ts`) enforces:
1. If no fiber rows are declared, `status` is `'empty'` (`VAL-MAT-002` warning).
2. If any fiber row has a negative percentage, `status` is `'negative_value'` (`VAL-MAT-001` error).
3. If the sum of declared fiber percentages is within `±0.05%` of `100.0%`, `status` is `'valid_100_percent'`.
4. Otherwise, `status` is `'incomplete_or_exceeds_100'` (`VAL-MAT-001` error reporting the exact percentage sum).
