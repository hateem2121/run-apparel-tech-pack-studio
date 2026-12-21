import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { removeSqliteFile } from './autoBackupService';
import {
  buildSanitizedSqliteDerivative,
  type DevBackupAssetEntry,
  type DevBackupManifest,
  type DevBackupResult,
  type IsolatedRestoreVerificationReport,
  inspectIsolatedRestoreDatabase,
  type SanitizedAccountSummary,
  type SanitizedDevCheckpointBundle,
  verifySanitizedSqliteDerivativeFile,
} from './devBackupService';

export interface DevBackupWorkerBackupData {
  task: 'backup';
  sourceDatabasePath: string;
  sourceR2PreviewDir: string;
  checkpointDir: string;
  sqliteSnapshotPath: string;
  sanitizedSqliteDerivativePath: string;
  journalMode: string;
}

export interface DevBackupWorkerVerifyRestoreData {
  task: 'verifyRestore';
  sqliteSnapshotPath: string;
  checkpointDir: string;
  isolatedDbPath: string;
}

export type DevBackupWorkerData = DevBackupWorkerBackupData | DevBackupWorkerVerifyRestoreData;

export type DevBackupWorkerResult =
  | { ok: true; task: 'backup'; result: DevBackupResult }
  | { ok: true; task: 'verifyRestore'; report: IsolatedRestoreVerificationReport }
  | { ok: false; error: { message: string; stack?: string } };

async function sha256FileStream(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.promises.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function runBackupTask(data: DevBackupWorkerBackupData): Promise<DevBackupResult> {
  const {
    sourceDatabasePath,
    sourceR2PreviewDir,
    checkpointDir,
    sqliteSnapshotPath,
    sanitizedSqliteDerivativePath,
    journalMode,
  } = data;

  let integrityCheck = 'unknown';
  let projects: SanitizedDevCheckpointBundle['projects'] = [];
  let projectRevisions: SanitizedDevCheckpointBundle['projectRevisions'] = [];
  let submissions: SanitizedDevCheckpointBundle['submissions'] = [];
  let rawAssets: Array<{
    id: string;
    project_id: string;
    organization_id: string;
    file_name: string;
    sanitized_name: string;
    mime_type: string;
    size_bytes: number;
    sha256_hex: string;
    r2_object_key: string;
  }> = [];
  let auditEventsCount = 0;
  let activeSessionsOmitted = 0;
  let rawUsers: Array<{
    id: string;
    email: string;
    display_name: string;
    role: string;
    organization_id: string;
    organization_name: string;
    status: string;
    created_at: string;
  }> = [];

  const snapshotDb = new DatabaseSync(sqliteSnapshotPath, { readOnly: true });
  try {
    const integrityRow = snapshotDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    integrityCheck = String(integrityRow?.integrity_check ?? 'unknown');

    projects = snapshotDb
      .prepare(
        `SELECT id, organization_id, owner_user_id, style_code, style_name, category_id,
                lifecycle_state, folder, is_favorite, revision_number, created_at, updated_at, payload_json
         FROM projects ORDER BY updated_at DESC`,
      )
      .all() as SanitizedDevCheckpointBundle['projects'];

    projectRevisions = snapshotDb
      .prepare(
        `SELECT id, project_id, organization_id, revision_number, revision_label, revision_notes,
                created_by_user_id, created_at, snapshot_json
         FROM project_revisions ORDER BY project_id ASC, revision_number ASC`,
      )
      .all() as SanitizedDevCheckpointBundle['projectRevisions'];

    submissions = snapshotDb
      .prepare(
        `SELECT id, project_id, submitted_revision, submitted_by_user_id, submitted_by_name,
                submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
         FROM submissions ORDER BY submitted_at DESC`,
      )
      .all() as SanitizedDevCheckpointBundle['submissions'];

    rawAssets = snapshotDb
      .prepare(
        `SELECT id, project_id, organization_id, file_name, sanitized_name, mime_type,
                size_bytes, sha256_hex, r2_object_key
         FROM project_assets WHERE deleted_at IS NULL ORDER BY created_at DESC`,
      )
      .all() as typeof rawAssets;

    const auditCountRow = snapshotDb.prepare('SELECT COUNT(*) as c FROM audit_events').get() as { c: number };
    auditEventsCount = Number(auditCountRow?.c ?? 0);

    const sessionsCountRow = snapshotDb.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number };
    activeSessionsOmitted = Number(sessionsCountRow?.c ?? 0);

    rawUsers = snapshotDb
      .prepare(
        `SELECT id, email, display_name, role, organization_id, organization_name, status, created_at
         FROM users ORDER BY created_at ASC`,
      )
      .all() as typeof rawUsers;
  } finally {
    snapshotDb.close();
  }

  // Build and audit the sanitized SQLite derivative
  buildSanitizedSqliteDerivative(sqliteSnapshotPath, sanitizedSqliteDerivativePath);
  const sanitizedSqliteVerification = verifySanitizedSqliteDerivativeFile(sanitizedSqliteDerivativePath);

  const [snapshotStat, sqliteSnapshotSha256Hex, sanitizedStat, sanitizedSqliteDerivativeSha256Hex] = await Promise.all([
    fs.promises.stat(sqliteSnapshotPath),
    sha256FileStream(sqliteSnapshotPath),
    fs.promises.stat(sanitizedSqliteDerivativePath),
    sha256FileStream(sanitizedSqliteDerivativePath),
  ]);

  const assetsManifest: DevBackupAssetEntry[] = [];
  for (const a of rawAssets) {
    const diskPath = path.join(sourceR2PreviewDir, 'objects', a.r2_object_key);
    let objectExistsOnDisk = false;
    let verifiedDiskSha256Hex: string | null = null;
    if (await pathExists(diskPath)) {
      objectExistsOnDisk = true;
      verifiedDiskSha256Hex = await sha256FileStream(diskPath);
    }
    assetsManifest.push({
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
    });
  }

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
    sourceDatabasePath,
    sourceR2PreviewDir,
    sqliteSnapshotPath,
    sqliteSnapshotSizeBytes: snapshotStat.size,
    sqliteSnapshotSha256Hex,
    sanitizedSqliteDerivativePath,
    sanitizedSqliteDerivativeSizeBytes: sanitizedStat.size,
    sanitizedSqliteDerivativeSha256Hex,
    sanitizedSqliteVerification,
    journalMode,
    integrityCheck,
    counts: {
      projects: projects.length,
      projectRevisions: projectRevisions.length,
      submissions: submissions.length,
      projectAssets: assetsManifest.length,
      auditEvents: auditEventsCount,
      usersRedacted: redactedUsers.length,
      activeSessionsOmitted,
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
  const bundleSha256Hex = crypto.createHash('sha256').update(JSON.stringify(bundleWithoutHash), 'utf8').digest('hex');

  const bundle: SanitizedDevCheckpointBundle = {
    ...bundleWithoutHash,
    bundleSha256Hex,
  };

  const latestCheckpointPath = path.join(checkpointDir, 'latest-dev-checkpoint.json');
  const tempCheckpointPath = path.join(
    checkpointDir,
    `.latest-dev-checkpoint.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`,
  );
  try {
    await fs.promises.writeFile(tempCheckpointPath, JSON.stringify(bundle, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    try {
      await fs.promises.chmod(tempCheckpointPath, 0o600);
    } catch {
      // Ignore on non-POSIX filesystems
    }
    await fs.promises.rename(tempCheckpointPath, latestCheckpointPath);
  } catch (error) {
    await fs.promises.rm(tempCheckpointPath, { force: true }).catch(() => undefined);
    throw error;
  }

  return {
    manifest,
    bundlePath: latestCheckpointPath,
    sqliteSnapshotPath,
    sanitizedSqliteDerivativePath,
    bundle,
  };
}

async function runVerifyRestoreTask(
  data: DevBackupWorkerVerifyRestoreData,
): Promise<IsolatedRestoreVerificationReport> {
  const { sqliteSnapshotPath, checkpointDir, isolatedDbPath } = data;
  if (!(await pathExists(sqliteSnapshotPath))) {
    throw new Error(`SQLite snapshot not found at ${sqliteSnapshotPath}`);
  }

  await fs.promises.mkdir(checkpointDir, { recursive: true, mode: 0o700 });
  await fs.promises.copyFile(sqliteSnapshotPath, isolatedDbPath, fs.constants.COPYFILE_EXCL);
  try {
    await fs.promises.chmod(isolatedDbPath, 0o600);
  } catch {
    // Ignore on non-POSIX filesystems
  }

  let inspection: ReturnType<typeof inspectIsolatedRestoreDatabase>;
  try {
    inspection = inspectIsolatedRestoreDatabase(isolatedDbPath);
  } finally {
    removeSqliteFile(isolatedDbPath);
  }

  const cleanedUpIsolatedDb = !(await pathExists(isolatedDbPath));

  return {
    verifiedAt: new Date().toISOString(),
    isolatedDbPath,
    ...inspection,
    cleanedUpIsolatedDb,
  };
}

async function executeDevBackupWorkerTask(data: DevBackupWorkerData): Promise<DevBackupWorkerResult> {
  if (data.task === 'backup') {
    const result = await runBackupTask(data);
    return { ok: true, task: 'backup', result };
  }
  const report = await runVerifyRestoreTask(data);
  return { ok: true, task: 'verifyRestore', report };
}

if (parentPort && workerData) {
  const port = parentPort;
  executeDevBackupWorkerTask(workerData as DevBackupWorkerData)
    .then((message) => {
      port.postMessage(message);
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? error.stack : undefined;
      port.postMessage({ ok: false, error: { message, stack } } satisfies DevBackupWorkerResult);
    });
}
