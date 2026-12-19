# Submitted Asset Retention & Protected Deletion Policy (Milestone 9)

**Tables:** `project_assets`, `submission_frozen_assets`, `submission_records_meta`  
**Service:** `src/server/submissionWorkflowService.ts`

---

## 1. Working Assets vs. Frozen Submission Assets

| Property | Working Project Asset (`project_assets`) | Frozen Submission Asset (`submission_frozen_assets`) |
| :--- | :--- | :--- |
| Ownership | Customer Organization | Retained Snapshot Record bound to Submission ID |
| Default Visibility | Private (`is_submission_shared = 0`) | Shared with authorized RUN APPAREL Staff/Admin only for that submission |
| R2 Storage Prefix | `projects/<projectId>/assets/...` | `submissions/<projectId>/<submissionId>/assets/...` |
| Effect of Working Edit/Delete | Modifies or removes working file | **Zero effect** — frozen bytes and SHA-256 remain intact |
| Integrity Check | SHA-256 recorded at upload | SHA-256 verified against `submission_frozen_assets.sha256_hex` on download |

---

## 2. Explicit Distinction Between Lifecycle Actions

To protect business-critical manufacturing records from accidental destruction, Milestone 9 enforces five distinct actions:

1. **Hide / Filter in Active Workspace**: Client-side UI filtering (e.g., `Active Queue` vs. `All Submissions`); deletes nothing.
2. **Archive (`archived` state)**: Admin-only transition from terminal states (`staff_accepted`, `withdrawn`, `superseded`); sets `retention_policy_state = 'archived_retained'` while keeping the full snapshot, PDF, frozen assets, and audit trail queryable by authorized actors.
3. **Withdraw (`withdrawn` state)**: Authorized customer (or admin) withdraws an unaccepted submission (`submitted_awaiting_review`, `in_technical_review`, `revision_requested`) with a mandatory reason. The submission does **not** disappear — its snapshot, frozen assets, PDF, and withdrawal audit event remain retained for historical traceability.
4. **Delete Working Draft / Asset**: Deleting a working project asset removes only the working copy; previously frozen submission asset copies remain intact.
5. **Authorized Retention Purge**: **Not exposed to self-service customers or staff.** Physical deletion of retained submission snapshots/PDFs/assets requires a future formally authorized admin retention/legal-hold purge workflow (planned for Milestone 10+ production governance).

---

## 3. Storage & Infrastructure Limits (Current Environment)

- In the current AI Studio development/preview environment, frozen submission assets and immutable PDFs are stored under `/tmp/techpack-r2-preview` (`EphemeralFilesystemR2Driver`) and metadata is stored in `/tmp/techpack.sqlite`.
- **Important Disclosure**: `/tmp` filesystem storage is ephemeral and wiped on container restarts or redeployments. True multi-year immutable retention, object-lock policies, legal holds, and GDPR/account-deletion compliance workflows require production Cloudflare D1 + Cloudflare R2 with versioned buckets and scheduled off-site backups (planned for Milestone 10).
