# Agent and Contributor Guide: RUN APPAREL Tech Pack Studio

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

## Pre-Commit Hooks & Setup

Git pre-commit hooks are managed by [Lefthook](https://github.com/evilmartians/lefthook) and configured in `lefthook.yml`.

- **Automatic installation**: Run `bun install`. The `prepare` script in `package.json` runs `lefthook install` (when `.git` is present) to automatically install `.git/hooks/pre-commit`.
- **What runs on every commit**:
  - `node scripts/check-staged-files.mjs` — blocks staged paths under `.data/` or `.env*` (except `.env.example`) and scans staged diffs for common secret patterns (such as private key headers and API tokens).
  - `bun run lint` (`tsc --noEmit`) — runs automatically whenever staged files match `*.{ts,tsx,mts,cts}` or `tsconfig.json`.
- **Never bypass hooks**: Do not pass `--no-verify` to `git commit` (or disable Lefthook locally) to skip pre-commit checks. Fix the underlying issue before committing.

## Data Safety & Environment Files

- `.data/` holds real private studio projects and attachments. **Never commit, upload, or delete `.data/`.**
- Never commit `.env*` files other than `.env.example`.
- Both `npm test` and Playwright E2E runs automatically create isolated temporary directories (`STUDIO_E2E_DATA_DIR` and `STUDIO_E2E_AUTH_DATA_DIR`) and start isolated servers on ports `3996` and `3997` without touching `.data/`.

## Required Verification Commands

Run these checks locally before opening or updating a pull request:

1. **Pre-commit hooks** (run manually against currently staged changes):
   ```bash
   bunx lefthook run pre-commit
   ```
2. **Type-check / lint**:
   ```bash
   bun run lint
   ```
3. **Unit and server tests** (always run via `npm test`, never a single test file alone, so the temporary database is initialized properly):
   ```bash
   npm test
   ```
4. **Production build**:
   ```bash
   npm run build
   ```
5. **Playwright E2E tests** (41 specs across `desktop` 1440×900 and `phone` 390×844 Chromium projects):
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
