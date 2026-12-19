# VectorCraft `v0.23.0` Mandatory 10-Test Feasibility Gate Report

## 1. Executive Outcome

- **Gate Outcome**: **`CONDITIONAL PASS`**
- **Tested Artifact**: Official `vectorcraft-web-0.23.0.zip` (`sha256: 0271705cb871700122e78e971ca3f1328edeba9ac25927d761e9fa5e7543d8c0`, commit `5d0e892e2419f63bc0ea3c743ddff2e81e15fd3a`).
- **Browser Runtime**: Headless Chromium via Playwright (`?webgl` glow/WebGL2 backend).

## 2. Ten-Test Feasibility Matrix (Prompt 04 Section 4)

| # | Feasibility Test | Result | Measured Evidence & Timing |
| --- | --- | --- | --- |
| **1** | **Acquire & Verify Artifact** | **PASS** | Downloaded `vectorcraft-web-0.23.0.zip` (`36,903,039` bytes) and `SHA256SUMS.txt` from `storytold/vectorcraft` release `v0.23.0`. Verified SHA-256 checksum match (`0271705cb871700122e78e971ca3f1328edeba9ac25927d761e9fa5e7543d8c0`). |
| **2** | **Load in Headless Browser** | **PASS** | Loaded `/vendor/vectorcraft/index.html?webgl` in headless Chromium. WebAssembly module (`98.3 MB`) compiled and initialized WebGL2 canvas (`#vectorcraft_canvas`) in **`1,104 ms`** with **`0` console errors** and **`0` page errors**. |
| **3** | **Programmatic Document Creation** | **PASS** | Executed `window.vectorcraft.execute('file.new', { width: 1000, height: 700 })` and verified document dimensions (`1000 × 700`) via `window.vectorcraft.docInspect()`. |
| **4** | **Vector Shape & Path Creation** | **PASS** | Executed `shape.rectangle`, `shape.line`, and `shape.ellipse` via `window.vectorcraft.execute(...)`; confirmed deterministic node IDs (`2`, `3`, `4`) and layer registration in `Layer 1`. |
| **5** | **Selection, Transform & Undo/Redo** | **PASS** | Verified `selection.all`, `edit.undo`, `edit.redo`, and `selection.delete` commands via `window.vectorcraft.execute(...)` and inspected resulting object counts. |
| **6** | **Native Serialization & Reload** | **PASS** | Executed `document.json` (returning full Rust L1 document tree `version: 4`) and `document.serialize({ format: 'vectorcraft', compress: false })` (`Base64` payload round-trippable via `window.vectorcraft.openFile`). |
| **7** | **Deterministic SVG Export** | **PASS** | Executed `document.serialize({ format: 'svg' })`, decoded Base64 output (`717` bytes), and verified valid `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 700">...</svg>` containing the exact vector primitives. |
| **8** | **Apparel Callout & POM/BOM Linking Assessment** | **CONDITIONAL** | Upstream `vectorcraft-web` has no native concept of apparel Points of Measure (POM), Bill of Materials (BOM) part references, ISO 4915 stitch codes, or bidirectional specification callouts. These must be managed by the RUN APPAREL domain layer (`TechnicalDrawingDoc`). |
| **9** | **Accessibility & UI Coexistence Assessment** | **CONDITIONAL** | Because `vectorcraft-web` renders an entire desktop window via `egui` inside an opaque WebGL `<canvas>`, internal `egui` buttons are not exposed to the browser DOM/ARIA accessibility tree, and the `98.3 MB` uncompressed WASM binary is heavy for low-bandwidth clients. |
| **10** | **Security & Sandboxing Assessment** | **PASS** | Runs entirely client-side inside WebAssembly memory with zero external network requests; SVG outputs pass through `sanitizeSvgContent` (`src/server/assetStorageService.ts`). |

## 3. Architectural Decision Justified by the Feasibility Gate

Because Tests 1–7 and 10 passed while Tests 8–9 identified the inherent constraints of an `egui` full-canvas WASM bundle (`98.3 MB` binary size, opaque canvas accessibility, and no native apparel POM/BOM/Construction linking), we implemented the **Hybrid Dual-Engine Architecture** behind `IDrawingDocumentService`:

1. **Primary Interactive 2D Apparel CAD Engine (`NativeSvgDrawingAdapter`)**: Renders crisp, accessible, interactive SVG vector geometry, cubic Bézier anchor handles, apparel stitch presets, reusable garment blocks, and bidirectional POM/BOM/Construction callouts directly in the React workspace with `<50 ms` load time.
2. **Live VectorCraft `v0.23.0` WASM Co-Processor Bridge (`syncDrawingDocToVectorCraftWasm`)**: Mounts the verified `vectorcraft-web-0.23.0` WASM engine on demand and synchronizes the active drawing scene graph into the Rust L1/L2 engine via `window.vectorcraft.execute(...)`.
