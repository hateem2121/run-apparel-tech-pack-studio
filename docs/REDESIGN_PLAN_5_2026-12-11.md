# Studio Redesign, Plan 5: Staff Review — Implementation Plan

> Written 11 December 2026 on branch `feature/redesign-5` (branched from `main` at `52aaabc` after Plan 4 merged). Work is done inline in this conversation, one task after another (Rule 1: no helpers/subagents). **Risk group 2**: RUN APPAREL staff use these screens to inspect customer tech packs, pin measurement and drawing feedback, verify fixes, and record formal technical review decisions (strictly separated from Factory Approval), so Hateem reviews the Gate 5 numbers, screenshots, and usability cards and says yes before merging into `main`.

**Goal:** Calm, clear Paper & Ink **Review queue** and **Staff review workspace** screens where RUN APPAREL technical developers can find the right submission in seconds, inspect the locked customer snapshot (organised around the same 7 shared `STEPS` names), pin feedback to any measurement, part, sewing step, artwork/label, or 2D drawing point (non-destructively), verify customer replies, compare rounds, download the original PDF / reading copy / review summary PDF, and record formal review decisions (`Leave a comment`, `Request changes`, `Accept technical review`) with crystal-clear separation from Factory Approval — all calm across 6 widths (`320–1440px`), ≤ 15 controls on phone first screens, 0 `axe` violations across 3 looks, and zero server/engine/security changes.

**Scope (per approved Master Plan):**
- **Rebuilt in Plan 5:** `StaffReviewQueuePage.tsx` (replacing `StaffReviewQueue.tsx`) and `StaffReviewWorkspacePage.tsx` + helpers/panels (replacing `StaffReviewWorkspace.tsx`), plus the customer-only redirect card in `App.tsx`.
- **NOT rebuilt (moving to Payload CMS later):** Admin console, System status, Audit log, Template management.
- **Untouched:** `src/domain/`, `src/server/`, `migrations/`, `server.ts`, `src/tests/security_*.test.ts`, and `src/services/drawingAdapter.ts`.

---

## Tasks

### Task 1: Guard today's Staff Review Queue and Workspace behaviour before rebuilding
**Files:** `e2e/staff-review-guard.spec.ts`

Before changing any UI, lock down automated Playwright checks that pass on today's screens and must still pass after every Plan 5 task:
- Staff opens `/review-queue`, filters/searches submissions, clicks `Assign to me` (persisted via API), and clicks `Open review` to enter the workspace.
- Staff starts technical review (`btn-start-technical-review`), pins feedback to a measurement row (`btn-pin-pom-...`) and to a drawing point (`review-drawing-overlay-svg`), submits feedback, verifies it resolved, records `Request changes` and `Accept technical review` (confirming `Not factory approved` stays explicit!), downloads original PDF + reading copy + review summary PDF, and compares two rounds.

- [x] **Step 1:** Write `e2e/staff-review-guard.spec.ts` and verify it passes against today's untouched screens on `feature/redesign-5`.
- [x] **Step 2:** Commit: `"Guard today's staff review queue and workspace behaviour"`.

**Done notes (11 December 2026).** `e2e/staff-review-guard.spec.ts` passed **2 passed, 2 skipped, 0 failed** (8.8s) against today's untouched Staff Review Queue and Workspace screens.

---

### Task 2: Rebuild Review queue (`src/ui/review/StaffReviewQueuePage.tsx`)
**Files:** `src/ui/review/reviewHelpers.ts`, `src/ui/review/StaffReviewQueuePage.tsx`, `src/ui/copy/terms.ts`, `src/App.tsx`, `src/tests/redesign_editor.test.ts`, `e2e/staff-review-queue.spec.ts`

- [x] **Step 1 (TDD):** Write failing unit tests (`reviewHelpers.ts` status/filter/priority helpers & `STAFF_REVIEW` copy ≤ grade 6, British spelling) and E2E spec `e2e/staff-review-queue.spec.ts` (rules at 6 widths, phone first screen ≤ 15 controls, axe in 3 looks, search + status filter + More filters `Sheet`/panel, `Assign to me`, pagination, customer-role guard card).
- [x] **Step 2:** Build `reviewHelpers.ts` and `StaffReviewQueuePage.tsx` on Paper & Ink (`SearchField`, `Select`, `Button`, `StatusChip`, `DeferredMenu`, `EmptyState`, soft surface cards, zero nested borders, max 1 primary button — keep row actions `secondary` so a 20-item queue NEVER violates `primaryButtons <= 1`!). Wire lazy-loaded `StaffReviewQueuePage` into `App.tsx` (and polish the customer guard card in `App.tsx`).
- [x] **Step 3:** Tests green (`npm test`, `npm run lint`, scratch prod build, Playwright Chrome `staff-review-queue` + `staff-review-guard` + `shell.spec.ts`).
- [x] **Step 4:** Commit: `"Rebuild staff review queue on Paper & Ink"`.

**Done notes (11 December 2026).** `npm test` **256/256 passed**, `npm run lint` exit 0, scratch prod build exit 0 (`StaffReviewQueuePage` 3.51 KB gzipped), Playwright Chrome (`staff-review-queue` + `staff-review-guard` + `shell`) **26 passed, 10 skipped, 0 failed** across 6 widths (`<= 15` controls on phones) and `light` / `dark` / `high-contrast` axe checks (caught & fixed missing `bg-bg` ground on the queue root so dark mode keeps full contrast against the host wrapper).

---

### Task 3: Rebuild Staff review workspace (`src/ui/review/StaffReviewWorkspacePage.tsx`)
**Files:** `src/ui/review/StaffReviewWorkspacePage.tsx`, `src/ui/review/ReviewSnapshotPanels.tsx`, `src/ui/review/ReviewDrawingOverlay.tsx`, `src/ui/review/ReviewActionRail.tsx`, `src/components/StaffReviewWorkspace.tsx` (thin compatibility re-export of `FEEDBACK_SECTION_GROUPS` until Plan 6), `src/App.tsx`, `e2e/staff-review-workspace.spec.ts`

- [x] **Step 1 (TDD):** Write failing unit tests (review tab labels, feedback category/priority helpers, drawing pin formatting, grade ≤ 6 copy) and E2E spec `e2e/staff-review-workspace.spec.ts` (rules at 6 widths, phone first screen ≤ 15 controls, axe in 3 looks, shared 7-step section groups in `Section` picker, start review, pin measurement & drawing feedback, customer reply + verify resolved/reopen, record decision with `Accept technical review` keeping `Not factory approved`, compare rounds, archive confirmation `Dialog`, 409 conflict recovery banner, downloads).
- [x] **Step 2:** Build:
  - `StaffReviewWorkspacePage.tsx`: calm locked-copy header (`Back to reviews`, title, status & explicit `Not approved for factory use` / `Approved for factory use` chips, `Start review` as the one primary button when awaiting review, `Downloads` menu for Original PDF / Reading copy / Review summary PDF, and phone-friendly `Add feedback` / `Decision` sheet triggers so phones stay ≤ 15 controls!).
  - `ReviewSnapshotPanels.tsx`: read-only inspection tabs grouped cleanly around the shared 7-step language (Overview & notes, Measurements with search/pagination/all-sizes toggle & `+ Feedback`, Materials & parts with `PartSizeAmountsButton`, Sewing / artwork / labels / quality, Drawings with `ReviewDrawingOverlay`, Frozen files, and `CompareVersionsPanel` from Plan 4).
  - `ReviewDrawingOverlay.tsx`: Paper & Ink tokenised SVG overlay (`var(--color-*)`, never black!) rendering frozen shapes + customer callouts read-only and non-destructive staff review pins (`R1`, `R2`, …) + click-to-pin + keyboard `"Pin note on this drawing"` button.
  - `ReviewActionRail.tsx`: Reviewer assignment (`Assign to me`, `Archive` confirmation `Dialog`), Add feedback form (keeping the grouped `<select aria-label="Section">` with 7-step `<optgroup>`s so `e2e/editor-names.spec.ts` passes untouched!), Review decision form (strictly showing `"This completes the technical review. Factory approval is a separate step."`), Feedback list with Verify resolved / Reopen, and append-only Decision history. On desktop (`>= 1024px`) sits in the right rail; on smaller screens (`< 1024px`) opens in clean `Sheet` drawers or tabs so phones stay ultra-calm (`<= 15` first-screen controls!).
  - Wire lazy-loaded `StaffReviewWorkspacePage` into `App.tsx`, keeping `FEEDBACK_SECTION_GROUPS` exported from `src/components/StaffReviewWorkspace.tsx` until Plan 6.
- [x] **Step 3:** Tests green (`npm test`, `npm run lint`, scratch prod build, Playwright Chrome `staff-review-workspace` + `staff-review-guard` + `editor-names.spec.ts`).
- [x] **Step 4:** Commit: `"Rebuild staff review workspace on Paper & Ink"`.

**Done notes (11 December 2026).** `npm test` **257/257 passed**, `npm run lint` exit 0, scratch prod build exit 0 (`StaffReviewWorkspacePage` **12.07 KB** gzipped, down from legacy `12.69 KB`), Playwright Chrome (`staff-review-workspace` + `staff-review-guard` + `editor-names` + `staff-review-queue`) **11 passed, 7 skipped, 0 failed** across all 6 widths (`<= 15` controls on phones), all 3 themes (`0` axe violations across 24 passes), full POM/drawing/reply/verify/compare/archive-dialog workflow, and explicit `Not approved for factory use` separation.

---

### Task 4: Gate for Plan 5 (Hard Stop before merging `feature/redesign-5` → `main`)
**Files:** `e2e/gate-5.spec.ts`, `docs/REDESIGN_GATE_5.md`, `docs/usability/STUDIO_USABILITY_CHECK_PLAN_5.md`, `docs/reviews/gate-5/`

- [x] **Step 1:** Standing checks (`npm test`, `npm run lint`, scratch prod build, full Playwright Chrome suite incl. `gate.spec.ts`..`gate-4.spec.ts`; `src/domain/`, `src/server/`, `migrations/`, `server.ts`, `src/tests/security_*.test.ts` completely untouched vs `main`).
- [x] **Step 2:** `e2e/gate-5.spec.ts` run with `--repeat-each=3` (0 failed, 0 flaky):
  - Programme rules at 6 widths (`320, 390, 640, 768, 1280, 1440`) on Review queue, Review workspace (Overview, Measurements, Drawings, Compare), Feedback composer, and Decision panel.
  - Phone first screens ≤ 15 controls at 320px and 390px, 0px sideways scroll.
  - `axe` WCAG 2.0–2.2 A/AA 0 violations in `light`, `dark`, `high-contrast`.
  - Approval boundary check: accepting technical review NEVER marks a submission Factory Approved (`Not approved for factory use` remains visible).
- [x] **Step 3:** Speed check (`npm run check:speed -- --editor-min 88 --home-min 95`): Home ≥ 95, Editor ≥ 88, Accessibility 100/100.
- [x] **Step 4:** Usability cards (`docs/usability/STUDIO_USABILITY_CHECK_PLAN_5.md`, setup commands verified verbatim on throwaway copy): (1) find an unassigned submission in the Review queue, assign to self, and open it; (2) inspect measurements, pin a feedback note on chest width and a pin on the 2D drawing; (3) compare Submission #1 and #2 and verify a resolved feedback item; (4) record a formal technical review decision and confirm factory approval stays separate.
- [x] **Step 5:** Capture Gate 5 screenshots (`1440×900`, `768×1024`, `390×844`; light & dark) into `docs/reviews/gate-5/` + contact sheet `playwright-report/review/gate-5.html`, **visually inspect every screenshot via `read_file` first**, fix any visual glitch found, write `docs/REDESIGN_GATE_5.md` + user-facing review artifact, name **Risk group 2**, and **wait for Hateem's yes before merging `feature/redesign-5` into `main`**.

**Done notes (12 December 2026).** Gate 5 passed all checks: `npm test` 257/257, `npm run lint` exit 0, scratch prod build exit 0 (`290 ms`), `e2e/gate-5.spec.ts --repeat-each=3` **30/30 passed (0 failed, 0 flaky)**, full 38-spec browser regression 0 real failures, Lighthouse phone **Projects home 100** (`0.90 s`), **Editor 89** (`3.85 s`), **Accessibility 100/100**, 30 screenshots visually inspected and polished, usability setup verified verbatim. Waiting for Hateem's yes before merging `feature/redesign-5` → `main`.
