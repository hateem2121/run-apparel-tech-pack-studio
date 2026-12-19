# SVG & Raster Image Import Architecture (Milestone 7)

## 1. SVG Vector Technical Drawing Import (`parseSvgForImport`)

Uploaded `.svg` files (`image/svg+xml`) undergo a two-phase security and vector extraction pipeline in `src/domain/importEngine.ts`:

1. **Deep Security Sanitization (`sanitizeSvgContent`)**:
   - Rejects XML External Entity (`<!DOCTYPE`, `<!ENTITY`) declarations outright.
   - Strips `<script>`, `<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, inline `on*` event attributes, and `javascript:` / `vbscript:` / `data:text/html` URIs.
   - Records every stripped threat in `ExtractedSvgSummary.strippedSecurityThreats`.
2. **Editable Vector Shape & Callout Extraction**:
   - `<path>` elements with `d="..."` are converted into editable `DrawingVectorObject` (`kind: 'path'`) on the `lyr_silhouette` layer.
   - `<rect>`, `<circle>`, `<ellipse>` elements are converted into editable `rect` and `ellipse` vector objects on `lyr_silhouette`.
   - `<line>` elements are converted into editable `line` vector objects on `lyr_seams`.
   - `<text>` nodes are converted into editable `text` vector objects on `lyr_callouts` and candidate `DrawingAnnotation` callout pins (`callout_pom` when matching `POM-*`, otherwise `text_note`).
3. **Unsupported Construct Disclosure & Reference-Layer Fallback**:
   - Complex SVG constructs (`<filter>`, `<mask>`, `<pattern>`, `<clipPath>`, `<linearGradient>`, `<radialGradient>`) are detected and listed in `svgSummary.unsupportedConstructs` with an explicit user warning while preserving the sanitized SVG payload in the drawing's visual reference layer.

## 2. Raster Image Ingestion (`.png`, `.jpg`, `.jpeg`, `.webp`)

- Magic-byte signatures (`89 50 4E 47`, `FF D8 FF`, `RIFF....WEBP`) and pixel dimension bounds (`<= 12,000 x 12,000 px`) are verified before storage.
- Raster images can be attached as reference sketches, sample photographs, artwork placements, or label/packaging visuals (`ProjectAssetCategory = 'reference_image'`).
- Users may optionally run Conventional Non-AI OCR on raster images containing printed specification tables or measurement charts.
- **Strict Non-Fabrication Rule**: Product photographs without printed specification text never produce invented garment measurements.
