# Review Decision Semantics & Approval Boundaries (Milestone 9)

**Modules:** `src/domain/submissionStateMachine.ts`, `src/domain/pdfPublishingEngine.ts`, `src/server/submissionWorkflowService.ts`

---

## 1. Strict Separation: `Staff Accepted` vs. `Factory Approved`

Milestone 9 enforces an explicit, non-negotiable boundary across the database, backend API, PDF generator, and frontend UI:

- **`Staff Accepted` (`submission_state = 'staff_accepted'`)**:
  - Means an authorized RUN APPAREL Technical Staff member (or Admin) has reviewed the submitted digital specification snapshot and accepted it for the RUN APPAREL technical review stage.
  - Does **NOT** imply physical sample sign-off, production fit approval, mill lab certification, or bulk factory manufacturing approval.
- **`Factory Approved` (`factory_approval_status`)**:
  - Tracked in a completely separate database column (`submission_records_meta.factory_approval_status`), initialized strictly to `'not_factory_approved'` on every submission.
  - Recording `staff_accepted` **never** mutates `factory_approval_status`.
  - No UI control or API endpoint in Milestone 9 allows granting `factory_approved` without an explicit, separately authorized and evidence-backed production approval workflow (not yet enabled in Version 1).

---

## 2. Supported Review Decisions (Append-Only History)

Every review decision is inserted as an immutable row in `submission_review_decisions` (never overwritten in place):

| Decision | Allowed In | Resulting State | Rationale Required | Audit Action |
| :--- | :--- | :--- | :--- | :--- |
| `comment_only` | `in_technical_review` | Unchanged (`in_technical_review`) | Yes | `SUBMISSION_COMMENT_RECORDED` |
| `revision_requested` | `in_technical_review` | `revision_requested` | Yes | `SUBMISSION_REVISION_REQUESTED` |
| `staff_accepted` | `in_technical_review` | `staff_accepted` | Yes | `SUBMISSION_STAFF_ACCEPTED` |

Each decision row records:
- `id`, `submission_id`, `decision`, `from_state`, `to_state`
- `reviewer_user_id`, `reviewer_name`, `reviewer_role`
- `rationale`
- `associated_feedback_ids_json`
- `factory_approval_disclaimer` (always explicitly states Staff Acceptance ≠ Factory Approval)
- `created_at`

---

## 3. Truthful PDF Watermarks & Status Labels

In `src/domain/pdfPublishingEngine.ts`:
- `draft_not_submitted` -> Status: `Draft`, Watermark: `DRAFT — NOT APPROVED FOR PRODUCTION` (`isDraftOrUnapproved: true`).
- `submitted_awaiting_review` / `in_technical_review` -> Status: `In Review`, Watermark: `SUBMITTED FOR REVIEW — NOT FACTORY APPROVED` (`isDraftOrUnapproved: true`).
- `revision_requested` -> Status: `Revision Requested`, Watermark: `REVISION REQUESTED — NOT APPROVED FOR PRODUCTION` (`isDraftOrUnapproved: true`).
- `staff_accepted` (with `factoryApprovalStatus !== 'factory_approved'`) -> Status: `Staff Accepted`, Watermark: `STAFF ACCEPTED — NOT FACTORY APPROVED` (`isDraftOrUnapproved: true`).
- Only an explicit `factoryApprovalStatus === 'factory_approved'` with documented evidence can suppress the unapproved production watermark (and Milestone 9 never sets `factory_approved`).

Legacy Milestone 1–8 `approve` terminology that conflated staff review with factory approval has been removed from PDF status resolution and replaced with explicit `Staff Accepted` vs. `Factory Approved` semantics.
