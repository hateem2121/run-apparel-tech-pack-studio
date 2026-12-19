# Drawing Engine & SVG Security Model

## 1. Threat Model for 2D Vector CAD & SVG Payloads (Prompt 04 Section 13)

SVG is an XML-based document format capable of executing JavaScript, embedding arbitrary HTML via `<foreignObject>`, triggering external network requests (SSRF/tracking beacons), and exhausting memory via XML entity expansion (`<!ENTITY` / XXE) or excessive DOM node counts.

## 2. Multi-Layer Defense (`sanitizeSvgContent` in `src/server/assetStorageService.ts`)

Every SVG imported into `TechnicalDrawingStudio`, compiled by `compileDrawingToSvg`, or uploaded via `/api/v1/projects/:id/assets` is validated and sanitized by `sanitizeSvgContent`:

| Threat Vector | Enforcement Policy | Action |
| --- | --- | --- |
| **XML External Entities (`<!DOCTYPE` / `<!ENTITY`)** | Strict rejection prior to parsing | **REJECT** (`Error: SVG security violation: XML DOCTYPE/ENTITY declarations are forbidden`) |
| **Payload Size Exceeded** | Max `2,097,152` bytes (`2 MB`) | **REJECT** |
| **DOM Node Bomb / Excessive Complexity** | Max `5,000` XML element nodes | **REJECT** |
| **Path Data Bomb / Malformed `<path d="...">`** | Max `65,536` chars per `d` attribute; strict whitelist `/^[MmLlHhVvCcSsQqTtAaZz0-9\s,.\-+eE]*$/` | **REJECT** |
| **Embedded Script Blocks (`<script>`)** | Stripped with audit threat tag `script_element` | **STRIP & AUDIT** |
| **Active/Foreign Containers (`<foreignObject>`, `<iframe>`, `<object>`, `<embed>`, `<applet>`, `<meta>`, `<link>`)** | Stripped with audit threat tag `forbidden_embedded_element` | **STRIP & AUDIT** |
| **Inline Event Handlers (`onload`, `onclick`, `onerror`, `on*`)** | Stripped with audit threat tag `inline_event_handler` | **STRIP & AUDIT** |
| **Executable URI Schemes (`javascript:`, `vbscript:`, `data:text/html`)** | Stripped from `href`, `xlink:href`, and `src` with audit threat tag `unsafe_uri_scheme` | **STRIP & AUDIT** |
| **External Network Beacons (`http://`, `https://`, `//`, `@import`)** | Stripped from `href`, `xlink:href`, `src`, and CSS `url(...)` with audit threat tag `external_resource_reference` | **STRIP & AUDIT** |

## 3. Multi-Tenant & Snapshot Access Boundaries

- **Organization Isolation**: `TechnicalDrawingDoc` records live inside `TechPackProject`, which is strictly scoped to `organizationId` at the SQLite/D1 repository layer (`assertProjectReadAccess` / `assertProjectWriteAccess`).
- **Frozen Submission Snapshots**: When a customer submits a project to RUN APPAREL (`submitProjectToRunApparel`), the entire `TechPackProject` — including all `drawings`, `vectorObjects`, `annotations`, and compiled `svgPayload` — is frozen inside `immutablePayloadJson` with a SHA-256 hash. Subsequent edits by the customer to their working draft never mutate the submitted snapshot inspected by RUN APPAREL staff.
