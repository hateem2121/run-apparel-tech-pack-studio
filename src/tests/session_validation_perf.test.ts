import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { ID1CompatibleSqlDriver, ID1PreparedStatement } from '../server/cloudStorageAbstraction';
import { AccountSessionService, DEFAULT_SESSION_LAST_ACTIVE_THROTTLE_MS } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';

interface RecordedQuery {
  sql: string;
  boundValues: unknown[];
}

function instrumentDriver(driver: ID1CompatibleSqlDriver) {
  const queries: RecordedQuery[] = [];
  const originalPrepare = driver.prepare.bind(driver);

  const wrapStatement = (stmt: ID1PreparedStatement): ID1PreparedStatement => ({
    get sql() {
      return stmt.sql;
    },
    get boundValues() {
      return stmt.boundValues;
    },
    bind(...values) {
      return wrapStatement(stmt.bind(...values));
    },
    async all<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.all<T>();
    },
    async first<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.first<T>();
    },
    async run() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.run();
    },
    allSync<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.allSync<T>();
    },
    firstSync<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.firstSync<T>();
    },
    runSync() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.runSync();
    },
  });

  driver.prepare = (sql: string) => wrapStatement(originalPrepare(sql));

  return {
    queries,
    reset() {
      queries.length = 0;
    },
  };
}

function createHarness(options?: { lastActiveThrottleMs?: number }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-session-val-perf-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const store = new SqliteTechPackStore(dbPath);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ADMIN_BOOTSTRAP_TOKEN: 'session-perf-secret-2026',
  };
  const accountService = new AccountSessionService(store.driver, {
    env,
    lastActiveThrottleMs: options?.lastActiveThrottleMs,
  });

  return {
    tmpDir,
    store,
    env,
    accountService,
    cleanup() {
      store.driver.close?.();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function countSessionUpdates(queries: RecordedQuery[]): number {
  return queries.filter((q) => /^\s*UPDATE\s+sessions\b/i.test(q.sql)).length;
}

test('DEFAULT_SESSION_LAST_ACTIVE_THROTTLE_MS defaults to 5 minutes', () => {
  assert.equal(DEFAULT_SESSION_LAST_ACTIVE_THROTTLE_MS, 5 * 60 * 1000);
});

test('validateSessionToken performs zero UPDATE sessions queries within the 5-minute throttle window', async () => {
  const harness = createHarness();
  try {
    const bootstrapped = await harness.accountService.bootstrapFirstAdmin(
      {
        bootstrapSecret: 'session-perf-secret-2026',
        email: 'throttle-admin@example.com',
        displayName: 'Throttle Admin',
        password: 'StrongPassword!2026',
      },
      harness.env,
    );

    const recorder = instrumentDriver(harness.store.driver);
    recorder.reset();

    for (let i = 0; i < 10; i++) {
      const validated = await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken);
      assert.ok(validated, `Expected session validation #${i + 1} to succeed`);
      assert.equal(validated.sessionId, bootstrapped.sessionId);
      assert.equal(validated.csrfToken, bootstrapped.csrfToken);
      assert.equal(validated.actor.userId, bootstrapped.user.id);
    }

    assert.equal(
      countSessionUpdates(recorder.queries),
      0,
      'Repeated validateSessionToken calls within 5 minutes must not run UPDATE sessions',
    );
    assert.equal(recorder.queries.length, 10, 'Each validation should run only the single SELECT query');
  } finally {
    harness.cleanup();
  }
});

test('validateSessionToken refreshes last_active_at once when stale and reflects in listActiveSessionsForUser', async () => {
  const harness = createHarness();
  try {
    const bootstrapped = await harness.accountService.bootstrapFirstAdmin(
      {
        bootstrapSecret: 'session-perf-secret-2026',
        email: 'stale-admin@example.com',
        displayName: 'Stale Admin',
        password: 'StrongPassword!2026',
      },
      harness.env,
    );

    const staleIso = new Date(Date.now() - DEFAULT_SESSION_LAST_ACTIVE_THROTTLE_MS - 60_000).toISOString();
    await harness.store.driver
      .prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?')
      .bind(staleIso, bootstrapped.sessionId)
      .run();

    const recorder = instrumentDriver(harness.store.driver);
    recorder.reset();

    const first = await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken);
    assert.ok(first, 'Expected stale session validation to succeed');
    assert.equal(
      countSessionUpdates(recorder.queries),
      1,
      'Stale session (> 5 min old) should execute exactly one UPDATE sessions',
    );

    const sessions = await harness.accountService.listActiveSessionsForUser(first.actor);
    const current = sessions.find((s) => s.id === bootstrapped.sessionId);
    assert.ok(current, 'Expected session to appear in listActiveSessionsForUser');
    assert.ok(
      Date.parse(current.lastActiveAt) > Date.parse(staleIso),
      `Expected lastActiveAt (${current.lastActiveAt}) to be refreshed past ${staleIso}`,
    );

    // Subsequent validations within the new 5-minute window must stay read-only
    recorder.reset();
    const second = await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken);
    assert.ok(second);
    assert.equal(countSessionUpdates(recorder.queries), 0);
  } finally {
    harness.cleanup();
  }
});

test('validateSessionToken supports custom lastActiveThrottleMs constructor override', async () => {
  const harness = createHarness({ lastActiveThrottleMs: 1_000 });
  try {
    const bootstrapped = await harness.accountService.bootstrapFirstAdmin(
      {
        bootstrapSecret: 'session-perf-secret-2026',
        email: 'custom-throttle@example.com',
        displayName: 'Custom Throttle',
        password: 'StrongPassword!2026',
      },
      harness.env,
    );

    const recorder = instrumentDriver(harness.store.driver);

    // 500ms old -> within 1000ms throttle -> 0 updates
    const recentIso = new Date(Date.now() - 500).toISOString();
    await harness.store.driver
      .prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?')
      .bind(recentIso, bootstrapped.sessionId)
      .run();
    recorder.reset();
    assert.ok(await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken));
    assert.equal(countSessionUpdates(recorder.queries), 0);

    // 2000ms old -> past 1000ms throttle -> 1 update
    const oldIso = new Date(Date.now() - 2_000).toISOString();
    await harness.store.driver
      .prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?')
      .bind(oldIso, bootstrapped.sessionId)
      .run();
    recorder.reset();
    assert.ok(await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken));
    assert.equal(countSessionUpdates(recorder.queries), 1);
  } finally {
    harness.cleanup();
  }
});

test('validateSessionToken repairs malformed last_active_at and skips writes on future clock skew', async () => {
  const harness = createHarness();
  try {
    const bootstrapped = await harness.accountService.bootstrapFirstAdmin(
      {
        bootstrapSecret: 'session-perf-secret-2026',
        email: 'edge-cases@example.com',
        displayName: 'Edge Case Admin',
        password: 'StrongPassword!2026',
      },
      harness.env,
    );

    const recorder = instrumentDriver(harness.store.driver);

    // Malformed last_active_at -> triggers repair UPDATE
    await harness.store.driver
      .prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?')
      .bind('not-a-valid-timestamp', bootstrapped.sessionId)
      .run();
    recorder.reset();
    const repaired = await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken);
    assert.ok(repaired);
    assert.equal(countSessionUpdates(recorder.queries), 1, 'Malformed last_active_at should be repaired');

    const repairedRow = await harness.store.driver
      .prepare('SELECT last_active_at FROM sessions WHERE id = ?')
      .bind(bootstrapped.sessionId)
      .first<{ last_active_at: string }>();
    assert.ok(repairedRow && Number.isFinite(Date.parse(repairedRow.last_active_at)));

    // Future last_active_at (clock skew) -> skips UPDATE while keeping validation working
    const futureIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    await harness.store.driver
      .prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?')
      .bind(futureIso, bootstrapped.sessionId)
      .run();
    recorder.reset();
    const skewed = await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken);
    assert.ok(skewed);
    assert.equal(countSessionUpdates(recorder.queries), 0, 'Future last_active_at must not trigger UPDATE');
  } finally {
    harness.cleanup();
  }
});

test('validateSessionToken preserves expired, revoked, and suspended session rejection semantics', async () => {
  const harness = createHarness();
  try {
    const bootstrapped = await harness.accountService.bootstrapFirstAdmin(
      {
        bootstrapSecret: 'session-perf-secret-2026',
        email: 'security-semantics@example.com',
        displayName: 'Security Semantics',
        password: 'StrongPassword!2026',
      },
      harness.env,
    );

    const recorder = instrumentDriver(harness.store.driver);

    // 1. Expired session -> returns null and persists revoked_at
    const expiredIso = new Date(Date.now() - 60_000).toISOString();
    await harness.store.driver
      .prepare('UPDATE sessions SET expires_at = ?, revoked_at = NULL WHERE id = ?')
      .bind(expiredIso, bootstrapped.sessionId)
      .run();
    recorder.reset();
    const expiredResult = await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken);
    assert.equal(expiredResult, null, 'Expired session must return null');
    const expiredRow = await harness.store.driver
      .prepare('SELECT revoked_at FROM sessions WHERE id = ?')
      .bind(bootstrapped.sessionId)
      .first<{ revoked_at: string | null }>();
    assert.ok(expiredRow?.revoked_at, 'Expired session must persist revoked_at');

    // 2. Revoked session -> returns null with zero UPDATEs
    const validFutureIso = new Date(Date.now() + 3600_000).toISOString();
    await harness.store.driver
      .prepare('UPDATE sessions SET expires_at = ? WHERE id = ?')
      .bind(validFutureIso, bootstrapped.sessionId)
      .run();
    recorder.reset();
    const revokedResult = await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken);
    assert.equal(revokedResult, null, 'Revoked session must return null');
    assert.equal(countSessionUpdates(recorder.queries), 0);

    // 3. Suspended user -> returns null with zero UPDATEs
    await harness.store.driver
      .prepare('UPDATE sessions SET revoked_at = NULL WHERE id = ?')
      .bind(bootstrapped.sessionId)
      .run();
    await harness.store.driver
      .prepare("UPDATE users SET status = 'suspended' WHERE id = ?")
      .bind(bootstrapped.user.id)
      .run();
    recorder.reset();
    const suspendedResult = await harness.accountService.validateSessionToken(bootstrapped.rawSessionToken);
    assert.equal(suspendedResult, null, 'Suspended user session must return null');
    assert.equal(countSessionUpdates(recorder.queries), 0);
  } finally {
    harness.cleanup();
  }
});
