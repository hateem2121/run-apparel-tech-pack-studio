import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';

test('EphemeralFilesystemR2Driver: async put/get/head/delete yield to the event loop and handle missing keys and path traversal', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'r2-async-test-'));
  try {
    const driver = new EphemeralFilesystemR2Driver(tmpDir);

    // 1. Missing key semantics
    assert.equal(await driver.get('orgs/demo/missing.bin'), null);
    assert.equal(await driver.head('orgs/demo/missing.bin'), null);
    assert.equal(await driver.delete('orgs/demo/missing.bin'), false);

    // 2. Path traversal rejection across all 4 methods
    const unsafeKeys = ['../../etc/passwd', '../escape.bin', '/abs/path.bin', 'a\\b.bin', 'bad\0key'];
    for (const unsafeKey of unsafeKeys) {
      await assert.rejects(() => driver.put(unsafeKey, 'nope'), /Invalid storage key/);
      await assert.rejects(() => driver.get(unsafeKey), /Invalid storage key/);
      await assert.rejects(() => driver.head(unsafeKey), /Invalid storage key/);
      await assert.rejects(() => driver.delete(unsafeKey), /Invalid storage key/);
    }

    // 3. Yielding to the event loop during put/get/head/delete
    const key = 'orgs/demo/assets/yield-check.bin';
    const fullBuffer = new Uint8Array(2 * 1024 * 1024 + 64);
    fullBuffer.fill(0x5a);
    // Use a sub-view with non-zero byteOffset to verify zero-copy view handling
    const subView = fullBuffer.subarray(32, 32 + 2 * 1024 * 1024);

    let putYielded = false;
    const putPromise = driver.put(key, subView, {
      contentType: 'application/octet-stream',
      customMetadata: { source: 'regression' },
    });
    const putTick = new Promise<void>((resolve) => {
      setImmediate(() => {
        putYielded = true;
        resolve();
      });
    });
    const [putMeta] = await Promise.all([putPromise, putTick]);
    assert.equal(putYielded, true, 'put() must yield to the event loop');
    assert.equal(putMeta.key, key);
    assert.equal(putMeta.sizeBytes, subView.byteLength);
    assert.equal(putMeta.contentType, 'application/octet-stream');
    assert.match(putMeta.etag, new RegExp(`^dev-etag-${subView.byteLength}-\\d+$`));
    assert.deepEqual(putMeta.customMetadata, { source: 'regression' });

    let getYielded = false;
    const getPromise = driver.get(key);
    const getTick = new Promise<void>((resolve) => {
      setImmediate(() => {
        getYielded = true;
        resolve();
      });
    });
    const [fetched] = await Promise.all([getPromise, getTick]);
    assert.equal(getYielded, true, 'get() must yield to the event loop');
    assert.ok(fetched);
    assert.ok(fetched.body instanceof Uint8Array);
    assert.equal(fetched.body.byteLength, subView.byteLength);
    assert.equal(fetched.body[0], 0x5a);
    assert.equal(fetched.body[fetched.body.byteLength - 1], 0x5a);
    assert.equal(fetched.metadata.key, key);
    assert.equal(fetched.metadata.etag, putMeta.etag);

    let headYielded = false;
    const headPromise = driver.head(key);
    const headTick = new Promise<void>((resolve) => {
      setImmediate(() => {
        headYielded = true;
        resolve();
      });
    });
    const [headed] = await Promise.all([headPromise, headTick]);
    assert.equal(headYielded, true, 'head() must yield to the event loop');
    assert.deepEqual(headed, putMeta);

    let deleteYielded = false;
    const deletePromise = driver.delete(key);
    const deleteTick = new Promise<void>((resolve) => {
      setImmediate(() => {
        deleteYielded = true;
        resolve();
      });
    });
    const [deleted] = await Promise.all([deletePromise, deleteTick]);
    assert.equal(deleteYielded, true, 'delete() must yield to the event loop');
    assert.equal(deleted, true);

    assert.equal(await driver.get(key), null);
    assert.equal(await driver.head(key), null);
    assert.equal(await driver.delete(key), false);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('EphemeralFilesystemR2Driver: concurrent put and get on the same key never return partial data or truncated JSON', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'r2-concurrent-test-'));
  try {
    const driver = new EphemeralFilesystemR2Driver(tmpDir);
    const key = 'orgs/demo/assets/contended.bin';

    const makePayload = (fillByte: number, size: number): Uint8Array => {
      const buf = new Uint8Array(size);
      buf.fill(fillByte);
      return buf;
    };

    const payloadA = makePayload(0x11, 256 * 1024);
    const payloadB = makePayload(0x22, 512 * 1024);
    await driver.put(key, payloadA, { contentType: 'application/octet-stream', customMetadata: { v: 'A' } });

    const ops: Promise<void>[] = [];
    for (let i = 0; i < 20; i++) {
      const isA = i % 2 === 0;
      ops.push(
        driver
          .put(key, isA ? payloadA : payloadB, {
            contentType: 'application/octet-stream',
            customMetadata: { v: isA ? 'A' : 'B' },
          })
          .then(() => undefined),
      );
      ops.push(
        driver.get(key).then((res) => {
          assert.ok(res, 'Existing key should remain readable during atomic overwrites');
          // Body must be completely filled with either 0x11 (256KB) or 0x22 (512KB)
          const expectedByte = res.body[0];
          assert.ok(expectedByte === 0x11 || expectedByte === 0x22, `Unexpected first byte: ${expectedByte}`);
          const expectedLen = expectedByte === 0x11 ? payloadA.byteLength : payloadB.byteLength;
          assert.equal(res.body.byteLength, expectedLen, 'Binary payload must never be truncated');
          assert.equal(res.body[res.body.byteLength - 1], expectedByte, 'Binary payload must be internally consistent');
          // Metadata must be valid parsed JSON with expected fields
          assert.equal(res.metadata.key, key);
          assert.ok(res.metadata.customMetadata?.v === 'A' || res.metadata.customMetadata?.v === 'B');
        }),
      );
    }

    await Promise.all(ops);

    // No leftover .tmp files in the target directory
    const entries = await fsp.readdir(path.join(tmpDir, 'orgs/demo/assets'));
    assert.deepEqual(
      entries.filter((name) => name.endsWith('.tmp')),
      [],
      'No temporary files should remain after concurrent atomic writes',
    );
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('EphemeralFilesystemR2Driver: cleans up temporary files on write failure and preserves orphaned-meta delete semantics', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'r2-cleanup-test-'));
  try {
    const driver = new EphemeralFilesystemR2Driver(tmpDir);

    // 1. Force rename failure by making the target path a non-empty directory
    const blockedKey = 'orgs/demo/blocked';
    const blockedDir = path.join(tmpDir, blockedKey);
    await fsp.mkdir(blockedDir, { recursive: true });
    await fsp.writeFile(path.join(blockedDir, 'blocker.txt'), 'keep');

    await assert.rejects(() => driver.put(blockedKey, 'hello'));

    const parentEntries = await fsp.readdir(path.join(tmpDir, 'orgs/demo'));
    assert.deepEqual(
      parentEntries.filter((name) => name.endsWith('.tmp')),
      [],
      'Temporary files must be removed when atomic write/rename fails',
    );

    // 2. Orphaned .meta.json without binary file: get() returns null, delete() removes .meta.json and returns false
    const orphanKey = 'orgs/demo/orphan.bin';
    const orphanMetaPath = path.join(tmpDir, `${orphanKey}.meta.json`);
    await fsp.writeFile(
      orphanMetaPath,
      JSON.stringify({
        key: orphanKey,
        sizeBytes: 10,
        contentType: 'application/octet-stream',
        etag: 'dev-etag-10-1',
        uploadedAt: new Date().toISOString(),
      }),
      'utf-8',
    );
    assert.equal(await driver.get(orphanKey), null);
    assert.equal(await driver.delete(orphanKey), false);
    assert.equal(fs.existsSync(orphanMetaPath), false, 'delete() should clean up orphaned .meta.json');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('EphemeralFilesystemR2Driver: contains zero synchronous fs calls in put, get, head, and delete', async () => {
  const source = await fsp.readFile(path.resolve(process.cwd(), 'src/server/cloudStorageAbstraction.ts'), 'utf-8');
  const driverStart = source.indexOf('export class EphemeralFilesystemR2Driver');
  assert.ok(driverStart > 0);
  const driverSource = source.slice(driverStart);
  const putStart = driverSource.indexOf('async put(');
  assert.ok(putStart > 0);
  const asyncMethodsSource = driverSource.slice(putStart);

  assert.equal(
    /\bfs\.\w+Sync\b/.test(asyncMethodsSource),
    false,
    'Found synchronous fs.*Sync call in async R2 driver methods',
  );
});
