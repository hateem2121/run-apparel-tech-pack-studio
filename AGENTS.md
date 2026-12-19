# Agent and Contributor Guide: RUN APPAREL Tech Pack Studio

## Runtime & Dependencies

- **Node.js**: `>=24` (`engines.node: ">=24"` in `package.json`; CI uses Node `24`, required for built-in `node:sqlite` imports in server modules)
- **Package manager**: `bun@1.4.5` (`packageManager: "bun@1.4.5"` in `package.json`)
- Install dependencies cleanly with the committed lockfile:
  ```bash
  bun install --frozen-lockfile
  ```
- Install Playwright Chromium (first-time local setup):
  ```bash
  npx playwright install chromium
  ```

## Data Safety

- `.data/` holds real private studio projects and attachments. **Never commit, upload, or delete `.data/`.**
- Both `bun run test` / `npm test` and Playwright E2E runs automatically create isolated temporary directories (`STUDIO_E2E_DATA_DIR` and `STUDIO_E2E_AUTH_DATA_DIR`) and start isolated servers on ports `3996` and `3997` without touching `.data/`.

## Required Verification Commands

Run these checks locally before opening or updating a pull request (matching CI):

1. **Type-check / lint** (`tsc --noEmit`):
   ```bash
   bun run lint   # or: npm run lint
   ```
2. **Unit and server tests** (always run through `bun run test` or `npm test`, which invokes `node --import tsx scripts/test-local.mjs` to provision an isolated temporary SQLite database and run all `src/tests/*.test.ts` files sequentially—never run individual test files directly against the working database, as noted in `CLAUDE.md`):
   ```bash
   bun run test   # or: npm test
   ```
3. **Production build** (`vite build`):
   ```bash
   bun run build  # or: npm run build
   ```
4. **Playwright E2E tests** (41 specs across `desktop` 1440×900 and `phone` 390×844 Chromium projects):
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

## Matching the Core CI Workflow (`.github/workflows/ci.yml`)

- `.github/workflows/ci.yml` runs `lint` (`bun run lint`), `test` (`bun run test`), and `build` (`bun run build`) as three independent parallel jobs on every `pull_request` and `push` to `main`.
- Each job uses `.github/actions/setup-runtime` to install Node.js 24 and Bun 1.4.5, cache `~/.bun/install/cache`, and run `bun install --frozen-lockfile`.
- Browser E2E tests require Playwright browser binaries and are handled separately by `.github/workflows/e2e.yml`.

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
