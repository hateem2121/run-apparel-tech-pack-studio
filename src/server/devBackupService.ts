import fs from 'node:fs';
import { backup, DatabaseSync } from 'node:sqlite';
import {
  chmodBestEffortAsync,
  chmodBestEffortSync,
  pathExists,
  removeSqliteFile,
  runWorkerTask,
} from './backupWorkerUtils';
import {
  buildDevBackupPaths,
  buildIsolatedRestoreDbPath,
  type DevBackupResult,
  ensureDevBackupDirectoriesAsync,
  ensureDevBackupDirectoriesSync,
  finalizeDevBackupSync,
  type IsolatedRestoreVerificationReport,
  type SanitizedSqliteVerificationReport,
  verifyIsolatedRestoreSync,
  verifySanitizedSqliteDerivativeFile,
} from './devBackupCore';
import type { DevBackupWorkerData, DevBackupWorkerResult } from './devBackupWorker';
import { resolveStudioStorage } from './storagePaths';

/**
 * Non-Destructive Development Backup, Sanitized Derivative & Isolated Recovery Service
 * (Prompt 04 §1.2 & Prompt 05 §2).
 *
 * CRITICAL SECURITY & HONESTY NOTE (Prompt 05 §2):
 * 1. SQLite `VACUUM INTO` produces a full logical copy of the source database (`sqliteSnapshotPath`).
 *    When the source database contains user accounts, active sessions, invitations, recovery tokens,
 *    or dev outbox emails, the raw `VACUUM INTO` snapshot includes those tables. Therefore, raw
 *    snapshots are classified as `SENSITIVE_FULL_SECURITY_BACKUP`, stored in `/tmp/techpack-dev-backups/raw-security`
 *    with `0700` directory and `0600` file permissions, never placed in public static directories,
 *    and restricted strictly to Administrator operations.
 * 2. In addition to the raw security snapshot, this service creates a distinct, explicitly scrubbed
 *    and re-vacuumed **Sanitized SQLite Derivative** (`sanitizedSqliteDerivativePath`) and a
 *    **Sanitized JSON Checkpoint Bundle** (`latest-dev-checkpoint.json`) where all password hashes,
 *    salts, session tokens, CSRF secrets, invitation/recovery hashes, and dev outbox messages are
 *    cryptographically scrubbed and purged from SQLite freelist pages via a second `VACUUM`.
 * 3. All `/tmp` storage in hosted containers such as Cloud Run is ephemeral container storage and does
 *    not survive container cold starts or redeployments.
 */
export class DevelopmentBackupRecoveryService {
  private readonly checkpointDir: string;
  private readonly workerUrl: URL | string;
  private backupInFlight: Promise<DevBackupResult> | null = null;

  constructor(
    private readonly dbPath: string = resolveStudioStorage().database,
    private readonly r2PreviewDir: string = resolveStudioStorage().attachments,
    checkpointDir?: string,
    workerUrl?: URL | string,
  ) {
    this.checkpointDir = checkpointDir || resolveStudioStorage().backups;
    this.workerUrl =
      workerUrl ??
      (import.meta.url.endsWith('.ts')
        ? new URL('./devBackupWorker.ts', import.meta.url)
        : new URL('./devBackupWorker.js', import.meta.url));
  }

  private runWorker<T extends DevBackupWorkerResult & { ok: true }>(data: DevBackupWorkerData): Promise<T> {
    return runWorkerTask<DevBackupWorkerData, T>(this.workerUrl, data, {
      workerLabel: 'Dev backup worker',
    });
  }

  /**
   * Async version of `createConsistentDevelopmentBackup` that takes an online `node:sqlite` `backup()`
   * snapshot and offloads integrity checks, sanitization, streaming SHA-256 hashing, and atomic
   * checkpoint bundle writing to a dedicated worker thread.
   *
   * Concurrent calls on the same service instance are serialized so parallel admin requests cannot
   * race on `latest-dev-checkpoint.json`.
   */
  async createConsistentDevelopmentBackupAsync(label = 'milestone5-checkpoint'): Promise<DevBackupResult> {
    while (this.backupInFlight) {
      await this.backupInFlight.catch(() => undefined);
    }
    const job = this.executeConsistentDevelopmentBackupAsync(label);
    this.backupInFlight = job;
    try {
      return await job;
    } finally {
      if (this.backupInFlight === job) {
        this.backupInFlight = null;
      }
    }
  }

  private async executeConsistentDevelopmentBackupAsync(label: string): Promise<DevBackupResult> {
    const paths = buildDevBackupPaths(this.checkpointDir, label);
    await ensureDevBackupDirectoriesAsync(paths);

    removeSqliteFile(paths.sqliteSnapshotPath);
    removeSqliteFile(paths.sanitizedSqliteDerivativePath);

    let journalMode = 'unknown';
    const sourceDb = new DatabaseSync(this.dbPath, { timeout: 5000 });
    try {
      const journalRow = sourceDb.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
      journalMode = String(journalRow?.journal_mode ?? 'unknown');
      await backup(sourceDb, paths.sqliteSnapshotPath, { rate: 256 });
    } finally {
      sourceDb.close();
    }

    await chmodBestEffortAsync(paths.sqliteSnapshotPath, 0o600);

    try {
      const response = await this.runWorker<{ ok: true; task: 'backup'; result: DevBackupResult }>({
        task: 'backup',
        sourceDatabasePath: this.dbPath,
        sourceR2PreviewDir: this.r2PreviewDir,
        checkpointDir: this.checkpointDir,
        sqliteSnapshotPath: paths.sqliteSnapshotPath,
        sanitizedSqliteDerivativePath: paths.sanitizedSqliteDerivativePath,
        journalMode,
      });
      return response.result;
    } finally {
      removeSqliteFile(`${paths.sanitizedSqliteDerivativePath}.work`);
    }
  }

  /**
   * Async version of `verifyIsolatedRestore` that offloads copying, `PRAGMA integrity_check`,
   * and `migrateProjectSchema` validation to a worker thread and cleans up temp files on exit.
   */
  async verifyIsolatedRestoreAsync(sqliteSnapshotPath: string): Promise<IsolatedRestoreVerificationReport> {
    if (!(await pathExists(sqliteSnapshotPath))) {
      throw new Error(`SQLite snapshot not found at ${sqliteSnapshotPath}`);
    }

    await fs.promises.mkdir(this.checkpointDir, { recursive: true, mode: 0o700 });
    const isolatedDbPath = buildIsolatedRestoreDbPath(this.checkpointDir);

    try {
      const response = await this.runWorker<{
        ok: true;
        task: 'verifyRestore';
        report: IsolatedRestoreVerificationReport;
      }>({
        task: 'verifyRestore',
        sqliteSnapshotPath,
        checkpointDir: this.checkpointDir,
        isolatedDbPath,
      });
      return response.report;
    } finally {
      removeSqliteFile(isolatedDbPath);
    }
  }

  /**
   * Creates:
   * 1. A WAL-consistent Raw Security SQLite Snapshot (`VACUUM INTO`, mode `0600`),
   * 2. An explicitly scrubbed & re-vacuumed Sanitized SQLite Derivative (`sanitizedSqliteDerivativePath`, mode `0600`), and
   * 3. A Sanitized JSON Checkpoint Bundle (`latest-dev-checkpoint.json`, mode `0600`).
   */
  createConsistentDevelopmentBackup(label = 'milestone5-checkpoint'): DevBackupResult {
    const paths = buildDevBackupPaths(this.checkpointDir, label);
    ensureDevBackupDirectoriesSync(paths);

    removeSqliteFile(paths.sqliteSnapshotPath);
    removeSqliteFile(paths.sanitizedSqliteDerivativePath);

    let journalMode = 'unknown';
    const sourceDb = new DatabaseSync(this.dbPath);
    try {
      const journalRow = sourceDb.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
      journalMode = String(journalRow?.journal_mode ?? 'unknown');

      // 1. Flush WAL safely and create atomic consistent Raw Security Snapshot via VACUUM INTO
      sourceDb.exec('PRAGMA wal_checkpoint(PASSIVE);');
      const escapedRawTarget = paths.sqliteSnapshotPath.replace(/'/g, "''");
      sourceDb.exec(`VACUUM INTO '${escapedRawTarget}';`);
    } finally {
      sourceDb.close();
    }

    chmodBestEffortSync(paths.sqliteSnapshotPath, 0o600);

    return finalizeDevBackupSync({
      sourceDatabasePath: this.dbPath,
      sourceR2PreviewDir: this.r2PreviewDir,
      checkpointDir: this.checkpointDir,
      sqliteSnapshotPath: paths.sqliteSnapshotPath,
      sanitizedSqliteDerivativePath: paths.sanitizedSqliteDerivativePath,
      journalMode,
    });
  }

  /**
   * Audits a sanitized SQLite derivative database to verify that zero password hashes,
   * password salts, session tokens, invitation tokens, recovery tokens, or dev outbox messages remain.
   */
  verifySanitizedSqliteDerivative(sanitizedSqlitePath: string): SanitizedSqliteVerificationReport {
    return verifySanitizedSqliteDerivativeFile(sanitizedSqlitePath);
  }

  /**
   * Verifies restoration of a SQLite snapshot in an isolated temporary database file
   * without touching or overwriting the active development database (Prompt 04 §1.2).
   */
  verifyIsolatedRestore(sqliteSnapshotPath: string): IsolatedRestoreVerificationReport {
    return verifyIsolatedRestoreSync(sqliteSnapshotPath, this.checkpointDir);
  }
}

export const devBackupRecoveryService = new DevelopmentBackupRecoveryService();
