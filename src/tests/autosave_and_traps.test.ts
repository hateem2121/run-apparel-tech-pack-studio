import assert from 'node:assert/strict';
import test from 'node:test';
import { notifyUnauthorizedForTest, registerUnauthorizedHandler } from '../services/apiClient';
import {
  createDebouncedAutosaveScheduler,
  flushPendingSubDraft,
  shouldBlockNavigationForUnsaved,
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
