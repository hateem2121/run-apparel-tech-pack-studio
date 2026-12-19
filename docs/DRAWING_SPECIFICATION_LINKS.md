# Drawing Specification Links & Manufacturing Data Integrity

## 1. Bidirectional Specification Linking Model

Every `DrawingAnnotation` in a `TechnicalDrawingDoc` can link to an authoritative manufacturing record:

1. **Point of Measure (`linkedPomId` ↔ `PointOfMeasure.linkedDrawingAnnotationIds`)**:
   - Links a canvas dimension leader or numbered badge (`callout_pom`) to a specific `PointOfMeasure` row in Section 06.
   - Bidirectional synchronization guarantees that `PointOfMeasure.linkedDrawingAnnotationIds` always reflects active drawing callouts across all views (`front`, `back`, `side`, `interior`, `detail`).
2. **Bill of Materials (`linkedBomId` → `BomEntry.id`)**:
   - Links material/trim placement callouts (`callout_bom`) on the technical flat to a specific `BomEntry` (`partCode`, `componentName`, `placement`) in Section 07.
3. **Construction & Stitch Operations (`linkedConstructionId` → `ConstructionSpec.id`)**:
   - Links seam/workmanship callouts (`callout_construction`) to a specific `ConstructionSpec` (`operationCode`, `stitchTypeIsoCode`, `seamType`) in Section 08.

## 2. Strict Separation of Visual Canvas Geometry vs. Authoritative POM Specifications (Prompt 04 Section 9)

A foundational rule of RUN APPAREL Tech Pack Studio is that **graphical canvas coordinates never overwrite or fabricate manufacturing specification values**:

- `DrawingAnnotation.visualCanvasDistancePx` records the Euclidean pixel distance (`sqrt((targetX - anchorX)^2 + (targetY - anchorY)^2)`) on the `1000 × 700` artboard strictly as a visual reference (`380 px (visual only)`).
- Moving, resizing, scaling, or mirroring vector shapes or callout pins on the drawing canvas **never mutates** `PointOfMeasure.baseSizeValue` or `PointOfMeasure.gradedValues`.
- Authoritative garment dimensions remain governed exclusively by `TraceableValue` provenance (`user_entered`, `formula_derived`, `imported_verified`, or `missing`) in the Measurement & Grading studio.

## 3. Broken-Link Detection & Explicit Safe Resolution

`inspectProjectDrawingLinks(project)` (`src/services/drawingAdapter.ts`) and `validateTechPackProject(project)` (`src/domain/validationEngine.ts`) continuously audit every drawing view for:

- **`orphaned_pom_link` (`severity: 'error'`)**: Callout references a deleted or non-existent `linkedPomId`.
- **`orphaned_bom_link` (`severity: 'error'`)**: Callout references a deleted or non-existent `linkedBomId`.
- **`orphaned_construction_link` (`severity: 'error'`)**: Callout references a deleted or non-existent `linkedConstructionId`.
- **`detached_vector_object` (`severity: 'warning'`)**: Callout was anchored to a `DrawingVectorObject` (`attachedObjectId`) that was later deleted.
- **`asymmetric_pom_backlink` (`severity: 'warning'`)**: A `PointOfMeasure` retains an annotation ID in `linkedDrawingAnnotationIds` that no longer exists or no longer points to that POM.

### Explicit Safe Resolution (`changeAnnotationSpecificationLink`)

Broken links are never silently reassigned to arbitrary specifications. Users resolve them explicitly via `changeAnnotationSpecificationLink(annotation, type, id)` (`src/services/drawingAdapter.ts`) and `repairBrokenLink(project, issue, choice)` (`src/ui/editor/drawings/drawingChanges.ts`):
- Relink a callout to an explicit POM, BOM, or Construction record (`changeAnnotationSpecificationLink(annotation, 'pom' | 'bom' | 'construction', targetId)`).
- Clear a broken link and convert the callout to an unlinked text note (`changeAnnotationSpecificationLink(annotation, 'pom' | 'bom' | 'construction')` with `id` omitted).
- Remove an obsolete callout via `drawingDocumentService.removeAnnotation(drawing, annotationId)`.
- Recompute bidirectional POM backlinks across all views via `synchronizeCrossModuleLinks(project)` (`src/domain/manufacturingEngine.ts`, called automatically by `commitDrawing`).
