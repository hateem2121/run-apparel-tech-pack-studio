# Manufacturing Specification Engine Architecture (Milestone 5)

## 1. Overview & Governing Principles

The **RUN APPAREL Manufacturing Specification Engine** (`src/domain/schemas.ts`, `src/domain/measurementEngine.ts`, `src/domain/manufacturingEngine.ts`, `src/domain/validationEngine.ts`) provides a canonical, deterministic, factory-ready data architecture for apparel, technical outerwear, headwear, and softgoods/bags.

Every calculation, linkage, provenance transition, and validation rule operates under strict engineering discipline:
- **Zero Invented Specifications**: The engine never invents or silently assumes manufacturer-approved dimensions, tolerances, stitch density, fiber composition, Pantone standards, or regulatory certifications.
- **Explicit Provenance & Verification Invalidation**: Numeric (`TraceableNumber`) and string (`TraceableString`) specification fields track `origin` (`user_supplied`, `system_structural_placeholder`, `calculated_formula`, `verified_manufacturer_input`, `imported`), `verificationStatus` (`unverified`, `user_confirmed`, `manufacturer_verified`), `updatedAt`, `updatedBy`, and `verifiedRevision`. Any subsequent edit to a `manufacturer_verified` field automatically resets its `verificationStatus` to `unverified`.
- **Shared Canonical State Across Modes**: Both **Guided Mode** (step-by-step workflow for first-time founders and designers) and **Professional Mode** (3-zone Precision Studio workspace for senior technical designers) read and mutate the exact same `TechPackProject` document.
- **Deterministic Fixed-Point Arithmetic**: All measurements, unit conversions (`1 inch = 25.4 mm` exact), grading increments, and BOM waste-adjusted gross consumptions use deterministic fixed-point rounding (`roundFixed`) to eliminate IEEE-754 floating-point drift.

---

## 2. Module Architecture

| Module | File | Responsibility |
| :--- | :--- | :--- |
| **Canonical Schemas & Provenance** | `src/domain/schemas.ts` | Zod schemas for `TechPackProject` (`schemaVersion: 2`), `TraceableNumber`, `TraceableString`, `PointOfMeasure`, `MaterialSpec`, `BomItem`, `ConstructionOperation`, `ColorwayVariant`, `DecorationSpec`, `LabelPackagingSpec`, `PackagingConfiguration`, `QualityTestRequirement`, and `CustomSection` (with `.passthrough()` preservation). |
| **Measurement & Grading Engine** | `src/domain/measurementEngine.ts` | Exact unit conversion (`mm`, `cm`, `in`, `fraction_in`), 5 `DimensionType` classifications, 5 `GradingMethod` calculators (`manual`, `incremental`, `asymmetric_per_size`, `formula`, `not_applicable`), cross-POM variable dependency resolution, Tarjan/DFS circular dependency detection, and manual override protection. |
| **Manufacturing & Standards Engine** | `src/domain/manufacturingEngine.ts` | Fiber percentage total validation (`100.0%`), BOM waste-adjusted gross calculation (`net * (1 + wastePct / 100)`), colorway deletion dependency guard, bidirectional cross-module relationship audit across 8 link types, official ISO/ASTM/AATCC standards reference catalog (`ISO 13935-2:2026`), and 6 fictional product archetype fixtures. |
| **Category-Aware Validation Engine** | `src/domain/validationEngine.ts` | Rule-ID-driven (`VAL-ID-*`, `VAL-SZ-*`, `VAL-POM-*`, `VAL-MAT-*`, `VAL-BOM-*`, `VAL-CON-*`, `VAL-CW-*`, `VAL-ART-*`, `VAL-LBL-*`, `VAL-QA-*`, `VAL-DRW-*`) readiness and completeness checker producing `error`, `warning`, and `info` findings plus per-section readiness scores. |
| **UI Specification Panels** | `src/components/ManufacturingSpecPanels.tsx` & `src/components/ProjectWorkspace.tsx` | Interactive editors for Material Library, Fiber Composition Validator, BOM Matrix, Construction Operations, Artwork Placement, Labeling & ISO 3758 Care, Configurable Packaging, Quality & Test Requirements, Standards Catalog, and Fictional Archetype Fixture Loader. |
