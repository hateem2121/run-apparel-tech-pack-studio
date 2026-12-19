# Submission Workflow State Machine (Milestone 9)

**Module:** `src/domain/submissionStateMachine.ts`  
**Version:** `1.0.0`

---

## 1. Supported Workflow States

| State Key | Display Label | Queue Behavior | Meaning |
| :--- | :--- | :--- | :--- |
| `draft_not_submitted` | Draft (Not Submitted) | Excluded from staff queue | Private customer working project; never visible to RUN APPAREL staff. |
| `submitted_awaiting_review` | Submitted — Awaiting Review | Active Queue (Tier 1 Resubmission / Tier 2 New) | Immutable customer snapshot committed and queued for technical review. |
| `in_technical_review` | In Technical Review | Active Queue (Tier 3) | Assigned RUN APPAREL reviewer is actively inspecting snapshot specifications. |
| `revision_requested` | Revision Requested | Active Queue (Tier 4) | Reviewer recorded required corrections; customer must revise working draft and submit a new snapshot. |
| `staff_accepted` | Staff Accepted | Historical / Completed (Tier 5) | RUN APPAREL technical review stage accepted. **Does NOT mean Factory Approved.** |
| `withdrawn` | Withdrawn | Historical / Completed (Tier 5) | Customer withdrew an unaccepted submission; snapshot and audit history remain retained. |
| `superseded` | Superseded | Historical / Completed (Tier 5) | Automatically applied to an older active submission when the customer commits a newer revision snapshot. |
| `archived` | Archived | Historical / Completed (Tier 5) | Admin-only archival retention state; immutable record remains auditable. |

---

## 2. Explicit Transition Table & Actor Authorization

All state changes are validated server-side by `validateSubmissionTransition(...)`. Unlisted transitions return HTTP `409 Conflict` (`INVALID_WORKFLOW_TRANSITION`).

| From State | To State | Allowed Roles | Rationale Required | Side Effects |
| :--- | :--- | :--- | :--- | :--- |
| `submitted_awaiting_review` | `in_technical_review` | `staff`, `admin` | No | Assigns reviewer (if unassigned), increments `state_version`, notifies customer. |
| `submitted_awaiting_review` | `withdrawn` | `customer` (owner org), `admin` | Yes | Records `withdrawn_at`, `withdrawn_by_user_id`, `withdrawal_reason`; preserves immutable snapshot & audit log. |
| `submitted_awaiting_review` | `superseded` | System (on customer resubmission) | Auto | Sets `superseded_by_submission_id` pointing to newer submission. |
| `in_technical_review` | `revision_requested` | `staff`, `admin` | Yes | Records append-only decision, increments `state_version`, notifies customer org. |
| `in_technical_review` | `staff_accepted` | `staff`, `admin` | Yes | Records append-only decision; keeps `factory_approval_status = 'not_factory_approved'`; notifies customer org. |
| `in_technical_review` | `withdrawn` | `customer` (owner org), `admin` | Yes | Customer withdraws before acceptance; snapshot remains retained. |
| `in_technical_review` | `superseded` | System (on customer resubmission) | Auto | Marks older active submission superseded when newer submission commits. |
| `revision_requested` | `superseded` | System (on customer resubmission) | Auto | Links previous round to newly submitted revision snapshot. |
| `revision_requested` | `withdrawn` | `customer` (owner org), `admin` | Yes | Customer withdraws open revision request; history preserved. |
| `staff_accepted` | `archived` | `admin` | Yes | Moves accepted submission to archive without deleting immutable payload. |
| `withdrawn` | `archived` | `admin` | Yes | Archives withdrawn submission cleanly. |
| `superseded` | `archived` | `admin` | Yes | Archives superseded submission cleanly. |

### Non-Transition Review Action
- **`comment_only` Decision**: Allowed in `in_technical_review` by `staff`/`admin`. Records an append-only review decision and optional feedback without mutating `submission_state`.

---

## 3. Deterministic Queue Ordering Policy (FIFO Priority Tiers)

Staff Review Queue ordering (`computeQueuePriorityRank`) uses an explicit, documented policy:
1. **Tier 1 (`rank 10`)**: Resubmissions (`previous_submission_id IS NOT NULL`) in `submitted_awaiting_review` — oldest `submitted_at` first.
2. **Tier 2 (`rank 20`)**: First-time submissions in `submitted_awaiting_review` — oldest `submitted_at` first.
3. **Tier 3 (`rank 30`)**: Active reviews (`in_technical_review`) — oldest first.
4. **Tier 4 (`rank 40`)**: Waiting on customer (`revision_requested`) — oldest first.
5. **Tier 5 (`rank 50`)**: Historical (`staff_accepted`, `withdrawn`, `superseded`, `archived`) — newest first.

---

## 4. Concurrency Protection

Every review transition, decision, and withdrawal accepts an optional `expectedStateVersion`. If two reviewers act concurrently against stale state, the SQL `WHERE state_version = ?` guard rejects the stale write with HTTP `409 Conflict` (`OPTIMISTIC_CONCURRENCY_CONFLICT`) rather than silently overwriting the earlier decision.
