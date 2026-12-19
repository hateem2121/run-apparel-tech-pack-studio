# Import Reconciliation, Unit Verification & Conflict Resolution (Milestone 7)

## 1. Mandatory Measurement Unit Confirmation Gate

When importing into `measurements_pom`, `buildImportPreviewPlan` enforces an explicit unit confirmation gate:
- If `mappingConfig.sourceMeasurementUnit` is `null` and no `pom_unit` column is mapped, the preview plan sets `unitConfirmed: false` and records a blocking error preventing commit.
- Once the user confirms `cm`, `mm`, or `in`, all incoming numeric measurements and tolerances are normalized into `project.baseMeasurementUnit` using `convertDimensionUnit` (exact integer-scaled fixed-point math at scale `10,000` with `1 inch = 25.4 mm = 2.54 cm`).
- Every converted field diff records `originalExtractedValue`, `originalUnit`, `normalizedValue`, `targetUnit`, and `transformationRule` in its `ImportFieldProvenance`.

## 2. Row-Level Conflict Detection & Verification Protection

For each candidate row, `buildImportPreviewPlan` reconciles incoming values against the current project state:
- **New Entities (`add_new`)**: No matching entity code or name exists in the project.
- **Existing Unverified Entities (`update_existing`)**: Matches an existing entity where all conflicting fields are currently `unverified`.
- **Existing Verified Entities (`keep_existing_skip` by default)**:
  - If an incoming row conflicts with an existing field whose `verificationStatus` is `customer_checked`, `staff_reviewed`, or `factory_approved`, `invalidatesVerifiedData` is set to `true` and `recommendedAction` defaults to `'keep_existing_skip'`.
  - If the user overrides the row action to `'update_existing'`, `commitImportPlanTransactionally` requires `userConfirmedVerificationInvalidation: true`, transitions the overwritten `TraceableNumber` back to `verificationStatus: 'unverified'` (`origin: 'reference_derived'`), and preserves `verificationMeta.invalidatedAt` and `previousStatus` for auditability.
- **Cross-Module Impact Warnings**:
  - Warns when updating a POM affects dependent cross-POM grading formulas (`affectedFormulaPomCodes`) or linked 2D technical drawing callouts (`affectedDrawingAnnotationIds`).
