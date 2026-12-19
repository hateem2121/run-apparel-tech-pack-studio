# Repository Guidelines for Agents and Contributors

This file documents the runtime requirements and local verification commands that match the GitHub Actions CI workflow (`.github/workflows/ci.yml`).

## Required Runtimes

- **Node.js 24+** (`engines.node: ">=24"` in `package.json`, required for built-in `node:sqlite` imports in server modules)
- **Bun 1.4.5** (`packageManager: "bun@1.4.5"` in `package.json`)

## Local Verification Commands

Install dependencies with the committed lockfile:

```bash
bun install --frozen-lockfile
```

Run the same three checks enforced by CI before pushing or opening a pull request:

```bash
bun run lint   # TypeScript typecheck (tsc --noEmit)
bun run test   # Test suite via scripts/test-local.mjs (isolated SQLite DB, all 48 test files)
bun run build  # Production bundle (vite build)
```

### Important Testing Note

Always run tests through `bun run test` (which invokes `node --import tsx scripts/test-local.mjs`). As noted in `CLAUDE.md`, `scripts/test-local.mjs` provisions an isolated temporary SQLite database and runs all `src/tests/*.test.ts` files sequentially—never run individual test files directly against the working database.

## CI Parity

- `.github/workflows/ci.yml` runs `lint`, `test`, and `build` as parallel jobs on every pull request and push to `main`.
- Browser E2E tests (`test:e2e`, `test:e2e:fast`) require Playwright browser binaries and are intentionally excluded from the core CI workflow.
