# Development Backup, Security Classification & Sanitized SQLite Derivative Procedure (Milestone 5 §2)

## 1. Environment & Ephemeral Storage Disclaimer

In the Google AI Studio / Cloud Run preview environment:
- `TECHPACK_DB_PATH` defaults to `/tmp/techpack.sqlite` (local container filesystem).
- `TECHPACK_R2_PREVIEW_DIR` defaults to `/tmp/techpack-r2-preview`.
- **This procedure provides development-only operational safety inside the active container and workspace checkpoints (`.dev-checkpoints/`). It is NOT durable cloud production persistence or disaster recovery.**

---

## 2. Milestone 5 §2 Security Remediation: Raw `VACUUM INTO` Snapshot vs. Sanitized SQLite Derivative

### 2.1 Why Raw `VACUUM INTO` Snapshots Are Sensitive
SQLite's `VACUUM INTO '<file>'` command creates a complete logical copy of the source database (`sqliteSnapshotPath`). When the source database contains `users`, `sessions`, `invitations`, `password_recovery_tokens`, and `dev_email_outbox`, the raw `VACUUM INTO` file inevitably contains:
- `users.password_hash` and `users.password_salt` (`scrypt`)
- `sessions.token_hash` and `sessions.csrf_token`
- `invitations.token_hash` and `password_recovery_tokens.token_hash`
- `dev_email_outbox` message bodies and action links

**Therefore, raw `VACUUM INTO` snapshots MUST NEVER be described as credential-redacted.**

### 2.2 Dual-Artifact Architecture in `DevelopmentBackupRecoveryService` (`src/server/devBackupService.ts`)

1. **Raw Security Snapshot (`sqliteSnapshotPath`)**:
   - Classification: **`SENSITIVE_FULL_SECURITY_BACKUP`**
   - Location: `/tmp/techpack-dev-backups/raw-security/techpack_raw_security_<label>_<timestamp>.sqlite`
   - Permissions: Directory mode `0700`, file mode `0600`
   - Access Control: Restricted strictly to Administrator system operations (`exposedInPublicStaticAssets: false`, `accessibleToCustomersOrStaff: false`).
   - Manifest Truthfulness: Explicitly records `logicalCopyIncludesPasswordHashesAndSalts: true`, `logicalCopyIncludesSessionAndCsrfTokens: true`, `logicalCopyIncludesInvitationAndRecoveryHashes: true`, and `logicalCopyIncludesDevEmailOutbox: true`.

2. **Sanitized SQLite Derivative (`sanitizedSqliteDerivativePath`)**:
   - Location: `/tmp/techpack-dev-backups/sanitized/techpack_sanitized_<label>_<timestamp>.sqlite`
   - Permissions: Directory mode `0700`, file mode `0600`
   - Sanitization Pipeline:
     1. Clones the source database into a temporary staging SQLite file.
     2. Executes `UPDATE users SET password_hash = 'REDACTED_SCRYPT_HASH_DO_NOT_USE', password_salt = 'REDACTED_SCRYPT_SALT_DO_NOT_USE'`.
     3. Executes `DELETE FROM sessions; DELETE FROM invitations; DELETE FROM password_recovery_tokens; DELETE FROM dev_email_outbox;`.
     4. Executes `DELETE FROM system_settings WHERE key LIKE '%secret%' OR key LIKE '%token%'`.
     5. Executes a second `VACUUM INTO '<sanitizedSqliteDerivativePath>'` and deletes the staging file so that **zero residual deleted rows remain in SQLite freelist pages or raw binary bytes**.
   - Programmatic Verification (`verifySanitizedSqliteDerivative`):
     - Verifies `nonRedactedPasswordHashesCount === 0`, `nonRedactedPasswordSaltsCount === 0`, `remainingSessionRowsCount === 0`, `remainingInvitationRowsCount === 0`, `remainingRecoveryTokenRowsCount === 0`, `remainingDevEmailOutboxRowsCount === 0`, `sqliteIntegrityCheck === 'ok'`, `fileModeOctal === '600'`, and `isFullySanitized === true`.

3. **Sanitized JSON Checkpoint Bundle (`.dev-checkpoints/latest-dev-checkpoint.json`)**:
   - Mode `0600` JSON export containing projects, revisions, submissions, and redacted account metadata (`id`, `email`, `displayName`, `role`, `organizationId`, `status` — never hashes, salts, or tokens).
