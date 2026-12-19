# Template Instantiation Engine (Milestone 6)

## 1. Deterministic Instantiation Pipeline (`instantiateProjectFromTemplate`)

Implemented in `src/domain/templateEngine.ts`, `instantiateProjectFromTemplate(input)` converts any published or draft `ProductTemplateBlueprint` (plus optional `selectedComponentBlockIds`) into a schema-validated `TechPackProject`:

1. **Blueprint & Conflict Validation**:
   - Validates `template` against `ProductTemplateBlueprintSchema`.
   - Composes selected component blocks via `composeTemplateBlueprint(template, selectedComponentBlockIds)`.
   - Rejects composition if `conflictReport.hasBlockingConflicts` is `true` (e.g., mutually exclusive collars or missing required dependencies).
2. **Unique Identifier Generation & Deep Isolation**:
   - Generates fresh UUID/slug-scoped identifiers for `projectId`, `pomId`, `materialId`, `bomId`, `constructionId`, `drawingId`, `layerId`, `shapeId`, and `annotationId`.
   - Two projects instantiated from the same template share **zero mutable nested object references**.
3. **Zero Invented Manufacturing Values**:
   - **POM Rows**: Initialized with `baseSizeValue: { value: null, origin: 'missing', verificationStatus: 'unverified' }`, `toleranceMinus: { value: null, origin: 'missing', ... }`, `tolerancePlus: { value: null, origin: 'missing', ... }`, and `gradedSizeValues` mapped to `null` (`origin: 'missing'`) for every size in the active scale.
   - **Material Rows**: Initialized with `weightSpec: { value: null, origin: 'missing', ... }`, `fullWidth: { value: null, origin: 'missing', ... }`, `usableWidth: { value: null, origin: 'missing', ... }`, and `compositionFibers: []` (`compositionMarkedComplete: false`).
   - **BOM Entries**: Initialized with `consumptionPerUnit: { value: null, origin: 'missing', ... }` and `quantityPerUnit: { value: null, origin: 'missing', ... }`, linked to the corresponding instantiated `materialId`.
   - **Construction Specs**: Initialized with ISO 4915 stitch guidance, ISO 4916 seam guidance, `seamAllowance: { value: null, origin: 'missing', ... }`, and `stitchesPerInchOrCm: { value: null, origin: 'missing', ... }`, linked to relevant BOM IDs (`linkedBomIds`).
4. **2D Technical Drawing & Bidirectional Callout Remapping**:
   - Generates editable 2D vector drawing documents (`front`, `back`, and optional `side`/`detail`) with linked annotations (`linkedEntityType: 'pom' | 'bom' | 'construction'`, `linkedEntityId` remapped to the newly generated project entity IDs).
   - Writes `linkedAnnotationIds` back onto each corresponding `PointOfMeasure`, `BomEntry`, and `ConstructionSpec` so bidirectional highlighting works out-of-the-box.
5. **Source-Template Provenance Recording**:
   - Populates `project.sourceTemplate` with `templateId`, `templateName`, `templateVersion`, `templateVersionLabel`, `productFamily`, `productType`, `productSubtype`, `instantiatedAt`, `instantiatedBy`, `includedComponentBlockIds`, and `migrationHistory: []`.
