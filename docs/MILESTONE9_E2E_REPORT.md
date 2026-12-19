# Milestone 9 End-to-End Real-Browser Acceptance Report

**Browser Engine:** Headless Chromium via `playwright-cli` (1440×900 desktop viewport)  
**Backend:** Real `server.ts` + SQLite (`TECHPACK_DB_PATH` in isolated temp dir) + Local R2 Preview (`TECHPACK_R2_PREVIEW_DIR`) with `ALLOW_DEV_AUTH_FIXTURES=false` and single-use `ADMIN_BOOTSTRAP_TOKEN`  
**Production/Starter DB Safety:** `/tmp/techpack.sqlite` and starter project `RUN-DEV-101` (`prj_dev_starter_01`) remained completely untouched.

---

## 1. Real-Browser Verification Scope (27-Step Multi-Account Cycle)

Executed end-to-end across four distinct real accounts provisioned via First-Admin Bootstrap and single-use invitation tokens captured in `/api/v1/auth/dev-outbox`:
1. **RUN Admin (`admin@runapparel.example`)**: Bootstrapped single-use admin, invited Customer A, Customer B, and RUN APPAREL Staff.
2. **Customer A (`custa@brand-alpha.example`, org `org_alpha_e2e`)**:
   - Created `E2E-M9-101` (`AeroTrack Technical Tee Rev1`) and private unsubmitted draft `E2E-PRIV-999`.
   - Uploaded 1 submission-shared attachment (`shell_fabric_spec.txt`) and 1 private working attachment (`private_costing_margin.txt`).
   - Completed the **5-Step Customer Submission Wizard** in `CustomerSubmissionStudio`: verified Step 2 showed `shell_fabric_spec.txt` included and `private_costing_margin.txt` explicitly excluded; received committed Step 5 receipt for **Submission #1 (Rev 1)** with zero notification warnings and verified immutable PDF SHA-256.
   - Continued editing the working draft (`styleName = "DRAFT AFTER SUB1 — MUST NOT LEAK"` + `+1.5cm` POM adjustment).
3. **RUN APPAREL Staff (`reviewer@runapparel.example`)**:
   - Opened `Review Queue`: confirmed `E2E-M9-101` appeared with its **frozen name (`AeroTrack Technical Tee Rev1`)**, confirmed `E2E-PRIV-999` (unsubmitted draft) was hidden, and confirmed `"DRAFT AFTER SUB1 — MUST NOT LEAK"` did not leak into the queue.
   - Opened the **3-Zone Read-Only Technical Review Workspace**: confirmed `READ-ONLY` banner, `NOT FACTORY APPROVED` badge, frozen name intact, `shell_fabric_spec.txt` visible, and `private_costing_margin.txt` hidden.
   - Clicked `Start Review`, pinned structured POM feedback, clicked the frozen 2D drawing SVG overlay to place non-destructive pin `M1`, and recorded an append-only `Revision Requested` decision.
4. **Customer B (`custb@brand-beta.example`, org `org_beta_e2e`)**:
   - Confirmed zero Customer A projects visible in dashboard, HTTP `403` on `/api/v1/review-queue`, HTTP `403` on Customer A's submission detail, and `0` leaked notifications.
5. **Customer A (Feedback Response, Resubmission & Comparison)**:
   - Opened `Alerts` -> `NotificationsDrawer` and verified the `Revision Requested` notification appeared.
   - Inspected Submission #1, responded to staff feedback, confirmed HTTP `403` when attempting to self-verify feedback on `POST .../verify`.
   - Committed **Submission #2** via the 5-step wizard and opened `SubmissionComparisonView`, verifying exact deterministic diff (`MODIFIED` on `style.styleName`) and honest Side-by-Side Historical 2D Drawings.
6. **RUN APPAREL Staff (Final Acceptance & Immutability Verification)**:
   - Opened Submission #2, started review, recorded `Staff Accepted`, and verified `FACTORY APPROVAL: NOT FACTORY APPROVED` remained prominently displayed.
   - Re-fetched Submission #1's Original Submitted PDF and verified its SHA-256 digest matched the initial commit byte-for-byte.
   - Generated the separate Review Summary PDF for Submission #2 and verified append-only decision history.

---

## 2. Defects Caught & Fixed via Real-Browser Visual Critique (Round 1 -> Round 2)

Real-browser E2E inspection caught and fixed **four real bugs** before final sign-off:
1. **Local `updatedAt` Mutation in Mode Switcher (`ProjectWorkspace.tsx`)**: Switching between Guided Mode and Professional 3-Zone mutated `project.updatedAt` locally without saving, tripping optimistic concurrency (`409`) on Step 4 submit. Fixed by keeping `project.updatedAt` server-authoritative.
2. **Step 5 Receipt Reset on Commit (`App.tsx`)**: `onSubmissionCommitted` reloaded the project with its saved `editingMode: 'guided'`, hiding the committed receipt right after submit. Fixed by preserving active `editingMode` during post-commit refresh.
3. **Live Draft Style Name Leakage in Summary SQL (`submissionWorkflowService.ts`)**: Round 1 screenshots revealed `DRAFT AFTER SUB1 — MUST NOT LEAK` in the Staff Queue & Workspace header because `SUBMISSION_SUMMARY_SELECT_SQL` selected live `projects.style_name`. Fixed by projecting frozen style fields from `json_extract(s.immutable_payload_json, ...)`.
4. **Notification Recipient SQL Column Name (`submissionWorkflowService.ts`)**: Round 1 receipt showed `Notification warning: no such column: account_status` (`users` table uses `status`). Fixed in both notification lookup and reviewer assignment queries.

---

## 3. Verification Summary

- **Round 2 E2E Functional & Security Assertions**: **32 / 32 passed (`true`)**.
- **Visual Captures Inspected**: Customer Submission Receipt (`m9-r4-customer-submission.png`), Staff Review Queue (`m9-r4-staff-queue.png`), 3-Zone Staff Review Workspace with 2D SVG Pin `M1` (`m9-r4-staff-workspace.png`), and Deterministic 14-Domain Comparison View (`m9-r4-comparison.png`).
- **Browser Console**: Zero uncaught application exceptions or React errors (only expected Vite HMR WebSocket refusal in `DISABLE_HMR=true` preview and expected HTTP `403` logs from intentional Customer B / self-verify security probes).
