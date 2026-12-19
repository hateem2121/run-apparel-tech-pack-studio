# Drawing Engine Architecture

## 1. Overview & Adapter Boundary

The RUN APPAREL 2D Technical Drawing Engine is isolated behind the `IDrawingDocumentService` contract (`src/services/contracts.ts`) and implemented in `src/services/drawingAdapter.ts`. Neither the database schema (`sqliteRepository.ts`), revision snapshots, nor manufacturing tables depend on internal canvas rendering state.

```
┌───────────────────────────────────────────────────────────────────────────┐
│                   RUN APPAREL Tech Pack Studio Workspace                  │
│  ┌───────────────────────────────────┐ ┌────────────────────────────────┐ │
│  │ Guided Mode Drawing Assistant     │ │ Professional 2D CAD Studio     │ │
│  │ (Plain-language steps & presets)  │ │ (Multi-layer, Bézier, Callouts)│ │
│  └─────────────────┬─────────────────┘ └───────────────┬────────────────┘ │
└────────────────────┼───────────────────────────────────┼──────────────────┘
                     └─────────────────┬─────────────────┘
                                       ▼
                     ┌─────────────────────────────────────────┐
                     │        IDrawingDocumentService          │
                     │      (src/services/drawingAdapter)      │
                     ├─────────────────────────────────────────┤
                     │ • vectorCadOperations                   │
                     │ • compileDrawingToSvg()                 │
                     │ • inspectProjectDrawingLinks()          │
                     │ • changeAnnotationSpecificationLink()   │
                     └───────────┬─────────────────┬───────────┘
                                 │                 │
            ┌────────────────────┘                 └────────────────────┐
            ▼                                                           ▼
┌──────────────────────────────────────┐   ┌──────────────────────────────────────┐
│ Primary Accessible SVG CAD Engine    │   │ VectorCraft v0.23.0 WASM Co-Processor│
│ (`svg_native_v1`)                    │   │ (`vectorcraft_wasm_v1` via RPC)      │
│ • Interactive DOM SVG + ARIA         │   │ • Official Rust/WASM L1/L2 Engine    │
│ • Vector shapes, paths & transforms  │   │ • `window.vectorcraft.execute(...)`  │
│ • Apparel stitch styles & layers     │   │ • Native `.vcr` JSON & SVG export    │
│ • Bidirectional POM/BOM/Con callouts │   │ • Mounted at `/vendor/vectorcraft/`  │
└──────────────────────────────────────┘   └──────────────────────────────────────┘
```

## 2. Core Functional Capabilities

1. **Multi-View Artboard Management**:
   - Supports `front`, `back`, `side`, `interior`, and `detail` views with configurable artboard dimensions (`1000 × 700` default), grid spacing, snap-to-grid (`snapCoordinateToGrid`), and garment centerline symmetry guide (`centerlineX: 500`).
2. **Four-Layer Apparel CAD Hierarchy**:
   - `lyr_silhouette` (`Garment Silhouette`)
   - `lyr_seams` (`Seams & Stitch Lines`)
   - `lyr_trims` (`Pockets, Plackets & Hardware`)
   - `lyr_callouts` (`POM, BOM & Construction Callouts`)
   - Each layer supports visibility toggling, locking, opacity control, and ordering.
3. **Vector Shapes, Paths & Transformations (`vectorCadOperations`)**:
   - Primitives: `rect`, `ellipse`, `line`, `polygon`, `polyline`, `bezier_path`, and `group`.
   - Active pure CAD operations: `addVectorShape`, `transformObjects`, and `deleteObjects`.
4. **Apparel Seam & Stitch Presets**:
   - `solid_contour`, `single_needle_topstitch` (ISO 301), `double_needle_coverstitch` (ISO 406), `flatlock_seam` (ISO 607), `overlock_serge` (ISO 504), `bartack_reinforcement`, `rib_knit_texture`, `zipper_teeth`, and `centerline_guide`.
5. **Specification Links & Workspace Undo/Redo**:
   - Annotation specification links are updated explicitly via `changeAnnotationSpecificationLink()` (`src/services/drawingAdapter.ts`) and `repairBrokenLink()` (`src/ui/editor/drawings/drawingChanges.ts`).
   - Workspace-wide undo/redo across all editor steps (including drawing edits) is managed by `createEditorHistory()` in `src/ui/editor/editorHistory.ts` (100-step pack history).
