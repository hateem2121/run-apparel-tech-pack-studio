import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { TechPackProject } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { draftRecoveryService, evaluateBufferedDraftStatus } from '../services/draftRecoveryService';
import { createDebouncedTaskScheduler, createDraftFlushLifecycleListeners } from '../ui/editor/autosaveHelpers';

type MockStorageRecord = {
  storage: Storage;
  writes: Array<{ key: string; bytes: number }>;
  removals: string[];
  setThrowOnWrite: (shouldThrow: boolean) => void;
};

function createMockStorage(): MockStorageRecord {
  const store = new Map<string, string>();
  const writes: Array<{ key: string; bytes: number }> = [];
  const removals: string[] = [];
  let throwOnWrite = false;

  const storage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      removals.push(key);
      store.delete(key);
    },
    setItem(key: string, value: string) {
      if (throwOnWrite) {
        throw new Error('QuotaExceededError');
      }
      writes.push({ key, bytes: Buffer.byteLength(value, 'utf8') });
      store.set(key, value);
    },
  };

  return {
    storage,
    writes,
    removals,
    setThrowOnWrite: (shouldThrow: boolean) => {
      throwOnWrite = shouldThrow;
    },
  };
}

async function withMockBrowserWindow<T>(run: (local: MockStorageRecord, session: MockStorageRecord) => Promise<T> | T) {
  const local = createMockStorage();
  const session = createMockStorage();
  const previousWindow = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      localStorage: local.storage,
      sessionStorage: session.storage,
    },
  });
  try {
    return await run(local, session);
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        writable: true,
        value: previousWindow,
      });
    }
  }
}

async function createBomFixture(bomCount: number): Promise<TechPackProject> {
  const store = new SqliteTechPackStore(':memory:');
  const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const project = await store.createProject(alpha, {
    styleCode: `RUN-BOM-${bomCount}`,
    styleName: `Benchmark Pack ${bomCount} BOM`,
    categoryId: 'activewear_compression',
    editingMode: 'professional',
  });
  const seedBom = project.bomEntries[0];
  assert.ok(seedBom, 'Starter project should have at least one BOM entry');
  const expandedBom = Array.from({ length: bomCount }, (_, index) => ({
    ...seedBom,
    id: `bom_bench_${bomCount}_${index + 1}`,
    partCode: `BOM-${String(index + 1).padStart(3, '0')}`,
    componentName: `${seedBom.componentName} #${index + 1}`,
    supplierRef: `Supplier ${index + 1}`,
    finishAndPerformance: `Production specification note for BOM item ${index + 1} with colourway and trim details.`,
  }));
  return {
    ...project,
    bomEntries: expandedBom,
  };
}

test('20-keystroke burst invokes debounced validation (250ms) and draft persistence (500ms) at most once after burst', async () => {
  const baseProject = await createBomFixture(10);
  await withMockBrowserWindow(async () => {
    let validationCalls = 0;
    let draftSaveCalls = 0;
    let lastValidatedName = '';
    let lastSavedName = '';

    const validationScheduler = createDebouncedTaskScheduler<{ draft: TechPackProject }>({
      delayMs: 40,
      onRun: ({ draft }) => {
        validationCalls += 1;
        validateTechPackProject(draft);
        lastValidatedName = draft.style.styleName;
      },
    });
    const draftScheduler = createDebouncedTaskScheduler<{ draft: TechPackProject; base: TechPackProject }>({
      delayMs: 80,
      onRun: ({ draft, base }) => {
        draftSaveCalls += 1;
        const saved = draftRecoveryService.saveDraftToBuffer(draft, base);
        assert.ok(saved);
        lastSavedName = saved.projectDraft.style.styleName;
      },
    });

    // Simulate 20 rapid consecutive keystrokes
    for (let i = 1; i <= 20; i++) {
      const next: TechPackProject = {
        ...baseProject,
        style: {
          ...baseProject.style,
          styleName: `${baseProject.style.styleName} ${'x'.repeat(i)}`,
        },
      };
      validationScheduler.schedule({ draft: next });
      draftScheduler.schedule({ draft: next, base: baseProject });
    }

    assert.equal(validationCalls, 0, 'Validation must not run synchronously during keystroke burst');
    assert.equal(draftSaveCalls, 0, 'Draft buffer save must not run synchronously during keystroke burst');

    await new Promise((resolve) => setTimeout(resolve, 120));

    assert.equal(validationCalls, 1, 'Validation must run at most once after a 20-keystroke burst');
    assert.equal(draftSaveCalls, 1, 'Draft buffer persistence must run at most once after a 20-keystroke burst');
    assert.equal(lastValidatedName, `${baseProject.style.styleName} ${'x'.repeat(20)}`);
    assert.equal(lastSavedName, `${baseProject.style.styleName} ${'x'.repeat(20)}`);
  });
});

test('beforeunload, pagehide, and hidden visibilitychange flush pending debounced draft writes synchronously', async () => {
  const baseProject = await createBomFixture(5);
  await withMockBrowserWindow(async () => {
    const windowTarget = new EventTarget();
    const documentTarget = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    let flushes = 0;

    const draftScheduler = createDebouncedTaskScheduler<{ draft: TechPackProject; base: TechPackProject }>({
      delayMs: 500,
      onRun: ({ draft, base }) => {
        flushes += 1;
        draftRecoveryService.saveDraftToBuffer(draft, base);
      },
    });

    const cleanup = createDraftFlushLifecycleListeners({
      onFlush: () => {
        draftScheduler.flushNow();
      },
      windowTarget,
      documentTarget,
    });

    try {
      // 1. beforeunload flushes synchronously
      const draft1: TechPackProject = {
        ...baseProject,
        style: { ...baseProject.style, styleName: 'BeforeUnload Draft' },
      };
      draftScheduler.schedule({ draft: draft1, base: baseProject });
      assert.equal(flushes, 0);
      windowTarget.dispatchEvent(new Event('beforeunload'));
      assert.equal(flushes, 1, 'beforeunload must synchronously flush pending draft');
      const loaded1 = draftRecoveryService.loadBufferedDraft(baseProject.id);
      assert.equal(loaded1?.projectDraft.style.styleName, 'BeforeUnload Draft');
      assert.equal(loaded1?.baseProject?.style.styleName, baseProject.style.styleName);

      // 2. pagehide flushes synchronously
      const draft2: TechPackProject = {
        ...baseProject,
        style: { ...baseProject.style, styleName: 'PageHide Draft' },
      };
      draftScheduler.schedule({ draft: draft2, base: baseProject });
      windowTarget.dispatchEvent(new Event('pagehide'));
      assert.equal(flushes, 2, 'pagehide must synchronously flush pending draft');
      assert.equal(
        draftRecoveryService.loadBufferedDraft(baseProject.id)?.projectDraft.style.styleName,
        'PageHide Draft',
      );

      // 3. visible visibilitychange does NOT flush; hidden visibilitychange DOES flush synchronously
      const draft3: TechPackProject = {
        ...baseProject,
        style: { ...baseProject.style, styleName: 'HiddenTab Draft' },
      };
      draftScheduler.schedule({ draft: draft3, base: baseProject });
      documentTarget.visibilityState = 'visible';
      documentTarget.dispatchEvent(new Event('visibilitychange'));
      assert.equal(flushes, 2, 'visible visibilitychange must not flush pending draft');

      documentTarget.visibilityState = 'hidden';
      documentTarget.dispatchEvent(new Event('visibilitychange'));
      assert.equal(flushes, 3, 'hidden visibilitychange must synchronously flush pending draft');
      const loaded3 = draftRecoveryService.loadBufferedDraft(baseProject.id);
      assert.equal(loaded3?.projectDraft.style.styleName, 'HiddenTab Draft');
      assert.ok(loaded3?.baseProject, 'Reassembled envelope must preserve baseProject for conflict merges');

      // Verify both same-revision recovery and stale conflict merge classification
      assert.equal(evaluateBufferedDraftStatus(loaded3, baseProject).status, 'recoverable_same_revision');
      const newerServerProject: TechPackProject = {
        ...baseProject,
        revisionNumber: baseProject.revisionNumber + 1,
        updatedAt: '2026-12-20T12:00:00.000Z',
      };
      const staleEval = evaluateBufferedDraftStatus(loaded3, newerServerProject);
      assert.equal(staleEval.status, 'stale_conflict_newer_on_server');
      assert.equal(staleEval.envelope?.baseProject?.updatedAt, baseProject.updatedAt);
    } finally {
      cleanup();
      draftScheduler.cancel();
    }
  });
});

test('split baseProject storage cuts per-edit localStorage write size by >=48% on 50-BOM and 100-BOM packs and cleans up companion keys', async () => {
  for (const bomCount of [50, 100]) {
    const baseProject = await createBomFixture(bomCount);
    await withMockBrowserWindow((local) => {
      const firstDraft: TechPackProject = {
        ...baseProject,
        style: { ...baseProject.style, styleName: `${baseProject.style.styleName} edit 1` },
      };
      const firstEnvelope = draftRecoveryService.saveDraftToBuffer(firstDraft, baseProject);
      assert.ok(firstEnvelope);
      assert.equal(local.writes.length, 2, 'First save for a baseline should write companion base key and draft key');
      assert.ok(
        local.writes[0].key.startsWith('run_tp_draft_base_v1_'),
        'First write should store baseProject under companion base key',
      );
      assert.ok(
        local.writes[1].key.startsWith('run_tp_draft_buffer_v1_'),
        'Second write should store draft envelope under buffer key',
      );

      // Verify draft key does NOT embed baseProject inline (regression guard against double-copy serialization)
      const storedDraftRaw = local.storage.getItem(local.writes[1].key);
      assert.ok(storedDraftRaw);
      const parsedStoredDraft = JSON.parse(storedDraftRaw) as Record<string, unknown>;
      assert.equal(parsedStoredDraft.baseProject, undefined, 'Draft key must not embed baseProject inline');

      // Subsequent edit with unchanged baseProject writes ONLY the draft key
      const secondDraft: TechPackProject = {
        ...baseProject,
        style: { ...baseProject.style, styleName: `${baseProject.style.styleName} edit 2` },
      };
      const secondEnvelope = draftRecoveryService.saveDraftToBuffer(secondDraft, baseProject);
      assert.ok(secondEnvelope);
      assert.equal(local.writes.length, 3, 'Subsequent edits with unchanged baseProject must not rewrite base key');
      const perEditBytes = local.writes[2].bytes;

      // Compare against legacy double-copy envelope size
      const legacyDoubleCopyBytes = Buffer.byteLength(JSON.stringify(secondEnvelope), 'utf8');
      const reductionRatio = (legacyDoubleCopyBytes - perEditBytes) / legacyDoubleCopyBytes;
      assert.ok(
        reductionRatio >= 0.48,
        `Expected >= 48% payload reduction on ${bomCount}-BOM pack, got ${(reductionRatio * 100).toFixed(1)}% (${perEditBytes} vs ${legacyDoubleCopyBytes} bytes)`,
      );

      // Reassembled envelope includes both projectDraft and baseProject
      const loaded = draftRecoveryService.loadBufferedDraft(baseProject.id);
      assert.ok(loaded);
      assert.equal(loaded.projectDraft.style.styleName, secondDraft.style.styleName);
      assert.equal(loaded.baseProject?.style.styleName, baseProject.style.styleName);

      // Updating baseProject revision/updatedAt rewrites companion base key once
      const updatedBase: TechPackProject = {
        ...baseProject,
        revisionNumber: baseProject.revisionNumber + 1,
        updatedAt: '2026-12-20T15:00:00.000Z',
      };
      const thirdDraft: TechPackProject = {
        ...updatedBase,
        style: { ...updatedBase.style, styleName: `${updatedBase.style.styleName} edit 3` },
      };
      const thirdEnvelope = draftRecoveryService.saveDraftToBuffer(thirdDraft, updatedBase);
      assert.ok(thirdEnvelope);
      assert.equal(local.writes.length, 5, 'New baseProject baseline should refresh companion base key once');
      assert.equal(
        draftRecoveryService.loadBufferedDraft(baseProject.id)?.baseProject?.updatedAt,
        updatedBase.updatedAt,
      );

      // clearBufferedDraft removes BOTH draft key and companion base key
      draftRecoveryService.clearBufferedDraft(baseProject.id, thirdEnvelope);
      assert.equal(local.storage.length, 0, 'clearBufferedDraft must remove both draft and companion base keys');

      // Quota failure returns null so draftCopyUnavailable banner triggers
      local.setThrowOnWrite(true);
      const quotaResult = draftRecoveryService.saveDraftToBuffer(thirdDraft, updatedBase);
      assert.equal(quotaResult, null, 'Storage quota error must return null');
    });
  }
});

test('loadBufferedDraft remains backward-compatible with legacy single-key envelopes storing baseProject inline', async () => {
  const baseProject = await createBomFixture(3);
  const editedDraft: TechPackProject = {
    ...baseProject,
    style: { ...baseProject.style, styleName: 'Legacy Inline Draft' },
  };

  await withMockBrowserWindow((local) => {
    const legacyEnvelope = {
      projectId: baseProject.id,
      organizationId: baseProject.organizationId,
      baseRevisionNumber: baseProject.revisionNumber,
      bufferedAt: '2026-12-20T09:00:00.000Z',
      savedAtIso: '2026-12-20T09:00:00.000Z',
      projectDraft: editedDraft,
      baseProject,
      draftOwnerId: baseProject.ownerUserId,
    };
    local.storage.setItem(`run_tp_draft_buffer_v1_${baseProject.id}`, JSON.stringify(legacyEnvelope));

    const loaded = draftRecoveryService.loadBufferedDraft(baseProject.id);
    assert.ok(loaded, 'Legacy single-key envelope must load cleanly');
    assert.equal(loaded.projectDraft.style.styleName, 'Legacy Inline Draft');
    assert.equal(loaded.baseProject?.style.styleName, baseProject.style.styleName);
    assert.equal(evaluateBufferedDraftStatus(loaded, baseProject).status, 'recoverable_same_revision');

    const newerServer: TechPackProject = {
      ...baseProject,
      revisionNumber: baseProject.revisionNumber + 1,
      updatedAt: '2026-12-20T18:00:00.000Z',
    };
    assert.equal(evaluateBufferedDraftStatus(loaded, newerServer).status, 'stale_conflict_newer_on_server');
  });
});

test('cancelling pending validation and draft timers on project switch or save prevents stale writes', async () => {
  const baseProject = await createBomFixture(4);
  await withMockBrowserWindow(async (local) => {
    let validationRuns = 0;
    let draftRuns = 0;

    const validationScheduler = createDebouncedTaskScheduler<{ draft: TechPackProject }>({
      delayMs: 30,
      onRun: () => {
        validationRuns += 1;
      },
    });
    const draftScheduler = createDebouncedTaskScheduler<{ draft: TechPackProject; base: TechPackProject }>({
      delayMs: 50,
      onRun: ({ draft, base }) => {
        draftRuns += 1;
        draftRecoveryService.saveDraftToBuffer(draft, base);
      },
    });

    const edited: TechPackProject = {
      ...baseProject,
      style: { ...baseProject.style, styleName: 'Pending Edit Before Save' },
    };
    validationScheduler.schedule({ draft: edited });
    draftScheduler.schedule({ draft: edited, base: baseProject });

    // Simulate setActiveProject / confirmed handleSaveProject cancelling pending timers
    validationScheduler.cancel();
    draftScheduler.cancel();

    await new Promise((resolve) => setTimeout(resolve, 90));
    assert.equal(validationRuns, 0, 'Cancelled validation timer must not fire after project switch or save');
    assert.equal(draftRuns, 0, 'Cancelled draft timer must not fire after project switch or save');
    assert.equal(local.writes.length, 0, 'No stale draft buffer may be written after cancellation');
  });
});

test('regression guard: App.tsx keeps handleChangeProjectDraft debounced and does not run validation or draft writes synchronously per keystroke', () => {
  const appSource = readFileSync('src/App.tsx', 'utf8');
  const handlerMatch = appSource.match(
    /const handleChangeProjectDraft = \(next: TechPackProject\) => \{[\s\S]*?\n {2}\};/,
  );
  assert.ok(handlerMatch, 'handleChangeProjectDraft must exist in src/App.tsx');
  const handlerBody = handlerMatch[0];

  assert.ok(handlerBody.includes('showProjectDraft(next);'), 'showProjectDraft(next) must stay synchronous');
  assert.ok(
    handlerBody.includes('validationSchedulerRef.current?.schedule('),
    'handleChangeProjectDraft must schedule validation on the debounced scheduler',
  );
  assert.ok(
    handlerBody.includes('browserDraftSchedulerRef.current?.schedule('),
    'handleChangeProjectDraft must schedule browser draft persistence on the debounced scheduler',
  );
  assert.ok(
    !handlerBody.includes('runValidationForEdit('),
    'handleChangeProjectDraft must not invoke runValidationForEdit synchronously per keystroke',
  );
  assert.ok(
    !handlerBody.includes('keepBrowserDraft('),
    'handleChangeProjectDraft must not invoke keepBrowserDraft synchronously per keystroke',
  );
  assert.ok(appSource.includes('delayMs: 250'), 'Validation debounce delay must be 250 ms');
  assert.ok(appSource.includes('delayMs: 500'), 'Browser draft debounce delay must be 500 ms');
});

test('regression guard: handleOpenProject in App.tsx and DeferredMenu.tsx have no eager requestIdleCallback warmup and gate draft recovery on run_tp_draft_buffer_v1_ keys', () => {
  const appSource = readFileSync('src/App.tsx', 'utf8');
  const deferredMenuSource = readFileSync('src/ui/components/DeferredMenu.tsx', 'utf8');
  const openProjectMatch = appSource.match(
    /const handleOpenProject = useCallback\([\s\S]*?\n {4}\[setActiveNav, setActiveProject\],\n {2}\);/,
  );
  assert.ok(openProjectMatch, 'handleOpenProject must exist in src/App.tsx');
  const openProjectBody = openProjectMatch[0];

  assert.doesNotMatch(
    openProjectBody,
    /\brequestIdleCallback\b/,
    'handleOpenProject in src/App.tsx must not schedule eager requestIdleCallback warmup timers',
  );
  assert.doesNotMatch(
    openProjectBody,
    /\bloadValidationEngine\b/,
    'handleOpenProject in src/App.tsx must not eagerly warm validationEngine on project open',
  );
  assert.doesNotMatch(
    deferredMenuSource,
    /\brequestIdleCallback\b/,
    'src/ui/components/DeferredMenu.tsx must not schedule eager requestIdleCallback preload timers',
  );
  assert.ok(
    appSource.includes('run_tp_draft_buffer_v1_'),
    'src/App.tsx must check the run_tp_draft_buffer_v1_ localStorage key prefix before importing draftRecoveryService',
  );
  assert.ok(
    openProjectBody.includes('requestAnimationFrame'),
    'handleOpenProject in src/App.tsx must defer draft recovery loading to the next animation frame when a draft key exists',
  );
  assert.ok(
    appSource.includes("addEventListener('pointerdown'") &&
      appSource.includes("addEventListener('keydown'") &&
      appSource.includes("addEventListener('focusin'"),
    'src/App.tsx must gate validationEngine warmup on first editor interaction',
  );
});

test('present run_tp_draft_buffer_v1_ key triggers draft recovery evaluation for the matching project', async () => {
  const baseProject = await createBomFixture(1);
  const editedProject: TechPackProject = {
    ...baseProject,
    style: { ...baseProject.style, styleName: 'Recovered After Reload' },
  };
  await withMockBrowserWindow((local) => {
    const saved = draftRecoveryService.saveDraftToBuffer(editedProject, baseProject, baseProject.ownerUserId);
    assert.ok(saved, 'Expected draft to be buffered');

    const matchingKeys: string[] = [];
    const prefix = `run_tp_draft_buffer_v1_${baseProject.id}`;
    for (let i = 0; i < local.storage.length; i++) {
      const key = local.storage.key(i);
      if (key && (key === prefix || key.startsWith(`${prefix}:`))) {
        matchingKeys.push(key);
      }
    }
    assert.equal(matchingKeys.length, 1, 'Expected a matching run_tp_draft_buffer_v1_ key in localStorage');

    const buffered = draftRecoveryService.loadBufferedDraft(baseProject.id, baseProject.ownerUserId);
    const status = evaluateBufferedDraftStatus(buffered, baseProject);
    assert.equal(status.status, 'recoverable_same_revision');
    assert.equal(status.envelope?.projectDraft.style.styleName, 'Recovered After Reload');
  });
});
