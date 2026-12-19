# Immutable Submission Snapshots (Milestone 9)

**Services:** `src/server/submissionWorkflowService.ts`  
**Migration:** `migrations/0006_submission_review_collaboration.sql`

---

## 1. Snapshot Immutability Guarantee

Once committed, a submission snapshot is strictly read-only and never mutated by subsequent edits to the customer's working draft, subsequent revisions, review annotations, or subsequent resubmissions.

### What Is Frozen at Submission Commit Time
1. **Full Manufacturing Document (`submissions.immutable_payload_json`)**:
   - Complete serialized `TechPackProject` snapshot for the exact submitted revision (`style`, `sizeSystem`, `pointsOfMeasure`, `materials`, `bomEntries`, `constructionSpecs`, `colorways`, `decorationSpecs`, `labelPackagingSpecs`, `qualityRequirements`, `drawings`, `validation` state).
   - Cryptographically hashed with SHA-256 (`submission_records_meta.snapshot_sha256_hex`).
2. **2D Technical Drawings (`drawings_sha256_hex`)**:
   - Every drawing artboard, vector object, layer, and callout is frozen inside `immutable_payload_json` and hashed independently (`drawings_sha256_hex`).
   - Subsequent edits to working-draft drawings do not modify any historical submission.
   - Reviewer drawing pins are stored in `submission_feedback_items` as separate non-destructive overlay records.
3. **Frozen Submission-Shared Attachments (`submission_frozen_assets`)**:
   - Only assets explicitly flagged `is_submission_shared = 1` (and selected by the customer in Step 2 of the Submission Wizard) are copied into dedicated immutable R2 keys (`submissions/<projectId>/<submissionId>/assets/<frozenAssetId>_<safeName>`).
   - Private project assets (`is_submission_shared = 0`) are strictly rejected from submission inclusion and never accessible to RUN APPAREL Staff.
   - Replacing or deleting a working-project asset later does NOT alter or remove the frozen copy in `submission_frozen_assets`.
4. **Immutable Submitted Tech-Pack PDF (`submitted_pdf_r2_key`, `submitted_pdf_sha256_hex`)**:
   - Generated at commit time from the exact frozen snapshot using the Milestone 8 PDF publisher (`generateTechPackPdfBuffer` + `verifyGeneratedPdfBuffer`).
   - Stored as a dedicated immutable object in R2 preview storage with its byte length, page count, status label (`Submitted for Review`), and SHA-256 digest recorded in `submission_records_meta`.
   - Verified against its stored SHA-256 checksum on every download.

---

## 2. Preventing Live Draft Leakage in Queue & Workspace Headers

Summary queries (`SUBMISSION_SUMMARY_SELECT_SQL`) extract `styleCode`, `styleName`, and `categoryId` directly from the frozen `submissions.immutable_payload_json` using `COALESCE(json_extract(s.immutable_payload_json, '$.style.styleName'), p.style_name)` rather than displaying live mutable columns from `projects`. This guarantees that editing a working draft's style name, code, or specifications after Submission #1 never leaks into Submission #1's queue row or review workspace header.

---

## 3. Atomic Commit & Staged Rollback Reliability

Submission creation executes in a safe staged sequence:
1. Validate actor ownership, `confirmedByUser: true`, idempotency key replay, and optimistic concurrency (`expectedRevision`, `expectedUpdatedAt`).
2. Stage frozen copies of selected shared attachments into R2 (`submissions/<projectId>/<submissionId>/assets/...`).
3. Render, verify, and stage the immutable Submitted PDF into R2 (`submissions/<projectId>/<submissionId>/submitted_tech_pack.pdf`).
4. Execute a single atomic SQLite batch (`driver.batch(...)`) inserting `submissions`, `submission_records_meta`, `submission_frozen_assets`, `pdf_export_audits`, any automatic supersession updates on prior active rounds, and `audit_events`.
5. **Compensating Rollback**: If PDF generation, asset freezing, or the SQLite batch fails at any point, `rollbackStagedR2Keys(...)` deletes all staged R2 objects and leaves zero partial database rows.
6. **Non-Blocking Notifications**: Workflow notifications run after commit; if notification dispatch fails, the committed submission remains intact and surfaces a non-fatal warning rather than rolling back a valid commit.
