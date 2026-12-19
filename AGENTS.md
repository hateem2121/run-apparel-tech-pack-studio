# Agent & Maintainer Guide — RUN APPAREL Tech Pack Studio

## Runtime Requirements

- **Node.js**: `>=24` (declared in `package.json` `engines.node`)
- **Package Manager**: `bun@1.4.5` (`bun.lock` is the authoritative lockfile)

## Required Local Verification Checks

Run these three commands before committing or opening a pull request. A change is complete only when all three exit `0`:

```bash
npm run lint
npm test
npm run build
```

- `npm run lint` runs `tsc --noEmit` across the TypeScript codebase.
- `npm test` runs `node --import tsx scripts/test-local.mjs`, which provisions an isolated temporary SQLite database and runs every test file in `src/tests/*.test.ts` sequentially. Always run tests through `npm test` rather than invoking a single test file directly.
- `npm run build` runs `vite build` to produce the production client bundle in `dist/`.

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

- All schema migrations live in `migrations/` (`0001_initial_foundation.sql` through `0012_brand_team_invites.sql`). Never edit an already-applied migration; add a new sequentially numbered file instead.
- `src/server/migrations.ts` dynamically loads `migrations/*.sql` in lexical order and exports `runSynchronousMigrations` (local Node.js SQLite) and `runAsyncMigrations` (Cloudflare Workers D1). See `docs/DEPLOYMENT_PREPARATION.md` for manual deployment steps.
