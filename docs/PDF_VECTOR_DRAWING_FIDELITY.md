# PDF Vector Drawing & Callout Fidelity Specification

## 1. Native PDF Vector Drawing Pipeline (No Blurry Screenshots)

Technical flat illustrations in `SEC-C` (and Cover Page 1 in `split_visual` mode) are rendered as **native mathematical PDF vector operators** inside `pdf-lib` rather than rasterized low-DPI screenshots. This keeps garment silhouettes, topstitch dashed lines, zipper teeth, and construction details razor-sharp at arbitrary zoom (400%+) and 600–1200 DPI laser print.

---

## 2. Dual Source Resolution (`resolveDrawingForPdf`)

A `TechnicalDrawingDoc` can originate either from the interactive Vector Drawing Studio (`vectorObjects[]`) or from imported SVG artwork (`svgPayload` when `vectorObjects[]` is empty). `resolveDrawingForPdf(...)` prioritizes sources truthfully:

1. **Interactive Vector Objects (`rawDrawing.vectorObjects.length > 0`):** Converts native `path`, `rect`, `line`, `circle`, `ellipse`, `polygon`, `polyline`, and `text` objects directly into `PdfVectorPrimitive[]`, preserving stroke width, dash arrays (e.g., topstitch dashed seams), fill/stroke hex colors, and visibility layers.
2. **Imported Raw SVG Payload (`rawDrawing.vectorObjects.length === 0` and `rawDrawing.svgPayload` present):** Invokes `extractRawSvgPayloadPrimitives(rawDrawing.svgPayload)` **before** any generic category placeholder hydration so authentic imported SVG artwork is never overwritten by a default template silhouette.
   - Extracts all standard SVG geometric primitives: `<path>`, `<rect>`, `<line>`, `<circle>`, `<ellipse>`, `<polygon>`, `<polyline>`, and `<text>`.
   - Parses `viewBox` dimensions cleanly to preserve uniform aspect-ratio scaling inside the artboard box.
3. **Starter Hydration Fallback:** Only when both `vectorObjects` and `svgPayload` are absent does the engine fall back to `ensureHydratedDrawingDoc` for starter visualization.

---

## 3. Strict PDF Graphics-State Artboard Clipping

Before emitting any vector primitive for a `drawing_panel`, `renderTechPackPdfDocument` pushes an explicit PDF clipping path bounded strictly inside the `drawing_panel` frame:

```ts
tracked.page.pushOperators(
  pushGraphicsState(),
  moveTo(clipX, clipY),
  lineTo(clipX + clipW, clipY),
  lineTo(clipX + clipW, clipY + clipH),
  lineTo(clipX, clipY + clipH),
  closePath(),
  clip(),
  endPath()
);
// ... draw vector primitives, leader lines, arrowheads, and callout badges ...
tracked.page.pushOperators(popGraphicsState());
```

This guarantees that Bézier curves, wide strokes, or off-artboard imported SVG coordinates can **never** bleed across panel borders or collide with section titles, callout legends, or running footers.

---

## 4. Callout Pins, Arrowhead Barbs & Cross-Module Legend Resolution

Every numbered annotation (`DrawingAnnotation`) linked to a technical drawing renders both visually on the artboard and semantically in the `Callout Legend` table directly beneath the drawing:

- **Leader Geometry:**
  - `straight_arrow`: Direct vector leader segment from anchor pin to target coordinate with mathematically angled vector arrowhead barbs at the target tip.
  - `elbow_arrow`: Horizontal shoulder elbow segment + angled vector leader segment with arrowhead barbs.
  - `dimension_line`: Dual-ended measurement span line with double arrowhead barbs.
- **Numbered Badges:** High-contrast circular badge (`#1`, `#2`, …) with white monospace index centered cleanly over the pin coordinate.
- **Live Spec Resolution:** Each pin resolves its `linkedEntityId` against the frozen snapshot's POMs, BOM entries, or Construction Seams:
  - Valid link -> displays exact resolved specification (e.g., `Chest Width (1/2) (Base: 54.0 cm, Tol: -0.8/+0.8)`).
  - Broken link (deleted target ID) -> displays `[UNRESOLVED / BROKEN LINK: <id>]` and appends a warning to the Cover Page 1 readiness notice without silently dropping the callout.

---

## 5. Unsupported SVG Construct & Security Disclosure

If an imported SVG contains unsupported raster/filter constructs (`<filter>`, `<feGaussianBlur>`, `<image>`, `<mask>`, `<clipPath>`, `<pattern>`, `<use>`) or neutralized unsafe tags (`<script>`, `<!ENTITY>`, `<foreignObject>`, `<iframe>`, `on*` event attributes, `javascript:` URIs):

- Unsafe constructs are stripped unconditionally before parsing.
- Every stripped or unsupported construct is explicitly disclosed in `unsupportedRasterOrFilterConstructs[]`, rendered in the artboard footer note (`Disclosed SVG Construct Fallback: ...`), and recorded in the Cover Page warnings list.
- Every technical flat panel carries the explicit disclaimer: `"Technical flat is an illustrative specification diagram; authoritative dimensions are governed by the POM & Grading table."`
