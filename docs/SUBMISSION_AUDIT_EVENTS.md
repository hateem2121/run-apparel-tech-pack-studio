# Submission & Review Audit Events (Milestone 9)

**Schema:** `AuditActionSchema` in `src/domain/schemas.ts`  
**Storage:** Append-only `audit_events` table (`SqliteTechPackStore.appendAuditEvent`)

---

## 1. Sixteen Milestone 9 Audit Actions

Every submission commit, state transition, assignment, feedback item, customer response, reviewer verification, withdrawal, archive, and protected PDF/asset download emits a structured audit record with `actor_user_id`, `actor_role`, `organization_id`, `project_id`, `entity_type`, `entity_id`, `summary`, `metadata_json`, and ISO-8601 `created_at`.

| Audit Action | Triggered When | Key Metadata Captured |
| :--- | :--- | :--- |
| `SUBMISSION_CREATED` | Customer commits immutable snapshot | `submissionId`, `sequence`, `submittedRevision`, `snapshotSha256Hex`, `pdfSha256Hex`, `frozenAssetCount`, `supersededIds` |
| `SUBMISSION_SNAPSHOT_FROZEN` | Frozen asset copies & PDF staged and committed | `submissionId`, `frozenAssetIds`, `drawingsSha256Hex` |
| `SUBMISSION_REVIEW_STARTED` | Staff moves submission to `in_technical_review` | `submissionId`, `fromState`, `toState`, `assignedReviewerUserId` |
| `SUBMISSION_REVIEWER_ASSIGNED` | Staff assigns or reassigns reviewer | `submissionId`, `reviewerUserId`, `reviewerName` |
| `SUBMISSION_COMMENT_RECORDED` | Staff records `comment_only` append-only decision | `submissionId`, `decisionId`, `rationale` |
| `SUBMISSION_REVISION_REQUESTED` | Staff records `revision_requested` decision | `submissionId`, `decisionId`, `fromState`, `toState`, `rationale` |
| `SUBMISSION_STAFF_ACCEPTED` | Staff records `staff_accepted` decision | `submissionId`, `decisionId`, `factoryApprovalStatus: 'not_factory_approved'` |
| `SUBMISSION_FEEDBACK_CREATED` | Staff pins structured or drawing-linked feedback | `submissionId`, `feedbackId`, `category`, `priority`, `targetSection`, `targetEntityId` |
| `SUBMISSION_FEEDBACK_RESPONDED` | Customer posts response & self-reported status | `submissionId`, `feedbackId`, `customerResolutionStatus` |
| `SUBMISSION_FEEDBACK_VERIFIED` | Staff verifies feedback resolved or still open | `submissionId`, `feedbackId`, `reviewerVerificationStatus` |
| `SUBMISSION_WITHDRAWN` | Customer or admin withdraws active submission | `submissionId`, `withdrawalReason`, `retentionState` |
| `SUBMISSION_SUPERSEDED` | New customer submission supersedes prior round | `submissionId`, `supersededBySubmissionId` |
| `SUBMISSION_ARCHIVED` | Admin archives a terminal submission | `submissionId`, `fromState`, `archiveReason` |
| `SUBMISSION_PDF_DOWNLOADED` | Authorized download of Original Submitted PDF | `submissionId`, `sha256Hex`, `verified: true` |
| `SUBMISSION_REVIEW_SUMMARY_PDF_GENERATED` | Authorized download of separate Review Summary PDF | `submissionId`, `pageCount`, `sha256Hex` |
| `SUBMISSION_FROZEN_ASSET_DOWNLOADED` | Authorized download of a frozen shared attachment | `submissionId`, `frozenAssetId`, `sha256Hex` |

---

## 2. Immutability & Visibility

Audit rows are append-only via `INSERT INTO audit_events`; no update or delete endpoint exists for audit records. Audit reads remain tenant-scoped (`customer` sees own org only; `staff`/`admin` see authorized review/system audit records).
