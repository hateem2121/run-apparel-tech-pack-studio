# Measurement System & Point of Measure Architecture (Prompt 05 §5)

## 1. Supported Measurement Units & Exact Conversion

The measurement engine (`src/domain/measurementEngine.ts`) supports four display and authoring units:
- **`mm`** — Millimeters (`1 mm = 0.1 cm`)
- **`cm`** — Centimeters (`1 cm = 10 mm`)
- **`in`** — Decimal Inches (`1 in = 25.4 mm` exact, `2.54 cm` exact)
- **`fraction_in`** — Fractional Inches formatted to nearest `1/16"` (`formatInchesAsFraction`) while preserving exact underlying decimal floating-point/fixed-point precision.

### Conversion Invariant
`convertLengthValue(value, fromUnit, toUnit, precisionDecimals)` converts through canonical millimeters (`mm`) using the exact international inch definition (`25.4 mm`) and rounds only at the requested precision boundary (`precisionDecimals: 0..4`). Repeatedly toggling display units in the workspace does not corrupt stored canonical values.

---

## 2. Five Measurement Classifications (`DimensionType`)

Every `PointOfMeasure` explicitly declares its `dimensionType` so factories never confuse finished garment specs with body fit references or visual canvas callouts:

1. **`finished_garment`** — Physical measurement taken on the flat or relaxes finished product according to `measurementMethod`.
2. **`body_reference`** — Anthropometric wearer body dimension (e.g., head circumference for a fitted cap or chest girth for size chart guidance); not a flat pattern or garment table inspection value.
3. **`component_measurement`** — Standalone trim, collar rib width, pocket bag, or strap length specification.
4. **`packaging_accessory`** — Polybag dimension, carton dimension, or non-apparel pack compartment dimension.
5. **`visual_drawing_reference`** — Visual canvas reference distance on a technical flat; explicitly separated from manufacturer-approved garment specs.

---

## 3. Point of Measure (`PointOfMeasure`) Schema

Each POM record contains:
- `id`: Stable internal UUID/identifier used by cross-module links (`linkedPomId`) and formulas.
- `pomCode`: Human-readable code (`A`, `B`, `C`, `CHEST_WIDTH`, `POM_001`) usable as an identifier in cross-POM grading formulas.
- `name`, `categoryGroup`, `measurementLocation`, `measurementMethod`, `referencePointA`, `referencePointB`, `garmentCondition` (`flat_relaxed`, `stretched`, `on_body_reference`, `zipped_closed`, `buttoned_closed`, `other`).
- `dimensionType`: One of the 5 classifications above.
- `unit`, `precisionDecimals`, `allowNegativeValues`.
- `toleranceMinus` (`TraceableNumber`), `tolerancePlus` (`TraceableNumber`).
- `baseSizeValue` (`TraceableNumber` | `null`).
- `gradingMethod`, `stepIncrement`, `perSizeStepIncrements`, `gradingFormula`.
- `gradedValues`: Record keyed by `sizeCode` -> `TraceableNumber` (including `isManualOverride` lock flag).
- `linkedDrawingAnnotationIds`: Array of linked 2D CAD annotation or dimension-line IDs.
