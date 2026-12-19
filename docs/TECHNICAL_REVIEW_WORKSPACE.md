# RUN APPAREL Technical Review Queue & 3-Zone Workspace (Milestone 9)

**Components:** `src/components/StaffReviewQueue.tsx`, `src/components/StaffReviewWorkspace.tsx`  
**Design System:** Option 1 Hybrid (`Paper & Ink / Precision Studio`)

---

## 1. Snapshot-Only Staff Review Queue

Accessible exclusively to authenticated `staff` and `admin` roles (`GET /api/v1/review-queue`; customers receive HTTP `403 Forbidden`):
- **Private Draft Exclusion**: Queries only committed `submissions` rows joined with `submission_records_meta`; unsubmitted customer working drafts are never queried or returned.
- **Frozen Metadata Display**: Style code, style name, and garment category are projected from the frozen `immutable_payload_json` snapshot so newer customer draft edits never bleed into the queue.
- **KPI Strip & State Tabs**: Active Queue, All Submissions, Awaiting Review, In Review, Revision Requested, Staff Accepted, Withdrawn, Superseded, Archived.
- **Server-Side Pagination & Filtering**: Paginated via `page` and `pageSize` (preventing browser overload across hundreds of submissions), with search (style code, org, submitter, submission ID), customer organization filter, assignment filter, and explicit FIFO priority sort order.
- **Lightweight Assignment**: One-click `Assign to Me` or reviewer reassignment (`POST /api/v1/submissions/:id/assign`), logged as an audited event.

---

## 2. Three-Zone Read-Only Technical Review Workspace

Preserves the approved three-zone Precision Studio layout adapted for strictly read-only snapshot inspection:

### Top Context Banner
- Explicit lock banner: `SUBMITTED SNAPSHOT — READ-ONLY // CUSTOMER WORKING DRAFT IS NEVER MUTATED`.
- Frozen style code, frozen style name, submission sequence, revision number, and customer organization name.
- Two distinct status indicators:
  1. **Workflow State Badge** (e.g., `STATE: IN TECHNICAL REVIEW`, `STATE: REVISION REQUESTED`, `STATE: STAFF ACCEPTED`).
  2. **Explicit Factory Approval Badge**: `FACTORY APPROVAL: NOT FACTORY APPROVED` (amber warning badge, never falsely flipped to approved on Staff Acceptance).

### Zone 1 (Left Rail — Snapshot Navigation & Immutable Documents)
- Section navigation: Overview & Validation, Measurements (POM), Materials & BOM, Construction, 2D Drawings, Colorways & Artwork, Labels/Pack & QC, Frozen Assets, and Compare Rounds.
- Direct downloads for both separate documents:
  - **Original Submitted PDF** (`GET /api/v1/submissions/:id/pdf`) — checksum-verified frozen snapshot PDF.
  - **Review Summary PDF** (`GET /api/v1/submissions/:id/review-summary-pdf`) — separate dynamically generated review decision & feedback report.

### Zone 2 (Center Canvas — Structured Read-Only Technical Inspection)
- In **Measurements**, search by code, name, or instructions across the submitted chart. The chart opens with 50 rows at a time and offers **Show all**. **Show all sizes** reveals the submitted values in size order. Blank size values stay blank, and rows that use a different unit show that unit beside the number.
- **Add feedback** on a measurement opens the form with that measurement selected. Feedback links to the stored row, so changing pages or clearing a search keeps the target.
- **2D Drawings Tab**: Renders frozen technical drawing views and provides a click-to-pin SVG review overlay (`review-drawing-overlay-svg`) that places numbered terracotta pins (`M1`, `M2`, ...) without mutating underlying frozen vector geometry.
- **Compare Rounds Tab**: Embeds `SubmissionComparisonView` for deterministic 14-domain diffs between rounds.

### Zone 3 (Right Inspector — Review Controls, Feedback & Append-Only Decisions)
- Reviewer assignment & `Start Technical Review` transition control.
- **Add Structured Technical Feedback**: Category selector (10 technical categories), priority selector, pinned target badge, technical discrepancy description, and requested correction input.
- **Record Append-Only Review Decision**: `Comment Only`, `Revision Requested`, or `Staff Accepted` with mandatory rationale and explicit Approval Boundary disclosure.
- **Structured Feedback Ledger**: Lists all pinned feedback items with customer responses and reviewer-only verification controls (`Verify Resolved` / `Keep Open`).
