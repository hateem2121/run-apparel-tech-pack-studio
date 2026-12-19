import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { migrateProjectSchema, TechPackProjectSchema } from '../domain/schemas';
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
 */

export const AUTO_BACKUP_FORMAT = 'run-apparel-studio-backup-v1';
export const KEEP_GOOD_BACKUPS = 14;
export const KEEP_FAILED_BACKUPS = 5;
export const BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Checked against the wall clock, so time the Mac spends asleep still counts towards the 6 hours. */
export const SCHEDULE_CHECK_MS = 15 * 60 * 1000;
const IN_PROGRESS_PREFIX = '.in-progress-';
const STALE_IN_PROGRESS_MS = 24 * 60 * 60 * 1000;
const FOLDER_PATTERN = /^\d{4}-\d{2}-\d{2}_\d{6}_(start|scheduled|shutdown|manual)(-\d+)?(_FAILED)?$/;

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

function listFiles(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  const out: string[] = [];
  const walk = (relative: string) => {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const child = relative ? path.join(relative, entry.name) : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) out.push(child);
      // Links and other special files are skipped: the studio only writes plain files.
    }
  };
  walk('');
  return out.sort();
}

function readManifest(folder: string): AutoBackupManifest | null {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8')) as AutoBackupManifest;
    return manifest.format === AUTO_BACKUP_FORMAT ? manifest : null;
  } catch {
    return null;
  }
}

function removeSqliteFile(filePath: string) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) fs.rmSync(`${filePath}${suffix}`, { force: true });
}

/**
 * Opens a backup the way the studio would, in a throwaway copy, and checks that everything in it can
 * be read. The backup folder itself is never changed by the check.
 */
export function testRestoreBackup(folder: string, files: readonly BackupFileEntry[] = []): RestoreCheckReport {
  const problems: string[] = [];
  const copy = path.join(
    os.tmpdir(),
    `run-restore-check-${process.pid}-${crypto.randomBytes(6).toString('hex')}.sqlite`,
  );
  const report: RestoreCheckReport = {
    passed: false,
    checkedAt: new Date().toISOString(),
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
    problems,
  };
  try {
    fs.copyFileSync(path.join(folder, 'techpack.sqlite'), copy, fs.constants.COPYFILE_EXCL);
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

    for (const file of files) {
      const stored = path.join(folder, 'files', file.path);
      if (!fs.existsSync(stored) || sha256File(stored) !== file.sha256Hex) report.fileMismatches.push(file.path);
      else report.filesVerified++;
    }
  } catch (error) {
    problems.push(`The backup could not be opened: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    removeSqliteFile(copy);
  }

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

export interface AutoBackupServiceOptions {
  databasePath: string;
  attachmentsDir: string;
  directory: string;
  keep?: number;
  keepFailed?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

export class AutoBackupService {
  private running: Promise<AutoBackupManifest> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly keep: number;
  private readonly keepFailed: number;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;

  constructor(private readonly options: AutoBackupServiceOptions) {
    this.keep = options.keep ?? KEEP_GOOD_BACKUPS;
    this.keepFailed = options.keepFailed ?? KEEP_FAILED_BACKUPS;
    this.now = options.now ?? (() => new Date());
    this.log = options.log ?? ((line) => console.log(line));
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

  private async createBackup(reason: BackupReason): Promise<AutoBackupManifest> {
    const started = this.now();
    const root = this.options.directory;
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    fs.chmodSync(root, 0o700);
    const previous = this.latestGood();

    let folderName = `${folderStamp(started)}_${reason}`;
    for (
      let n = 2;
      fs.existsSync(path.join(root, folderName)) || fs.existsSync(path.join(root, `${folderName}_FAILED`));
      n++
    ) {
      folderName = `${folderStamp(started)}_${reason}-${n}`;
    }
    const work = path.join(root, `${IN_PROGRESS_PREFIX}${folderName}`);
    fs.mkdirSync(work, { mode: 0o700 });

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
      fs.chmodSync(target, 0o600);

      // 2. The attached files; unchanged ones are hard links to the previous good backup.
      const previousFiles = new Map((previous?.manifest.files ?? []).map((file) => [file.path, file]));
      const files: BackupFileEntry[] = [];
      for (const relative of listFiles(this.options.attachmentsDir)) {
        const from = path.join(this.options.attachmentsDir, relative);
        const to = path.join(work, 'files', relative);
        fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
        const sha256Hex = sha256File(from);
        const sizeBytes = fs.statSync(from).size;
        const earlier = previousFiles.get(relative);
        let linkedFromPrevious = false;
        if (previous && earlier && earlier.sha256Hex === sha256Hex) {
          try {
            fs.linkSync(path.join(previous.folder, 'files', relative), to);
            linkedFromPrevious = true;
          } catch {
            // A missing earlier copy or another disk: copy instead.
          }
        }
        if (!linkedFromPrevious) {
          fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
          fs.chmodSync(to, 0o600);
        }
        files.push({ path: relative, sizeBytes, sha256Hex, linkedFromPrevious });
      }

      // 3. The restore test, then the final name.
      const restoreCheck = testRestoreBackup(work, files);
      const manifest: AutoBackupManifest = {
        format: AUTO_BACKUP_FORMAT,
        folderName: restoreCheck.passed ? folderName : `${folderName}_FAILED`,
        reason,
        createdAt: started.toISOString(),
        finishedAt: this.now().toISOString(),
        source: { database: this.options.databasePath, attachments: this.options.attachmentsDir },
        database: {
          file: 'techpack.sqlite',
          sizeBytes: fs.statSync(target).size,
          sha256Hex: sha256File(target),
          pagesCopied,
        },
        files,
        filesTotalBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
        restoreCheck,
      };
      fs.writeFileSync(path.join(work, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(work, path.join(root, manifest.folderName));
      this.prune();
      this.log(
        restoreCheck.passed
          ? `Backup ${manifest.folderName}: ${restoreCheck.counts.projects} pack(s), ${files.length} file(s), restore test passed · ${root}`
          : `BACKUP FAILED ${manifest.folderName}: ${restoreCheck.problems.join('; ')} · ${root}`,
      );
      return manifest;
    } catch (error) {
      const failed = path.join(root, `${folderName}_FAILED`);
      try {
        fs.writeFileSync(
          path.join(work, 'error.txt'),
          `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
          { mode: 0o600 },
        );
        fs.renameSync(work, failed);
      } catch {
        // Leave the in-progress folder; it is cleared after a day.
      }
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

  private folderNames(): string[] {
    if (!fs.existsSync(this.options.directory)) return [];
    return fs
      .readdirSync(this.options.directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && FOLDER_PATTERN.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  }

  /**
   * Keeps the newest 14 passing backups and the newest 5 failed ones. Only folders this service made
   * (its name pattern and its manifest) are ever removed; anything else in the folder is left alone.
   */
  prune(): string[] {
    const removed: string[] = [];
    const names = this.folderNames();
    const good = names.filter(
      (name) => !name.endsWith('_FAILED') && readManifest(path.join(this.options.directory, name))?.restoreCheck.passed,
    );
    const failed = names.filter((name) => name.endsWith('_FAILED'));
    const drop = [
      ...good.slice(0, Math.max(0, good.length - this.keep)),
      ...failed.slice(0, Math.max(0, failed.length - this.keepFailed)),
    ];
    for (const name of drop) {
      const folder = path.join(this.options.directory, name);
      if (!name.endsWith('_FAILED') && !readManifest(folder)) continue;
      fs.rmSync(folder, { recursive: true, force: true });
      removed.push(name);
    }
    if (fs.existsSync(this.options.directory)) {
      for (const entry of fs.readdirSync(this.options.directory, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith(IN_PROGRESS_PREFIX)) continue;
        const folder = path.join(this.options.directory, entry.name);
        if (this.now().getTime() - fs.statSync(folder).mtimeMs > STALE_IN_PROGRESS_MS) {
          fs.rmSync(folder, { recursive: true, force: true });
          removed.push(entry.name);
        }
      }
    }
    return removed;
  }

  list(): AutoBackupSummary[] {
    return this.folderNames()
      .reverse()
      .map((name) => {
        const manifest = readManifest(path.join(this.options.directory, name));
        return {
          folderName: name,
          reason: manifest?.reason ?? 'manual',
          createdAt: manifest?.createdAt ?? '',
          passed: Boolean(manifest?.restoreCheck.passed),
          projects: manifest?.restoreCheck.counts.projects ?? 0,
          files: manifest?.files.length ?? 0,
          sizeBytes: (manifest?.database.sizeBytes ?? 0) + (manifest?.filesTotalBytes ?? 0),
          problems: manifest?.restoreCheck.problems ?? ['No readable manifest'],
        };
      });
  }

  /** True when no passing backup is younger than 6 hours by the wall clock. */
  isDue(): boolean {
    const latest = this.latestGood();
    return !latest || this.now().getTime() - Date.parse(latest.manifest.createdAt) >= BACKUP_INTERVAL_MS;
  }

  start(): void {
    void this.runBackup('start').catch(() => undefined);
    this.timer = setInterval(() => {
      if (!this.running && this.isDue()) void this.runBackup('scheduled').catch(() => undefined);
    }, SCHEDULE_CHECK_MS);
    this.timer.unref();
  }

  async shutdown(): Promise<AutoBackupManifest | null> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      return await this.runBackup('shutdown');
    } catch {
      return null;
    }
  }
}
