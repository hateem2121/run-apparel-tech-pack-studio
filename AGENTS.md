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

## Pre-Commit Hooks & Setup

Git pre-commit hooks are managed by [Lefthook](https://github.com/evilmartians/lefthook) and configured in `lefthook.yml`.

- **Automatic installation**: Run `bun install`. The `prepare` script in `package.json` runs `lefthook install` (when `.git` is present) to automatically install `.git/hooks/pre-commit`.
- **What runs on every commit**:
  - `node scripts/check-staged-files.mjs` — blocks staged paths under `.data/` or `.env*` (except `.env.example`) and scans staged diffs for common secret patterns (such as private key headers and API tokens).
  - `bun run lint` (`tsc --noEmit`) — runs automatically whenever staged files match `*.{ts,tsx,mts,cts}` or `tsconfig.json`.
- **Never bypass hooks**: Do not pass `--no-verify` to `git commit` (or disable Lefthook locally) to skip pre-commit checks. Fix the underlying issue before committing.

## Data Safety & Repository Guardrails

- `.data/` holds real private studio projects and attachments. **Never commit, upload, or delete `.data/`.**
- Never commit `.env*` files other than `.env.example`.
- **Migrations**: Never edit an already-applied migration in `migrations/`; always add the next numbered file.
- Both `bun run test` / `npm test` and Playwright E2E runs automatically create isolated temporary directories (`STUDIO_E2E_DATA_DIR` and `STUDIO_E2E_AUTH_DATA_DIR`) and start isolated servers on ports `3996` and `3997` without touching `.data/`.

## Required Verification Commands

Run these checks locally before opening or updating a pull request (matching CI):

1. **Pre-commit hooks** (run manually against currently staged changes):
   ```bash
   bunx lefthook run pre-commit
   ```
2. **Dead-code check** (strict Knip via `knip.json`, matching `.github/workflows/dead-code.yml`; fix reported unused files, dependencies, exports, or types rather than weakening `knip.json`):
   ```bash
   bun run check:unused
   # or: npm run check:unused
   ```
3. **Type-check / lint** (`tsc --noEmit`):
   ```bash
   bun run lint   # or: npm run lint
   ```
4. **Unit and server tests** (always run through `bun run test` or `npm test`, which invokes `node --import tsx scripts/test-local.mjs` to provision an isolated temporary SQLite database and run all `src/tests/*.test.ts` files sequentially—never run individual test files directly against the working database, as noted in `CLAUDE.md`):
   ```bash
   bun run test   # or: npm test
   ```
5. **Production build** (`vite build`):
   ```bash
   bun run build  # or: npm run build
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

## Local Release Packaging & Checksum Verification

To build and verify the exact release archive and checksum manifest produced by `.github/workflows/release.yml`:

```bash
npm run build
npm run release:package
npm run release:verify
(cd release && sha256sum -c SHA256SUMS.txt)
```

You can also specify an explicit release label (for example, to test a candidate tag before tagging):

```bash
RELEASE_TAG=v0.1.0-rc.1 npm run release:package
```

`scripts/package-release.mjs` packages `dist/`, `server.ts`, `migrations/`, `assets/`, `package.json`, and `bun.lock` into `release/run-apparel-tech-pack-studio-<tag>.tar.gz`, generates `release/SHA256SUMS.txt`, and immediately verifies the SHA-256 digest.

## GitHub Release Pipeline (`.github/workflows/release.yml`)

- **Tag push (`v*.*.*`)**: Runs `verify-and-package` on Node 24 (`npm run lint`, `npm test`, `npm run build`, `npm run release:package`), uploads a version-and-run-scoped artifact, generates SLSA build provenance via `actions/attest-build-provenance`, and publishes the GitHub Release with the archive and `SHA256SUMS.txt`.
- **Manual dry run (`workflow_dispatch`)**: Runs `verify-and-package` with the supplied `release_label` input and uploads the release bundle artifact without publishing a GitHub Release.
- Top-level workflow permissions are read-only (`contents: read`); write permissions (`contents: write`, `id-token: write`, `attestations: write`) are scoped exclusively to the `publish-release` job.

## Database Migrations

- All schema migrations live in `migrations/` (`0001_initial_foundation.sql` through `0013_shared_material_library.sql`). Never edit an already-applied migration; add a new sequentially numbered file instead.
- `src/server/migrations.ts` dynamically loads `migrations/*.sql` in lexical order and exports `runSynchronousMigrations` for local Node.js SQLite. See `docs/DEPLOYMENT_PREPARATION.md` for manual Cloudflare D1 deployment steps.
