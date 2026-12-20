import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiRequestError,
  apiRequest,
  notifyUnauthorizedForTest,
  registerUnauthorizedHandler,
} from '../services/apiClient';
import {
  type AutosaveState,
  combineSaveStates,
  createDebouncedAutosaveScheduler,
  createOnlineAutosaveRecovery,
  createSerializedAutosaveController,
  executeLeaveSave,
  flushPendingSubDraft,
  handlePopstateWithUnsavedGuard,
  shouldBlockNavigationForUnsaved,
  shouldGuardAlertNavigation,
} from '../ui/editor/autosaveHelpers';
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
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(saves, 1, 'Three rapid edits should trigger one debounced save');

  inConflict = true;
  scheduler.schedule();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(saves, 1, 'Autosave must pause while a merge conflict is active');
  scheduler.cancel();
});

test('flushPendingSubDraft commits valid pending text on Done and ignores blank drafts', () => {
  const committed: string[] = [];
  flushPendingSubDraft('  Cotton  ', (val) => committed.push(val.trim()));
  flushPendingSubDraft('   ', (val) => committed.push(val.trim()));
  flushPendingSubDraft<string>(null, (val) => committed.push(val));
  assert.deepEqual(committed, ['Cotton']);
});

test('shouldBlockNavigationForUnsaved catches unsaved edits, failed saves, and dirty costing', () => {
  assert.equal(shouldBlockNavigationForUnsaved('saved', false), false);
  assert.equal(shouldBlockNavigationForUnsaved('unsaved_changes', false), true);
  assert.equal(shouldBlockNavigationForUnsaved('saving', false), true);
  assert.equal(shouldBlockNavigationForUnsaved('error', false), true);
  assert.equal(shouldBlockNavigationForUnsaved('saved', true), true);
});

test('shouldGuardAlertNavigation guards leaving editor or switching packs but allows alerts for the currently open pack', () => {
  assert.equal(
    shouldGuardAlertNavigation({
      activeNav: 'active_spec',
      currentProjectId: 'prj_1',
      isStaff: false,
      notificationProjectId: 'prj_2',
    }),
    true,
    'Customer clicking an alert for a different pack must be guarded',
  );
  assert.equal(
    shouldGuardAlertNavigation({
      activeNav: 'active_spec',
      currentProjectId: 'prj_1',
      isStaff: false,
      notificationProjectId: 'prj_1',
    }),
    false,
    'Customer clicking an alert for the pack already open must not be blocked',
  );
  assert.equal(
    shouldGuardAlertNavigation({
      activeNav: 'active_spec',
      currentProjectId: 'prj_1',
      isStaff: true,
      notificationProjectId: 'prj_1',
    }),
    true,
    'Staff clicking an alert navigates to review_queue and must be guarded',
  );
  assert.equal(
    shouldGuardAlertNavigation({
      activeNav: 'workspace',
      currentProjectId: 'prj_1',
      isStaff: false,
      notificationProjectId: 'prj_2',
    }),
    false,
    'Alerts clicked outside active_spec do not need editor guard',
  );
});

test('handlePopstateWithUnsavedGuard restores active URL when dirty and navigates only on confirmation', () => {
  const restoredHrefs: string[] = [];
  const applied: Array<{ nav: string; projectId: string | null; href: string }> = [];
  const pendingConfirms: Array<() => void> = [];

  const outcome = handlePopstateWithUnsavedGuard({
    currentNav: 'active_spec',
    currentProjectId: 'prj_1',
    currentHref: 'http://127.0.0.1:3100/?view=specification&project=prj_1',
    nextHref: 'http://127.0.0.1:3100/',
    nextRoute: { nav: 'workspace', projectId: null },
    autosaveStatus: 'unsaved_changes',
    costingDirty: false,
    isSavePending: false,
    restoreHref: (href) => restoredHrefs.push(href),
    applyRoute: (route, href) => applied.push({ ...route, href }),
    requestLeaveConfirmation: (confirm) => {
      pendingConfirms.push(confirm);
    },
  });

  assert.equal(outcome, 'blocked');
  assert.deepEqual(restoredHrefs, ['http://127.0.0.1:3100/?view=specification&project=prj_1']);
  assert.equal(applied.length, 0, 'Target route must not apply before confirmation');
  assert.equal(pendingConfirms.length, 1, 'Leave confirmation callback must be queued');

  // Confirming applies the target route and URL
  pendingConfirms[0]();
  assert.deepEqual(applied, [{ nav: 'workspace', projectId: null, href: 'http://127.0.0.1:3100/' }]);
});

test('handlePopstateWithUnsavedGuard blocks on error/costingDirty, allows same-pack/clean, and preserves in-flight save', () => {
  const restored: string[] = [];
  const applied: string[] = [];
  let confirmCalls = 0;

  // Error status switching to another pack -> blocked
  assert.equal(
    handlePopstateWithUnsavedGuard({
      currentNav: 'active_spec',
      currentProjectId: 'prj_1',
      currentHref: 'http://127.0.0.1:3100/?view=specification&project=prj_1',
      nextHref: 'http://127.0.0.1:3100/?view=specification&project=prj_2',
      nextRoute: { nav: 'active_spec', projectId: 'prj_2' },
      autosaveStatus: 'error',
      costingDirty: false,
      isSavePending: false,
      restoreHref: (href) => restored.push(href),
      applyRoute: (_route, href) => applied.push(href),
      requestLeaveConfirmation: () => {
        confirmCalls += 1;
      },
    }),
    'blocked',
  );
  assert.equal(confirmCalls, 1);

  // Save already in progress -> restores URL without overwriting pending leave action
  assert.equal(
    handlePopstateWithUnsavedGuard({
      currentNav: 'active_spec',
      currentProjectId: 'prj_1',
      currentHref: 'http://127.0.0.1:3100/?view=specification&project=prj_1',
      nextHref: 'http://127.0.0.1:3100/',
      nextRoute: { nav: 'workspace', projectId: null },
      autosaveStatus: 'saving',
      costingDirty: false,
      isSavePending: true,
      restoreHref: (href) => restored.push(href),
      applyRoute: (_route, href) => applied.push(href),
      requestLeaveConfirmation: () => {
        confirmCalls += 1;
      },
    }),
    'blocked',
  );
  assert.equal(confirmCalls, 1, 'In-flight save must not have its leave action overwritten');
  assert.equal(restored.length, 2);

  // Staying on the same pack (e.g. submission query param change) -> applied directly
  assert.equal(
    handlePopstateWithUnsavedGuard({
      currentNav: 'active_spec',
      currentProjectId: 'prj_1',
      currentHref: 'http://127.0.0.1:3100/?view=specification&project=prj_1&submission=sub_1',
      nextHref: 'http://127.0.0.1:3100/?view=specification&project=prj_1',
      nextRoute: { nav: 'active_spec', projectId: 'prj_1' },
      autosaveStatus: 'unsaved_changes',
      costingDirty: true,
      isSavePending: false,
      restoreHref: (href) => restored.push(href),
      applyRoute: (_route, href) => applied.push(href),
      requestLeaveConfirmation: () => {
        confirmCalls += 1;
      },
    }),
    'applied',
  );
  assert.deepEqual(applied, ['http://127.0.0.1:3100/?view=specification&project=prj_1']);

  // Clean state -> applied directly
  assert.equal(
    handlePopstateWithUnsavedGuard({
      currentNav: 'active_spec',
      currentProjectId: 'prj_1',
      currentHref: 'http://127.0.0.1:3100/?view=specification&project=prj_1',
      nextHref: 'http://127.0.0.1:3100/',
      nextRoute: { nav: 'workspace', projectId: null },
      autosaveStatus: 'saved',
      costingDirty: false,
      isSavePending: false,
      restoreHref: (href) => restored.push(href),
      applyRoute: (_route, href) => applied.push(href),
      requestLeaveConfirmation: () => {
        confirmCalls += 1;
      },
    }),
    'applied',
  );
  assert.equal(applied.length, 2);
});

test('executeLeaveSave returns saved on success and surfaces inline error messages on failure or rejection', async () => {
  const okResult = await executeLeaveSave({
    saveProject: async () => true,
    getFailureMessage: () => null,
  });
  assert.deepEqual(okResult, { status: 'saved' });

  const conflictResult = await executeLeaveSave({
    saveProject: async () => false,
    getFailureMessage: () => 'Revision conflict: another teammate saved a newer version.',
  });
  assert.deepEqual(conflictResult, {
    status: 'failed',
    errorMessage: 'Revision conflict: another teammate saved a newer version.',
  });

  const fallbackResult = await executeLeaveSave({
    saveProject: async () => false,
    getFailureMessage: () => null,
  });
  assert.equal(fallbackResult.status, 'failed');
  if (fallbackResult.status === 'failed') {
    assert.match(fallbackResult.errorMessage, /could not be saved/i);
  }

  const thrownResult = await executeLeaveSave({
    saveProject: async () => {
      throw new Error('Network unavailable');
    },
    getFailureMessage: () => null,
  });
  assert.deepEqual(thrownResult, {
    status: 'failed',
    errorMessage: 'Network unavailable',
  });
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

async function withMockFetch<T>(mockFetch: typeof fetch, run: () => Promise<T>): Promise<T> {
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

test('combineSaveStates prioritizes error > saving > unsaved_changes > saved', () => {
  assert.equal(combineSaveStates('saved', 'saved'), 'saved');
  assert.equal(combineSaveStates('saved', 'unsaved_changes'), 'unsaved_changes');
  assert.equal(combineSaveStates('unsaved_changes', 'saved'), 'unsaved_changes');
  assert.equal(combineSaveStates('unsaved_changes', 'saving'), 'saving');
  assert.equal(combineSaveStates('saving', 'error'), 'error');
  assert.equal(combineSaveStates('error', 'saving'), 'error');
});

test('createSerializedAutosaveController serializes overlapping edits so stateVersion is never stale and flushes cleanly', async () => {
  let dirty = false;
  let version = 0;
  let inFlightCount = 0;
  let maxConcurrent = 0;
  const savedVersions: number[] = [];
  let releaseFirstSave: () => void = () => undefined;

  const controller = createSerializedAutosaveController({
    delayMs: 25,
    canSave: () => true,
    isDirty: () => dirty,
    performSave: async () => {
      inFlightCount += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlightCount);
      const sentVersion = version;
      savedVersions.push(sentVersion);
      if (sentVersion === 0) {
        await new Promise<void>((resolve) => {
          releaseFirstSave = resolve;
        });
      } else {
        await new Promise((r) => setTimeout(r, 10));
      }
      version = sentVersion + 1;
      // Clear dirty only if this was the second edit
      if (sentVersion >= 1) {
        dirty = false;
      }
      inFlightCount -= 1;
      return true;
    },
  });

  // First edit schedules save
  dirty = true;
  controller.schedule();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(inFlightCount, 1, 'First save should be in-flight');

  // Second edit arrives while first save is still in-flight, followed by immediate flush
  dirty = true;
  const flushPromise = controller.flush();
  assert.equal(maxConcurrent, 1, 'Must never run two saves concurrently');

  releaseFirstSave?.();
  const ok = await flushPromise;
  assert.equal(ok, true);
  assert.equal(maxConcurrent, 1, 'All saves must execute strictly sequentially');
  assert.deepEqual(savedVersions, [0, 1], 'Second save must send updated stateVersion from first save');
  assert.equal(dirty, false);
  controller.cancel();
});

test('executeLeaveSave flushes costing when provided and surfaces costing failure messages', async () => {
  const calls: string[] = [];
  const okResult = await executeLeaveSave({
    saveProject: async () => {
      calls.push('project');
      return true;
    },
    saveCosting: async () => {
      calls.push('costing');
      return true;
    },
    getFailureMessage: () => null,
    getCostingFailureMessage: () => null,
  });
  assert.deepEqual(okResult, { status: 'saved' });
  assert.deepEqual(calls, ['project', 'costing']);

  const failResult = await executeLeaveSave({
    saveProject: async () => true,
    saveCosting: async () => false,
    getFailureMessage: () => null,
    getCostingFailureMessage: () => 'Costing version conflict.',
  });
  assert.deepEqual(failResult, {
    status: 'failed',
    errorMessage: 'Costing version conflict.',
  });
});

test('getSupportUrl resolves configured URL, falls back when blank, and rejects unsafe schemes', () => {
  assert.equal(getSupportUrl(''), DEFAULT_SUPPORT_URL);
  assert.equal(getSupportUrl('https://help.runapparel.com/hc'), 'https://help.runapparel.com/hc');
  assert.equal(isExternalSupportUrl('https://help.runapparel.com/hc'), true);
  assert.equal(isExternalSupportUrl(DEFAULT_SUPPORT_URL), false);
  assert.equal(getSupportUrl('javascript:alert(1)'), DEFAULT_SUPPORT_URL);
});
