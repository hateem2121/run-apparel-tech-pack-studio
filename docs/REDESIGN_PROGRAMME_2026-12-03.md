# Studio Redesign Programme: every screen (3 December 2026)

**Goal:** a brand founder makes a first tech pack and downloads the factory PDF in under 15 minutes, on a laptop or a phone, and a factory person can read it without calling RUN. Every screen is rebuilt on today's engine to the rules below, and a test, not a reviewer, proves each rule.

**Why this file exists:** on 3 December 2026 Hateem chose to widen the 30 November redesign from "Measurements first, then decide" to every screen. [Plan 1](REDESIGN_PLAN_2026-11-30.md) stays the first plan and is amended to match. This file is the map for all plans; each plan after Plan 1 is still written in full before it starts.

**Evidence:** [Honest check-up, 3 Dec 2026](reviews/HONEST_REVIEW_2026-12-03.html) (measurements, the 22-item bug list, sources read), the 30 November Report Card v3, `e2e/baseline.json` (30 Nov numbers).

## Decisions

| Date | Question | Decision (Hateem) |
|---|---|---|
| 30 Nov 2026 | Who first; approach; look; building blocks; expert table; pass marks; testers | As recorded in [Plan 1](REDESIGN_PLAN_2026-11-30.md#decisions-hateem-30-november-2026). |
| 3 Dec 2026 | How big is the makeover? | Every screen, with the same rules everywhere. The engine stays as it is. |
| 3 Dec 2026 | Borders or space? | Space first, then a soft background band (`surface`, `wash`), then at most one line around a group. Shadows only on floating surfaces (dialogs, menus, popovers), as the brand already allows. |
| 3 Dec 2026 | Hosting | Parked, but planned straight after the Plan 1 gate. New screens are built ready for sign-in, factory accounts and phones on a factory floor. |
| 3 Dec 2026 | Factory language | English only on factory pages (unchanged from 29 Nov). Label sheets keep their legal languages. |
| 3 Dec 2026, after the Plan 1 gate | Hosting | **No hosting for now: the studio is a local Mac app.** Replaces the earlier "plan hosting after Measurements"; Plan H is dropped. |
| 3 Dec 2026, after the Plan 1 gate | Editor speed on a phone (85 against 90) | Accepted as a known miss for now; fixed in the next plan (show the editor's frame before its data, trim the start-up files) and measured again. |
| 3 Dec 2026, after the Plan 1 gate | Usability run | Hateem starts it as a named nested session in the Claude desktop app with [the task cards](usability/STUDIO_USABILITY_CHECK_MEASUREMENTS.md) and brings the results back. |
| 3 Dec 2026, after the Plan 1 gate | Merge | Plan 1 merged into `main`. |
| 3 Dec 2026 | Admin pages | **Not rebuilt in the studio.** The admin console (accounts, invitations, test inbox), System status, Audit log and template library management will be linked to the Payload CMS in `~/Sites/Model-Viewer-main/apps/cms` later. Until then they keep working as they are. The first-administrator setup screen stays and is restyled with sign-in (Plan 2). |
| 3 Dec 2026 | Light or dark while screens are rebuilt | Light for everyone (`data-theme="light"` on `<html>`) until every screen is rebuilt; the Light / Dark / High Contrast switch comes in the final gate. |
| 10 Dec 2026 | Phase 0 Safety & Tool Tune-Up | Approved small, well-tested safety fixes before resuming Plan 3 (on branch `fix/safety-and-tools-2026-12` off `main`): zero-dependency `.xlsx` XML bouncer in `importEngine.ts` (for 2026 ExcelJS CVEs), Express 5 migration, global security headers + dynamic HTML CSP, PDF.js `enableXfa: false`, `index.html` tokens, Bun 1.4.5 / Vite 8.4.2 / veraPDF 1.30.4 / VectorCraft v0.25.3 (keep v0.24.1 fallback), `modern-web-guidance` scan fixes (IME-safe Enter + `.toSorted()`), and UK/France Dec 2026 compliance text hints. Hosting stays parked (local Mac app). |
| 10 Dec 2026 | Utility icons (`lucide-react`) | Keep simple `lucide-react` utility icons on app buttons (Search, Menu, Close, Chevrons, Checkmarks); the Paper & Ink "no icon set" rule applies to marketing pages and documents, not functional app controls. |

## Versions (checked 10 December 2026)

| Package / Tool | Version | Source read | Socket score |
|---|---|---|---|
| `react-aria-components` | **1.23.0** | Release notes v1.23.0, 2 Dec 2026: adds `Wizard` and `ProgressList`, fixes `NumberParser` for Arabic-digit locales, fixes duplicate clicks in `usePress` | 98 |
| `@tanstack/react-table` | 9.3.1 | npm registry | 100 |
| `@playwright/test` | **1.65.2** | GitHub release v1.65.2, 1 Dec 2026: "bump dependencies with advisories" only | not scored (dev only, already installed) |
| `@axe-core/playwright` | 4.14.1 | npm registry | not scored (already installed) |
| `express` / `@types/express` | **5.3.0** / **5.0.6** (was 4.22.3) | Express 5 migration guide (Context7) + npm registry, 10 Dec 2026 | existing dependency |
| `vite` | **8.4.2** (was 8.3.8) | npm registry + Vite 8.4 release notes, 10 Dec 2026 | existing dependency |
| `react` / `react-dom` | **^19.3.1** (tightened from `^19.0.1`) | React 19.3.1 advisories check, 10 Dec 2026 | existing dependency |
| `bun` (local Mac) | **1.4.5** (was 1.3.11) | Bun 1.4.5 release notes (19 Nov 2026: TLS/HTTP/SQLite security fixes) | local runtime |
| `veraPDF` (local Mac) | **1.30.4** (Homebrew) | Open Preservation Foundation release 1.30.4 | local validator |
| `VectorCraft` (optional) | **v0.25.3** (fallback `v0.24.1` kept) | `storytold/vectorcraft` v0.25.3 `SHA256SUMS.txt`, 10 Dec 2026 | verified SHA-256 |
| `Knip` (planned for Plan 6) | **6.51.1** (was 6.50.0) | npm registry, 10 Dec 2026 | dev check only |

Any other package still needs a Socket score and Hateem's yes. `react-aria-components@1.23.0` was published one day before this choice; if Plan 1 Task 4 meets a fault in it, stop and ask rather than drop back silently.

## The rules every screen meets

Each rule has a check. `measureScreen` in `e2e/support/metrics.ts` gains the counts marked ★ (Plan 1, Task 2).

| Rule | Check | Pass |
|---|---|---|
| Space first, one line at most | ★ `nestedBorders`: elements with a visible border inside another bordered element, form controls and table cells excepted | 0 |
| Few line colours | ★ `borderColours` on screen | 3 or fewer (`line`, `line-control`, focus) |
| Readable text | `pctTextUnder12`; body text 17px / 1.55 | 0% under 12px |
| Few text sizes | ★ `fontSizes` on screen | 5 or fewer |
| Big targets | `controlsUnder44`; number boxes in measurement views | 0 under 44 × 44; number boxes 72px wide or more |
| Calm first screen (Simple view and every customer screen) | `controlsOnFirstScreen` | 15 or fewer |
| One main action | ★ `primaryButtons` on screen | 1 or fewer |
| No sideways page scroll | `sideways` at 320, 390, 768, 1024, 1280, 1440px and at 200% zoom | false; only the Expert table scrolls inside itself |
| Header | header height | 64px or less at 1280; 56px or less at 390; `aria-current="page"` on the current place |
| Words | `fleschKincaidGrade` (Plan 1, Task 5) on every help text; no developer words (`schema`, `origin=`, `dossier`, back-ticks) in screen text | help grade 6 or lower, no string above 9; 0 developer words |
| Plain word first | `TERMS` list: "Measurements (POM)", "Materials (BOM)", "Allowed difference (tolerance)" | every trade short form on screen has its plain word beside it |
| Sentence case | capitals only in mono labels in brackets (`[ Saved ]`) and style codes | ★ `pctUppercaseText` 10% or less |
| One name per place | the 7 step names are the same in Simple, Expert, the PDF contents and the review screens | a unit test compares the four lists |
| Tokens only | no hex colour and no Tailwind grey class in `src/ui/` | a unit test reads the files; 0 found |
| Accessible | axe with WCAG 2.2 AA tags, light, dark and High Contrast | 0 violations |
| Motion that means something | `--ui` 220ms `cubic-bezier(0.22, 1, 0.36, 1)` for step changes, a tick on save, a brief highlight on a changed cell; none under `prefers-reduced-motion: reduce` | e2e checks the computed duration is 220ms, and 0ms under reduced motion |
| Three looks | `data-theme` light, dark and High Contrast; with no setting, `prefers-color-scheme` decides | the token test in Plan 1, Task 2 |
| Undo | Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z in every editor step, 100 steps | e2e per step |
| No browser pop-ups | no `window.confirm`, `alert` or `prompt` | a unit test reads `src/`; 0 found |
| Fast | one keystroke paints in under 100ms on a 210-measurement pack (desktop) | e2e timing |

## Every screen, and the plan that rebuilds it

The seven steps keep their engine and their order. Their names become the same everywhere, and Expert view groups its sections under the same seven names. Today Expert has eleven sections with other names and the codes 01–06, 10, 11, 09, 07, 08 (`ProjectWorkspace.tsx:1960-2061`).

| # | Plain name (trade word) | Today's file(s) | Plan |
|---|---|---|---|
| — | App shell: header, menu, "you are here", alerts | `App.tsx:904-1067` (1,367 lines), `NotificationsDrawer.tsx` | 1 (header), 2 (alerts) |
| — | Sign in, invitations, password reset, account | `App.tsx` sign-in page, `AuthWorkspaceModal.tsx` (935 lines) | 2 |
| — | Projects home | `ProjectDashboard.tsx` (725 lines) | 2 |
| — | New tech pack (3 short steps with garment pictures) | `CreateProjectModal.tsx` (501 lines), `TemplateLibraryStudio.tsx` picker | 2 |
| — | Rename, duplicate, restore a backup | `RenameProjectModal.tsx`, `ProjectDashboard.tsx` | 2 |
| 1 | What it is, and sizes (style, size range, starting size) | `ProjectWorkspace.tsx` step `style_sizing` | 3 |
| 2 | Measurements (POM) and other sizes (grading) | `ProjectWorkspace.tsx` step `measurements_grading`, `MeasurementCodeDialog.tsx`, `MeasurementRemovalDialog.tsx`, `MeasurementPageNavigation.tsx` | **1** |
| 3 | Materials (BOM) and colours, lab dips | `ProjectWorkspace.tsx` step `bom_colorways`, `ManufacturingSpecPanels.tsx`, `PartSizeAmountsButton.tsx`, `ColourApprovalPanel.tsx` | 3 |
| 4 | How it's sewn, artwork, labels and packaging | step `construction_labels`, `ManufacturingSpecPanels.tsx`, `LabelSheetsTab.tsx`, `ProductSafetyTabs.tsx` | 3 |
| 5 | Drawings | `TechnicalDrawingStudio.tsx` (2,362 lines), `DrawingLinkPicker.tsx` | 3 |
| 6 | Markets and rules (compliance) | step `compliance_markets`, `CompliancePanel.tsx`, `complianceFields.tsx` | 3 |
| 7 | Samples and fit, factory comments, 3D | step `samples_approvals`, `SampleRoundsPanel.tsx`, `FactoryCommentsPanel.tsx`, `ThreeDPanel.tsx` | 3 |
| — | Bring in a file (import, text recognition) | `DocumentImportStudio.tsx` (1,956 lines) | 3 |
| — | Costing (staff only) | `CostingPanel.tsx` | 3 |
| — | Check and send: what's missing, the factory PDF, send for review, receipt | step `drawings_validation_submit`, `PdfPublishingStudio.tsx` (1,885 lines), `CustomerSubmissionStudio.tsx` (1,503 lines), `PdfPageReading.tsx`, `SubmittedReadingCopyButton.tsx` | 4 |
| — | Compare two versions | `SubmissionComparisonView.tsx` | 4 |
| — | Review queue and review workspace (staff) | `StaffReviewQueue.tsx`, `StaffReviewWorkspace.tsx` (1,492 lines) | 5 |
| — | Template library (staff management) | `TemplateLibraryStudio.tsx` (1,281 lines) | Not rebuilt: moves to Payload CMS later (3 Dec); customers' template picking is reached from the new-pack flow (Plan 2) |
| — | System and audit log (admin) | `SystemGovernanceView.tsx` | Not rebuilt: moves to Payload CMS later (3 Dec) |
| — | Design-concepts prototype page | `DesignExplorationStudio.tsx` (1,530 lines) | 6 (removed) |
| — | The factory PDF itself | `src/domain/pdfPublishingEngine.ts` | not redesigned; Plan 4 adds the submission number on every page |

## Order and gates

| Plan | Scope | Gate (all must pass before the next plan starts) |
|---|---|---|
| 1 Foundation and Measurements | As in [Plan 1](REDESIGN_PLAN_2026-11-30.md), amended 3 Dec: React Aria 1.23.0, today's small fixes (Task 1A), the new ★ counts | Plan 1, Task 9, plus the rules above on the new parts; Hateem's yes before `main` |
| ~~H Hosting plan~~ | Dropped 3 Dec 2026: the studio stays a local Mac app | — |
| 2 Home, new pack, sign-in ([plan](REDESIGN_PLAN_2_2026-12-03.md); gate passed 4 Dec: [gate report](REDESIGN_GATE_2.md); editor 91, home 100; merged into `main` 4 Dec) | First: the editor speed fix (gate miss, 85 → 90 or more). Projects home that says what to do next; statuses including "Changes requested"; new pack in 3 steps with garment pictures; sign-in, invitation and reset screens; alerts drawer | The rules on each screen; usability task 1 in under 15 minutes |
| 3 The other steps ([plan](REDESIGN_PLAN_3_2026-12-04.md); gate passed 11 Dec: [gate report](REDESIGN_GATE_3.md); editor 90, home 100; merged into `main` 11 Dec) | Steps 1, 3–7, import and costing on the Plan 1 building blocks, using React Aria `Wizard` for the step list (sequential off: `allowsSelectingIncompleteSteps`, with `completedKeys` from the engine's checks); Expert view regrouped under the seven names | The rules on each step; one names test |
| 4 Check and send | One "Check and send" place: what's missing in plain words, the PDF with the submission number on every page, the receipt, compare versions | The rules; a factory person reads a value on a phone in under 2 minutes |
| 5 Staff review | Review queue and review workspace (admin console, system, audit and template management are not rebuilt: Payload CMS later, 3 Dec) | The rules on each screen |
| 6 Clean-up | Remove the prototype page and `window.confirm`; split `ProjectWorkspace.tsx`; remove unused code after a Knip 6.50.0 check; retire overlapping and out-of-date docs; ask before moving `archive/` out of the main history | `npm test`, lint, build, e2e and axe all exit 0; Knip lists nothing new |
| Final gate | Every screen at 6 widths × 3 looks; Lighthouse accessibility 100; 5 usability tasks; 5 real people when Hateem arranges them | Numbers and screenshots to Hateem; merge on his yes |

## Where each check-up finding is fixed

Numbers refer to the 22 items in the [honest check-up](reviews/HONEST_REVIEW_2026-12-03.html#bugs).

| Finding | Fixed in |
|---|---|
| 1 Number boxes 14px wide | Plan 1, Tasks 7 and 8 |
| 2 View switch writes to the pack | Plan 1, Task 3 |
| 3 Menu button on desktop | Plan 1, Task 2 |
| 4 Header wraps to two rows | Plan 1, Task 6 |
| 5 "5 chapters" against "Step 01 of 7"; 6 developer words; 9 heading twice; 10 "Saved" twice; 11 back-ticks; 12 repeated category words | Plan 1, Task 1A (today's screens), then rebuilt in Plans 2 and 3 |
| 7 No undo | Plan 1, Task 8 (measurements); Plan 3 (every step) |
| 8 No paste from Excel | Plan 1, Task 8 |
| 13 Prototype page; 14 browser pop-ups | Plan 6 |
| 15 "Sign in" shown with a sample account | Plan 2 |
| 16 4,981-line file; 17 two colour systems | Plans 1–3 move parts out step by step; Plan 6 finishes |
| 18 Unused code; 19 `archive/` in git; 20 old docs | Plan 6 |
| 21 Newer versions | This file (Versions) and Plan 1 |
| 22 Leftover `.claude/launch.json` | Plan 6 (ask first: it is not tracked by git) |

## Lessons for this studio (kept by Hateem through /calibrate, 4 December 2026)

- **Tailwind 4 outlines:** `outline-none` and `outline-hidden` set the outline style to none, so a later `outline-3` (focus ring) or `outline-2` (chosen state) draws nothing unless `outline-solid` sits beside it under the same condition. Axe does not see this; check the computed `outline-style` with focus moved elsewhere. (Plan 2: focus rings had been invisible since Plan 1; a chosen card showed colour only.)
- **After changing start-up order, check a production build in a browser.** The development server and the browser suite run unbundled code and hid a blank production page (a call ran before the value it needed was defined). Build into a scratch folder, open it in Chromium and read the console; `npm run check:speed` also fails with "no paint". (Plan 2, Task 6.)

## Unchanged

- The engine: `src/domain/`, `server.ts` behaviour and `migrations/` stay frozen in Plans 1–5, as in Plan 1. A plan that needs an engine change says so and asks first.
- Factory-facing text stays in English.
- Only free tools; no paid services.
- Every run uses a temporary `TECHPACK_DATA_DIR`, never `.data/storage`.
- Rule 1: no helpers in this project; the work is done in this conversation, one task after another.

## Self-review (3 December 2026)

- Coverage: every file in `src/components/` and the App shell has a row and a plan; the PDF engine is named as not redesigned.
- Each rule has a check and a pass mark; the ★ counts are new code in Plan 1, Task 2, and are named there.
- Version choices: release notes read for every version newer than the one Plan 1 pinned (react-aria-components 1.23.0; Playwright 1.65.2).
- Not checked: Playwright's advisories in detail; the React Aria `Wizard` in this studio (first use is Plan 3); real people.
