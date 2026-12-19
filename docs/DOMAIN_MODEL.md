# Domain Model & Verification Provenance Specification (Milestone 5)

## 1. Core Aggregate: `TechPackProject` (`schemaVersion: 2`)

`TechPackProject` (`src/domain/schemas.ts`) is the canonical, versioned specification aggregate representing an apparel, headwear, or softgoods/pack product package:
- **Identity & Structure (`StyleMetadata`)**: `styleCode`, `styleName`, `seasonOrCollection`, `customerReference`, `categoryId`, `subCategory`, `productLine`, `intendedUse`, `targetGenderOrFit`, `constructionClassification`, `garmentComplexity`, `targetMarketRegions`, `countryOfOriginTarget`, `sampleStage`.
- **Size System & Points of Measure (`SizeSystem`, `PointOfMeasure[]`)**: 5 `DimensionType` classifications (`finished_garment`, `body_reference`, `component_measurement`, `packaging_accessory`, `visual_drawing_reference`) and 5 `GradingMethod` modes (`manual`, `incremental`, `asymmetric_per_size`, `formula`, `not_applicable`) with per-cell `isManualOverride` locks.
- **Material Specification Library (`MaterialSpec[]`)**: Reusable textile/trim specs with `fiberComposition[]` percentage validation (`100.0%`).
- **Bill of Materials (`BomItem[]`)**: 16 component categories, `materialSpecId` links, per-size consumption overrides, per-colorway mappings, and waste-adjusted gross calculations.
- **Construction Operations (`ConstructionOperation[]`)**: Ordered sequence numbers, `ISO 4915:1991` stitch references, `ISO 4916:1991` seam codes, SPI/SPC stitch density, seam allowances (`mm`), quality checkpoints, and linked BOM/POM/Drawing IDs.
- **Colorways & Variants (`ColorwayVariant[]`)**: Screen preview vs. physical standard distinction (`colorStandardType`) and dependency-guarded deletion (`checkColorwayDeletionDependencies`).
- **Artwork & Decoration (`DecorationSpec[]`)**: Placement coordinates, curing/pressing parameters, and `isVisualPositionOnly` distinction.
- **Labeling, ISO 3758:2023 Care & Packaging (`LabelPackagingSpec[]`, `PackagingConfiguration`)**: Structured 5-symbol ISO 3758 care sequence and configurable folding/polybag/carton rules.
- **Quality & Testing Requirements (`QualityTestRequirement[]`)**: 7 requirement states (`draft`, `unspecified`, `user_entered`, `verified_lab_result`, `approved_production_standard`, `failed`, `waived`) and standard references including `ISO 13935-2:2026`.
- **Technical Drawings (`TechnicalDrawing[]`)**: 2D vector CAD shapes, layers, and bidirectional callout links.
- **Custom Sections (`CustomSection[]`)**: 10 custom field types (`text`, `long_text`, `number`, `unit_value`, `boolean`, `select`, `multi_select`, `date`, `table`, `entity_ref`) with `.passthrough()` preservation of custom properties.


---

## Milestone 6 Addendum: Template Blueprints, Component Blocks & Source Provenance

- **`ProductTemplateBlueprint` (`src/domain/templateSchemas.ts`)**: Versioned product blueprint entity with 10-family taxonomy (`TemplateProductFamilyId`), 12-section applicability matrix (`sectionApplicability`), default/compatible component blocks, POM definition IDs, material/BOM/construction/decoration/label/quality slots, procedural 2D drawing provenance, and 5-pillar quality status (`TemplateQualityStatus`).
- **`ReusableComponentBlock` (`src/domain/templateComponentsAndPoms.ts`)**: Composable sub-assemblies (`necklines_collars`, `sleeves_armholes`, `closures`, `pockets`, `waistbands_hems`, `bags_accessories_hardware`) with `requiresComponents` and `mutuallyExclusiveWith` rules.
- **`TechPackProject.sourceTemplate` (`src/domain/schemas.ts`)**: Records immutable source-template provenance (`templateId`, `templateName`, `templateVersion`, `templateVersionLabel`, `includedComponentBlockIds`, and `migrationHistory`).
- **`MaterialSpec.compositionMarkedComplete` (`src/domain/schemas.ts`)**: Distinguishes intentional partial fiber-composition drafts (`incomplete_partial_draft` warning) from compositions explicitly marked complete (`invalid_marked_complete_total` blocking error if outside $100\% \pm 0.05\%$).


## Milestone 7: Import Provenance & Reconciliation Domain Models

- **`ImportFieldProvenance` (`src/domain/schemas.ts`)**:
  - Attached via `importProvenance` on `TraceableNumber` and `TraceableString` to record `sourceAssetId`, `fileName`, `mimeFormat`, `fileSha256Hex`, `importedBy`, `importedAt`, `importOperationId`, `sourceWorksheet`, `sourceCellOrRange`, `pdfPageNumber`, `ocrConfidence`, `originalExtractedValue`, `normalizedValue`, `originalUnit`, `targetUnit`, `transformationRule`, and `userVerificationDecision`.
- **`ParsedImportDocument`, `ImportMappingConfiguration`, `ImportPreviewPlan`, `ImportCommitRequest`, `ImportHistoryJobRecord` (`src/domain/importSchemas.ts`)**:
  - Zod-validated schemas governing every stage of document extraction, column mapping, unit conversion, conflict resolution, and commit history.

---

## Milestone 8: PDF Publishing, Snapshot Authority & Export Audit Domain Models

- **`PdfDocumentConfiguration`, `SavedPdfLayoutPresetRecord`, `PdfExportAuditRecord`, `PdfPublishRequest` (`src/domain/pdfPublishingSchemas.ts`)**:
  - Governs all 8 built-in layout presets (`BUILT_IN_PDF_PRESETS`, default `compact_sample_room`), custom workspace presets, paper size (`A4` | `LETTER`), orientation strategy (`portrait` | `landscape` | `mixed_auto_landscape_matrices`), table density (`compact` | `standard` | `comfortable`), cover layout style (`dossier_grid` | `minimal_technical` | `split_visual`), technical drawing view filters (`front` | `back` | `side` | `detail` | `interior`), branding modes (`run_apparel_default` | `co_branded` | `customer_primary` | `neutral_factory`), authorized `customerLogoAssetId`, running header/footer field toggles, and optional `customDocumentNotes`.
- **`CapturedExportSourceSnapshot`, `PdfDocumentLayoutModel`, `ResolvedPdfTechnicalDrawing`, `PdfStructuralVerificationReport` (`src/domain/pdfPublishingEngine.ts`)**:
  - Pure intermediate domain model separating frozen snapshot resolution, authoritative document status (`Draft`, `Saved Revision`, `Submitted for Review`, `Revision Requested`, `Approved Snapshot`), warning disclosure, and vector primitive extraction from `pdf-lib` binary stream serialization.



---

## Milestone 9: Submission Snapshots, Review Decisions, Structured Feedback & Notifications Domain Models

- **`SubmissionState`, `FactoryApprovalStatus`, `ReviewDecisionType`, `FeedbackCategory`, `FeedbackPriority`, `CustomerFeedbackResolutionStatus`, `ReviewerFeedbackVerificationStatus` (`src/domain/submissionWorkflowSchemas.ts`)**:
  - Strict separation of workflow review state (`staff_accepted`) from `factoryApprovalStatus` (`not_factory_approved` by default; never auto-upgraded on staff acceptance).
  - Ten technical feedback categories linked to stable manufacturing entity identifiers (`pom`, `bom`, `construction`, `material`, `artwork`, `drawing_view`, etc.) and optional non-destructive 2D drawing overlay coordinates (`drawingX`, `drawingY`).
- **`EnrichedSubmissionSummary`, `SubmissionFrozenAsset`, `SubmissionReviewDecisionRecord`, `StructuredFeedbackItemRecord`, `FeedbackResponseRecord`, `WorkflowNotificationRecord` (`src/domain/submissionWorkflowSchemas.ts`)**:
  - Full Zod-validated contracts for immutable submission metadata, frozen shared attachments, append-only decision history, separate customer-response vs. reviewer-verification states, and tenant-isolated workflow notifications.
- **`SubmissionComparisonReport`, `SubmissionDomainDiffEntry`, `FeedbackTargetFreshnessResult` (`src/domain/submissionComparisonEngine.ts`)**:
  - Deterministic 14-domain non-AI diff report with explicit `added`/`removed`/`modified` classification, unit-mismatch detection, unchanged-resubmission warning, side-by-side historical 2D drawing metadata, and working-draft stale/broken link detection.

## Production readiness additions (29 November 2026)

All optional, so packs saved earlier open unchanged:

- `TechPackProject.sampleRounds`, `compliance` (target markets, garment weights, production orders, label and safety data, passport identifiers), `factoryComments`, `sharedWithFactoryOrganizationIds` (staff only), `threeDLinks`.
- `MaterialSpec.compliance` (chemical status, tests, certificates, fibre sourcing, supply chain) and `MaterialSpec.threeDMaterial` (U3M data).
- `ColorwayVariant.colourTolerance` and `labDips`.
- `PdfDocumentConfiguration.showSupplierNames` (unset: decided per pack owner).
- Costing lives in `project_costings`, never in the pack payload, revisions, snapshots or files.
- `WorkspaceRole` gains `factory`.

