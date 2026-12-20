/**
 * Puts one automatic backup back as the studio's data (gap list item 11).
 *
 *   node --import tsx scripts/restore-backup.mts "<backup folder>"         shows what would happen
 *   node --import tsx scripts/restore-backup.mts "<backup folder>" --yes   does it
 *
 * The studio must be stopped. The backup's restore test is run again first. The current database and
 * files are moved into `before-restore-<time>` beside them, never deleted.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { AUTO_BACKUP_FORMAT, type AutoBackupManifest, testRestoreBackup } from '../src/server/autoBackupService';
import { resolveStudioStorage, studioLockPath } from '../src/server/storagePaths';

function fail(message: string): never {
  console.error(`Not restored: ${message}`);
  process.exit(1);
}

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
    socket.setTimeout(1000, () => {
      socket.destroy();
      resolve(false);
    });
  });
}

const [folderArg, ...flags] = process.argv.slice(2);
if (!folderArg)
  fail('give the backup folder, for example "~/Documents/Tech Pack Studio Backups/2026-11-29_193252_start".');
const folder = path.resolve(folderArg.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
const apply = flags.includes('--yes');

let manifest: AutoBackupManifest;
try {
  manifest = JSON.parse(fs.readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
} catch {
  fail(`${folder} has no readable manifest.json; it is not an automatic backup.`);
}
if (manifest.format !== AUTO_BACKUP_FORMAT) fail('the manifest is not from the automatic backups.');
if (!manifest.restoreCheck.passed)
  fail('this backup failed its restore test when it was made; pick a folder without _FAILED.');

// The studio's lock file names its process whatever port it uses; the port check covers older runs.
const lockPath = studioLockPath(resolveStudioStorage().database);
if (lockPath && fs.existsSync(lockPath)) {
  try {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid: number; port: number };
    let alive = true;
    try {
      process.kill(lock.pid, 0);
    } catch (error) {
      alive = (error as NodeJS.ErrnoException).code === 'EPERM';
    }
    if (alive)
      fail(
        `the studio is running (process ${lock.pid}, port ${lock.port}). Stop it first (Ctrl+C in its Terminal window).`,
      );
  } catch (error) {
    if (process.exitCode) throw error;
  }
}
for (const port of new Set([Number(process.env.PORT) || 3100, 3100])) {
  if (await portInUse(port))
    fail(`something is running on port ${port}. Stop the studio first (Ctrl+C in its Terminal window).`);
}

const check = testRestoreBackup(folder, manifest.files);
if (!check.passed) fail(`the backup no longer passes its restore test: ${check.problems.join('; ')}`);

const storage = resolveStudioStorage();
if (storage.database === ':memory:') fail('the studio is set to an in-memory database.');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const aside = path.join(path.dirname(storage.database), `before-restore-${stamp}`);

console.log(`Backup:   ${folder}`);
console.log(
  `          made ${manifest.createdAt} (${manifest.reason}), ${check.counts.projects} pack(s), ${manifest.files.length} file(s), restore test passed again just now`,
);
console.log(`Database: ${storage.database}`);
console.log(`Files:    ${storage.attachments}`);
console.log(`The current database and files will be moved to ${aside}`);
if (!apply) {
  console.log('Nothing changed. Run again with --yes to restore.');
  process.exit(0);
}

fs.mkdirSync(aside, { recursive: true, mode: 0o700 });
for (const suffix of ['', '-wal', '-shm']) {
  const current = `${storage.database}${suffix}`;
  if (fs.existsSync(current)) fs.renameSync(current, path.join(aside, path.basename(current)));
}
if (fs.existsSync(storage.attachments)) fs.renameSync(storage.attachments, path.join(aside, 'attachments'));

fs.mkdirSync(path.dirname(storage.database), { recursive: true });
fs.copyFileSync(path.join(folder, 'techpack.sqlite'), storage.database, fs.constants.COPYFILE_EXCL);
fs.mkdirSync(storage.attachments, { recursive: true });
if (fs.existsSync(path.join(folder, 'files')))
  fs.cpSync(path.join(folder, 'files'), storage.attachments, { recursive: true });
console.log(`Restored. The previous data is in ${aside}. Start the studio as usual.`);
