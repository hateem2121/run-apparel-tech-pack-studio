# Redesign Plan 1: gate (3 December 2026)

Branch `feature/redesign-1`, before merging into `main`. Risk group 2: nothing merges without Hateem's yes.

## Result in one line

The new parts (header, Simple measurements step, Expert measurements table) pass every rule at 6 widths and in 3 looks, and accessibility scores 100. The pass mark missed is **editor speed on a phone: 85 against 90**. The usability run has not been done (see "Not done").

## Standing checks (final clean run, nothing else running)

| Check | Result |
|---|---|
| `npm test` | 186 of 186 pass (160 before Plan 1) |
| `npm run lint` (type check) | exit 0 |
| `NODE_ENV=production vite build` (scratch folder) | exit 0 |
| `npm run test:e2e` | 118 passed, 54 skipped (checks that run at one width only), 0 failed |
| `e2e/gate.spec.ts`, run 3 times over | 84 of 84 passed |

## The rules, on the new parts (e2e/gate.spec.ts)

Measured inside each part. "Controls" counts Tab stops; the table is one Tab stop by design (W3C grid: the arrows move inside it).

| Width | Part | Controls | Under 44px | Text under 12px | Boxes in boxes | Line colours | Text sizes | Main buttons | Capitals | Page scrolls sideways |
|---|---|---|---|---|---|---|---|---|---|---|
| 320–768 | Header | 2 | 0 | 0% | 0 | 1 | 2 | 0 | 0% | no |
| 1280–1440 | Header | 7 | 0 | 0% | 0 | 0 | 2 | 0 | 0% | no |
| 320–1440 | Simple step | 6 | 0 | 0% | 0 | 1 | 4 | 1 | 0% | no |
| 320–1440 | Expert table | 3 | 0 | 0% | 0 | 1 | 3 | 0 | 0% | no (scrolls inside itself) |
| Pass mark | | | 0 | 0% | 0 | ≤ 3 | ≤ 5 | ≤ 1 | ≤ 10% | no |

- **Beginner's first screen on a phone:** 11 controls at 320px and at 390px (pass mark 15; it was 21 before the phone editor was trimmed).
- **Typed number stays visible:** 96px box, inside the screen at 320px and 390px.
- **axe (WCAG 2.0–2.2 A and AA):** 0 problems in the header and Simple step, and 0 in the Expert table, at 320, 390, 640, 768, 1280 and 1440px, in light, dark and High Contrast (36 runs).
- **Speed with 210 measurements:** Next and Back 28–32 ms; a keystroke in the Expert table 29–34 ms; saving a value 61 ms (pass mark 100 ms).

## Lighthouse 13.7.0, phone (mobile form factor, simulated throttling), production copy

Production build served from a scratch folder on port 3992, signed in as a first administrator, a hoodie pack with 3 measurements. Three runs each, median shown. Projects home now: 91, 100, 100 (the first run's largest paint was 3.46 s); every other page gave the same score three times.

| Page | Speed | Accessibility | Largest paint |
|---|---|---|---|
| Projects home, before Plan 1 (commit `7c4809d`) | 92 | 100 | 3.31 s |
| Projects home, now | **100** | **100** | 0.75 s |
| Editor, before Plan 1 | 100 | 100 | 0.75 s |
| Editor, now | **85** (pass mark 90) | **100** | 4.37 s |

Why the editor dropped, measured, not guessed:

- The editor's code is requested at the same moment in both builds (57 ms and 60 ms), and the speed index is the same (752 and 753 ms). The editor itself does not arrive later.
- The largest element changed. Before, it was the header title "RUN APPAREL Tech Pack Studio", which paints with the page frame; Lighthouse never timed the editor. Now the header sets "RUN APPAREL" smaller (the brand's nav-bar rule), so the largest element is the editor's "Chapter 01", which can only paint after the app's chain: main code and 25 small domain files → the pack from the server → the editor's code → the drawing list.
- Plan 1 added 43 KB of JavaScript on the first load (245 → 288 KB): React Aria in the header, TanStack and the new parts in the editor chunk (35 → 55 KB).
- Tried and undone: starting the editor download straight away when the address is a pack. It made the score 84 (4.54 s), because the download competes with the rest on a slow line.

Making the header title large again would win the score back without making anything faster, so it was not done.

## Screenshots

`docs/reviews/gate-1/`, 18 JPEG files: `simple-step-{desktop,tablet,phone}-{light,dark}-{top,card}.jpg` and `expert-table-{desktop,tablet,phone}-{light,dark}.jpg`. Dark is shown to prove the parts are ready; the studio stays light until every screen is rebuilt (Hateem, 3 Dec).

## Found during the gate and fixed

- The Simple step showed the pack's drawing when it had no garment outline: a pin on an empty page, its label too small to read. The sketch now appears only for drawings with an outline, and the pin's number and name are written under it (test: `a drawing with no garment outline is not shown as the sketch`).
- Theme checks ran during the old stylesheet's 0.01ms reduced-motion transitions and sometimes saw the old colours (1 of 36 axe runs). `setTheme` in `e2e/support/studio.ts` now waits until no finite transition runs for two frames.
- The company name "RUN APPAREL" counted as shouting capitals; it is marked `data-brand` and skipped, like codes in monospace.

## Not done

- **Usability run.** The plan asks for a fresh nested session on another model working five task cards. In OpenCode the only way to start one is the subagent tool, which Hateem's rule 1 forbids in this project. Not run; decision asked.
- **Real people.** Still open, as in the plan.
- The "Running checks here" memory the plan points to does not exist on this Mac (the project memory folder is empty); the Lighthouse method above is the one used.
- Socket's reason for scoring `react-aria` 3.54.0 at 86: needs an account; re-check before Plan 3.
- Old screens (the editor's top bar, other steps, home, staff pages) still break the rules; they are rebuilt in Plans 2–5.

## Decisions (Hateem, 3 December 2026)

- **Merge:** yes, merge now. Merged into `main` the same day.
- **Editor speed 85:** accepted as a known miss; fixed in the next plan and measured again.
- **Usability run:** Hateem starts a named nested session in the Claude desktop app with [the task cards](usability/STUDIO_USABILITY_CHECK_MEASUREMENTS.md). Tasks 3–5 use the brand founder's sample account, because staff accounts can only read a customer's pack and there is no factory sample account.
- **Hosting:** none for now; the studio is a local Mac app.
