# Data Backup, Migration Safety & Recovery Guide (Milestone 3)

## 0. Automatic backups (gap list item 11, added 29 Nov 2026)

Hateem's choice (29 Nov 2026): back up while the studio runs, into a folder in Documents, keep 14, test-restore each one.

| What | How |
|---|---|
| When | When the studio starts, whenever 6 hours have passed since the last good backup (checked every 15 minutes against the wall clock, so time the Mac sleeps counts), and when it stops: Ctrl+C, a stop signal or closing its Terminal window. A second Ctrl+C skips the shutdown backup. |
| Where | `~/Documents/Tech Pack Studio Backups` for the main studio (default `.data/storage`). A studio started with `TECHPACK_DATA_DIR` or `TECHPACK_DB_PATH` (a test or throwaway run) uses `auto-backups` beside its database. `TECHPACK_AUTO_BACKUP_DIR` sets the folder; `TECHPACK_AUTO_BACKUP=off` switches it off. Tests (`NODE_ENV=test`) never back up. The start-up log prints the folder. |
| What is in one | A folder named `YYYY-MM-DD_HHMMSS_<start/scheduled/shutdown/manual>` with `techpack.sqlite` (SQLite online backup API, Node `sqlite.backup()`), `files/` (every attached file; unchanged files are hard links to the previous good backup) and `manifest.json` (fingerprints and the restore test). Folder `0700`, files `0600`. The copy holds password hashes and sessions, like the live database. |
| Restore test | Every backup is opened in a throwaway copy: SQLite integrity check, broken-link check, every pack and saved revision read with the studio's own schema, the copy opened by the studio's own code (migrations run) with the same pack count, and every copied file's fingerprint checked. Packs pointing to files the studio no longer had are listed as a warning. |
| Crash safety | A backup is built in a hidden `.in-progress-` folder and only gets its final name after the restore test passes (SQLite's VACUUM INTO page warns an interrupted copy can be incomplete). A failed one is renamed `..._FAILED` and the log line starts with `BACKUP FAILED`. Hidden leftovers are removed after a day. |
| Keeping | The newest 14 passing backups and the newest 5 failed ones. Only folders with the backup name pattern and a backup manifest are ever removed; other files in the folder are left alone. |
| Seeing them | `GET /api/v1/system/backups` (staff and admins). An admin can start one with `POST /api/v1/system/backups`. |

### Restoring a backup

1. Stop the studio (Ctrl+C in its Terminal window). The script refuses while the studio runs: it reads the `studio.lock` file the studio keeps beside its database (process id and port) and also checks port 3100 or `PORT`.
2. See what would happen: `node --import tsx scripts/restore-backup.mts "<backup folder>"`
3. Restore: add `--yes`. The restore test is run again first. The current database and files are moved to `before-restore-<time>` beside them, never deleted.
4. Start the studio as usual.

Checked 29 Nov 2026 on throwaway data: start and shutdown backups in the running studio (Ctrl+C, stop signal and closed-window signal all exit 0 with a passing shutdown backup), a dry run that changed nothing, a restore that moved the old data aside, the restored data opened by the studio, and a refused restore while the studio ran. Tests: `src/tests/auto_backup.test.ts`.

---


## 1. Ephemeral Preview Storage Disclosure
In Google AI Studio and Cloud Run preview environments, `TECHPACK_DB_PATH=/tmp/techpack.sqlite` and `TECHPACK_R2_PREVIEW_DIR=/tmp/techpack-r2-preview` reside on **ephemeral container filesystems**. Container restarts, redeployments, or scale-down events erase `/tmp/*`. Durable production persistence requires deploying against provisioned Cloudflare D1 and Cloudflare R2 bindings.

---

## 2. Pre-Migration SQLite Backup Procedure
Before applying schema migrations or structural updates to `/tmp/techpack.sqlite`, always execute a consistent WAL-checkpointed online backup via `NodeSqliteD1Driver.backupTo()` or CLI:

```bash
node -e '
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("/tmp/techpack.sqlite");
db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
db.exec("VACUUM INTO '\''/tmp/techpack.pre-m3-backup.sqlite'\'';");
db.close();
'
```

### Verified Milestone 3 Pre-Migration Backup
- **Source Database**: `/tmp/techpack.sqlite`
- **Backup File Created**: `/tmp/techpack.pre-m3-backup.sqlite`
- **Verified Preserved Project**: `prj_dev_starter_01` (`RUN-DEV-101 — AeroGrid Quarter-Zip Training Midlayer`) and all historical revisions and audit events.

---

## 3. Portable Checksummed Archive Export & Restore (`.runpack.json`)
In addition to SQLite database snapshots, every customer tenant can export and restore individual projects via portable `.runpack.json` archives:
- **Export (`GET /api/v1/projects/:id/backup`)**: Bundles the full `TechPackProject`, all `ProjectRevisionRecord` snapshots, and all `SubmissionSnapshotRecord` entries with a deterministic SHA-256 integrity digest (`checksumSha256Hex`).
- **Restore (`POST /api/v1/projects/import-backup`)**: Verifies the SHA-256 digest before importing the project into the authenticated customer's organization.
