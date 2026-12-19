import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { AutoBackupService, BACKUP_INTERVAL_MS, testRestoreBackup } from '../server/autoBackupService';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { AUTO_BACKUP_FOLDER_NAME, resolveAutoBackupTarget, resolveStudioStorage } from '../server/storagePaths';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { must } from './testHelpers.ts';

test('only the main studio backs up into Documents; tests and other data folders never do', () => {
  assert.deepEqual(resolveAutoBackupTarget({ NODE_ENV: 'test' }).enabled, false);
  assert.deepEqual(resolveAutoBackupTarget({ TECHPACK_AUTO_BACKUP: 'off' }).enabled, false);
  assert.deepEqual(resolveAutoBackupTarget({}), {
    enabled: true,
    directory: path.join(os.homedir(), 'Documents', AUTO_BACKUP_FOLDER_NAME),
  });
  assert.deepEqual(resolveAutoBackupTarget({ NODE_ENV: 'development' }), {
    enabled: true,
    directory: path.join(os.homedir(), 'Documents', 'Tech Pack Studio Backups'),
  });
  assert.deepEqual(resolveAutoBackupTarget({ TECHPACK_DATA_DIR: '/tmp/scratch-studio' }), {
    enabled: true,
    directory: '/tmp/scratch-studio/auto-backups',
  });
  assert.deepEqual(
    resolveAutoBackupTarget({ TECHPACK_DATA_DIR: '/tmp/x', TECHPACK_AUTO_BACKUP_DIR: '/tmp/elsewhere' }),
    { enabled: true, directory: '/tmp/elsewhere' },
  );
  assert.equal(resolveAutoBackupTarget({ TECHPACK_DB_PATH: ':memory:' }).enabled, false);
  // A test that loads the server without a data folder gets a throwaway one, never .data/storage.
  const testStorage = resolveStudioStorage({ NODE_ENV: 'test' });
  assert.ok(testStorage.database.startsWith(os.tmpdir()), testStorage.database);
  assert.equal(resolveStudioStorage({}).database, path.resolve('.data/storage/techpack.sqlite'));
});

function studio() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-autobackup-'));
  const databasePath = path.join(root, 'data', 'techpack.sqlite');
  const attachmentsDir = path.join(root, 'data', 'attachments');
  fs.mkdirSync(path.join(attachmentsDir, 'projects', 'prj_dev_starter_01'), { recursive: true });
  const store = new SqliteTechPackStore(databasePath);
  store.seedDevelopmentStarterIfEmpty();
  let clock = new Date('2026-11-29T09:00:00.000Z').getTime();
  const lines: string[] = [];
  const make = (keep = 14) =>
    new AutoBackupService({
      databasePath,
      attachmentsDir,
      directory: path.join(root, 'Backups'),
      keep,
      keepFailed: 2,
      now: () => new Date(clock),
      log: (line) => lines.push(line),
    });
  return {
    root,
    store,
    attachmentsDir,
    databasePath,
    make,
    lines,
    tick: (ms = 1000) => {
      clock += ms;
    },
  };
}

test('a backup copies the database and files, passes its restore test, and reuses unchanged files', async () => {
  const s = studio();
  try {
    const photo = path.join(s.attachmentsDir, 'projects', 'prj_dev_starter_01', 'sample-photo.jpg');
    fs.writeFileSync(photo, Buffer.alloc(4096, 1));
    // A pack points to a file the studio no longer has: reported, but the copy is still good.
    s.store.driver.exec(`INSERT INTO project_assets (id, project_id, organization_id, uploaded_by_user_id, file_name, sanitized_name, mime_type, size_bytes, sha256_hex, r2_object_key, created_at)
      VALUES ('ast_gone', 'prj_dev_starter_01', 'org_customer_alpha', 'usr_cust_alpha_01', 'gone.png', 'gone.png', 'image/png', 1, 'x', 'projects/prj_dev_starter_01/gone.png', '2026-11-29T00:00:00Z')`);
    const service = s.make();

    const first = await service.runBackup('start');
    const folder = path.join(s.root, 'Backups', first.folderName);
    assert.equal(first.restoreCheck.passed, true, first.restoreCheck.problems.join('; '));
    assert.match(first.folderName, /^\d{4}-\d{2}-\d{2}_\d{6}_start$/);
    assert.equal(first.restoreCheck.integrityCheck, 'ok');
    assert.equal(first.restoreCheck.counts.projects, 1);
    assert.equal(first.restoreCheck.projectsAfterOpen, 1);
    assert.deepEqual(first.restoreCheck.referencedFilesMissing, ['projects/prj_dev_starter_01/gone.png']);
    assert.equal(first.restoreCheck.filesVerified, 1);
    assert.equal(fs.statSync(path.join(folder, 'techpack.sqlite')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.join(s.root, 'Backups')).mode & 0o777, 0o700);
    assert.equal(fs.existsSync(path.join(folder, 'techpack.sqlite-wal')), false, 'the copy is one self-contained file');
    assert.ok(!fs.readdirSync(path.join(s.root, 'Backups')).some((name) => name.startsWith('.in-progress-')));

    s.tick();
    const second = await service.runBackup('scheduled');
    assert.equal(second.files[0].linkedFromPrevious, true);
    const a = fs.statSync(path.join(folder, 'files', 'projects', 'prj_dev_starter_01', 'sample-photo.jpg'));
    const b = fs.statSync(
      path.join(s.root, 'Backups', second.folderName, 'files', 'projects', 'prj_dev_starter_01', 'sample-photo.jpg'),
    );
    assert.equal(a.ino, b.ino, 'an unchanged file is stored once');

    fs.writeFileSync(photo, Buffer.alloc(4096, 2));
    s.tick();
    const third = await service.runBackup('scheduled');
    assert.equal(third.files[0].linkedFromPrevious, false, 'a changed file is copied');
    assert.equal(third.restoreCheck.passed, true);
    assert.match(must(s.lines.at(-1)), /restore test passed/);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('only the newest 14 good backups are kept, and nothing the service did not make is removed', async () => {
  const s = studio();
  try {
    const service = s.make(3);
    const backups = path.join(s.root, 'Backups');
    fs.mkdirSync(backups, { recursive: true });
    fs.mkdirSync(path.join(backups, 'My own notes'));
    fs.writeFileSync(path.join(backups, 'readme.txt'), 'keep me');
    fs.mkdirSync(path.join(backups, '2020-01-01_000000_manual'), { recursive: true });
    for (let i = 0; i < 5; i++) {
      s.tick();
      await service.runBackup('scheduled');
    }
    const names = fs.readdirSync(backups).sort();
    assert.equal(names.filter((name) => /_scheduled$/.test(name)).length, 3);
    assert.ok(names.includes('My own notes') && names.includes('readme.txt'));
    assert.ok(names.includes('2020-01-01_000000_manual'), 'a look-alike folder without a manifest is left alone');
    assert.equal(service.list().filter((entry) => entry.passed).length, 3);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('a pack that cannot be read makes the backup fail loudly; a damaged copy fails its restore test', async () => {
  const s = studio();
  try {
    const service = s.make();
    const good = await service.runBackup('start');
    s.store.driver.exec(`UPDATE projects SET payload_json = '{"broken": true}' WHERE id = 'prj_dev_starter_01'`);
    s.tick();
    const bad = await service.runBackup('scheduled');
    assert.equal(bad.restoreCheck.passed, false);
    assert.match(bad.folderName, /_FAILED$/);
    assert.deepEqual(bad.restoreCheck.unreadablePacks, ['prj_dev_starter_01']);
    assert.match(must(s.lines.at(-1)), /^BACKUP FAILED/);
    assert.equal(
      service.list().find((entry) => entry.passed)?.folderName,
      good.folderName,
      'the last good backup is still the latest good one',
    );

    const damaged = path.join(s.root, 'damaged');
    fs.cpSync(path.join(s.root, 'Backups', good.folderName), damaged, { recursive: true });
    const file = path.join(damaged, 'techpack.sqlite');
    const bytes = fs.readFileSync(file);
    bytes.fill(0x41, 4096, bytes.length);
    fs.writeFileSync(file, bytes);
    assert.equal(testRestoreBackup(damaged, good.files).passed, false);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('backups are due every 6 hours by the clock, run one at a time, and keep up with saves', async () => {
  const s = studio();
  try {
    const service = s.make();
    assert.equal(service.isDue(), true, 'no backup yet');
    await service.runBackup('start');
    s.tick(BACKUP_INTERVAL_MS - 60_000);
    assert.equal(service.isDue(), false);
    s.tick(60_000);
    assert.equal(service.isDue(), true);

    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await s.store.getProjectById(customer, 'prj_dev_starter_01');
    const [one, two] = await Promise.all([
      service.runBackup('manual'),
      service.runBackup('manual'),
      s.store.updateProject(customer, {
        project: { ...project, style: { ...project.style, styleName: 'Saved during a backup' } },
      }),
    ]);
    assert.notEqual(one.folderName, two.folderName);
    assert.equal(one.restoreCheck.passed && two.restoreCheck.passed, true);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('staff and admins see the backups; only an admin starts one; customers are refused', async () => {
  const s = studio();
  const service = s.make();
  const app = createTechPackExpressApp({
    projectStore: s.store,
    r2Driver: new EphemeralFilesystemR2Driver(s.attachmentsDir),
    autoBackup: service,
    env: { NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'true' },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = (who: string, method = 'GET') =>
    fetch(`${base}/api/v1/system/backups`, {
      method,
      headers: { connection: 'close', 'x-dev-actor-fixture': who, 'content-type': 'application/json' },
    });
  try {
    assert.equal((await call('customer_alpha')).status, 403);
    assert.equal((await call('run_staff', 'POST')).status, 403);
    const started = await call('run_admin', 'POST');
    assert.equal(started.status, 201);
    assert.equal((await started.json()).passed, true);
    const listed = await (await call('run_staff')).json();
    assert.equal(listed.enabled, true);
    assert.equal(listed.backups.length, 1);
    assert.equal(listed.backups[0].reason, 'manual');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});
