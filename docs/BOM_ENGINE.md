# Bill of Materials (BOM) Engine (Prompt 05 §8)

## 1. Comprehensive Component Categories

Every `BomItem` supports 16 structured component classifications:
- **Fabrics & Textiles**: `shell_fabric`, `contrast_fabric`, `lining_fabric`, `pocket_fabric`, `interlining_stabilizer`, `rib_collar_cuff`, `elastic`, `binding_tape_piping`, `insulation_padding`
- **Closures & Hardware**: `zipper`, `button_snap_rivet`, `cord_drawcord_stopper`, `hardware_ring_buckle_hook`, `hook_and_loop`
- **Threads, Labels & Packaging**: `sewing_thread`, `label`, `hangtag`, `packaging_item`, `other_trim`

---

## 2. Deterministic Consumption & Waste Calculation

`calculateBomGrossConsumption(netConsumption, wasteAllowancePercent, precisionDecimals)` (`src/domain/manufacturingEngine.ts`) computes gross requirement per unit:

$$\text{Gross Consumption} = \text{roundFixed}\left(\text{Net Consumption} \times \left(1 + \frac{\text{Waste \%}}{100}\right), \text{precisionDecimals}\right)$$

- Negative net consumption or negative waste allowance is rejected by both `BomItemSchema` and `calculateBomGrossConsumption`.
- If `quantityPerUnit` is marked `system_structural_placeholder` or `null`, the validation engine emits a warning (`VAL-BOM-004`) until confirmed by the technical designer or manufacturer.

---

## 3. Size & Colorway Variant Matrix

- **Colorway Applicability & Mappings**:
  - `applicableColorwayIds`: Lists which `ColorwayVariant` IDs use this BOM item (empty array = applies to all colorways).
  - `colorwayMappings`: Maps `colorwayId -> color / finish / lab-dip code` (e.g., `cw_1 -> "Matte Black Anodized"`, `cw_2 -> "Brushed Nickel"`).
- **Size Consumption Overrides**:
  - `applicableSizeCodes`: Lists which sizes use this BOM item (e.g., size-specific zipper lengths).
  - `sizeConsumptionOverrides`: Maps `sizeCode -> netConsumption` override. `calculateBomVariantConsumptionTable(bom, sizeCodes, colorwayIds)` produces the complete per-size × per-colorway net and gross consumption matrix.
