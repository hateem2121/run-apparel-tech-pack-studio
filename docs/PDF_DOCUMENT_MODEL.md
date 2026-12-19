# PDF Document Model & Authoritative Snapshot Schema

## 1. Point-in-Time Snapshot Capture (`CapturedExportSourceSnapshot`)

Before layout construction begins, `captureConsistentExportSource(...)` freezes an immutable, deep-cloned snapshot of the source project and resolves its authoritative manufacturing status:

```ts
export interface CapturedExportSourceSnapshot {
  sourceType: 'live_draft' | 'revision_snapshot' | 'submitted_snapshot';
  sourceReferenceId: string | null;
  project: TechPackProject;
  revisions: ProjectRevisionRecord[];
  submissions: SubmissionSnapshotRecord[];
  documentStatusLabel: PdfDocumentStatusLabel;
  documentStatusBadge: string;
  documentStatusDetail: string;
  isDraftOrUnapproved: boolean;
  exportedAtUtc: string;
}
```

### Authoritative Document Status Mapping (`computeAuthoritativeDocumentStatus`)

The PDF publisher **never** invents approval claims. Status is computed deterministically from the selected source snapshot and submission review records:

| Condition | `documentStatusLabel` | `documentStatusBadge` | `isDraftOrUnapproved` | Watermark Applied (if enabled) |
|---|---|---|---|---|
| `submitted_snapshot` with `reviewStatus === 'accepted'` | `Approved Snapshot` | `APPROVED` | `false` | None |
| `submitted_snapshot` with `reviewStatus === 'revision_requested'` | `Revision Requested` | `REV REQUESTED` | `true` | `DRAFT (REVISION REQUESTED) — NOT FACTORY APPROVED` |
| `submitted_snapshot` with `reviewStatus === 'submitted'` or `under_review` | `Submitted for Review` | `SUBMITTED` | `true` | `DRAFT (SUBMITTED FOR REVIEW) — NOT FACTORY APPROVED` |
| `revision_snapshot` (historical saved revision) | `Saved Revision` | `SAVED REV` | `true` | `DRAFT (SAVED REVISION) — NOT FACTORY APPROVED` |
| `live_draft` (working project state) | `Draft` | `DRAFT` | `true` | `DRAFT — NOT FACTORY APPROVED` |

---

## 2. Typed Document Layout Model (`PdfDocumentLayoutModel`)

`buildTypedDocumentLayoutModel(snapshot, config, actorDisplayName)` constructs a pure, serializable intermediate representation consumed by `renderTechPackPdfDocument(...)`:

- **Document Metadata:** `documentTitle`, `fileName`, `styleCode`, `styleName`, `revisionSummary`, `brandingHeaderTitle`, `brandingSubtitle`, `watermarkText`, `exportedAtUtc`, `actorDisplayName`.
- **Section Applicability Evaluations (`sectionEvaluations`):** Records why every canonical section (`SEC-A` through `SEC-M`) was `included`, `omitted_empty`, `omitted_not_applicable_category`, or `disabled_by_user`.
- **Logical Sections (`sections: PdfLogicalSectionModel[]`):** Ordered list of sections to render, each declaring:
  - `sectionId`, `sectionCode`, `title`, `subtitle`
  - `preferredOrientation: 'portrait' | 'landscape'`
  - `startsOnNewPage: boolean`
  - `blocks: PdfSectionContentBlock[]` (`key_value_grid` | `warning_callout` | `drawing_panel` | `table`)
- **Truthful Warning & Discrepancy Registry:**
  - `warnings: PdfPublishWarningItem[]` (from `validateTechPackProject`, unverified POM checks, missing tolerances/compositions, broken callout links)
  - `brokenCalloutLinks: string[]` (annotations referencing deleted or non-existent POM/BOM/Seam IDs)
  - `unverifiedPomCount`, `missingValueCount`

---

## 3. Canonical 13-Section Taxonomy

| Section ID | Code | Default Title | Default Orientation (Mixed Mode) |
|---|---|---|---|
| `cover_identification` | `SEC-A` | Cover & Style Identification | Portrait |
| `product_overview_fit` | `SEC-B` | Product Overview, Fit & Size Architecture | Portrait |
| `technical_drawings` | `SEC-C` | Technical Flat Drawings & Callout Legends | Portrait |
| `measurements_pom` | `SEC-D` | Points of Measure (POM) & Tolerance Specification | Auto-Landscape if wide / Portrait |
| `grading_matrix` | `SEC-E` | Multi-Size Grading Specifications | Auto-Landscape (`>= 4` sizes) |
| `materials_bom` | `SEC-F` | Bill of Materials (BOM) & Consumption Schedule | Auto-Landscape (`>= 4` colorways) |
| `colorways_trim_mapping` | `SEC-G` | Colorways & Component Color Mapping | Auto-Landscape (`>= 4` colorways) |
| `construction_seams` | `SEC-H` | Construction, Stitch Classes & Seam Standards | Portrait |
| `artwork_decoration` | `SEC-I` | Artwork, Print, Embroidery & Decoration Specs | Portrait |
| `labels_packaging` | `SEC-J` | Labels, Hangtags, Care & Packaging Standards | Portrait |
| `quality_inspection` | `SEC-K` | Quality Assurance, Testing & AQL Inspection | Portrait |
| `revision_approval_history` | `SEC-L` | Revision History, Provenance & Submission Log | Portrait |
| `custom_notes_sections` | `SEC-M` | Custom Specification Sections & Document Notes | Portrait |

---

## 4. Category-Aware Applicability (`evaluateCategoryAwareSections`)

Sections adapt cleanly across all 10 product families without polluting headwear or bags with irrelevant garment tables:
- Empty optional sections (such as `artwork_decoration`, `custom_notes_sections`, or `grading_matrix` on a single-size `OSFA` cap/backpack when no grading rows exist) are evaluated cleanly and omitted unless `forceIncludeIfEmpty: true` is toggled in the Section Manager.
- Core identity, overview, drawings, BOM, construction, and quality sections always reflect product-family-specific metadata (e.g., `OSFA` carry specs for bags, crown/visor POMs for caps, compression/stretch notes for activewear).
