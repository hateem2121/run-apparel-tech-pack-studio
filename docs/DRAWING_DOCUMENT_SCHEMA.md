# Technical Drawing Document Schema (`TechnicalDrawingDoc`)

## 1. Schema Definition (`src/domain/schemas.ts`)

All drawing documents are validated via Zod (`TechnicalDrawingDocSchema`) and persisted inside `TechPackProject.drawings`. Older Milestone 1–3 projects are automatically hydrated without data loss via `ensureHydratedDrawingDoc(doc, categoryId)`.

### 1.1 `TechnicalDrawingDocSchema`

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Unique drawing view identifier (e.g., `drw_front_view`). |
| `title` | `string` | Human-readable view title (e.g., `Front Technical Flat Specification`). |
| `viewType` | `'front' \| 'back' \| 'side' \| 'detail' \| 'interior'` | Canonical garment view classification. |
| `engineAdapter` | `'svg_native_v1' \| 'vectorcraft_wasm_v1'` | Active engine adapter tag. |
| `engineVersion` | `string` | Version identifier (`run-cad-2.0.0+vc-0.23.0`). |
| `artboard` | `DrawingArtboardConfig` | Width, height, background color, grid spacing, snap-to-grid, and centerline X coordinate. |
| `layers` | `DrawingLayer[]` | Ordered CAD layers (`id`, `name`, `kind`, `visible`, `locked`, `opacity`, `order`). |
| `vectorObjects` | `DrawingVectorObject[]` | Structured vector scene graph primitives, paths, and component instances. |
| `annotations` | `DrawingAnnotation[]` | Numbered callouts, dimension leader lines, and linked POM/BOM/Construction pins. |
| `svgPayload` | `string` | Deterministically compiled, sanitized SVG representation of the drawing. |
| `vectorCraftNativeJson` | `string?` | Optional serialized VectorCraft `v0.23.0` L1 JSON document snapshot. |
| `layersCount` | `number` | Synchronized count of active layers (`>= 1`). |
| `updatedAt` | `string` | ISO-8601 timestamp of last modification. |

### 1.2 `DrawingVectorObjectSchema`

- **Identity & Placement**: `id`, `layerId`, `name`, `kind` (`rect`, `ellipse`, `line`, `polygon`, `polyline`, `bezier_path`, `text`, `group`), `componentKey?`.
- **Geometry & Transform**: `x`, `y`, `width`, `height`, `x2?`, `y2?`, `rotation`, `scaleX`, `scaleY`, `flipX`, `flipY`, `radius`, `sides`.
- **Cubic Bézier Path Nodes (`points: VectorAnchorPoint[]`)**:
  - `id`: Unique node ID
  - `x`, `y`: Anchor point coordinates in artboard units
  - `handleInX?`, `handleInY?`: Incoming cubic Bézier control handle
  - `handleOutX?`, `handleOutY?`: Outgoing cubic Bézier control handle
  - `pointType`: `'corner' | 'smooth' | 'symmetric'`
- **Apparel Stroke & Seam Styling**:
  - `strokeColor`, `strokeWidth`, `seamStyle` (`SeamStitchStyleSchema`), `fillColor`, `opacity`, `visible`, `locked`, `parentGroupId?`, `childIds`.

### 1.3 `DrawingAnnotationSchema`

- `id`, `viewType`, `label`, `annotationKind` (`callout_pom`, `callout_bom`, `callout_construction`, `dimension_line`, `text_note`, `status_pin`), `badgeNumber?`, `leaderStyle` (`straight_arrow`, `elbow_arrow`, `double_dimension_arrow`, `pin_only`).
- **Coordinates & Visual Distance**: `anchorX`, `anchorY`, `targetX`, `targetY`, `elbowX?`, `elbowY?`, `visualCanvasDistancePx?`, `attachedObjectId?`.
- **Authoritative Specification Links**: `linkedPomId?`, `linkedBomId?`, `linkedConstructionId?`, `notes`.
