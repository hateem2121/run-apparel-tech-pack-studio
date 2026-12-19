# VectorCraft Integration (`v0.25.3`)

## 1. Upstream Repository & Release Verification

| Attribute | Verified Value |
| --- | --- |
| **Upstream Repository** | `https://github.com/storytold/vectorcraft` |
| **Official Release Tag** | `v0.25.3` (verified 10 December 2026) |
| **Release Artifact** | `vectorcraft-web-0.25.3.zip` (~70.6 MB) |
| **SHA-256 Checksum** | `5b51e4b63f54f1e624beba2a65ed7570eac5d14998849bddfdf9d2ca398e4e24` (GitHub release `SHA256SUMS.txt`; verified on download) |
| **SPDX License** | `MIT OR Apache-2.0` (dual-licensed; see `/docs/OPEN_SOURCE_LICENSES.md` and `/docs/licenses/vectorcraft/`) |
| **Unpacked WebAssembly Binary** | `vectorcraft-web-1d9588aa1f0d0535_bg.wasm` (`185,302,550` bytes) |
| **Unpacked JS Glue Bundle** | `vectorcraft-web-1d9588aa1f0d0535.js` (`192,525` bytes) |
| **Local Server Mount Path** | `/vendor/vectorcraft/index.html?webgl` (served from `.data/vendor/vectorcraft-web-0.25.3` by default) |

### Upgrade from `v0.24.1` (10 December 2026)

- Verified the studio handoff (`openFile` → `document.json` → `document.serialize` as SVG) in headless Google Chrome against the fictional demo jacket front drawing: returned a valid 6,072-byte SVG (`outSvgSha256Prefix: 21b70890e69ecfdc`) with 0 console errors.
- `.data/vendor/vectorcraft-web-0.24.1` stays untouched as an instant fallback (`de31befd175476f252e3563b4b1fdc6c887d5842b33fb7d1f5fdf007dc7633aa`), alongside `v0.23.0`.
- The studio's internal drawing format label `run-cad-2.0.0+vc-0.23.0` and stored identifiers stay unchanged so existing packs open seamlessly.

### Upgrade from `v0.23.0` (29 November 2026)

- The same fictional drawing (demo jacket, front view: 4 objects, 4 callout labels) went through the studio's own handoff steps (`openFile`, wait for the document, `document.serialize` as SVG) in both versions. Both returned the same SVG (SHA-256 `e98bc068…` with the file name set aside) and the same four labels. The check was repeated through the studio's own `/vendor/vectorcraft` mount after the switch.
- `v0.24.1` makes ruler guides document objects on their layers. The studio's drawings carry no ruler guides, so the handoff is unaffected.
- Not tested: drawing by hand inside the VectorCraft window.
- The studio's own drawing-format label `run-cad-2.0.0+vc-0.23.0` and the stored identifiers `vectorcraft_wasm_v023` / `conditional_pass_v023_wasm_verified` are unchanged, because the drawing format did not change and saved drawings use those names.
- The `v0.23.0` folder stays in `.data/vendor` as a fallback. To return to it, set `VECTORCRAFT_VERSION` and `VECTORCRAFT_CHECKSUM` in `server.ts` and the values in `scripts/setup-vectorcraft.sh` back to `0.23.0` and `0271705cb871700122e78e971ca3f1328edeba9ac25927d761e9fa5e7543d8c0`.

## 2. Upstream Architecture Analysis

Upstream VectorCraft (`storytold/vectorcraft`) is a Rust-based 2D vector editor structured in four internal layers:

1. **L0 Geometry & Numerics (`crates/vectorcraft-math`)**: Transform matrices, cubic Bézier math, bounding boxes, and path tessellation.
2. **L1 Document Model (`crates/vectorcraft-doc`)**: Document tree (`version: 4`), layers, groups, shapes (`Rectangle`, `Ellipse`, `Polygon`, `Star`, `Line`), paths (`Path` with cubic Bézier anchors), text runs, paint styles, and stroke caps/joins.
3. **L2 Engine & Command Bus (`crates/vectorcraft-engine`)**: Undo/redo transaction log, selection state, boolean path operations (`path.union`, `path.subtract`, `path.intersect`, `path.exclude`), alignment, and serialization (`svg`, `vectorcraft`, `png`, `pdf`).
4. **L3 Application Frontends (`apps/vectorcraft-web`, `apps/vectorcraft-desktop`)**:
   - `vectorcraft-web` compiles the entire Rust L0–L3 stack + `eframe`/`egui` immediate-mode GUI into a single `98.3 MB` WebAssembly module that renders its own desktop window inside `<canvas id="vectorcraft_canvas">`.
   - `apps/vectorcraft-web/src/api.rs` exposes a global JavaScript automation & control bridge at `window.vectorcraft`.

## 3. Verified `window.vectorcraft` Programmatic API

During the Milestone 4 Feasibility Gate, the following browser API methods were verified in headless Chromium (`?webgl` renderer backend):

- `window.vectorcraft.commands()` — Lists all registered programmatic commands (`77` commands in `v0.23.0`).
- `window.vectorcraft.execute(command, params)` — Executes a command against the live Rust document model:
  - `file.new`, `shape.rectangle`, `shape.ellipse`, `shape.line`, `shape.polygon`, `shape.star`
  - `document.inspect`, `document.json`, `document.serialize` (`format: "svg" | "vectorcraft" | "png" | "pdf"`)
  - `selection.all`, `selection.clear`, `selection.delete`, `edit.undo`, `edit.redo`, `edit.duplicate`
  - `path.union`, `path.subtract`, `path.intersect`, `path.exclude`, `path.flatten`
- `window.vectorcraft.docInspect()` — Returns current layer tree, object count, and selection summary.
- `window.vectorcraft.uiInspect()` — Returns active tool, viewport zoom/pan, and panel visibility.
- `window.vectorcraft.openFile(name, Uint8Array)` — Loads `.vcr` or `.svg` bytes directly into the WASM session.

## 4. Hybrid Dual-Engine Integration Pattern in RUN APPAREL Tech Pack Studio

In accordance with Prompt 04 Sections 3–5, RUN APPAREL Tech Pack Studio integrates VectorCraft (`v0.25.3` since 10 Dec 2026) behind the `IDrawingDocumentService` adapter boundary (`src/services/drawingAdapter.ts`):

1. **Primary Interactive 2D Apparel CAD Canvas (`svg_native_v1` / `run-cad-2.0.0+vc-0.23.0`)**:
   - Provides keyboard controls, garment drawing tools, reusable garment components, and links to measurements, materials, and construction notes.
2. **Mounted VectorCraft `v0.25.3` WebAssembly Co-Processor Workbench (`vectorcraft_wasm_v1`)**:
   - Open **VectorCraft** from the drawing panel. If it is unavailable, the panel gives a fallback and the built-in drawing editor and export are still available. See the [startup guide](../README.md) for the verified installer.
   - Uses `syncDrawingDocToVectorCraftWasm(vcGlobal, doc)` (`src/services/drawingAdapter.ts`) to open the current complete drawing as SVG, wait for the matching document to load, and check that the optional editor returns a valid SVG. The studio's built-in drawing remains the pack's working source.
