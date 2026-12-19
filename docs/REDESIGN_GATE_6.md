# Redesign Plan 6: gate (12 December 2026)

Branch `feature/redesign-6`, before merging into `main`. **Risk group 1–2** (spring cleaning: removes 26 dead prototype and replaced legacy components totaling **15,200 deleted lines**, removes the unused `design_concepts` route, cleans dead CSS leftovers, adds `knip.json`, locks a permanent zero-browser-pop-up test, and adds `docs/INDEX.md`; `src/domain/`, `src/server/`, `migrations/`, `server.ts`, `src/services/drawingAdapter.ts`, and security tests are completely untouched; `archive/` and `.claude/` were NOT touched and wait for Hateem's decision). Nothing merges without Hateem's yes.

## Result in one line

Deleted **26 dead files (~15,200 lines)**, shrank the compiled CSS bundle by **32%** (`76.42 kB → 52.08 kB`, `10.69 kB` gzipped), locked a permanent zero-browser-pop-up (`window.confirm`/`alert`/`prompt`) test, verified **0 unused files, 0 unused dependencies, and 0 unused `src/ui/` + `src/components/` exports** with **Knip `v6.51.1`**, and organised all 130+ docs with `docs/INDEX.md` — while **258 of 258** unit/server tests and **410 of 410** browser tests across all 38 specs pass with **0 failures** and Projects home largest paint improves from **0.90 s → 0.75 s** (`100/100`).

## What Plan 6 cleaned up (and what stayed intentionally)

| Area | Before Plan 6 | After Plan 6 |
|---|---|---|
| `src/components/` | 34 files (`18,622` lines) including prototype `DesignExplorationStudio.tsx` and 25 replaced screens from Plans 2–5 | **8 active/parked files** (`AuthWorkspaceModal.tsx` for Admin Console, `TemplateLibraryStudio.tsx`, `SystemGovernanceView.tsx`, `ProjectWorkspace.tsx`, `MeasurementCodeDialog.tsx`, `MeasurementRemovalDialog.tsx`, `useMediaQuery.ts`, `useModalFocus.ts`) |
| `src/index.css` & compiled CSS bundle | `197` lines with dead `--status-*`, `.studio-header`, `[data-ink-panel]`, `.font-serif-editorial`; compiled CSS `76.42 kB` (`14.90 kB` gzipped) | `140` lines aligned to Paper & Ink `var(--color-bg)`/`var(--color-text)` (keeping `.studio-primary`/`.studio-secondary` + touch guard for the 4 parked screens); compiled CSS **`52.08 kB` (`10.69 kB` gzipped, −32%)** |
| Native browser pop-ups (`window.confirm` / `alert` / `prompt`) | Already replaced in Plans 2–5, no global repo guard | **0 calls across all of `src/`**, permanently locked by unit test in `src/tests/redesign_editor.test.ts` |
| Knip `v6.51.1` dead-code scan | No `knip.json`, 26 dead legacy files + 16 unused UI exports/types | Clean `knip.json`; **0 unused files, 0 unused dependencies, 0 config hints, 0 unused `src/ui/` + `src/components/` exports/types** |
| `docs/` (133 files) | Flat list of redesign docs mixed with historical Milestone 1–9 specs | Clear [docs/INDEX.md](INDEX.md) map linking active plans, gates, usability cards, core engine/security docs, and historical reference notes |
| Sensitive folders (`archive/` 43 MB & untracked `.claude/` 4 KB) | Left untouched per approved plan | **Untouched** — waiting for Hateem's choice |

## Standing checks (final post-cleanup run)

| Check | Result |
|---|---|
| `npm test` | **258 of 258 pass**, 0 fail, 0 skipped (257 at Gate 5; +1 permanent Plan 6 zero-pop-up & hygiene guard test) |
| Engine, server, migrations & security audit vs `main` | `git diff --stat main -- src/domain/ src/server/ migrations/ server.ts src/services/drawingAdapter.ts src/tests/security_milestone3.test.ts src/tests/security_regressions.test.ts` is **completely empty** (zero lines touched) |
| `npm run lint` (type check) | **exit 0** |
| `NODE_ENV=production vite build` (scratch folder) | **exit 0** (`241 ms`); `index.css` **`52.08 kB`** (`10.69 kB` gzipped, down from `76.42 kB` / `14.90 kB`); `index.js` `215.50 kB` gzipped (`DesignExplorationStudio` `52.11 kB` chunk eliminated) |
| `npx -y knip@6.51.1 --no-progress --include files,dependencies,unlisted,binaries` | **exit 0** (0 unused files, 0 unused dependencies, 0 unlisted packages/binaries, 0 config hints) |
| `npx -y knip@6.51.1 --no-progress --reporter json` (`src/ui/` & `src/components/`) | **0 unused UI/component exports or types** |
| Full Playwright Chrome suite (all 38 specs: 37 specs `--workers=2` + `new-pack.spec.ts` `--workers=1`, incl. `gate.spec.ts`..`gate-5.spec.ts`) | **410 passed (`384 + 26`), 236 skipped, 0 failed** |

## Lighthouse 13.7.0, phone (mobile, simulated throttling), production copy

`npm run check:speed -- --editor-min 88 --home-min 95` (run alone with nothing else active):

| Page | Gate 5 (Before Plan 6) | Agreed Mark | Now (Gate 6) |
|---|---|---|---|
| Projects home | 100 (0.90 s) | ≥ 95 | **100** (runs `100, 100, 100`), largest paint **0.75 s** *(−0.15 s faster!)* |
| Editor | 89 (3.85 s) | ≥ 88 | **89** (runs `89, 88, 89`), largest paint **3.85 s** |
| Accessibility | 100 / 100 | 100 / 100 | **100 / 100** |

## Decisions (Hateem)

- **Merge (`feature/redesign-6` → `main`):** yes (12 Dec 2026). `main` fast-forwarded from `9a831eb` to `feature/redesign-6`; the branch is kept.
- **`archive/` (`43 MB`):** keep as-is in the repository for history.
- **`.claude/` (`4 KB`):** keep locally on this Mac and add `.claude/` to `.gitignore` so `git status` stays clean.
- **Next:** Phase 5 (Final Gate — unlock Light / Dark / High Contrast switcher on `feature/final-gate` and verify across the whole studio before merging into `main`).
