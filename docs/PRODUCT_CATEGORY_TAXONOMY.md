# Product Category Taxonomy (Milestone 6)

## 1. Ten-Family Product Taxonomy (Groups A–J)

RUN APPAREL Tech Pack Studio organizes its product blueprint library into **10 primary product families** (`TemplateProductFamilyId`) mapped deterministically to canonical `ProductCategoryId` values and structural `productClassification` archetypes:

| Group Code | Family ID (`TemplateProductFamilyId`) | Display Title | Canonical Category (`ProductCategoryId`) | Built-In Templates | Primary Size Scale Archetype |
|---|---|---|---|---:|---|
| **Group A** | `tshirts_polos_knit_tops` | T-Shirts, Polos & Essential Knit Tops | `tshirts_polos` | **10** | Alphabetic (`XS`–`2XL`, Base `M`) |
| **Group B** | `teamwear_sports_uniforms` | Teamwear & Competitive Sports Uniforms | `jerseys_uniforms` | **9** | Alphabetic (`XS`–`2XL`, Base `M`) |
| **Group C** | `activewear_compression` | Performance Activewear, Compression & Studio | `leggings_compression` / `sports_bras_tops` | **8** | Alphabetic / Womens (`2XS`–`XL`, Base `S`/`M`) |
| **Group D** | `shorts_trousers_bottoms` | Shorts, Joggers, Trousers & Skorts | `shorts_bottoms` / `trousers_pants` | **8** | Alphabetic (`XS`–`2XL`) or Numeric Waist (`W28`–`W38`, Base `W32`) |
| **Group E** | `sweatshirts_hoodies` | Sweatshirts, Hoodies & Midlayer Fleece | `hoodies_sweatshirts` | **6** | Alphabetic (`XS`–`2XL`, Base `M`) |
| **Group F** | `jackets_vests_outerwear` | Jackets, Vests & Technical Outerwear | `jackets_outerwear` | **8** | Alphabetic (`XS`–`2XL`, Base `M`) |
| **Group G** | `workwear_uniforms` | Industrial Workwear, Medical & Hospitality Uniforms | `workwear_uniforms` | **8** | Alphabetic (`XS`–`2XL`) or Numeric Waist (`W28`–`W38`) |
| **Group H** | `headwear` | Headwear, Caps, Hats & Beanies | `caps_headwear` | **7** | One-Size (`OSFA`) or Dual Headwear (`S/M`, `L/XL`) |
| **Group I** | `bags_carrying_accessories` | Bags, Backpacks, Duffels & Softgoods | `bags_packs` | **8** | One-Size Volume/Carry (`OS`) |
| **Group J** | `other_apparel_sewn_accessories` | Gloves, Sleeves, Gaiters, Pouches & Custom Sewn Products | `other_custom_apparel` | **7** | Dual Compression (`S/M`, `L/XL`) or One-Size (`OS`) |

**Total Built-In Templates**: **79** across all 10 families.

## 2. Structural Classification Archetypes (`productClassification`)

Each template specifies a `productClassification` that governs its default POM group, construction seam types, and packaging mode:

- `apparel_knit`: Circular or warp-knit tops, jerseys, hoodies, leggings, and base layers.
- `apparel_woven`: Woven shorts, tailored trousers, work shirts, scrubs, and cargo pants.
- `outerwear_technical`: Windbreakers, 3-layer seam-sealed storm shells, softshells, insulated baffle puffers, and parkas.
- `headwear_structured`: 6-panel buckram baseball caps, trucker caps, and visors.
- `headwear_soft`: Unstructured dad caps, 5-panel runner caps, 360-brim bucket hats, and rib-knit beanies.
- `bag_pack_softgood`: Commuter backpacks, expedition duffels, shoe bags, gymsacks, totes, belt packs, laptop sleeves, and wheeled kit bags.
- `sewn_accessory`: Touchscreen gloves, neck gaiters, compression arm/calf sleeves, terry wristbands, tech pouches, and custom blank sewn products.
