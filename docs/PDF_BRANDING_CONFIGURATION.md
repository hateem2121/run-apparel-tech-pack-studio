# PDF Branding, White-Label & Running Chrome Configuration

## 1. Supported Branding Modes (`brandingMode`)

`PdfDocumentConfiguration.brandingMode` controls how header identity, subtitles, and logos appear across every generated PDF page:

| Branding Mode | Running Header Left Title | Running Header Subtitle | Intended Use |
|---|---|---|---|
| `run_apparel_default` | `RUN APPAREL - MANUFACTURING SPECIFICATION DOSSIER` | `RUN APPAREL Technical Development & Factory Publishing System` | Standard RUN APPAREL factory & development packets |
| `co_branded` | `RUN APPAREL x <CUSTOMER / BRAND NAME>` | `Co-Branded Manufacturing Specification · Style <CODE>` | Joint client + RUN APPAREL factory production packages |
| `customer_primary` | `<CUSTOMER / BRAND NAME> — TECHNICAL SPECIFICATION` | `Prepared via RUN APPAREL Tech Pack Studio · Style <CODE>` | Customer-primary buyer & supplier packets |
| `neutral_factory` | `MANUFACTURING TECHNICAL SPECIFICATION PACKET` | `Neutral Factory Production Dossier · Style <CODE>` | Blind/neutral vendor factory packs without studio branding |

---

## 2. Authorized Customer Brand Logo Embedding (`customerLogoAssetId`)

Brands can attach an uploaded PNG or JPEG logo from the project's authorized asset vault directly onto Cover Page 1 (`SEC-A`):

- **Allowed Formats:** Strict server-side allowlist of `image/png` and `image/jpeg` (validated by magic bytes and stored MIME type in `project_assets`). Unsupported formats (e.g., SVG/WebP/PDF) or malformed bytes fail safely without crashing PDF export.
- **Aspect-Ratio Preserving Placement:** `renderTechPackPdfDocument` embeds the raster image via `pdfDoc.embedPng` / `pdfDoc.embedJpg` and scales proportionally inside a clean top-right / cover banner bounding box (`maxWidth = 110 pt`, `maxHeight = 36 pt`) so logos never distort or overlap text.
- **Strict Tenant & Snapshot Authorization Boundary:**
  - Before `SqliteTechPackStore.publishProjectTechPackPdf` loads logo bytes from the R2 storage driver (`activeR2.get(r2Key)`), it verifies `project_assets.project_id === project.id` AND `project_assets.organization_id === project.organizationId`.
  - Cross-tenant logo asset IDs belonging to another customer organization are **strictly rejected (`AuthorizationError`, HTTP 403)**.
  - External `staff` actors exporting a customer's `submitted_snapshot` may only embed logo assets explicitly marked `is_submission_shared = 1`; unshared private customer draft assets are strictly blocked.

---

## 3. Running Header, Footer & Watermark Controls

All running page chrome is configurable per project or per saved workspace preset:

- **Header Field Toggles:**
  - `includeStyleCodeInHeader` (`STYLE: <styleCode>`)
  - `includeRevisionInHeader` (`REV: <revisionLabel> (#<revisionNumber>)`)
  - `includeStatusInHeader` (`STATUS: <statusBadge>`)
- **Footer Field Toggles:**
  - `includeConfidentialityFooter` (`CONFIDENTIAL MANUFACTURING SPECIFICATION — DO NOT DISTRIBUTE WITHOUT AUTHORIZATION`)
  - `customFooterText` (optional custom factory/season footer note, sanitized for WinAnsi and width-clamped so it never collides with `Page X of Y`)
  - `includeTimestampInFooter` (`Exported: YYYY-MM-DD HH:MM:SS UTC · Engine: run-pdf-publisher-1.0.0`)
  - `includePageNumbers` (`Page X of Y` right-aligned on every page)
- **Non-Approved Watermark (`includeDraftWatermark`):**
  - Enabled by default (`true`).
  - Automatically suppresses itself ONLY when the export source is an authoritative `Approved Snapshot` (`isDraftOrUnapproved === false`).
  - Displays diagonal `DRAFT — NOT FACTORY APPROVED` (or `DRAFT (<STATUS>) — NOT FACTORY APPROVED`) on all working drafts, saved revisions, pending submissions, and revision-requested snapshots.
