# Agent and Contributor Guide: RUN APPAREL Tech Pack Studio

This repository is the RUN APPAREL Tech Pack Studio (React 19, TypeScript 7, Vite 8, Tailwind CSS v4, Bun 1.4.5, Node.js 24+).

## Runtime & Dependencies

- **Node.js**: `>=24` (CI uses Node `24`)
- **Package manager**: `bun@1.4.5`
- Install dependencies cleanly:
  ```bash
  bun install --frozen-lockfile
  ```
- Install Playwright Chromium (first-time local setup):
  ```bash
  npx playwright install chromium
  ```

## Guardrails & Data Safety

- **Database & private data**: `.data/` holds real private studio projects and attachments. **Never commit, upload, modify, or delete `.data/`.** Never edit an applied SQL migration in `migrations/`; always add the next numbered migration file.
- **Isolated test execution**: Both `npm test` and Playwright E2E runs automatically create isolated temporary directories (`STUDIO_E2E_DATA_DIR` and `STUDIO_E2E_AUTH_DATA_DIR`) and start isolated servers on ports `3996` and `3997` without touching `.data/`. Always run unit tests through `npm test`, never by running an individual test file directly.
- **Static analysis & formatting**: Biome (`biome.json`) is the unified linter and formatter across `src/`, `server.ts`, `scripts/`, `e2e/`, config files, and Tailwind CSS v4 stylesheets. Do not disable Biome rules, skip checks, or add broad ignore patterns to force a passing run.
- **Type checking**: Keep `typecheck` (`tsc --noEmit`) independent from Biome. Biome does not replace the TypeScript compiler.

## Required Verification Commands

Run these checks locally before opening or updating a pull request and ensure all exit with code `0`:

| Command | Script | Purpose |
| --- | --- | --- |
| `bun run format` | `biome format --write .` | Auto-format source files with Biome |
| `bun run format:check` | `biome format .` | Verify formatting with no drift |
| `bun run lint` | `biome lint --error-on-warnings .` | Run Biome static lint rules in strict mode |
| `bun run check` | `biome ci --error-on-warnings .` | Run Biome CI check (lint, format, import organization) in strict mode |
| `bun run typecheck` | `tsc --noEmit` | Run TypeScript type checking |
| `npm test` | `node scripts/test-local.mjs` | Run the full unit/server test suite against an isolated temporary database |
| `npm run build` | `vite build` | Build the production bundle |
| `npm run test:e2e:fast` | `node scripts/test-e2e-fast.mjs` | Run fast local Playwright E2E tests (38 parallel-safe + 3 serial specs) |

Standard pre-completion sequence:

```bash
bun run format
bun run check
bun run typecheck
npm test
npm run build
```

Playwright E2E runs (41 specs across `desktop` 1440×900 and `phone` 390×844 Chromium projects):

- **Fast local E2E run** (38 parallel-safe specs with multiple workers, followed by 3 serial specs with 1 worker):
  ```bash
  npm run test:e2e:fast
  ```
- **Full E2E run with failure traces**:
  ```bash
  STUDIO_E2E_TRACE=retain-on-failure npm run test:e2e
  ```
- **Fast local E2E run with failure traces preserved**:
  ```bash
  STUDIO_E2E_TRACE=retain-on-failure npm run test:e2e:fast
  ```

## Matching the CI E2E Workflow (`.github/workflows/e2e.yml`)

GitHub Actions splits the 41 E2E specs into two jobs that run on every `pull_request` and `push` to `main`:

- **Parallel sharded matrix (`e2e-parallel`)**: Runs the 38 parallel-safe specs across `project` (`desktop`, `phone`) and `shard` (`1/2`, `2/2`):
  ```bash
  STUDIO_E2E_WORKERS=2 npx playwright test --project=desktop --shard=1/2 <parallel-specs>
  ```
- **Serial job (`e2e-serial`)**: Runs the 3 timing/shared-state specs with `STUDIO_E2E_WORKERS=1` across both `desktop` and `phone`:
  ```bash
  STUDIO_E2E_WORKERS=1 npx playwright test e2e/baseline.spec.ts e2e/new-pack.spec.ts e2e/speed.spec.ts
  ```

### Running a Single Spec or Debugging Traces

- Run one spec against a specific viewport:
  ```bash
  npx playwright test --project=desktop e2e/home.spec.ts
  npx playwright test --project=phone e2e/home.spec.ts
  ```
- Override trace recording with `STUDIO_E2E_TRACE` (`off`, `on`, `retain-on-failure`, or `on-first-retry`). In CI (`CI=true`), Playwright enables `retries: 1`, `forbidOnly: true`, `trace: 'on-first-retry'` (unless overridden by `STUDIO_E2E_TRACE`), and generates an HTML report (`playwright-report/`).
- Open the generated HTML report locally:
  ```bash
  npx playwright show-report
  ```
