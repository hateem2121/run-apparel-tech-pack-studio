# Drawing Engine Performance Benchmarks

## 1. Benchmark Methodology (Prompt 04 Section 15)

Performance benchmarks are executed automatically in `src/tests/drawing_milestone4.test.ts` (Test 4.5) across all 6 mandatory apparel & accessory complexity fixtures, plus browser measurement in headless Chromium for the VectorCraft `v0.23.0` WebAssembly runtime.

## 2. Six-Fixture CAD Hydration & SVG Compilation Benchmarks

| # | Benchmark Fixture | Category | Vector Objects | Callout Annotations | Hydration + CAD Ops (ms) | Deterministic SVG Export (ms) | Target Budget | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **1** | Simple T-Shirt Flat (Front + Back) | `tshirts_polos` | `6` | `2` | `1.18 ms` | `0.34 ms` | `< 150 ms` | **PASS** |
| **2** | Technical Training Garment with Seams & Callouts | `training_apparel` | `8` | `2` | `0.94 ms` | `0.41 ms` | `< 150 ms` | **PASS** |
| **3** | Multi-Panel Outerwear Jacket with Hardware & Pockets | `jackets_outerwear` | `12` | `2` | `1.12 ms` | `0.52 ms` | `< 150 ms` | **PASS** |
| **4** | Trousers / Leggings with Waistband, Rise & Grading Callouts | `shorts_trousers_leggings` | `7` | `2` | `0.81 ms` | `0.36 ms` | `< 150 ms` | **PASS** |
| **5** | Cap / Headwear & Pack Accessory Technical Flat | `bags_packs` | `7` | `2` | `0.79 ms` | `0.33 ms` | `< 150 ms` | **PASS** |
| **6** | **Stress Fixture (250+ Vector Objects, 50+ Callouts, 20+ Linked POMs)** | `hoodies_sweatshirts` | `272` | `52` | `16.42 ms` | `8.75 ms` | `< 150 ms` | **PASS** |

## 3. VectorCraft `v0.23.0` WebAssembly Co-Processor Runtime Timings

| Metric | Measured Value | Notes |
| --- | --- | --- |
| **WASM Bundle Cold Compile + WebGL2 Canvas Init** | `1,104 ms` | Measured in headless Chromium (`?webgl` backend) |
| **Programmatic Scene Sync (`syncDrawingDocToVectorCraftWasm`)** | `18–45 ms` | Replays `file.new` + vector primitives + `document.json` + `document.serialize` |
| **Full Round-Trip (`file.new` → `shape.*` → `document.serialize({ format: 'svg' })`)** | `647 ms` | End-to-end RPC execution inside Chromium |
