# Studio Redesign, Plan 6: Spring Cleaning — Implementation Plan

> Written 12 December 2026 on branch `feature/redesign-6` (branched from `main` at `9a831eb` after Plan 5 merged). Work is done inline in this conversation, one task after another (Rule 1: no helpers/subagents). **Nothing touches `archive/` or untracked `.claude/` without Hateem's explicit yes**, and **zero lines** are changed in `src/domain/`, `src/server/`, `migrations/`, `server.ts`, `src/services/drawingAdapter.ts`, or `src/tests/security_*.test.ts`.

**Goal:** Remove all ~14,850 lines of dead prototype and replaced legacy UI code left over from Plans 2–5, lock in a permanent zero-browser-pop-up (`window.confirm`/`alert`/`prompt`) guard test, trim unused CSS leftovers from `src/index.css` without breaking the 4 parked screens (Admin console, System status, Audit log, Template management — moving to Payload CMS later), add a clean `knip.json` config and confirm **0 unused files, 0 unused dependencies, and 0 unused `src/ui/` exports** with Knip `v6.51.1`, and publish a clear `docs/INDEX.md` map of all studio docs.

**Kept on purpose (still active or parked for Payload CMS):**
- `src/components/AuthWorkspaceModal.tsx` (Admin console `Manage access` modal)
- `src/components/TemplateLibraryStudio.tsx` (Template management)
- `src/components/SystemGovernanceView.tsx` (System status & Audit log)
- `src/components/ProjectWorkspace.tsx` (Active 754-line editor state & lazy step router)
- `src/components/MeasurementCodeDialog.tsx`, `src/components/MeasurementRemovalDialog.tsx`, `src/components/useMediaQuery.ts`, `src/components/useModalFocus.ts` (Active helpers/dialogs)

---

## Tasks

### Task 1: Delete `DesignExplorationStudio.tsx` and 25 replaced legacy components (~14,850 lines)
**Files removed (26):**
- Prototype: `src/components/DesignExplorationStudio.tsx` (plus remove `design_concepts` route & `"Design prototypes"` menu link from `src/App.tsx` and `src/ui/shell/AppHeader.tsx`)
- Replaced Plan 2 screens: `ProjectDashboard.tsx`, `NotificationsDrawer.tsx`, `RenameProjectModal.tsx`
- Replaced Plan 3 screens: `TechnicalDrawingStudio.tsx`, `DrawingLinkPicker.tsx`, `DocumentImportStudio.tsx`, `ManufacturingSpecPanels.tsx`, `SampleRoundsPanel.tsx`, `CompliancePanel.tsx`, `ProductSafetyTabs.tsx`, `LabelSheetsTab.tsx`, `CostingPanel.tsx`, `ColourApprovalPanel.tsx`, `ThreeDPanel.tsx`, `FactoryCommentsPanel.tsx`, `PartSizeAmountsButton.tsx`, `complianceFields.tsx`, `MeasurementPageNavigation.tsx`
- Replaced Plan 4 screens: `PdfPublishingStudio.tsx`, `PdfPageReading.tsx`, `CustomerSubmissionStudio.tsx`, `SubmittedReadingCopyButton.tsx`, `SubmissionComparisonView.tsx`
- Replaced Plan 5 screens: `StaffReviewQueue.tsx`, `StaffReviewWorkspace.tsx`

**Files updated:** `src/App.tsx`, `src/ui/shell/AppHeader.tsx`, `src/tests/redesign_editor.test.ts` (import `FEEDBACK_SECTION_GROUPS` and `COMPARISON_SECTION_GROUPS` directly from `src/ui/review/reviewHelpers.ts` and `src/ui/editor/check/compareHelpers.ts`).

- [x] **Step 1:** Remove `design_concepts` from `App.tsx` and `AppHeader.tsx`, update the 2 imports in `redesign_editor.test.ts`, and delete all 26 dead component files.
- [x] **Step 2:** Verify `npm run lint`, `npm test`, scratch prod build, and Playwright Chrome (`shell.spec.ts`, `home.spec.ts`, `editor-names.spec.ts`, `staff-review-queue.spec.ts`).
- [x] **Step 3:** Commit: `"Remove prototype studio and 25 replaced legacy components"`.

**Done notes (12 December 2026).** Deleted 26 replaced/prototype files (**~14,850 lines** removed); `index.css` bundle dropped immediately from `76.42 kB` (`14.90 kB` gzip) → `53.08 kB` (`10.92 kB` gzip), `npm run lint` exit 0, scratch prod build exit 0 (`256 ms`), unit tests 47/47 pass, Playwright Chrome (`shell` + `home` + `editor-names`) 48 passed / 18 skipped / 0 failed.

---

### Task 2: Permanent zero-pop-up & spring-cleaning guard tests + clean dead CSS in `src/index.css`
**Files:** `src/index.css`, `src/tests/redesign_editor.test.ts`

- [x] **Step 1:** Remove dead legacy CSS custom properties and unused classes (`--surface-selected`, `--text-secondary`, `--text-on-ink`, `--border-ink`, `--border-hairline`, `--status-*`, `.font-serif-editorial`, `.studio-header`, `[data-ink-panel]`) from `src/index.css`, while keeping `.studio-primary` / `.studio-secondary` and touch rules for the 4 parked screens.
- [x] **Step 2:** Add a permanent Plan 6 guard test in `src/tests/redesign_editor.test.ts` asserting:
  1. Zero `window.confirm` / `window.alert` / `window.prompt` calls anywhere in `src/` (outside `src/tests/`).
  2. Zero `DesignExplorationStudio` / `design_concepts` references in `src/`.
  3. Only the 8 intentional files remain in `src/components/`.
- [x] **Step 3:** Verify `npm run lint`, `npm test`, scratch prod build, and commit: `"Clean dead CSS leftovers and lock zero native pop-up guard"`.

**Done notes (12 December 2026).** Trimmed 55 lines of dead CSS tokens/rules from `src/index.css` (aligned `body` to `var(--color-bg)`/`var(--color-text)`), added permanent Plan 6 zero-pop-up & component-hygiene guard test (48/48 pass), `npm run lint` exit 0, build exit 0 (`266 ms`).

---

### Task 3: Configure Knip `v6.51.1` (`knip.json`) and clean remaining dead `src/ui/` exports
**Files:** `knip.json`, plus any `src/ui/` files with genuinely unused exports.

- [x] **Step 1:** Create a clean `knip.json` registering real entry points (`src/main.tsx`, `server.ts`, `scripts/*.{mjs,mts}`, `src/tests/*.test.ts`, `e2e/*.spec.ts`) and ignoring `archive/**`.
- [x] **Step 2:** Run `npx -y knip@6.51.1 --no-progress`, inspect every remaining finding in `src/ui/`, remove any genuinely unused exports or dead helpers, and confirm **0 unused files, 0 unused dependencies, and 0 unused `src/ui/` exports** (keeping intentional public domain/server APIs untouched because `src/domain/` and `src/server/` stay frozen).
- [x] **Step 3:** Verify `npm run lint`, `npm test`, scratch prod build, and commit: `"Add Knip config and remove remaining unused UI exports"`.

**Done notes (12 December 2026).** Added `knip.json` and cleaned all 16 unused UI exports/types across `src/ui/`; `npx -y knip@6.51.1 --no-progress --include files,dependencies,unlisted,binaries` exits 0 with zero hints, and full JSON audit confirms **0 unused files** and **0 `src/ui/` + `src/components/` issues**.

---

### Task 4: Tidy `docs/` with a clear `docs/INDEX.md` map (without deleting historical records)
**Files:** `docs/INDEX.md`

- [x] **Step 1:** Write `docs/INDEX.md` grouping the 130+ markdown files into clear sections (Current Redesign Plans & Gates, Usability Check Cards, Setup & Run, Core Architecture & Security, PDF & Compliance, Historical Milestone Specs) so any teammate finds the right document immediately.
- [x] **Step 2:** Commit: `"Add docs/INDEX.md map to organise studio documentation"`.

**Done notes (12 December 2026).** Created `docs/INDEX.md` organizing all active redesign plans/gates, usability check cards, core engine/security docs, and historical milestone specs cleanly without deleting any audit history.

---

### Task 5: Gate for Plan 6 (Hard Stop before merging `feature/redesign-6` → `main`)
**Files:** `docs/REDESIGN_GATE_6.md`

- [x] **Step 1:** Standing checks: `npm test`, `npm run lint`, scratch prod build, `npx -y knip@6.51.1 --no-progress` clean on active files/UI, and `git diff --stat main -- src/domain/ src/server/ migrations/ server.ts src/services/drawingAdapter.ts src/tests/security_milestone3.test.ts src/tests/security_regressions.test.ts` completely empty.
- [x] **Step 2:** Full Playwright Chrome regression across all 38 specs (0 real failures).
- [x] **Step 3:** Standalone Lighthouse phone speed check (`npm run check:speed -- --editor-min 88 --home-min 95`): Home ≥ 95, Editor ≥ 88, Accessibility 100/100.
- [x] **Step 4:** Write `docs/REDESIGN_GATE_6.md` + user-facing `<artifactDir>/gate_6_review.md` summarizing lines removed, Knip results, test/speed scores, and **asking Hateem**:
  1. Yes to merge `feature/redesign-6` → `main` and proceed to **Phase 5 (Final Gate: Unlock Light / Dark / High Contrast)**?
  2. Keep or remove `archive/` (`43 MB`) and untracked `.claude/` (`4 KB`)?

**Done notes (12 December 2026).** Gate 6 passed every check: `npm test` 258/258, `npm run lint` exit 0, scratch prod build exit 0 (`241 ms`, `index.css` −32% to `10.69 kB` gzipped), Knip `v6.51.1` **0 unused files / 0 unused dependencies / 0 unused UI exports**, all 38 Playwright Chrome specs **410 passed, 236 skipped, 0 failed**, Lighthouse phone **Projects home 100** (`0.75 s`), **Editor 89** (`3.85 s`), **Accessibility 100/100**. Waiting for Hateem's yes before merging `feature/redesign-6` → `main` and for his choice on `archive/` and `.claude/`.
