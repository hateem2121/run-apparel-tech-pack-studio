# Redesign Plan 2: gate (4 December 2026)

Branch `feature/redesign-2`, before merging into `main`. Nothing merges without Hateem's yes.

## Result in one line

Every screen Plan 2 rebuilt passes every rule at 6 widths and in 3 looks, three runs in a row (144 of 144). The speed marks are met: **editor 91** (agreed mark 89, decided 4 Dec), **Projects home 100**, accessibility 100 on both. The usability run is for Hateem to start (task cards below).

## What Plan 2 rebuilt

| Screen | Before | Now |
|---|---|---|
| Projects home | 30 controls on the first screen (desktop), 32% of text under 12px; "Tech Pack Projects"; actions as a row of small buttons per pack | "Your tech packs": each pack as a card with its garment drawing, a plain status ("Changes requested" from Task 5), how far it has got and one next action; everything else under "More"; search always shown, the rest under "Filter and sort"; an empty state with the three steps |
| New tech pack | One window, 43 controls on the first screen, 49% of text under 12px | Three short steps (what, name, how to start) with 11 garment drawings; 9–11 controls on a phone's first screen |
| Sign in, invitation, reset, first administrator | One 935-line window with six tabs | One calm page; each form reached by a link; plain words; the same message for a wrong password and an unknown email |
| Your account | A tab in that window | A page: who you are, where you are signed in, sign out here or everywhere, change password |
| Alerts | Drawer of bordered boxes, one main button per alert | Drawer on the building blocks; "Unread" in words |
| Rename | Old window | Dialog on the building blocks |
| Header | "Sign in" while a sample account was in use | "Sample: Elena Vance" (check-up finding 15); "New tech pack" for everyone allowed to create, owned by the home on the home |

## Standing checks (final run, nothing else running)

| Check | Result |
|---|---|
| `npm test` | 196 of 196 pass (186 at the start of Plan 2); the two `src/tests/security_*.test.ts` files are unchanged since Plan 2 began and pass |
| `npm run lint` (type check) | exit 0 |
| `NODE_ENV=production vite build` (scratch folder) | exit 0; start-up file 209.4 KB compressed (212.3 at the start of the session) |
| `npm run test:e2e` | 269 passed, 137 skipped (checks that run at one width or on one project only), 0 failed |
| `e2e/gate-2.spec.ts`, run 3 times over (`--repeat-each=3`) | 144 of 144 passed, 0 failed, 0 flaky (48 checks × 3) |

## The rules, on Plan 2's screens (e2e/gate-2.spec.ts)

Measured inside each screen (the header has its own Plan 1 check). "First screen" counts controls in view; the programme's limit of 15 applies on phones (320 and 390px). Figures are the same in all three runs except where noted.

| Screen | First screen 320 / 390 / 640 / 768 / 1280 / 1440 | Under 44px | Text under 12px | Boxes in boxes | Line colours | Text sizes | Main buttons | Capitals | Sideways |
|---|---|---|---|---|---|---|---|---|---|
| Projects home | 6 / 6 / 8 / 8 / 18 / 18 | 0 | 0% | 0 | 1 | 4 | 1 | 0% | no |
| New pack, step 1 | 9 / 11 / 14 / 16 / 16 / 16 | 0 | 0% | 0 | 0 | 5 | 1 | 0% | no |
| Alerts | 7 / 7 / 9 / 9 / 9 / 9 | 0 | 0% | 0 | 1 | 4 | 0 | 0% | no |
| Rename | 4 at every width | 0 | 0% | 0 | 1 | 3 | 1 | 0% | no |
| Sign in | 6 then 5 / 5 / 5 / 5 / 5 / 5 | 0 | 0% | 0 | 1 | 2 | 1 | 0% | no |
| Your account | 3 then 4 / 4 / 8 / 8 / 8 / 8 | 0 | 0% | 0 | 1 | 4 | 0 | 0% | no |
| Pass mark | 15 on phones | 0 | 0% | 0 | ≤ 3 | ≤ 5 | ≤ 1 | ≤ 10% | no |

- Sign in shows 6 on the first run only: before any administrator exists it also offers "Set up the first administrator". Your account shows 3 on the first run (one place signed in), 4 after (more places).
- **axe (WCAG 2.0–2.2 A and AA):** 0 problems on all six screens at all six widths, in light, dark and High Contrast (36 runs per pass, 108 over the three passes).

## Lighthouse 13.7.0, phone (mobile, simulated throttling), production copy

`npm run check:speed -- --editor-min 89 --home-min 95`: production build in a scratch folder, signed in as a first administrator, one hoodie pack; three runs per page, median shown.

| Page | Start of Plan 2 | After Task 2 (3 Dec) | Now |
|---|---|---|---|
| Projects home | 91 (3.46 s) | 100 | **100** (runs 100, 100, 100), largest paint 0.91 s |
| Editor | 85 (4.37 s) | 89 (3.75 s) | **91** (runs 91, 91, 100), largest paint 3.51 s |
| Accessibility | 100 / 100 | 100 / 100 | **100 / 100** |

The editor's 91 is this run's median. Nothing changed in the editor since Task 9, and the two speed runs after Task 8's start-up change gave medians of 89 (89, 100, 89 and 100, 89, 89). So the agreed mark of 89 is met; the original 90 is met in this run but is **not shown to hold every time**. Plan 3 rebuilds the editor's first screen and measures again (Hateem, 4 Dec).

What the home needed, measured (details in the plan's Task 6 and Task 8 notes):

1. The new home in the start-up code cost the editor 1 point (88): React Aria's lists and menus took the start-up file from 212 to 269 KB compressed. The home's body now loads on its own; its frame and title stay in the start-up code and are never replaced.
2. A first try at that left the production home blank (a call placed above the code it needed). The development server and the browser suite did not show it; Lighthouse's "no paint" did, and a production check in Chromium confirmed it and then the fix.
3. The home then flipped between 90 and 100. The reports showed why: the header painted one frame before the title whenever the account check answered late, and the simulation then charges the title for every file requested in between. The app now draws nothing with text until that first answer (local on this Mac, already requested by `index.html`). Since then the first and largest paint are the same paint in every run.

Never done to win the score: making a heading bigger.

## Screenshots

`docs/reviews/gate-2/`, 36 JPEG files: `{home,new-pack,alerts,rename,sign-in,account}-{desktop,tablet,phone}-{light,dark}.jpg` (1440 × 900, 768 × 1024, 390 × 844). Dark is shown to prove the screens are ready; the studio stays light until every screen is rebuilt (Hateem, 3 Dec), so the old page around a dark screen stays light.

## Usability task cards

[`docs/usability/STUDIO_USABILITY_CHECK_PLAN_2.md`](usability/STUDIO_USABILITY_CHECK_PLAN_2.md), for a nested session Hateem starts in the Claude app: (1) start a hoodie pack and download its factory PDF in under 15 minutes; (2) on a phone, find the pack with changes requested and open what to change; (3) reset a forgotten password and sign in. The set-up commands were run once on a throwaway copy on 4 December and worked as written.

## Found during Plan 2 and fixed

- Keyboard focus rings were invisible on every rebuilt part since Plan 1, and a chosen choice card showed colour only (Tailwind 4: `outline-none` / `outline-hidden` set the outline style to none). Both now have checks that were seen red first.
- Choice cards: a tap on the help line chose nothing (React Aria counts a press only inside the label's own box).
- The Simple-view measurement box showed its number at 16px on phones instead of 22px (Hateem: fixed now).
- After a password reset the sign-in page lost its "password changed" message.
- The staff header wrapped to two rows at 1024px with a long sample-account name.
- At the gate: on a phone, card text showed through below the new-pack flow's Next bar; on a tablet the home's "More" wrapped onto its own row (the Cards / Table switch now starts at 1024px).

## Plan text that changed (each written into the plan's done notes)

- Task 2: editor mark 89 for Plan 2 (Hateem, 4 Dec), measured again in Plan 3.
- Task 5: the latest submission is the workflow state, which knows "in review", "withdrawn" and "replaced"; the old review field alone does not.
- Task 6: on the home, the home owns "New tech pack" (Hateem, 4 Dec).
- Task 7: the 15-controls count is checked at 390px, as the plan says; desktop step 1 shows 16 (a sliver of the third card row above the Next bar).
- Task 8: "Your account" uses what exists (Hateem, 4 Dec). The tests run on a copy with sample accounts off in development mode, because a production copy on this Mac has no email provider and the server turns invitations and reset codes off there.

## Not done, or left as it is

- **Usability run:** cards written; the run is Hateem's to start. Results from the Plan 1 run are not in yet.
- **Real people:** still open.
- Unused now, kept for Plan 6's unused-code check (the plan does not name their removal): `src/components/ProjectDashboard.tsx`, `NotificationsDrawer.tsx`, `RenameProjectModal.tsx`. `CreateProjectModal.tsx` was removed, as Task 7 says.
- The alerts' titles and messages ("Revision Requested: … Submission #1") come from the server's workflow (frozen engine).
- The admin console, System status, Audit log and template management are not rebuilt (Payload CMS later, 3 Dec).
- Not checked: the HTML page has no Content-Security-Policy; if one is added, the inline start-up script in `index.html` needs its hash.
- Socket's score for `react-aria` 3.54.0 (86, reason not readable): re-check before Plan 3.

## Decisions (Hateem)

- **Merge:** yes (4 Dec 2026). `main` fast-forwarded from `94dd5d3` to `5f902db` (12 commits); the branch is kept. Plan 3 waits for a separate yes.
