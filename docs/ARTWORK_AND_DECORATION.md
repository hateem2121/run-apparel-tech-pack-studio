# Artwork, Embellishment & Placement Specification (Prompt 05 §11)

## 1. Decoration Specification Data Model (`DecorationSpec`)

`project.decorationSpecs` captures structured print, embroidery, heat transfer, woven badge, silicone patch, deboss/emboss, laser perforation, and reflective graphic specifications:
- **Classification**: `technique` (`screen_print`, `water_based_print`, `plastisol_print`, `puff_high_density_print`, `silicone_print`, `heat_transfer`, `sublimation`, `direct_to_garment`, `embroidery_flat`, `embroidery_3d_puff`, `woven_badge_patch`, `silicone_rubber_patch`, `laser_perforation_etch`, `deboss_emboss`, `reflective_transfer`, `other`).
- **Placement & Dimensions**:
  - `placementLocation`, `placementReferencePoint` (e.g., `7.5 cm below Center Front Collar Seam`).
  - `widthMm` (`TraceableNumber`), `heightMm` (`TraceableNumber`), `rotationDeg`, `placementToleranceMm` (`TraceableNumber`).
- **Visual vs. Manufacturing-Approved Position**:
  - `isVisualPositionOnly` (`boolean`): Explicitly distinguishes a rough visual graphic placement on a sketch from a verified factory placement specification (`VAL-ART-004`).
- **Technical Parameters**:
  - `colorCount`, `inkOrThreadReferences`, `backingOrStabilizer`, `curingOrPressingParameters` (temperature, time, pressure, peel type).
- **Variant & Asset Links**:
  - `applicableColorwayIds`, `colorwayPlacements`, `sizeScaleRules`, `linkedAssetId`, `linkedDrawingCalloutIds`.
