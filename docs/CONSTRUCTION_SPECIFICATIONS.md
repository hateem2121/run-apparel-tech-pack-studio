# Construction Specifications & Stitch/Seam Reference (Prompt 05 §9)

## 1. Construction Operation Data Model (`ConstructionOperation`)

Each construction step in `project.constructionSpecs` defines an ordered factory assembly operation:
- `sequenceNumber`: Explicit integer assembly order (`1, 2, 3, ...`).
- `operationCode`: Structured operation identifier (e.g., `OP-010`, `SEAM-SHLDR-01`).
- `areaOrSeam`: Placement on the product (e.g., `Raglan Sleeve Join`, `Center Front Waterproof Zipper`, `Crown 6-Panel Seam Tape`).
- `constructionMethod`: Detailed assembly method.
- `stitchType`: Reference to ISO 4915:1991 stitch class (`TraceableString`, e.g., `ISO 4915 Class 401 Two-Thread Chainstitch` or `ISO 4915 Class 607 4-Needle 6-Thread Flatseamer`).
- `seamTypeCode`: Reference to ISO 4916:1991 seam class (e.g., `SSa-1`, `LSa-2`, `FSa-1`, `BSa-2`).
- `machineType`: Factory machine requirement (`Single-Needle Lockstitch`, `Feed-off-the-Arm Flatseamer`, `Hot-Air Seam Sealing Machine`).
- `stitchDensitySpiOrCm`: `TraceableNumber` with `stitchDensityUnit` (`spi` | `spc` | `stitches_per_3cm`).
- `seamAllowanceMm`: `TraceableNumber` (`mm`).
- `needleSizeOrType`, `threadReference`, `reinforcementOrBartack`, `pressingOrFinishingNotes`, `specialHandlingTolerance`.
- `qualityCheckpoint`: Critical inline QC inspection criteria (`required: boolean`).
- **Cross-Module Links**:
  - `componentRefs`: Array of `BomItem.id` values consumed in this operation (e.g., zipper, seam tape, thread).
  - `linkedPomIds`: Array of `PointOfMeasure.id` values governed by this seam/operation.
  - `linkedDrawingCalloutIds`: Array of 2D CAD annotation IDs illustrating the seam cross-section or placement.
