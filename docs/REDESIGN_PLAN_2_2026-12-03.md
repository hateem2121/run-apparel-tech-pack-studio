# Studio Redesign, Plan 2: editor speed, Projects home, new pack and sign-in — Implementation Plan

> Written 3 December 2026; Hateem said yes the same day to Tasks 1 and 2 first. Work is done in this conversation, one task after another (rule 1: no helpers in this project). Steps use checkboxes.

**Goal:** a brand founder opens the studio, sees at a glance what to do next, starts a pack in three short steps with real garment pictures, and the editor opens quickly on a phone. Returning people sign in, accept an invitation or reset a password on calm, plain screens.

**Architecture:** the same as Plan 1. New screens live in `src/ui/`, are built from the Plan 1 building blocks and tokens, and plug into today's engine through the same calls `App.tsx` uses now. The engine (`src/domain/`, `migrations/`) stays frozen. One server change is proposed in Task 5 and is built only if Hateem agrees.

**Spec:** [the programme](REDESIGN_PROGRAMME_2026-12-03.md) (rules every screen meets, Plan 2 row), [the Plan 1 gate](REDESIGN_GATE_1.md) (editor speed miss, decisions of 3 Dec), the [honest check-up](reviews/HONEST_REVIEW_2026-12-03.html) (findings 4, 6, 12, 15 for these screens), and the 30 November scope note for Plan 2: "Projects home that says what to do next; statuses including 'Changes requested'; 'New tech pack' for everyone allowed to create; the new-pack flow with garment pictures and three short steps."

## Starting point (measured 3 December 2026)

| Screen | Today |
|---|---|
| Editor on a phone, Lighthouse 13.7.0 | Speed 85 (pass mark 90), largest paint 4.37 s; the largest element is the editor's "Chapter 01", which waits for: main code and 25 small domain files → the pack from the server → the editor's code (55 KB) → the drawing list |
| Projects home on a phone, Lighthouse | Speed 100, accessibility 100 |
| Projects home, desktop (30 Nov record) | 30 controls on the first screen, 32% of text under 12px |
| New-pack window, desktop (30 Nov record) | 43 controls on the first screen, 49% of text under 12px; one sentence at grade 14.6 (fixed in Plan 1 Task 1A) |
| Garment pictures | The built-in category drawings are nearly all one T-shirt outline (hoodie without a hood, jacket the same as a tee); bags and accessories are the same rectangle. Not usable as "pick what you're making" pictures. |
| Project list data | Gives each pack's own state (draft, in progress, submitted, reviewed, archived) but not its latest submission, so "Changes requested" cannot be shown without a server change |
| Sign-in window | 935 lines, six parts in one window: sign in, accept invitation, reset password, first administrator, your account, admin console |

## Decisions this plan relies on

| Date | Decision (Hateem) |
|---|---|
| 30 Nov | "New tech pack" for everyone allowed to create, not only customers. |
| 3 Dec | Every screen, the same rules; space first; light until every screen is rebuilt; English on factory pages; no hosting, a local Mac app. |
| 3 Dec | The editor speed miss (85) is fixed first in the next plan and measured again. |
| 3 Dec | Start: build Tasks 1 and 2, then stop and show the numbers. |
| 3 Dec | Task 5's server change is allowed (latest submission in the project list, from existing records). |
| 3 Dec | The garment pictures are drawn in code, in the brand's line style, and approved by Hateem in the gallery. |
| 3 Dec | No admin pages in the studio: the admin console, System status, Audit log and template library management keep working as they are until they are linked to the Payload CMS in `~/Sites/Model-Viewer-main/apps/cms`. The first-administrator setup screen stays and is restyled in Task 8. |

## Global constraints

- All of Plan 1's constraints stand: engine frozen, new code in `src/ui/`, tokens only, React Aria 1.23.0, British spelling, help text at grade 6 or lower, every control at least 44 × 44px, the four standing checks after every task (`npm test`, `npm run lint`, `NODE_ENV=production vite build` into a scratch folder, `npm run test:e2e`), temporary data folders for every check, one commit per task on branch `feature/redesign-2`, merge only on Hateem's yes.
- New packages: none planned. Any package needs a Socket score and Hateem's yes first.
- Every test is written first and seen failing before the code that makes it pass; when a test is written after (as happened in Plan 1 Task 7), the plan's notes say so and the test is then proved against the old code.
- Proofs that put old code back use `git stash` and an explicit `git stash pop` in the same step, checked with `git stash list` (lesson from Plan 1).

## File structure

| Path | Responsibility |
|---|---|
| `scripts/check-phone-speed.mts` (new) | Repeatable Lighthouse check on a production copy in a scratch folder |
| `src/main.tsx`, `src/App.tsx` | Start-up order (Task 2) |
| `src/ui/components/{Menu,SearchField,Select,ChoiceCards,Sheet,EmptyState}.tsx` (new) | More building blocks on React Aria |
| `src/ui/components/StepFlow.tsx` (new) | The three-step flow on React Aria `Wizard` |
| `src/ui/art/garments.tsx` (new) | One simple line drawing per kind of product (Task 4) |
| `src/ui/copy/terms.ts` | Status words, home and sign-in words |
| `src/ui/home/{ProjectsHome,PackCard,PackTable,HomeFilters}.tsx` (new) | The Projects home |
| `src/ui/newpack/NewPackFlow.tsx` (new) | The new-pack flow |
| `src/ui/account/{SignInPage,AccountPage}.tsx` (new) | Sign in, invitation, reset, first administrator, your account |
| `src/ui/shell/AlertsSheet.tsx` (new) | The alerts drawer |
| `server.ts` (only if Task 5 is agreed) | Latest submission state in the project summary |
| `e2e/*.spec.ts` (new per task), `e2e/gate-2.spec.ts` | Checks |

---

### Task 1: A repeatable phone speed check

The Plan 1 gate built a production copy by hand. This makes it one command, so every plan measures speed the same way.

**Files:** create `scripts/check-phone-speed.mts`; modify `package.json` (`"check:speed"`).

- [x] **Step 1:** The script builds into a scratch folder, links `node_modules`, starts a production copy on a free port with a temporary data folder and a one-time setup secret, creates a first administrator and one hoodie pack through the API (with the CSRF token), runs Lighthouse 13.7.0 (mobile, simulated throttling, `--only-categories=performance,accessibility`) three times on the Projects home and on the editor, prints the median score, largest paint and the largest element for each, then stops the copy and removes the folder. Lighthouse runs through `npx` and is not added to the project.
- [x] **Step 2:** Run it on today's `main`. Expected: home 100/100, editor 85/100 (the gate's numbers); record them. **Measured 3 Dec:** editor 85, 85, 85 (largest paint 4.37 s, "Chapter 01"); home **91, 91, 91** (largest paint 3.46 s, the "Tech Pack Projects" heading). In the gate the home gave 91, 100, 100. The home is also under its pass mark of 95, so Task 2 must lift both.
- [x] **Step 3:** Commit: "Add a repeatable phone speed check". *(Committed as `2f1cb3b`; ticked 4 Dec.)*

### Task 2: Editor speed on a phone (85 → 90 or more)

Guided by web.dev "Optimize LCP" (Walton and Pollard, updated 31 Mar 2025, read 3 Dec 2026): the editor's largest element is text, so its whole delay is render delay — it waits for code and data. The fix is to start the work earlier and send less before the first paint. Each step is measured with Task 1's check; a step that does not help is undone.

**Files:** `src/main.tsx`, `src/App.tsx`, possibly `src/services/apiClient.ts`; `e2e/speed.spec.ts` (new).

- [x] **Step 1: Write the failing check** in `e2e/speed.spec.ts`: on a development copy, opening `/?view=specification&project=…` starts the pack request before the main code finishes running (Resource Timing: the pack request's `startTime` is earlier than the editor chunk's `responseEnd`), and the start-up code no longer loads the domain files listed in the gate (count of `/assets/*.js` requested before the first API call is 10 or fewer, today 25).
- [x] **Step 2: Start the data early.** When the address names a pack, `main.tsx` asks for the pack and the account straight away, before React starts, and `App.tsx` uses those answers instead of asking again.
- [ ] **Step 3: Send less at start.** `App.tsx` stops importing the validation engine, the draft merge and the backup service at the top; they load when first needed (saving, conflicts, backups). Measure the start-up code size before and after.
- [x] **Step 4:** Run Task 1's check after each step. Pass: editor speed 90 or more, Projects home 95 or more, accessibility 100 on both, no rule broken in `e2e/gate.spec.ts`. **Stop rule:** if three measured attempts leave the editor under 90, stop, write down the numbers and ask Hateem; do not make the header title large again to win the score.
- [x] **Step 5:** The four standing checks; commit: "Start the editor's data early and load less at start (phone speed N → M)".

**Done notes (3 December 2026), stopped at the stop rule.** Steps 1–3 were done differently from the plan text, following what the measurements showed:

| Attempt | Change | Editor | Home | Kept |
|---|---|---|---|---|
| Start | — | 85 (4.37 s) | 91 | — |
| 1 | `index.html` starts the account check and the pack request before the app's code loads; `apiClient.takeEarlyRequest` uses each answer once | 84 | 100 | yes |
| 2 | Editor code downloads at start, on its own | 84 | 91 | undone |
| 3 | The editor's code loads outside `<Suspense>`: React reveals suspended content at most once every 300 ms (react.dev `<Suspense>` caveats, read 3 Dec), which held the editor back about 300 ms after its code had arrived. A failed download now says so, with "Try again" | 84 (runs 84, 84, 100) | 100 | yes |
| 4 | `vite.config.ts`: Rolldown `codeSplitting` group with `tags: ['$initial']` puts everything the first screen needs in one file (24 files, 213 KB → 2 files, 205 KB compressed) | 88 (3.94 s) | 100 | yes |
| 5 | On a pack's address `index.html` also preloads the editor's code; a small build plugin in `vite.config.ts` fills in the file names | **89 (3.75 s)** | **100** | yes |

- Unthrottled, the editor's largest paint went from 0.46 s to about 0.09–0.11 s (Lighthouse traces). The simulated phone still counts every byte before it: about 260 KB of code and 113 KB of fonts.
- Lesson: when the largest paint comes after the first paint, Lighthouse's simulation charges all code and fonts requested before it; when both are the same paint, it scores 100. That is why single runs jump between 84 and 100.
- Tests: `e2e/speed.spec.ts` (3 checks: pack asked before the account check answers — red 646 ms vs 553 ms, then green; no "Opening the studio…" fallback while the editor opens — red, then green; one account check on the home — guard). `axeViolations` now waits for a still screen (the editor opens sooner, so axe once caught a colour mid-change on the measurements step: 1 of 3 runs failed before, 40 of 40 after).
- Standing checks: `npm test` 186/186; lint 0 errors; production build OK; `npm run test:e2e` 121 passed, 57 skipped, 0 failed.
- Not done from the plan text: Step 3 (removing the validation engine, draft merge and backup service from the start-up code). Measured: they are needed by the editor anyway, so on the editor page it only helps if they leave the first download altogether.
- **Open, for Hateem (asked 3 Dec, answered "wrap up for now"):** accept 89 and re-measure in Plan 3 (recommended: Plan 3 rebuilds the editor's first screen, including the old "Chapter 01" heading and its extra serif font), or one more try with lighter start code, or one more try with lighter fonts (stop preloading or trim the 61 KB Archivo font).
- **Decided 4 Dec 2026 (Hateem): accept 89 and measure again in Plan 3.** The agreed editor mark for the rest of Plan 2 (tasks that change start-up or the home, and the gate's Step 3) is **89**: `npm run check:speed -- --editor-min 89 --home-min 95`.
- Session start, 4 Dec: the four standing checks matched the numbers above (186/186; lint 0; build OK; e2e 121 passed, 57 skipped, 0 failed). Usability run results: not yet (Hateem, 4 Dec).

## Where we stopped (4 December 2026) — read this first next session

- Branch `feature/redesign-2`, merged into `main` on 4 Dec. Tasks 1–10 done; the gate passed (`docs/REDESIGN_GATE_2.md`). Commits after the plan: Task 1 `2f1cb3b`, Task 2 `e684072`, Task 3 `0f11320`, Task 4 `b953cbf`, MeasureField fix `88cf7a6`, Task 5 `799d25f`, Task 6 `9b92e95`, Task 7 `49c9478`, Task 8 `f12b0e1`, Task 9 `87b5a99`, Task 10 (the commit after it).
- **Merged (Hateem, 4 Dec: "Yes, merge now"):** `main` fast-forwarded to `5f902db`. **Plan 3 does not start without his yes.**
- Still waiting: the usability run results (Plan 1 cards and the new Plan 2 cards).
- Before Plan 3: re-check the Socket score of `react-aria` 3.54.0 (86, reason not readable on 3 Dec). Plan 3 measures the editor's speed again (89 agreed for Plan 2; 91 in the gate run, not shown to hold every time).
- Unused files left for Plan 6: `src/components/{ProjectDashboard,NotificationsDrawer,RenameProjectModal}.tsx`.
- Not checked: the HTML page has no Content-Security-Policy today; if one is added, the inline start-up script in `index.html` needs its hash.
- The first Plan 2 session's notes (3 Dec) follow in Task 2's done notes.

### Task 3: More building blocks

**Files:** create `src/ui/components/{Menu,SearchField,Select,ChoiceCards,Sheet,EmptyState,StepFlow}.tsx`; extend `src/ui/dev/UiKitPage.tsx` and `e2e/ui-kit.spec.ts`.

- `Menu`: React Aria `MenuTrigger` + `Menu` + `MenuItem` (a "More" menu for a pack). Items at least 44px tall.
- `SearchField`: React Aria `SearchField` with a clear button, 44px tall, 17px text.
- `Select`: React Aria `Select` + `Popover` + `ListBox`.
- `ChoiceCards`: React Aria `RadioGroup` where each choice is a card with a picture, a name and one line of help; the whole card is the target; arrow keys move between cards.
- `Sheet`: a side drawer on React Aria `Modal` (full width on phones), title required.
- `EmptyState`: picture, one sentence, one main button.
- `StepFlow`: React Aria `Wizard` (1.23.0) with `WizardStepList`, panels, Back and Next; the step list reads "Step 2 of 3" on phones.

- [x] **Step 1: Write the failing tests** in `e2e/ui-kit.spec.ts`: each new block passes the programme rules on the gallery page (no control under 44px, no text under 12px, no boxes in boxes, axe clean in light, dark and High Contrast); arrows move between `ChoiceCards`; Escape closes `Sheet` and focus returns; `StepFlow` Next is disabled until the step is complete when the step says so.
- [x] **Step 2:** Build the blocks and add them to the gallery. **Step 3:** checks green, the four standing checks. **Step 4:** Commit: "Add menu, search, select, choice cards, sheet, empty state and step flow".

**Done notes (4 December 2026).**
- Docs read 4 Dec 2026: react-aria.adobe.com pages for Wizard, Menu, SearchField, Select, RadioGroup and Modal, and the 1.23.0 type files in `node_modules`; Tailwind CSS "outline-style" and the v4 upgrade guide ("Renamed outline utility").
- Tests first: 11 new checks × 2 screen sizes, all 22 red (no page), then green. A 12th check was added after a finding (below), red then green.
- Rulings:
  - The blocks sit on a second gallery page, `/?view=ui-kit&part=2`. The empty state brings its own main button, and the existing gallery check allows exactly one per page. The step flow opens in a drawer, as Task 7 will use it. `src/main.tsx` is unchanged.
  - Two blocks were added that the plan text does not name. `TextField` is needed because Tasks 7 and 8 need text boxes and no block had one. `Popover` is shared by Menu and Select.
  - `ChoiceCards` uses `RadioField` + `RadioButton`, because 1.23.0 marks `Radio` deprecated. The label is the whole card. A first try stretched the label over the card with `::after`, and the test caught that a tap on the help line chose nothing: React Aria counts a press only inside the label's own box. The help line now sits inside the label, `aria-hidden`, and is still the radio's description (the test checks the name and the description).
  - `StepFlow`: on phones the step list is hidden and "Step N of 3" is shown. After Next, focus moves to the new step's heading. A step counts as done once it is passed and complete, so steps not yet reached are not ticked.
  - `measureScreen` now skips a control with `tabindex="-1"` inside a wrapper of 1 px or less: React Aria Select's form-only native `<select>`. Nobody can see, tab to or tap it. It read 115 × 21 px on desktop. Old screens do not use it, so their counts cannot change.
  - The phone rule in `src/index.css` that sets inputs to 16 px now skips inputs marked `data-ui`. The new boxes set 17 px themselves, which phones don't zoom either.
- **Found and fixed: keyboard focus rings were invisible on every rebuilt part since Plan 1** (WCAG 2.4.7). In Tailwind 4.3.5, `outline-none` and `outline-hidden` both set `--tw-outline-style: none`, so `data-focus-visible:outline-3` drew a 3 px ring with style "none". Measured in Chrome on the gallery: Save measurement, Back, Skip for now and both measurement boxes all had outline style `none`. Axe does not test this. Fix in `src/ui/` only: `outline-none` → `outline-hidden` (30 places; it keeps a transparent outline in forced-colours mode), and each of the 21 focus-ring classes gains a matching `outline-solid`. New check "keyboard focus draws a ring on every control" on both gallery pages: red, then green. Old screens are not touched; `CreateProjectModal` and `RenameProjectModal` are replaced in Tasks 7 and 9.
- On phones the same 16 px rule also shrank Plan 1's `MeasureField` number from 22 px to 16 px. **Hateem, 4 Dec: fix now.** The box now carries `data-ui`. New check "MeasureField shows its number at 22px on every screen": red on phone (16px), then green. `npm run test:e2e` 151 passed, 57 skipped, 0 failed.
- Checks: `e2e/ui-kit.spec.ts` 40/40 (desktop and phone). `npm test` 186/186; lint 0 errors; production build OK (the gallery is not in the output: 0 files); `npm run test:e2e` **147 passed, 57 skipped, 0 failed**. No speed run: Task 3 does not change start-up or the home (CSS class changes only on existing buttons).
- Screenshots looked at (desktop and phone, step flow open): calm, one main button, the phone shows "Step 1 of 3".

### Task 4: Garment pictures

**Files:** create `src/ui/art/garments.tsx`, `src/tests/redesign_garments.test.ts`.

One simple line drawing per kind of product the studio offers (11 today: T-shirts and polos, jerseys, training wear, activewear, shorts trousers and leggings, hoodies, jackets, caps, bags, sewn accessories, something else), drawn so each is recognisable at 96px: hood and pocket on the hoodie, zip and collar on the jacket, brim on the cap, straps on the bag. Ink lines on paper, the brand's 1px line weight scaled, no fill colours, `role="img"` with a plain name.

- [x] **Step 1: Write the failing tests:** every category in `PRODUCT_CATEGORY_CATALOG` has a picture; no two pictures are the same drawing; every picture has a name. **Step 2:** draw them (how they are made is a decision for Hateem — see questions). **Step 3:** show them in the gallery; checks green. **Step 4:** Commit: "Add a line drawing for each kind of product".

**Done notes (4 December 2026).**
- How the drawings are made was decided 3 Dec: drawn in code, in the brand's line style, approved in the gallery. Brand rules read 4 Dec in the `run-brand-guidelines` skill: ink lines, a 1 px line, no icon set, no fills.
- `src/ui/art/garments.tsx`: 11 SVG drawings on a 96 × 96 grid with a 1.5 line, in `currentColor` so they follow every theme; `role="img"` with a plain name, or `decorative` (aria-hidden) inside a card that already names it. What tells each apart: polo (collar, buttons), jersey (V-neck, number 10), training top (stand collar, short zip), sports bra (racer straps, band), shorts (drawcord waist), hoodie (hood, front pocket), jacket (high collar, full zip, two pockets), cap (curved brim), backpack (handle, straps, front pocket), sock (ribbed cuff), something else (dashed square with a plus).
- Tests first: `src/tests/redesign_garments.test.ts`, 5 checks (a picture for each of the 11 and none extra; a plain, unique name; no two drawings the same; ink lines only; can be hidden inside a card). Red (no file), then green. In the browser: a gallery check that shows all 11 at 96 px, each with its own name.
- Looked at by eye at 96 and 200 px. Second pass: a wider hood that closes in a V (the first one read like a head), and cuff lines moved up the sleeve.
- Checks: `npm test` 191/191; lint 0 errors; production build OK; `npm run test:e2e` **149 passed, 57 skipped, 0 failed**.
- **Approved by Hateem, 4 Dec 2026: "Approve as drawn"** (after seeing the 96 px gallery screenshot).

### Task 5: "Changes requested" on the home (server change, only if agreed)

**Files:** `server.ts` (project summary), `src/services/contracts.ts` (`ProjectListEntry` gains `latestSubmission?: { state, submittedAt }`), `src/tests/redesign_home.test.ts`.

- [x] **Step 1: Write the failing unit test:** a pack whose latest submission is `revision_requested` reports it in `GET /api/v1/projects?view=summary`; a pack with none reports nothing; another organisation's submissions never appear (tenant isolation, as in `security_milestone3.test.ts`).
- [x] **Step 2:** Add the field from the existing submission records (no new table, no migration). **Step 3:** the four standing checks. **Step 4:** Commit: "Show each pack's latest submission in the project list".

**Done notes (4 December 2026).**
- Nothing outside the code to read: the change uses the studio's own submission reader. Read in this session: `server.ts` summary branch, `SqliteTechPackStore.listProjects`, `SubmissionWorkflowService.listProjectSubmissions`, `SubmissionSnapshotRecordSchema`, `SubmissionWorkflowStateSchema`.
- Plan text corrected. There are two submission models. The old `submissions.review_status` (pending, accepted, revision_requested) is not enough: `in_technical_review`, `withdrawn` and `superseded` live only in the newer workflow records (`submission_records_meta`). So `latestSubmission.state` is the workflow state (`SubmissionWorkflowState`), read through `activeWorkflowSvc.listProjectSubmissions(actor, id)`. That is the same reader and access check as `GET /projects/:id/submissions`. It is newest first, maps the old field when no workflow record exists, and returns nothing to factory accounts.
- Checked: `listProjects` keeps a pack only when `canReadProject(actor, project, hasSnapshot)` holds, the same check `listProjectSubmissions` makes. So a listed pack never trips an "unauthorised" audit entry.
- Changed: `server.ts`, the summary branch only (+12 lines; one read per listed pack). `src/services/contracts.ts`: `latestSubmission?: { state, submittedAt }`. No repository, table or migration change.
- Test: `src/tests/redesign_home.test.ts`, run over HTTP with sample accounts: Alpha's pack sent back reports `revision_requested` with a valid date; a pack never sent reports nothing; Beta (another organisation) sees only its own pack (`submitted_awaiting_review`); neither response contains the other's pack or submission IDs; after Alpha edits and sends again, the newest (`submitted_awaiting_review`) is reported. Red (`undefined` vs `revision_requested`), then green.
- Checks: `npm test` 192/192, with the security tests unchanged (`git diff` empty); lint 0 errors; production build OK; `npm run test:e2e` **151 passed, 57 skipped, 0 failed**. Speed (`--editor-min 89 --home-min 95`): editor **89** (89, 89, 89), home **95** (100, 95, 95), accessibility 100 on both. The home meets its mark but is down from 100; Task 6 rebuilds the home and measures again.
- Hateem, 4 Dec, for Task 6: **the home owns "New tech pack"**. On the Projects home the header's copy is hidden; the title row shows it, or the empty state's "Start your first tech pack" on a first visit. Every other page keeps the header button.

If Hateem says no: the home shows "Sent to RUN APPAREL" for every submitted pack, and "Changes requested" waits.

### Task 6: The Projects home

**Files:** create `src/ui/home/{ProjectsHome,PackCard,PackTable,HomeFilters}.tsx`, `e2e/home.spec.ts`; modify `src/App.tsx` (render `ProjectsHome` instead of `ProjectDashboard`; keep every handler), `src/ui/copy/terms.ts`.

What it shows:
- A title ("Your tech packs") and one main button, "New tech pack", for everyone allowed to create (customers, staff, admin).
- Each pack as a card: its garment picture, name, code, a status in plain words, how far it has got ("2 of 3 measurements · 3 things needed"), and one next action ("Continue", or "See what to change" when changes are requested). Rename, duplicate, download a copy, archive or restore, and favourite sit in a "More" menu.
- Plain statuses: Draft · In progress · Sent to RUN APPAREL · Changes requested (Task 5) · Accepted by RUN APPAREL · Archived.
- Search always shown; category, folder, status, favourites and sort under "Filter and sort" (closed at first).
- An empty state for a first visit: the three steps of a new pack and "Start your first tech pack".
- A table view for people who prefer it (their own setting, as today), with the same actions.
- "Restore a backup" under a page-level "More" menu. The development sample-account switcher stays, marked "Development only".

- [x] **Step 1: Write the failing tests** in `e2e/home.spec.ts`: first screen 15 controls or fewer at 390px; the next action opens the pack (and, with Task 5, a pack with changes requested says "See what to change"); every old action still works through "More" (rename, duplicate, download, archive, restore, favourite); filters are found and applied; a staff account sees "New tech pack"; an empty studio shows the empty state; the programme rules at 6 widths; axe clean in 3 looks.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks, Task 1's speed check (home stays 95 or more). **Step 4:** Commit: "Rebuild the Projects home: what to do next, plain statuses, actions in one menu".

**Done notes (4 December 2026).**
- Docs read 4 Dec 2026: react-aria.adobe.com Disclosure and ToggleButtonGroup (both exist in 1.23.0's type files); Menu, Select and SearchField from Task 3.
- **Hateem, 4 Dec: the home owns "New tech pack".** On the home, the header's copy is hidden (`App.tsx`: no `onNewPack` when `activeNav` is `workspace`). The title row shows it, or the empty state's "Start your first tech pack" on a first visit. Other pages keep the header button.
- Found and fixed (plan decision of 30 Nov): the header gave "New tech pack" to customers only. Now it goes to everyone the server lets create: everyone but factory accounts (`createProject` → `assertNotFactory`). `canCreatePacks` in `App.tsx`.
- Built: `src/ui/home/{ProjectsHome,PackCard,PackTable,HomeFilters,HomeTitle,packStatus}.tsx/ts`; `KIND_NAMES` and `HOME` in `src/ui/copy/terms.ts` (short kind names with no repeated words, check-up finding 12). `App.tsx` renders the new home with every old handler.
- Rulings:
  - Statuses: an archived pack says "Archived". Otherwise the latest submission speaks ("Changes requested", "Accepted by RUN APPAREL", "Sent to RUN APPAREL"), unless it was withdrawn or replaced; otherwise the pack's own state. The next action is "Continue", "See what to change", or "Open" for someone who can only read.
  - "Changes requested" is also a choice under Status. It is worked out on the page from `latestSubmission`, because the server's filter has no such state. Usability card "find a pack with changes requested".
  - The table is a desktop choice, hidden below 640 px (phones always show cards). The stored choice now defaults to cards (`draftRecoveryService`: it defaulted to "table"); anyone who chose the table keeps it.
  - The admin home's "Manage access" button became a plain button, so the page keeps one main button. The admin strip is otherwise unchanged (not rebuilt, 3 Dec decision).
  - The home paints its own ground (`bg-bg` panel). In dark and High Contrast, axe found text on the old shell's fixed light page (6 problems); 0 after.
- **Speed, measured, and what changed because of it:**
  1. First build (home in the start-up code): home 100 but editor **88** (3.90 s). React Aria's lists and menus took the start-up file from 212 to 269 kB compressed.
  2. Home loaded on its own and preloaded from `index.html`: editor 89, but the production home was **blank** ("Cannot convert undefined or null to object"). I had called `resolveInitialNavFromUrl()` above `viewRoutes`. The development server and the browser suite did not show it; Lighthouse's "no paint" did. A throwaway production check (Chromium, console) confirmed it, then confirmed the fix.
  3. Fixed: home **92** (3.31 s); without the preload: **91** (3.46 s). The Lighthouse reports showed why: the home's file was requested at 58 ms, before the first paint at 69 ms. The full home then replaced the placeholder heading with a new element, which the browser counted as a later largest paint (101 ms).
  4. Final: `HomeFrame` + `HomeTitle` (start-up code) are drawn by `App.tsx` and kept; the home's body (its own 60 kB file, loaded after start) renders inside, so the heading is never replaced. `index.html` and `vite.config.ts` are unchanged from Task 2. **Home 100 (91, 100, 100; 0.90 s), editor 89 (89, 89, 89), accessibility 100.** Start-up file 207.5 kB compressed (212.3 at session start).
- Tests: `e2e/home.spec.ts` 19 checks (27 runs over desktop and phone; 11 skipped by design), red (27 failed) then green. Two test faults fixed on the way: pack names shared between the desktop and phone runs, and a "More for …" lookup that also matched "(Copy)". Unit: `packStatus`, `progressText` and `KIND_NAMES` (3 new tests in `src/tests/redesign_home.test.ts`), red then green.
- Checks: `npm test` 195/195; lint 0 errors; production build OK; `npm run test:e2e` **178 passed, 68 skipped, 0 failed**.
- Screenshots looked at: desktop and phone, light and dark, filters open, table. After them: the table's code and status no longer wrap, and a closed filter panel adds no gap.
- Not removed: `src/components/ProjectDashboard.tsx` is now unused. The plan does not name it, so it stays for Plan 6's unused-code check (Knip).

### Task 7: The new-pack flow

**Files:** create `src/ui/newpack/NewPackFlow.tsx`, `e2e/new-pack.spec.ts`; modify `src/App.tsx` (open `NewPackFlow`; the old `CreateProjectModal` is removed once the new flow passes), `e2e/baseline.spec.ts`, `e2e/small-fixes.spec.ts` and `e2e/view-switch.spec.ts` (they open the old window).

Three steps on `StepFlow`, in a `Sheet` on phones and a centred panel on bigger screens:
1. **What are you making?** `ChoiceCards` with the garment pictures. "Something else" asks for a name.
2. **Name it.** Product name and style code, each with one plain line of help and an example. Nothing is filled in for the person.
3. **Ready to start.** Measuring unit (cm, mm, in), Simple or Expert view, and a closed "More details" (season, folder, customer reference, a short summary). A summary of the choices and "Create tech pack". The pack opens at its first step.

"Start from a template instead" links to the Templates page. All of today's create rules stay (the server checks the same fields).

- [x] **Step 1: Write the failing tests:** each step has 15 controls or fewer at 390px; Next stays disabled until the step is complete, and says why; a hoodie pack named "Trail hoodie" with code TRAIL-01 in cm is created and opens; the chosen view becomes the person's own (Plan 1 Task 3 rule); "Something else" needs a name; Escape or Cancel leaves without creating anything; no developer words (the Plan 1 check moves here); axe clean in 3 looks; the old window's tests are moved to the new flow.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild the new-pack flow: three short steps with garment pictures".

**Done notes (4 December 2026).**
- Docs: React Aria Wizard (read for Task 3), Disclosure (Task 6). Drawings approved by Hateem 4 Dec.
- Built: `src/ui/newpack/NewPackFlow.tsx` on `StepFlow`, in a `Sheet` on phones (below 640 px) and a wide `Dialog` above that. Dialog gains `size="wide"` and scrolls inside itself on short screens. The words are in `NEW_PACK` and `KIND_HELP` in `terms.ts`; each kind's help line is taken from the catalogue's own description. The flow loads only when first opened, as the old window did (start-up file 208.1 kB compressed).
- Create rules kept: code and name required; "Something else" needs its own name; the unit starts at the kind's recommended unit (all 11 are cm today); folder falls back to "General Development"; the chosen view becomes the person's own (`App.handleCreateProject`, unchanged). Nothing is pre-filled: the old window's season "FW26" is gone. A failed create shows the server's message in the flow.
- Tests: `e2e/new-pack.spec.ts`, 13 checks × 2 sizes, red (26 failed) then green. Moved, not dropped: "no developer words", "same step count as the editor" and "no repeated category words" from `small-fixes.spec.ts`, and "the starting view chosen wins" from `view-switch.spec.ts`; the old copies are removed with a note pointing to the new file. `baseline.spec.ts` needed no change (it only waits for a dialog). Unit: a new check holds every new help line to grade 6. It was written after the words, and it failed on two (6.6 each): "Quarter-zips and warm-up tops." → "Zip-neck tops for warm-ups.", and "Shells, windbreakers and puffers." → "Rain shells, wind tops and puffers."
- Rulings:
  - After looking at the screenshots, the Back / Cancel / Next bar sticks to the bottom of the drawer or window (with 11 cards, Next was a long scroll away). Phone cards get a 96 px picture area; desktop keeps square pictures.
  - With the bar always in view, desktop step 1 counted 16 controls: a 14 px sliver of the third card row shows above the bar. My test had applied the 15-control rule at every width; the plan sets it at 390 px ("on phones" at the gate). The count is now checked at 390 px only; all other rules still run on desktop. The phone passes.
- **Found and fixed: the chosen card showed only a colour band, no outline** (WCAG 1.4.1). It was the same Tailwind 4 outline-style problem as the focus rings in Task 3. `data-selected:outline-solid` added; it was the only other outline in `src/ui/`. The gallery check now moves focus away and checks the outline. My first version passed without the fix, because the focus ring supplied the outline, so it was rewritten and then seen red (fix undone) and green (fix back).
- Removed, as the plan says: `src/components/CreateProjectModal.tsx`, and `existingFolders` in `App.tsx` (only that window used it).
- Checks: `npm test` 196/196; lint 0 errors; production build OK; `npm run test:e2e` **196 passed, 68 skipped, 0 failed**. Speed: home **100** (100, 91, 100), editor **89** (89, 89, 89), accessibility 100.
- Hateem, 4 Dec, for Task 8: "Your account" uses what exists. "Change password" sends a reset code and uses the existing reset, which signs you out on every device, then you sign in again. "Sign out everywhere" signs out each other device, then this one. No server change.

### Task 8: Sign in, invitations, password reset, first administrator and your account

**Files:** create `src/ui/account/{SignInPage,AccountPage}.tsx`, `e2e/account.spec.ts`; modify `src/App.tsx` (the signed-out page and the account button), `src/ui/shell/AppHeader.tsx`.

- A signed-out person sees one calm page: sign in (email, password), with "Forgot your password?", "I have an invitation" and, only before the first administrator exists, "Set up the first administrator". Each is its own short form on the same page, reached by a link, not tabs.
- "Your account" opens as a page: name, email, where you are signed in (with "Sign out of this device" and "Sign out everywhere"), change password.
- In development with a sample account, the header shows "Sample: Elena Vance" instead of "Sign in" (check-up finding 15).
- The admin console (accounts, invitations, test inbox) is unchanged and not rebuilt: it moves to the Payload CMS later (Hateem, 3 Dec).

- [x] **Step 1: Write the failing tests** against a production-style copy (sample accounts off): sign in with a real account; a wrong password says what to do in plain words and does not say whether the email exists; reset with a code; accept an invitation; set up the first administrator only when none exists; sign out; each form's first screen is 15 controls or fewer at 390px; axe clean in 3 looks; the security tests in `src/tests/security_*.test.ts` still pass unchanged.
- [x] **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild sign-in, invitations, password reset and your account".

**Done notes (4 December 2026).**
- Hateem, 4 Dec: "Your account" uses what exists. There is no server change. "Sign out everywhere" signs out each other session, then this one. "Change password" sends a reset code and uses the existing reset, which signs out every session (`securityService.resetPasswordWithToken`, checked).
- **Plan text adjusted ("production-style copy").** In production mode on this Mac there is no email provider, so the server turns invitations and reset codes off (`server.ts` 300–301: `unavailable`). The tests therefore run on a second studio in `playwright.config.ts`: port 3997, **sample accounts off**, real passwords, sessions and CSRF, development mode for the test inbox, its own temporary data folder and a fixed one-time setup code. Vite warns there that its live-reload port 24678 is taken; the tests do not need it. When email is unavailable, the reset form now says so in plain words instead of offering a form that cannot work.
- Built:
  - `src/ui/account/SignInPage.tsx`: one short form at a time, reached by links (no tabs): sign in; reset; invitation; first administrator, shown only while none exists and a setup code is set.
  - `src/ui/account/AccountPage.tsx` at `?view=account`: who you are, where you are signed in, password.
  - Words in `ACCOUNT` (`terms.ts`); both pages load on their own.
  - Header label: "Account" when signed in, "Sample: Elena Vance" with a sample account (check-up finding 15), "Sign in" when signed out. The account button opens the page. Signing out lands on the home's sign-in page.
  - The admin console still opens in the old window, unchanged.
  - Button gains a `link` look: underlined, no side padding, still 44 px tall. `px-0` on top of the Button's `px-5` did not reliably win (Plan 1's Tailwind note).
  - The wrong-password message is the same whether or not the email exists: "That email and password do not match. Check them and try again, or reset your password." The test compares the two.
- Tests: `e2e/account.spec.ts`, 11 checks in order on the desktop project (phone widths set inside): calm page and first screens at 390 px; axe in 3 looks on all four forms and the account page; first administrator once, then the link goes; sign in and the wrong-password words; accept an invitation; reset with a code; account page and sign out everywhere (a second device, by API, is signed out too); change password; "Sample: Elena Vance" in the header. Red first (the checks run in order, so they stop at the first failure).
- Found by the tests and fixed:
  - After a reset, the sign-in page re-asked the server who was signed in, which reloaded it and lost the "password changed" message.
  - The header wrapped to two rows at 1024 px for staff (113 px against 64): the sample label carried the organisation in brackets. The label now drops it ("Sample: Sora Takahashi").
  - Three test faults: a "Sign in" lookup that also matched the header; a sign-out step in a fresh browser; an expected session count of 2 where earlier tests had left a third, which is real.
- **Speed: home 90 (100, 90, 90), then 91 (90, 100, 91), against 95. Found the cause and fixed it.** The Lighthouse reports showed the first paint (header plus "Opening your workspace…", before the account check answered) one frame before the title. When that happens, the simulation charges the title for every file requested in between, including the home's body. This race existed since Task 6; the medians had fallen on the good side before.
  - Fix: nothing with text is drawn until the first account answer, with a 1.5 s cap. On this Mac the answer is local, and `index.html` already requested it.
  - The home's body file is now requested when the browser is idle after that paint. It was measured on its own first, at 91, and is kept.
  - Result: **home 100, 100, 100** (first and largest paint the same in every run: 76/76, 77/77, 79/79 ms); **editor 89** (89, 100, 89); accessibility 100.
- Checks: `npm test` 196/196; the two `src/tests/security_*.test.ts` files are unchanged since Plan 2 began (`git diff 94dd5d3` empty) and pass; lint 0 errors; production build OK; `npm run test:e2e` **207 passed, 79 skipped, 0 failed**.
- Screenshots looked at: sign-in (desktop and phone), first administrator, account page.

### Task 9: Alerts and rename

**Files:** create `src/ui/shell/AlertsSheet.tsx`; replace `NotificationsDrawer` and `RenameProjectModal` in `src/App.tsx`; `e2e/alerts.spec.ts`.

- [x] **Step 1: Write the failing tests:** alerts open in a `Sheet` titled "Alerts", unread ones say so in words, marking one read updates the count in the header, Escape returns focus to the header button; rename uses `Dialog`, keeps the code and name rules, and Escape cancels. **Step 2:** Build. **Step 3:** tests green, the four standing checks. **Step 4:** Commit: "Rebuild alerts and rename on the building blocks".

**Done notes (4 December 2026).**
- Built: `src/ui/shell/AlertsSheet.tsx`, a `Sheet` titled "Alerts". Unread alerts carry an "Unread" chip and a deeper band; "Mark as read" names the alert; each alert's link is a plain button-styled link, not a main button. `src/ui/home/RenameDialog.tsx`, a `Dialog` "Rename <name>" with Product name and Style code. Save stays off until both are filled, and the dialog says why. `App.tsx` uses both, still loaded only on first use. The old `NotificationsDrawer.tsx` and `RenameProjectModal.tsx` are unused now; the plan does not name their removal, so they stay for Plan 6's unused-code check.
- Tests: `e2e/alerts.spec.ts`, 12 checks. Alerts are made for real: Alpha sends a pack, RUN staff ask for changes. Red first: the drawer check and all 7 rename runs failed. Four alert checks already passed on the old drawer, by design, because they guard behaviour that must not change: the header count, Escape with focus back, the alert link, and axe in 3 looks. Alerts are checked on desktop, where the header shows Alerts in its row; the Sheet's phone width is checked in `ui-kit.spec.ts`.
- Checks: `npm test` 196/196; lint 0 errors; production build OK; `npm run test:e2e` **221 passed, 89 skipped, 0 failed**. Speed: home **100** (100, 100, 100), editor **89** (100, 89, 89), accessibility 100.
- Not changed: the alerts' own titles and messages ("Revision Requested: SHOT-01 Submission #1 …") are written by the server's workflow (engine, frozen).

### Task 10: Gate for Plan 2

**Files:** create `e2e/gate-2.spec.ts`, `docs/REDESIGN_GATE_2.md`.

- [x] **Step 1:** The four standing checks; read the counts, not a summary line.
- [x] **Step 2:** `e2e/gate-2.spec.ts` checks the programme rules on the new home, new-pack flow, sign-in and account pages, alerts and rename at 320, 390, 640, 768, 1280 and 1440px, and axe in light, dark and High Contrast; first screens 15 controls or fewer on phones. Run three times over; all must pass every time.
- [x] **Step 3:** Task 1's speed check: editor 89 or more (agreed 4 Dec; was 90), home 95 or more, accessibility 100.
- [x] **Step 4:** Usability task cards for these screens added to `docs/usability/`, for Hateem to run in a nested session in the Claude app (decision of 3 Dec): start a hoodie pack and download its PDF in under 15 minutes; find a pack with changes requested; reset a password.
- [x] **Step 5:** Screenshots (desktop, tablet, phone; light and dark) and the gate numbers to Hateem; merge `feature/redesign-2` into `main` only on his yes. *(Shown and asked 4 Dec; Hateem: yes, merged the same day.)*

**Done notes (4 December 2026).** Full report: [`docs/REDESIGN_GATE_2.md`](REDESIGN_GATE_2.md).
- Standing checks (final code): `npm test` 196/196; lint 0; build OK; `npm run test:e2e` **269 passed, 137 skipped, 0 failed**.
- `e2e/gate-2.spec.ts`: 48 checks (6 widths × the rules on 6 screens, plus axe in 3 looks), run `--repeat-each=3` twice. The first time, before two fixes found in the screenshots, gave 144/144; after them it gave **144/144** again (0 failed, 0 flaky). Sign-in and "Your account" run on the copy with sample accounts off, never in the same browser as the main studio (cookies on 127.0.0.1 are shared across ports).
- Speed: home **100** (100, 100, 100), editor **91** (91, 91, 100), accessibility 100. Earlier post-Task 8 runs gave editor medians of 89, so 90 is not shown to hold every time; the agreed mark is 89.
- Usability cards: `docs/usability/STUDIO_USABILITY_CHECK_PLAN_2.md`. Both set-up commands were run on a throwaway copy (port 3993, temporary data folder, removed after): the pack with changes requested reported `revision_requested`, and the account was created (HTTP 201) with the reset code offered.
- Screenshots: `docs/reviews/gate-2/`, 36 JPEGs (6 screens × desktop, tablet, phone × light, dark), 1.4 MB. Looking at them found two faults, both fixed and the gate rerun: on a phone, card text showed through below the new-pack flow's Next bar (its ground now covers the bottom padding); on a tablet the home's "More" wrapped onto its own row (the Cards / Table switch now starts at 1024px, where a table fits; before, at 640).

---

## What Plan 2 does not change

- The editor's other steps, import, PDF, review and staff pages (Plans 3–5).
- The admin console, System status, Audit log and template library management (Payload CMS later).
- How packs are stored, checked or printed (engine frozen; Task 5 reads existing records only).

## Self-review (3 December 2026)

- Coverage: the programme's Plan 2 row (home, new pack in three steps with garment pictures, sign-in, invitation and reset screens, alerts), the 30 Nov scope note (what to do next, "Changes requested", "New tech pack" for everyone), the gate's speed miss (first), and check-up findings 4 (header, done in Plan 1), 6 and 12 (new-pack words, carried into the new flow's tests), 15 (sample account shown as "Sign in").
- Each task has tests written first with a pass mark, a stop rule where the outcome is uncertain (Task 2), and the four standing checks.
- Facts checked today: Lighthouse 13.7.0 release notes and the gate numbers; React Aria 1.23.0 `Wizard`; the project summary's fields (`server.ts` `view=summary`); submission states (`SubmissionWorkflowStateSchema`, `revision_requested`); staff read-only on customer packs (`isExternalStaffSnapshotReader`); the category drawings (all 11 drawn and looked at).
- Not checked: how long each task takes; whether Task 2 reaches 90 (the stop rule covers it).
