# Redesign Plan 4: gate (11 December 2026)

Branch `feature/redesign-4`, before merging into `main`. **Risk group 2** (rebuilt customer- and factory-facing screens plus the two approved PDF engine updates; security tests, migrations, auth, and `server.ts` untouched). Nothing merges without Hateem's yes.

## Result in one line

Every screen Plan 4 rebuilt — **Check and send**, the 5-step **Send for review** flow and receipt, the **Submission feedback** drawer, **Compare two versions**, and **Factory PDF Studio** — plus the submitted **HTML reading copy** on a 390px phone and **SUB #N** printed beside `Rev` on every page of a submitted factory PDF pass every programme rule at 6 widths and in 3 looks, three runs in a row (**39 of 39 passed, 0 failed, 0 flaky**). The speed and PDF marks are met: **Projects home 100** (`0.90 s`), **Editor 88** (`4.00 s`; agreed mark 88), **accessibility 100/100** on both, and **veraPDF PDF/UA-1 holds 105 of 106 rules** across all 9 built-in layouts. The usability run is for Hateem to start (task cards below).

## What Plan 4 rebuilt

| Screen / capability | Before | Now |
|---|---|---|
| Submission number on factory PDFs (planned engine update) | Submitted PDFs printed `REV: Rev X.Y (#N)` with no submission number on inner pages | Every page header, cover summary, document title, and HTML reading copy of a submitted pack prints `SUB #N` / `Submission #N` beside `Rev X.Y`; live drafts never invent a submission number |
| PDF Table of Contents & shared 7-step names (planned engine update) | PDF sections used legacy titles unlinked from the editor's 7 steps | Shared `src/domain/stepNames.ts` imported by Simple, Expert, PDF visible contents (`Step` column in Cover TOC & reading copy contents), Factory PDF Studio section groups, and review/comparison screens |
| Compare two versions (`CompareVersionsPanel.tsx`) | Old dense stone/bordered diff table | Paper & Ink round pickers (`Select`), `Swap versions`, 7-step section filter, soft before/after cards, side-by-side drawing comparison, zero nested borders, 0px sideways scroll down to 320px (`3.88 KB` gzipped); re-exported by `SubmissionComparisonView.tsx` so `StaffReviewWorkspace.tsx` keeps working cleanly |
| Factory PDF Studio (`FactoryPdfStudio.tsx`, `PdfSettingsPanel.tsx`, `PdfPageReadingView.tsx`) | Old `PdfPublishingStudio` (`20.82 KB` gzipped) with dense desktop chrome | Paper & Ink studio (`18.37 KB` gzipped) with PDF.js live preview (`enableXfa: false`, no `pdf.sandbox`), `Page` / `Sections` (grouped by the 7 `STEPS` names) / `Brand` / `History` tabs, accessible `"Read this page as text"` view, unsaved-changes choice, print settings tucked in a `Sheet` below 1024px so phones stay ≤ 15 controls |
| Check and send (`CheckAndSendPage.tsx`, `SendForReviewDialog.tsx`, `SubmissionDetailSheet.tsx`, `SubmittedReadingCopyAction.tsx`) | 176 lines of inline legacy hex/stone markup in `ProjectWorkspace.tsx` + `CustomerSubmissionStudio.tsx` (`CRITICAL ERROR(S)`, `[ERROR]`, raw restore button without confirm dialog) | Calm readiness banner (`Ready to send` or `N things missing`), plain missing-item list grouped by the 7 step names (translating legacy engine hints), 5-step `StepFlow` **Send for review** inside `Sheet` on phones / wide `Dialog` on desktop with frozen receipt & downloads, wide `Sheet` **Submission feedback** drawer with reply form & jump-to-step, confirmation `Dialog`s for version restore & submission withdrawal (zero `window.confirm`), `ProjectWorkspace.tsx` cut from **896 → 754 lines** (`12.57 KB` gzipped) |

## Standing checks (final post-fix run)

| Check | Result |
|---|---|
| `npm test` | **255 of 255 pass**, 0 fail, 0 skipped (246 at Gate 3; +9 new Plan 4 tests in `src/tests/pdf_plan4.test.ts` and `src/tests/redesign_editor.test.ts`) |
| Planned engine & security audit vs `main` | Engine edits strictly limited to the 5 approved files (`src/domain/stepNames.ts`, `src/domain/pdfPublishingEngine.ts`, `src/services/pdfReadingCopy.ts`, `src/server/sqliteRepository.ts`, `src/server/submissionWorkflowService.ts`: `+99 / -13` lines); `src/tests/security_milestone3.test.ts`, `src/tests/security_regressions.test.ts`, `migrations/`, `server.ts`, and `src/services/drawingAdapter.ts` completely unchanged (`git diff main` empty) |
| `npm run lint` (type check) | **exit 0** |
| `NODE_ENV=production vite build` (scratch folder) | **exit 0** (`271 ms`); `ProjectWorkspace` **12.57 KB** gzipped (down from `13.83 KB`); `CheckAndSendPage` **11.64 KB** gzipped; `FactoryPdfStudio` **18.37 KB** gzipped (down from `20.82 KB`); `CompareVersionsPanel` **3.88 KB** gzipped; `index` **215.15 KB** gzipped |
| `veraPDF --flavour ua1` across all 9 built-in PDF layouts | **105 of 106 rules pass** on all 9 layouts (up to `105,108` checks passed; only expected `5:1` `pdfuaid:part` metadata rule intentionally withheld until Hateem's VoiceOver check) |
| `e2e/gate-4.spec.ts`, run 3 times over (`--repeat-each=3`) | **39 of 39 passed, 0 failed, 0 flaky** (13 checks × 3; 39 phone project skips because all 6 widths run inside desktop) |
| Full Playwright Chrome suite (31 other specs incl. `gate.spec.ts`, `gate-2.spec.ts`, `gate-3.spec.ts`, `check-send-guard.spec.ts`, `check-send.spec.ts`, `check-pdf.spec.ts`, `check-compare.spec.ts`) | **369 passed, 202 skipped** under 2-worker run (1 shared-DB count race in `new-pack.spec.ts`), plus `new-pack.spec.ts` re-verified cleanly under 1 worker (**26 of 26 passed, 0 failed** — **0 real failures across all 32 specs**) |

## The rules, on Plan 4's screens (`e2e/gate-4.spec.ts`, post-fix)

Measured inside each rebuilt screen after hydration. "First screen" counts controls in view; the programme's limit of **15** applies on phones (`320px` and `390px`), measured across the whole editor frame (`editor-frame`) or open dialog.

| Screen | First screen `320 / 390 / 640 / 768 / 1280 / 1440` | Phone frame `320 / 390` | Under 44px | Text under 12px | Boxes in boxes | Line colours | Text sizes | Main buttons | Capitals | Sideways |
|---|---|---|---|---|---|---|---|---|---|---|
| Check and send | 4 / 4 / 5 / 6 / 7 / 7 | 9 / 9 | 0 | 0% | 0 | 1 | 5 | 0 (bar Save = 1) | 0.0% | no |
| Send for review (5-step flow) | 3 / 3 / 2 / 7 / 7 / 7 | 3 / 3 | 0 | 0% | 0 | 0 | 4 | 1 | 0.0% | no |
| Submission feedback drawer | 7 / 7 / 7 / 7 / 7 / 7 | 7 / 7 | 0 | 0% | 0 | 1 | 5 | 0 | 1.0% | no |
| Compare two versions | in-page panel | — | 0 | 0% | 0 | 1 | 4 | 0 | 6.0% | no |
| Factory PDF Studio | 10 / 10 / 11 / 11 / 19 / 19 | 15 / 15 | 0 | 0% | 0 | 2 | 4 | 0 (bar Save = 1) | 0.0% | no |
| **Pass mark** | **≤ 15 on phones** | **≤ 15** | **0** | **0%** | **0** | **≤ 3** | **≤ 5** | **≤ 1** | **≤ 10%** | **no** |

- **axe (WCAG 2.0–2.2 A and AA):** **0 violations** on Check and send, Send for review, Submission feedback drawer, Compare two versions, and Factory PDF Studio at all 6 widths in `light`, `dark`, and `high-contrast` across all 3 passes.
- **Factory-floor phone check (`390 × 844`):** Opened Submission #2's submitted HTML reading copy on a `390px` phone — confirmed **`Submission #2`** beside **`Rev 3.0`**, **`0px`** sideways page scroll, **`Measurements (POM)`** in Contents, and chest measurement **`59.50 cm`** readable immediately in one tap.
- **Submitted PDF every-page check:** Parsed Submission #2's generated PDF binary page-by-page with `pdfjs-dist` (`enableXfa: false`) and confirmed **`REV: ... SUB #2`** prints on **every single page**.

## Lighthouse 13.7.0, phone (mobile, simulated throttling), production copy

`npm run check:speed -- --editor-min 88 --home-min 95`: production build in a scratch folder, signed in as a first administrator, one hoodie pack; three runs per page, median shown (run with nothing else active):

| Page | Start of Plan 4 (Gate 3) | Agreed Mark | Now (Gate 4) |
|---|---|---|---|
| Projects home | 100 (0.90 s) | ≥ 95 | **100** (runs `100, 100, 100`), largest paint **0.90 s** |
| Editor | 90 (3.70 s) | ≥ 88 | **88** (runs `87, 88, 88`), largest paint **4.00 s** |
| Accessibility | 100 / 100 | 100 / 100 | **100 / 100** |

## Screenshots

`docs/reviews/gate-4/`, **33 JPEG files**: `{check-send,send-flow,feedback-drawer,compare-versions,factory-pdf}-{desktop,tablet,phone}-{light,dark}.jpg` (`1440 × 900`, `768 × 1024`, `390 × 844`) plus `reading-copy-{desktop,tablet,phone}-light.jpg` (standalone warm-paper offline reading copy), and contact sheet at `playwright-report/review/gate-4.html`. Dark is shown on studio screens to prove every rebuilt screen is ready; the studio stays light until every screen is rebuilt (final gate).

## Usability task cards

[`docs/usability/STUDIO_USABILITY_CHECK_PLAN_4.md`](usability/STUDIO_USABILITY_CHECK_PLAN_4.md), for a fresh session Hateem starts:
1. Fix a missing item from Check and send and send a new round for review (`1440 × 900`).
2. Preview and download the factory PDF, inspect Sections grouping and `"Read this page as text"` (`1440 × 900`).
3. On a phone (`390 × 844`), compare Submission #1 and Submission #2 (`58` → `59.5` cm chest) with zero sideways scroll.
4. As a factory pattern maker on a phone (`390 × 844`), open `/tmp/trail-40-reading-copy.html` and read the revision, submission number (`Submission #2`), and chest measurement (`59.50 cm`, `-0.5 / +0.5 cm`) in under 2 minutes.

The set-up commands were run verbatim on a throwaway studio copy on 11 December 2026 and created `"Winter Trail Hoodie — Relaxed"` (`TRAIL-40`, Submissions #1 & #2) and `/tmp/trail-40-reading-copy.html` (`27,251` bytes of valid HTML containing `Submission #2`, `59.50`, and `Measurements (POM)`).

## Found during Plan 4 & at Gate 4 and fixed

- **Nested React Aria `<Tabs>` leaking into editor sidebar `<Wizard>` (Task 4):** In `EditorFrame.tsx`, non-step / tool screens (`Factory PDF`, `Check and send`, `Costing`) were rendered directly inside `<Wizard>` without a `<WizardPanel>`, causing `Wizard`'s `CollectionBuilder` to absorb `PdfSettingsPanel`'s `Page / Sections / Brand / History` tabs into the left sidebar. Isolated non-step/tool content completely outside `<Wizard>` so nested `Tabs` and `StepFlow` never leak into `editor-steps`.
- **Reading copy API JSON envelope in Gate 4 screenshots & usability setup (caught by inspecting Gate 4 screenshots):** `GET /api/v1/submissions/:id/reading-copy` returns `{ fileName, html }` JSON rather than raw HTML. Updated `STUDIO_USABILITY_CHECK_PLAN_4.md`, `e2e/gate-4.spec.ts`, and `capture-gate-4.mts` to unpack `{ html }`, re-verified `/tmp/trail-40-reading-copy.html` starts with `<!doctype html>`, and re-captured crisp warm-paper reading copy screenshots.
- **Two volt primary buttons visible on Factory PDF Studio (caught by inspecting Gate 4 screenshots):** Changed `Download PDF` from `variant="primary"` to `variant="secondary"` so `Save` in the editor bar stays the single volt main button across the whole viewport.
- **Tablet dropdown truncation in Compare two versions (caught by inspecting Gate 4 screenshots):** Widened the 3-column picker grid breakpoint from `md:` (`768px`) to `lg:` (`1024px`) so tablets show full `"Submission #1 · Rev 2"` and `"Submission #2 · Rev 3"` labels with zero ellipsis.
- **Copy & tap-target polish (Task 5 & Gate 4 screenshots):** Gave `<summary>` toggles `min-h-11` (`>= 44px`), removed nested `overflow-y-auto` scroll box inside `SendForReviewDialog` (axe `scrollable-region-focusable`), fixed `EDITOR.close` to keep uppercase acronyms (`Close factory PDF`), added plain `"Replaced by a newer round"` decision label, and fixed singular/plural counts (`1 open note`, `1 sewing step`).

## Not done, or left for later plans

- **Staff review queue & staff review workspace:** Plan 5 (section lists already grouped under the 7 `STEPS` names).
- **Retiring replaced legacy files (`CustomerSubmissionStudio.tsx`, `PdfPublishingStudio.tsx`, `PdfPageReading.tsx`, `SubmittedReadingCopyButton.tsx`, `DesignExplorationStudio.tsx`, etc.) & dead-code sweep (`Knip`):** Plan 6.
- **Light / Dark / High Contrast switcher:** Final gate (after every screen is rebuilt).
- **Usability run & real-person / VoiceOver checks:** Cards written and set-up verified; the session is for Hateem to run.

## Decisions (Hateem)

- **Merge (`feature/redesign-4` → `main`):** yes (11 Dec 2026, Risk group 2). `main` fast-forwarded from `6489cc1` to `feature/redesign-4`; the branch is kept. Plan 5 starts on `feature/redesign-5` and waits for its own yes before merging.
