# Reusable Component Block Library (Milestone 6)

## 1. Component Block Architecture

Defined in `src/domain/templateComponentsAndPoms.ts` (`REUSABLE_COMPONENT_BLOCK_LIBRARY`), each `ReusableComponentBlock` encapsulates a modular garment or softgoods sub-assembly that deterministically contributes:
- **POM Definitions** (`pomDefinitionIds`)
- **BOM Slots** (`bomSlots`)
- **Construction Operations** (`constructionBlocks`)
- **Decoration Slots** (`decorationSlots`)
- **2D Technical Drawing Overlay Key** (`drawingComponentKey`)
- **Composition Rules**: `applicableFamilies`, `mutuallyExclusiveWith`, and `requiresComponents`.

## 2. Catalog of 21 Reusable Component Blocks

| Component ID | Category | Name | Mutually Exclusive With | Requires Components | Contributed POMs |
|---|---|---|---|---|---|
| `cmp_neck_crew_rib` | `necklines_collars` | Ribbed Crew Neckline with Back Neck Tape | `cmp_neck_v_mitred`, `cmp_neck_v_rib`, `cmp_neck_polo_collar`, `cmp_neck_stand_collar` | — | `pom_top_neck_width`, `pom_top_front_neck_drop`, `pom_top_collar_stand_height` |
| `cmp_neck_v_mitred` | `necklines_collars` | Mitred V-Neck Rib Collar | `cmp_neck_crew_rib`, `cmp_neck_v_rib`, `cmp_neck_polo_collar`, `cmp_neck_stand_collar` | — | `pom_top_neck_width`, `pom_top_front_neck_drop` |
| `cmp_neck_v_rib` | `necklines_collars` | Overlap / Mitred V-Neck Rib Collar | `cmp_neck_crew_rib`, `cmp_neck_v_mitred`, `cmp_neck_polo_collar`, `cmp_neck_stand_collar` | — | `pom_top_neck_width`, `pom_top_front_neck_drop` |
| `cmp_neck_polo_collar` | `necklines_collars` | Flat-Knit / Woven Polo Collar | `cmp_neck_crew_rib`, `cmp_neck_v_mitred`, `cmp_neck_v_rib`, `cmp_neck_stand_collar` | — | `pom_top_neck_width`, `pom_top_collar_stand_height` |
| `cmp_neck_stand_collar` | `necklines_collars` | Two-Layer Stand / Mock Collar with Chin Guard | `cmp_neck_crew_rib`, `cmp_neck_v_mitred`, `cmp_neck_v_rib`, `cmp_neck_polo_collar` | — | `pom_top_neck_width`, `pom_top_collar_stand_height` |
| `cmp_neck_hood_3panel` | `necklines_collars` | 3-Panel Ergonomic Hood Assembly | — | — | `pom_top_hood_height`, `pom_top_hood_width` |
| `cmp_slv_set_in` | `sleeves_armholes` | Set-In Sleeve Construction | `cmp_slv_raglan`, `cmp_slv_sleeveless_bound` | — | `pom_top_across_shoulder`, `pom_top_sleeve_length_sp`, `pom_top_armhole_straight`, `pom_top_sleeve_opening` |
| `cmp_slv_raglan` | `sleeves_armholes` | Articulated Raglan Sleeve Construction | `cmp_slv_set_in`, `cmp_slv_sleeveless_bound` | — | `pom_top_raglan_sleeve_hps`, `pom_top_bicep_width`, `pom_top_sleeve_opening` |
| `cmp_slv_sleeveless_bound` | `sleeves_armholes` | Sleeveless Bound / Ribbed Armholes | `cmp_slv_set_in`, `cmp_slv_raglan`, `cmp_slv_rib_cuff`, `cmp_slv_thumbhole_cuff` | — | `pom_top_strap_width`, `pom_top_armhole_straight` |
| `cmp_slv_rib_cuff` | `sleeves_armholes` | Double-Folded Rib Knit Sleeve Cuffs | `cmp_slv_sleeveless_bound`, `cmp_slv_velcro_storm_tab` | — | `pom_top_sleeve_opening` |
| `cmp_slv_thumbhole_cuff` | `sleeves_armholes` | Ergonomic Thumbhole Cuff Opening | `cmp_slv_sleeveless_bound` | — | `pom_top_sleeve_opening` |
| `cmp_slv_velcro_storm_tab` | `sleeves_armholes` | Molded Hook-and-Loop Storm Cuff Adjuster | `cmp_slv_rib_cuff`, `cmp_slv_sleeveless_bound` | — | `pom_top_sleeve_opening` |
| `cmp_cls_cf_full_zip` | `closures` | Center-Front Full Separating Zipper | `cmp_cls_quarter_zip`, `cmp_cls_button_placket`, `cmp_pck_kangaroo` | — | `pom_top_cf_zip_length` |
| `cmp_cls_quarter_zip` | `closures` | Center-Front Quarter / Half Zipper | `cmp_cls_cf_full_zip`, `cmp_cls_button_placket` | — | `pom_top_placket_length` |
| `cmp_cls_button_placket` | `closures` | Button-Through Placket Closure | `cmp_cls_cf_full_zip`, `cmp_cls_quarter_zip` | — | `pom_top_placket_length` |
| `cmp_cls_snap_placket` | `closures` | Ring-Snap / Press-Stud Storm Placket | — | — | — |
| `cmp_cls_storm_flap_velcro` | `closures` | Double-Fold Exterior Waterproof Storm Flap | `cmp_cls_quarter_zip`, `cmp_cls_button_placket` | `cmp_cls_cf_full_zip` | `pom_top_cf_zip_length` |
| `cmp_pck_kangaroo` | `pockets` | Front Kangaroo Patch Pocket | `cmp_cls_cf_full_zip` | — | `pom_top_kangaroo_pocket_width`, `pom_top_pocket_opening` |
| `cmp_pck_welt_zip` | `pockets` | Zippered Welt Hand / Chest Pockets | — | — | `pom_top_pocket_opening` |
| `cmp_pck_side_seam` | `pockets` | In-Seam Side Hand Pockets | — | — | `pom_top_pocket_opening` |
| `cmp_pck_cargo_bellow` | `pockets` | Bellowed Utility Cargo Pocket with Flap | — | — | `pom_top_pocket_opening` |
| `cmp_wst_encased_elastic_drawcord` | `waistbands_hems` | Multi-Needle Encased Elastic Waistband with Drawcord | `cmp_wst_zip_fly_tailored` | — | `pom_btm_waist_relaxed`, `pom_btm_waist_extended`, `pom_btm_waistband_height` |
| `cmp_wst_zip_fly_tailored` | `waistbands_hems` | Tailored Zip-Fly Waistband with Belt Loops | `cmp_wst_encased_elastic_drawcord` | — | `pom_btm_waist_relaxed`, `pom_btm_waistband_height` |
| `cmp_hem_turned_coverstitch` | `waistbands_hems` | Turned Twin-Needle Coverstitch Hem | `cmp_hem_rib_waistband`, `cmp_hem_shockcord_adjustable` | — | `pom_top_bottom_sweep` |
| `cmp_hem_rib_waistband` | `waistbands_hems` | Double-Folded Rib Knit Bottom Hem Band | `cmp_hem_turned_coverstitch`, `cmp_hem_shockcord_adjustable` | — | `pom_top_bottom_sweep` |
| `cmp_hem_shockcord_adjustable` | `waistbands_hems` | Elastic Shock-Cord & Cord-Lock Cinch Hem | `cmp_hem_turned_coverstitch`, `cmp_hem_rib_waistband` | — | `pom_top_bottom_sweep` |
| `cmp_bag_padded_ergonomic_strap` | `bags_accessories_hardware` | S-Curve Padded EVA Shoulder Straps | — | `cmp_bag_webbing_buckle_system` | `pom_bag_strap_length_max`, `pom_bag_strap_width` |
| `cmp_bag_webbing_buckle_system` | `bags_accessories_hardware` | High-Tensile Webbing, Ladder-Locks & Buckles | — | — | `pom_bag_strap_length_max` |
| `cmp_bag_reinforced_haul_handle` | `bags_accessories_hardware` | Reinforced Top Haul Loop / Grab Handles | — | — | `pom_bag_handle_drop` |
| `cmp_bag_ballistic_base_panel` | `bags_accessories_hardware` | Abrasion-Resistant Reinforced Base Boot | — | — | `pom_bag_base_depth` |
| `cmp_bag_internal_laptop_sleeve` | `pockets` | Suspended Padded Laptop / Hydration Compartment | — | — | `pom_bag_laptop_sleeve_opening` |

## 3. Deterministic Conflict Detection (`detectComponentCompositionConflicts`)

`detectComponentCompositionConflicts(template, selectedBlockIds)` evaluates:
- `CMP-UNKNOWN`: Unknown component block ID.
- `CMP-FAMILY-INCOMPATIBLE`: Component block not applicable to `template.productFamily`.
- `CMP-MUTUAL-EXCLUSION`: Two selected blocks declare mutual exclusion (e.g., `cmp_neck_crew_rib` + `cmp_neck_v_rib`, or `cmp_cls_cf_full_zip` + `cmp_pck_kangaroo`).
- `CMP-MISSING-DEPENDENCY`: A selected block requires another block that is not selected (e.g., `cmp_cls_storm_flap_velcro` requires `cmp_cls_cf_full_zip`; `cmp_bag_padded_ergonomic_strap` requires `cmp_bag_webbing_buckle_system`).
