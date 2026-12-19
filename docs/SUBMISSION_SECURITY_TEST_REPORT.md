# Submission & Review Security Test Report (Milestone 9)

**Test Suites Executed:**
- Automated Security & Integration Suite: `src/tests/submission_review_milestone9.test.ts` (Tests 1–4)
- Real-Browser Multi-Account E2E Verification: Isolated Chromium (`playwright-cli`) across Admin, Customer A, Customer B, and RUN APPAREL Staff

---

## 1. Security Controls Verified Against Real Backend & Persistence

| Security Check | Verification Method | Result |
| :--- | :--- | :--- |
| Cross-tenant submission list isolation (`Customer B` -> `Customer A` project) | HTTP `GET /api/v1/projects/:id/submissions` with real session cookie | **PASS (`403 Forbidden`)** |
| Cross-tenant submission detail isolation (`Customer B` -> `Customer A` submission) | HTTP `GET /api/v1/submissions/:id` (automated + Chromium E2E) | **PASS (`403 Forbidden`)** |
| Cross-tenant PDF download isolation (`Customer B` -> `Customer A` submitted PDF) | HTTP `GET /api/v1/submissions/:id/pdf` | **PASS (`403 Forbidden`)** |
| Customer denied access to Staff Review Queue | HTTP `GET /api/v1/review-queue` as Customer A / Customer B | **PASS (`403 Forbidden`)** |
| Staff cannot see unsubmitted customer drafts | `E2E-PRIV-999` absent from queue + automated check | **PASS** |
| Staff cannot see post-submission working-draft edits in frozen snapshot | `DRAFT AFTER SUB1 — MUST NOT LEAK` excluded from queue & workspace header (`json_extract` on `immutable_payload_json`) | **PASS (fixed & verified in Round 2)** |
| Private working assets (`is_submission_shared = 0`) excluded & inaccessible to Staff | `private_costing_margin.txt` / `internal_margin_notes.txt` rejected from freeze & hidden in workspace | **PASS** |
| Customer cannot impersonate reviewer (decisions, start-review, verify feedback) | `POST .../decisions`, `POST .../feedback/:id/verify` as Customer A | **PASS (`403 Forbidden`)** |
| CSRF token enforcement on state-changing submission/review routes | `POST /api/v1/projects/:id/submissions` without `x-csrf-token` | **PASS (`403 CSRF_INVALID`)** |
| Unauthenticated document download denial | `GET /api/v1/submissions/:id/pdf` without session cookie | **PASS (`401 Unauthorized`)** |
| Private download & anti-sniffing HTTP headers | `Cache-Control: private, no-store, max-age=0`, `X-Content-Type-Options: nosniff` | **PASS** |
| Revoked session immediate rejection | `POST /api/v1/auth/logout` followed by `GET /api/v1/submissions/:id` | **PASS (`401 Unauthorized`)** |
| Cross-tenant notification isolation | `GET /api/v1/notifications` for Customer B returns `0` items during Customer A workflow | **PASS** |
| Invalid workflow transitions rejected | Direct `submitted_awaiting_review` -> `staff_accepted` or post-terminal transitions | **PASS (`409 Conflict`)** |
| Approval-semantic integrity (`Staff Accepted` ≠ `Factory Approved`) | DB state, UI badge (`NOT FACTORY APPROVED`), and PDF watermark verified | **PASS** |

---

## 2. Security Defect Found & Remediated During Verification

- **Finding (Round 1 Visual E2E)**: `SUBMISSION_SUMMARY_SELECT_SQL` previously joined mutable `projects.style_name` / `projects.style_code` / `projects.category_id` into queue and workspace summary headers, causing a customer's post-submission working-draft style name change to show in the staff header bar of Submission #1.
- **Remediation**: Updated `SUBMISSION_SUMMARY_SELECT_SQL` to project `COALESCE(json_extract(s.immutable_payload_json, '$.style.styleName'), p.style_name)` (and same for `styleCode` and `categoryId`). Re-verified in both automated tests and Round 2 Chromium E2E (`staffQueueHidesLaterDraftEdit: true`, `wsShowsFrozenName: true`, `wsHidesNewerDraft: true`).
