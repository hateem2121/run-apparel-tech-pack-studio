import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { migrateProjectSchema, TechPackProjectSchema } from '../domain/schemas';
import type { AutoBackupWorkerData, AutoBackupWorkerResult } from './autoBackupWorker';
import { SqliteTechPackStore } from './sqliteRepository';

/**
 * Automatic backups while the studio runs (gap list item 11, Hateem 29 Nov 2026): at start, every
 * 6 hours and at shutdown, into ~/Documents/Tech Pack Studio Backups, keeping 14, each test-restored.
 *
 * Method, from the sources read on 29 Nov 2026:
 * - Node v26.13.1 `sqlite.backup()`: SQLite's online backup API; the studio keeps working meanwhile.
 * - SQLite "VACUUM INTO" page: a copy cut short by a crash can be incomplete, so a backup is built in a
 *   hidden `.in-progress-` folder and only gets its final name after its restore test has passed.
 * Unchanged attachment files are hard-linked to the previous good backup (as `rsync --link-dest`
 * does), so 14 copies cost little more than one.
 * Post-snapshot attachment copying/hashing, restore verification, manifest writing, and pruning run
 * in a dedicated worker thread (`autoBackupWorker.ts`) so the Express event loop never stalls.
 */

export const AUTO_BACKUP_FORMAT = 'run-apparel-studio-backup-v1';
const KEEP_GOOD_BACKUPS = 14;
const KEEP_FAILED_BACKUPS = 5;
export const BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Checked against the wall clock, so time the Mac spends asleep still counts towards the 6 hours. */
const SCHEDULE_CHECK_MS = 15 * 60 * 1000;
export const IN_PROGRESS_PREFIX = '.in-progress-';
export const STALE_IN_PROGRESS_MS = 24 * 60 * 60 * 1000;
const FOLDER_PATTERN = /^\d{4}-\d{2}-\d{2}_\d{6}_(start|scheduled|shutdown|manual)(-\d+)?(_FAILED)?$/;

export function isManagedBackupFolderName(name: string): boolean {
  return FOLDER_PATTERN.test(name);
}

export type BackupReason = 'start' | 'scheduled' | 'shutdown' | 'manual';

export interface BackupFileEntry {
  path: string;
  sizeBytes: number;
  sha256Hex: string;
  linkedFromPrevious: boolean;
}

export interface RestoreCheckReport {
  passed: boolean;
  checkedAt: string;
  integrityCheck: string;
  foreignKeyViolations: number;
  openedByStudio: boolean;
  migrationsAppliedOnOpen: string[];
  counts: {
    projects: number;
    revisions: number;
    submissions: number;
    assets: number;
    users: number;
    organizations: number;
  };
  projectsAfterOpen: number;
  unreadablePacks: string[];
  unreadableRevisions: number;
  filesVerified: number;
  fileMismatches: string[];
  /** Files a pack points to that the studio itself did not have when the backup ran (a warning). */
  referencedFilesMissing: string[];
  problems: string[];
}

export interface AutoBackupManifest {
  format: typeof AUTO_BACKUP_FORMAT;
  folderName: string;
  reason: BackupReason;
  createdAt: string;
  finishedAt: string;
  source: { database: string; attachments: string };
  database: { file: 'techpack.sqlite'; sizeBytes: number; sha256Hex: string; pagesCopied: number };
  files: BackupFileEntry[];
  filesTotalBytes: number;
  restoreCheck: RestoreCheckReport;
}

export interface AutoBackupSummary {
  folderName: string;
  reason: BackupReason;
  createdAt: string;
  passed: boolean;
  projects: number;
  files: number;
  sizeBytes: number;
  problems: string[];
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** Local time, so the folder names read the way the Mac's clock does. */
function folderStamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function readManifest(folder: string): AutoBackupManifest | null {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8')) as AutoBackupManifest;
    return manifest.format === AUTO_BACKUP_FORMAT ? manifest : null;
  } catch {
    return null;
  }
}

export async function readManifestAsync(folder: string): Promise<AutoBackupManifest | null> {
  try {
    const raw = await fs.promises.readFile(path.join(folder, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(raw) as AutoBackupManifest;
    return manifest.format === AUTO_BACKUP_FORMAT ? manifest : null;
  } catch {
    return null;
  }
}

export async function folderNamesAsync(directory: string): Promise<string[]> {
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

function toAutoBackupSummary(folderName: string, manifest: AutoBackupManifest | null): AutoBackupSummary {
  return {
    folderName,
    reason: manifest?.reason ?? 'manual',
    createdAt: manifest?.createdAt ?? '',
    passed: Boolean(manifest?.restoreCheck.passed),
    projects: manifest?.restoreCheck.counts.projects ?? 0,
    files: manifest?.files.length ?? 0,
    sizeBytes: (manifest?.database.sizeBytes ?? 0) + (manifest?.filesTotalBytes ?? 0),
    problems: manifest ? [...manifest.restoreCheck.problems] : ['No readable manifest'],
  };
}

export async function listSummariesAsync(directory: string): Promise<AutoBackupSummary[]> {
  const names = (await folderNamesAsync(directory)).reverse();
  const summaries: AutoBackupSummary[] = [];
  for (const name of names) {
    const manifest = await readManifestAsync(path.join(directory, name));
    summaries.push(toAutoBackupSummary(name, manifest));
  }
  return summaries;
}

function selectExcessBackupFolders(
  good: readonly string[],
  failed: readonly string[],
  keep: number,
  keepFailed: number,
): string[] {
  return [
    ...good.slice(0, Math.max(0, good.length - keep)),
    ...failed.slice(0, Math.max(0, failed.length - keepFailed)),
  ];
}

function isStaleInProgressDir(mtimeMs: number, nowMs: number): boolean {
  return nowMs - mtimeMs > STALE_IN_PROGRESS_MS;
}

export async function pruneAsync(
  directory: string,
  keep: number,
  keepFailed: number,
  nowMs: number,
): Promise<string[]> {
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
  const drop = selectExcessBackupFolders(good, failed, keep, keepFailed);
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
      if (isStaleInProgressDir(stat.mtimeMs, nowMs)) {
        await fs.promises.rm(folder, { recursive: true, force: true });
        removed.push(entry.name);
      }
    }
  } catch {
    // Directory missing or unreadable; ignore.
  }
  return removed;
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.promises.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Inherits `process.execArgv` (e.g. `--import tsx` or tsx preflight/loader flags) while filtering out
 * CLI flags that Node.js forbids in worker threads (`--test*`, `-e`/`--eval`, `-p`/`--print`).
 */
export function workerExecArgv(): string[] {
  const valueFlags = new Set([
    '--import',
    '--loader',
    '--experimental-loader',
    '--require',
    '-r',
    '--conditions',
    '-C',
    '--experimental-specifier-resolution',
  ]);
  const booleanFlags = new Set(['--no-warnings', '--experimental-sqlite', '--no-experimental-sqlite']);
  const out: string[] = [];
  const seen = new Set<string>();
  const argv = process.execArgv;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (booleanFlags.has(arg)) {
      if (!seen.has(arg)) {
        seen.add(arg);
        out.push(arg);
      }
      continue;
    }
    const eqIdx = arg.indexOf('=');
    if (eqIdx > 0) {
      const flag = arg.slice(0, eqIdx);
      const val = arg.slice(eqIdx + 1);
      if (valueFlags.has(flag) && val) {
        const key = `${flag}=${val}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push(key);
        }
      }
      continue;
    }
    if (valueFlags.has(arg) && i + 1 < argv.length) {
      const val = argv[++i];
      const key = `${arg}=${val}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(arg, val);
      }
    }
  }
  return out;
}

export function removeSqliteFile(filePath: string): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(`${filePath}${suffix}`, { force: true });
}

export function createEmptyRestoreReport(checkedAtIso?: string): RestoreCheckReport {
  return {
    passed: false,
    checkedAt: checkedAtIso ?? new Date().toISOString(),
    integrityCheck: 'not run',
    foreignKeyViolations: 0,
    openedByStudio: false,
    migrationsAppliedOnOpen: [],
    counts: { projects: 0, revisions: 0, submissions: 0, assets: 0, users: 0, organizations: 0 },
    projectsAfterOpen: -1,
    unreadablePacks: [],
    unreadableRevisions: 0,
    filesVerified: 0,
    fileMismatches: [],
    referencedFilesMissing: [],
    problems: [],
  };
}

export function runRestoreDatabaseChecks(
  copy: string,
  files: readonly BackupFileEntry[],
  report: RestoreCheckReport,
): void {
  const raw = new DatabaseSync(copy);
  try {
    const count = (table: string) =>
      Number((raw.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c);
    report.integrityCheck = String(
      (raw.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check,
    );
    report.foreignKeyViolations = raw.prepare('PRAGMA foreign_key_check').all().length;
    report.counts = {
      projects: count('projects'),
      revisions: count('project_revisions'),
      submissions: count('submissions'),
      assets: count('project_assets'),
      users: count('users'),
      organizations: count('organizations'),
    };
    for (const row of raw.prepare('SELECT id, payload_json FROM projects').all() as Array<{
      id: string;
      payload_json: string;
    }>) {
      try {
        if (!TechPackProjectSchema.safeParse(migrateProjectSchema(JSON.parse(row.payload_json))).success)
          report.unreadablePacks.push(row.id);
      } catch {
        report.unreadablePacks.push(row.id);
      }
    }
    for (const row of raw.prepare('SELECT snapshot_json FROM project_revisions').all() as Array<{
      snapshot_json: string;
    }>) {
      try {
        if (!TechPackProjectSchema.safeParse(migrateProjectSchema(JSON.parse(row.snapshot_json))).success)
          report.unreadableRevisions++;
      } catch {
        report.unreadableRevisions++;
      }
    }
    const copied = new Map(files.map((file) => [file.path.split(path.sep).join('/'), file]));
    for (const asset of raw.prepare('SELECT r2_object_key FROM project_assets').all() as Array<{
      r2_object_key: string;
    }>) {
      if (!copied.has(asset.r2_object_key)) report.referencedFilesMissing.push(asset.r2_object_key);
    }
  } finally {
    raw.close();
  }

  // Open it with the studio's own code: migrations run and the packs are counted again.
  const store = new SqliteTechPackStore(copy);
  try {
    report.migrationsAppliedOnOpen = store.appliedMigrations;
    report.projectsAfterOpen = store.getDiagnostics().projectCount;
    report.openedByStudio = true;
  } finally {
    store.driver.close?.();
  }
}

export function finalizeRestoreReport(report: RestoreCheckReport): RestoreCheckReport {
  const problems = report.problems;
  if (report.integrityCheck !== 'ok') problems.push(`SQLite integrity check: ${report.integrityCheck}`);
  if (report.foreignKeyViolations > 0) problems.push(`${report.foreignKeyViolations} broken links between records`);
  if (report.openedByStudio && report.projectsAfterOpen !== report.counts.projects) {
    problems.push(`The studio saw ${report.projectsAfterOpen} packs; the copy holds ${report.counts.projects}`);
  }
  if (report.unreadablePacks.length)
    problems.push(
      `${report.unreadablePacks.length} pack(s) cannot be read: ${report.unreadablePacks.slice(0, 5).join(', ')}`,
    );
  if (report.unreadableRevisions) problems.push(`${report.unreadableRevisions} saved revision(s) cannot be read`);
  if (report.fileMismatches.length)
    problems.push(
      `${report.fileMismatches.length} copied file(s) differ from the studio's: ${report.fileMismatches.slice(0, 5).join(', ')}`,
    );
  report.passed = problems.length === 0 && report.openedByStudio;
  return report;
}

/**
 * Opens a backup the way the studio would, in a throwaway copy, and checks that everything in it can
 * be read. The backup folder itself is never changed by the check.
 */
export function testRestoreBackup(folder: string, files: readonly BackupFileEntry[] = []): RestoreCheckReport {
  const copy = path.join(
    os.tmpdir(),
    `run-restore-check-${process.pid}-${crypto.randomBytes(6).toString('hex')}.sqlite`,
  );
  const report = createEmptyRestoreReport();
  try {
    fs.copyFileSync(path.join(folder, 'techpack.sqlite'), copy, fs.constants.COPYFILE_EXCL);
    runRestoreDatabaseChecks(copy, files, report);

    for (const file of files) {
      const stored = path.join(folder, 'files', file.path);
      if (!fs.existsSync(stored) || sha256File(stored) !== file.sha256Hex) report.fileMismatches.push(file.path);
      else report.filesVerified++;
    }
  } catch (error) {
    report.problems.push(`The backup could not be opened: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    removeSqliteFile(copy);
  }
  return finalizeRestoreReport(report);
}

export interface AutoBackupServiceOptions {
  databasePath: string;
  attachmentsDir: string;
  directory: string;
  keep?: number;
  keepFailed?: number;
  now?: () => Date;
  log?: (line: string) => void;
  /** Optional worker script override (defaults to `./autoBackupWorker.ts`). */
  workerUrl?: URL | string;
}

export class AutoBackupService {
  private running: Promise<AutoBackupManifest> | null = null;
  private activeWorker: Worker | null = null;
  private timer: NodeJS.Timeout | null = null;
  private cachedSummaries: AutoBackupSummary[] | null = null;
  private readonly keep: number;
  private readonly keepFailed: number;
  private readonly now: () => Date;
  private readonly hasCustomClock: boolean;
  private readonly log: (line: string) => void;
  private readonly workerUrl: URL | string;

  constructor(private readonly options: AutoBackupServiceOptions) {
    this.keep = options.keep ?? KEEP_GOOD_BACKUPS;
    this.keepFailed = options.keepFailed ?? KEEP_FAILED_BACKUPS;
    this.hasCustomClock = Boolean(options.now);
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? ((line) => console.log(line));
    this.workerUrl =
      options.workerUrl ??
      (import.meta.url.endsWith('.ts')
        ? new URL('./autoBackupWorker.ts', import.meta.url)
        : new URL('./autoBackupWorker.js', import.meta.url));
  }

  get directory(): string {
    return this.options.directory;
  }

  /** One backup at a time: a second request while one runs waits for it, then makes its own. */
  async runBackup(reason: BackupReason): Promise<AutoBackupManifest> {
    while (this.running) await this.running.catch(() => undefined);
    const job = this.createBackup(reason);
    this.running = job;
    try {
      return await job;
    } finally {
      this.running = null;
    }
  }

  private runWorker(
    data: AutoBackupWorkerData,
  ): Promise<{ manifest: AutoBackupManifest; summaries: AutoBackupSummary[] }> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(this.workerUrl, {
        workerData: data,
        execArgv: workerExecArgv(),
      });
      this.activeWorker = worker;
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (this.activeWorker === worker) this.activeWorker = null;
        fn();
      };

      worker.once('message', (result: AutoBackupWorkerResult) => {
        if (result?.ok) {
          finish(() => resolve({ manifest: result.manifest, summaries: result.summaries }));
        } else {
          const err = new Error(result?.error?.message ?? 'Backup worker failed without a message');
          if (result?.error?.stack) err.stack = result.error.stack;
          finish(() => reject(err));
        }
      });

      worker.once('error', (error) => {
        finish(() => reject(error));
      });

      worker.once('exit', (code) => {
        if (settled) return;
        finish(() => reject(new Error(`Backup worker exited unexpectedly with code ${code}`)));
      });
    });
  }

  private async createBackup(reason: BackupReason): Promise<AutoBackupManifest> {
    const started = this.now();
    const root = this.options.directory;
    await fs.promises.mkdir(root, { recursive: true, mode: 0o700 });
    await fs.promises.chmod(root, 0o700);
    const previous = await this.latestGoodAsync();

    let folderName = `${folderStamp(started)}_${reason}`;
    for (
      let n = 2;
      (await pathExists(path.join(root, folderName))) || (await pathExists(path.join(root, `${folderName}_FAILED`)));
      n++
    ) {
      folderName = `${folderStamp(started)}_${reason}-${n}`;
    }
    const work = path.join(root, `${IN_PROGRESS_PREFIX}${folderName}`);
    await fs.promises.mkdir(work, { mode: 0o700 });

    try {
      // 1. The database, through SQLite's online backup API.
      const target = path.join(work, 'techpack.sqlite');
      const source = new DatabaseSync(this.options.databasePath, { timeout: 5000 });
      let pagesCopied = 0;
      try {
        pagesCopied = await backup(source, target, { rate: 256 });
      } finally {
        source.close();
      }
      await fs.promises.chmod(target, 0o600);

      // 2 & 3. Offload attachment discovery/hashing/linking, restore test, manifest write, and pruning to worker thread.
      const { manifest, summaries } = await this.runWorker({
        root,
        work,
        folderName,
        reason,
        startedAtIso: started.toISOString(),
        fixedNowMs: this.hasCustomClock ? this.now().getTime() : undefined,
        databasePath: this.options.databasePath,
        attachmentsDir: this.options.attachmentsDir,
        pagesCopied,
        previousGood: previous ? { folder: previous.folder, files: previous.manifest.files } : null,
        keep: this.keep,
        keepFailed: this.keepFailed,
      });

      this.cachedSummaries = summaries;
      const restoreCheck = manifest.restoreCheck;
      this.log(
        restoreCheck.passed
          ? `Backup ${manifest.folderName}: ${restoreCheck.counts.projects} pack(s), ${manifest.files.length} file(s), restore test passed · ${root}`
          : `BACKUP FAILED ${manifest.folderName}: ${restoreCheck.problems.join('; ')} · ${root}`,
      );
      return manifest;
    } catch (error) {
      await this.terminate();
      const failed = path.join(root, `${folderName}_FAILED`);
      try {
        const errorPath = path.join(work, 'error.txt');
        await fs.promises.writeFile(
          errorPath,
          `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
          { mode: 0o600 },
        );
        await fs.promises.chmod(errorPath, 0o600);
        await fs.promises.rename(work, failed);
      } catch {
        // Leave the in-progress folder; it is cleared after a day.
      }
      this.cachedSummaries = null;
      this.log(`BACKUP FAILED ${folderName}: ${error instanceof Error ? error.message : String(error)} · ${root}`);
      throw error;
    }
  }

  private latestGood(): { folder: string; manifest: AutoBackupManifest } | null {
    for (const name of this.folderNames().reverse()) {
      if (name.endsWith('_FAILED')) continue;
      const manifest = readManifest(path.join(this.options.directory, name));
      if (manifest?.restoreCheck.passed) return { folder: path.join(this.options.directory, name), manifest };
    }
    return null;
  }

  private async latestGoodAsync(): Promise<{ folder: string; manifest: AutoBackupManifest } | null> {
    const names = await this.folderNamesAsync();
    for (const name of names.reverse()) {
      if (name.endsWith('_FAILED')) continue;
      const manifest = await readManifestAsync(path.join(this.options.directory, name));
      if (manifest?.restoreCheck.passed) return { folder: path.join(this.options.directory, name), manifest };
    }
    return null;
  }

  private folderNames(): string[] {
    if (!fs.existsSync(this.options.directory)) return [];
    return fs
      .readdirSync(this.options.directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isManagedBackupFolderName(entry.name))
      .map((entry) => entry.name)
      .sort();
  }

  private async folderNamesAsync(): Promise<string[]> {
    return folderNamesAsync(this.options.directory);
  }

  /**
   * Keeps the newest 14 passing backups and the newest 5 failed ones. Only folders this service made
   * (its name pattern and its manifest) are ever removed; anything else in the folder is left alone.
   */
  prune(): string[] {
    const removed: string[] = [];
    const names = this.folderNames();
    const good: string[] = [];
    const failed: string[] = [];
    for (const name of names) {
      if (name.endsWith('_FAILED')) {
        failed.push(name);
      } else if (readManifest(path.join(this.options.directory, name))?.restoreCheck.passed) {
        good.push(name);
      }
    }
    const drop = selectExcessBackupFolders(good, failed, this.keep, this.keepFailed);
    for (const name of drop) {
      const folder = path.join(this.options.directory, name);
      if (!name.endsWith('_FAILED') && !readManifest(folder)) continue;
      fs.rmSync(folder, { recursive: true, force: true });
      removed.push(name);
    }
    try {
      const nowMs = this.now().getTime();
      for (const entry of fs.readdirSync(this.options.directory, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith(IN_PROGRESS_PREFIX)) continue;
        const folder = path.join(this.options.directory, entry.name);
        if (isStaleInProgressDir(fs.statSync(folder).mtimeMs, nowMs)) {
          fs.rmSync(folder, { recursive: true, force: true });
          removed.push(entry.name);
        }
      }
    } catch {
      // Directory missing or unreadable; ignore.
    }
    this.cachedSummaries = null;
    return removed;
  }

  list(): AutoBackupSummary[] {
    if (this.cachedSummaries) {
      return this.cachedSummaries.map((entry) => ({ ...entry, problems: [...entry.problems] }));
    }
    return this.folderNames()
      .reverse()
      .map((name) => toAutoBackupSummary(name, readManifest(path.join(this.options.directory, name))));
  }

  async listAsync(): Promise<AutoBackupSummary[]> {
    const summaries = await listSummariesAsync(this.options.directory);
    this.cachedSummaries = summaries;
    return summaries.map((entry) => ({ ...entry, problems: [...entry.problems] }));
  }

  isDueFromSummaries(summaries: readonly AutoBackupSummary[]): boolean {
    const latest = summaries.find((entry) => entry.passed);
    return !latest || this.now().getTime() - Date.parse(latest.createdAt) >= BACKUP_INTERVAL_MS;
  }

  /** True when no passing backup is younger than 6 hours by the wall clock. */
  isDue(): boolean {
    if (this.cachedSummaries) return this.isDueFromSummaries(this.cachedSummaries);
    const latest = this.latestGood();
    return !latest || this.now().getTime() - Date.parse(latest.manifest.createdAt) >= BACKUP_INTERVAL_MS;
  }

  async isDueAsync(): Promise<boolean> {
    const summaries = this.cachedSummaries ?? (await this.listAsync());
    return this.isDueFromSummaries(summaries);
  }

  start(): void {
    void this.runBackup('start').catch(() => undefined);
    this.timer = setInterval(() => {
      if (this.running) return;
      void this.isDueAsync()
        .then((due) => {
          if (due && !this.running) return this.runBackup('scheduled');
        })
        .catch(() => undefined);
    }, SCHEDULE_CHECK_MS);
    this.timer.unref();
  }

  async terminate(): Promise<void> {
    const worker = this.activeWorker;
    this.activeWorker = null;
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // Worker already exited.
      }
    }
  }

  async shutdown(): Promise<AutoBackupManifest | null> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      return await this.runBackup('shutdown');
    } catch {
      await this.terminate();
      return null;
    }
  }
}
