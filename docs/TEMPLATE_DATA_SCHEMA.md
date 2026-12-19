# Template Data Schema (Milestone 6)

## 1. Versioned Blueprint Schema (`ProductTemplateBlueprint`)

Defined in `src/domain/templateSchemas.ts` and validated at runtime via Zod (`ProductTemplateBlueprintSchema`), every product template blueprint contains:

- **Identity & Governance Metadata**:
  - `id`: Stable canonical identifier (e.g., `tpl_a01_crewneck_tshirt`).
  - `slug`: URL-safe unique slug.
  - `version`: Monotonically increasing integer version (`1`, `2`, ...).
  - `versionLabel`: Semantic version label (`1.0.0`, `1.1.0`, ...).
  - `lifecycleState`: `'draft' | 'under_review' | 'published' | 'archived' | 'deprecated'`.
  - `visibility`: `'published_customer_visible' | 'staff_internal_only'`.
  - `isBuiltin`: Boolean distinguishing first-party catalog blueprints from staff-created templates.
- **Taxonomy & Fit**:
  - `productFamily`: `TemplateProductFamilyId` (Groups A–J).
  - `canonicalCategoryId`: `ProductCategoryId`.
  - `productType`, `productSubtype`, `productClassification`.
  - `defaultTargetFit`, `sizeScaleType`, `defaultSizeScale`.
- **Section Applicability Matrix (`sectionApplicability`)**:
  - Maps all 12 specification sections (`identity`, `size_system`, `measurements`, `materials`, `bom`, `construction`, `colorways`, `artwork`, `labels_packaging`, `quality`, `drawings`, `custom_sections`) to `'required' | 'optional' | 'conditionally_required' | 'not_applicable'`.
- **Component & Specification Slots**:
  - `defaultComponentBlockIds` & `compatibleComponentBlockIds`: References to `REUSABLE_COMPONENT_BLOCK_LIBRARY`.
  - `pomDefinitionIds`: Ordered list of POM template IDs from `POM_TEMPLATE_LIBRARY`.
  - `materialSlots` (`MaterialSlotTemplate[]`): Structural material roles without fabricated GSM or widths.
  - `bomSlots` (`BomSlotTemplate[]`): Structural BOM slots with placement and unit (`m`, `pcs`, `sets`, `cones`) and null consumption.
  - `constructionBlocks` (`ConstructionBlockTemplate[]`): ISO 4915 stitch and ISO 4916 seam guidance with null seam allowance and null SPI.
  - `decorationSlots` (`DecorationSlotTemplate[]`): Sublimation, screen-print, embroidery, heat-transfer, or woven patch slots.
  - `labelSlots` (`LabelSlotTemplate[]`) & `packagingMode`: Care label (ISO 3758:2023 guidance), main brand label, size tab, and folding/polybag/carton slots.
  - `qualitySlots` (`QualitySlotTemplate[]`): Inspection checkpoints and textile/seam standard references (including `ISO 13935-2:2026` where seam grab strength applies).
- **2D Technical Drawing & Provenance (`drawingBlueprint` & `drawingProvenance`)**:
  - `silhouetteVariant`, `supportedViews`, `linkedCalloutSeeds`, and explicit `TemplateDrawingProvenance` (`sourceType`, `license`, `attribution`, `containsVerifiedDimensions: false`).
- **5-Pillar Quality & Factory Validation Status (`qualityStatus`)**:
  - `schemaValidity`, `structuralCompleteness`, `implementationCorrectness`, `manufacturingContentVerification`, `factoryValidationStatus`, and `truthfulDisclosureNote`.

## 2. Project Source-Template Provenance (`ProjectSourceTemplateMetadata`)

When a `TechPackProject` is instantiated from a template, `project.sourceTemplate` stores:
- `templateId`, `templateName`, `templateVersion`, `templateVersionLabel`
- `productFamily`, `productType`, `productSubtype`
- `instantiatedAt`, `instantiatedBy`
- `includedComponentBlockIds`
- `migrationHistory`: Array of non-destructive template version migrations applied with explicit user confirmation.
