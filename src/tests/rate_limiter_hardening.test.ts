import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createTechPackExpressApp } from '../../server';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService, AuthRateLimiter } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { RateLimitError } from '../services/authService';

const BOOTSTRAP_SECRET = 'rate-limit-test-bootstrap-2026';
const ADMIN_EMAIL = 'admin@runapparel.dev';
const ADMIN_PASSWORD = 'AdminStrongPassword!2026';

async function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-rate-limit-test-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const accountService = new AccountSessionService(store.driver, {
    env: {
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: BOOTSTRAP_SECRET,
    },
  });
  const app = createTechPackExpressApp({
    projectStore: store,
    accountService,
    r2Driver: new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
    autoBackup: null,
    env: {
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: BOOTSTRAP_SECRET,
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const post = async (urlPath: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: 'POST',
      headers: { connection: 'close', 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      retryAfter: res.headers.get('retry-after'),
      body: (await res.json()) as Record<string, unknown>,
    };
  };

  const bootstrap = await post('/api/v1/auth/bootstrap-admin', {
    bootstrapSecret: BOOTSTRAP_SECRET,
    email: ADMIN_EMAIL,
    displayName: 'Rate Limit Admin',
    password: ADMIN_PASSWORD,
  });
  assert.equal(bootstrap.status, 201);

  return {
    store,
    accountService,
    post,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.driver.close?.();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('AuthRateLimiter evicts expired keys past windowMs and enforces maxEntries cap', () => {
  const limiter = new AuthRateLimiter(6, 60_000, 1_000);
  const t0 = 1_700_000_000_000;

  // Insert 550 unique keys within the active window
  for (let i = 0; i < 550; i++) {
    limiter.checkAndRecordAttempt(`login:user-${i}@example.invalid:127.0.0.1`, t0 + i);
  }
  assert.equal(limiter.size, 550);

  // Advance past windowMs from the last inserted key; next write must evict all 550 expired keys
  const afterExpiry = t0 + 550 + 60_001;
  limiter.checkAndRecordAttempt('login:fresh@example.invalid:127.0.0.1', afterExpiry);
  assert.equal(limiter.size, 1, 'Expired keys must be evicted past windowMs');

  // Enforce hard maxEntries cap with oldest-entry eviction on active keys
  const smallLimiter = new AuthRateLimiter(6, 60_000, 50);
  for (let i = 0; i < 120; i++) {
    smallLimiter.checkAndRecordAttempt(`active-key-${i}`, t0 + i);
    assert.ok(smallLimiter.size <= 50, `Limiter size ${smallLimiter.size} must never exceed maxEntries (50)`);
  }
  assert.equal(smallLimiter.size, 50);

  // Oldest keys (0..69) were evicted; newest key (119) is still tracked
  const internalBuckets = (smallLimiter as unknown as { buckets: Map<string, number[]> }).buckets;
  assert.equal(internalBuckets.has('active-key-0'), false, 'Oldest key must be evicted first');
  assert.equal(internalBuckets.has('active-key-119'), true, 'Newest key must be retained');
});

test('AuthRateLimiter hashes oversized keys so multi-kilobyte payloads are never stored raw', () => {
  const limiter = new AuthRateLimiter(6, 60_000, 100);
  const hugeEmail = `${'a'.repeat(32_768)}@example.invalid`;
  const rawKey = `login:${hugeEmail}:127.0.0.1`;

  for (let i = 0; i < 6; i++) {
    limiter.checkAndRecordAttempt(rawKey, 10_000 + i);
  }
  assert.throws(
    () => limiter.checkAndRecordAttempt(rawKey, 10_010),
    (err: unknown) => err instanceof RateLimitError && err.retryAfterSeconds >= 1
  );

  const internalBuckets = (limiter as unknown as { buckets: Map<string, number[]> }).buckets;
  assert.equal(internalBuckets.size, 1);
  for (const storedKey of internalBuckets.keys()) {
    assert.ok(storedKey.length <= 128, `Stored key length ${storedKey.length} must be capped`);
    assert.ok(!storedKey.includes('aaaaaaa'), 'Raw oversized string must not be stored as map key');
  }

  // resetBucket must still clear the normalized/hashed key
  limiter.resetBucket(rawKey);
  assert.equal(limiter.size, 0);
});

test('POST /api/v1/auth/login enforces per-IP throttling across distinct emails and preserves per-email-plus-IP limit', async () => {
  const srv = await startTestServer();
  try {
    // 20 distinct-email attempts from 127.0.0.1 return 401; the 21st must return 429 with Retry-After
    for (let i = 1; i <= 20; i++) {
      const res = await srv.post('/api/v1/auth/login', {
        email: `spray-${i}@example.invalid`,
        password: 'wrong-password-123',
      });
      assert.equal(res.status, 401, `Attempt ${i} should return 401 before per-IP limit`);
    }

    const blocked = await srv.post('/api/v1/auth/login', {
      email: 'spray-21@example.invalid',
      password: 'wrong-password-123',
    });
    assert.equal(blocked.status, 429, '21st distinct-email login attempt from one IP must return 429');
    assert.equal(blocked.body.code, 'RATE_LIMITED');
    assert.ok(Number(blocked.retryAfter) >= 1, '429 response must include Retry-After header');

    // Reset limiters and verify existing 6-attempt per-email-plus-IP limit still triggers on 7th attempt
    srv.accountService.ipRateLimiter.clear();
    srv.accountService.rateLimiter.clear();

    for (let i = 1; i <= 6; i++) {
      const res = await srv.post('/api/v1/auth/login', {
        email: 'same-target@example.invalid',
        password: 'wrong-password-123',
      });
      assert.equal(res.status, 401, `Same-email attempt ${i} should return 401`);
    }
    const seventhSameEmail = await srv.post('/api/v1/auth/login', {
      email: 'same-target@example.invalid',
      password: 'wrong-password-123',
    });
    assert.equal(seventhSameEmail.status, 429, '7th same-email attempt must return 429');
    assert.equal(seventhSameEmail.body.code, 'RATE_LIMITED');
    assert.ok(Number(seventhSameEmail.retryAfter) >= 1);
  } finally {
    await srv.close();
  }
});

test('POST /api/v1/auth/recovery/request enforces per-IP throttling across distinct emails', async () => {
  const srv = await startTestServer();
  try {
    for (let i = 1; i <= 20; i++) {
      const res = await srv.post('/api/v1/auth/recovery/request', {
        email: `recovery-spray-${i}@example.invalid`,
      });
      assert.equal(res.status, 200, `Recovery attempt ${i} should return 200 before per-IP limit`);
    }

    const blocked = await srv.post('/api/v1/auth/recovery/request', {
      email: 'recovery-spray-21@example.invalid',
    });
    assert.equal(blocked.status, 429, '21st distinct-email recovery attempt from one IP must return 429');
    assert.equal(blocked.body.code, 'RATE_LIMITED');
    assert.ok(Number(blocked.retryAfter) >= 1, '429 response must include Retry-After header');
  } finally {
    await srv.close();
  }
});

test('Successful login resets only the per-email-plus-IP bucket, not the per-IP bucket, and throttled requests skip DB/scrypt', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-rl-unit-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  let prepareCalls = 0;
  const countingDriver = new Proxy(store.driver, {
    get(target, prop, receiver) {
      if (prop === 'prepare') {
        return (...args: Parameters<typeof target.prepare>) => {
          prepareCalls++;
          return target.prepare(...args);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  try {
    const accountSvc = new AccountSessionService(countingDriver, {
      ipRateLimiter: new AuthRateLimiter(5, 60_000, 100),
      rateLimiter: new AuthRateLimiter(6, 60_000, 100),
      env: { NODE_ENV: 'test', ADMIN_BOOTSTRAP_TOKEN: BOOTSTRAP_SECRET },
    });

    await accountSvc.bootstrapFirstAdmin(
      {
        bootstrapSecret: BOOTSTRAP_SECRET,
        email: ADMIN_EMAIL,
        displayName: 'Admin User',
        password: ADMIN_PASSWORD,
        ipAddress: '10.0.0.5',
      },
      { NODE_ENV: 'test', ADMIN_BOOTSTRAP_TOKEN: BOOTSTRAP_SECRET }
    );

    // 4 failed attempts + 1 successful login from 10.0.0.5 = 5 total IP attempts
    for (let i = 1; i <= 4; i++) {
      await assert.rejects(
        () =>
          accountSvc.loginWithPassword({
            email: `miss-${i}@example.invalid`,
            password: 'wrong-password',
            ipAddress: '10.0.0.5',
          }),
        /Invalid email address or password/
      );
    }

    const ok = await accountSvc.loginWithPassword({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
      ipAddress: '10.0.0.5',
    });
    assert.equal(ok.user.email, ADMIN_EMAIL);

    // 6th login attempt from the same IP must be blocked BEFORE any DB query or scrypt call
    const callsBeforeBlocked = prepareCalls;
    await assert.rejects(
      () =>
        accountSvc.loginWithPassword({
          email: 'after-success@example.invalid',
          password: 'any-password',
          ipAddress: '10.0.0.5',
        }),
      (err: unknown) => err instanceof RateLimitError
    );
    assert.equal(
      prepareCalls,
      callsBeforeBlocked,
      'Per-IP throttled login must reject before querying the database or running scrypt'
    );

    // Oversized email payloads on a different IP must not store raw multi-kilobyte keys
    const hugeEmail = `${'x'.repeat(16_384)}@example.invalid`;
    await accountSvc.requestPasswordRecovery(hugeEmail, '10.0.0.6');
    const rateBuckets = (accountSvc.rateLimiter as unknown as { buckets: Map<string, number[]> }).buckets;
    for (const storedKey of rateBuckets.keys()) {
      assert.ok(storedKey.length <= 128, `Stored key length ${storedKey.length} must stay bounded`);
      assert.ok(!storedKey.includes('xxxxxxxx'), 'Raw oversized email must not be stored in rateLimiter');
    }
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SqliteTechPackStore.checkExportRateLimit evicts expired buckets and bounds exportWindowBuckets.size', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-export-rl-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  try {
    const checkExport = (
      store as unknown as {
        checkExportRateLimit(actorUserId: string, maxExportsPerMinute?: number, nowMs?: number): void;
        exportWindowBuckets: { size: number };
      }
    );

    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 600; i++) {
      checkExport.checkExportRateLimit(`usr_export_${i}`, 20, t0 + i);
    }
    assert.equal(checkExport.exportWindowBuckets.size, 600);

    // Advancing past 60_000ms must evict all 600 expired buckets on the next export check
    checkExport.checkExportRateLimit('usr_export_fresh', 20, t0 + 600 + 60_001);
    assert.equal(checkExport.exportWindowBuckets.size, 1);

    // Exceeding 20 exports/min for one actor still throws RateLimitError with PDF export message
    store.resetPdfExportRateLimit();
    for (let i = 0; i < 20; i++) {
      checkExport.checkExportRateLimit('usr_burst', 20, t0 + i);
    }
    assert.throws(
      () => checkExport.checkExportRateLimit('usr_burst', 20, t0 + 25),
      (err: unknown) =>
        err instanceof RateLimitError && /PDF export rate limit exceeded \(20 exports\/min\)/.test(err.message)
    );

    // Inserting >10_000 active actors must stay capped at 10_000
    store.resetPdfExportRateLimit();
    for (let i = 0; i < 10_050; i++) {
      checkExport.checkExportRateLimit(`usr_cap_${i}`, 20, t0);
    }
    assert.equal(checkExport.exportWindowBuckets.size, 10_000);
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
