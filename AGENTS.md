# Agent and Contributor Guide: RUN APPAREL Tech Pack Studio

This repository is the RUN APPAREL Tech Pack Studio (React 19, TypeScript 7, Vite 8, Tailwind CSS v4, Bun 1.5.0, Node.js 24+).

## Runtime & Dependencies

- **Node.js**: `>=24` (`engines.node: ">=24"` in `package.json`; `.node-version` pins `26` LTS; CI runs tests across Node `24` and `26` LTS)
- **Package manager**: `bun@1.5.0` (`packageManager: "bun@1.5.0"` in `package.json`)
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
  - `bunx biome check --error-on-warnings --no-errors-on-unmatched {staged_files}` — checks Biome lint, format, and import order on staged files.
  - `bun run typecheck` (`tsc --noEmit && node scripts/check-typography-tokens.mjs`) — runs automatically whenever staged files match `*.{ts,tsx,mts,cts}` or `tsconfig.json`.
- **Never bypass hooks**: Do not pass `--no-verify` to `git commit` (or disable Lefthook locally) to skip pre-commit checks. Fix the underlying issue before committing.

## Guardrails & Data Safety

- **Database & private data**: `.data/` holds real private studio projects and attachments. **Never commit, upload, modify, or delete `.data/`.** Never commit `.env*` files other than `.env.example`. Never edit an applied SQL migration in `migrations/`; always add the next numbered migration file.
- **Isolated test execution**: Both `bun run test` / `npm test` and Playwright E2E runs automatically create isolated temporary directories (`STUDIO_E2E_DATA_DIR` and `STUDIO_E2E_AUTH_DATA_DIR`) and start isolated servers on ports `3996` and `3997` without touching `.data/`. Always run unit tests through `bun run test` / `npm test`, never by running an individual test file directly.
- **Static analysis & formatting**: Biome (`biome.json`) is the unified linter and formatter across `src/`, `server.ts`, `scripts/`, `e2e/`, config files, and Tailwind CSS v4 stylesheets. Do not disable Biome rules, skip checks, or add broad ignore patterns to force a passing run.
- **Type checking**: Keep `typecheck` (`tsc --noEmit && node scripts/check-typography-tokens.mjs`) independent from Biome. Biome does not replace the TypeScript compiler.

## Required Verification Commands

| Command | Script | Purpose |
| --- | --- | --- |
| `bunx lefthook run pre-commit` | Lefthook | Run pre-commit hooks against staged changes |
| `bun run check:unused` | `knip` | Strict dead-code check (`.github/workflows/dead-code.yml`) |
| `bun run check:secrets` | `node scripts/check-staged-files.mjs --ci` | Scan all tracked files for forbidden paths (`.data/`, `.env*`) and secret patterns (`.github/workflows/security.yml`) |
| `bun run format` | `biome format --write .` | Auto-format source files with Biome |
| `bun run format:check` | `biome format .` | Verify formatting with no drift |
| `bun run lint` | `biome lint --error-on-warnings .` | Run Biome static lint rules in strict mode |
| `bun run check` | `biome ci --error-on-warnings .` | Run Biome CI check (lint, format, import organization) in strict mode |
| `bun run typecheck` | `tsc --noEmit && node scripts/check-typography-tokens.mjs` | Run TypeScript type checking and typography token audit |
| `bun run test` | `node --import tsx scripts/test-local.mjs` | Run the full unit/server test suite against an isolated temporary database |
| `bun run build` | `vite build && node scripts/build-server.mjs` | Build the client (`dist/`) and standalone ESM server (`server.js`, `autoBackupWorker.js`, `devBackupWorker.js`) bundles |
| `npm run test:e2e:fast` | `node scripts/test-e2e-fast.mjs` | Run fast local Playwright E2E tests (parallel-safe + serial specs) |
| `npm run check:speed -- --home-min 95 --editor-min 88` | `node --import tsx scripts/check-phone-speed.mts` | Run pinned mobile Lighthouse 13.7.0 phone speed (Home ≥ 95, Editor ≥ 88) and 100/100 accessibility gate against an isolated production build |

Standard pre-completion sequence:

```bash
bun run format
bun run check
bun run check:unused
bun run typecheck
bun run test
bun run build
```

Playwright E2E runs across `desktop` (1440×900) and `phone` (390×844) Chromium projects:

- **Fast local E2E run** (parallel-safe specs with multiple workers, followed by 8 serial/timing/stateful specs with 1 worker from `scripts/e2e-spec-manifest.mjs`):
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

## Matching the Interconnected CI Pipeline (`.github/workflows/ci-gate.yml`)

- `.github/workflows/ci-gate.yml` is the single orchestrator triggered on `pull_request`, `merge_group`, `push` to `main`, and `workflow_dispatch`.
- It calls five reusable (`workflow_call`) workflows in parallel and concludes with an `All Checks Passed` aggregator gate (`if: always()` inspecting `needs`):
  - `.github/workflows/ci.yml` — `typecheck` (`bun run typecheck`), `lint` (`bun run check`), `test` (Node `24` and `26` LTS matrix, `bun run test`), and `build` (`bun run build`).
  - `.github/workflows/dead-code.yml` — `knip` (`bun run check:unused`).
  - `.github/workflows/security.yml` — SHA-256-verified `actionlint`, `zizmor` (`persona: pedantic`), PR `dependency-review`, and `secret-and-file-guard` (`node scripts/check-staged-files.mjs --ci`) (also runs on a weekly Monday schedule).
  - `.github/workflows/codeql.yml` — CodeQL analysis for `javascript-typescript` and `actions` (also runs on a weekly Monday schedule).
  - `.github/workflows/e2e.yml` — sharded Playwright E2E suite (below).
- Each Node/Bun job runs `step-security/harden-runner` (`egress-policy: audit`) and uses `.github/actions/setup-runtime` to install Node.js (from `.node-version`, or matrix override) and Bun (from `package.json`), cache `~/.bun/install/cache` (disabled for releases), and run `bun install --frozen-lockfile`.
- `.github/workflows/phone-speed.yml` — dedicated phone performance and accessibility gate triggered on `pull_request`, `push` to `main`, and `workflow_dispatch`. Uses `.github/actions/setup-runtime`, caches Playwright Chromium, runs `npm run check:speed -- --home-min 90 --editor-min 65 --report-dir lighthouse-reports` (calibrated for `ubuntu-latest` runner CPU under Lighthouse's fixed 4× CPU throttling while strictly enforcing 100/100 accessibility on both pages; local developer workstations use `--home-min 95 --editor-min 88`), and uploads `lighthouse-reports/` (`phone-speed-lighthouse-reports`) on failure.
- Dependency updates run via `.github/dependabot.yml` (weekly `github-actions` and `bun` with cooldowns) alongside `bunfig.toml` (`minimumReleaseAge = 259200`). After `CI Gate` passes on a Dependabot PR, `.github/workflows/dependabot-auto-merge.yml` (`workflow_run`) verifies commit metadata and squash-merges minor and patch updates automatically.

## Matching the CI E2E Workflow (`.github/workflows/e2e.yml`)

GitHub Actions and `npm run test:e2e:fast` share the spec partition manifest in `scripts/e2e-spec-manifest.mjs`, splitting the 56 E2E specs into two jobs that run on every `pull_request` and `push` to `main`:

- **Parallel sharded matrix (`e2e-parallel`)**: Runs the 48 parallel-safe specs across `project` (`desktop`, `phone`) and `shard` (`1/3`, `2/3`, `3/3`) with `STUDIO_E2E_WORKERS=1` so each shard has its own isolated SQLite database without intra-shard contention:
  ```bash
  STUDIO_E2E_WORKERS=1 npx playwright test --project=desktop --shard=1/3 $(node scripts/e2e-spec-manifest.mjs --parallel)
  ```
- **Serial job (`e2e-serial`)**: Runs the 8 timing/stateful specs (`e2e/account.spec.ts`, `e2e/baseline.spec.ts`, `e2e/editor-style.spec.ts`, `e2e/gate-3.spec.ts`, `e2e/measurements-expert.spec.ts`, `e2e/measurements-simple.spec.ts`, `e2e/new-pack.spec.ts`, `e2e/speed.spec.ts`) with `STUDIO_E2E_WORKERS=1` across both `desktop` and `phone`:
  ```bash
  STUDIO_E2E_WORKERS=1 npx playwright test $(node scripts/e2e-spec-manifest.mjs --serial)
  ```
- Both Playwright dev servers (ports `3996` and `3997`) set `TECHPACK_DISABLE_HMR=1` automatically so Vite never binds HMR port `24678` during E2E runs, while local `npm run dev` keeps HMR enabled. `e2e/account.spec.ts` pins `retries: 0` so stateful admin bootstrap tests never cascade retries against a mutated auth database; other specs honor `CI=true` (`retries: 1`) or `STUDIO_E2E_RETRIES`.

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

## Local Release Packaging & Verification

To build, package, and run the exact checksum and extracted-archive startup smoke test executed by `.github/workflows/release.yml`:

```bash
bun run build
bun run release:package
bun run release:verify
(cd release && sha256sum -c SHA256SUMS.txt)
```

You can also specify an explicit release label (for example, to test a candidate tag before tagging):

```bash
RELEASE_TAG=v0.1.0-rc.1 bun run release:package
```

- `bun run build` compiles the Vite SPA into `dist/` and bundles `server.ts`, `src/server/autoBackupWorker.ts`, and `src/server/devBackupWorker.ts` into standalone Node.js ESM files (`server.js`, `autoBackupWorker.js`, and `devBackupWorker.js`) via `scripts/build-server.mjs`.
- `npm start` / `bun run start` runs `node server.js` directly on Node.js 24+ without `tsx` or TypeScript source files (`NODE_ENV=production` requires `TECHPACK_DATA_DIR` to be set).
- `scripts/package-release.mjs` packages `dist/`, `server.js`, `autoBackupWorker.js`, `devBackupWorker.js`, `migrations/`, `assets/`, `package.json`, and `bun.lock` into `release/run-apparel-tech-pack-studio-<tag>.tar.gz`, generates `release/SHA256SUMS.txt`, and immediately verifies the SHA-256 digest.
- `bun run release:verify` (`node scripts/package-release.mjs --verify`) verifies `SHA256SUMS.txt`, extracts the archive into an isolated temporary directory, runs `bun install --frozen-lockfile --production`, boots `node server.js` with `NODE_ENV=production` and an isolated `TECHPACK_DATA_DIR`, asserts HTTP 200 on `GET /api/v1/system/status` and `GET /`, shuts down cleanly, and removes temporary files.

## GitHub Release Pipeline (`.github/workflows/release.yml`)

- **Tag push (`v*.*.*`)**: Calls the reusable `ci.yml`, `dead-code.yml`, `security.yml`, and `e2e.yml` workflows with caches disabled (`cache: false`), then runs `package` (`bun run build`, `bun run release:package`, `bun run release:verify`, and `sha256sum -c SHA256SUMS.txt`), uploads a version-and-run-scoped artifact, generates SLSA build provenance via `actions/attest`, and publishes the GitHub Release with the archive and `SHA256SUMS.txt`.
- **Manual dry run (`workflow_dispatch`)**: Runs the same reusable gates and `package` job with the supplied `release_label` input and uploads the release bundle artifact without publishing a GitHub Release.
- Top-level workflow permissions are read-only (`contents: read`); write permissions (`contents: write`, `id-token: write`, `attestations: write`) are scoped exclusively to the `publish-release` job.

## Database Migrations

- All schema migrations live in `migrations/` (`0001_initial_foundation.sql` through `0015_import_batch_sheets.sql`, 17 files including three `0013_*.sql` files). Never edit an already-applied migration; add a new sequentially numbered file instead.
- `src/server/migrations.ts` dynamically loads `migrations/*.sql` in lexical order and exports `runSynchronousMigrations` for local Node.js SQLite. See `docs/DEPLOYMENT_PREPARATION.md` for manual Cloudflare D1 deployment steps.
