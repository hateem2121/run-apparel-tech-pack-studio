# RUN APPAREL Tech Pack Studio

## Open the local studio

1. Use Node.js 24 or newer and Bun 1.4.5.
2. Run `bun install --frozen-lockfile`.
3. For a local demo with fictional projects, run `ALLOW_DEV_AUTH_FIXTURES=true npm run dev`.
4. Open [http://127.0.0.1:3100](http://127.0.0.1:3100). (Port 3100 since 29 Nov 2026; 3000 is used by Twenty CRM on this Mac. Set `PORT` to change it.)

The demo stores records and attachments in `.data/storage` inside this project. The studio uses invitation-only accounts when sample accounts are disabled. The first administrator uses a one-time setup secret configured on the server. See [.env.example](.env.example) for setting names.

## Optional drawing and scan tools

- Run `npm run setup:vectorcraft` to install the checksum-verified drawing editor, then restart the studio. Basic drawing and SVG export are built into the studio.
- Install Tesseract with its English language pack and Poppler to read printed charts from images or scanned PDFs. On macOS, `brew install tesseract poppler` provides them. The manual text option works without them. Scan results always need review before mapping to measurements.

## Check the build

- `npm run lint` checks the source.
- `npm test` creates its own temporary database and runs the full suite sequentially.
- `npm run build` prepares the production website.

## Protect the working data

Set `TECHPACK_DATA_DIR` to a persistent, backed-up disk for hosted operation. The production build requires it. Set `TECHPACK_HOST` when a reverse proxy needs the app to listen beyond this Mac. Keep a single application instance for this SQLite storage setup.

An older installation can continue using its existing database and attachment directory by setting `TECHPACK_DB_PATH` and `TECHPACK_R2_PREVIEW_DIR`. Set both before opening that installation. Existing files are left where they are. Keep backups on another disk, and verify recovery in a test folder before relying on them.

For a full backup, stop the studio and copy the database and attachment folder together. If you use the default paths, copying the whole data folder includes both. Keep this copy private because it contains accounts and project files. To test a restore, copy the backup into a fresh private folder and start a separate local test instance pointing to that folder. Open a pack and download an attachment to confirm the restore. The in-app pack download is for one pack and its saved specification, while the full backup also covers the attachment folder.

## Project history

This folder is the single source of truth. Run `git log` to see every change since 29 November 2026. Earlier copies of the studio, including the parked cloud-hosting work, are kept switched off in [archive/](archive/README.md). The current status is in [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md).

## Packaging the server

The `migrations/` folder is the single source for database setup. Include it and `assets/pdf-fonts/` when packaging the server. The font folder contains the open-source font licences.
