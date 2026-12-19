# Blind Usability Run Report — Plans 1 through 5 (12 December 2026)

> **Method:** Five fresh browser sessions (`flash` browser subagents) were given **only** the plain-English task cards from `docs/usability/` and throwaway local studio URLs (`http://127.0.0.1:3995`, `http://localhost:3995`, `http://127.0.0.1:3997`, `http://127.0.0.1:3998`) — zero source code, zero hints, never touching `.data/storage`.
> **Headline result:** **20 of 20 tasks completed** across laptop (`1440×900`), tablet (`768×1024`), and phone (`390×844`) viewports, including the factory floor phone reading copy check in **~33 seconds** (target: under 2 minutes).

---

## 1. Blind Run Results Summary (20 / 20 Completed)

| Usability Card | Tasks Completed | Pass Mark | Key Time / Result | Top Friction Caught & Fixed |
|---|---|---|---|---|
| **Plan 1 — Measurements** ([card](STUDIO_USABILITY_CHECK_MEASUREMENTS.md)) | **5 / 5** | ≥ 4 / 5, < 15 min | All 5 tasks ~1–1.5 min each; factory phone read `L = 55.50 cm ±0.5 cm` accurately | Stale `Undone.` & `Pasted 9 cells.` badges after Undo/Save; premature red error on `Short summary`; confusing *"worked out for you"* caption on manual sizes; no sideways-scroll cue on narrow Expert tables. |
| **Plan 2 — Home, New Pack & Sign-In** ([card](STUDIO_USABILITY_CHECK_PLAN_2.md)) | **3 / 3** | 3 / 3, Task 1 < 15 min | Task 1 ~2 min; Task 2 ~2–3 min; Task 3 password reset ~1 min (0 wrong turns!) | **`See what to change` landed on Step 1 instead of RUN APPAREL's requested changes**; `0 open of 0 feedback notes` hid a review-decision rationale; stale toast banner persisted across pages; double-space gap in header `New tech pack`. |
| **Plan 3 — 7-Step Editor, Undo, Import & Samples** ([card](STUDIO_USABILITY_CHECK_PLAN_3.md)) | **4 / 4** | 4 / 4, Task 1 < 15 min | Task 1 ~3m 25s; Task 2 ~1m 15s; Task 3 Excel import ~2 min; Task 4 out-of-range sample ~1m 05s | Step 2 filled-in counter (`1 filled in`) disagreed with Steps menu (`2 of 3 filled in`) after Excel import; Step 1 `"Click Next"` banner lingered on Steps 2–3; bottom modal padding clipped behind sticky footer. |
| **Plan 4 — Check & Send, PDF, Compare & Reading Copy** ([card](STUDIO_USABILITY_CHECK_PLAN_4.md)) | **4 / 4** | 4 / 4, Task 4 < 2 min | Tasks 1–3 ~1–1.5 min; **Task 4 factory phone check ~33 sec!** (`Rev 1.0 · Submission #2`, `59.50 cm`, `-0.50 / +0.50`) | `"Read this page as text"` looked like static heading text (no chevron/hover cue); clicking `Compare versions` didn't scroll the comparison panel into view. |
| **Plan 5 — Staff Review Queue & Workspace** ([card](STUDIO_USABILITY_CHECK_PLAN_5.md)) | **4 / 4** | 4 / 4, 0 blockers | Tasks 1–2 ~2 min; Tasks 3–4 ~45 sec; confirmed `Staff Accepted` + `Not approved for factory use` with 0 sideways scroll on phone | Plan 5 task card named `Marcus Chen` (a Customer fixture) instead of **`Sora Takahashi (RUN Technical Dev)`**; after `Assign to me` removed a card from the `Unassigned` filter, there was no 1-click `Open review` shortcut. |

---

## 2. Ten Real UX Fixes Shipped & Verified Right After the Blind Runs

1. **`See what to change` jumps straight to RUN APPAREL's requested changes** (`src/App.tsx`, `src/ui/home/ProjectsHome.tsx`, `src/ui/editor/check/SubmissionDetailSheet.tsx`, `src/ui/editor/check/CheckAndSendPage.tsx`):
   - Clicking `See what to change` on a *Changes requested* pack now opens **Check and send** with that submission's drawer already open and the reviewer's latest decision note highlighted right at the top.
   - Submission rows with requested changes and 0 line-item notes now say *"Changes requested — open to read notes"* instead of *"0 open of 0 feedback notes"*.
   - Guarded permanently in `e2e/home.spec.ts` (verifies `"Please check the chest width."` is immediately visible after clicking `See what to change`).
2. **Aligned Step 2 filled-in counter with Steps sidebar** (`src/ui/editor/measurements/MeasurementStep.tsx`, `MeasurementCard.tsx`): both now count filled-in starting values identically (`isMeasurementFilled`), eliminating the post-import `1 filled in` vs `2 of 3 filled in` mismatch.
3. **Cleared stale `Undone.` & `Pasted N cells.` status messages** (`src/components/ProjectWorkspace.tsx`, `src/ui/editor/measurements/MeasurementTable.tsx`): any new edit or save clears `Undone.`, and any external measurement change (like Undo) clears stale paste banners.
4. **Removed premature red error on brand-new pack summaries** (`src/ui/editor/style/StyleStep.tsx`): `Short summary` stays calm on initial open and validates only after the user edits or leaves the field.
5. **Cleared stale top feedback banners on navigation** (`src/App.tsx`): navigating to a different view or project clears old `Saved changes` / `Created project` banners instead of keeping them pinned across screens.
6. **Honest manual-sizes wording & sideways-scroll cue** (`src/ui/editor/measurements/MeasurementCard.tsx`, `MeasurementTable.tsx`): manual rows now read *"Other sizes — Enter other sizes or pick a grading rule in the Expert view."* instead of *"worked out for you"*, and narrow viewports show *"Scroll the table sideways to see all sizes."*
7. **Scoped Import Step 1 banner to Step 1** (`src/ui/editor/import/ImportFlow.tsx`): `"is ready. Click Next to check what we read."` no longer lingers during Steps 2–3.
8. **Clearer PDF text toggle & auto-scroll on Compare** (`src/ui/editor/check/FactoryPdfStudio.tsx`, `CheckAndSendPage.tsx`): added a rotating `ChevronDown` + hover affordance on *"Read this page as text"* and scrolled `#customer-submission-comparison` into view when toggled open.
9. **1-click `Open review` banner after `Assign to me` + fixed Plan 5 card** (`src/ui/review/StaffReviewQueuePage.tsx`, `docs/usability/STUDIO_USABILITY_CHECK_PLAN_5.md`): assigning an unassigned submission now offers an immediate **`Open review`** button even after the card leaves the `Unassigned` filter, and the Plan 5 usability card now correctly names **Sora Takahashi (RUN Technical Dev)**.
10. **Visual spacing polish** (`src/ui/shell/AppHeader.tsx`, `src/ui/components/StepFlow.tsx`): fixed the double-space gap in the header `New tech pack` button and added `pb-6` inside `StepFlow` panels so bottom cards never clip behind the sticky footer.

---

## 3. Verification After Fixes

- `npm run lint` (`tsc --noEmit`): **exit 0**
- `NODE_ENV=production npx vite build` (scratch folder): **exit 0** (`308 ms`, CSS `52.55 kB`)
- `npm test`: **260 / 260 passed** (frozen engine/server/security files untouched)
- `knip@6.51.1`: **0** unused files, **0** unused deps, **0** unused `src/ui/` or `src/components/` exports
- `npm run test:e2e:fast` across all 10 affected specs (`home`, `editor-style`, `measurements-simple`, `measurements-expert`, `editor-undo`, `editor-import`, `check-send`, `check-pdf`, `staff-review-queue`, `final-gate`): **99 passed, 0 failed in `57.1 s`**
