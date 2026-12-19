# Specification Validation Rules & Category Readiness (Prompt 05 §18)

## 1. Validation Severities & Rule Catalog

`validateTechPackProject(project)` (`src/domain/validationEngine.ts`) evaluates deterministic rules across 12 specification sections, returning structured `ValidationIssue` records with stable `ruleId` codes:

| Rule ID | Severity | Section | Condition |
| :--- | :--- | :--- | :--- |
| `VAL-ID-001` | `error` | `identity` | Missing `styleCode` or `styleName` |
| `VAL-ID-002` | `info` | `identity` | Missing `seasonOrCollection` |
| `VAL-ID-003` | `info` | `identity` | Missing `productSummary` |
| `VAL-SZ-001` | `error` | `size_system` | Zero applicable sizes in size range |
| `VAL-SZ-002` | `error` | `size_system` | Not exactly 1 designated Base Size (`isBaseSize: true`) |
| `VAL-SZ-003` | `error` | `size_system` | Duplicate size codes in size range |
| `VAL-POM-001` | `warning` | `measurements` | No Points of Measure defined |
| `VAL-POM-002` | `error` | `measurements` | Duplicate `pomCode` across POM rows |
| `VAL-POM-003` | `warning` | `measurements` | Missing measurement method instructions |
| `VAL-POM-004` | `warning` | `measurements` | Base size value is null or structural placeholder |
| `VAL-POM-005` | `warning` | `measurements` | Invalid or inverted minus/plus tolerances |
| `VAL-POM-006` | `error` | `measurements` | Circular dependency detected in cross-POM grading formulas |
| `VAL-POM-007` | `error` | `measurements` | Missing graded value cell for an applicable size on a graded POM |
| `VAL-MAT-001` | `error` | `materials` | Material fiber composition percentages do not sum to `100.0%` (`±0.05%`) or contain negative values |
| `VAL-MAT-002` | `warning` | `materials` | Textile material has no fiber composition breakdown |
| `VAL-BOM-001` | `warning` | `bom` | BOM table is empty |
| `VAL-BOM-002` | `error` | `bom` | Duplicate BOM `partCode` |
| `VAL-BOM-003` | `warning` | `bom` | Missing BOM placement area |
| `VAL-BOM-004` | `warning` | `bom` | Unconfirmed BOM net consumption (`quantityPerUnit`) |
| `VAL-BOM-005` | `error` | `bom` | Broken cross-module reference from BOM (`materialSpecId`, `applicableColorwayIds`, `applicableSizeCodes`) |
| `VAL-CON-001` | `warning` | `construction` | Construction operations table is empty |
| `VAL-CON-002` | `warning` | `construction` | Stitch type is still a structural placeholder |
| `VAL-CON-003` | `info` | `construction` | Seam allowance (`mm`) is unconfirmed |
| `VAL-CON-004` | `error` | `construction` | Broken cross-module reference from Construction (`componentRefs`, `linkedPomIds`, `linkedDrawingCalloutIds`) |
| `VAL-CW-001` | `warning` | `colorways` | No colorways defined |
| `VAL-CW-002` | `error` | `colorways` | Duplicate colorway code |
| `VAL-CW-003` | `warning` | `colorways` | Colorway uses `screen_preview_only` or unconfirmed Pantone/lab-dip reference |
| `VAL-ART-001`..`005` | `error`/`warning` | `artwork` | Missing placement, unconfirmed dimensions, visual-only placement flag, or broken colorway/drawing links |
| `VAL-LBL-001`..`006` | `error`/`warning` | `labels_packaging` | Missing label specs, unconfirmed ISO 3758 care symbols, missing polybag dimensions when suffocation warning is required, or broken links |
| `VAL-QA-001`..`004` | `error`/`warning` | `quality` | Unspecified test criteria, `verified_lab_result` missing `testReportReference`, `failed` test status, or broken entity link |
| `VAL-DRW-001`..`006` | `error`/`warning` | `drawings` | Empty drawing canvas, visual-only dimension line not linked to POM, or broken POM/BOM/Construction callout link |
