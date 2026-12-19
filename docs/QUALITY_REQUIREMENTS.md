# Quality & Physical Testing Requirements (Prompt 05 §14 & §22)

## 1. Seven Explicit Requirement States (`QualityRequirementStatus`)

Every `QualityTestRequirement` (`project.qualityRequirements`) explicitly tracks its verification lifecycle across seven distinct states:
1. **`draft`** — Initial draft requirement.
2. **`unspecified`** — Placeholder test requirement whose target criterion or method is not yet specified (`VAL-QA-001` warning).
3. **`user_entered`** — Requirement entered by the designer/brand with target pass/fail criteria.
4. **`verified_lab_result`** — Backed by a physical laboratory test report (`testReportReference` required; validated by `VAL-QA-002`).
5. **`approved_production_standard`** — Approved by technical QA for bulk production release.
6. **`failed`** — Sample failed physical or chemical testing (`VAL-QA-003` blocking error).
7. **`waived`** — Formally waived with recorded sign-off notes.

---

## 2. Justified Official Standards Reference Catalog (`OFFICIAL_MANUFACTURING_STANDARDS`)

Per Prompt 05 §22, the engine provides an informational catalog of real international textile and garment standards (`src/domain/manufacturingEngine.ts`) without bundling copyrighted standard text or claiming automatic certification:
- **`ISO 4915:1991`** — Textiles — Stitch types — Classification and terminology.
- **`ISO 4916:1991`** — Textiles — Seam types — Classification and terminology.
- **`ISO 3758:2023`** — Textiles — Care labelling code using symbols.
- **`ISO 8559-1:2017`** — Size designation of clothes — Part 1: Anthropometric definitions for body measurement.
- **`ISO 13935-2:2026`** — Textiles — Seam tensile properties of fabrics and made-up textile articles — Part 2: Determination of maximum force to seam rupture using the grab method (latest 2026 edition replacing ISO 13935-2:2014).
- **`ISO 105-C06` / `AATCC TM61`** — Colorfastness to domestic and commercial laundering.
- **`ISO 6330` / `AATCC TM135`** — Dimensional stability / shrinkage after laundering.
- **`ISO 12945-2` / `ASTM D3512`** — Resistance to surface fuzzing and pilling.
- **`ISO 811` / `AATCC TM127`** — Hydrostatic head water resistance (for technical outerwear and expedition packs).
