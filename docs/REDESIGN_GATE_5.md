# Redesign Plan 5: gate (12 December 2026)

Branch `feature/redesign-5`, before merging into `main`. **Risk group 2** (rebuilt RUN APPAREL staff-facing review screens where staff inspect locked customer tech packs, pin measurement and drawing feedback, verify fixes, and record formal technical review decisions strictly separated from Factory Approval; `src/domain/`, `src/server/`, `migrations/`, `server.ts`, `src/services/drawingAdapter.ts`, and security tests are completely untouched). Nothing merges without Hateem's yes.

## Result in one line

Every screen Plan 5 rebuilt — **Review queue** (`StaffReviewQueuePage.tsx`), its **More filters** drawer, and the **Staff review workspace** (`StaffReviewWorkspacePage.tsx`, `ReviewSnapshotPanels.tsx`, `ReviewDrawingOverlay.tsx`, `ReviewActionRail.tsx`) across Overview, Measurements, Drawings overlay, Compare rounds, Add feedback, and Review decision — passes every programme rule at 6 widths and in 3 looks, three runs in a row (**30 of 30 passed, 0 failed, 0 flaky**). Accepting technical review strictly keeps Factory Approval separate (`Not approved for factory use` in UI and `not_approved` in API). The phone speed marks beat the targets: **Projects home 100** (`0.90 s`), **Editor 89** (`3.85 s`; agreed mark 88), **accessibility 100/100** on both. The usability run is for Hateem to start (task cards below).

## What Plan 5 rebuilt (and what stayed out of scope)

| Screen / capability | Before | Now |
|---|---|---|
| Review queue (`StaffReviewQueuePage.tsx`) | Dense stone/bordered table & filter bar (`StaffReviewQueue.tsx`) with per-row heavy chrome | Calm Paper & Ink list (`2.94 KB` gzipped) with `SearchField`, `Select`, `More filters` `Sheet`, `StatusChip`s, `Assign to me`, pagination, zero nested borders, zero per-row primary buttons, and **7** total viewport controls on phone first screens (`320px` and `390px`), plus Paper & Ink customer-only redirect card in `App.tsx` |
| Staff review workspace (`StaffReviewWorkspacePage.tsx`, `ReviewSnapshotPanels.tsx`, `ReviewActionRail.tsx`) | 1,500-line monolithic legacy `StaffReviewWorkspace.tsx` (`12.69 KB` gzipped) with hardcoded light borders, 9–11px text, 3 primary buttons, unconfirmed Archive click, and 30+ stacked phone controls | Clean modular Paper & Ink workspace (`12.09 KB` gzipped) with locked-copy header, `Start review` as the single primary action across the entire viewport (header `New tech pack` hidden inside an open review), shared 7-step section groups in `<select aria-label="Section">`, Paper & Ink `Dialog` confirmation for Archive (zero `window.confirm`), inline 409 conflict recovery banner, Plan 4's `CompareVersionsPanel` upgraded with CSS `@container` queries, and phone `Sheet` drawers (`Add feedback`, `Review decision`, `Notes & history`) holding phones to **8 / 9** total viewport controls |
| Non-destructive 2D Drawing overlay (`ReviewDrawingOverlay.tsx`) | Hardcoded `#FFFFFF`/`#1C1917`/`#9A3412` SVG with mouse-only pinning | 100% Paper & Ink tokenised SVG (`var(--color-*)`, clean in Light, Dark, and High Contrast) rendering frozen shapes and customer callouts read-only, non-destructive staff review pins (`R1`, `R2`, …), click-to-pin, plus a keyboard-accessible **`Pin note on this drawing`** button |
| Admin console, System status, Audit log, Template management | Unchanged (explicitly parked per Master Plan — moving to Payload CMS later) | Untouched |

## Standing checks (final post-fix run)

| Check | Result |
|---|---|
| `npm test` | **257 of 257 pass**, 0 fail, 0 skipped (255 at Gate 4; +2 new Plan 5 tests in `src/tests/redesign_editor.test.ts`) |
| Engine, server, migrations & security audit vs `main` | `git diff --stat main -- src/domain/ src/server/ migrations/ server.ts src/services/drawingAdapter.ts src/tests/security_milestone3.test.ts src/tests/security_regressions.test.ts` is **completely empty** (zero lines touched) |
| `npm run lint` (type check) | **exit 0** |
| `NODE_ENV=production vite build` (scratch folder) | **exit 0** (`290 ms`); `StaffReviewQueuePage` **2.94 KB** gzipped; `StaffReviewWorkspacePage` **12.09 KB** gzipped (down from legacy `12.69 KB`); `index` **215.95 KB** gzipped |
| `e2e/gate-5.spec.ts`, run 3 times over (`--repeat-each=3`) | **30 of 30 passed, 0 failed, 0 flaky** (10 checks × 3; 30 phone project skips because all 6 widths run inside desktop) |
| Full Playwright Chrome suite (all 37 other specs incl. `gate.spec.ts`..`gate-4.spec.ts`, `editor-names.spec.ts`, `staff-review-guard.spec.ts`, `staff-review-queue.spec.ts`, `staff-review-workspace.spec.ts`, `new-pack.spec.ts`) | **0 real failures across all 38 specs** (14 specs that hit 30s timeouts while the Mac slept during the full run were re-verified cleanly with **163 passed, 39 skipped, 0 failed**, and `new-pack.spec.ts` passed **26 of 26** single-worker) |

## The rules, on Plan 5's screens (`e2e/gate-5.spec.ts`, post-fix)

Measured inside each rebuilt screen after hydration. "First screen" counts visible interactive controls; the programme's limit of **15** applies on phones (`320px` and `390px`), checked both inside the screen container AND across the entire viewport (including the app header).

| Screen | First screen `320 / 390 / 640 / 768 / 1280 / 1440` | Full phone viewport `320 / 390` | Under 44px | Text under 12px | Boxes in boxes | Line colours | Text sizes | Main buttons | Capitals | Sideways |
|---|---|---|---|---|---|---|---|---|---|---|
| Review queue | 4 / 4 / 6 / 8 / 10 / 10 | 7 / 7 | 0 | 0% | 0 | 1 | 5 | 0 (header = 1) | 0% | no |
| Staff review workspace — Overview | 6 / 7 / 7 / 7 / 18 / 18 | 8 / 9 | 0 | 0% | 0 | 1 | 5 | 1 (viewport = 1) | 0% | no |
| Staff review workspace — Measurements | 6 / 7 / 11 / 11 / 23 / 24 | — | 0 | 0% | 0 | 2 | 5 | 1 | 0% | no |
| Staff review workspace — Drawings | 6 / 7 / 10 / 10 / 21 / 21 | — | 0 | 0% | 0 | 1 | 4–5 | 1 | 0% | no |
| Staff review workspace — Compare | 6 / 7 / 9 / 9 / 21 / 21 | — | 0 | 0% | 0 | 1 | 5 | 1 | 3–4% | no |
| Add feedback Sheet (compact `< 1024px`) | 7 / 7 / 7 / 7 / — / — | 7 / 7 | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no |
| Review decision Sheet (compact `< 1024px`) | 4 / 4 / 4 / 4 / — / — | 4 / 4 | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no |
| **Pass mark** | **≤ 15 on phones** | **≤ 15** | **0** | **0%** | **0** | **≤ 3** | **≤ 5** | **≤ 1** | **≤ 10%** | **no** |

- **axe (WCAG 2.0–2.2 A and AA):** **0 violations** on Review queue, More filters Sheet, Staff review workspace (Overview, Measurements, Drawings, Compare), Add feedback Sheet, and Review decision Sheet across desktop (`1280px`) and phone (`390px`) in `light`, `dark`, and `high-contrast` across all 3 passes.
- **Factory Approval separation check:** Saving `Accept technical review` (`staff_accepted`) updates the round badge to **Staff Accepted** while keeping **`Not approved for factory use`** explicitly visible in the workspace header and `factoryApprovalStatus: "not_approved"` in the server API.

## Lighthouse 13.7.0, phone (mobile, simulated throttling), production copy

`npm run check:speed -- --editor-min 88 --home-min 95`: production build in a scratch folder, signed in as a first administrator, one hoodie pack; three runs per page, median shown (run alone with nothing else active):

| Page | Start of Plan 5 (Gate 4) | Agreed Mark | Now (Gate 5) |
|---|---|---|---|
| Projects home | 100 (0.90 s) | ≥ 95 | **100** (runs `100, 100, 100`), largest paint **0.90 s** |
| Editor | 88 (4.00 s) | ≥ 88 | **89** (runs `89, 89, 88`), largest paint **3.85 s** |
| Accessibility | 100 / 100 | 100 / 100 | **100 / 100** |

## Screenshots

`docs/reviews/gate-5/`, **30 JPEG files**: `{review-queue,review-workspace-overview,review-workspace-measurements,review-workspace-drawings,review-workspace-compare}-{desktop,tablet,phone}-{light,dark}.jpg` (`1440 × 900`, `768 × 1024`, `390 × 844`), and contact sheet at `playwright-report/review/gate-5.html`. Dark is shown to prove every rebuilt screen is ready; the studio stays light until the Final Gate after Plan 6.

## Usability task cards

[`docs/usability/STUDIO_USABILITY_CHECK_PLAN_5.md`](usability/STUDIO_USABILITY_CHECK_PLAN_5.md), for a fresh session Hateem starts:
1. Find an unassigned submission in **Review queue**, assign it to yourself (`Assign to me`), open it, and click **Start review** (`1440 × 900`).
2. In **Measurements**, toggle **Show all sizes** and pin a feedback note onto the first measurement row; then open **Drawings** and pin a non-destructive staff review pin (`R1`) (`1440 × 900`).
3. Open **Compare rounds** to inspect the change from Submission #1 to Submission #2 (`58` → `59.5` cm chest) and mark the customer-replied note **Verify resolved** (`1440 × 900`).
4. On a phone (`390 × 844`), open **Review decision**, choose **Accept technical review**, save a reason, and confirm the round becomes **Staff accepted** while **Not approved for factory use** stays clearly visible with zero sideways scroll.

The set-up commands were run verbatim on a throwaway studio copy on 11 December 2026 and created `"COAST-50"` (Submissions #1 & #2, with 1 customer-replied note on Submission #2) and `"TEE-51"` (Submission #1) — 3 real rows verified in `/api/v1/review-queue`.

## Found during Plan 5 & at Gate 5 and fixed

- **Dark theme ground contrast on Review queue (Task 2):** Added `bg-bg` ground on `StaffReviewQueuePage` (and `StaffReviewWorkspacePage`) so dark-mode headings and counts never sit directly on `App.tsx`'s fixed light host background (`axe` 0 violations across all 3 looks).
- **Heading scale alignment with Compare panel (Task 3):** Unified workspace section `h2` headings to `20px` matching `CompareVersionsPanel` so the entire workspace + Compare tab holds strictly `<= 5` text sizes (`28, 20, 17, 15, 13`).
- **Compare dropdown truncation inside 3-column desktop workspace (caught by inspecting Gate 5 screenshots):** Switched `CompareVersionsPanel`'s 3-column round picker grid from viewport `lg:` to a CSS container query (`@container` + `@[46rem]:`) so full `"Submission #1 · Rev 1"` and `"Submission #2 · Rev 1"` labels never truncate inside the center review pane.
- **Two primary buttons across viewport on awaiting-review workspace (caught by inspecting Gate 5 metrics & screenshots):** Hid `AppHeader`'s `New tech pack` button while inside an open Staff Review Workspace (`activeNav === 'review_queue' && Boolean(routeSubmissionId)`), keeping `Start review` as the single primary button across the entire viewport (`primaryButtons === 1`).
- **Desktop Measurements table & tablet/phone polish (caught by inspecting Gate 5 screenshots):** Widened workspace container from `max-w-6xl` to `max-w-[1440px]` with balanced `12.5rem / 1fr / 21rem` grid so all 6 desktop Measurements columns + `Add feedback` fit cleanly without clipping; added `whitespace-nowrap` on row `Add feedback` buttons, full-width `Search measurements` on phones, `sm:grid-cols-2 lg:grid-cols-[1fr_16rem_auto]` on Queue filters for tablets, and plain shared `KIND_NAMES` (`Hoodies and sweatshirts`) instead of raw `hoodies_sweatshirts`.

## Not done, or left for later plans

- **Spring cleaning (Plan 6):** Retiring replaced legacy components (`DesignExplorationStudio.tsx`, `StaffReviewQueue.tsx`, `StaffReviewWorkspace.tsx`, `SubmissionComparisonView.tsx`, `CustomerSubmissionStudio.tsx`, `PdfPublishingStudio.tsx`, `PdfPageReading.tsx`, `SubmittedReadingCopyButton.tsx`, `ProjectDashboard.tsx`, `NotificationsDrawer.tsx`, `RenameProjectModal.tsx`, `AuthWorkspaceModal.tsx`, Plan 3 replaced panels), confirming zero `window.confirm`/`alert`/`prompt`, running `Knip`, and asking Hateem before touching `archive/` or untracked `.claude/`.
- **Admin console, System status, Audit log, Template management:** Parked (moving to Payload CMS later).
- **Light / Dark / High Contrast switcher:** Final gate (after Plan 6).
- **Usability run & real-person checks:** Cards written and set-up verified; the session is for Hateem to run.

## Decisions (Hateem)

- **Merge (`feature/redesign-5` → `main`):** yes (12 Dec 2026, Risk group 2). `main` fast-forwarded from `52aaabc` to `feature/redesign-5`; the branch is kept. Plan 6 (Spring Cleaning) starts on `feature/redesign-6` and waits for its own yes before merging.
