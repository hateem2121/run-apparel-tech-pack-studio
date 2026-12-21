import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrateProjectSchema, type TechPackProject } from '../domain/schemas';
import {
  chmodBestEffortAsync,
  chmodBestEffortSync,
  pathExists,
  removeSqliteFile,
  sha256FileStream,
  sha256FileSync,
} from './backupWorkerUtils';

interface DevBackupAssetEntry {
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

interface SanitizedAccountSummary {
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

interface DevBackupManifest {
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

interface SanitizedDevCheckpointBundle {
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

export interface DevBackupPaths {
  baseBackupDir: string;
  rawSecurityDir: string;
  sanitizedDir: string;
  sqliteSnapshotPath: string;
  sanitizedSqliteDerivativePath: string;
}

export interface DevBackupCoreInput {
  sourceDatabasePath: string;
  sourceR2PreviewDir: string;
  checkpointDir: string;
  sqliteSnapshotPath: string;
  sanitizedSqliteDerivativePath: string;
  journalMode: string;
}

type RawAssetRow = {
  id: string;
  project_id: string;
  organization_id: string;
  file_name: string;
  sanitized_name: string;
  mime_type: string;
  size_bytes: number;
  sha256_hex: string;
  r2_object_key: string;
};

type RawUserRow = {
  id: string;
  email: string;
  display_name: string;
  role: string;
  organization_id: string;
  organization_name: string;
  status: string;
  created_at: string;
};

interface ExtractedSnapshotData {
  integrityCheck: string;
  projects: SanitizedDevCheckpointBundle['projects'];
  projectRevisions: SanitizedDevCheckpointBundle['projectRevisions'];
  submissions: SanitizedDevCheckpointBundle['submissions'];
  rawAssets: RawAssetRow[];
  auditEventsCount: number;
  activeSessionsOmitted: number;
  rawUsers: RawUserRow[];
}

export interface SyncBackupIoStrategy {
  statAndHashFile(filePath: string): { sizeBytes: number; sha256Hex: string };
  hashFileIfExists(filePath: string): { exists: boolean; sha256Hex: string | null };
  writeCheckpointAtomically(checkpointDir: string, content: string): string;
}

export interface AsyncBackupIoStrategy {
  statAndHashFile(filePath: string): Promise<{ sizeBytes: number; sha256Hex: string }>;
  hashFileIfExists(filePath: string): Promise<{ exists: boolean; sha256Hex: string | null }>;
  writeCheckpointAtomically(checkpointDir: string, content: string): Promise<string>;
}

export function buildDevBackupPaths(checkpointDir: string, label: string, now: Date = new Date()): DevBackupPaths {
  const baseBackupDir = checkpointDir;
  const rawSecurityDir = path.join(baseBackupDir, 'raw-security');
  const sanitizedDir = path.join(baseBackupDir, 'sanitized');
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_');
  const timestampSlug = now.toISOString().replace(/[:.]/g, '-');

  return {
    baseBackupDir,
    rawSecurityDir,
    sanitizedDir,
    sqliteSnapshotPath: path.join(rawSecurityDir, `techpack_raw_security_${safeLabel}_${timestampSlug}.sqlite`),
    sanitizedSqliteDerivativePath: path.join(sanitizedDir, `techpack_sanitized_${safeLabel}_${timestampSlug}.sqlite`),
  };
}

export function ensureDevBackupDirectoriesSync(paths: DevBackupPaths): void {
  for (const dir of [paths.baseBackupDir, paths.rawSecurityDir, paths.sanitizedDir]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodBestEffortSync(dir, 0o700);
  }
}

export async function ensureDevBackupDirectoriesAsync(paths: DevBackupPaths): Promise<void> {
  for (const dir of [paths.baseBackupDir, paths.rawSecurityDir, paths.sanitizedDir]) {
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    await chmodBestEffortAsync(dir, 0o700);
  }
}

export function buildIsolatedRestoreDbPath(checkpointDir: string): string {
  return path.join(checkpointDir, `isolated_verify_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.sqlite`);
}

function buildCheckpointFilePaths(checkpointDir: string): {
  latestCheckpointPath: string;
  tempCheckpointPath: string;
} {
  return {
    latestCheckpointPath: path.join(checkpointDir, 'latest-dev-checkpoint.json'),
    tempCheckpointPath: path.join(
      checkpointDir,
      `.latest-dev-checkpoint.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`,
    ),
  };
}

const defaultSyncBackupIoStrategy: SyncBackupIoStrategy = {
  statAndHashFile(filePath: string): { sizeBytes: number; sha256Hex: string } {
    const stat = fs.statSync(filePath);
    return { sizeBytes: stat.size, sha256Hex: sha256FileSync(filePath) };
  },
  hashFileIfExists(filePath: string): { exists: boolean; sha256Hex: string | null } {
    if (!fs.existsSync(filePath)) {
      return { exists: false, sha256Hex: null };
    }
    return { exists: true, sha256Hex: sha256FileSync(filePath) };
  },
  writeCheckpointAtomically(checkpointDir: string, content: string): string {
    const { latestCheckpointPath, tempCheckpointPath } = buildCheckpointFilePaths(checkpointDir);
    try {
      fs.writeFileSync(tempCheckpointPath, content, { encoding: 'utf8', mode: 0o600 });
      chmodBestEffortSync(tempCheckpointPath, 0o600);
      fs.renameSync(tempCheckpointPath, latestCheckpointPath);
      return latestCheckpointPath;
    } catch (error) {
      try {
        fs.rmSync(tempCheckpointPath, { force: true });
      } catch {
        // Ignore cleanup failure when propagating original error
      }
      throw error;
    }
  },
};

const defaultAsyncBackupIoStrategy: AsyncBackupIoStrategy = {
  async statAndHashFile(filePath: string): Promise<{ sizeBytes: number; sha256Hex: string }> {
    const [stat, sha256Hex] = await Promise.all([fs.promises.stat(filePath), sha256FileStream(filePath)]);
    return { sizeBytes: stat.size, sha256Hex };
  },
  async hashFileIfExists(filePath: string): Promise<{ exists: boolean; sha256Hex: string | null }> {
    if (!(await pathExists(filePath))) {
      return { exists: false, sha256Hex: null };
    }
    return { exists: true, sha256Hex: await sha256FileStream(filePath) };
  },
  async writeCheckpointAtomically(checkpointDir: string, content: string): Promise<string> {
    const { latestCheckpointPath, tempCheckpointPath } = buildCheckpointFilePaths(checkpointDir);
    try {
      await fs.promises.writeFile(tempCheckpointPath, content, { encoding: 'utf8', mode: 0o600 });
      await chmodBestEffortAsync(tempCheckpointPath, 0o600);
      await fs.promises.rename(tempCheckpointPath, latestCheckpointPath);
      return latestCheckpointPath;
    } catch (error) {
      await fs.promises.rm(tempCheckpointPath, { force: true }).catch(() => undefined);
      throw error;
    }
  },
};

/**
 * Produces a distinct, explicitly scrubbed SQLite derivative from a raw snapshot
 * and executes `VACUUM` so SQLite rewrites every page and purges deleted secrets from freelist space.
 */
function buildSanitizedSqliteDerivative(rawSnapshotPath: string, sanitizedTargetPath: string): void {
  const tempWorkPath = `${sanitizedTargetPath}.work`;
  removeSqliteFile(tempWorkPath);
  removeSqliteFile(sanitizedTargetPath);
  fs.copyFileSync(rawSnapshotPath, tempWorkPath);
  chmodBestEffortSync(tempWorkPath, 0o600);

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

  chmodBestEffortSync(sanitizedTargetPath, 0o600);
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

function extractSnapshotData(sqliteSnapshotPath: string): ExtractedSnapshotData {
  const snapshotDb = new DatabaseSync(sqliteSnapshotPath, { readOnly: true });
  try {
    const integrityRow = snapshotDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    const integrityCheck = String(integrityRow?.integrity_check ?? 'unknown');

    const projects = snapshotDb
      .prepare(
        `SELECT id, organization_id, owner_user_id, style_code, style_name, category_id,
                lifecycle_state, folder, is_favorite, revision_number, created_at, updated_at, payload_json
         FROM projects ORDER BY updated_at DESC`,
      )
      .all() as SanitizedDevCheckpointBundle['projects'];

    const projectRevisions = snapshotDb
      .prepare(
        `SELECT id, project_id, organization_id, revision_number, revision_label, revision_notes,
                created_by_user_id, created_at, snapshot_json
         FROM project_revisions ORDER BY project_id ASC, revision_number ASC`,
      )
      .all() as SanitizedDevCheckpointBundle['projectRevisions'];

    const submissions = snapshotDb
      .prepare(
        `SELECT id, project_id, submitted_revision, submitted_by_user_id, submitted_by_name,
                submitted_at, customer_notes, review_status, immutable_payload_json, feedback_json
         FROM submissions ORDER BY submitted_at DESC`,
      )
      .all() as SanitizedDevCheckpointBundle['submissions'];

    const rawAssets = snapshotDb
      .prepare(
        `SELECT id, project_id, organization_id, file_name, sanitized_name, mime_type,
                size_bytes, sha256_hex, r2_object_key
         FROM project_assets WHERE deleted_at IS NULL ORDER BY created_at DESC`,
      )
      .all() as RawAssetRow[];

    const auditCountRow = snapshotDb.prepare('SELECT COUNT(*) as c FROM audit_events').get() as { c: number };
    const auditEventsCount = Number(auditCountRow?.c ?? 0);

    const sessionsCountRow = snapshotDb.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number };
    const activeSessionsOmitted = Number(sessionsCountRow?.c ?? 0);

    const rawUsers = snapshotDb
      .prepare(
        `SELECT id, email, display_name, role, organization_id, organization_name, status, created_at
         FROM users ORDER BY created_at ASC`,
      )
      .all() as RawUserRow[];

    return {
      integrityCheck,
      projects,
      projectRevisions,
      submissions,
      rawAssets,
      auditEventsCount,
      activeSessionsOmitted,
      rawUsers,
    };
  } finally {
    snapshotDb.close();
  }
}

function buildAssetManifestEntry(
  asset: RawAssetRow,
  objectExistsOnDisk: boolean,
  verifiedDiskSha256Hex: string | null,
): DevBackupAssetEntry {
  return {
    assetId: asset.id,
    projectId: asset.project_id,
    organizationId: asset.organization_id,
    fileName: asset.file_name,
    sanitizedName: asset.sanitized_name,
    mimeType: asset.mime_type,
    sizeBytes: asset.size_bytes,
    sha256Hex: asset.sha256_hex,
    r2ObjectKey: asset.r2_object_key,
    objectExistsOnDisk,
    verifiedDiskSha256Hex,
    integrityMatch: objectExistsOnDisk && verifiedDiskSha256Hex === asset.sha256_hex,
  };
}

function redactUsers(rawUsers: readonly RawUserRow[]): SanitizedAccountSummary[] {
  return rawUsers.map((u) => ({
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
}

function assembleCheckpointBundle(params: {
  input: DevBackupCoreInput;
  extracted: ExtractedSnapshotData;
  sanitizedSqliteVerification: SanitizedSqliteVerificationReport;
  snapshotDigest: { sizeBytes: number; sha256Hex: string };
  sanitizedDigest: { sizeBytes: number; sha256Hex: string };
  assetsManifest: DevBackupAssetEntry[];
}): SanitizedDevCheckpointBundle {
  const { input, extracted, sanitizedSqliteVerification, snapshotDigest, sanitizedDigest, assetsManifest } = params;
  const redactedUsers = redactUsers(extracted.rawUsers);

  const manifest: DevBackupManifest = {
    manifestFormat: 'run-apparel-dev-backup-v1',
    createdAt: new Date().toISOString(),
    sourceDatabasePath: input.sourceDatabasePath,
    sourceR2PreviewDir: input.sourceR2PreviewDir,
    sqliteSnapshotPath: input.sqliteSnapshotPath,
    sqliteSnapshotSizeBytes: snapshotDigest.sizeBytes,
    sqliteSnapshotSha256Hex: snapshotDigest.sha256Hex,
    sanitizedSqliteDerivativePath: input.sanitizedSqliteDerivativePath,
    sanitizedSqliteDerivativeSizeBytes: sanitizedDigest.sizeBytes,
    sanitizedSqliteDerivativeSha256Hex: sanitizedDigest.sha256Hex,
    sanitizedSqliteVerification,
    journalMode: input.journalMode,
    integrityCheck: extracted.integrityCheck,
    counts: {
      projects: extracted.projects.length,
      projectRevisions: extracted.projectRevisions.length,
      submissions: extracted.submissions.length,
      projectAssets: assetsManifest.length,
      auditEvents: extracted.auditEventsCount,
      usersRedacted: redactedUsers.length,
      activeSessionsOmitted: extracted.activeSessionsOmitted,
    },
    preservedProjectIds: extracted.projects.map((p) => p.id),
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
    projects: extracted.projects,
    projectRevisions: extracted.projectRevisions,
    submissions: extracted.submissions,
    redactedUsers,
  };
  const bundleSha256Hex = crypto.createHash('sha256').update(JSON.stringify(bundleWithoutHash), 'utf8').digest('hex');

  return {
    ...bundleWithoutHash,
    bundleSha256Hex,
  };
}

function prepareSnapshotAndDerivative(input: DevBackupCoreInput): {
  extracted: ExtractedSnapshotData;
  sanitizedSqliteVerification: SanitizedSqliteVerificationReport;
} {
  const extracted = extractSnapshotData(input.sqliteSnapshotPath);
  buildSanitizedSqliteDerivative(input.sqliteSnapshotPath, input.sanitizedSqliteDerivativePath);
  const sanitizedSqliteVerification = verifySanitizedSqliteDerivativeFile(input.sanitizedSqliteDerivativePath);
  return { extracted, sanitizedSqliteVerification };
}

export function finalizeDevBackupSync(
  input: DevBackupCoreInput,
  io: SyncBackupIoStrategy = defaultSyncBackupIoStrategy,
): DevBackupResult {
  const { extracted, sanitizedSqliteVerification } = prepareSnapshotAndDerivative(input);

  const snapshotDigest = io.statAndHashFile(input.sqliteSnapshotPath);
  const sanitizedDigest = io.statAndHashFile(input.sanitizedSqliteDerivativePath);
  const assetsManifest = extracted.rawAssets.map((asset) => {
    const diskPath = path.join(input.sourceR2PreviewDir, 'objects', asset.r2_object_key);
    const { exists, sha256Hex } = io.hashFileIfExists(diskPath);
    return buildAssetManifestEntry(asset, exists, sha256Hex);
  });

  const bundle = assembleCheckpointBundle({
    input,
    extracted,
    sanitizedSqliteVerification,
    snapshotDigest,
    sanitizedDigest,
    assetsManifest,
  });

  const bundlePath = io.writeCheckpointAtomically(input.checkpointDir, JSON.stringify(bundle, null, 2));
  return {
    manifest: bundle.manifest,
    bundlePath,
    sqliteSnapshotPath: input.sqliteSnapshotPath,
    sanitizedSqliteDerivativePath: input.sanitizedSqliteDerivativePath,
    bundle,
  };
}

export async function finalizeDevBackupAsync(
  input: DevBackupCoreInput,
  io: AsyncBackupIoStrategy = defaultAsyncBackupIoStrategy,
): Promise<DevBackupResult> {
  const { extracted, sanitizedSqliteVerification } = prepareSnapshotAndDerivative(input);

  const [snapshotDigest, sanitizedDigest] = await Promise.all([
    io.statAndHashFile(input.sqliteSnapshotPath),
    io.statAndHashFile(input.sanitizedSqliteDerivativePath),
  ]);

  const assetsManifest: DevBackupAssetEntry[] = [];
  for (const asset of extracted.rawAssets) {
    const diskPath = path.join(input.sourceR2PreviewDir, 'objects', asset.r2_object_key);
    const { exists, sha256Hex } = await io.hashFileIfExists(diskPath);
    assetsManifest.push(buildAssetManifestEntry(asset, exists, sha256Hex));
  }

  const bundle = assembleCheckpointBundle({
    input,
    extracted,
    sanitizedSqliteVerification,
    snapshotDigest,
    sanitizedDigest,
    assetsManifest,
  });

  const bundlePath = await io.writeCheckpointAtomically(input.checkpointDir, JSON.stringify(bundle, null, 2));
  return {
    manifest: bundle.manifest,
    bundlePath,
    sqliteSnapshotPath: input.sqliteSnapshotPath,
    sanitizedSqliteDerivativePath: input.sanitizedSqliteDerivativePath,
    bundle,
  };
}

type IsolatedRestoreInspection = Omit<
  IsolatedRestoreVerificationReport,
  'verifiedAt' | 'isolatedDbPath' | 'cleanedUpIsolatedDb'
>;

function inspectIsolatedRestoreDatabase(isolatedDbPath: string): IsolatedRestoreInspection {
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

function assembleIsolatedRestoreReport(
  isolatedDbPath: string,
  inspection: IsolatedRestoreInspection,
  cleanedUpIsolatedDb: boolean,
): IsolatedRestoreVerificationReport {
  return {
    verifiedAt: new Date().toISOString(),
    isolatedDbPath,
    ...inspection,
    cleanedUpIsolatedDb,
  };
}

export function verifyIsolatedRestoreSync(
  sqliteSnapshotPath: string,
  checkpointDir: string,
  isolatedDbPath: string = buildIsolatedRestoreDbPath(checkpointDir),
): IsolatedRestoreVerificationReport {
  if (!fs.existsSync(sqliteSnapshotPath)) {
    throw new Error(`SQLite snapshot not found at ${sqliteSnapshotPath}`);
  }

  fs.mkdirSync(checkpointDir, { recursive: true, mode: 0o700 });
  fs.copyFileSync(sqliteSnapshotPath, isolatedDbPath, fs.constants.COPYFILE_EXCL);
  chmodBestEffortSync(isolatedDbPath, 0o600);

  let inspection: IsolatedRestoreInspection;
  try {
    inspection = inspectIsolatedRestoreDatabase(isolatedDbPath);
  } finally {
    removeSqliteFile(isolatedDbPath);
  }

  return assembleIsolatedRestoreReport(isolatedDbPath, inspection, !fs.existsSync(isolatedDbPath));
}

export async function verifyIsolatedRestoreAsyncTask(
  sqliteSnapshotPath: string,
  checkpointDir: string,
  isolatedDbPath: string,
): Promise<IsolatedRestoreVerificationReport> {
  if (!(await pathExists(sqliteSnapshotPath))) {
    throw new Error(`SQLite snapshot not found at ${sqliteSnapshotPath}`);
  }

  await fs.promises.mkdir(checkpointDir, { recursive: true, mode: 0o700 });
  await fs.promises.copyFile(sqliteSnapshotPath, isolatedDbPath, fs.constants.COPYFILE_EXCL);
  await chmodBestEffortAsync(isolatedDbPath, 0o600);

  let inspection: IsolatedRestoreInspection;
  try {
    inspection = inspectIsolatedRestoreDatabase(isolatedDbPath);
  } finally {
    removeSqliteFile(isolatedDbPath);
  }

  return assembleIsolatedRestoreReport(isolatedDbPath, inspection, !(await pathExists(isolatedDbPath)));
}
