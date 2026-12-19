# Redesign Plan 3: gate (11 December 2026)

Branch `feature/redesign-3`, before merging into `main`. **Risk group 2** (rebuilt screens and user flows; engine, storage, auth and server untouched). Nothing merges without Hateem's yes.

## Result in one line

Every screen Plan 3 rebuilt — the editor frame, all seven steps in Simple and Expert view, Check and send's entry, Bring in a file, and Costing (staff only) — passes every programme rule at 6 widths and in 3 looks, three runs in a row (**63 of 63 passed, 0 failed, 0 flaky**). The speed marks are met: **editor 90** (runs `90, 90, 90`; agreed mark 88, original mark 90), **Projects home 100** (runs `100, 100, 100`), **accessibility 100** on both. The usability run is for Hateem to start (task cards below).

## What Plan 3 rebuilt

| Screen | Before | Now |
|---|---|---|
| Step names & frame (`EditorFrame.tsx`) | Old 5-chapter nav, 31–43 controls on first screen, 2-row header on narrow widths, `"Guided editor"` / `"Professional"` labels, `"Complete Dossier View"` | Single-source `STEPS` list (`src/ui/copy/terms.ts`), React Aria `Wizard` with `allowsSelectingIncompleteSteps` and engine-driven `completedKeys`, one-row sticky bar (`<= 64px` desktop, `<= 56px` phone), single main button (`Save`), `Simple` / `Expert` toggle, mobile `"Step N of 7"` menu, `220ms` step transition (`0ms` under reduced motion) |
| Pack-wide Undo / Redo | Measurements table only | One pack-wide undo/redo stack across all 7 steps (`Cmd/Ctrl+Z`, `Shift+Cmd/Ctrl+Z`, bar buttons, mobile `Redo` under `More`), coalescing rapid typing bursts and jumping back to the step where the undone change was made |
| Step 1: Style and sizes | Dense uppercase cards, inline raw fields | Plain names first (`Product name`, `Style code`, `Short summary`), starting size selector with preview `Dialog` before re-grading, `Add or remove sizes` `Sheet`, size system notes |
| Step 2: Measurements (Expert) + retired `"All settings"` | Legacy ~1,200-line `"All settings"` table still living inside `ProjectWorkspace.tsx` | All legacy tools moved directly into `MeasurementTable` (`SearchField`, `MeasurementSettingsSheet` with code dialog, grading rules/step/formula, linked `Pin (N)` badges, removal dialog, `BulkCheckSheet`, `Recalculate sizes`, `VAL-GRD-006` banner); `"All settings"` retired; `ProjectWorkspace.tsx` cut from **5,038 lines → 896 lines** |
| Step 3: Materials (BOM) and colours | Separate tabs with `window.confirm` browser pop-ups; lab dips in Step 7 | Calm Materials, Parts (BOM), and Colours & lab dips bands in Simple view (edit in `Sheet`); TanStack tables with spreadsheet paste in Expert view; unit-change and removal `Dialog`s (zero `window.confirm`) |
| Step 4: Sewing, artwork and labels | Long dense pages with raw ISO stitch codes first | Five calm tabs (`Sewing`, `Artwork`, `Labels and care`, `Packing`, `Quality`), plain stitch descriptions before ISO codes, legal market label sheets (EU, US, CA, SA) in legal languages |
| Step 5: Drawings | Heavy CAD chrome, drag-only pinning | Clean Paper & Ink drawing canvas (`DrawingCanvas.tsx`) with numbered 44px+ pins, keyboard-only `Add a pin` `Sheet`, Drawing tools `Sheet`, extra details (`Custom sections`) and attachments (`PDF, PNG, JPG or SVG, up to 5 MB`) |
| Step 6: Markets and rules | All compliance fields shown at once | Tick where you sell first; only rules for chosen markets appear (EU, UK, US, CA, SA, UAE), finished weights per size, per-material chemical & certificate `Sheet`, product passport `Sheet`, Dec 2026 France PFAS & UK CMA hints |
| Step 7: Samples and fit | Dense tables, narrow inputs, buried comments & 3D | Sample round cards with `One at a time` / `All measurements` toggle, ≥96px wide immediate number boxes, plain-word tolerance chips (`Over/Under/Within allowed difference`), `"Apply agreed changes"` preview `Dialog`, factory comments + JSON import, 3D style files & U3M linking |
| Bring in a file (Import) | Old multi-tab `DocumentImportStudio` | Five-step `StepFlow` (`Choose a file → Check what we read → Match the columns → Check the changes → Bring them in`) in `Sheet` on phones / wide `Dialog` on desktop, plus `Past imports` under `More` with `"Undo this import"` confirmation `Dialog` |
| Costing (staff only) | Desktop-only wide table that scrolled phones sideways | Staff-only page after `Check and send` (hidden from customers; API stays 403), totals in both plain words and numbers, desktop table / mobile cards (0px sideways scroll at 320px), CSV export, factory quotes |

## Standing checks (final post-fix run, nothing else running)

| Check | Result |
|---|---|
| `npm test` | **246 of 246 pass**, 0 fail, 0 skipped (196 at the start of Plan 3); `src/tests/security_milestone3.test.ts`, `src/tests/security_regressions.test.ts`, `src/domain/`, `migrations/`, `server.ts`, and `src/services/drawingAdapter.ts` are completely unchanged vs `main` (`git diff main` empty) |
| `npm run lint` (type check) | **exit 0** |
| `NODE_ENV=production vite build` (scratch folder) | **exit 0**; start-up `index` chunk **213.69 KB** gzipped; `ProjectWorkspace` chunk **13.83 KB** gzipped (down from 45.87 KB) |
| Full Playwright Chrome suite (`e2e/*.spec.ts`, incl. `gate.spec.ts` & `gate-2.spec.ts`) | **363 passed, 199 skipped** (width/project-specific checks), **0 failed** (pre-visual-polish run); post-fix targeted regression across all modified components + Plan 1 `gate.spec.ts`: **63 passed, 39 skipped, 0 failed** |
| `e2e/gate-3.spec.ts`, run 3 times over (`--repeat-each=3`, post-fix) | **63 of 63 passed, 0 failed, 0 flaky** (21 checks × 3; 63 phone project skips because all 6 widths run inside desktop) |

## The rules, on Plan 3's screens (`e2e/gate-3.spec.ts`, post-fix)

Measured inside each rebuilt screen after every lazy-loaded chunk finishes hydrating. "First screen" counts controls in view; the programme's limit of **15** applies on phones (`320px` and `390px`), measured across the whole editor frame (`editor-frame`) or open dialog.

| Screen | First screen `320 / 390 / 640 / 768 / 1280 / 1440` | Phone frame `320 / 390` | Under 44px | Text under 12px | Boxes in boxes | Line colours | Text sizes | Main buttons | Capitals | Sideways |
|---|---|---|---|---|---|---|---|---|---|---|
| Editor bar | 4 / 4 / 5 / 7 / 7 / 7 | — | 0 | 0% | 0 | 1 | 3 | 1 | 0% | no |
| Step nav / Check & send entry | 1 / 1 / 1 / 1 / 8 / 8 (menu: 8) | — | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no |
| Step 1: Style (Simple / Expert) | 4 / 4 / 6 / 5 / 6 / 6 | 9 / 9 | 0 | 0% | 0 | 2 | 3 | 0 | 0% | no |
| Step 2: Measurements (Simple) | 3 / 3 / 3 / 3 / 3 / 3 | 8 / 8 | 0 | 0% | 0 | 1 | 4 | 1 | 0% | no |
| Step 2: Measurements (Expert) | 7 / 7 / 7 / 7 / 7 / 7 | 12 / 12 | 0 | 0% | 0 | 2 | 4 | 0 | 0% | no |
| Step 3: Materials (Simple) | 3 / 4 / 5 / 6 / 6 / 6 | 8 / 9 | 0 | 0% | 0 | 1 | 4 | 0 | 0% | no |
| Step 3: Materials (Expert) | 7 / 9 / 11 / 12 / 14 / 18 | 12 / 14 | 0 | 0% | 0 | 2 | 3 | 0 | 0% | no |
| Step 4: Sewing (Simple) | 8 / 10 / 10 / 10 / 10 / 10 | 13 / 15 | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no |
| Step 4: Sewing (Expert) | 8 / 8 / 8 / 8 / 8 / 8 | 13 / 13 | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no |
| Step 5: Drawings (Simple) | 7 / 7 / 7 / 7 / 9 / 9 | 12 / 12 | 0 | 0% | 0 | 2 | 3 | 0 | 0% | no |
| Step 5: Drawings (Expert) | 9 / 9 / 9 / 9 / 11 / 11 | 14 / 14 | 0 | 0% | 0 | 2 | 3 | 0 | 0% | no |
| Step 6: Markets (Simple) | 9 / 9 / 9 / 9 / 9 / 9 | 14 / 14 | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no |
| Step 6: Markets (Expert) | 7 / 7 / 7 / 7 / 7 / 7 | 12 / 12 | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no |
| Step 7: Samples (Simple / Expert) | 4 / 4 / 5 / 5 / 5 / 5 | 9 / 9 | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no |
| Bring in a file (Import) | 9 / 9 / 8 / 13 / 13 / 13 | 9 / 9 | 0 | 0% | 0 | 1 | 4 | 1 | 0% | no |
| Costing (staff only) | 3 / 3 / 3 / 3 / 8 / 8 | ≤ 15 | 0 | 0% | 0 | 2 | 4 | 0 | 0% | no |
| **Pass mark** | **≤ 15 on phones** | **≤ 15** | **0** | **0%** | **0** | **≤ 3** | **≤ 5** | **≤ 1** | **≤ 10%** | **no** |

- **axe (WCAG 2.0–2.2 A and AA):** **0 violations** on the frame, all 7 steps (Simple and Expert), Bring in a file, and Costing at all 6 widths in `light`, `dark`, and `high-contrast` across all 3 passes.
- **Undo in every step:** Verified through saved API state across all 7 steps in all 3 passes.
- **Motion:** Step transition `0.22s` (220ms) normally, `<= 0.00001s` (0ms) under `prefers-reduced-motion: reduce`, verified in all 3 passes.
- **210-measurement typing speed (Expert table):** Peak keystroke-to-paint across 3 passes: **35.1 ms** (run 1: `29.5–35.1 ms`, run 2: `31.6–33.3 ms`, run 3: `29.8–34.0 ms`; pass mark `< 100 ms`).

## Lighthouse 13.7.0, phone (mobile, simulated throttling), production copy

`npm run check:speed -- --editor-min 88 --home-min 95`: production build in a scratch folder, signed in as a first administrator, one hoodie pack; three runs per page, median shown (final post-fix run, nothing else running):

| Page | Start of Plan 3 (Gate 2) | Plan 3 Agreed Mark | Now (Final Post-Fix) |
|---|---|---|---|
| Projects home | 100 (0.91 s) | ≥ 95 | **100** (runs `100, 100, 100`), largest paint **0.90 s** |
| Editor | 91 (3.51 s; 89 median earlier) | ≥ 88 (original 90) | **90** (runs `90, 90, 90`), largest paint **3.70 s** |
| Accessibility | 100 / 100 | 100 / 100 | **100 / 100** |

**What held the Editor at 90 across all 3 runs:** Moving `MeasurementStep` and `MeasurementTable` (alongside Steps 3–7, Import, and Costing) to `React.lazy` in Task 12 cut `ProjectWorkspace` from **45.87 KB → 13.83 KB** gzipped so Step 1 opens without waiting for the measurement table, `Select`, or `Sheet` chunks.

## Screenshots

`docs/reviews/gate-3/`, **54 JPEG files**: `{step1-style,step2-expert,step3-materials,step4-sewing,step5-drawings,step6-markets,step7-samples,import,costing}-{desktop,tablet,phone}-{light,dark}.jpg` (`1440 × 900`, `768 × 1024`, `390 × 844`), plus contact sheet at `playwright-report/review/gate-3.html`. Dark is shown to prove every rebuilt screen is ready; the studio stays light until every screen is rebuilt (final gate).

## Usability task cards

[`docs/usability/STUDIO_USABILITY_CHECK_PLAN_3.md`](usability/STUDIO_USABILITY_CHECK_PLAN_3.md), for a fresh session Hateem starts:
1. Start a hoodie pack, fill in steps 1–4 and download its factory PDF in under 15 minutes (`1440 × 900`).
2. On a phone (`390 × 844`), add a fabric and a colour, then undo a mistake.
3. Bring in a measurement sheet from Excel (`/tmp/studio-hoodie-measurements.xlsx`, generated by the set-up command).
4. Record a sample round with one value out of range.

The set-up commands were run verbatim on a throwaway studio copy on 11 December 2026 and created `"Studio hoodie"` (`STUDIO-01`) and `/tmp/studio-hoodie-measurements.xlsx` cleanly.

## Found during Plan 3 & at Gate 3 and fixed

- **Step 5 Drawings canvas rendered solid black (caught by inspecting Gate 3 screenshots):** `DrawingCanvas.tsx` referenced `var(--bg-raised)`, `var(--text)`, `var(--line)`, etc. instead of the Paper & Ink `var(--color-*)` tokens in `src/ui/tokens.css`, causing the SVG background `<rect>` to fall back to black. Fixed all 17 token references to `var(--color-*)`, added a non-black canvas fill regression check across all 3 looks in `e2e/editor-drawings.spec.ts`, and re-verified visually.
- **Double-active sidebar item on Costing / Check and send (caught by inspecting Gate 3 screenshots):** When `place` was `'costing'` or `'check'`, React Aria `Wizard` defaulted step 1 to `isCurrent`. Updated `EditorFrame.tsx` so only the actual active `place` is highlighted.
- **Clipped placeholder in Expert measurement search box (caught by inspecting Gate 3 screenshots):** `"Search measurements"` clipped its final `"s"` at `sm:w-64`; widened to `sm:w-72`.
- **`CheckboxRow` pointer interception (Task 8):** Replaced React Aria's 1px clipped checkbox wrapper with a full-row transparent native `<input type="checkbox">` inside `<label>` with `has-[:focus-visible]` focus rings so native taps and Playwright `.check()` always hit a 44px target.
- **Portal modal `inert` trapping (Task 12):** Closed `MeasurementSettingsSheet` before opening `MeasurementCodeDialog` or `MeasurementRemovalDialog` (which render via `createPortal` to `document.body`) so React Aria's `ModalOverlay` never marks them `inert`.
- **Gate 3 lazy-chunk hydration wait:** Updated `e2e/gate-3.spec.ts` to wait for each step's own `data-testid` (and zero `Loading …` text) so Simple steps 3–7 are always measured after full hydration.

## Not done, or left for later plans

- **Check and send, factory PDF, receipt, and version comparison:** Plan 4 (plus adding the submission number beside `"Rev 1.0"` on factory PDF pages and aligning PDF section names with `STEPS`).
- **Staff review queue and review workspace:** Plan 5 (section lists already grouped under the 7 `STEPS` names in Task 1).
- **Retiring unused legacy components & dead-code check (`Knip`):** Plan 6 (legacy panels replaced by Plan 3 — `CostingPanel.tsx`, `DocumentImportStudio.tsx`, `SampleRoundsPanel.tsx`, `FactoryCommentsPanel.tsx`, `ThreeDPanel.tsx`, `CompliancePanel.tsx`, `DesignExplorationStudio.tsx`, etc. — stay on disk until Plan 6's spring cleaning).
- **Light / Dark / High Contrast switcher:** Final gate (after every screen is rebuilt).
- **Usability run & real-person testing:** Cards written and set-up verified; the session is for Hateem to run.

## Decisions (Hateem)

- **Merge (`feature/redesign-3` → `main`):** yes (11 Dec 2026, Risk group 2). `main` fast-forwarded from `bc23308` to `feature/redesign-3` (17 commits); the branch is kept. Plan 4 starts on `feature/redesign-4` and waits for its own yes before merging.
