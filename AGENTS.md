# Agent Guidelines: RUN APPAREL Tech Pack Studio

## Standing Local Checks

Before considering any change complete, run all four checks and verify each exits with code `0`:

1. `bun run check:unused` (or `npm run check:unused`) — strict Knip dead-code check (`knip.json`). Fix reported unused files, dependencies, exports, or types rather than weakening `knip.json`.
2. `npm run lint` — TypeScript type check (`tsc --noEmit`).
3. `npm test` — unit and server test suite via `scripts/test-local.mjs`. Always run tests through `npm test` (it creates an isolated temporary database); never run a single test file directly.
4. `npm run build` — production Vite build (`vite build`).

## Repository Guardrails

- **Toolchain**: Node.js `>=24`, Bun `1.4.5` (`bun.lock` is the authoritative lockfile).
- **Migrations**: Never edit an already-applied migration in `migrations/`; always add the next numbered file.
- **Private data**: Never commit, upload, or delete `.data/`.
