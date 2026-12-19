# POM Template Library (Milestone 6)

## 1. Purpose & Zero-Invented-Dimension Guarantee

`POM_TEMPLATE_LIBRARY` in `src/domain/templateComponentsAndPoms.ts` defines **56 canonical Point of Measure (POM) templates** across upper-body tops/outerwear, lower-body bottoms, headwear, bags/packs, and sewn accessories.

Each `PomTemplateDefinition` defines:
- `pomDefinitionId`: Canonical key (e.g., `pom_top_chest_width`, `pom_btm_inseam_length`, `pom_hdw_inside_circumference`, `pom_bag_height`).
- `pomCode`: Standard alphanumeric code (`POM-A01`, `POM-B01`, `POM-HW01`, `POM-BG01`, `POM-AC01`).
- `name`: Explicit technical measurement name (including `(1/2)` half-measure vs full-perimeter notation where applicable).
- `measurementInstructions`: Step-by-step flat garment or softgood measurement protocol.
- `dimensionType`: `'finished_garment' | 'component_measurement' | 'placement_offset' | 'opening_aperture' | 'circumference_arc' | 'strap_webbing_length'`.
- `applicableFamilies`: Restricts POMs to valid product families so headwear or bags never inherit torso/inseam POMs.
- `suggestedView` & `suggestedAnnotationCoords`: Default 2D technical flat callout anchor coordinates (`front`, `back`, `side`, `detail`).

**Non-Negotiable Rule**: `PomTemplateDefinition` contains **no default base-size measurement numbers, no default grading step increments, and no default +/- tolerances**. Upon project instantiation, all numerical fields are initialized to `value: null`, `origin: 'missing'`, and `verificationStatus: 'unverified'`.

## 2. Category Breakdown of POM Templates

| Category Domain | Code Prefix | Example POM IDs | Count |
|---|---|---|---:|
| **Upper-Body Tops, Jerseys, Hoodies & Outerwear** | `POM-A*`, `POM-H*`, `POM-P*`, `POM-O*` | `pom_top_chest_width`, `pom_top_hps_length`, `pom_top_across_shoulder`, `pom_top_sleeve_length_sp`, `pom_top_raglan_sleeve_hps`, `pom_top_neck_width`, `pom_top_front_neck_drop`, `pom_top_hood_height`, `pom_top_cf_zip_length`, `pom_out_baffle_height` | **26** |
| **Lower-Body Shorts, Leggings, Joggers & Trousers** | `POM-B*` | `pom_btm_waist_relaxed`, `pom_btm_waist_extended`, `pom_btm_hip_width`, `pom_btm_thigh_width`, `pom_btm_knee_width`, `pom_btm_leg_opening`, `pom_btm_front_rise`, `pom_btm_back_rise`, `pom_btm_inseam_length`, `pom_btm_outseam_length` | **11** |
| **Headwear, Caps, Bucket Hats & Beanies** | `POM-HW*` | `pom_hdw_inside_circumference`, `pom_hdw_crown_height_front`, `pom_hdw_visor_length`, `pom_hdw_visor_width`, `pom_hdw_sweatband_height`, `pom_hdw_back_arch_width`, `pom_hdw_beanie_total_height`, `pom_hdw_beanie_cuff_height` | **8** |
| **Bags, Backpacks, Duffels & Softgoods** | `POM-BG*` | `pom_bag_height`, `pom_bag_width`, `pom_bag_base_depth`, `pom_bag_strap_length_max`, `pom_bag_strap_width`, `pom_bag_handle_drop`, `pom_bag_main_zip_opening`, `pom_bag_laptop_sleeve_opening` | **6** |
| **Gloves, Sleeves, Gaiters & Sewn Accessories** | `POM-AC*` | `pom_acc_length_total`, `pom_acc_width_top`, `pom_acc_width_bottom`, `pom_acc_palm_width`, `pom_acc_middle_finger_length` | **5** |
