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
                     ┌───────────────────────────────────┐
                     │     IDrawingDocumentService       │
                     │   (src/services/drawingAdapter)   │
                     ├───────────────────────────────────┤
                     │ • vectorCadOperations             │
                     │ • DrawingHistoryStack (Undo/Redo) │
                     │ • compileDrawingToSvg()           │
                     │ • inspectProjectDrawingLinks()    │
                     │ • resolveBrokenDrawingLink()      │
                     └────────┬─────────────────┬────────┘
                              │                 │
         ┌────────────────────┘                 └────────────────────┐
         ▼                                                           ▼
┌──────────────────────────────────────┐   ┌──────────────────────────────────────┐
│ Primary Accessible SVG CAD Engine    │   │ VectorCraft v0.23.0 WASM Co-Processor│
│ (`svg_native_v1`)                    │   │ (`vectorcraft_wasm_v1` via RPC)      │
│ • Interactive DOM SVG + ARIA         │   │ • Official Rust/WASM L1/L2 Engine    │
│ • Cubic Bézier node & handle editing │   │ • `window.vectorcraft.execute(...)`  │
│ • Apparel stitch & component library │   │ • Native `.vcr` JSON & SVG export    │
│ • Bidirectional POM/BOM/Con callouts │   │ • Mounted at `/vendor/vectorcraft/`  │
└──────────────────────────────────────┘   └──────────────────────────────────────┘
```

## 2. Core Functional Capabilities

1. **Multi-View Artboard Management**:
   - Supports `front`, `back`, `side`, `interior`, and `detail` views with configurable artboard dimensions (`1000 × 700` default), grid spacing, snap-to-grid, and garment centerline symmetry guide (`centerlineX: 500`).
2. **Four-Layer Apparel CAD Hierarchy**:
   - `lyr_silhouette` (`Garment Silhouette`)
   - `lyr_seams` (`Seams & Stitch Lines`)
   - `lyr_trims` (`Pockets, Plackets & Hardware`)
   - `lyr_callouts` (`POM, BOM & Construction Callouts`)
   - Each layer supports visibility toggling, locking, opacity control, and ordering.
3. **Vector Shapes, Paths & Cubic Bézier Node Editing**:
   - Primitives: `rect`, `ellipse`, `line`, `polygon`, `polyline`, `bezier_path`, and `group`.
   - Direct anchor-point (`x`, `y`) and cubic Bézier control handle (`handleInX`, `handleInY`, `handleOutX`, `handleOutY`) editing with `corner`, `smooth`, and `symmetric` node modes.
4. **Apparel Seam & Stitch Presets**:
   - `solid_contour`, `single_needle_topstitch` (ISO 301), `double_needle_coverstitch` (ISO 406), `flatlock_seam` (ISO 607), `overlock_serge` (ISO 504), `bartack_reinforcement`, `rib_knit_texture`, `zipper_teeth`, and `centerline_guide`.
5. **Reusable Garment Component Library (`GARMENT_COMPONENT_LIBRARY`)**:
   - 10 parameterized apparel/accessory vector presets (`collar_crew_rib`, `placket_quarter_zip`, `cuff_rib_thumbhole`, `pocket_kangaroo`, `pocket_zip_welt`, `seam_raglan_flatlock`, `hardware_drawcord_cordlock`, `hardware_webbing_buckle`, `label_neck_woven`, `marker_grainline_vertical`).
6. **Symmetry, Alignment, Grouping & Undo/Redo**:
   - `mirrorAcrossCenterline` reflects any selected geometry across `artboard.centerlineX` (including anchor points and Bézier handles).
   - `alignObjects` (`left`, `center_horizontal`, `right`, `top`, `center_vertical`, `bottom`).
   - `groupObjects` / `ungroupObjects`, `duplicateObjects`, `deleteObjects`, and `DrawingHistoryStack` (50-step per-view undo/redo stack).
