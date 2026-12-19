import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDebouncedAutosaveScheduler,
  createOnlineAutosaveRecovery,
  flushPendingSubDraft,
  shouldBlockNavigationForUnsaved,
  type AutosaveState,
} from '../ui/editor/autosaveHelpers';
import {
  ApiRequestError,
  apiRequest,
  notifyUnauthorizedForTest,
  registerUnauthorizedHandler,
} from '../services/apiClient';
import { DEFAULT_SUPPORT_URL, getSupportUrl, isExternalSupportUrl } from '../ui/shell/supportLink';

test('debounced autosave coalesces rapid edits into a single save after delay and skips while in conflict', async () => {
  let saves = 0;
  let inConflict = false;
  const scheduler = createDebouncedAutosaveScheduler({
    delayMs: 30,
    canSave: () => !inConflict,
    onSave: async () => {
      saves += 1;
    },
  });

  scheduler.schedule();
  scheduler.schedule();
  scheduler.schedule();
  await new Promise(r => setTimeout(r, 60));
  assert.equal(saves, 1, 'Three rapid edits should trigger one debounced save');

  inConflict = true;
  scheduler.schedule();
  await new Promise(r => setTimeout(r, 60));
  assert.equal(saves, 1, 'Autosave must pause while a merge conflict is active');
  scheduler.cancel();
});

test('flushPendingSubDraft commits valid pending text on Done and ignores blank drafts', () => {
  const committed: string[] = [];
  flushPendingSubDraft('  Cotton  ', val => committed.push(val.trim()));
  flushPendingSubDraft('   ', val => committed.push(val.trim()));
  flushPendingSubDraft<string>(null, val => committed.push(val));
  assert.deepEqual(committed, ['Cotton']);
});

test('shouldBlockNavigationForUnsaved catches unsaved edits, failed saves, and dirty costing', () => {
  assert.equal(shouldBlockNavigationForUnsaved('saved', false), false);
  assert.equal(shouldBlockNavigationForUnsaved('unsaved_changes', false), true);
  assert.equal(shouldBlockNavigationForUnsaved('saving', false), true);
  assert.equal(shouldBlockNavigationForUnsaved('error', false), true);
  assert.equal(shouldBlockNavigationForUnsaved('saved', true), true);
});

test('registerUnauthorizedHandler notifies listener on 401 and unregisters cleanly', () => {
  let calls = 0;
  const off = registerUnauthorizedHandler(() => {
    calls += 1;
  });
  notifyUnauthorizedForTest('/api/v1/projects/prj_1');
  assert.equal(calls, 1);
  // Session probe / login endpoints must NOT trigger re-auth modal loops
  notifyUnauthorizedForTest('/api/v1/auth/session');
  notifyUnauthorizedForTest('/api/v1/auth/login');
  assert.equal(calls, 1);
  off();
  notifyUnauthorizedForTest('/api/v1/projects/prj_1');
  assert.equal(calls, 1);
});

async function withMockFetch<T>(
  mockFetch: typeof fetch,
  run: () => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('apiRequest retries transient 5xx responses up to maxRetries and recovers when server succeeds', async () => {
  let attempts = 0;
  const result = await withMockFetch(
    (async () => {
      attempts += 1;
      if (attempts < 3) {
        return new Response(JSON.stringify({ error: 'Temporary outage' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch,
    () =>
      apiRequest<{ ok: boolean }>('/api/v1/projects/prj_1', {
        method: 'PUT',
        maxRetries: 2,
        retryBaseDelayMs: 5,
      }),
  );

  assert.deepEqual(result, { ok: true });
  assert.equal(attempts, 3);
});

test('apiRequest stops retrying persistent 5xx errors after maxRetries', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      withMockFetch(
        (async () => {
          attempts += 1;
          return new Response(JSON.stringify({ error: 'Still down' }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch,
        () =>
          apiRequest('/api/v1/projects/prj_1', {
            method: 'GET',
            maxRetries: 2,
            retryBaseDelayMs: 5,
          }),
      ),
    (err: unknown) => err instanceof ApiRequestError && err.status === 502,
  );
  assert.equal(attempts, 3);
});

test('apiRequest skips retries on 4xx responses (401 and 409) and notifies unauthorized listeners on 401', async () => {
  let attempts = 0;
  let unauthorizedCalls = 0;
  const off = registerUnauthorizedHandler(() => {
    unauthorizedCalls += 1;
  });
  try {
    await assert.rejects(
      () =>
        withMockFetch(
          (async () => {
            attempts += 1;
            return new Response(JSON.stringify({ error: 'Session expired' }), {
              status: 401,
              headers: { 'Content-Type': 'application/json' },
            });
          }) as typeof fetch,
          () => apiRequest('/api/v1/projects/prj_1', { maxRetries: 2, retryBaseDelayMs: 5 }),
        ),
      (err: unknown) => err instanceof ApiRequestError && err.status === 401,
    );
    assert.equal(attempts, 1, '401 responses must not be retried');
    assert.equal(unauthorizedCalls, 1, '401 must notify unauthorized handler');

    attempts = 0;
    await assert.rejects(
      () =>
        withMockFetch(
          (async () => {
            attempts += 1;
            return new Response(JSON.stringify({ error: 'Version conflict', code: 'CONFLICT' }), {
              status: 409,
              headers: { 'Content-Type': 'application/json' },
            });
          }) as typeof fetch,
          () => apiRequest('/api/v1/projects/prj_1', { method: 'PUT', maxRetries: 2, retryBaseDelayMs: 5 }),
        ),
      (err: unknown) => err instanceof ApiRequestError && err.status === 409 && err.code === 'CONFLICT',
    );
    assert.equal(attempts, 1, '409 conflict responses must not be retried');
  } finally {
    off();
  }
});

test('apiRequest aborts timed-out requests with TIMEOUT error and respects caller AbortSignal', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      withMockFetch(
        ((_input: RequestInfo | URL, init?: RequestInit) => {
          attempts += 1;
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }) as typeof fetch,
        () =>
          apiRequest('/api/v1/projects/prj_1', {
            timeoutMs: 25,
            maxRetries: 1,
            retryBaseDelayMs: 5,
          }),
      ),
    (err: unknown) => err instanceof ApiRequestError && err.code === 'TIMEOUT' && err.status === 408,
  );
  assert.equal(attempts, 2, 'Timed-out GET retries once when maxRetries is 1');

  const callerController = new AbortController();
  let callerAttempts = 0;
  await assert.rejects(
    () =>
      withMockFetch(
        ((_input: RequestInfo | URL, init?: RequestInit) => {
          callerAttempts += 1;
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('caller aborted');
              err.name = 'AbortError';
              reject(err);
            });
            setTimeout(() => callerController.abort(), 10);
          });
        }) as typeof fetch,
        () =>
          apiRequest('/api/v1/projects/prj_1', {
            signal: callerController.signal,
            timeoutMs: 500,
            maxRetries: 2,
            retryBaseDelayMs: 5,
          }),
      ),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
  assert.equal(callerAttempts, 1, 'Caller-aborted requests must not retry');
});

test('apiRequest does not retry non-idempotent POST without an idempotency key', async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      withMockFetch(
        (async () => {
          attempts += 1;
          return new Response(JSON.stringify({ error: 'Server error' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch,
        () =>
          apiRequest('/api/v1/projects', {
            method: 'POST',
            body: JSON.stringify({ styleCode: 'TEST-1' }),
            maxRetries: 2,
            retryBaseDelayMs: 5,
          }),
      ),
    (err: unknown) => err instanceof ApiRequestError && err.status === 500,
  );
  assert.equal(attempts, 1, 'POST without idempotency key must not retry');

  attempts = 0;
  const res = await withMockFetch(
    (async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(JSON.stringify({ error: 'Transient 503' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ created: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch,
    () =>
      apiRequest<{ created: boolean }>('/api/v1/projects', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'idem_123' },
        body: JSON.stringify({ styleCode: 'TEST-1' }),
        maxRetries: 2,
        retryBaseDelayMs: 5,
      }),
  );
  assert.deepEqual(res, { created: true });
  assert.equal(attempts, 2, 'POST with Idempotency-Key may retry on 5xx');
});

test('createOnlineAutosaveRecovery retries failed saves on online event unless blocked by conflict or session expiry', () => {
  const target = new EventTarget();
  let status: AutosaveState = 'error';
  let conflictError: string | null = null;
  let sessionExpiredOpen = false;
  let retries = 0;

  const cleanup = createOnlineAutosaveRecovery({
    target,
    canRetry: () => status === 'error' && !conflictError && !sessionExpiredOpen,
    onRetry: () => {
      retries += 1;
    },
  });

  target.dispatchEvent(new Event('online'));
  assert.equal(retries, 1, 'Online event triggers retry when autosaveStatus is error');

  conflictError = 'Merge conflict';
  target.dispatchEvent(new Event('online'));
  assert.equal(retries, 1, 'Online event must skip retry while conflictError is active');

  conflictError = null;
  sessionExpiredOpen = true;
  target.dispatchEvent(new Event('online'));
  assert.equal(retries, 1, 'Online event must skip retry while sessionExpiredOpen is active');

  sessionExpiredOpen = false;
  status = 'saved';
  target.dispatchEvent(new Event('online'));
  assert.equal(retries, 1, 'Online event must skip retry when autosaveStatus is not error');

  status = 'error';
  cleanup();
  target.dispatchEvent(new Event('online'));
  assert.equal(retries, 1, 'Cleanup must remove online listener');
});

test('getSupportUrl resolves configured URL, falls back when blank, and rejects unsafe schemes', () => {
  assert.equal(getSupportUrl(''), DEFAULT_SUPPORT_URL);
  assert.equal(getSupportUrl('https://help.runapparel.com/hc'), 'https://help.runapparel.com/hc');
  assert.equal(isExternalSupportUrl('https://help.runapparel.com/hc'), true);
  assert.equal(isExternalSupportUrl(DEFAULT_SUPPORT_URL), false);
  assert.equal(getSupportUrl('javascript:alert(1)'), DEFAULT_SUPPORT_URL);
});
