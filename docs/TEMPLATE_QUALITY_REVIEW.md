# Template Quality & Factory Validation Review (Milestone 6)

## 1. Five-Pillar Template Quality Architecture

To prevent misleading "Verified" or "Factory Ready" badges, `validateTemplateBlueprint(template)` in `src/domain/templateEngine.ts` evaluates and reports **five separate quality pillars** (`TemplateQualityStatus`):

| Pillar Key | Status Values | Meaning in Version 1 |
|---|---|---|
| `schemaValidity` | `'valid' \| 'invalid'` | Conforms 100% to `ProductTemplateBlueprintSchema` and category taxonomy constraints. All 79 built-in templates are `'valid'`. |
| `structuralCompleteness` | `'complete' \| 'partial' \| 'incomplete'` | Contains all category-appropriate POM definitions, material/BOM slots, ISO stitch/seam construction blocks, labeling/packaging slots, quality slots, and 2D drawing views. All 79 built-in templates are `'complete'`. |
| `implementationCorrectness` | `'verified_instantiable' \| 'unverified' \| 'broken_references'` | Deterministically instantiates into a working `TechPackProject` with valid cross-module IDs (`pomId`, `bomId`, `constructionId`, `annotationId`) and zero invented dimensions. All 79 built-in templates are `'verified_instantiable'`. |
| `manufacturingContentVerification` | `'internal_technical_guidance_only' \| 'specialist_reviewed' \| 'unreviewed'` | Indicates whether a garment/softgoods technologist has reviewed the structural slots. Built-in templates are `'internal_technical_guidance_only'`. |
| `factoryValidationStatus` | `'not_factory_validated' \| 'sample_room_trialed' \| 'factory_production_validated'` | Indicates whether physical factory sample production has validated the template. **All 79 built-in templates are explicitly labeled `'not_factory_validated'`.** |

## 2. Revisited Material Fiber-Composition Validation (§20)

`validateMaterialFiberComposition` in `src/domain/manufacturingEngine.ts` enforces a $\pm 0.05\%$ rounding tolerance (`FIBER_COMPOSITION_ROUNDING_TOLERANCE_PCT = 0.05`) around $100\%$ while distinguishing intentional draft states:

- `empty_draft`: `0` fibers entered and `compositionMarkedComplete === false` $\rightarrow$ informational/missing-input notice.
- `incomplete_partial_draft`: Fibers entered totaling $< 99.95\%$ (e.g., `60% Cotton`) with `compositionMarkedComplete === false` $\rightarrow$ **Warning (`MAT-003`)**, not an unexplained blocking error.
- `valid_complete_100`: Fibers totaling within $[99.95\%, 100.05\%]$ (supporting 3-way blends such as $33.33\% + 33.33\% + 33.33\% = 99.99\%$) $\rightarrow$ **Valid**.
- `invalid_marked_complete_total`: `compositionMarkedComplete === true` while fiber sum $\notin [99.95\%, 100.05\%]$ $\rightarrow$ **Blocking Error (`MAT-003`)**.
- `invalid_exceeds_100`: Fiber sum $> 100.05\%$ $\rightarrow$ **Blocking Error (`MAT-003`)**.
- `invalid_negative_fiber`: Any fiber percentage $\le 0$ or non-finite $\rightarrow$ **Blocking Error**.
