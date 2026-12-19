import assert from 'node:assert/strict';
import test from 'node:test';
import { notifyUnauthorizedForTest, registerUnauthorizedHandler } from '../services/apiClient';
import {
  createDebouncedAutosaveScheduler,
  executeLeaveSave,
  flushPendingSubDraft,
  handlePopstateWithUnsavedGuard,
  shouldBlockNavigationForUnsaved,
  shouldGuardAlertNavigation,
} from '../ui/editor/autosaveHelpers';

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

test('shouldBlockNavigationForUnsaved catches both unsaved pack edits and dirty costing', () => {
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
