# RUN APPAREL Tech Pack Studio — Master Product Requirements Contract

## 1. Product Identity & Governing Objective

- **Product Name:** RUN APPAREL Tech Pack Studio
- **Business Entity:** RUN APPAREL (`https://wear-run.com/`)
- **Objective:** A standalone, commercial-grade React + TypeScript system for authoring, validating, revising, submitting, and publishing apparel and sewn-product manufacturing specification documents (Tech Packs).
- **Primary Factory Deliverable:** Configurable, print-ready PDF manufacturing specification document backed by a structured relational/JSON domain model as the single source of truth.
- **Portability & Disaster Recovery Deliverable:** Deterministic, checksum-verified `.runpack.json` native project archives.
- **Version 1 Explicit Exclusions:**
  - No runtime generative AI calls or LLM-interpreted specifications.
  - No 3D garment simulation or CLO-to-GLB runtime dependencies.
  - No public self-registration (invitation-based access only).
  - No paid external SaaS dependencies without explicit approval.

---

## 2. Non-Negotiable Engineering Principles

1. **Structured Data as Single Source of Truth:** Exported PDFs and vector canvases are views/projections of the underlying `TechPackProject` schema (`v1.0.0`), never the primary database.
2. **Zero Invented Manufacturing Values:** Templates and category presets initialize structural Points of Measure (POM), Bill of Materials (BOM), and Construction slots with `origin: 'missing'` and `value: null`. The software never fabricates garment dimensions, grading rules, material weights, testing results, or factory approvals.
3. **Explicit Provenance & Verification Tracking:** Every manufacturing-critical value records its origin (`missing`, `user_supplied`, `calculated`, `reference_derived`, `verified`), verification status (`unverified`, `pending_review`, `verified`, `rejected`), calculation metadata, timestamp, and actor.
4. **Fixed-Point Numerical Precision:** Dimension arithmetic, unit conversions (`cm`, `mm`, `in`), and grading calculations operate on scaled integer micro-units (`10,000` units per `1.0000`) to prevent IEEE-754 floating-point drift.
5. **Server-Side Multi-Tenant Isolation:** Customer organizations are strictly isolated; RUN APPAREL Staff can only access customer projects that have been formally submitted as immutable snapshots.

---

## 3. Users, Roles & Access Control

### 3.1 Customer (`role: 'customer'`)
- Accesses only their own authorized organization workspace (`organizationId`).
- Creates, edits, renames, duplicates, archives, restores, and exports tech pack projects.
- Uses structural category presets and custom sections/fields.
- Submits immutable project revision snapshots to RUN APPAREL Technical Development.
- Views staff review feedback and prepares revised submissions.

### 3.2 RUN APPAREL Staff (`role: 'staff'`)
- Accesses the internal staff workspace (`org_run_apparel_internal`).
- Reviews customer projects formally submitted to RUN APPAREL (`submissions` table).
- Records structured review decisions (`accepted`, `revision_requested`, `comment_only`) and technical notes.
- Cannot read or mutate unsubmitted private customer drafts.

### 3.3 Administrator (`role: 'admin'`)
- Manages workspace governance, invitations, shared templates, and system-wide audit logs (`audit_events`).
- Subject to explicit server-side authorization rules.

---

## 4. Complete Version 1 Functional Scope

1. **Project Management (§5.1):** Create, edit, search, sort, filter, folder/collection organization, tags, favorites, lifecycle states (`draft`, `in_progress`, `submitted`, `reviewed`, `archived`), rename, duplicate, archive/restore, revision snapshots, optimistic concurrency protection (`expectedRevision`), and portable backup/restore.
2. **Dual Editing Experiences (§5.2):**
   - **Guided Mode:** Step-by-step progressive workflow with field guidance and completion indicators.
   - **Professional Mode:** High-density tabular workspace for rapid technical editing.
   - Both modes operate on the identical `TechPackProject` structure without data loss when switching.
3. **Universal 11-Family Product Schema (§5.3):**
   - `tshirts_polos` (T-Shirts & Polos)
   - `jerseys_uniforms` (Sports Jerseys & Team Uniforms)
   - `training_apparel` (Training Apparel)
   - `activewear_compression` (Activewear & Compression Garments)
   - `shorts_trousers_leggings` (Shorts, Trousers & Leggings)
   - `hoodies_sweatshirts` (Hoodies & Sweatshirts)
   - `jackets_outerwear` (Jackets & Technical Outerwear)
   - `caps_headwear` (Caps & Headwear)
   - `bags_packs` (Backpacks, Duffel Bags & Sewn Bags)
   - `sewn_accessories` (Additional Apparel & Sewn Accessories)
   - `custom_category` (User-Defined Custom Product Category + Custom Sections/Fields)
4. **Product & Style Identification (§5.4):** Style code, name, season/collection, customer reference, fit target, country of origin target, and technical summary.
5. **Editable Technical Illustrations (§5.5):** 2D vector technical flats (front, back, detail views), layers, callout leader lines, and stable bidirectional links to POM IDs, BOM IDs, and Construction Operation IDs behind the `IDrawingDocumentService` adapter boundary (evaluating VectorCraft WASM vs SVG Native adapter).
6. **Measurement & Grading Engine (§5.6):** Custom POMs, finished-garment vs body-reference distinction, metric/imperial conversions, configurable size scales, base-size designation, manual/incremental/formula grading, tolerances, and verification status.
7. **Fabric, Materials & BOM (§5.7):** Shell fabrics, linings, ribs, threads, zippers, hardware, elastics, labels, composition provenance, weight/width, unit consumption, and colorway mappings.
8. **Construction & Workmanship (§5.8):** ISO 4915 stitch codes, ISO 4916 seam types, SPI/SPC specifications, seam allowances, edge finishes, and reinforcement notes.
9. **Decoration & Packaging (§5.9):** Print/embroidery placements, dimensions, care labels, hangtags, and regional packaging specs.
10. **Quality & Validation Engine (§5.10):** Deterministic detection of missing critical fields, unit contradictions, incomplete grading, invalid formulas, unlinked/orphaned callouts, BOM gaps, and unverified specs. Warnings never block draft exports.
11. **Deterministic File Import (§5.11):** Planned deterministic import for JPG/PNG/WebP/SVG, PDF, Excel, CSV, and `.runpack.json` archives with explicit field mapping.
12. **Professional PDF Generation (§5.12):** Planned configurable, print-ready factory PDF publisher with draft watermarks where appropriate.
13. **Submission & Staff Review (§5.13):** Immutable revision snapshots submitted by customers and reviewed with versioned feedback by RUN APPAREL Staff.
