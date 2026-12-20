# Map of this folder: RUN APPAREL Tech Pack Studio

Written 17 Dec 2026 from a folder listing (Hateem's choice: "a short map, under a page"). It is a map only;
`~/.claude/CLAUDE.md` rules apply in full. Update this map when a folder is added, moved or retired.

The studio builds garment tech packs (measurements, materials, drawings, costing) and their factory PDFs.
It runs on this Mac at `http://127.0.0.1:3100` (`npm run dev`; local demo with fictional projects:
`ALLOW_DEV_AUTH_FIXTURES=true npm run dev`). Node.js 24+ (`.node-version`: `26` LTS), Bun 1.5.0.

| Folder or file | What it holds |
|---|---|
| `README.md` | How to open, check and back up the studio. Note: it still links `archive/` (removed in commit dea3ea3) and says Twenty uses port 3000 (Twenty was removed 3 Dec 2026) |
| `docs/INDEX.md` | The map of the ~130 docs. Current work: the Paper & Ink redesign (`REDESIGN_*`); status in `IMPLEMENTATION_STATUS.md`; decisions in `DECISIONS.md` |
| `src/` | The app: `ui/`, `components/` (screens), `domain/` (tech-pack rules), `server/`, `services/`, `tests/` |
| `server.ts` | The local server |
| `migrations/` | Database setup, `0001`-`0015` (17 files), the only source for it. Never edit an applied one; add the next number |
| `scripts/` | Test runners, PDF checks, phone speed check, `restore-backup.mts`, drawing-editor setup |
| `e2e/`, `playwright.config.ts` | Browser tests (`npm run test:e2e`, `test:e2e:fast`); CI runs all 56 specs in `.github/workflows/e2e.yml` |
| `assets/pdf-fonts/` | Fonts for the PDFs, with their licences |
| `biome.json`, `AGENTS.md` | Unified Biome linter/formatter config and local verification/E2E guide matching CI |
| `.data/` | The working database and attachments. Real projects: private; never commit, upload or delete |

Checks: `bun run check:unused` (or `npm run check:unused`), `bun run check` (runs Biome lint, format, and import checks; standalone scripts: `bun run lint`,
`bun run format:check`, `bun run format`), `bun run typecheck` (`tsc --noEmit && node scripts/check-typography-tokens.mjs`), `npm test` (it makes its own
temporary database: always run tests through it, never one test file alone), `npm run build`, and Playwright E2E
(`npm run test:e2e:fast`, or `STUDIO_E2E_TRACE=retain-on-failure npm run test:e2e` for failure traces; see
`AGENTS.md`). A change counts as done only when these pass, with their output shown.
