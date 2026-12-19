# Agent Instructions: RUN APPAREL Tech Pack Studio

This repository is the RUN APPAREL Tech Pack Studio (React 19, TypeScript 7, Vite 8, Tailwind CSS v4, Bun 1.4.5, Node.js 24+).

## Guardrails

- **Database & private data**: Never commit, upload, modify, or delete `.data/`. Never edit an applied SQL migration in `migrations/`; always add the next numbered migration file.
- **Test execution**: Always run unit tests through `npm test` (which provisions an isolated temporary SQLite database), never by running an individual test file directly.
- **Static analysis & formatting**: Biome (`biome.json`) is the unified linter and formatter across `src/`, `server.ts`, `scripts/`, `e2e/`, config files, and Tailwind CSS v4 stylesheets. Do not disable Biome rules, skip checks, or add broad ignore patterns to force a passing run.
- **Type checking**: Keep `typecheck` (`tsc --noEmit`) independent from Biome. Biome does not replace the TypeScript compiler.

## Required Verification Commands

Run these commands before considering a change complete and ensure all exit with code `0`:

| Command | Script | Purpose |
| --- | --- | --- |
| `bun run format` | `biome format --write .` | Auto-format source files with Biome |
| `bun run format:check` | `biome format .` | Verify formatting with no drift |
| `bun run lint` | `biome lint --error-on-warnings .` | Run Biome static lint rules in strict mode |
| `bun run check` | `biome ci --error-on-warnings .` | Run Biome CI check (lint, format, import organization) in strict mode |
| `bun run typecheck` | `tsc --noEmit` | Run TypeScript type checking |
| `npm test` | `node scripts/test-local.mjs` | Run the full test suite against an isolated temporary database |
| `npm run build` | `vite build` | Build the production bundle |

Standard pre-completion sequence:

```bash
bun run format
bun run check
bun run typecheck
npm test
npm run build
```
