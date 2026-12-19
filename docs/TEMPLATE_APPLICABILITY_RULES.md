# Template Applicability Rules (Milestone 6)

## 1. Four-State Section Applicability Model

Every template blueprint in `BUILTIN_PRODUCT_TEMPLATE_CATALOG` and every instantiated `TechPackProject.sectionApplicability` maps the 12 specification sections to one of four explicit applicability levels:

1. `required`: Mandatory for manufacturing readiness in this product category. Missing values generate blocking errors or required-input diagnostics.
2. `conditionally_required`: Required only when a specific component block or product option is active (e.g., `artwork` when sublimation/screen-print decoration slots are present).
3. `optional`: Supported and editable, but omitting entries does not block tech-pack readiness.
4. `not_applicable`: Structurally irrelevant to the product archetype (e.g., multi-size garment grading on a one-size commuter backpack or structured cap). Validation suppresses irrelevant garment warnings.

## 2. Category-Specific Applicability Matrix Across Groups A–J

| Product Family | `size_system` | `measurements` | `materials` | `bom` | `construction` | `artwork` | `labels_packaging` | `quality` | `drawings` |
|---|---|---|---|---|---|---|---|---|---|
| **Group A (Knit Tops)** | `required` | `required` | `required` | `required` | `required` | `optional` | `required` | `required` | `required` |
| **Group B (Teamwear Uniforms)** | `required` | `required` | `required` | `required` | `required` | `required` (Sublimated/Crest) | `required` | `required` | `required` |
| **Group C (Activewear/Compression)** | `required` | `required` | `required` | `required` | `required` | `optional` | `required` | `required` | `required` |
| **Group D (Bottoms/Trousers)** | `required` | `required` | `required` | `required` | `required` | `optional` | `required` | `required` | `required` |
| **Group E (Sweatshirts/Hoodies)** | `required` | `required` | `required` | `required` | `required` | `optional` | `required` | `required` | `required` |
| **Group F (Technical Outerwear)** | `required` | `required` | `required` | `required` | `required` | `optional` | `required` | `required` | `required` |
| **Group G (Workwear/Uniforms)** | `required` | `required` | `required` | `required` | `required` | `optional` | `required` | `required` | `required` |
| **Group H (Headwear/Caps)** | `required` (OSFA / Dual) | `required` (Crown/Visor POMs) | `required` | `required` | `required` | `optional` | `required` | `required` | `required` |
| **Group I (Bags & Softgoods)** | `optional` (One-Size Volume) | `required` (Height/Width/Depth/Strap POMs) | `required` | `required` | `required` (Box-X / Bound Seams) | `optional` | `required` | `required` | `required` |
| **Group J (Accessories & Custom)** | `required` / `optional` | `required` | `required` | `required` | `required` | `optional` | `required` | `required` | `required` |

## 3. Guided Mode Adaptation

When a project is opened in **Guided Mode**, `ProjectWorkspace.tsx` reads `project.sourceTemplate` and `template.guidedChapters` to present category-accurate explanations, terminology tips, and checklists (for example, introducing EVA shoulder straps, Box-X reinforcement, and grosgrain seam binding for a backpack vs. rib neckband recovery and ISO 406 coverstitch hems for a crewneck T-shirt). Illustrative examples in Guided Mode are explicitly badged as *"Illustrative only — never auto-applied"*.
