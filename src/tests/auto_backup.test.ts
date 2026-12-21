import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createTechPackExpressApp } from '../../server';
import {
  AutoBackupService,
  BACKUP_INTERVAL_MS,
  folderNamesAsync,
  IN_PROGRESS_PREFIX,
  isManagedBackupFolderName,
  listSummariesAsync,
  pruneAsync,
  readManifestAsync,
  STALE_IN_PROGRESS_MS,
  testRestoreBackup,
} from '../server/autoBackupService';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { AUTO_BACKUP_FOLDER_NAME, resolveAutoBackupTarget, resolveStudioStorage } from '../server/storagePaths';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { must } from './testHelpers';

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
    assert.match(must(s.lines.at(-1), 'last log line'), /restore test passed/);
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
    assert.match(must(s.lines.at(-1), 'last failure log line'), /^BACKUP FAILED/);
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

test('runBackup keeps main-thread event-loop stalls below 25 ms on a seeded dataset with multi-MB attachments', async () => {
  const s = studio();
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    for (let i = 0; i < 4; i++) {
      const created = await s.store.createProject(actor, {
        styleName: `Bench Style ${i}`,
        styleCode: `BN-${i}`,
        categoryId: 'tshirts_polos',
      });
      for (let r = 0; r < 3; r++) {
        await s.store.updateProject(actor, {
          project: { ...created, style: { ...created.style, styleName: `Bench Style ${i} r${r}` } },
        });
      }
    }
    for (let f = 0; f < 4; f++) {
      const filePath = path.join(s.attachmentsDir, 'projects', 'prj_dev_starter_01', `asset-${f}.bin`);
      fs.writeFileSync(filePath, Buffer.alloc(4 * 1024 * 1024, f + 1));
    }

    const service = s.make();
    const histogram = monitorEventLoopDelay({ resolution: 1 });
    histogram.enable();
    const manifest = await service.runBackup('manual');
    await new Promise((resolve) => setTimeout(resolve, 20));
    histogram.disable();

    const maxDelayMs = histogram.max / 1e6;
    assert.equal(manifest.restoreCheck.passed, true, manifest.restoreCheck.problems.join('; '));
    assert.equal(manifest.files.length, 4);
    assert.ok(maxDelayMs < 25, `Expected max event-loop delay < 25 ms, got ${maxDelayMs.toFixed(2)} ms`);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('concurrent HTTP requests complete without waiting for an in-flight POST /api/v1/system/backups', async () => {
  const s = studio();
  for (let f = 0; f < 4; f++) {
    const filePath = path.join(s.attachmentsDir, 'projects', 'prj_dev_starter_01', `concurrent-${f}.bin`);
    fs.writeFileSync(filePath, Buffer.alloc(4 * 1024 * 1024, f + 10));
  }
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
  const headers = (who: string) => ({
    connection: 'close',
    'x-dev-actor-fixture': who,
    'content-type': 'application/json',
  });
  try {
    let backupFinishedAt = 0;
    const backupPromise = fetch(`${base}/api/v1/system/backups`, {
      method: 'POST',
      headers: headers('run_admin'),
    }).then(async (res) => {
      backupFinishedAt = performance.now();
      return { status: res.status, body: await res.json() };
    });

    // Give the manual backup request a brief moment to enter the worker thread.
    await new Promise((resolve) => setTimeout(resolve, 30));

    const concurrentFinishedAt: number[] = [];
    const concurrentResponses = await Promise.all([
      fetch(`${base}/api/v1/projects`, { headers: headers('run_staff') }).then((res) => {
        concurrentFinishedAt.push(performance.now());
        return res.status;
      }),
      fetch(`${base}/api/v1/system/backups`, { headers: headers('run_staff') }).then((res) => {
        concurrentFinishedAt.push(performance.now());
        return res.status;
      }),
      fetch(`${base}/api/v1/projects`, { headers: headers('customer_alpha') }).then((res) => {
        concurrentFinishedAt.push(performance.now());
        return res.status;
      }),
    ]);

    const backupResult = await backupPromise;
    assert.equal(backupResult.status, 201);
    assert.equal(backupResult.body.passed, true);
    assert.deepEqual(concurrentResponses, [200, 200, 200]);
    for (const finishedAt of concurrentFinishedAt) {
      assert.ok(
        finishedAt < backupFinishedAt,
        `Expected concurrent HTTP request (${finishedAt.toFixed(1)} ms) to finish before backup (${backupFinishedAt.toFixed(1)} ms)`,
      );
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('a failing or crashing worker creates a _FAILED folder with error.txt, releases the lock, and allows subsequent backups', async () => {
  const s = studio();
  try {
    const realWorkerUrl = pathToFileURL(path.resolve('src/server/autoBackupWorker.ts')).href;
    const modeFile = path.join(s.root, 'worker-mode.txt');
    const flakyWorkerPath = path.join(s.root, 'flaky-worker.mjs');
    fs.writeFileSync(
      flakyWorkerPath,
      [
        `import fs from 'node:fs';`,
        `const mode = fs.readFileSync(${JSON.stringify(modeFile)}, 'utf8').trim();`,
        `if (mode === 'throw') throw new Error('Simulated worker uncaught crash');`,
        `if (mode === 'exit') process.exit(1);`,
        `await import(${JSON.stringify(realWorkerUrl)});`,
      ].join('\n'),
    );

    const service = new AutoBackupService({
      databasePath: s.databasePath,
      attachmentsDir: s.attachmentsDir,
      directory: path.join(s.root, 'Backups'),
      keep: 14,
      keepFailed: 5,
      now: () => new Date('2026-11-29T10:00:00.000Z'),
      log: (line) => s.lines.push(line),
      workerUrl: flakyWorkerPath,
    });

    // 1. Uncaught exception inside worker
    fs.writeFileSync(modeFile, 'throw');
    await assert.rejects(() => service.runBackup('manual'), /Simulated worker uncaught crash/);

    const backupsDir = path.join(s.root, 'Backups');
    let entries = fs.readdirSync(backupsDir).sort();
    assert.ok(!entries.some((name) => name.startsWith('.in-progress-')), 'no in-progress folder remains after throw');
    const failedAfterThrow = entries.find((name) => name.endsWith('_FAILED'));
    assert.ok(failedAfterThrow, 'expected a _FAILED folder after worker throw');
    const errorTxt1 = fs.readFileSync(path.join(backupsDir, failedAfterThrow, 'error.txt'), 'utf8');
    assert.match(errorTxt1, /Simulated worker uncaught crash/);

    // 2. Abnormal process.exit(1) inside worker without posting a message
    fs.writeFileSync(modeFile, 'exit');
    await assert.rejects(() => service.runBackup('manual'), /exited unexpectedly with code 1/);

    entries = fs.readdirSync(backupsDir).sort();
    assert.ok(!entries.some((name) => name.startsWith('.in-progress-')), 'no in-progress folder remains after exit');
    const failedFolders = entries.filter((name) => name.endsWith('_FAILED'));
    assert.equal(failedFolders.length, 2, 'expected second _FAILED folder after abnormal exit');
    const failedAfterExit = failedFolders.find((name) => name !== failedAfterThrow);
    assert.ok(failedAfterExit, 'expected a distinct _FAILED folder after abnormal exit');
    const errorTxt2 = fs.readFileSync(path.join(backupsDir, failedAfterExit, 'error.txt'), 'utf8');
    assert.match(errorTxt2, /exited unexpectedly with code 1/);

    // 3. Subsequent backup on the same service instance succeeds (lock was released)
    fs.writeFileSync(modeFile, 'ok');
    const recovered = await service.runBackup('manual');
    assert.equal(recovered.restoreCheck.passed, true, recovered.restoreCheck.problems.join('; '));
    assert.ok(!recovered.folderName.endsWith('_FAILED'));
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('list(), listAsync(), and worker-cached summaries match for passing, failed, and manifest-missing folders', async () => {
  const s = studio();
  try {
    const backupsDir = path.join(s.root, 'Backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    // Managed folder without a manifest.json and an unmanaged folder that should be ignored.
    const missingManifestFolder = '2020-01-01_000000_manual';
    fs.mkdirSync(path.join(backupsDir, missingManifestFolder), { recursive: true });
    fs.mkdirSync(path.join(backupsDir, 'Notes'), { recursive: true });

    const service = s.make();
    const passing = await service.runBackup('start');

    // Break a pack so the next backup produces a _FAILED folder with a readable manifest.
    s.store.driver.exec(`UPDATE projects SET payload_json = '{"broken": true}' WHERE id = 'prj_dev_starter_01'`);
    s.tick();
    const failed = await service.runBackup('scheduled');
    assert.equal(failed.restoreCheck.passed, false);

    // Worker-cached summaries returned by list() right after runBackup().
    const workerCachedSummaries = service.list();
    // Mutating returned problems must not mutate the internal cache.
    workerCachedSummaries[0].problems.push('mutated');

    const freshService = s.make();
    const syncSummaries = freshService.list();
    const asyncSummaries = await freshService.listAsync();
    const helperSummaries = await listSummariesAsync(backupsDir);

    // Re-read cached summaries from original service to confirm defensive cloning held.
    const cachedAgain = service.list();
    assert.deepEqual(cachedAgain, syncSummaries);
    assert.deepEqual(asyncSummaries, syncSummaries);
    assert.deepEqual(helperSummaries, syncSummaries);

    assert.deepEqual(
      syncSummaries.map((entry) => entry.folderName),
      [failed.folderName, passing.folderName, missingManifestFolder],
    );
    assert.equal(syncSummaries[0].passed, false);
    assert.ok(syncSummaries[0].problems.length > 0);
    assert.equal(syncSummaries[1].passed, true);
    assert.deepEqual(syncSummaries[1].problems, []);
    assert.equal(syncSummaries[2].passed, false);
    assert.equal(syncSummaries[2].reason, 'manual');
    assert.equal(syncSummaries[2].createdAt, '');
    assert.deepEqual(syncSummaries[2].problems, ['No readable manifest']);

    // Verify exported folder and manifest helpers directly.
    assert.equal(isManagedBackupFolderName(passing.folderName), true);
    assert.equal(isManagedBackupFolderName('Notes'), false);
    assert.deepEqual(await folderNamesAsync(backupsDir), [
      missingManifestFolder,
      passing.folderName,
      failed.folderName,
    ]);
    assert.equal((await readManifestAsync(path.join(backupsDir, passing.folderName)))?.folderName, passing.folderName);
    assert.equal(await readManifestAsync(path.join(backupsDir, missingManifestFolder)), null);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('prune() and worker pruning remove identical excess passing, failed, and stale .in-progress- directories', async () => {
  const s = studio();
  try {
    const seedBackupsDir = async (dir: string, nowMs: number) => {
      const seeder = new AutoBackupService({
        databasePath: s.databasePath,
        attachmentsDir: s.attachmentsDir,
        directory: dir,
        keep: 10,
        keepFailed: 10,
        now: () => new Date(nowMs),
        log: () => undefined,
      });
      // Create 3 passing backups by cloning a real passing backup manifest/folder.
      const base = await seeder.runBackup('start');
      const basePath = path.join(dir, base.folderName);
      const goodNames = ['2026-11-28_090000_scheduled', '2026-11-28_100000_scheduled', '2026-11-28_110000_scheduled'];
      for (const name of goodNames) {
        fs.cpSync(basePath, path.join(dir, name), { recursive: true });
      }
      fs.rmSync(basePath, { recursive: true, force: true });

      // Create 3 failed folders (keepFailed = 1 should drop the oldest 2).
      const failedNames = [
        '2026-11-28_090000_manual_FAILED',
        '2026-11-28_100000_manual_FAILED',
        '2026-11-28_110000_manual_FAILED',
      ];
      for (const name of failedNames) {
        fs.mkdirSync(path.join(dir, name), { recursive: true });
      }

      // Manifest-less managed folder and unmanaged folder should be preserved.
      fs.mkdirSync(path.join(dir, '2020-01-01_000000_manual'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'CustomNotes'), { recursive: true });

      // One stale .in-progress- directory and one fresh .in-progress- directory.
      const staleDir = path.join(dir, `${IN_PROGRESS_PREFIX}2026-11-26_000000_manual`);
      const freshDir = path.join(dir, `${IN_PROGRESS_PREFIX}2026-11-29_085900_manual`);
      fs.mkdirSync(staleDir, { recursive: true });
      fs.mkdirSync(freshDir, { recursive: true });
      const staleTime = new Date(nowMs - STALE_IN_PROGRESS_MS - 60_000);
      const freshTime = new Date(nowMs - 60_000);
      fs.utimesSync(staleDir, staleTime, staleTime);
      fs.utimesSync(freshDir, freshTime, freshTime);
    };

    const nowMs = new Date('2026-11-29T09:00:00.000Z').getTime();
    const syncDir = path.join(s.root, 'BackupsSync');
    const asyncDir = path.join(s.root, 'BackupsAsync');
    const workerDir = path.join(s.root, 'BackupsWorker');
    await seedBackupsDir(syncDir, nowMs);
    await seedBackupsDir(asyncDir, nowMs);
    await seedBackupsDir(workerDir, nowMs);

    const syncService = new AutoBackupService({
      databasePath: s.databasePath,
      attachmentsDir: s.attachmentsDir,
      directory: syncDir,
      keep: 1,
      keepFailed: 1,
      now: () => new Date(nowMs),
      log: () => undefined,
    });

    const removedBySync = syncService.prune().sort();
    const removedByAsync = (await pruneAsync(asyncDir, 1, 1, nowMs)).sort();

    assert.deepEqual(removedBySync, removedByAsync);
    assert.deepEqual(removedBySync, [
      `${IN_PROGRESS_PREFIX}2026-11-26_000000_manual`,
      '2026-11-28_090000_manual_FAILED',
      '2026-11-28_090000_scheduled',
      '2026-11-28_100000_manual_FAILED',
      '2026-11-28_100000_scheduled',
    ]);
    assert.deepEqual(fs.readdirSync(syncDir).sort(), fs.readdirSync(asyncDir).sort());
    assert.deepEqual(fs.readdirSync(syncDir).sort(), [
      `${IN_PROGRESS_PREFIX}2026-11-29_085900_manual`,
      '2020-01-01_000000_manual',
      '2026-11-28_110000_manual_FAILED',
      '2026-11-28_110000_scheduled',
      'CustomNotes',
    ]);

    // Worker runBackup() with keep=2 (the 1 existing newest + 1 newly created) and keepFailed=1
    // should prune the same excess passing, excess failed, and stale .in-progress- directories.
    const workerService = new AutoBackupService({
      databasePath: s.databasePath,
      attachmentsDir: s.attachmentsDir,
      directory: workerDir,
      keep: 2,
      keepFailed: 1,
      now: () => new Date(nowMs),
      log: () => undefined,
    });
    const created = await workerService.runBackup('manual');
    assert.equal(created.restoreCheck.passed, true);
    assert.deepEqual(fs.readdirSync(workerDir).sort(), [
      `${IN_PROGRESS_PREFIX}2026-11-29_085900_manual`,
      '2020-01-01_000000_manual',
      '2026-11-28_110000_manual_FAILED',
      '2026-11-28_110000_scheduled',
      created.folderName,
      'CustomNotes',
    ]);

    // Missing directories are ignored safely by both prune() and pruneAsync().
    const missingDir = path.join(s.root, 'DoesNotExist');
    const missingService = new AutoBackupService({
      databasePath: s.databasePath,
      attachmentsDir: s.attachmentsDir,
      directory: missingDir,
      keep: 1,
      keepFailed: 1,
      now: () => new Date(nowMs),
      log: () => undefined,
    });
    assert.deepEqual(missingService.prune(), []);
    assert.deepEqual(await pruneAsync(missingDir, 1, 1, nowMs), []);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});
