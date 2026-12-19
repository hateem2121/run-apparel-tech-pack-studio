# PDF Measurement, Grading & Data Fidelity Specification

## 1. Authoritative Single Source of Truth

The PDF publishing engine **never** recomputes independent business logic or invents garment numbers. Every measurement, tolerance, and graded size value rendered in `SEC-D` (POM Specification) and `SEC-E` (Multi-Size Grading Matrix) reads directly from the verified fixed-point measurement engine (`src/domain/measurementEngine.ts`) operating on the frozen `CapturedExportSourceSnapshot`.

---

## 2. Truthful Handling of Missing, Unverified & Imported Values

| Value State in Project | PDF Representation | Rationale |
|---|---|---|
| Numeric value present (`value: 54.0`) | Exact formatted number (`54.0`) | Preserves exact precision entered/verified |
| Missing numeric value (`value: null`) | Explicit `—` (rendered as `-` in WinAnsi) | **Never** converted to `0` or `0.0` (which would cause catastrophic pattern errors) |
| Missing tolerance bounds (`minus: null, plus: null`) | `--/+--` | Explicitly signals unspecified QC tolerance rather than `0.0` |
| Imperial Base Unit (`unit === 'IN'`) | Decimal inches + nearest `1/16"` fraction (e.g., `21.25 (21 1/4")`) via `formatImperialFractionDisplay` | Factory patternmakers working in US imperial units can read fractional tape measures while the authoritative decimal remains intact and unmutated |
| Manual Graded Size Override | Value suffixed with `[M]` flag | Alerts patternmakers that the size deviates from the incremental/formula grading rule |
| Base Sample Size Column | Column header explicitly labeled `<SIZE> [BASE]` | Unambiguously anchors pattern drafting to the base sample size |

---

## 3. Data Provenance & Verification Badges (`formatVerificationBadge`)

Every traceable measurement and key specification discloses its origin and verification status transparently:

- `[VERIFIED]` — Explicitly reviewed and verified by an authorized technical designer/staff member.
- `[USER]` — Directly authored by the user in the workspace.
- `[IMPORTED / UNVERIFIED]` — Extracted via Milestone 7 Document Import / OCR and not yet manually verified.
- `[TEMPLATE PLACEHOLDER]` — Structural starter slot from a blueprint awaiting user values.
- `[MISSING]` — Required value has not been entered.

---

## 4. Warning-Based Draft Policy & Readiness Disclosure

Incomplete specifications are **never blocked** from Draft PDF export. Instead:

1. `buildTypedDocumentLayoutModel` runs `validateTechPackProject(project)` and `inspectCrossModuleRelationships(project)`.
2. Open **Items to review** in the factory file studio to read the full warning list. When the cover summary is included, **Readiness and missing details** prints up to 14 notices and gives the total if there are more. The summary can continue across cover pages.
3. Non-approved snapshots carry a non-misleading status (`Draft`, `Saved Revision`, `Submitted for Review`, `Revision Requested`) and diagonal `DRAFT — NOT FACTORY APPROVED` watermark so an incomplete draft can never be mistaken for an approved bulk production release.

---

## 5. Multi-Category Measurement Adaptation

Verified across all 6 core product archetypes:
- **Apparel Tops & Jerseys (`CM`/`IN`, 6 sizes `XS–XXL`):** Full horizontal graded matrices with auto-landscape orientation.
- **Compression / Leggings (`CM`, 6 sizes, negative-ease stretch specs):** Preserves stretch/recovery instructions and waist/inseam grading increments.
- **Outerwear (`CM`, 6 sizes, 14+ POMs):** Preserves hood, storm flap, sleeve opening, and hem tolerances.
- **Headwear (`OSFA` Structured 6-Panel Cap):** Cleanly renders crown height, inside sweatband circumference, visor length/width, and snapback range without fabricating multi-size grading columns.
- **Bags & Carrying Accessories (`OSFA` Commuter Tech Backpack):** Cleanly renders exterior height/width/depth, laptop sleeve compartment dimensions, and strap drop specs.
