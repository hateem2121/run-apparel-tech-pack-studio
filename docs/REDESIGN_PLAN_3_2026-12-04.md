# Studio Redesign, Plan 3: the other steps — Implementation Plan

> Written 4 December 2026; Hateem said yes the same day. Work is done in this conversation, one task after another (rule 1: no helpers in this project). Steps use checkboxes. **Risk group 2** (`~/.claude/rules/risk.md`): customers see every screen this plan changes, so Hateem reviews the result and says yes before the merge.

**Goal:** a brand founder fills in every step of a tech pack on calm screens with plain words. They move between the seven steps in any order, see at a glance which are done, undo any change with one key, and the editor opens quickly on a phone (Lighthouse speed 88 or more; the mark was 90 until Task 2, see the decisions). Expert view has the same seven names.

**Architecture:** the same as Plans 1 and 2. New screens live in `src/ui/editor/`, built only from `src/ui/components/*` and the tokens in `src/ui/tokens.css`. They plug into today's engine through the calls `ProjectWorkspace.tsx` makes now. Handlers that change the pack move out of `ProjectWorkspace.tsx` into small, unit-tested functions beside each step, so that file shrinks task by task (Plan 6 finishes the split, finding 16). The engine (`src/domain/`, `migrations/`, server behaviour) stays frozen. One possible engine change (the PDF's contents names) is asked about below, not assumed.

**Spec:** [the programme](REDESIGN_PROGRAMME_2026-12-03.md) (the rules table, the screen inventory rows for steps 1 and 3–7, import and costing, the Plan 3 row, finding 7), [Plan 2's gate](REDESIGN_GATE_2.md) (editor speed: 91 in that run, not shown to hold), the [honest check-up](reviews/HONEST_REVIEW_2026-12-03.html) (findings 5, 6, 7, 9, 10, 11, 12, 14, 16 and 17 as they touch these screens).

## Starting point (measured 4 December 2026)

Today's screens, measured with `measureScreen` (whole page, header included) and `axeViolations` (light) on a development studio. The run is a throwaway spec, deleted after. Simple view as Elena Vance on the starter pack; costing as Sora Takahashi on a staff-owned pack (staff cannot open a customer's draft).

| Screen (desktop 1440 × 900 / phone 390 × 844) | First screen | Under 44px | Text under 12px | Boxes in boxes | Line colours | Text sizes | Capitals | axe |
|---|---|---|---|---|---|---|---|---|
| Simple, 1 Style and sizes | 29 / 8 | 21 / 1 | 14% / 14% | 25 / 16 | 9 / 9 | 9 / 9 | 23% / 32% | 0 / 0 |
| Simple, 2 Measurements (Plan 1, for reference) | 5 / 11 | 11 / 0 | 12% / 9% | 18 / 9 | 9 / 7 | 11 / 10 | 14% / 12% | 0 / 0 |
| Simple, 3 Materials and colours | 40 / 13 | 29 / 2 | 22% / 31% | 27 / 18 | 11 / 9 | 9 / 9 | 23% / 32% | 0 / 0 |
| Simple, 4 Construction, artwork and labels | 19 / 9 | 12 / 0 | 17% / 21% | 23 / 14 | 8 / 7 | 9 / 8 | 17% / 19% | 0 / 0 |
| Simple, 5 Drawings, checks and handoff | 13 / 12 | 21 / 3 | 49% / 55% | 34 / 49 | 9 / 10 | 9 / 10 | 23% / 25% | 0 / 0 |
| Simple, 6 Markets and compliance | 28 / 13 | 11 / 0 | 16% / 20% | 20 / 11 | 8 / 7 | 9 / 8 | 19% / 27% | 0 / 0 |
| Simple, 7 Samples and approvals | 21 / 7 | 11 / 0 | 15% / 17% | 23 / 14 | 8 / 7 | 9 / 8 | 18% / 22% | 0 / 0 |
| Expert, first screen | 58 / 15 | 36 / 1 | 49% / 13% | 29 / 12 | 9 / 8 | 7 / 7 | 23% / 30% | 0 / 0 |
| Expert, BOM & Colorways | 70 / 18 | 44 / 2 | 62% / 32% | 31 / 14 | 10 / 8 | 7 / 7 | 23% / 30% | 0 / 0 |
| Expert, 2D Technical Flats | 34 / 7 | 33 / 0 | 63% / 45% | 29 / 12 | 7 / 6 | 7 / 7 | 25% / 35% | 0 / 0 |
| Import ("Import specifications") | 12 / 10 | 11 / 0 | 25% / 35% | 20 / 11 | 10 / 9 | 8 / 7 | 11% / 6% | 0 / 0 |
| Costing (staff) | 47 / 17 | 46 / 0 | 60% / 46% | 31 / 14 | 10 / 9 | 7 / 7 | 33% / 53% | 0 / 0 |
| **Pass mark** | 15 on phones | 0 | 0% | 0 | ≤ 3 | ≤ 5 | ≤ 10% | 0 |

- Phone numbers under 44px are low because `src/index.css` enlarges old controls on small screens; desktop shows the real sizes.
- Costing on a phone scrolls sideways (the only screen that does).
- **Speed, Lighthouse 13.7.0, phone** (`npm run check:speed -- --editor-min 90 --home-min 95`, 4 Dec): editor **89** (89, 89, 89), largest paint 3.75 s, the largest element still "Chapter 01" (the serif italic heading); Projects home 100 (100, 100, 100); accessibility 100 on both. Exit 1: the editor is under the new mark of 90.
- Words on today's screens that break the rules: "Chapter 01", "Guided editor", "Professional", "Workspace Editing Mode", "Complete Dossier View", "POM & Grading Matrix", "ISO Seam Construction", "R2-Compatible Technical Assets … MIME allowlisting … path-traversal protection", "BLUEPRINT PROVENANCE", "Confirm Non-Destructive Migration", provenance badges in capitals ("USER INPUT", "CALC (RULE)", "MISS"), and section codes 01–11 out of order.
- Browser pop-ups still in these steps: `window.confirm` when removing a part and when changing a part's quantity unit (`ProjectWorkspace.tsx` 1094, 1109).
- **No browser test covers what the old steps do** (materials, sewing, drawings, markets, samples, import, costing). Only the engine underneath is unit-tested. So every rebuild task first adds behaviour checks that pass on today's screens (Task 1), and then must still pass after it.

## Decisions this plan relies on

| Date | Decision (Hateem) |
|---|---|
| 3 Dec | Every screen, the same rules; space first, then soft bands, then at most one line per group; shadows only on floating surfaces; light until every screen is rebuilt; English on factory pages; no hosting, a local Mac app. |
| 3 Dec | The seven steps keep their engine and their order; Expert view groups its sections under the same seven names (programme). |
| 3 Dec | Admin pages are not rebuilt (Payload CMS later). |
| 4 Dec | Plan 2 merged; the 11 garment drawings approved; "New tech pack" for everyone except factory accounts. |
| 4 Dec (this session) | Editor speed mark 90 for Plan 3. |
| 4 Dec (Task 2, at its stop rule) | **Accept 88 for Plan 3:** `npm run check:speed -- --editor-min 88 --home-min 95`. |
| 4 Dec (this session) | **One Plan 3, with a stop halfway:** after Task 6 (frame, step list, undo, steps 1, 3 and 4) I show screenshots and numbers and wait for a yes before Task 7. One gate, one merge. |
| 4 Dec (this session) | react-aria 3.54.0 stays; Socket is read again at the start of each plan. Usability results: none yet. |

## Decisions asked with this plan (answered by Hateem, 4 December 2026)

**Plan approved; start Task 1.** 1: short names (as below). 2: the PDF's contents join the names test in Plan 4. 3: one undo list for the pack.

1. **The seven names.** Recommended: short names, each with one plain line under it, taken from the programme's descriptions:

   | # | Name | Line under it |
   |---|---|---|
   | 1 | Style and sizes | What it is, and its sizes. |
   | 2 | Measurements (POM) | Each measurement and how other sizes change (grading). |
   | 3 | Materials (BOM) and colours | Fabrics, trims, colours and lab dips. |
   | 4 | Sewing, artwork and labels | How it is sewn, prints, labels and packing. |
   | 5 | Drawings | Flat drawings with numbered pins. |
   | 6 | Markets and rules | Where it is sold and the rules there (compliance). |
   | 7 | Samples and fit | Sample rounds, factory comments and 3D. |

2. **The PDF's contents and the names test.** The rule says one unit test compares the step names in Simple, Expert, the PDF contents and the review screens. The PDF's section titles live in `src/domain/pdfPublishingSchemas.ts` (frozen engine): today 17 sections such as "Point of Measure (POM) Specifications". Recommended: Plan 3's test covers Simple, Expert and the two review screens now, and maps every PDF section to one of the seven steps; the PDF's visible contents join the test in Plan 4, which already asks to change the PDF engine (submission number on every page). The other choice is an engine change in Plan 3.
3. **How undo works.** Recommended: one undo list for the whole pack, 100 steps. Cmd/Ctrl+Z undoes the last change wherever it was made; if that was in another step, the editor goes there and says what was undone. Undo and Redo buttons sit in the editor's bar for phones and mice. The other choice is one list per step.

## Global constraints

- All of Plans 1 and 2's constraints stand:
  - engine frozen; new code in `src/ui/editor/`, not in `ProjectWorkspace.tsx`; tokens only;
  - React Aria 1.23.0 (`RadioField` + `RadioButton`, not the deprecated `Radio`); British spelling; buttons start with a verb;
  - help text at grade 6 or lower, every new help string added to a reading-level unit test;
  - every control at least 44 × 44px; number boxes at least 72px wide;
  - Tailwind 4: every `outline-N` has `outline-solid` beside it under the same condition (programme lesson);
  - the four standing checks after every task; temporary data folders; one commit per task on `feature/redesign-3`; merge only on Hateem's yes.
- Speed: `npm run check:speed -- --editor-min 88 --home-min 95` (Hateem, 4 Dec, at Task 2's stop rule; was 90) after every task that changes start-up, the home or the editor's first screen (Tasks 2, 3 and 4 at least). After a start-up change, also open a production build in Chromium and read the console (programme lesson).
- Every test is written first and seen failing for the right reason. Guard checks that protect today's behaviour pass before the change by design; each says so.
- Proofs that put old code back use `git stash` and an explicit `git stash pop` in the same step, checked with `git stash list`.
- The security tests (`src/tests/security_*.test.ts`) pass unchanged (`git diff main` on them stays empty).
- The Plan 1 and Plan 2 gate specs (`e2e/gate.spec.ts`, `e2e/gate-2.spec.ts`) keep passing. Checks in the eight browser-test files that use the old editor's words (baseline, gate, home, measurements-expert, measurements-simple, new-pack, small-fixes, view-switch, plus `openPack` and `goToStep` in `e2e/support/studio.ts`) are moved or rewritten with the new screens, never dropped.
- New packages: none planned.
- 3D: the 3D panel only keeps links to outside 3D files and reads U3M fabric descriptions; it shows no GLB. So no Blender work is planned. If any task turns out to need a GLB, I stop and ask Hateem to open Blender with the MCP add-on started.

## File structure

| Path | Responsibility |
|---|---|
| `src/ui/copy/terms.ts` | `STEPS` (the seven names and lines), editor words (`EDITOR`), step help |
| `src/ui/editor/steps.ts` (new) | Step keys and order; maps from validation sections, PDF sections, review feedback sections and comparison sections to a step |
| `src/ui/editor/stepStatus.ts` (new) | Which steps are done, from the engine's checks (moved from `guidedCompletion`) |
| `src/ui/editor/EditorFrame.tsx` (new) | The editor's bar (pack name, save state, Undo, Redo, view, More) and the step list on React Aria `Wizard` |
| `src/ui/editor/useEditorUndo.ts` (new) | One undo list for the pack (decision 3), Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z |
| `src/ui/editor/EditorBanners.tsx` (new) | Recovery copy, save conflict and "couldn't keep a copy" notices, same behaviour, new look |
| `src/ui/editor/style/StyleStep.tsx` (new) | Step 1 |
| `src/ui/editor/materials/*` (new) | Step 3: parts list, colours, lab dips (from `ManufacturingSpecPanels`, `ColourApprovalPanel`, `PartSizeAmountsButton`) |
| `src/ui/editor/sewing/*` (new) | Step 4: sewing, artwork, labels, packing, quality (from `ManufacturingSpecPanels`, `LabelSheetsTab`, `ProductSafetyTabs`) |
| `src/ui/editor/drawings/*` (new) | Step 5: the drawing tool's panels and toolbar, extra details and files (from `TechnicalDrawingStudio`, `DrawingLinkPicker`) |
| `src/ui/editor/markets/*` (new) | Step 6 (from `CompliancePanel`, `complianceFields`) |
| `src/ui/editor/samples/*` (new) | Step 7 (from `SampleRoundsPanel`, `FactoryCommentsPanel`, `ThreeDPanel`) |
| `src/ui/editor/import/*` (new) | Bring in a file (from `DocumentImportStudio`) |
| `src/ui/editor/costing/CostingPage.tsx` (new) | Costing, staff only (from `CostingPanel`) |
| `src/ui/editor/measurements/MeasurementTable.tsx` | Gains the old full table's tools (Task 12) |
| `src/components/ProjectWorkspace.tsx` | Shrinks: keeps state and calls; renders the frame and the steps |
| `src/components/StaffReviewWorkspace.tsx`, `SubmissionComparisonView.tsx` | Only their section lists: grouped under the seven names (Task 1) |
| `e2e/steps-guard.spec.ts` (new) | Behaviour of today's steps, checked through the saved pack (Task 1) |
| `e2e/editor-*.spec.ts` (new per task), `e2e/gate-3.spec.ts` | Checks |
| `src/tests/redesign_editor.test.ts` (new) | Names test, step status, undo, each step's pure functions, reading level of new words |

---

### Task 1: The seven names, the names test, and guard checks for today's steps

Goal: one list of names that every screen reads, and a safety net under the old steps before any of them is touched.

**Files:** `src/ui/copy/terms.ts`, `src/ui/editor/steps.ts`, `src/tests/redesign_editor.test.ts`, `e2e/steps-guard.spec.ts`; the section lists in `StaffReviewWorkspace.tsx` and `SubmissionComparisonView.tsx`.

- [x] **Step 1: Write the failing unit tests:**
  - the names test: Simple's step list, Expert's step list, and the two review screens' section groups all equal `STEPS` in order. It reads the lists the screens use; for the review screens it reads their exported group lists. Red: there is no `STEPS` yet, and today Expert has 11 other names.
  - every validation section, every PDF section id and every review feedback and comparison section maps to exactly one step (decision 2: the PDF's visible contents wait for Plan 4 unless Hateem chooses otherwise);
  - every new line under a step name is grade 6 or lower.
- [x] **Step 2: Write the guard checks** in `e2e/steps-guard.spec.ts`, against today's screens, each proved through the saved pack (`GET /api/v1/projects/:id`), not through words on screen:
  - Step 1: change the style name, add a size, change the starting size, remove a size;
  - Step 3: add a part, set what it is made of, link a material, change its quantity unit, remove it; add a colour option and set its reference; record a lab dip;
  - Step 4: add a sewing step and set its stitch; add a care label line; set a packing choice;
  - Step 5: add a pin on a drawing and link it to a measurement; add an extra details section and field;
  - Step 6: choose a market and fill in one required record;
  - Step 7: add a sample round and one measured value; add a factory comment; add a 3D link;
  - import: bring in a small CSV of measurements and apply it;
  - costing (staff, own pack): add a cost line; and record what `GET /api/v1/projects/:id/costing` answers a customer.
  These pass on today's screens by design; they guard behaviour that must not change. Each later task updates how a check finds a control, never what it checks.
- [x] **Step 3:** Build `STEPS`, `steps.ts` and the maps. The review screens' section lists sit under the seven names (grouped options), without changing what they save.
- [x] **Step 4:** Tests green, the four standing checks. Commit: "Name the seven steps once and guard what today's steps do".

**Done notes (4 December 2026).**
- Docs read 4 Dec 2026: MDN `<optgroup>` (last modified 1 Oct 2026: `label` required, implicit role "group"); Playwright Locator API (1.65 docs: `setInputFiles`, `fill`, `ControlOrMeta`); React Aria Wizard (read for the plan).
- Built: `STEPS` and `WHOLE_PACK` in `src/ui/copy/terms.ts`; `src/ui/editor/steps.ts` (step keys and order; maps from the 13 check sections, 13 review sections, 15 comparison sections and 17 PDF sections to a step; `groupByStep`). The review workspace's "Section" picker and the comparison's "Show changes in" list are grouped under the step names with `<optgroup>`; values and saving are unchanged. A general note sits under "Whole pack"; the PDF's cover and version history map to the whole pack.
- **Plan text adjusted (ordering, no decision needed):** Simple's and Expert's lists only exist in their new form from Task 2, when the frame gives both views one step list. Task 1's test covers the names, the maps and the two review screens; Task 2 adds Simple and Expert to the same test.
- Words: the plan's line for step 2 ("Each measurement and how other sizes change (grading).") was replaced by "Each place you measure, and how sizes grow (grading)." before testing, because my own count of it came to grade 6.7. The test then caught step 7's line at 6.4: "Sample rounds, factory comments and 3D." became "Sample rounds, notes from the factory, and 3D." (3.8).
- Tests:
  - Unit, `src/tests/redesign_editor.test.ts`: 5 checks. Red first: the file could not load (no `steps.ts`). Then 4 of 5 passed, with the grade check red at 6.4. Then green.
  - Browser, `e2e/editor-names.spec.ts`: the review workspace's picker draws step-name groups in order. Green; then with the old `StaffReviewWorkspace.tsx` stashed, red ("Expected: > 0, Received: 0"); stash popped, list empty.
  - Guards, `e2e/steps-guard.spec.ts`: 8 checks, desktop only, each proved through the saved pack. They passed on today's screens after locator fixes. Two first failures were real and show the checks catch a missing save: my costing reader (the answer is `costing.sheet`), and the step 6 weight below.
- **Found: a garment weight typed in step 6 is lost if you press Cmd/Ctrl+S before leaving its box.** The box stores its value only on leaving (`CompliancePanel.tsx`, `onBlur`). The number stays on screen but is not saved. The guard leaves the box first (what works today). **Task 8 adds a check that the rebuilt step saves a typed value on Cmd/Ctrl+S.**
- Recorded: a customer asking for costing (`GET /api/v1/projects/:id/costing`) gets **403** today.
- Checks: `npm test` 201/201; lint exit 0; production build OK, start-up file 209.67 KB compressed (209.40 before; the step names live in `terms.ts`, which the start-up code reads); `npm run test:e2e` **278 passed, 146 skipped, 0 failed** (9 new checks, desktop only, so 9 more skipped on phone).
- No speed run: Task 1 does not change the home or the editor's first screen.
- Not found: this project has no `MEMORY.md` (its Claude memory folder is empty). Past-session search (`search_session_transcripts`) is not available in OpenCode.

### Task 2: The editor's frame and step list (the first screen)

Goal: the editor opens to a calm first screen that names the pack and the step, and paints fast enough for a phone (90).

**Files:** `src/ui/editor/{EditorFrame,EditorBanners,stepStatus}.tsx/ts`, `src/components/ProjectWorkspace.tsx`, `e2e/editor-frame.spec.ts`, `e2e/support/studio.ts` and the eight older browser-test files.

What it shows:
- A bar: "← Your tech packs", the pack's name (h1) and code, its save state in words ("Saved", "Not saved yet", "Saving…", "Couldn't save: your edits are still here"), Save as the one main button, Undo and Redo (Task 3), a "View" switch with Simple and Expert, and a "More" menu: measuring unit, Bring in a file, Factory PDF, Duplicate, Download a copy.
- The step list on React Aria `Wizard` with `allowsSelectingIncompleteSteps` and `completedKeys` from `stepStatus` (the engine's checks, moved out of `guidedCompletion` with unit tests). Each step shows its name and, on bigger screens, its status in words ("3 of 12 filled in"). On phones: "Step 2 of 7: Measurements (POM)", which opens the list. The current step carries `aria-current="step"`.
- "Check and send" after step 7: it opens today's checks, versions and send panel unchanged until Plan 4 (programme: step 5 becomes Drawings only).
- Gone: "Chapter 01" and its serif font on this screen, the "Guided editor" chip, the three-box primer (replaced by one closed "Help with this step", grade 6), section codes, the resizable side panels and the right-hand inspector (Expert's details move into each step, Task 12).
- The recovery, conflict and "couldn't keep a copy" notices keep every action and word of meaning, on tokens.
- The template notice ("BLUEPRINT PROVENANCE") becomes one plain line, "Started from the template X", with "Check for a newer template" under More; the update keeps today's preview and confirm.

- [x] **Step 1: Write the failing tests** in `e2e/editor-frame.spec.ts`:
  - the bar is 64px or less at 1280 and 56px or less at 390, on one row;
  - the names test from Task 1 also reads Simple's and Expert's step lists (moved here from Task 1, see its notes);
  - the step list has seven steps with the `STEPS` names; any step can be chosen; steps done by the engine's checks show as done; `aria-current="step"` on the current one;
  - phone first screen 15 controls or fewer (measured inside the editor, as the gates do);
  - at most one main button; no "Chapter", "Guided", "Professional", "Dossier" or section codes on screen;
  - every old action is still reachable (unit, import, PDF, duplicate, copy, save, Ctrl/Cmd+S);
  - step changes move at 220ms, and 0ms under reduced motion;
  - axe clean in 3 looks.
- [x] **Step 2:** Move or rewrite the old-word checks: `openPack` waits for the new frame, `goToStep` uses the new step list, and each check in the eight files keeps what it proves (the view switch, the measurements steps, baseline counts recorded again with `UPDATE_BASELINE=1` only if the plan's notes say why).
- [x] **Step 3:** Build. **Step 4:** tests green, the four standing checks, the speed check, and a production build opened in Chromium with the console read. Pass: editor 90 or more, home 95 or more, accessibility 100. **Stop rule:** if three measured attempts leave the editor under 90, stop, write down the numbers (observed first and largest paint, the requests before it, from `--keep` reports) and ask Hateem. Never make a heading bigger to win the score.
- [x] **Step 5:** Commit: "Rebuild the editor's frame and step list on the building blocks".

**Done notes (4 December 2026).**
- Docs read 4 Dec 2026: React Aria Wizard (react-aria.adobe.com/Wizard.md: `allowsSelectingIncompleteSteps`, `completedKeys`, `orientation`), and `react-aria-components` 1.23.0's own Wizard code in `node_modules`: each step is a tab with `aria-current="step"`, other steps say "Completed" or "Not completed" first, and the selected tab's `aria-controls` points at its panel. MDN `requestIdleCallback` (not Baseline; last modified 23 Jun 2025), so it has a fallback, as Plan 2's home does.
- Built:
  - `src/ui/editor/EditorFrame.tsx`: the bar (back, name, code, save state in words, Simple/Expert, More, Save), the seven steps (vertical list from 1024 px, a "Step 2 of 7" menu below), "Check and send" and staff "Costing" after the steps, a heading and one plain line per place, a "Help" button beside the heading, Back and "Next: <name>" in Simple view.
  - `src/ui/editor/EditorBanners.tsx`: recovery copy, save conflict, "couldn't keep a copy". Same actions, soft bands.
  - `src/ui/editor/stepStatus.ts`: done or not, and a summary in words, from the engine's findings. Replaces `guidedCompletion`.
  - `src/ui/components/DeferredMenu.tsx`: a menu whose code loads when the browser is idle or on the first press.
  - Words: `EDITOR`, `STEP_HELP` in `terms.ts`. Motion: `--animate-step-in` in `tokens.css`.
- `ProjectWorkspace.tsx`: **5,038 → 3,504 lines.** One `place` replaces the Simple step and the Expert section filter. Removed: the old bar, the side tree and its resizing, the right-hand inspector, the "Chapter 01" primer, the template box (now one line plus "Check for a newer template" under More), the footer, and the load of the whole template catalogue (it only fed the primer). Each step's own content is unchanged and is rebuilt in Tasks 4–12. Its old `h2`s that repeated the step name were removed.
- Rulings:
  - **Help:** a "Help" button beside the heading (named "Help with this step"), not a full-width row. At 320 px the full-width row pushed the Plan 1 measurement box below the first screen when a measurement has a 120-character name.
  - **Phone spacing:** gaps of 16 px below 640 px, and the editor uses the full width there (`App.tsx` `main` loses its side padding on the editor only). The measurement box moved from 915 px (off screen) to 757 px.
  - **No fade on opening.** The step fade runs on a change of step only. On opening it held the largest paint back about 250 ms.
  - **Old-word checks moved, none dropped.** `openPack` waits for the frame. `setView` uses the View switch, or More on phones. `goToStep` uses the step tabs or the step menu. The frame says which view is on in `data-view`. Updated: baseline, gate, home, measurements-expert, measurements-simple, new-pack, small-fixes, view-switch and the Task 1 guards. "Unsaved changes" is now "Not saved yet". One check now reads the measurement table's own status, because the bar has a second, the save state.
  - The names test now also reads the rendered frame in Simple and Expert view (moved from Task 1).
- Not changed (engine, frozen): two of the engine's own fix hints still say "Open Measurements and grading" (`validationEngine.ts`). Plan 4 ("what's missing in plain words") is where they are shown.
- Tests:
  - `e2e/editor-frame.spec.ts`, 7 checks × 2 projects: red first (no frame: `openPack` timed out on all 7), then 14 of 14. One test fault fixed: it read the step number as the name.
  - Unit: 6 new checks (step status × 4, frame words at grade 6, names on the rendered frame), 11 in the file; the status checks were red first (no module). The grade check on the frame's words was written with the words, not before them.
- **Speed, at the stop rule. Hateem, 4 Dec: accept 88 for Plan 3.**

  | Attempt | Change | Editor | Watched (first / largest paint) |
  |---|---|---|---|
  | Start of the session | old editor | 89 (3.75 s, "Chapter 01") | — |
  | New frame | — | 87 (4.08 s) | 98 / 353 ms |
  | 1 | no fade on opening (kept) | 87 | 106 / 122 ms |
  | 2 | step content outside the Wizard's panels (undone, no change) | 87 | 68 / 94 ms |
  | 3 | menus load when idle or on first press (kept) | **88** (88, 88, 88; 3.94 s) | 75 / 107 ms |

  - Still before the largest paint: 421 KB (301 KB code, 93 KB fonts).
  - The largest element is the old step 1 label "PRODUCT SILHOUETTE & …". Two mono font files (30 KB) load first only for that old form, which Task 4 replaces.
  - Home 100 (100, 100, 100), accessibility 100 on both.
- Production check: a scratch build run in production mode and opened in Chromium at 390 px. Console: no errors or warnings. More has 8 items; the step menu reaches "Markets and rules". Scratch folder removed, no server left.
- Checks: `npm test` 207/207; lint exit 0; production build OK, start-up file 210.51 KB compressed (209.67 after Task 1), editor 45.43 KB; security tests unchanged against `main`; `npm run test:e2e` **292 passed, 146 skipped, 0 failed**.
- Screenshots looked at (desktop, tablet, phone, Simple and Expert, and a 320 px long name): one-row bar, the step list with plain status lines and ticks, nothing cut off.

### Task 3: Undo and redo in every step (check-up finding 7)

Goal: no change is ever a trap; one key takes it back.

**Files:** `src/ui/editor/useEditorUndo.ts`, `src/ui/editor/EditorFrame.tsx`, `src/ui/editor/measurements/MeasurementTable.tsx` (its own list from Plan 1 joins this one), `src/tests/redesign_editor.test.ts`, `e2e/editor-undo.spec.ts`.

As decided (decision 3): typing in one box counts as one change until you leave the box or pause; 100 changes kept; a change from another step takes you there; a quiet "Undone: style name" is said to screen readers; Undo and Redo also work as buttons.

- [x] **Step 1: Write the failing tests:** unit (typing burst = one change; the 101st change drops the oldest; redo cleared by a new change); e2e for each of the seven steps: make a change, Cmd/Ctrl+Z puts the saved pack's value back after saving, Shift+Cmd/Ctrl+Z redoes it; 100 changes then 100 undos return the starting pack; the measurements table's own undo still works through the shared list.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks, the speed check. **Step 4:** Commit: "Undo and redo every change in the editor".

**Done notes (4 December 2026).**
- Docs: nothing new outside the code. It uses the keyboard events and the Plan 1 undo pattern already in the studio, and MDN `requestIdleCallback` was read for Task 2.
- Built:
  - `src/ui/editor/editorHistory.ts`: past and future lists of `{ pack, step }`, 100 kept.
    - Typing in the same box within 1 s of the last change is one change.
    - A button press is always its own change: "Add part" twice is two.
    - Undo and redo keep the version number and label of the pack on screen. Saving checks against the last saved pack (`App.handleSaveProject`, `expectedRevision: base.revisionNumber`), so an undone draft saves cleanly.
  - In `ProjectWorkspace.tsx`, every change goes through one `changeDraft`, which records it. Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z and Ctrl+Y work anywhere in the editor, except inside an open dialog or a table cell being typed in (`data-own-undo`), which keep the browser's own undo.
  - Undoing a change from another step goes there; the bar says "Undone. You are back in Style and sizes."
  - Undo and Redo buttons sit in the bar. **Ruling:** on phones Redo is under More, because at 320 px the bar has no room for a sixth button. The bar is checked as one row at 320 px too.
  - The Plan 1 measurement table gave up its own list and buttons and uses the shared one. Its "Undone." message is now said by the bar.
- **Plan text adjusted:** "100 changes then 100 undos" is a unit test, not a browser test (the 101st change drops the oldest; 100 undos reach the first kept state). The browser test undoes several changes in a row.
- Tests:
  - Unit: 4 new checks, red first (no module), then 15 of 15 in the file.
  - Browser, `e2e/editor-undo.spec.ts`: 10 checks. One per step through the saved pack, plus going back to another step, typing as one change, and the phone buttons.
  - **Found:** the first run passed the text-box steps (style name, measurement) with no undo code. Chrome's own text undo history undid the last typing even with focus elsewhere. Each check now leaves the step and comes back before undoing, so the typed box is gone. Then all 10 were red, and green after the wiring.
  - The measurement step check also needed a Tab after typing: that box keeps its value when you leave it.
- Not joined yet: the drawing tool keeps its own per-drawing undo buttons for its drawing history; its changes also enter the shared list. Task 7 rebuilds that tool.
- Checks: `npm test` 211/211; lint exit 0; production build OK, start-up file 210.56 KB compressed, editor 46.23 KB; `npm run test:e2e` **302 passed, 156 skipped, 0 failed**; speed (`--editor-min 88 --home-min 95`, exit 0): editor **88** (88, 88, 88; 3.93 s), home 100 (100, 100, 100), accessibility 100. Scratch folder removed.

### Task 4: Step 1, Style and sizes

**Files:** `src/ui/editor/style/StyleStep.tsx`, `e2e/editor-style.spec.ts`.

Simple: product name and style code (the two needed), then "More about it" (season, fit, country of origin, folder, summary); sizes as a row of chips with "Starting size (base size)" chosen by a radio, "Add a size" in a small dialog, removing a size names what changes. Changing the starting size opens a `Dialog` with today's preview ("Use L as the starting size? 12 values change") instead of the in-page amber box. Expert: the same fields in two columns, with nothing hidden. Fit choices in plain words ("Men's", "Women's", "Unisex", "Youth", "One size", "Other").

- [x] **Step 1: Write the failing tests:** the programme rules at 6 widths, 3 looks; 15 or fewer on a phone's first screen; number boxes 72px or wider; the guard checks from Task 1 still pass; one keystroke in the name paints in under 100ms on a 210-measurement pack (`createLargePack`).
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks, the speed check (step 1 is the editor's first screen). **Step 4:** Commit: "Rebuild step 1, style and sizes".

**Done notes (4 December 2026).**
- Docs: React Aria TextField (react-aria.adobe.com/TextField.md, as served 4 Dec 2026), for a multi-line field with `TextArea`. Nothing else new; RadioGroup, RadioField and RadioButton were read for Plan 2's choice cards.
- Built:
  - `src/ui/editor/style/StyleStep.tsx`: product name, style code and short summary (each required, says what is needed when empty).
  - "Sizes" on a soft band, with the starting size as a radio group of chips. Choosing another size opens a dialog with today's preview ("Use L as the starting size?"). Escape or Cancel keeps it as it was.
  - "Add or remove sizes" opens one dialog. The starting size and the last size cannot be removed, and it says why.
  - "More about it": season, fit in plain words, made in (country), folder. Closed in Simple view, shown in Expert view.
  - `styleChanges.ts`: `setStyleField`, `addSize`, `removeSize` (same rules as the old handlers; grading worked out again), `FIT_NAMES`.
  - `TextField` gains `multiline`. Words in `STYLE_STEP`.
  - Removed from `ProjectWorkspace.tsx`: the old step 1 block and its handlers and state. **3,504 → 3,171 lines.**
- Found by the type check: the fit field has a seventh value, `not_applicable`, which the old screen never offered. It now reads "Does not apply".
- Tests:
  - Unit: 4 checks on the change functions, red first (no module). 1 grade check on the words, written with them. 20 in the file.
  - Browser, `e2e/editor-style.spec.ts`: 6 checks, all red on the old step (including axe in dark and High Contrast), then green. Rules at 320–1440 px in Simple and Expert view, a phone's first screen 15 or fewer, axe in 3 looks, plain words, the starting-size dialog with Escape, the sizes dialog, and a keystroke in a 210-measurement pack.
  - Test faults fixed: React Aria keeps the real radio input hidden (1 px), so the checks click the size chip as a person does. A controlled radio stays unchecked until confirmed, so "check" became "click".
  - The Task 1 guard, the undo checks and the view-switch check find step 1's controls by their new names. The view-switch edit moved from the season, now behind "More about it", to the product name.
- Looked at (desktop, phone, dark, the dialog): one wording fix, "What it is: Training wear" under "What it is, and its sizes." became "Kind of product: Training wear".
- Checks: `npm test` 216/216; lint exit 0; production build OK, start-up file 210.89 KB compressed, editor 45.87 KB; `npm run test:e2e` **310 passed, 160 skipped, 0 failed**.
- Speed (`--editor-min 88`, exit 0): editor **88** (88, 88, 88; 3.96 s), home 100, accessibility 100. The largest element is now the summary's help line. Observed first paint 84 ms, largest 99 ms. Before it: 437 KB, of which code 332 KB (up from 301: step 1's Select, Dialog and radio code load with the editor) and fonts 78 KB (down from 93: one mono file fewer). A later task could load the dialogs and the Select on first use.

### Task 5: Step 3, Materials (BOM) and colours, lab dips

**Files:** `src/ui/editor/materials/*`, `e2e/editor-materials.spec.ts`; `ManufacturingSpecPanels.tsx` (`MaterialLibraryPanel` replaced), `ColourApprovalPanel.tsx` and `PartSizeAmountsButton.tsx` replaced.

Simple: three groups on soft bands: "Materials" (each fabric as a short card: name, what it's made of, weight; "Edit" opens a `Sheet`), "Parts (BOM)" (each part with its material and amount), "Colours" (each colour with its reference and lab dip status, moved here from step 7). Removing a part or changing its unit asks in a `Dialog` that names what it clears (today's `window.confirm` texts, in plain words). Expert: the parts table and the materials table on the same TanStack pattern as Plan 1's measurement table, with paste from Excel where today's table takes typing.

- [x] **Step 1: Write the failing tests:** rules at 6 widths, 3 looks; no `window.confirm` in the step (the remove and unit dialogs are reached and cancelled with Escape); guard checks pass; fibre percentages still add up as the engine checks (±0.05%).
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild step 3, materials, parts and colours".

**Done notes (10 December 2026).**
- Built under `src/ui/editor/materials/`:
  - `MaterialsStep.tsx` (lazy-loaded from `ProjectWorkspace.tsx` via `React.lazy`): Simple view shows three soft-band groups (`Materials`, `Parts (BOM)`, `Colours and lab dips`, with lab dips moved here from step 7) as short cards that open a `Sheet` to edit. Expert view shows `@tanstack/react-table` v9 Materials and Parts tables with Excel tab-paste plus the Colours band.
  - `MaterialSheet.tsx`: material spec editor with fibre list using the engine's `validateMaterialFiberComposition` (±0.05% check) and linked-part deletion guard.
  - `PartSheet.tsx`: part editor plus `PartSizeAmountsDialog` (replacing `PartSizeAmountsButton.tsx`), `ConfirmUnitDialog`, and `ConfirmRemovePartDialog` (replacing both `window.confirm` pop-ups with Escape-dismissable `Dialog`s).
  - `ColourSheet.tsx`: colour details, buyer colour tolerance, and lab-dip rounds with spectral file attachment (replacing `ColourApprovalPanel.tsx` in Step 7).
  - `MaterialsExpertTables.tsx` & `materialChanges.ts`: pure state helpers, Excel clipboard grid paste, and TanStack tables. Words in `MATERIALS_STEP` (`src/ui/copy/terms.ts`, grade ≤ 6, British spelling).
- Removed from `ProjectWorkspace.tsx`: old Section 03 BOM & colorway markup, both `window.confirm` handlers, `LazyMaterialLibraryPanel`, `PartSizeAmountsButton`, and `LazyColourApprovalPanel` in Step 7. **3,171 → 2,631 lines.**
- Bugs caught by tests during TDD:
  - Newly added parts defaulted `placement` to `''`, failing `BomEntrySchema` (`min(1)`) on redo-save in `editor-undo.spec.ts`. Fixed to `'Main body'` and added Zod schema parse assertions for `addMaterial`, `addPart`, and `addColour` in `redesign_editor.test.ts`.
  - Bottom sheet close button duplicated the `Sheet` header's `aria-label="Close"` button (Playwright strict mode). Renamed the footer button to `Done`.
- Checks: `npm test` **231/231** (25/25 in `redesign_editor.test.ts`); `npm run lint` exit 0; production Vite build exit 0 (`index` 211.34 KB gzipped, `ProjectWorkspace` **45.87 → 42.83 KB** gzipped, `MaterialsStep` lazy chunk 11.65 KB gzipped); `security_*.test.ts` diff against `main` empty; full Playwright Chrome suite **315 passed, 163 skipped, 0 failed** (including `e2e/editor-materials.spec.ts`, `e2e/steps-guard.spec.ts`, and `e2e/editor-undo.spec.ts`).

### Task 6: Step 4, Sewing, artwork and labels — then stop and show

**Files:** `src/ui/editor/sewing/*`, `e2e/editor-sewing.spec.ts`; `ConstructionArtworkLabelsQualityPanel` (in `ManufacturingSpecPanels.tsx`), `LabelSheetsTab.tsx`, `ProductSafetyTabs.tsx` replaced.

Tabs inside the step: Sewing · Artwork · Labels and care · Packing · Quality. Each sewing step as a card (where, stitch, stitches per cm, seam allowance) with the stitch types in words first ("Overlock, 4 threads (ISO 514)"). Care symbols keep their legal wording and languages on label sheets (decision of 3 Dec); everything else English.

- [x] **Step 1: Write the failing tests:** rules at 6 widths, 3 looks, each tab; guard checks pass; label sheets still print their legal languages.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild step 4, sewing, artwork, labels and packing".
- [x] **Step 5: Halfway stop (decided 4 Dec).** Screenshots of the frame and steps 1, 3 and 4 (desktop, tablet, phone; light and dark) on a contact sheet in the in-app browser, with the numbers. Wait for Hateem's yes before Task 7. *(Approved by Hateem on 10 Dec 2026: Lighthouse Home 100 / Editor 88 / Accessibility 100; 18 screenshots captured and checked, plus 1-line Expert table button polish `fb68116`.)*

**Done notes (10 December 2026).**
- Built under `src/ui/editor/sewing/`:
  - `SewingStep.tsx` (lazy-loaded from `ProjectWorkspace.tsx` via `React.lazy`): five calm tabs built on `Tabs` / `TabList` / `Tab` / `TabPanel` — `Sewing`, `Artwork`, `Labels and care`, `Packing`, `Quality`.
  - `SewingTab.tsx`: sewing steps as soft-band cards (`bg-raised` on `bg-surface`) with stitch types in plain words first (`Overlock, 4 threads (ISO 514)`), density, seam allowance, and a `Sheet` editor (`SewingSheet`) offering both plain-word presets and custom ISO stitch codes.
  - `ArtworkTab.tsx`: artwork & embellishment cards (`ART-01`, plain method names, production-approved chip) with `ArtworkSheet`.
  - `LabelsCareTab.tsx`: garment labels (`LabelSpecSheet`), structured care instructions (`CareSheet`), market label sheets (`buildLabelSheets`) preserving exact legal wording and languages (`lang` / `dir="rtl"` for Arabic, EU country languages) + `LabelDetailsSheet` + green claims check, and ISO 8559-2 body size labels (`SizeLabelsSheet`).
  - `PackingTab.tsx`: category-aware packing configuration (immediate `onChange` save for pieces per master carton), EU 2025/40 packaging parts (`PackagingPartSheet`), and end-of-life / take-back summary (`EndOfLifeSheet`).
  - `QualityTab.tsx`: quality & lab test requirements (`QualitySheet`), US fabric flammability class & children's wear safety (`ChildrensWearSheet`), and collapsed standards reference (+ dev fictional sample pack loader).
  - `sewingChanges.ts`: pure state helpers, plain-word stitch/method/label/packing/quality lookup tables, and `SEWING_STEP` copy in `src/ui/copy/terms.ts` (grade ≤ 6, British spelling).
- Removed from `ProjectWorkspace.tsx`: old Section 04 sewing block, `handleAddConstructionSpec`, `handleUpdateConstructionSpec`, `editingSewingMeasure`, and `LazyConstructionPanel`. **2,631 → 2,499 lines** (less than half of Plan 3's 5,038 starting lines!). Note: `LabelSheetsTab.tsx` and `ProductSafetyTabs.tsx` remain imported by legacy `CompliancePanel.tsx` (Step 6) until Task 8 replaces Step 6.
- Checks: `npm test` **235/235** (29/29 in `redesign_editor.test.ts`); `npm run lint` exit 0; production Vite build exit 0 (`index` 212.01 KB gzipped, `ProjectWorkspace` **42.83 → 42.00 KB** gzipped, `SewingStep` lazy chunk 13.30 KB gzipped); `security_*.test.ts` diff against `main` empty; full Playwright Chrome suite **319 passed, 165 skipped, 0 failed** (including 6 widths × 5 tabs, axe in 3 themes across all 5 tabs on desktop & phone, stitch plain words + EU/Saudi legal languages, undo, and Step 4 guard).

### Task 7: Step 5, Drawings

**Files:** `src/ui/editor/drawings/*`, `e2e/editor-drawings.spec.ts`; the panels, toolbar and pin list of `TechnicalDrawingStudio.tsx`, and `DrawingLinkPicker.tsx`, replaced. The drawing canvas and the drawing engine (`src/services/drawingAdapter`, `src/domain/drawing*`) stay as they are.

Simple: the drawing large, a short toolbar (select, pin, text, undo through Task 3), the pins as a numbered list beside or under it ("1 Chest width, linked to measurement A1"). "Extra details" (today's custom sections) and "Files" (today's attachments, in plain words: "PDF, PNG, JPG or SVG, up to 5 MB") follow as their own groups. On phones the drawing fits the width and pins are placed by choosing a spot, then a measurement.

- [x] **Step 1: Write the failing tests:** rules at 6 widths, 3 looks; a pin added by keyboard alone (no drag) links to a measurement; guard checks pass; drawing engine unit tests pass unchanged.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild step 5, drawings, pins, extra details and files".

**Done notes (10 December 2026).**
- Built under `src/ui/editor/drawings/`:
  - `DrawingsStep.tsx` (lazy-loaded from `ProjectWorkspace.tsx`): large SVG flat canvas, short calm toolbar (`Select`, `Pin`, `Note`, `Add a pin`, and `Drawing tools` `DeferredMenu` with zoom, grid, add views, SVG export, and VectorCraft CAD workbench), numbered pins list beside (desktop) or below (tablet/phone) the canvas, broken-link repair dialog (`RepairLinkDialog` replacing `DrawingLinkPicker.tsx`), `ExtraDetailsSection`, and plain-English `FilesSection` (`"PDF, PNG, JPG or SVG, up to 5 MB"`).
  - `DrawingCanvas.tsx`: pure React SVG view reusing `drawingAdapter` with CSS variable theme tokens, `17px` badge text (zero `<12px` or ALL-CAPS SVG text), and invisible `r=72` pointer hit targets (`>= 44px` even at 320px width). **Stop rule not triggered** — 44px targets and keyboard-only pin placement (`PinSheet` with spot presets + link selector) work cleanly with zero changes to `src/services/drawingAdapter.ts` or `src/domain/drawing*`.
  - `VectorCraftSheet.tsx`: preserves the verified VectorCraft v0.25.3 WASM bridge inside a clean `Sheet`.
- Removed from `ProjectWorkspace.tsx`: old Section 05 drawing/custom-sections/R2-assets JSX, handlers, and state. **2,499 → 2,114 lines** (`ProjectWorkspace` gzipped chunk **42.00 → 39.43 KB**; `DrawingsStep` lazy chunk 10.90 KB).
- Checks: `npm test` **237/237** (all drawing engine tests unchanged; 31/31 in `redesign_editor.test.ts`); `npm run lint` exit 0; production build exit 0; `e2e/editor-drawings.spec.ts` + `e2e/steps-guard.spec.ts` + `e2e/editor-undo.spec.ts` **22 passed, 20 skipped, 0 failed** on the first run; `drawingAdapter.ts` and `security_*.test.ts` untouched vs `main`.

### Task 8: Step 6, Markets and rules

**Files:** `src/ui/editor/markets/*`, `e2e/editor-markets.spec.ts`; `CompliancePanel.tsx`, `complianceFields.tsx` replaced.

Simple: "Where will you sell it?" as tick boxes; then only the records those markets need, one group per material, each saying why in one plain line ("France bans PFAS in clothing").

- [x] **Step 1: Write the failing tests:** rules at 6 widths, 3 looks; choosing a market shows exactly the records the engine asks for (compared with the engine's findings); a value typed in any box is saved by Cmd/Ctrl+S without leaving the box (today's weight boxes lose it, found in Task 1); guard checks pass; help lines at grade 6.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild step 6, markets and rules".

**Done notes (10 December 2026).**
- Built under `src/ui/editor/markets/`:
  - `MarketsStep.tsx` (lazy-loaded from `ProjectWorkspace.tsx`): "Where will you sell it?" tick boxes (`CheckboxRow`); reveals only the sections required by the chosen markets (garment weights per size updating immediately on `onChange` so `Cmd/Ctrl+S` saves without leaving the box, one card per material with plain-English why-lines at grade ≤ 6, production batches, EU Digital Product Passport export respecting `!isRunApparelPack` supplier-name default, and live compliance findings).
  - `MaterialComplianceSheet.tsx`: per-material `Sheet` for PFAS status, restricted chemicals (RSL), recycled/organic shares per fibre, certificates + file upload, lab test reports, and supply chain.
  - `PassportSheet.tsx`: EU Digital Product Passport identifiers `Sheet`.
  - `marketChanges.ts`: pure helpers (`requiredMarketRecords`, `toggleMarket`, `setGarmentWeight`, batch/material/certificate/test-report/supply-chain updaters) matching `complianceEngine.ts` rule-for-rule.
- Fixed `CheckboxRow.tsx` to render a full-row transparent native `<input type="checkbox">` (`appearance-none bg-transparent inset-0 size-full`) inside `<label>` with `has-[:focus-visible]` focus ring so pointer/Playwright `.check()` hits the checkbox directly without React Aria's 1px `clip` interception while keeping full 44px hit targets, focus rings, and zero axe violations.
- Removed `LazyCompliancePanel` from `ProjectWorkspace.tsx` (**2,114 → 2,112 lines**, `ProjectWorkspace` gzipped chunk **39.40 KB**; `MarketsStep` lazy chunk **7.71 KB** vs old `CompliancePanel` **15.12 KB**).
- Checks: `npm test` **239/239** (33/33 in `redesign_editor.test.ts`); `npm run lint` exit 0; production Vite build exit 0; Playwright Chrome (`editor-markets.spec.ts` + `steps-guard.spec.ts` + `editor-undo.spec.ts` + `ui-kit.spec.ts`) **66 passed, 20 skipped, 0 failed**; `security_*.test.ts` untouched vs `main`.

### Task 9: Step 7, Samples and fit, factory comments, 3D

**Files:** `src/ui/editor/samples/*`, `e2e/editor-samples.spec.ts`; `SampleRoundsPanel.tsx`, `FactoryCommentsPanel.tsx`, `ThreeDPanel.tsx` replaced.

Simple: each sample round as a card; "Measure this sample" goes through the measurements one at a time beside the spec (as Plan 1's step does), saying in words when a value is outside the allowed difference; "Apply agreed changes" shows what will change in a `Dialog`. Factory comments as a short thread. 3D links and U3M fabric files as a list.

- [x] **Step 1: Write the failing tests:** rules at 6 widths, 3 looks; number boxes 72px or wider; an out-of-range value is said in words, not colour only; guard checks pass.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild step 7, samples, factory comments and 3D".

**Done notes (10 December 2026).**
- Built under `src/ui/editor/samples/`:
  - `SamplesStep.tsx` (lazy-loaded from `ProjectWorkspace.tsx`): bulk release status banner, sample rounds section (`Sample type`, `Size measured`, `Start round`), `FactoryCommentsSection`, `ThreeDSection`, and `RoundDetailsSheet`.
  - `SampleRoundCard.tsx`: each sample round as a calm card with "Measure this sample" switching cleanly between one-at-a-time measuring beside the spec (default in Simple view) and all measurements (default in Expert view), number inputs ≥ 96px wide updating immediately on `onChange`, plain-word status badges ("Over allowed difference", "Under allowed difference", "Within allowed difference"), fit comments + photo upload, decision bar, and an "Apply agreed changes" preview `Dialog`.
  - `RoundDetailsSheet.tsx`: dates, factory, colour option, fit model, fabric used, sample photos, PP/TOP sign-off checklist + history, decision history, and safe removal of undecided rounds.
  - `FactoryCommentsSection.tsx` and `ThreeDSection.tsx`: short calm comment thread with offline JSON file import, plus fabric U3M file linking and 3D style file list.
  - `sampleChanges.ts`: pure helpers (`describeSampleMeasurement`, `pendingSpecChanges`, round/comment/3D updaters) and `SAMPLES_STEP` copy in `src/ui/copy/terms.ts` (grade ≤ 6, British spelling).
- Removed `LazySampleRoundsPanel`, `LazyFactoryCommentsPanel`, and `LazyThreeDPanel` from `ProjectWorkspace.tsx` (**2,112 → 2,087 lines**, `ProjectWorkspace` gzipped chunk **39.25 KB**; `SamplesStep` lazy chunk **10.40 KB** replacing 3 legacy chunks totalling 12.55 KB).
- Checks: `npm test` **241/241** (35/35 in `redesign_editor.test.ts`); `npm run lint` exit 0; production Vite build exit 0; Playwright Chrome (`editor-samples.spec.ts` + `steps-guard.spec.ts` + `editor-undo.spec.ts`) **22 passed, 20 skipped, 0 failed** with zero edits to `steps-guard.spec.ts` or `editor-undo.spec.ts`; `security_*.test.ts` untouched vs `main`.

### Task 10: Bring in a file (import)

**Files:** `src/ui/editor/import/*`, `e2e/editor-import.spec.ts`; `DocumentImportStudio.tsx` replaced. The import engine (`src/domain/*import*`, text recognition) stays as it is.

On `StepFlow` in a `Sheet` (phones) or a wide `Dialog`: Choose a file → Check what we read → Match the columns → Check the changes → Bring them in. "Past imports" (undo an import) under More. Every limit and refusal said in plain words.

- [x] **Step 1: Write the failing tests:** rules at 6 widths, 3 looks, each step; a CSV and an Excel file of measurements come in and their values are saved (checked through the API); a refused file says why; guard check passes; import unit tests pass unchanged.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild bring in a file".

**Done notes (10 December 2026).**
- Built under `src/ui/editor/import/`:
  - `ImportFlow.tsx` (lazy-loaded from `ProjectWorkspace.tsx`): opens in a `Sheet` on phones (`< 640px`) and a wide `Dialog` on larger screens, running the five steps on `StepFlow` (`Choose a file → Check what we read → Match the columns → Check the changes → Bring them in`) with plain-English limits and refusals (empty, over 5 MB, unreadable), sample files, OCR/manual chart text, `.runpack.json` backup restore, CAD reference download, column matching, saved profiles, responsive diff cards, and transactional commit.
  - `PastImportsSheet.tsx` (opened from `More → Past imports`): lists committed import history for the pack with "Undo this import" (restoring the pre-import revision via a confirmation `Dialog`) and saved column-match profile management.
  - `importHelpers.ts`: pure helpers (`validateImportFileSize`, `stepForImportDomain`, `IMPORT_STEP_TITLES`, domain/field labels, sample payloads) and `IMPORT_FLOW` copy in `src/ui/copy/terms.ts` (grade ≤ 6, British spelling).
- Enhanced `StepFlow.tsx` backwards-compatibly with optional `selectedKey`, `onSelectionChange`, `onBeforeNext`, and responsive wrapping for flows with more than 3 steps.
- Removed `LazyDocumentImportStudio` from `ProjectWorkspace.tsx` (`ImportFlow` + `importHelpers` + `PastImportsSheet` lazy chunks total **17.03 KB** gzipped vs old `DocumentImportStudio` **18.97 KB**).
- Checks: `npm test` **243/243** (37/37 in `redesign_editor.test.ts`; all import engine tests untouched and passing); `npm run lint` exit 0; production Vite build exit 0; Playwright Chrome (`editor-import.spec.ts` + `steps-guard.spec.ts` + `new-pack.spec.ts`) **38 passed, 10 skipped, 0 failed** (including all 6 widths × 5 steps, axe in 3 looks on desktop & phone, real CSV + real `.xlsx` import verified via API, empty-file refusal, and Past imports); `security_*.test.ts` and `src/domain/import*` untouched vs `main`.

### Task 11: Costing (staff only)

**Files:** `src/ui/editor/costing/CostingPage.tsx`, `e2e/editor-costing.spec.ts`; `CostingPanel.tsx` replaced.

A staff-only place after "Check and send", not one of the seven steps. Cost lines as a table that does not scroll the page sideways (today it does on a phone), totals in words and numbers. Customers never see it (checked).

- [x] **Step 1: Write the failing tests:** rules at 6 widths, 3 looks; no sideways scroll at 320px; a customer account has no costing place, and `GET /api/v1/projects/:id/costing` answers a customer exactly as it does today (recorded by the Task 1 guard; not checked yet what that answer is); guard check passes.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild costing for staff".

**Done notes (10 December 2026).**
- Built under `src/ui/editor/costing/`:
  - `CostingPage.tsx` (lazy-loaded from `ProjectWorkspace.tsx`): staff-only costing sheet displaying totals in both plain words (`costing-totals-words`) and crisp numbers, currencies & order size, material cost lines (table on desktop `>= 1024px`, stacked calm cards below `1024px` so 320px phones have zero sideways scroll), other costs & margins, factory quote comparison, CSV download, notes, and immediate `onChange` draft updates.
  - `costingHelpers.ts`: pure helpers (`describeCostingTotals`, `parseNonNegativeNumber`, `formatMoney`, `csvCell`) and `COSTING_PAGE` copy in `src/ui/copy/terms.ts` (grade ≤ 6, British spelling).
- Removed `LazyCostingPanel` from `ProjectWorkspace.tsx` (`CostingPage` lazy chunk **5.02 KB** gzipped).
- Checks: `npm test` **245/245** (39/39 in `redesign_editor.test.ts`); `npm run lint` exit 0; production Vite build exit 0; Playwright Chrome (`editor-costing.spec.ts` + `steps-guard.spec.ts`) **12 passed, 10 skipped, 0 failed** (including 6 widths with 0px sideways scroll at 320px, axe in 3 looks on desktop & phone, totals in words and numbers, customer has no costing button + API returns 403, and untouched `steps-guard.spec.ts`); `security_*.test.ts` untouched vs `main`.

### Task 12: Expert view under the seven names; the last old measurement tools move

**Files:** `src/ui/editor/measurements/MeasurementTable.tsx`, `src/components/ProjectWorkspace.tsx`, `e2e/measurements-expert.spec.ts`, `e2e/editor-expert.spec.ts`.

Expert uses the same step list as a side list on desktop (the seven, then Check and send, then Costing for staff). Each step shows its dense form. The old full measurement table ("All settings", kept since Plan 1) goes: its tools move into the new table: search, add and remove (with today's removal review), the type, rule, step and formula, how to measure, code (with today's code dialog), bulk check, and pins. The old tree, inspector and "Complete Dossier View" are removed. `ProjectWorkspace.tsx` keeps only state, calls and the step switch.

- [x] **Step 1: Write the failing tests:** Expert's names equal `STEPS` (unit test from Task 1, now on the real screen too); every tool from "All settings" is reachable in the new table and saves (one check each); the 210-row pack still types in under 100ms; rules at 6 widths, 3 looks.
- [x] **Step 2:** Build; remove the old Expert code. Measure `ProjectWorkspace.tsx`'s length before and after. **Step 3:** tests green, the four standing checks, the speed check. **Step 4:** Commit: "Group Expert view under the seven steps and retire the old measurement table".

**Done notes (10 December 2026).**
- Moved every remaining tool from the retired legacy `"All settings"` measurement table directly into the Expert measurement table under `src/ui/editor/measurements/`:
  - `measurementTableHelpers.ts`: pure helpers (`addMeasurementRow`, `applyMeasurementCodeChange`, `applyBulkMeasurementUpdate`, `recalculateProjectMeasurements`) and plain-word label maps.
  - `MeasurementSettingsSheet.tsx`: per-row settings `Sheet` with code (`Change code` opening `MeasurementCodeDialog`), name, how to measure, dimension type, grading rule, step, per-size steps, formula with live validation, single-row check status/reset, linked drawing pins count + `Open drawings`, and `Remove measurement` (opening `MeasurementRemovalDialog`). Closes the sheet before opening portal modals (`MeasurementCodeDialog` / `MeasurementRemovalDialog`) so React Aria's `ModalOverlay` never leaves portal dialogs `inert`.
  - `BulkCheckSheet.tsx`: multi-row verification `Sheet` (select all / per-row checkboxes, method, basis/note, record check, set finished garment, reset check).
  - `MeasurementTable.tsx`: added toolbar (`SearchField`, `Row settings`, `Add measurement`, `Bulk check`, `Recalculate sizes`), `VAL-GRD-006` out-of-sync notice, `Pin (N)` link badge on row headers, and mounted sheets/dialogs only when open so typing in a 210-row pack stays under 100ms.
- Retired `showAllMeasurementSettings` and the legacy `"All settings"` measurement table, handlers, state, and imports from `src/components/ProjectWorkspace.tsx`, and lazy-loaded `LazyMeasurementStep` and `LazyMeasurementTable`:
  - `ProjectWorkspace.tsx` length: **2,102 lines → 896 lines** (down from **5,038 lines** at the start of Plan 3).
  - `ProjectWorkspace` production gzipped chunk: **45.87 KB → 13.83 KB** (`MeasurementTable` 11.41 KB, `MeasurementStep` 3.14 KB).
- Checks: `npm test` **246/246** (40/40 in `redesign_editor.test.ts`); `npm run lint` exit 0; production Vite build exit 0; Playwright Chrome (`measurements-simple.spec.ts` + `measurements-expert.spec.ts` + `editor-expert.spec.ts`) **28 passed, 14 skipped, 0 failed** (including real-screen Expert step names equal `STEPS`, every retired `"All settings"` tool verified saving via API, 210-row typing under 100ms, 6 widths, and axe in 3 looks); `npm run check:speed -- --editor-min 88 --home-min 95` (`lighthouse@13.7.0`): **Home 100** (100/100/100, LCP 0.90 s), **Editor 90** (90/89/90, LCP 3.71 s), **Accessibility 100/100**; `security_*.test.ts` untouched vs `main`.

### Task 13: Gate for Plan 3

**Files:** `e2e/gate-3.spec.ts`, `docs/REDESIGN_GATE_3.md`, `docs/usability/STUDIO_USABILITY_CHECK_PLAN_3.md`, `docs/reviews/gate-3/`.

- [x] **Step 1:** The four standing checks; read the counts, not a summary line.
- [x] **Step 2:** `e2e/gate-3.spec.ts`: the programme rules on the frame, each of the seven steps (Simple and Expert), Check and send's entry, import and costing at 320, 390, 640, 768, 1280 and 1440px; axe in light, dark and High Contrast; phone first screens 15 or fewer; undo in each step; motion 220ms and 0ms under reduced motion; one keystroke under 100ms on 210 measurements. Run `--repeat-each=3`; every run must pass. The Plan 1 and Plan 2 gate specs pass too.
- [x] **Step 3:** Speed: editor 88 or more (Hateem, 4 Dec; was 90), home 95 or more, accessibility 100.
- [x] **Step 4:** Usability cards for a nested session Hateem starts: (1) start a hoodie pack, fill in steps 1–4 and download its factory PDF in under 15 minutes; (2) on a phone, add a fabric and a colour, then undo a mistake; (3) bring in a measurement sheet from Excel; (4) record a sample round with one value out of range. Set-up commands run once on a throwaway copy.
- [x] **Step 5:** Screenshots (1440 × 900, 768 × 1024, 390 × 844; light and dark) in `docs/reviews/gate-3/`, looked at by me first, then shown on a contact sheet in `playwright-report/review/` in the in-app browser. Gate report written. Numbers, screenshots and cards to Hateem; merge `feature/redesign-3` into `main` only on his yes. Risk group named again (2).

**Done notes (11 December 2026).**
- Full Gate 3 report written in `docs/REDESIGN_GATE_3.md`, usability cards in `docs/usability/STUDIO_USABILITY_CHECK_PLAN_3.md` (set-up commands verified verbatim on throwaway copy), 54 screenshots in `docs/reviews/gate-3/` + contact sheet `playwright-report/review/gate-3.html`.
- Visual inspection of Gate 3 screenshots caught and fixed 3 issues before finalizing: undefined `var(--*)` tokens on `DrawingCanvas.tsx` (fixed to `var(--color-*)` + regression check), double-active sidebar highlight on `Costing`/`Check and send` in `EditorFrame.tsx`, and narrow search placeholder clipping in `MeasurementTable.tsx`.
- Post-fix standing checks: `npm test` **246/246**; `npm run lint` exit 0; scratch production build exit 0 (`index` 213.69 KB, `ProjectWorkspace` 13.83 KB gzipped); full Playwright Chrome suite **363 passed, 199 skipped, 0 failed** (incl. Plan 1 & Plan 2 gates) + post-fix regression **63 passed, 39 skipped, 0 failed**; `e2e/gate-3.spec.ts --repeat-each=3` **63/63 passed, 0 failed, 0 flaky**; Lighthouse 13.7.0 mobile **Home 100** (`100, 100, 100`, 0.90 s), **Editor 90** (`90, 90, 90`, 3.70 s), **Accessibility 100/100**.
- Frozen engine & security tests untouched vs `main`. **Waiting on Hateem's yes before merging `feature/redesign-3` into `main` (Risk group 2).**

---

## What Plan 3 does not change

- Check and send, the factory PDF, the receipt and comparing versions (Plan 4). Step 5's checks, versions and send panel move behind "Check and send" unchanged.
- The review queue and review workspace (Plan 5), apart from grouping their section lists under the seven names (Task 1).
- The admin console, System status, Audit log and template management (Payload CMS later).
- How packs are stored, checked, imported, drawn or printed (engine frozen; decision 2 may add the PDF contents in Plan 4).
- The light / dark / High Contrast switch (final gate): the studio stays light.

## Self-review (4 December 2026)

- Coverage, checked against the programme's inventory: steps 1, 3, 4, 5, 6, 7 (Tasks 4–9), import (10), costing (11), React Aria `Wizard` with `allowsSelectingIncompleteSteps` and `completedKeys` (2), Expert regrouped (12), the names test (1), undo in every step, finding 7 (3), the first screen and its speed (2, 4), the browser pop-ups in these steps (5), the eight browser-test files and the two older gates (2, 13). Lab dips move from step 7 to step 3, as the programme's row for step 3 says.
- Facts checked today: the four standing checks (196/196; lint 0; build OK, 209.40 KB; e2e 269 passed, 137 skipped, 0 failed); every number in the starting-point table (throwaway spec, run 4 Dec); speed 89/100; Socket for react-aria 3.54.0 (unchanged); React Aria Wizard's `allowsSelectingIncompleteSteps` and `completedKeys` (react-aria.adobe.com/Wizard.md, as served 4 Dec 2026); the PDF section titles' home (`src/domain/pdfPublishingSchemas.ts`); the two `window.confirm` calls; the 3D panel's scope (no GLB); the old-word uses in `e2e/` (found in baseline, gate, home, measurements-expert, new-pack, small-fixes, view-switch and `support/studio.ts`; measurements-simple depends on them through `openPack` and `goToStep`); no browser test covers the old steps' behaviour.
- Not checked: how long each task takes; whether the drawing tool's pins can meet 44px without an engine change (Task 7 stop rule); whether 90 holds (Task 2 stop rule); the review screens' grouped section lists in a screen reader beyond axe.
