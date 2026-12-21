import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createTechPackExpressApp } from '../../server';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { DevelopmentBackupRecoveryService } from '../server/devBackupService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';

function createTempStudio() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'run-devbackup-'));
  const databasePath = path.join(root, 'data', 'techpack.sqlite');
  const r2PreviewDir = path.join(root, 'data', 'r2-preview');
  const checkpointDir = path.join(root, 'checkpoints');
  fs.mkdirSync(path.join(r2PreviewDir, 'objects', 'projects', 'prj_dev_starter_01'), { recursive: true });
  const store = new SqliteTechPackStore(databasePath);
  store.seedDevelopmentStarterIfEmpty();
  return {
    root,
    databasePath,
    r2PreviewDir,
    checkpointDir,
    store,
    makeService(workerUrl?: URL | string) {
      return new DevelopmentBackupRecoveryService(databasePath, r2PreviewDir, checkpointDir, workerUrl);
    },
  };
}

function seedDiskAsset(
  databasePath: string,
  r2PreviewDir: string,
  assetId: string,
  fileName: string,
  bytes: Buffer,
): string {
  const r2ObjectKey = `projects/prj_dev_starter_01/${fileName}`;
  const fullPath = path.join(r2PreviewDir, 'objects', r2ObjectKey);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, bytes);
  const sha256Hex = crypto.createHash('sha256').update(bytes).digest('hex');
  const db = new DatabaseSync(databasePath);
  try {
    db.prepare(
      `INSERT INTO project_assets (
        id, project_id, organization_id, uploaded_by_user_id, file_name, sanitized_name,
        mime_type, size_bytes, sha256_hex, r2_object_key, created_at
      ) VALUES (?, 'prj_dev_starter_01', 'org_customer_alpha', 'usr_cust_alpha_01', ?, ?, 'application/octet-stream', ?, ?, ?, ?)`,
    ).run(assetId, fileName, fileName, bytes.byteLength, sha256Hex, r2ObjectKey, new Date().toISOString());
  } finally {
    db.close();
  }
  return sha256Hex;
}

test('async dev backup matches sync manifest parity, enforces 0600 permissions, scrubs all secrets, and verifies isolated restore', async () => {
  const s = createTempStudio();
  try {
    const secretHashMarker = 'SCRYPT_ASYNC_SECRET_HASH_MARKER_8811';
    const secretSaltMarker = 'SCRYPT_ASYNC_SECRET_SALT_MARKER_7722';
    const secretSessionHash = 'SESSION_ASYNC_SECRET_HASH_6633';
    const secretInviteHash = 'INVITE_ASYNC_SECRET_HASH_5544';
    const secretRecoveryHash = 'RECOVERY_ASYNC_SECRET_HASH_4455';
    const secretOutboxToken = 'OUTBOX_ASYNC_RAW_TOKEN_3366';
    const nowIso = new Date().toISOString();

    const seedDb = new DatabaseSync(s.databasePath);
    try {
      seedDb
        .prepare(
          `INSERT INTO users (id, email, display_name, role, organization_id, organization_name, password_hash, password_salt, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
        )
        .run(
          'usr_async_sec_01',
          'async-sec@runapparel.test',
          'Async Sec Admin',
          'admin',
          'org_customer_alpha',
          'Alpha Athletics Studio',
          secretHashMarker,
          secretSaltMarker,
          nowIso,
          nowIso,
        );
      seedDb
        .prepare(
          `INSERT INTO sessions (id, user_id, organization_id, role, token_hash, csrf_token, ip_address, user_agent, created_at, expires_at, last_active_at)
           VALUES (?, 'usr_async_sec_01', 'org_customer_alpha', 'admin', ?, 'csrf_async_secret_01', '127.0.0.1', 'node-test', ?, '2029-01-01T00:00:00.000Z', ?)`,
        )
        .run('ses_async_01', secretSessionHash, nowIso, nowIso);
      seedDb
        .prepare(
          `INSERT INTO invitations (id, email, role, organization_id, organization_name, token_hash, invited_by_user_id, status, created_at, expires_at)
           VALUES (?, 'invitee@async.test', 'customer', 'org_customer_alpha', 'Alpha Athletics Studio', ?, 'usr_async_sec_01', 'pending', ?, '2029-01-01T00:00:00.000Z')`,
        )
        .run('inv_async_01', secretInviteHash, nowIso);
      seedDb
        .prepare(
          `INSERT INTO password_recovery_tokens (id, user_id, token_hash, created_at, expires_at)
           VALUES (?, 'usr_async_sec_01', ?, ?, '2029-01-01T00:00:00.000Z')`,
        )
        .run('rec_async_01', secretRecoveryHash, nowIso);
      seedDb
        .prepare(
          `INSERT INTO dev_email_outbox (id, recipient_email, subject, template_type, preview_body_text, action_token_preview_only, created_at)
           VALUES (?, 'invitee@async.test', 'Async Secret Invite', 'invitation', 'https://example.test/invite?token=${secretOutboxToken}', ?, ?)`,
        )
        .run('eml_async_01', secretOutboxToken, nowIso);
    } finally {
      seedDb.close();
    }

    const assetSha = seedDiskAsset(
      s.databasePath,
      s.r2PreviewDir,
      'ast_async_parity_01',
      'parity.bin',
      Buffer.from('parity-check-payload-bytes'),
    );

    const syncSvc = new DevelopmentBackupRecoveryService(
      s.databasePath,
      s.r2PreviewDir,
      path.join(s.root, 'checkpoints-sync'),
    );
    const asyncSvc = s.makeService();

    const syncOut = syncSvc.createConsistentDevelopmentBackup('parity');
    const asyncOut = await asyncSvc.createConsistentDevelopmentBackupAsync('parity');

    // Manifest format & parity assertions
    assert.equal(asyncOut.manifest.manifestFormat, 'run-apparel-dev-backup-v1');
    assert.equal(asyncOut.manifest.integrityCheck, 'ok');
    assert.equal(asyncOut.manifest.journalMode, syncOut.manifest.journalMode);
    assert.deepEqual(asyncOut.manifest.counts, syncOut.manifest.counts);
    assert.deepEqual(asyncOut.manifest.preservedProjectIds, syncOut.manifest.preservedProjectIds);
    assert.deepEqual(asyncOut.manifest.assetsManifest, syncOut.manifest.assetsManifest);
    assert.equal(asyncOut.manifest.assetsManifest.length, 1);
    assert.equal(asyncOut.manifest.assetsManifest[0].verifiedDiskSha256Hex, assetSha);
    assert.equal(asyncOut.manifest.assetsManifest[0].integrityMatch, true);
    assert.deepEqual(
      asyncOut.manifest.rawSecuritySnapshotClassification,
      syncOut.manifest.rawSecuritySnapshotClassification,
    );
    assert.deepEqual(asyncOut.manifest.securityRedactionPolicy, syncOut.manifest.securityRedactionPolicy);

    // 0600 file permissions on raw snapshot, sanitized derivative, and latest-dev-checkpoint.json
    for (const filePath of [asyncOut.sqliteSnapshotPath, asyncOut.sanitizedSqliteDerivativePath, asyncOut.bundlePath]) {
      const modeOctal = (fs.statSync(filePath).mode & 0o777).toString(8);
      assert.equal(modeOctal, '600', `Expected 0600 mode on ${filePath}, got ${modeOctal}`);
    }

    // Sanitized derivative verification & zero leaked secret bytes
    assert.equal(asyncOut.manifest.sanitizedSqliteVerification.isFullySanitized, true);
    assert.equal(asyncOut.manifest.sanitizedSqliteVerification.sqliteIntegrityCheck, 'ok');
    assert.equal(asyncOut.manifest.sanitizedSqliteVerification.fileModeOctal, '600');

    const sanitizedUtf8 = fs.readFileSync(asyncOut.sanitizedSqliteDerivativePath, 'utf8');
    const bundleUtf8 = fs.readFileSync(asyncOut.bundlePath, 'utf8');
    for (const marker of [
      secretHashMarker,
      secretSaltMarker,
      secretSessionHash,
      secretInviteHash,
      secretRecoveryHash,
      secretOutboxToken,
    ]) {
      assert.equal(sanitizedUtf8.includes(marker), false, `Secret leaked in sanitized SQLite: ${marker}`);
      assert.equal(bundleUtf8.includes(marker), false, `Secret leaked in checkpoint JSON: ${marker}`);
    }

    // Verify isolated restore asynchronously
    const restoreReport = await asyncSvc.verifyIsolatedRestoreAsync(asyncOut.sqliteSnapshotPath);
    assert.equal(restoreReport.sqliteIntegrityCheck, 'ok');
    assert.equal(restoreReport.starterProjectPreserved, true);
    assert.equal(restoreReport.starterProjectOwnerUnchanged, true);
    assert.equal(restoreReport.cleanedUpIsolatedDb, true);
    assert.equal(fs.existsSync(restoreReport.isolatedDbPath), false);

    // Ensure no leftover .work or isolated_verify temp files remain
    const checkpointEntries = fs.readdirSync(s.checkpointDir);
    assert.equal(
      checkpointEntries.some(
        (name) => name.startsWith('isolated_verify_') || name.startsWith('.latest-dev-checkpoint'),
      ),
      false,
      `Unexpected leftover temp files in checkpointDir: ${checkpointEntries.join(', ')}`,
    );
    const sanitizedEntries = fs.readdirSync(path.join(s.checkpointDir, 'sanitized'));
    assert.equal(
      sanitizedEntries.some((name) => name.endsWith('.work')),
      false,
      `Unexpected leftover .work file in sanitizedDir: ${sanitizedEntries.join(', ')}`,
    );
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('createConsistentDevelopmentBackupAsync and verifyIsolatedRestoreAsync keep event-loop delay below 25 ms on a multi-MB dataset', async () => {
  const s = createTempStudio();
  try {
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    for (let i = 0; i < 4; i++) {
      const created = await s.store.createProject(actor, {
        styleName: `Dev Backup Bench ${i}`,
        styleCode: `DB-${i}`,
        categoryId: 'tshirts_polos',
      });
      for (let r = 0; r < 3; r++) {
        await s.store.updateProject(actor, {
          project: { ...created, style: { ...created.style, styleName: `Dev Backup Bench ${i} r${r}` } },
        });
      }
    }
    for (let f = 0; f < 4; f++) {
      seedDiskAsset(
        s.databasePath,
        s.r2PreviewDir,
        `ast_bench_${f}`,
        `bench-asset-${f}.bin`,
        Buffer.alloc(4 * 1024 * 1024, f + 1),
      );
    }

    const service = s.makeService();
    const histogram = monitorEventLoopDelay({ resolution: 1 });
    histogram.enable();
    const backupOut = await service.createConsistentDevelopmentBackupAsync('latency-bench');
    const restoreOut = await service.verifyIsolatedRestoreAsync(backupOut.sqliteSnapshotPath);
    await new Promise((resolve) => setTimeout(resolve, 20));
    histogram.disable();

    const maxDelayMs = histogram.max / 1e6;
    assert.equal(backupOut.manifest.integrityCheck, 'ok');
    assert.equal(backupOut.manifest.assetsManifest.length, 4);
    assert.equal(
      backupOut.manifest.assetsManifest.every((a) => a.integrityMatch),
      true,
    );
    assert.equal(restoreOut.sqliteIntegrityCheck, 'ok');
    assert.ok(maxDelayMs < 25, `Expected max event-loop delay < 25 ms, got ${maxDelayMs.toFixed(2)} ms`);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('concurrent HTTP requests complete without waiting for an in-flight POST /api/v1/system/dev-backup and admin RBAC is enforced', async () => {
  const s = createTempStudio();
  for (let f = 0; f < 4; f++) {
    seedDiskAsset(
      s.databasePath,
      s.r2PreviewDir,
      `ast_http_${f}`,
      `http-asset-${f}.bin`,
      Buffer.alloc(4 * 1024 * 1024, f + 20),
    );
  }
  const devBackup = s.makeService();
  const app = createTechPackExpressApp({
    projectStore: s.store,
    r2Driver: new EphemeralFilesystemR2Driver(s.r2PreviewDir),
    autoBackup: null,
    devBackup,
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
    // Role enforcement: customer and staff are refused
    assert.equal(
      (await fetch(`${base}/api/v1/system/dev-backup`, { method: 'POST', headers: headers('customer_alpha') })).status,
      403,
    );
    assert.equal(
      (await fetch(`${base}/api/v1/system/dev-backup`, { method: 'POST', headers: headers('run_staff') })).status,
      403,
    );

    let backupFinishedAt = 0;
    const backupPromise = fetch(`${base}/api/v1/system/dev-backup`, {
      method: 'POST',
      headers: headers('run_admin'),
      body: JSON.stringify({ label: 'http-concurrency' }),
    }).then(async (res) => {
      backupFinishedAt = performance.now();
      return { status: res.status, body: await res.json() };
    });

    // Give the dev-backup request a brief moment to enter the worker thread.
    await new Promise((resolve) => setTimeout(resolve, 30));

    const concurrentFinishedAt: number[] = [];
    const concurrentResponses = await Promise.all([
      fetch(`${base}/api/v1/projects`, { headers: headers('run_staff') }).then((res) => {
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
    assert.equal(backupResult.body.manifest.manifestFormat, 'run-apparel-dev-backup-v1');
    assert.equal(backupResult.body.manifest.integrityCheck, 'ok');
    assert.equal(backupResult.body.isolatedRestoreVerification.sqliteIntegrityCheck, 'ok');
    assert.deepEqual(concurrentResponses, [200, 200]);

    for (const finishedAt of concurrentFinishedAt) {
      assert.ok(
        finishedAt < backupFinishedAt,
        `Expected concurrent HTTP request (${finishedAt.toFixed(1)} ms) to finish before dev backup (${backupFinishedAt.toFixed(1)} ms)`,
      );
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});

test('parallel createConsistentDevelopmentBackupAsync calls serialize cleanly and failing workers release the lock without truncating latest-dev-checkpoint.json', async () => {
  const s = createTempStudio();
  try {
    const realWorkerUrl = pathToFileURL(path.resolve('src/server/devBackupWorker.ts')).href;
    const modeFile = path.join(s.root, 'worker-mode.txt');
    const flakyWorkerPath = path.join(s.root, 'flaky-dev-worker.mjs');
    fs.writeFileSync(
      flakyWorkerPath,
      [
        `import fs from 'node:fs';`,
        `const mode = fs.readFileSync(${JSON.stringify(modeFile)}, 'utf8').trim();`,
        `if (mode === 'throw') throw new Error('Simulated dev backup worker crash');`,
        `if (mode === 'exit') process.exit(1);`,
        `await import(${JSON.stringify(realWorkerUrl)});`,
      ].join('\n'),
    );

    const service = s.makeService(flakyWorkerPath);

    // 1. Run two concurrent async backups: both succeed and latest-dev-checkpoint.json stays valid JSON
    fs.writeFileSync(modeFile, 'ok');
    const [first, second] = await Promise.all([
      service.createConsistentDevelopmentBackupAsync('parallel-a'),
      service.createConsistentDevelopmentBackupAsync('parallel-b'),
    ]);
    assert.equal(first.manifest.integrityCheck, 'ok');
    assert.equal(second.manifest.integrityCheck, 'ok');
    const validCheckpointBeforeCrash = fs.readFileSync(
      path.join(s.checkpointDir, 'latest-dev-checkpoint.json'),
      'utf8',
    );
    const parsedBeforeCrash = JSON.parse(validCheckpointBeforeCrash);
    assert.equal(parsedBeforeCrash.manifest.manifestFormat, 'run-apparel-dev-backup-v1');

    // 2. Worker uncaught exception rejects, preserves last valid checkpoint, and releases lock
    fs.writeFileSync(modeFile, 'throw');
    await assert.rejects(
      () => service.createConsistentDevelopmentBackupAsync('crash-throw'),
      /Simulated dev backup worker crash/,
    );
    assert.equal(
      fs.readFileSync(path.join(s.checkpointDir, 'latest-dev-checkpoint.json'), 'utf8'),
      validCheckpointBeforeCrash,
      'Failed worker must not truncate latest-dev-checkpoint.json',
    );

    // 3. Worker non-zero exit rejects and cleans up isolated restore temp file
    fs.writeFileSync(modeFile, 'exit');
    await assert.rejects(
      () => service.verifyIsolatedRestoreAsync(first.sqliteSnapshotPath),
      /exited unexpectedly with code 1/,
    );
    const leftoverIsolated = fs.readdirSync(s.checkpointDir).filter((name) => name.startsWith('isolated_verify_'));
    assert.deepEqual(leftoverIsolated, [], 'No isolated_verify temp files should remain after worker exit');

    // 4. Subsequent backup succeeds (serialization lock was released)
    fs.writeFileSync(modeFile, 'ok');
    const recovered = await service.createConsistentDevelopmentBackupAsync('recovered');
    assert.equal(recovered.manifest.integrityCheck, 'ok');
    assert.equal(recovered.manifest.sanitizedSqliteVerification.isFullySanitized, true);
  } finally {
    s.store.driver.close?.();
    fs.rmSync(s.root, { recursive: true, force: true });
  }
});
