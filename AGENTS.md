# Repository Guidelines (AGENTS.md)

## Pre-Commit Hooks & Setup

Git pre-commit hooks are managed by [Lefthook](https://github.com/evilmartians/lefthook) and configured in `lefthook.yml`.

- **Automatic installation**: Run `bun install`. The `prepare` script in `package.json` runs `lefthook install` (when `.git` is present) to automatically install `.git/hooks/pre-commit`.
- **What runs on every commit**:
  - `node scripts/check-staged-files.mjs` — blocks staged paths under `.data/` or `.env*` (except `.env.example`) and scans staged diffs for common secret patterns (such as private key headers and API tokens).
  - `bun run lint` (`tsc --noEmit`) — runs automatically whenever staged files match `*.{ts,tsx,mts,cts}` or `tsconfig.json`.
- **Never bypass hooks**: Do not pass `--no-verify` to `git commit` (or disable Lefthook locally) to skip pre-commit checks. Fix the underlying issue before committing.

## Private Data & Environment Files

- `.data/` holds the working database and attachments for real projects. Never commit, upload, or delete it.
- Never commit `.env*` files other than `.env.example`.

## Verification Commands

Run these checks before considering a change complete:

- `bunx lefthook run pre-commit` — run the configured pre-commit hooks manually against currently staged changes.
- `bun run lint` — run TypeScript typechecking (`tsc --noEmit`).
- `npm test` — run the full test suite (creates its own temporary database; always run tests through `npm test`, never a single test file alone).
- `npm run build` — build the production bundle with Vite.
