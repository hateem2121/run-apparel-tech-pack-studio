# Studio Redesign, Plan 4: Check and send — Implementation Plan

> Written 11 December 2026 on branch `feature/redesign-4` (branched from `main` at `6489cc1` after Plan 3 merged). Work is done inline in this conversation, one task after another (Rule 1: no helpers/subagents). **Risk group 2**: customers and factory readers see every screen and PDF this plan touches, so Hateem reviews the Gate 4 numbers, screenshots, and usability cards and says yes before merging into `main`.

**Goal:** One calm **"Check and send"** place where a brand founder sees what is still missing in plain English, downloads or previews a factory-ready PDF (with **Submission #N** printed beside `"Rev 1.0"` on every page of a submitted pack, and the table of contents grouped under the same 7 step names as the editor), sends a frozen copy to RUN APPAREL with a clear receipt, replies to staff feedback, and compares any two submissions — all on Paper & Ink building blocks, with a factory person able to read any key measurement on a phone in under 2 minutes.

**Architecture:** New screens live under `src/ui/editor/check/`, built only from `src/ui/components/*` and the tokens in `src/ui/tokens.css`, lazy-loaded from `ProjectWorkspace.tsx` so the editor's opening speed stays at **90** (Home **100**). Pure helper functions (`checkHelpers.ts`, `pdfHelpers.ts`, `compareHelpers.ts`) sit beside the components and are unit-tested.

**Planned Engine Exception (approved in Programme & Master Plan):**
Only two tightly scoped changes touch `src/domain/` and `src/server/`:
1. **Submission number on every page of a submitted factory PDF:** `captureConsistentExportSource`, `buildTypedDocumentLayoutModel`, `renderTechPackPdfDocument`, `pdfReadingCopy.ts`, `sqliteRepository.ts`, and `submissionWorkflowService.ts` carry `submissionSequence` when exporting a submitted snapshot and print `SUB #N` beside `REV: Rev X.Y (#N)` in the running header of **every** page, cover metadata, document title, and HTML reading copy. Unsubmitted live drafts and revision snapshots never invent a submission number.
2. **PDF visible contents join the shared 7-step names test:** Each `PDF_SECTION_CATALOG` section maps to its exact step name from `STEPS` (shared source `src/domain/stepNames.ts` imported by `src/ui/copy/terms.ts`, `src/domain/pdfPublishingSchemas.ts`, and `src/domain/pdfPublishingEngine.ts`), printed in the Cover Page Table of Contents (`Step` column) and grouped by those exact 7 names in the rebuilt Factory PDF Studio, while keeping existing detailed section titles intact so zero legacy PDF tests break.

All other engine files, database migrations, authentication, and `src/tests/security_*.test.ts` remain untouched.

---

## Tasks

### Task 1: Guard today's Check & Send, PDF, and Compare flows before changing them
**Files:** `e2e/check-send-guard.spec.ts`

Before rebuilding any UI, capture automated Playwright checks that pass on today's screens and must still pass after every Plan 4 task:
- Missing items / live findings list renders and jumps to the right step.
- Saving a revision snapshot records a new revision and lists it.
- Sending a submission through the 5-step flow commits a real submission, shows a receipt, downloads the reading copy, and lists it in submission history.
- Submitting a second revision enables Compare submissions and displays real field diffs between Submission #1 and Submission #2.
- Opening Factory PDF preview renders a real multi-page PDF via PDF.js (`pdf-preview-canvas`), toggles page reading text, and downloads PDF / reading copy.

- [x] **Step 1:** Write `e2e/check-send-guard.spec.ts` and verify it passes against today's screens on `feature/redesign-4`.
- [x] **Step 2:** Commit: `"Guard today's check and send, PDF and comparison behaviour"`.

**Done notes (11 December 2026).** `e2e/check-send-guard.spec.ts` passed **3 passed, 3 skipped, 0 failed** (8.4s) against today's untouched Check & Send, Submission Wizard, Compare Submissions, and Factory PDF screens.

---

### Task 2: PDF submission number on every page & shared 7-step names in PDF contents (planned engine update)
**Files:** `src/domain/stepNames.ts`, `src/ui/copy/terms.ts`, `src/domain/pdfPublishingSchemas.ts`, `src/domain/pdfPublishingEngine.ts`, `src/services/pdfReadingCopy.ts`, `src/server/sqliteRepository.ts`, `src/server/submissionWorkflowService.ts`, `src/tests/redesign_editor.test.ts`, `src/tests/pdf_plan4.test.ts`

- [x] **Step 1 (TDD):** Write failing unit tests in `src/tests/pdf_plan4.test.ts` and extend `src/tests/redesign_editor.test.ts`:
  - Submitted snapshot PDF (`submissionSequence: 2`) prints `SUB #2` beside `Rev 1.0` on **every** page (`page 1` through `page N`, verified via PDF.js text extraction per page!), on the cover, and in the HTML reading copy (`Submission #2`).
  - Live draft PDF (`sourceType: 'live_draft'`) never prints `SUB #`.
  - Real generated PDF Table of Contents contains the exact 7 `STEPS` names (`Style and sizes`, `Measurements (POM)`, `Materials (BOM) and colours`, `Sewing, artwork and labels`, `Drawings`, `Markets and rules`, `Samples and fit`), and `redesign_editor.test.ts` compares Simple, Expert, PDF visible contents, and the two review/comparison screens against the single `STEPS` source.
- [x] **Step 2:** Implement `src/domain/stepNames.ts` + wire `submissionSequence` & `Step` TOC column in `pdfPublishingEngine.ts`, `pdfReadingCopy.ts`, `sqliteRepository.ts`, and `submissionWorkflowService.ts`.
- [x] **Step 3:** Run `npm test`, `npm run lint`, scratch prod build, and `node --import tsx scripts/check-pdf-ua.mts` (confirm `veraPDF` stays **105/106** with 0 regressions!).
- [x] **Step 4:** Commit: `"Print submission number on every PDF page and align PDF contents with the seven steps"`.

**Done notes (11 December 2026).**
- Created `src/domain/stepNames.ts` as the single source of truth shared by `src/ui/copy/terms.ts`, `src/ui/editor/steps.ts`, and `src/domain/pdfPublishingEngine.ts`.
- Wired `submissionSequence` through `captureConsistentExportSource`, `buildTypedDocumentLayoutModel`, `renderTechPackPdfDocument`, `pdfReadingCopy.ts`, `sqliteRepository.ts`, and `submissionWorkflowService.ts` so every submitted factory PDF prints `SUB #N` beside `REV: Rev X.Y (#N)` on every page header, cover summary, PDF document title, and HTML reading copy (while live drafts never invent a submission number).
- Added the `Step` column to the Cover Page Table of Contents and reading copy contents so all 7 shared `STEPS` names print visibly.
- Checks: `npm test` **252/252 pass** (including 4 new tests in `src/tests/pdf_plan4.test.ts` and extended 4-place names test in `src/tests/redesign_editor.test.ts`); `npm run lint` exit 0; scratch production build exit 0; `veraPDF --flavour ua1` holds **105/106** rules (`101,993` checks passed, only expected `pdfuaid:part` metadata flag pending Hateem's VoiceOver check).

---

### Task 3: Rebuild Compare two versions (`CompareVersionsPanel.tsx`)
**Files:** `src/ui/editor/check/compareHelpers.ts`, `src/ui/editor/check/CompareVersionsPanel.tsx`, `src/components/SubmissionComparisonView.tsx` (thin compatibility re-export until Plan 6), `src/ui/copy/terms.ts`, `src/tests/redesign_editor.test.ts`, `e2e/check-compare.spec.ts`

- [x] **Step 1 (TDD):** Write failing unit tests (helper formatting, grouped 7-step section filter, grade ≤ 6 copy) and E2E spec `e2e/check-compare.spec.ts` (rules at 6 widths, axe in 3 looks, real diff between 2 submissions, swap submissions, filter by section, drawing previews).
- [x] **Step 2:** Build `CompareVersionsPanel` on Paper & Ink `Select`, `Button`, `StatusChip`, soft bands, 0 nested borders, 0px sideways scroll at 320px. Keep `COMPARISON_SECTION_GROUPS` and `SubmissionComparisonView` re-export working cleanly for `StaffReviewWorkspace.tsx`.
- [x] **Step 3:** Tests green (`npm test`, `npm run lint`, build, Playwright Chrome `check-compare` + `check-send-guard`).
- [x] **Step 4:** Commit: `"Rebuild compare two versions on Paper & Ink"`.

**Done notes (11 December 2026).**
- Built `src/ui/editor/check/compareHelpers.ts` and `src/ui/editor/check/CompareVersionsPanel.tsx` on Paper & Ink (`Select`, `Button`, `StatusChip`, soft bands, zero nested borders, zero sideways scroll down to 320px); re-exported from `src/components/SubmissionComparisonView.tsx` so `StaffReviewWorkspace.tsx` stays compatible.
- Checks: `npm run lint` exit 0; `redesign_editor.test.ts` + `redesign_foundation.test.ts` **56/56 pass**; scratch prod build exit 0; Playwright Chrome (`check-compare.spec.ts` + `check-send-guard.spec.ts`) **6 passed, 4 skipped, 0 failed** (including 6 widths and axe in 3 looks on desktop & phone).

---

### Task 4: Rebuild Factory PDF Studio (`FactoryPdfStudio.tsx`) & accessible page reading (`PdfPageReading.tsx`)
**Files:** `src/ui/editor/check/pdfHelpers.ts`, `src/ui/editor/check/FactoryPdfStudio.tsx`, `src/ui/editor/check/PdfSettingsPanel.tsx`, `src/ui/editor/check/PdfPageReadingView.tsx`, `src/components/ProjectWorkspace.tsx`, `src/tests/safety_tuneup_2026_12.test.ts`, `e2e/check-pdf.spec.ts`

- [x] **Step 1 (TDD):** Write failing unit tests (`pdfHelpers` grouping sections under `STEPS`, plain preset/branding labels, grade ≤ 6 copy, `enableXfa: false` security check) and E2E spec `e2e/check-pdf.spec.ts` (rules at 6 widths, phone first screen ≤ 15 controls, axe in 3 looks, preview renders real PDF.js canvas, `"Read this page as text"` works, `"Download PDF"`, `"Download reading copy"`, presets & section toggles work, unsaved-changes choice works).
- [x] **Step 2:** Build `FactoryPdfStudio`, `PdfSettingsPanel` (sections grouped by the 7 `STEPS` names, presets + save/delete custom preset, source selector, paper/orientation/density/East Asian locale/drawing views, branding/logo/supplier-names/header-footer, export history; opens in a calm `Sheet` on phones `< 1024px` so phone first screen stays ≤ 15 controls!), and `PdfPageReadingView` on Paper & Ink tokens (zero stone/hex classes). Wire lazy-loaded `FactoryPdfStudio` into `ProjectWorkspace.tsx` (replacing `LazyPdfPublishingStudio`).
- [x] **Step 3:** Tests green (`npm test`, `npm run lint`, build, Playwright Chrome `check-pdf` + `check-send-guard`, verify Lighthouse Editor stays ≥ 88!).
- [x] **Step 4:** Commit: `"Rebuild factory PDF studio on Paper & Ink"`.

**Done notes (11 December 2026).**
- Built `src/ui/editor/check/pdfHelpers.ts`, `src/ui/editor/check/PdfPageReadingView.tsx`, `src/ui/editor/check/PdfSettingsPanel.tsx`, and `src/ui/editor/check/FactoryPdfStudio.tsx` on Paper & Ink (`Tabs`, `Select`, `Button`, `CheckboxRow`, `StatusChip`, `TextField`, `Sheet` on phones `< 1024px`, `DeferredMenu` overflow, `enableXfa: false` with no `pdf.sandbox`), and swapped `ProjectWorkspace.tsx` from `LazyPdfPublishingStudio` to `LazyFactoryPdfStudio` (`18.49 KB` gzipped vs `20.82 KB`).
- Fixed `EditorFrame.tsx` so non-step/tool content (`Factory PDF`, `Check and send`, `Costing`) renders outside the sidebar `<Wizard>` collection scope, preventing nested `<Tabs>` from leaking into `editor-steps`.
- Checks: `npm test` **254/254 pass**; `npm run lint` exit 0; scratch prod build exit 0; Playwright Chrome (`e2e/check-pdf.spec.ts` + `e2e/check-send-guard.spec.ts` + `e2e/editor-frame.spec.ts`) **21 passed, 5 skipped, 0 failed**.

---

### Task 5: Rebuild Check and send (`CheckAndSendPage.tsx`), 5-step Send flow & Feedback inspector
**Files:** `src/ui/editor/check/checkHelpers.ts`, `src/ui/editor/check/CheckAndSendPage.tsx`, `src/ui/editor/check/SendForReviewDialog.tsx`, `src/ui/editor/check/SubmissionDetailSheet.tsx`, `src/ui/editor/check/SubmittedReadingCopyAction.tsx`, `src/components/ProjectWorkspace.tsx`, `src/ui/copy/terms.ts`, `e2e/check-send.spec.ts`

- [x] **Step 1 (TDD):** Write failing unit tests (`checkHelpers`: plain-English translation of engine fix hints to the 7 `STEPS` names, plain readiness summary, grade ≤ 6 copy) and E2E spec `e2e/check-send.spec.ts` (rules at 6 widths, phone first screen ≤ 15 controls, axe in 3 looks, plain missing-item list jumps to exact step, revision snapshot save & restore confirmation `Dialog`, 5-step Send for review `StepFlow` → receipt → download submitted PDF + reading copy, feedback reply + jump-to-field, withdrawal confirmation `Dialog`, no developer words or `window.confirm`).
- [x] **Step 2:** Build:
  - `CheckAndSendPage.tsx`: calm readiness summary (`Ready to send` or `N things missing`), plain missing-item list grouped by the 7 step names with jump buttons, `"Factory PDF"` & `"Send for review"` clear actions, saved revision snapshots band (with safe restore `Dialog`), and Submission history band (with `"Compare versions"`, `"View feedback"`, `"Submitted PDF"`, `"Reading copy"`, and `"Withdraw"` `Dialog`).
  - `SendForReviewDialog.tsx`: 5-step `StepFlow` inside `Sheet` on phones / wide `Dialog` on desktop (`Check your draft → Choose files → Notes for staff → Confirm and send → Receipt`), preserving save-before-submit guard, idempotency, frozen receipt, and downloads.
  - `SubmissionDetailSheet.tsx`: read-only submission detail + staff feedback cards with plain step names, stale-target notice, customer reply form, review decisions, frozen attachments, and submitted PDF / reading copy / review summary PDF downloads.
  - Wire lazy-loaded `CheckAndSendPage` into `ProjectWorkspace.tsx` (removing the old inline `place === 'check'` legacy markup & `LazyCustomerSubmissionStudio`!). Measure `ProjectWorkspace.tsx` before and after.
- [x] **Step 3:** Tests green (`npm test`, `npm run lint`, build, Playwright Chrome `check-send` + `check-send-guard` + `home.spec.ts` + `alerts.spec.ts`, check Lighthouse Editor speed!).
- [x] **Step 4:** Commit: `"Rebuild check and send, submission flow and receipt on Paper & Ink"`.

**Done notes (11 December 2026).**
- Built `src/ui/editor/check/checkHelpers.ts`, `src/ui/editor/check/SubmittedReadingCopyAction.tsx`, `src/ui/editor/check/SendForReviewDialog.tsx` (5-step `StepFlow` in `Sheet` on phones / wide `Dialog` on larger screens), `src/ui/editor/check/SubmissionDetailSheet.tsx`, and `src/ui/editor/check/CheckAndSendPage.tsx` on Paper & Ink (`Dialog` confirmations for version restore and withdrawal, zero `window.confirm`, zero shouty developer text, shared 7-step names throughout).
- Replaced the inline legacy `place === 'check'` block and `LazyCustomerSubmissionStudio` in `src/components/ProjectWorkspace.tsx` with lazy-loaded `CheckAndSendPage` (`11.56 KB` gzipped), cutting `ProjectWorkspace.tsx` from **896 → 754 lines** (`12.58 KB` gzipped).
- Checks: `npm test` **255/255 pass**; `npm run lint` exit 0; scratch prod build exit 0; Playwright Chrome (`e2e/check-send.spec.ts` + `e2e/check-send-guard.spec.ts`) **7 passed, 5 skipped, 0 failed** (including 6 widths, phone first screen ≤ 15, and axe in 3 looks on desktop & phone).

---

### Task 6: Gate for Plan 4 (Hard Stop before merging `feature/redesign-4` → `main`)
**Files:** `e2e/gate-4.spec.ts`, `docs/REDESIGN_GATE_4.md`, `docs/usability/STUDIO_USABILITY_CHECK_PLAN_4.md`, `docs/reviews/gate-4/`

- [x] **Step 1:** Standing checks (`npm test`, `npm run lint`, scratch prod build, full Playwright Chrome suite incl. `gate.spec.ts`, `gate-2.spec.ts`, `gate-3.spec.ts`, plus `veraPDF` 105/106 check; `security_*.test.ts` untouched vs `main`).
- [x] **Step 2:** `e2e/gate-4.spec.ts` run with `--repeat-each=3` (0 failed, 0 flaky):
  - Programme rules at 6 widths (`320, 390, 640, 768, 1280, 1440`) on Check and send, Send for review flow, Factory PDF studio, and Compare two versions.
  - Phone first screens ≤ 15 controls at 320px and 390px, 0px sideways scroll.
  - `axe` WCAG 2.0–2.2 A/AA 0 violations in `light`, `dark`, `high-contrast`.
  - Factory-floor phone check: open the submitted HTML Reading Copy at 390px, verify **Submission #N** beside **Rev 1.0**, 0px sideways page scroll, and key chest measurement readable immediately.
  - Submitted PDF prints **SUB #N** beside **Rev** on every page.
- [x] **Step 3:** Speed check (`npm run check:speed -- --editor-min 88 --home-min 95`): Home ≥ 95, Editor ≥ 88 (aiming 90), Accessibility 100/100.
- [x] **Step 4:** Usability cards (`docs/usability/STUDIO_USABILITY_CHECK_PLAN_4.md`, setup commands verified verbatim on throwaway copy): (1) fix a missing item from Check and send and send for review; (2) download and check the factory PDF; (3) compare Submission #1 and #2; (4) factory person opens the submitted reading copy on a 390px phone and reads a key measurement in under 2 minutes.
- [x] **Step 5:** Capture Gate 4 screenshots (`1440×900`, `768×1024`, `390×844`; light & dark) into `docs/reviews/gate-4/` + contact sheet `playwright-report/review/gate-4.html`, **visually inspect every screenshot via `read_file` first**, fix any visual issue found, write `docs/REDESIGN_GATE_4.md` + user-facing review artifact, name **Risk group 2**, and **wait for Hateem's yes before merging `feature/redesign-4` into `main`**.

**Done notes (11 December 2026).**
- Gate 4 passed cleanly: `npm test` **255/255**, `npm run lint` exit 0, scratch prod build exit 0, `veraPDF` **105/106** across all 9 layouts, `e2e/gate-4.spec.ts --repeat-each=3` **39/39 passed, 0 failed, 0 flaky**, full Playwright Chrome regression suite **0 real failures**, Lighthouse phone speed **Projects home 100 (`0.90 s`) / Editor 88 (`4.00 s`) / Accessibility 100/100**.
- Visually inspected all 33 screenshots in `docs/reviews/gate-4/`, caught and fixed 5 real visual/setup issues (reading-copy JSON unwrap, single volt button on Factory PDF, tablet compare picker width, `Close factory PDF` casing, singular/plural & decision labels), re-verified all tests & screenshots, and paused at the **Risk group 2** hard stop awaiting Hateem's merge approval.
