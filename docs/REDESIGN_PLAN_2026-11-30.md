# Studio Redesign, Plan 1: Foundation and the Measurements step — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (subagents are off in this project under Hateem's rule 1, so subagent-driven development is not used). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the Paper & Ink foundation, a one-row header and per-person Simple/Expert views under today's engine, and rebuild the Measurements step (Simple cards and an Expert table, phone first) so it meets the report's pass marks.

**Architecture:** New interface code lives in `src/ui/` (tokens, building blocks on React Aria Components, header, editor parts). It plugs into today's `ProjectWorkspace.tsx` through its existing `project` + `onChangeProjectDraft` contract, so the engine (`src/domain/`, `server.ts`, `migrations/`) does not change. Measurement edits go through one pure function shared by old and new screens. Checks run as node:test unit tests (`npm test`) plus Playwright end-to-end specs with axe (`npm run test:e2e`).

**Tech Stack:** React 19.3, TypeScript 7.0, Tailwind CSS 4.3 (`@theme`, `@layer`, `@custom-variant`), Vite 8, react-aria-components 1.23.0, @tanstack/react-table 9.3.1, @playwright/test 1.65.2, @axe-core/playwright 4.14.1.

**Spec:** [Tech Pack Studio Report Card, v3](https://claude.ai/artifact/XWiPBnxcWxEF1mXzSDWoxn) (findings №02–№12, pass marks №09), the [Paper & Ink design system](https://claude.ai/artifact/1wwcF2EyLtsgfkeTrzADiY) (`project/tokens.json`, `project/README.md`), and the decisions below. Risk group 2: Hateem reviews before anything reaches `main`.

**Amended 3 December 2026:** Hateem widened the redesign to every screen. The map of all plans, the rules every screen meets and the version checks are in [REDESIGN_PROGRAMME_2026-12-03.md](REDESIGN_PROGRAMME_2026-12-03.md). This plan stays the first one. Changes here: react-aria-components 1.23.0 (was 1.22.1) and @playwright/test 1.65.2 (was 1.65.1); new Task 1A (today's small fixes); Task 2 adds the programme's new screen counts; the borders rule (space first, at most one line around a group).

## Decisions (Hateem, 30 November 2026)

| Question | Decision |
|---|---|
| Who first | Both: a Simple view for brand customers, an Expert view for RUN staff. The view is each person's own setting, never saved in the pack. |
| Approach | New screens on the same engine. |
| Look | Paper & Ink: light, dark and high contrast. |
| The two high bugs | Fixed inside the redesign: Task 3 (view switch) and Task 7 (hidden numbers on phones). |
| Building blocks | React Aria Components, without its optional Tailwind plugin. |
| Expert table | TanStack Table on a real HTML table with the W3C grid keys. |
| Order | Foundation, then the whole Measurements step, tried before the other six steps copy it. |
| Revision names | Print the submission number beside "Rev 1.0" (Plan 4). |
| Pass marks | At most 15 controls on a beginner's first screen; first pack and PDF in under 15 minutes for 4 of 5 runs. |
| Testers | Claude in a fresh nested session on an efficient model. This stands in for people; tests with real people stay open. |
| Test packages | @playwright/test and @axe-core/playwright, dev-only. |
| Scope (3 Dec) | Every screen; the same rules everywhere ([programme](REDESIGN_PROGRAMME_2026-12-03.md)). |
| Borders (3 Dec) | Space first, then a soft band (`surface`, `wash`), then at most one line around a group; shadows only on floating surfaces. |
| Hosting (3 Dec) | Planned straight after this plan's gate; screens built ready for sign-in and factory phones. |
| Factory language (3 Dec) | English only (unchanged). |

## Global Constraints

- Engine frozen in this plan: no edits under `src/domain/` or `migrations/`, and no change to `server.ts` behaviour.
- `editingMode` stays in `TechPackProjectSchema` (old packs and imports carry it); after Task 3 no screen writes it.
- New packages at these exact versions: `react-aria-components@1.23.0` (Socket 98, 3 Dec), `@tanstack/react-table@9.3.1` (Socket 100, 3 Dec) (dependencies); `@playwright/test@1.65.2`, `@axe-core/playwright@4.14.1` (devDependencies). Install with Bun 1.4.5 (`npx bun@1.4.5 add …`) so `bun.lock` stays the one lock file. Any other package needs a Socket score and Hateem's yes.
- Colour tokens, light / dark / high contrast, from `tokens.json`: `bg` #f1efea / #1c1f18; `surface` #faf9f6 / #23271f; `wash` #e4e1d8 / #2c3126; `raised` #ffffff / #363c2f; `text` #1d1f1a / #ecebe4; `muted` #62655a / #a2a695 / #47493f; `line` rgba(29,31,26,.18) / rgba(236,235,228,.18); `line-control` rgba(29,31,26,.55) / rgba(236,235,228,.55); `volt` #cdf345; `volt-deep` #586c05 / — / #3c4e00; `danger` #b3261e / #f2b8b5 / #950000; primary button ink on volt (light), volt on ink (dark).
- Type: Archivo (body and display), Instrument Serif italic (one accent word), IBM Plex Mono (labels). Reading text 17px / 1.55; nothing people read below 12px.
- Sizes: every control at least 44 × 44px; number boxes in measurement views at least 72px wide; radii chip 6, button 10, card 12, panel 18.
- Motion: `--ui` 220ms with `cubic-bezier(0.22, 1, 0.36, 1)`; all motion off under `prefers-reduced-motion: reduce`.
- Words: British spelling; plain word first, trade word second and small ("Measurements (POM)"); buttons start with a verb; new help text Flesch-Kincaid grade 6 or lower, no string above 9.
- After every task these exit 0: `npm test` (160 or more pass), `npm run lint`, `NODE_ENV=production npx vite build`, `npm run test:e2e`.
- Data safety: end-to-end runs and browser checks use a temporary `TECHPACK_DATA_DIR`; never `.data/storage`.
- Branch `feature/redesign-1`, one commit per task; git writes with the sandbox off.

## Review Focus

1. A 210-measurement pack: Next and Back on the Simple cards and typing in the Expert table stay quick (one keystroke paints in under 100ms on desktop). Tests: Task 7 and Task 8, using a 210-row pack built like `src/tests/manufacturing_milestone5.test.ts:711`.
2. Two tabs, one switches view: neither shows "Unsaved changes" because of the switch, and a real edit still reaches today's conflict flow. Test: Task 3.
3. Number entry: "52,5", "52.50", an empty box, a negative tolerance, and packs in mm and in. The card shows the value back exactly and saves it through the existing unit path. Test: Task 7.
4. 320px wide and 200% zoom with a 120-character measurement name and Arabic text in it: nothing clipped, typed value visible. Test: Task 7.
5. Keyboard and screen reader: after Next, focus lands on the new card's heading; in the table, arrows move between cells, Enter or F2 edits, Escape cancels; every control has a name. Tests: Tasks 7 and 8.

## File Structure

| Path | Responsibility |
|---|---|
| `src/ui/tokens.css` (new) | Paper & Ink tokens in `@theme`; dark and high-contrast blocks; `@custom-variant dark`. |
| `src/ui/components/Button.tsx`, `MeasureField.tsx`, `CheckboxRow.tsx`, `Tabs.tsx`, `Dialog.tsx`, `StatusChip.tsx` (new) | Building blocks on react-aria-components. |
| `src/ui/dev/UiKitPage.tsx` (new) | A gallery of the building blocks, built only in development, for checks. |
| `src/ui/copy/terms.ts`, `src/ui/copy/readingLevel.ts` (new) | Plain words with their trade terms; the reading-level score. |
| `src/ui/shell/AppHeader.tsx` (new) | One-row header with "you are here". |
| `src/ui/editor/viewPreference.ts` (new) | Each person's Simple or Expert choice. |
| `src/ui/editor/undoStack.ts` (new) | Undo and redo for editor changes. |
| `src/ui/editor/measurements/applyPomUpdate.ts`, `MeasurementCard.tsx`, `MeasurementStep.tsx`, `MeasurementTable.tsx`, `gridClipboard.ts` (new) | The Measurements step. |
| `playwright.config.ts`, `e2e/support/*.ts`, `e2e/*.spec.ts` (new) | End-to-end checks against a throwaway studio. |
| `src/tests/redesign_foundation.test.ts`, `src/tests/redesign_measurements.test.ts` (new) | Unit tests, run by `npm test`. |
| `src/index.css` | Imports the tokens; component rules move into `@layer components`. |
| `src/services/draftRecoveryService.ts:27-43` | Preferences gain `editorViewByUser`. |
| `src/components/ProjectWorkspace.tsx` | View switch (`:763-769`), measurement update (`:793-812`), Measurements section (around `:2801`). |
| `src/App.tsx:904-1067` | The header becomes `AppHeader`; a dev-only `?view=ui-kit` route. |
| `package.json` | `"test:e2e": "playwright test"`. |

---

### Task 1: Test harness and today's baseline

**Files:**
- Create: `playwright.config.ts`, `e2e/support/studio.ts`, `e2e/support/metrics.ts`, `e2e/baseline.spec.ts`
- Modify: `package.json`

**Interfaces:**
- Produces: `signInAs(page: Page, fixture: 'customer_alpha' | 'run_staff' | 'run_admin'): Promise<void>` (sets localStorage `run_techpack_dev_actor_fixture` before load); `openPack(page: Page, projectId?: string): Promise<void>` (default `prj_dev_starter_01`); `measureScreen(page: Page): Promise<ScreenMetrics>` with `ScreenMetrics = { controls: number; controlsUnder44: number; controlsUnder24: number; controlsOnFirstScreen: number; pctTextUnder12: number; pctTextUnder14: number; sideways: boolean }` (same counting rules as the 30 Nov review script, skip link excluded); `axeViolations(page: Page): Promise<{ id: string; nodes: number }[]>` with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`; `createLargePack(page: Page, rows: number): Promise<string>` (posts a pack with that many measurements through `/api/v1/projects` as `customer_alpha`, returns its id).
- `playwright.config.ts`: `webServer` runs `node --import tsx server.ts` with `NODE_ENV=development`, `PORT=3996`, `ALLOW_DEV_AUTH_FIXTURES=true` and `TECHPACK_DATA_DIR` set to a new folder under the OS temp folder; projects `chromium` at 1440×900 and 390×844; `reducedMotion: 'reduce'`.

Done 30 November 2026 (commits `5e12290..7c4809d`; rulings in `.superpowers/sdd/REDESIGN_PLAN_2026-11-30/progress.md`).

- [x] **Step 1:** Add `@playwright/test@1.65.1` and `@axe-core/playwright@4.14.1` as devDependencies with Bun 1.4.5; add the `test:e2e` script.
- [x] **Step 2:** Write `e2e/baseline.spec.ts`: test `records today's numbers` writes `e2e/baseline.json` with `measureScreen` for projects, new pack, editor (Simple, Expert) and measurements; test `known bug: Menu button shows at 1024px` asserts the button is visible and is marked `test.fail()` so it flips in Task 2.
- [x] **Step 3:** Run `npm run test:e2e`. Expected: 1 passed, 1 expected failure, exit 0; `e2e/baseline.json` exists.
- [x] **Step 4:** Run the four standing checks. Expected: all exit 0.
- [x] **Step 5:** Commit: `git add package.json bun.lock playwright.config.ts e2e && git commit -m "Add end-to-end checks with axe and record today's screen numbers"`.

### Task 1A: Today's small fixes (added 3 December 2026)

Done 3 December 2026: 5 tests × 2 screen sizes failed first (10 of 10), then passed; standing checks green (160 of 160 unit tests, type check, build, e2e 14 passed and 2 skipped). The test's word check was tightened to whole words, because "schematic" contains "schema".

These screens are rebuilt later (Plans 2 and 3), but the faults confuse people now and each fix is small and easy to undo.

**Files:**
- Create: `e2e/small-fixes.spec.ts`
- Modify: `src/components/CreateProjectModal.tsx` (`:123`, `:132`, `:305`, `:377`, the category labels), `src/components/ProjectWorkspace.tsx` (the second step heading; the "Saved" button beside the status), `package.json` and `bun.lock` (`@playwright/test@1.65.2`)

- [x] **Step 1: Write the failing tests** in `e2e/small-fixes.spec.ts`: `the new-pack window has no developer words` (no "SCHEMA", "origin=", "Initializes", "dossier" or back-tick in the dialog text); `the new-pack window promises the same number of steps as the editor` (the number in the Guided description equals the editor's "of N"); `no category label repeats its own words` ("Caps & Headwear (Headwear & Bags)" fails); `each editor step has one heading with its name` (exactly one `h2` named "Style and sizes"; the same for "Measurements and grading"); `"Saved" is said once` (one element named "Saved" in the editor header area).
- [x] **Step 2:** Run `npx playwright test e2e/small-fixes.spec.ts`. Expected: FAIL, 5 tests.
- [x] **Step 3:** Fix the words (plain text from the [check-up](reviews/HONEST_REVIEW_2026-12-03.html#easy), grade 6 or lower), remove the second heading and the duplicate "Saved"; keep every handler unchanged.
- [x] **Step 4:** Bump `@playwright/test` to 1.65.2 with Bun 1.4.5 (release notes read 3 Dec: dependency advisories only). Run the spec and the four standing checks. Expected: all pass, exit 0.
- [x] **Step 5:** Commit: "Fix today's new-pack words, the step count, the double heading and the double Saved".

### Task 2: Paper & Ink tokens and the CSS layer fix

Done 3 December 2026. Rulings (in `.superpowers/sdd/.../progress.md`): token values follow the website's `packages/ui/src/tokens.css`, the brand's source, so High Contrast also darkens the lines and follows `prefers-contrast: more`; explicit light/dark blocks instead of `light-dark()`, so today's native controls stay light; `@theme static`; the phone and touch block stays outside the layers, because it must keep beating today's small utilities (44px controls, 16px form text). Checks: 5 new tests red, then green; with the old `index.css` the 3 Menu checks fail again; `npm test` 160 of 160, type check and build exit 0, e2e 20 passed and 8 skipped.

**Files:**
- Create: `src/ui/tokens.css`, `e2e/foundation.spec.ts`
- Modify: `src/index.css` (import the tokens; wrap the rules at `:122-184` in `@layer components`), `e2e/baseline.spec.ts` (remove `test.fail()`), `e2e/support/metrics.ts` (the programme's new counts, below)

**Added 3 December 2026:** `ScreenMetrics` gains `nestedBorders` (elements with a visible border inside another bordered element; form controls and table cells excepted), `borderColours`, `fontSizes`, `primaryButtons` and `pctUppercaseText`, as defined in the [programme rules](REDESIGN_PROGRAMME_2026-12-03.md#the-rules-every-screen-meets). The baseline is not re-recorded; the new counts are attached to each report as today's "before". Unit-test the counting on a small fixed page (`e2e/foundation.spec.ts`: a page with one box in a box gives `nestedBorders === 1`).

**Interfaces:**
- Produces Tailwind tokens used by every later task: `--color-bg`, `--color-surface`, `--color-wash`, `--color-raised`, `--color-text`, `--color-muted`, `--color-line`, `--color-line-control`, `--color-volt`, `--color-volt-deep`, `--color-danger`, `--color-btn-bg`, `--color-btn-text`, `--radius-chip|button|card|panel`, `--font-display|serif|mono`, `--text-body` (17px / 1.55). Theme switch: `data-theme="dark" | "light" | "high-contrast"` on `<html>`; with no attribute, `prefers-color-scheme` decides.

- [x] **Step 1: Write the failing tests** in `e2e/foundation.spec.ts`: `Menu button is hidden at 768, 1024 and 1440px` (`expect(page.getByRole('button', { name: 'Menu' })).toBeHidden()`); `tokens resolve per theme` (computed `--color-bg` on `<html>` is `#f1efea`; with `data-theme="dark"` it is `#1c1f18`; with `data-theme="high-contrast"`, `--color-muted` is `#47493f`).
- [x] **Step 2:** Run `npx playwright test e2e/foundation.spec.ts`. Expected: FAIL (Menu visible; tokens undefined).
- [x] **Step 3:** Write `src/ui/tokens.css` with the exact values in Global Constraints and `@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));`; import it from `src/index.css`; move `.studio-header :is(a, button)`, `.studio-primary`, `.studio-secondary`, `[data-ink-panel]`, `[data-scroll-region]` and the `(max-width: 767px), (pointer: coarse)` block into `@layer components`. Old screens keep their colours until each is rebuilt.
- [x] **Step 4:** Run the spec, then the four standing checks. Expected: all pass, exit 0.
- [x] **Step 5:** Commit: "Add Paper & Ink tokens and layer the component rules (fixes the Menu button on big screens)".

### Task 3: Each person's Simple or Expert view (high bug 2)

Done 3 December 2026. The view is kept per person in the browser (`useSyncExternalStore` over local storage, so other tabs follow). Also, the starting view chosen in the new-pack and template forms becomes the creator's own view; without that, an older stored choice overrode the form (its test fails without the fix). Checks: the 2 bug tests red, then green; `npm test` 164 of 164; type check and build exit 0; e2e 31 passed and 9 skipped.

**Files:**
- Create: `src/ui/editor/viewPreference.ts`, `src/tests/redesign_foundation.test.ts`, `e2e/view-switch.spec.ts`
- Modify: `src/services/draftRecoveryService.ts:27-43`; `src/components/ProjectWorkspace.tsx` at the switch (`:763-769`) and every read of `project.editingMode` (`:1299`, `:1464`, `:1628-1643`, `:2243-2251`)

**Interfaces:**
- Produces: `type EditorView = 'simple' | 'expert'`; `readEditorView(userId: string, legacy?: EditingMode): EditorView` (stored choice first, otherwise `legacy === 'professional' ? 'expert' : 'simple'`); `writeEditorView(userId: string, view: EditorView): void`; `useEditorView(userId: string, legacy?: EditingMode): [EditorView, (view: EditorView) => void]`.
- `WorkspaceLayoutPreferences` gains `editorViewByUser?: Record<string, EditorView>`.

- [x] **Step 1: Write the failing unit tests**: `readEditorView falls back to the pack's old setting` (`readEditorView('u1', 'professional') === 'expert'`); `writeEditorView keeps one choice per user` (write `expert` for u1 → u1 reads `expert`, u2 reads `simple`); `a damaged stored value falls back to simple`.
- [x] **Step 2: Write the failing end-to-end tests**: `switching views keeps the pack saved` (open pack, choose Expert, the status reads "Saved"); `the choice survives a reload for this person`; `a fresh browser for the same pack opens in the pack's old setting`; `switching views does not lock Submit for review`.
- [x] **Step 3:** Run both. Expected: FAIL.
- [x] **Step 4:** Implement `viewPreference.ts`; replace every read of `project.editingMode` with `useEditorView(activeActor.userId, project.editingMode)`; the switch calls only the setter.
- [x] **Step 5:** Run the new tests and the four standing checks. Expected: all pass.
- [x] **Step 6:** Commit: "Keep Simple or Expert as each person's setting, not in the pack".

### Task 4: Building blocks on React Aria

Done 3 December 2026. Rulings: Hateem chose 1.23.0 knowing Socket scores its core `react-aria` 3.54.0 at 86 (90 for 1.22.1's core; reason not readable without an account, re-check before Plan 3); `MeasureField` is a React Aria TextField read by the import engine's own number reader (NumberField reads "52,5" by locale, always shows +/−, and cannot be empty); the gallery route is in `src/main.tsx` behind `import.meta.env.DEV` and is absent from the production build; new token `--color-accent` (the website's serif accent), because the "done" chip measured 2.26:1 in dark. Checks: 7 tests × 2 sizes red, then green; `npm test` 168 of 168; type check and build exit 0; e2e 45 passed and 9 skipped.

**Files:**
- Create: `src/ui/components/{Button,MeasureField,CheckboxRow,Tabs,Dialog,StatusChip}.tsx`, `src/ui/dev/UiKitPage.tsx`, `e2e/ui-kit.spec.ts`
- Modify: `package.json` (add `react-aria-components@1.23.0`), `src/App.tsx` (route `?view=ui-kit` only when `import.meta.env.DEV`)

**Interfaces:**
- `Button(props: { variant?: 'primary' | 'secondary' | 'quiet' } & ButtonProps)`; at least 44px; press scales to 0.96 only under `prefers-reduced-motion: no-preference`.
- `MeasureField(props: { label: string; value: number | null; unit: MeasurementUnit; onChange(value: number | null): void; description?: string; errorMessage?: string; isReadOnly?: boolean; allowNegative?: boolean })`: accepts "52.5" and "52,5", shows the unit after the number, at least 72px wide and 56px tall.
- `CheckboxRow(props: { label: string; isSelected: boolean; onChange(next: boolean): void; description?: string })`: the whole 44px row is the target.
- `Tabs`, `Dialog` (title required), `StatusChip(props: { tone: 'done' | 'todo' | 'warning' | 'error'; children: string })` (word and icon, never colour alone).

- [x] **Step 1: Write the failing tests**: `ui kit: no control under 44px and no text under 12px` (`measureScreen` gives `controlsUnder44 === 0` and `pctTextUnder12 === 0`); `ui kit: axe finds nothing in light, dark and high contrast`; `MeasureField turns 52,5 into 52.5 cm`.
- [x] **Step 2:** Run. Expected: FAIL (no route).
- [x] **Step 3:** Add the package; build the six components and the gallery.
- [x] **Step 4:** Run the spec and the four standing checks. Expected: all pass.
- [x] **Step 5:** Commit: "Add accessible building blocks on React Aria Components".

### Task 5: Plain words and the reading-level check

Done 3 December 2026. The formula's worked example from Kincaid (1975) is a test (grade 11.3, 24 syllables). The grade-9 limit applies to sentences of 5 or more words, because one word like "Measurements" scores 32. The 10 help texts score −0.7 to 2.5. Checks: `npm test` 173 of 173; type check and build exit 0.

**Files:**
- Create: `src/ui/copy/terms.ts`, `src/ui/copy/readingLevel.ts`
- Modify: `src/tests/redesign_foundation.test.ts`

**Interfaces:**
- `TERMS` (plain, then trade): `measurements` = "Measurements" (POM); `startingSize` = "Starting size" (base size); `allowedDifference` = "Allowed difference" (tolerance); `otherSizes` = "Other sizes" (grading); `workedOut` = "Worked out for you"; `needed` = "Needed"; `checked` = "Checked"; `bringInFile` = "Bring in a file".
- `HELP`: one plain sentence per field the Measurements step shows.
- `fleschKincaidGrade(text: string): number` = 0.39 × (words ÷ sentences) + 11.8 × (syllables ÷ words) − 15.59, with syllables counted as in the 30 Nov review scan:

```ts
// syllables of one word
w = w.toLowerCase().replace(/[^a-z]/g, '');
if (w.length <= 3) return w ? 1 : 0;
w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
return Math.max(1, (w.match(/[aeiouy]{1,2}/g) ?? []).length);
```

- [x] **Step 1: Write the failing tests**: `every help text reads at grade 6 or lower`; `no string reads above grade 9`; `British spelling: no "color", "center" or "gray" in TERMS or HELP`.
- [x] **Step 2:** Run `npm test`. Expected: FAIL.
- [x] **Step 3:** Write the vocabulary, help texts and score function.
- [x] **Step 4:** Run `npm test`. Expected: pass.
- [x] **Step 5:** Commit: "Add the plain-words vocabulary and a reading-level check".

### Task 6: One-row header with "you are here"

Done 3 December 2026. Links sit in the row from 1024px; below that one Menu button opens the same links (Task 2's 768px check now expects the Menu). "New tech pack" stays in the row at every width ("+ New" below 640px, same name for screen readers). With the old header, 17 of the new checks fail; the two desktop one-row checks pass on both, because Task 2 had already fixed desktop. Checks: `npm test` 173 of 173; type check and build exit 0; e2e 65 passed and 15 skipped. Main code grew from 123.8 KB to 137.3 KB zipped (React Aria now loads with the header); Task 9's Lighthouse check will judge it.

**Files:**
- Create: `src/ui/shell/AppHeader.tsx`, `e2e/shell.spec.ts`
- Modify: `src/App.tsx:904-1067`

**Interfaces:**
- `AppHeader(props: { activeNav: TopNavView; actor: ActorIdentity | null; unreadAlerts: number; showDevTools: boolean; onNavigate(view: TopNavView): void; onOpenAlerts(): void; onOpenAccount(): void; onSignOut(): void })`.

- [x] **Step 1: Write the failing tests**: `header is one row: 64px or less at 1280 and 56px or less at 390`; `the current page has aria-current="page" on every page, admin pages included`; `Review queue is not highlighted on other pages`; `on a phone one Menu button opens the same links`; `axe finds nothing`.
- [x] **Step 2:** Run. Expected: FAIL.
- [x] **Step 3:** Build `AppHeader` from the building blocks and use it in `App.tsx`; keep today's navigation handlers.
- [x] **Step 4:** Run the spec and the four standing checks. Expected: all pass.
- [x] **Step 5:** Commit: "Replace the header with one row that shows where you are".

### Task 7: Measurements, Simple view (high bug 1)

Done 3 December 2026. The old table now uses `applyPomUpdate` too. The card shows the pack's own drawing with only this measurement's pin, as an image. The first-screen check first measured after the page had scrolled to the step (it counted 2); measured from the top it was 21. `measureScreen` now ignores controls inside a closed `<details>`, using `checkVisibility()`, which gives 16. Hateem then chose to trim the phone editor: the 7 steps become one "Step N of 7" picker on phones. Result: 11 controls. Checks: unit tests 5 of 5; with the old editor 13 of 13 browser checks fail; `npm test` 178 of 178; type check and build exit 0; e2e 78 passed and 22 skipped. Next/Back on 210 measurements: 28–32 ms.

**Files:**
- Create: `src/ui/editor/measurements/applyPomUpdate.ts`, `MeasurementCard.tsx`, `MeasurementStep.tsx`, `src/tests/redesign_measurements.test.ts`, `e2e/measurements-simple.spec.ts`
- Modify: `src/components/ProjectWorkspace.tsx:793-812` (call `applyPomUpdate`) and the Measurements section (around `:2801`): render `MeasurementStep` when the view is `simple`

**Interfaces:**
- Consumes: `recalculateAllProjectPoms(poms, sizes, actorId, revisionNumber, nowIso)` and `createUserTraceableNumber(value, actorId, nowIso)` from the engine; `MeasureField`, `Button`, `StatusChip`; `TERMS`, `HELP`; `useEditorView` (Task 3); `signInAs`, `openPack`, `measureScreen`, `axeViolations` and `createLargePack(page, 210)` (Task 1).
- Produces: `applyPomUpdate(project: TechPackProject, pomId: string, updater: (pom: PointOfMeasure) => PointOfMeasure, actorId: string, nowIso: string): TechPackProject` (today's `handleUpdatePom` rules: regrade when the starting value, graded values, method, step, per-size steps or formula change); `MeasurementCard(props: { pom: PointOfMeasure; sizes: SizeEntry[]; isReadOnly: boolean; actorId: string; onChange(next: PointOfMeasure): void; sketch?: ReactNode })`; `MeasurementStep(props: { project: TechPackProject; isReadOnly: boolean; actorId: string; onChangeProjectDraft(next: TechPackProject): void })` (one card at a time, "Measurement 2 of 3", Back and Next, a jump list, focus on the card heading after each move, the linked drawing pin as the sketch when there is one).

- [x] **Step 1: Write the failing unit tests**: `applyPomUpdate regrades the other sizes when the starting size changes` (incremental step 2.5 from M = 52.5 gives S 50, L 55, XL 57.5); `applyPomUpdate leaves other measurements untouched`; `a typed value is stored as user supplied with the person and the time`.
- [x] **Step 2: Write the failing end-to-end tests** (at 320px and 390px unless stated): `the typed value stays visible` (type 52.5; the box is at least 72px wide and shows "52.5"); `52,5 is accepted as 52.5`; `Next moves focus to the next measurement's heading`; `save and reload keep 52.5 cm and ±1.0 cm`; `a 120-character name with Arabic text wraps without clipping at 320px and at 640px (200% zoom)`; `a beginner's first screen has 15 controls or fewer`; `axe finds nothing`; `Next and Back on a 210-measurement pack paint in under 100ms at 1440px`.
- [x] **Step 3:** Run both. Expected: FAIL.
- [x] **Step 4:** Implement the three files; switch `handleUpdatePom` to `applyPomUpdate`.
- [x] **Step 5:** Run the new tests and the four standing checks. Expected: all pass, 160 older tests included.
- [x] **Step 6:** Commit: "Rebuild the Simple measurements step: one measurement at a time, readable on phones".

### Task 8: Measurements, Expert table on TanStack

Done 3 December 2026. Hateem's choice: Expert shows the new quick table, and "All settings" opens today's full table (search, add or remove, bulk changes, code, name, method, type, rule, step and pins) until Plan 3 moves those in. Sizes worked out by a rule stay read-only, as in today's table, and a paste into them is refused with the reason. Cmd/Ctrl+D copies the cell above. Checks: 8 new unit tests red, then green; e2e desktop 6 of 6 and phone 4 of 4; with the old editor 10 of 10 fail; `npm test` 186 of 186; type check and build exit 0; e2e 88 passed and 26 skipped. With 210 rows a keystroke takes 29–34 ms and saving a value 61 ms.

**Files:**
- Create: `src/ui/editor/measurements/MeasurementTable.tsx`, `src/ui/editor/measurements/gridClipboard.ts`, `src/ui/editor/undoStack.ts`, `e2e/measurements-expert.spec.ts`
- Modify: `package.json` (add `@tanstack/react-table@9.3.1`), `src/tests/redesign_measurements.test.ts`, the Measurements section of `ProjectWorkspace.tsx` (render `MeasurementTable` when the view is `expert`)

**Interfaces:**
- `parseClipboardTable(text: string): string[][]`: tab-separated text from Excel or Google Sheets; quoted cells; `\r\n` and `\n`; one trailing newline ignored.
- `type MeasurementColumn = 'toleranceMinus' | 'tolerancePlus' | 'base' | { size: string }`; `type CellEdit = { pomId: string; column: MeasurementColumn; value: number | null }`.
- `planPaste(start: { row: number; column: number }, cells: string[][], rows: PointOfMeasure[], columns: MeasurementColumn[]): { edits: CellEdit[]; rejected: { row: number; column: number; text: string }[] }`: "." or "," as the decimal mark; an empty cell is `null`; anything else is rejected; nothing is written past the table's edge.
- `planFillDown(from: { row: number; column: number }, toRow: number, rows: PointOfMeasure[], columns: MeasurementColumn[]): CellEdit[]`.
- `createUndoStack<T>(limit = 100): { push(state: T): void; undo(current: T): T | null; redo(current: T): T | null; canUndo(): boolean; canRedo(): boolean }`.
- `MeasurementTable(props: { project: TechPackProject; isReadOnly: boolean; actorId: string; onChangeProjectDraft(next: TechPackProject): void })`: an HTML `table` with `role="grid"`, a sticky first column, size columns at least 88px wide, pages of 50 rows as today, W3C grid keys (arrows move; Enter or F2 edits; Escape cancels; Tab leaves the grid), Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z.

- [x] **Step 1: Write the failing unit tests**: `parseClipboardTable reads a 3 by 4 block copied from Excel`; `planPaste reads 52,5 as 52.5 and rejects "abc"`; `planPaste stops at the table edge`; `planFillDown copies one value to the rows below`; `undo then redo returns the same pack`; `the undo stack drops the oldest step after 100`.
- [x] **Step 2: Write the failing end-to-end tests**: `pasting a 3 by 4 block updates 12 cells`; `Cmd+Z undoes the paste`; `arrows move between cells, Enter edits, Escape cancels`; `at 390px the table scrolls sideways and every size box is at least 72px wide`; `typing in a 210-row pack paints in under 100ms`; `axe finds nothing`.
- [x] **Step 3:** Run both. Expected: FAIL.
- [x] **Step 4:** Add the package; implement the three files and mount the table.
- [x] **Step 5:** Run the new tests and the four standing checks. Expected: all pass.
- [x] **Step 6:** Commit: "Rebuild the Expert measurements table with paste, fill-down and undo".

### Task 9: Gate for Plan 1

Status 3 December 2026 (see [REDESIGN_GATE_1.md](REDESIGN_GATE_1.md)): Steps 1–3 done. Every rule passes on the new parts at 6 widths × 3 looks. Lighthouse on a phone: editor accessibility 100 and speed **85, against a pass mark of 90 (missed; cause measured)**; Projects home 100 and 100. Step 4 not run: the only way to start a separate session here is the subagent tool, which rule 1 forbids in this project. Step 5: Hateem said yes (3 Dec): merged into `main`; the usability run goes to a nested session he starts in the Claude app ([task cards](usability/STUDIO_USABILITY_CHECK_MEASUREMENTS.md)); the speed miss is fixed in the next plan.

**Files:**
- Create: `e2e/gate.spec.ts`, `docs/REDESIGN_GATE_1.md` (numbers and screenshots list)

- [x] **Step 1:** Run `npm test`, `npm run lint`, `NODE_ENV=production npx vite build`, `npm run test:e2e`. Expected: all exit 0; read the pass and fail counts, not a summary line.
- [x] **Step 2:** `e2e/gate.spec.ts` checks the pass marks: the Simple first screen has 15 controls or fewer; the new parts have no control under 44px and no text under 12px; numbers stay visible at 320px; axe finds nothing at 320, 390, 640, 768, 1280 and 1440px in light, dark and high contrast. Added 3 Dec: on the new parts, `nestedBorders` is 0, `borderColours` 3 or fewer, `fontSizes` 5 or fewer, `primaryButtons` 1 or fewer and `pctUppercaseText` 10% or less ([programme rules](REDESIGN_PROGRAMME_2026-12-03.md#the-rules-every-screen-meets)).
- [x] **Step 3:** Lighthouse 13.6 on a production copy (method in project memory "Running checks here"): editor on a phone scores 90 or more for speed and 100 for accessibility.
- [ ] **Step 4:** Usability run. Say so in one line first, then start a fresh nested session named "Studio usability check: Measurements" on Sonnet 5.5 (efficient, and strong at driving a browser). It gets only the five task cards below, not this plan. It is a stand-in for people, so real-people tests stay listed as open. Pass: 4 of 5 runs finish in under 15 minutes with no blocker; it also records wrong turns.
  1. Brand founder, laptop: start a pack for a hoodie, enter chest width 52.5 cm for size M with ±1.0 cm, download the factory PDF.
  2. Brand founder, phone (390px): enter three measurements and their allowed differences, then save.
  3. RUN staff, laptop, Expert view: paste a 3 by 4 block from a spreadsheet, undo it, paste it again, save.
  4. RUN staff, tablet (768px): find the measurement that is still empty and fill it in.
  5. Factory person, phone: open the pack, read the chest width for size L, and check its allowed difference.
- [x] **Step 5:** Put screenshots (desktop, tablet, phone; light and dark) and the gate numbers in front of Hateem. Merge `feature/redesign-1` into `main` only on his yes.

---

## Later plans (each written in full before it starts)

Replaced on 3 December 2026 by the map in [REDESIGN_PROGRAMME_2026-12-03.md](REDESIGN_PROGRAMME_2026-12-03.md#order-and-gates): H Hosting plan (written after this plan's gate), 2 Home, new pack and sign-in, 3 The other steps, 4 Check and send, 5 Staff and admin, 6 Clean-up. The scope notes below from 30 November still apply inside those plans.

| Plan (30 Nov) | Scope | Now in |
|---|---|---|
| 2: Home and new pack | Projects home that says what to do next; statuses including "Changes requested"; "New tech pack" for everyone allowed to create; the new-pack flow with garment pictures and three short steps. | Plan 2 |
| 3: The other six steps | What it is, Sizes, Materials and colours (with lab dips), How it's sewn, Labels and rules (markets, label sheets, size labels as 44px rows), Samples (fit rounds, factory comments, 3D). One name per place; the details panel follows the section; "OCR" becomes "Bring in a file". | Plan 3 |
| 4: Check and send | The submission number on every PDF page, the receipt and the list; a plain PDF cover with grouped instructions; review forms that say what is missing; the demo import sample with its unit; a plain receipt. | Plan 4 |
| 5: Clean-up and hosting readiness | Remove the prototypes page; protective headers on every reply and no "X-Powered-By"; the status address without the folder path; the unused code Knip lists; stale docs; a look at replacements for pdf-lib and exceljs. | Plan 6, with hosting in Plan H |

## Self-review (30 November 2026)

- Spec coverage: both high bugs (Tasks 3 and 7), the Menu bug (Task 2), tokens (Task 2), plain words (Task 5), "you are here" (Task 6), Expert paste, fill and undo (Task 8), pass marks (Task 9). The remaining report findings sit in Plans 2–5.
- Types: `EditorView`, `MeasurementColumn`, `CellEdit` and `applyPomUpdate` are defined once and used by name in later tasks.
- Proportion: signatures, test names and values only; bodies are left to the implementer, except the syllable rule, which tests depend on.
