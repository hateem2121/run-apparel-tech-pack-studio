import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import {
  AUTO_BACKUP_FORMAT,
  type AutoBackupManifest,
  type AutoBackupSummary,
  type BackupFileEntry,
  type BackupReason,
  createEmptyRestoreReport,
  finalizeRestoreReport,
  IN_PROGRESS_PREFIX,
  isManagedBackupFolderName,
  type RestoreCheckReport,
  removeSqliteFile,
  runRestoreDatabaseChecks,
  STALE_IN_PROGRESS_MS,
} from './autoBackupService';

export interface AutoBackupWorkerData {
  root: string;
  work: string;
  folderName: string;
  reason: BackupReason;
  startedAtIso: string;
  fixedNowMs?: number;
  databasePath: string;
  attachmentsDir: string;
  pagesCopied: number;
  previousGood: { folder: string; files: BackupFileEntry[] } | null;
  keep: number;
  keepFailed: number;
}

export type AutoBackupWorkerResult =
  | { ok: true; manifest: AutoBackupManifest; summaries: AutoBackupSummary[] }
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

async function copyFileAndSha256(from: string, to: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const reader = fs.createReadStream(from);
    const writer = fs.createWriteStream(to, { flags: 'wx', mode: 0o600 });
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reader.destroy();
      writer.destroy();
      reject(err);
    };
    reader.on('error', fail);
    writer.on('error', fail);
    reader.on('data', (chunk) => {
      hash.update(chunk);
    });
    writer.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    reader.pipe(writer);
  });
  await fs.promises.chmod(to, 0o600);
  return hash.digest('hex');
}

async function listFilesAsync(root: string): Promise<string[]> {
  try {
    await fs.promises.access(root);
  } catch {
    return [];
  }
  const out: string[] = [];
  const walk = async (relative: string) => {
    const entries = await fs.promises.readdir(path.join(root, relative), { withFileTypes: true });
    for (const entry of entries) {
      const child = relative ? path.join(relative, entry.name) : entry.name;
      if (entry.isDirectory()) await walk(child);
      else if (entry.isFile()) out.push(child);
      // Links and other special files are skipped: the studio only writes plain files.
    }
  };
  await walk('');
  return out.sort();
}

async function readManifestAsync(folder: string): Promise<AutoBackupManifest | null> {
  try {
    const raw = await fs.promises.readFile(path.join(folder, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(raw) as AutoBackupManifest;
    return manifest.format === AUTO_BACKUP_FORMAT ? manifest : null;
  } catch {
    return null;
  }
}

async function folderNamesAsync(directory: string): Promise<string[]> {
  try {
    const entries = await fs.promises.readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() && isManagedBackupFolderName(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

async function testRestoreBackupAsync(
  folder: string,
  files: readonly BackupFileEntry[] = [],
  checkedAtIso?: string,
): Promise<RestoreCheckReport> {
  const copy = path.join(
    os.tmpdir(),
    `run-restore-check-${process.pid}-${crypto.randomBytes(6).toString('hex')}.sqlite`,
  );
  const report = createEmptyRestoreReport(checkedAtIso);
  try {
    await fs.promises.copyFile(path.join(folder, 'techpack.sqlite'), copy, fs.constants.COPYFILE_EXCL);
    runRestoreDatabaseChecks(copy, files, report);

    for (const file of files) {
      const stored = path.join(folder, 'files', file.path);
      try {
        const digest = await sha256FileStream(stored);
        if (digest !== file.sha256Hex) report.fileMismatches.push(file.path);
        else report.filesVerified++;
      } catch {
        report.fileMismatches.push(file.path);
      }
    }
  } catch (error) {
    report.problems.push(`The backup could not be opened: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    removeSqliteFile(copy);
  }
  return finalizeRestoreReport(report);
}

async function pruneAsync(directory: string, keep: number, keepFailed: number, nowMs: number): Promise<string[]> {
  const removed: string[] = [];
  const names = await folderNamesAsync(directory);
  const good: string[] = [];
  const failed: string[] = [];
  for (const name of names) {
    if (name.endsWith('_FAILED')) {
      failed.push(name);
    } else {
      const manifest = await readManifestAsync(path.join(directory, name));
      if (manifest?.restoreCheck.passed) good.push(name);
    }
  }
  const drop = [
    ...good.slice(0, Math.max(0, good.length - keep)),
    ...failed.slice(0, Math.max(0, failed.length - keepFailed)),
  ];
  for (const name of drop) {
    const folder = path.join(directory, name);
    if (!name.endsWith('_FAILED') && !(await readManifestAsync(folder))) continue;
    await fs.promises.rm(folder, { recursive: true, force: true });
    removed.push(name);
  }
  try {
    const entries = await fs.promises.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith(IN_PROGRESS_PREFIX)) continue;
      const folder = path.join(directory, entry.name);
      const stat = await fs.promises.stat(folder);
      if (nowMs - stat.mtimeMs > STALE_IN_PROGRESS_MS) {
        await fs.promises.rm(folder, { recursive: true, force: true });
        removed.push(entry.name);
      }
    }
  } catch {
    // Directory missing or unreadable; ignore.
  }
  return removed;
}

async function listSummariesAsync(directory: string): Promise<AutoBackupSummary[]> {
  const names = (await folderNamesAsync(directory)).reverse();
  const summaries: AutoBackupSummary[] = [];
  for (const name of names) {
    const manifest = await readManifestAsync(path.join(directory, name));
    summaries.push({
      folderName: name,
      reason: manifest?.reason ?? 'manual',
      createdAt: manifest?.createdAt ?? '',
      passed: Boolean(manifest?.restoreCheck.passed),
      projects: manifest?.restoreCheck.counts.projects ?? 0,
      files: manifest?.files.length ?? 0,
      sizeBytes: (manifest?.database.sizeBytes ?? 0) + (manifest?.filesTotalBytes ?? 0),
      problems: manifest?.restoreCheck.problems ?? ['No readable manifest'],
    });
  }
  return summaries;
}

export async function executeBackupWorkerTask(data: AutoBackupWorkerData): Promise<{
  manifest: AutoBackupManifest;
  summaries: AutoBackupSummary[];
}> {
  const {
    root,
    work,
    folderName,
    reason,
    startedAtIso,
    fixedNowMs,
    databasePath,
    attachmentsDir,
    pagesCopied,
    previousGood,
    keep,
    keepFailed,
  } = data;

  // 2. The attached files; unchanged ones are hard links to the previous good backup.
  const previousFiles = new Map((previousGood?.files ?? []).map((file) => [file.path, file]));
  const files: BackupFileEntry[] = [];
  for (const relative of await listFilesAsync(attachmentsDir)) {
    const from = path.join(attachmentsDir, relative);
    const to = path.join(work, 'files', relative);
    await fs.promises.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
    const sizeBytes = (await fs.promises.stat(from)).size;
    const earlier = previousFiles.get(relative);
    let sha256Hex: string;
    let linkedFromPrevious = false;

    if (previousGood && earlier && earlier.sizeBytes === sizeBytes) {
      sha256Hex = await sha256FileStream(from);
      if (earlier.sha256Hex === sha256Hex) {
        try {
          await fs.promises.link(path.join(previousGood.folder, 'files', relative), to);
          linkedFromPrevious = true;
        } catch {
          // A missing earlier copy or another disk: copy instead.
        }
      }
      if (!linkedFromPrevious) {
        await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
        await fs.promises.chmod(to, 0o600);
      }
    } else {
      sha256Hex = await copyFileAndSha256(from, to);
    }

    files.push({ path: relative, sizeBytes, sha256Hex, linkedFromPrevious });
  }

  // 3. The restore test, then the final name.
  const target = path.join(work, 'techpack.sqlite');
  const restoreCheck = await testRestoreBackupAsync(
    work,
    files,
    fixedNowMs !== undefined ? new Date(fixedNowMs).toISOString() : undefined,
  );
  const finishedAt = fixedNowMs !== undefined ? new Date(fixedNowMs).toISOString() : new Date().toISOString();
  const [dbStat, dbSha256] = await Promise.all([fs.promises.stat(target), sha256FileStream(target)]);
  const manifest: AutoBackupManifest = {
    format: AUTO_BACKUP_FORMAT,
    folderName: restoreCheck.passed ? folderName : `${folderName}_FAILED`,
    reason,
    createdAt: startedAtIso,
    finishedAt,
    source: { database: databasePath, attachments: attachmentsDir },
    database: { file: 'techpack.sqlite', sizeBytes: dbStat.size, sha256Hex: dbSha256, pagesCopied },
    files,
    filesTotalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
    restoreCheck,
  };
  const manifestPath = path.join(work, 'manifest.json');
  await fs.promises.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await fs.promises.chmod(manifestPath, 0o600);
  await fs.promises.rename(work, path.join(root, manifest.folderName));
  await pruneAsync(root, keep, keepFailed, fixedNowMs ?? Date.now());
  const summaries = await listSummariesAsync(root);
  return { manifest, summaries };
}

if (parentPort && workerData) {
  const port = parentPort;
  executeBackupWorkerTask(workerData as AutoBackupWorkerData)
    .then(({ manifest, summaries }) => {
      port.postMessage({ ok: true, manifest, summaries } satisfies AutoBackupWorkerResult);
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      const stack = error instanceof Error ? error.stack : undefined;
      port.postMessage({ ok: false, error: { message, stack } } satisfies AutoBackupWorkerResult);
    });
}
