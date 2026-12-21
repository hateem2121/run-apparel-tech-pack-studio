import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { migrateProjectSchema, type TechPackProject } from '../domain/schemas';
import { removeSqliteFile, workerExecArgv } from './autoBackupService';
import type { DevBackupWorkerData, DevBackupWorkerResult } from './devBackupWorker';
import { resolveStudioStorage } from './storagePaths';

export interface DevBackupAssetEntry {
  assetId: string;
  projectId: string;
  organizationId: string;
  fileName: string;
  sanitizedName: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hex: string;
  r2ObjectKey: string;
  objectExistsOnDisk: boolean;
  verifiedDiskSha256Hex: string | null;
  integrityMatch: boolean;
}

export interface SanitizedAccountSummary {
  id: string;
  email: string;
  displayName: string;
  role: string;
  organizationId: string;
  organizationName: string;
  status: string;
  createdAt: string;
  credentialsRedacted: true;
}

export interface SanitizedSqliteVerificationReport {
  verifiedAt: string;
  sanitizedSqlitePath: string;
  fileModeOctal: string;
  sqliteIntegrityCheck: string;
  nonRedactedPasswordHashesCount: number;
  nonRedactedPasswordSaltsCount: number;
  remainingSessionRowsCount: number;
  remainingInvitationRowsCount: number;
  remainingRecoveryTokenRowsCount: number;
  remainingDevEmailOutboxRowsCount: number;
  preservedProjectsCount: number;
  preservedRevisionsCount: number;
  preservedSubmissionsCount: number;
  isFullySanitized: boolean;
}

export interface DevBackupManifest {
  manifestFormat: 'run-apparel-dev-backup-v1';
  createdAt: string;
  sourceDatabasePath: string;
  sourceR2PreviewDir: string;
  /**
   * Raw `VACUUM INTO` SQLite snapshot path.
   * SECURITY CLASSIFICATION: SENSITIVE_FULL_SECURITY_BACKUP (chmod 0600 in 0700 directory).
   * Because SQLite `VACUUM INTO` copies the full logical database, this raw snapshot contains
   * user password hashes/salts, session token hashes, CSRF tokens, invitation/recovery token hashes,
   * and dev email outbox rows when present in the active database.
   */
  sqliteSnapshotPath: string;
  sqliteSnapshotSizeBytes: number;
  sqliteSnapshotSha256Hex: string;
  /**
   * Distinct, explicitly sanitized SQLite derivative database where all password hashes/salts,
   * session rows, invitation tokens, recovery tokens, and dev outbox messages have been scrubbed
   * and the database has been rebuilt via `VACUUM` so zero deleted pages remain in freelist space.
   */
  sanitizedSqliteDerivativePath: string;
  sanitizedSqliteDerivativeSizeBytes: number;
  sanitizedSqliteDerivativeSha256Hex: string;
  sanitizedSqliteVerification: SanitizedSqliteVerificationReport;
  journalMode: string;
  integrityCheck: string;
  counts: {
    projects: number;
    projectRevisions: number;
    submissions: number;
    projectAssets: number;
    auditEvents: number;
    usersRedacted: number;
    activeSessionsOmitted: number;
  };
  preservedProjectIds: string[];
  assetsManifest: DevBackupAssetEntry[];
  /**
   * Explicit truth table distinguishing the Raw `VACUUM INTO` Security Snapshot
   * from the Sanitized SQLite Derivative and Sanitized JSON Checkpoint Bundle (Prompt 05 §2).
   */
  rawSecuritySnapshotClassification: {
    classification: 'SENSITIVE_FULL_SECURITY_BACKUP';
    directoryModeOctal: '700';
    fileModeOctal: '600';
    exposedInPublicStaticAssets: false;
    accessibleToCustomersOrStaff: false;
    logicalCopyIncludesPasswordHashesAndSalts: true;
    logicalCopyIncludesSessionAndCsrfTokens: true;
    logicalCopyIncludesInvitationAndRecoveryHashes: true;
    logicalCopyIncludesDevEmailOutbox: true;
  };
  /**
   * Applies to both `sanitizedSqliteDerivativePath` and `latest-dev-checkpoint.json`.
   */
  securityRedactionPolicy: {
    appliesToArtifacts: ['sanitizedSqliteDerivative', 'sanitizedJsonCheckpointBundle'];
    rawSessionTokensIncluded: false;
    passwordHashesIncluded: false;
    passwordSaltsIncluded: false;
    bootstrapTokenIncluded: false;
    recoveryTokenHashesIncluded: false;
    invitationTokenHashesIncluded: false;
    devEmailOutboxIncluded: false;
  };
}

export interface SanitizedDevCheckpointBundle {
  manifest: DevBackupManifest;
  bundleSha256Hex: string;
  projects: Array<{
    id: string;
    organization_id: string;
    owner_user_id: string;
    style_code: string;
    style_name: string;
    category_id: string;
    lifecycle_state: string;
    folder: string;
    is_favorite: number;
    revision_number: number;
    created_at: string;
    updated_at: string;
    payload_json: string;
  }>;
  projectRevisions: Array<{
    id: string;
    project_id: string;
    organization_id: string;
    revision_number: number;
    revision_label: string;
    revision_notes: string;
    created_by_user_id: string;
    created_at: string;
    snapshot_json: string;
  }>;
  submissions: Array<{
    id: string;
    project_id: string;
    submitted_revision: number;
    submitted_by_user_id: string;
    submitted_by_name: string;
    submitted_at: string;
    customer_notes: string;
    review_status: string;
    immutable_payload_json: string;
    feedback_json: string;
  }>;
  redactedUsers: SanitizedAccountSummary[];
}

export interface IsolatedRestoreVerificationReport {
  verifiedAt: string;
  isolatedDbPath: string;
  sqliteIntegrityCheck: string;
  restoredProjectsCount: number;
  restoredRevisionsCount: number;
  restoredSubmissionsCount: number;
  starterProjectPreserved: boolean;
  starterProjectOwnerUnchanged: boolean;
  starterProjectSummary: {
    id: string;
    styleCode: string;
    styleName: string;
    organizationId: string;
    ownerUserId: string;
    revisionNumber: number;
    drawingsCount: number;
    pomsCount: number;
  } | null;
  cleanedUpIsolatedDb: boolean;
}

export interface DevBackupResult {
  manifest: DevBackupManifest;
  bundlePath: string;
  sqliteSnapshotPath: string;
  sanitizedSqliteDerivativePath: string;
  bundle: SanitizedDevCheckpointBundle;
}

/**
 * Produces a distinct, explicitly scrubbed SQLite derivative from a raw snapshot
 * and executes `VACUUM` so SQLite rewrites every page and purges deleted secrets from freelist space.
 */
export function buildSanitizedSqliteDerivative(rawSnapshotPath: string, sanitizedTargetPath: string): void {
  const tempWorkPath = `${sanitizedTargetPath}.work`;
  removeSqliteFile(tempWorkPath);
  removeSqliteFile(sanitizedTargetPath);
  fs.copyFileSync(rawSnapshotPath, tempWorkPath);
  try {
    fs.chmodSync(tempWorkPath, 0o600);
  } catch {
    // Ignore on non-POSIX filesystems
  }

  const scrubDb = new DatabaseSync(tempWorkPath);
  try {
    scrubDb.exec(`
      UPDATE users
         SET password_hash = 'REDACTED_SCRUBBED',
             password_salt = 'REDACTED_SCRUBBED';
      DELETE FROM sessions;
      DELETE FROM invitations;
      DELETE FROM password_recovery_tokens;
      DELETE FROM dev_email_outbox;
    `);

    // Also scrub any sensitive metadata fields in audit_events
    const auditRows = scrubDb.prepare('SELECT id, metadata_json FROM audit_events').all() as Array<{
      id: string;
      metadata_json: string;
    }>;
    const updateAuditStmt = scrubDb.prepare('UPDATE audit_events SET metadata_json = ? WHERE id = ?');
    for (const row of auditRows) {
      try {
        const parsed = JSON.parse(row.metadata_json || '{}') as Record<string, unknown>;
        const scrubbedMeta: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (/token|secret|password|hash|salt|cookie/i.test(k)) {
            scrubbedMeta[k] = '[REDACTED]';
          } else {
            scrubbedMeta[k] = v;
          }
        }
        updateAuditStmt.run(JSON.stringify(scrubbedMeta), row.id);
      } catch {
        updateAuditStmt.run('{}', row.id);
      }
    }

    // Rebuild the SQLite file cleanly via VACUUM INTO so zero deleted secret bytes survive in freelist pages
    const escapedFinal = sanitizedTargetPath.replace(/'/g, "''");
    scrubDb.exec(`VACUUM INTO '${escapedFinal}';`);
  } finally {
    scrubDb.close();
    removeSqliteFile(tempWorkPath);
  }

  try {
    fs.chmodSync(sanitizedTargetPath, 0o600);
  } catch {
    // Ignore on non-POSIX filesystems
  }
}

/**
 * Audits a sanitized SQLite derivative database to verify that zero password hashes,
 * password salts, session tokens, invitation tokens, recovery tokens, or dev outbox messages remain.
 */
export function verifySanitizedSqliteDerivativeFile(sanitizedSqlitePath: string): SanitizedSqliteVerificationReport {
  if (!fs.existsSync(sanitizedSqlitePath)) {
    throw new Error(`Sanitized SQLite derivative not found at ${sanitizedSqlitePath}`);
  }
  const stat = fs.statSync(sanitizedSqlitePath);
  const fileModeOctal = (stat.mode & 0o777).toString(8);

  const db = new DatabaseSync(sanitizedSqlitePath, { readOnly: true });
  try {
    const intRow = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    const sqliteIntegrityCheck = String(intRow?.integrity_check ?? 'unknown');

    const nonRedactedHashes = (
      db.prepare(`SELECT COUNT(*) as c FROM users WHERE password_hash != 'REDACTED_SCRUBBED'`).get() as { c: number }
    ).c;
    const nonRedactedSalts = (
      db.prepare(`SELECT COUNT(*) as c FROM users WHERE password_salt != 'REDACTED_SCRUBBED'`).get() as { c: number }
    ).c;
    const sessionsCount = (db.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number }).c;
    const invitationsCount = (db.prepare('SELECT COUNT(*) as c FROM invitations').get() as { c: number }).c;
    const recoveryCount = (db.prepare('SELECT COUNT(*) as c FROM password_recovery_tokens').get() as { c: number }).c;
    const outboxCount = (db.prepare('SELECT COUNT(*) as c FROM dev_email_outbox').get() as { c: number }).c;
    const projectsCount = (db.prepare('SELECT COUNT(*) as c FROM projects').get() as { c: number }).c;
    const revisionsCount = (db.prepare('SELECT COUNT(*) as c FROM project_revisions').get() as { c: number }).c;
    const submissionsCount = (db.prepare('SELECT COUNT(*) as c FROM submissions').get() as { c: number }).c;

    const isFullySanitized =
      sqliteIntegrityCheck === 'ok' &&
      nonRedactedHashes === 0 &&
      nonRedactedSalts === 0 &&
      sessionsCount === 0 &&
      invitationsCount === 0 &&
      recoveryCount === 0 &&
      outboxCount === 0;

    return {
      verifiedAt: new Date().toISOString(),
      sanitizedSqlitePath,
      fileModeOctal,
      sqliteIntegrityCheck,
      nonRedactedPasswordHashesCount: Number(nonRedactedHashes),
      nonRedactedPasswordSaltsCount: Number(nonRedactedSalts),
      remainingSessionRowsCount: Number(sessionsCount),
      remainingInvitationRowsCount: Number(invitationsCount),
      remainingRecoveryTokenRowsCount: Number(recoveryCount),
      remainingDevEmailOutboxRowsCount: Number(outboxCount),
      preservedProjectsCount: Number(projectsCount),
      preservedRevisionsCount: Number(revisionsCount),
      preservedSubmissionsCount: Number(submissionsCount),
      isFullySanitized,
    };
  } finally {
    db.close();
  }
}

export function inspectIsolatedRestoreDatabase(
  isolatedDbPath: string,
): Omit<IsolatedRestoreVerificationReport, 'verifiedAt' | 'isolatedDbPath' | 'cleanedUpIsolatedDb'> {
  let sqliteIntegrityCheck = 'failed';
  let restoredProjectsCount = 0;
  let restoredRevisionsCount = 0;
  let restoredSubmissionsCount = 0;
  let starterProjectPreserved = false;
  let starterProjectOwnerUnchanged = false;
  let starterProjectSummary: IsolatedRestoreVerificationReport['starterProjectSummary'] = null;

  const verifyDb = new DatabaseSync(isolatedDbPath);
  try {
    const intRow = verifyDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    sqliteIntegrityCheck = String(intRow?.integrity_check ?? 'unknown');

    const projRows = verifyDb
      .prepare('SELECT id, organization_id, owner_user_id, revision_number, payload_json FROM projects')
      .all() as Array<{
      id: string;
      organization_id: string;
      owner_user_id: string;
      revision_number: number;
      payload_json: string;
    }>;
    restoredProjectsCount = projRows.length;

    for (const r of projRows) {
      const parsed: TechPackProject = migrateProjectSchema(JSON.parse(r.payload_json));
      if (parsed.id === 'prj_dev_starter_01') {
        starterProjectPreserved = true;
        starterProjectOwnerUnchanged =
          parsed.organizationId === 'org_customer_alpha' && parsed.ownerUserId === 'usr_cust_alpha_01';
        starterProjectSummary = {
          id: parsed.id,
          styleCode: parsed.style.styleCode,
          styleName: parsed.style.styleName,
          organizationId: parsed.organizationId,
          ownerUserId: parsed.ownerUserId,
          revisionNumber: parsed.revisionNumber,
          drawingsCount: parsed.drawings.length,
          pomsCount: parsed.pointsOfMeasure.length,
        };
      }
    }

    const revCount = verifyDb.prepare('SELECT COUNT(*) as c FROM project_revisions').get() as { c: number };
    restoredRevisionsCount = Number(revCount?.c ?? 0);

    const subCount = verifyDb.prepare('SELECT COUNT(*) as c FROM submissions').get() as { c: number };
    restoredSubmissionsCount = Number(subCount?.c ?? 0);
  } finally {
    verifyDb.close();
  }

  return {
    sqliteIntegrityCheck,
    restoredProjectsCount,
    restoredRevisionsCount,
    restoredSubmissionsCount,
    starterProjectPreserved,
    starterProjectOwnerUnchanged,
    starterProjectSummary,
  };
}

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
    return new Promise((resolve, reject) => {
      const worker = new Worker(this.workerUrl, {
        workerData: data,
        execArgv: workerExecArgv(),
      });
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
      };

      worker.once('message', (result: DevBackupWorkerResult) => {
        if (result?.ok) {
          finish(() => resolve(result as T));
        } else {
          const err = new Error(result?.error?.message ?? 'Dev backup worker failed without a message');
          if (result?.error?.stack) err.stack = result.error.stack;
          finish(() => reject(err));
        }
      });

      worker.once('error', (error) => {
        finish(() => reject(error));
      });

      worker.once('exit', (code) => {
        if (settled) return;
        finish(() => reject(new Error(`Dev backup worker exited unexpectedly with code ${code}`)));
      });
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
    const baseBackupDir = this.checkpointDir;
    const rawSecurityDir = path.join(baseBackupDir, 'raw-security');
    const sanitizedDir = path.join(baseBackupDir, 'sanitized');

    for (const dir of [baseBackupDir, rawSecurityDir, sanitizedDir]) {
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
      try {
        await fs.promises.chmod(dir, 0o700);
      } catch {
        // Ignore on non-POSIX filesystems
      }
    }

    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestampSlug = new Date().toISOString().replace(/[:.]/g, '-');

    const sqliteSnapshotPath = path.join(rawSecurityDir, `techpack_raw_security_${safeLabel}_${timestampSlug}.sqlite`);
    const sanitizedSqliteDerivativePath = path.join(
      sanitizedDir,
      `techpack_sanitized_${safeLabel}_${timestampSlug}.sqlite`,
    );

    removeSqliteFile(sqliteSnapshotPath);
    removeSqliteFile(sanitizedSqliteDerivativePath);

    let journalMode = 'unknown';
    const sourceDb = new DatabaseSync(this.dbPath, { timeout: 5000 });
    try {
      const journalRow = sourceDb.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
      journalMode = String(journalRow?.journal_mode ?? 'unknown');
      await backup(sourceDb, sqliteSnapshotPath, { rate: 256 });
    } finally {
      sourceDb.close();
    }

    try {
      await fs.promises.chmod(sqliteSnapshotPath, 0o600);
    } catch {
      // Ignore on non-POSIX filesystems
    }

    try {
      const response = await this.runWorker<{ ok: true; task: 'backup'; result: DevBackupResult }>({
        task: 'backup',
        sourceDatabasePath: this.dbPath,
        sourceR2PreviewDir: this.r2PreviewDir,
        checkpointDir: this.checkpointDir,
        sqliteSnapshotPath,
        sanitizedSqliteDerivativePath,
        journalMode,
      });
      return response.result;
    } finally {
      removeSqliteFile(`${sanitizedSqliteDerivativePath}.work`);
    }
  }

  /**
   * Async version of `verifyIsolatedRestore` that offloads copying, `PRAGMA integrity_check`,
   * and `migrateProjectSchema` validation to a worker thread and cleans up temp files on exit.
   */
  async verifyIsolatedRestoreAsync(sqliteSnapshotPath: string): Promise<IsolatedRestoreVerificationReport> {
    try {
      await fs.promises.access(sqliteSnapshotPath);
    } catch {
      throw new Error(`SQLite snapshot not found at ${sqliteSnapshotPath}`);
    }

    await fs.promises.mkdir(this.checkpointDir, { recursive: true, mode: 0o700 });
    const isolatedDbPath = path.join(
      this.checkpointDir,
      `isolated_verify_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.sqlite`,
    );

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
    fs.mkdirSync(this.checkpointDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(this.checkpointDir, 0o700);
    } catch {
      // Ignore chmod error if filesystem does not support POSIX mode bits
    }

    const baseBackupDir = this.checkpointDir;
    const rawSecurityDir = path.join(baseBackupDir, 'raw-security');
    const sanitizedDir = path.join(baseBackupDir, 'sanitized');

    for (const dir of [baseBackupDir, rawSecurityDir, sanitizedDir]) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      try {
        fs.chmodSync(dir, 0o700);
      } catch {
        // Ignore on non-POSIX filesystems
      }
    }

    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_');
    const timestampSlug = new Date().toISOString().replace(/[:.]/g, '-');

    const sqliteSnapshotPath = path.join(rawSecurityDir, `techpack_raw_security_${safeLabel}_${timestampSlug}.sqlite`);
    const sanitizedSqliteDerivativePath = path.join(
      sanitizedDir,
      `techpack_sanitized_${safeLabel}_${timestampSlug}.sqlite`,
    );

    for (const p of [sqliteSnapshotPath, sanitizedSqliteDerivativePath]) {
      if (fs.existsSync(p)) {
        fs.unlinkSync(p);
      }
    }

    const sourceDb = new DatabaseSync(this.dbPath);
    try {
      const journalRow = sourceDb.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
      const integrityRow = sourceDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;

      // 1. Flush WAL safely and create atomic consistent Raw Security Snapshot via VACUUM INTO
      sourceDb.exec('PRAGMA wal_checkpoint(PASSIVE);');
      const escapedRawTarget = sqliteSnapshotPath.replace(/'/g, "''");
      sourceDb.exec(`VACUUM INTO '${escapedRawTarget}';`);
      fs.chmodSync(sqliteSnapshotPath, 0o600);

      const snapshotBytes = fs.readFileSync(sqliteSnapshotPath);
      const sqliteSnapshotSha256Hex = crypto.createHash('sha256').update(snapshotBytes).digest('hex');

      // 2. Create the distinct, explicitly Sanitized SQLite Derivative and rebuild via VACUUM
      buildSanitizedSqliteDerivative(sqliteSnapshotPath, sanitizedSqliteDerivativePath);
      const sanitizedBytes = fs.readFileSync(sanitizedSqliteDerivativePath);
      const sanitizedSqliteDerivativeSha256Hex = crypto.createHash('sha256').update(sanitizedBytes).digest('hex');
      const sanitizedSqliteVerification = this.verifySanitizedSqliteDerivative(sanitizedSqliteDerivativePath);

      const projects = sourceDb
        .prepare(
          `SELECT id, organization_id, owner_user_id, style_code, style_name, category_id,
                  lifecycle_state, folder, is_favorite, revision_number, created_at, updated_at, payload_json
           FROM projects ORDER BY updated_at DESC`,
        )
        .all() as SanitizedDevCheckpointBundle['projects'];

      const projectRevisions = sourceDb
        .prepare(
          `SELECT id, project_id, organization_id, revision_number, revision_label, revision_notes,
                  created_by_user_id, created_at, snapshot_json
           FROM project_revisions ORDER BY project_id ASC, revision_number ASC`,
        )
        .all() as SanitizedDevCheckpointBundle['projectRevisions'];

      const submissions = sourceDb
        .prepare(
          `SELECT id, project_id, submitted_revision, submitted_by_user_id, submitted_by_name,
                  submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
           FROM submissions ORDER BY submitted_at DESC`,
        )
        .all() as SanitizedDevCheckpointBundle['submissions'];

      const rawAssets = sourceDb
        .prepare(
          `SELECT id, project_id, organization_id, file_name, sanitized_name, mime_type,
                  size_bytes, sha256_hex, r2_object_key
           FROM project_assets WHERE deleted_at IS NULL ORDER BY created_at DESC`,
        )
        .all() as Array<{
        id: string;
        project_id: string;
        organization_id: string;
        file_name: string;
        sanitized_name: string;
        mime_type: string;
        size_bytes: number;
        sha256_hex: string;
        r2_object_key: string;
      }>;

      const assetsManifest: DevBackupAssetEntry[] = rawAssets.map((a) => {
        const diskPath = path.join(this.r2PreviewDir, 'objects', a.r2_object_key);
        let objectExistsOnDisk = false;
        let verifiedDiskSha256Hex: string | null = null;
        if (fs.existsSync(diskPath)) {
          objectExistsOnDisk = true;
          const buf = fs.readFileSync(diskPath);
          verifiedDiskSha256Hex = crypto.createHash('sha256').update(buf).digest('hex');
        }
        return {
          assetId: a.id,
          projectId: a.project_id,
          organizationId: a.organization_id,
          fileName: a.file_name,
          sanitizedName: a.sanitized_name,
          mimeType: a.mime_type,
          sizeBytes: a.size_bytes,
          sha256Hex: a.sha256_hex,
          r2ObjectKey: a.r2_object_key,
          objectExistsOnDisk,
          verifiedDiskSha256Hex,
          integrityMatch: objectExistsOnDisk && verifiedDiskSha256Hex === a.sha256_hex,
        };
      });

      const auditCountRow = sourceDb.prepare('SELECT COUNT(*) as c FROM audit_events').get() as { c: number };

      const sessionsCountRow = sourceDb.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number };

      const rawUsers = sourceDb
        .prepare(
          `SELECT id, email, display_name, role, organization_id, organization_name, status, created_at
           FROM users ORDER BY created_at ASC`,
        )
        .all() as Array<{
        id: string;
        email: string;
        display_name: string;
        role: string;
        organization_id: string;
        organization_name: string;
        status: string;
        created_at: string;
      }>;

      const redactedUsers: SanitizedAccountSummary[] = rawUsers.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.display_name,
        role: u.role,
        organizationId: u.organization_id,
        organizationName: u.organization_name,
        status: u.status,
        createdAt: u.created_at,
        credentialsRedacted: true,
      }));

      const manifest: DevBackupManifest = {
        manifestFormat: 'run-apparel-dev-backup-v1',
        createdAt: new Date().toISOString(),
        sourceDatabasePath: this.dbPath,
        sourceR2PreviewDir: this.r2PreviewDir,
        sqliteSnapshotPath,
        sqliteSnapshotSizeBytes: snapshotBytes.byteLength,
        sqliteSnapshotSha256Hex,
        sanitizedSqliteDerivativePath,
        sanitizedSqliteDerivativeSizeBytes: sanitizedBytes.byteLength,
        sanitizedSqliteDerivativeSha256Hex,
        sanitizedSqliteVerification,
        journalMode: String(journalRow?.journal_mode ?? 'unknown'),
        integrityCheck: String(integrityRow?.integrity_check ?? 'unknown'),
        counts: {
          projects: projects.length,
          projectRevisions: projectRevisions.length,
          submissions: submissions.length,
          projectAssets: assetsManifest.length,
          auditEvents: Number(auditCountRow?.c ?? 0),
          usersRedacted: redactedUsers.length,
          activeSessionsOmitted: Number(sessionsCountRow?.c ?? 0),
        },
        preservedProjectIds: projects.map((p) => p.id),
        assetsManifest,
        rawSecuritySnapshotClassification: {
          classification: 'SENSITIVE_FULL_SECURITY_BACKUP',
          directoryModeOctal: '700',
          fileModeOctal: '600',
          exposedInPublicStaticAssets: false,
          accessibleToCustomersOrStaff: false,
          logicalCopyIncludesPasswordHashesAndSalts: true,
          logicalCopyIncludesSessionAndCsrfTokens: true,
          logicalCopyIncludesInvitationAndRecoveryHashes: true,
          logicalCopyIncludesDevEmailOutbox: true,
        },
        securityRedactionPolicy: {
          appliesToArtifacts: ['sanitizedSqliteDerivative', 'sanitizedJsonCheckpointBundle'],
          rawSessionTokensIncluded: false,
          passwordHashesIncluded: false,
          passwordSaltsIncluded: false,
          bootstrapTokenIncluded: false,
          recoveryTokenHashesIncluded: false,
          invitationTokenHashesIncluded: false,
          devEmailOutboxIncluded: false,
        },
      };

      const bundleWithoutHash = {
        manifest,
        projects,
        projectRevisions,
        submissions,
        redactedUsers,
      };
      const bundleSha256Hex = crypto
        .createHash('sha256')
        .update(JSON.stringify(bundleWithoutHash), 'utf8')
        .digest('hex');

      const bundle: SanitizedDevCheckpointBundle = {
        ...bundleWithoutHash,
        bundleSha256Hex,
      };

      const latestCheckpointPath = path.join(this.checkpointDir, 'latest-dev-checkpoint.json');
      fs.writeFileSync(latestCheckpointPath, JSON.stringify(bundle, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
      try {
        fs.chmodSync(latestCheckpointPath, 0o600);
      } catch {
        // Ignore on non-POSIX
      }

      return {
        manifest,
        bundlePath: latestCheckpointPath,
        sqliteSnapshotPath,
        sanitizedSqliteDerivativePath,
        bundle,
      };
    } finally {
      sourceDb.close();
    }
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
    if (!fs.existsSync(sqliteSnapshotPath)) {
      throw new Error(`SQLite snapshot not found at ${sqliteSnapshotPath}`);
    }

    const isolatedDbPath = path.join(
      this.checkpointDir,
      `isolated_verify_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.sqlite`,
    );
    fs.mkdirSync(this.checkpointDir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(sqliteSnapshotPath, isolatedDbPath, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(isolatedDbPath, 0o600);

    let inspection: ReturnType<typeof inspectIsolatedRestoreDatabase>;
    try {
      inspection = inspectIsolatedRestoreDatabase(isolatedDbPath);
    } finally {
      removeSqliteFile(isolatedDbPath);
    }

    const cleanedUpIsolatedDb = !fs.existsSync(isolatedDbPath);

    return {
      verifiedAt: new Date().toISOString(),
      isolatedDbPath,
      ...inspection,
      cleanedUpIsolatedDb,
    };
  }
}

export const devBackupRecoveryService = new DevelopmentBackupRecoveryService();
