export type AutosaveState = 'saved' | 'unsaved_changes' | 'saving' | 'error';

const SAVE_STATE_PRIORITY: Record<AutosaveState, number> = {
  saved: 0,
  unsaved_changes: 1,
  saving: 2,
  error: 3,
};

/**
 * Combines pack autosave state and costing autosave state for the top bar so
 * errors, in-flight saves, and unsaved edits from either surface are never hidden.
 */
export function combineSaveStates(packState: AutosaveState, costingState: AutosaveState): AutosaveState {
  return SAVE_STATE_PRIORITY[costingState] > SAVE_STATE_PRIORITY[packState] ? costingState : packState;
}

export type SerializedAutosaveControllerOptions = {
  delayMs: number;
  canSave(): boolean;
  isDirty(): boolean;
  performSave(): Promise<boolean>;
};

/**
 * Debounced autosave controller that guarantees at most one in-flight save request
 * at a time. Edits arriving while a save is running are drained sequentially after
 * the current request resolves so newer saves always use the latest stateVersion.
 */
export function createSerializedAutosaveController({
  delayMs,
  canSave,
  isDirty,
  performSave,
}: SerializedAutosaveControllerOptions) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<boolean> | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = async (): Promise<boolean> => {
    cancel();
    if (!canSave()) return true;
    if (inFlight) {
      const firstOk = await inFlight;
      if (!firstOk) return false;
      if (!isDirty() || !canSave()) return true;
      return flush();
    }
    if (!isDirty()) return true;

    const run = (async () => {
      while (isDirty() && canSave()) {
        const ok = await performSave();
        if (!ok) return false;
      }
      return true;
    })();

    inFlight = run;
    try {
      return await run;
    } finally {
      if (inFlight === run) {
        inFlight = null;
      }
    }
  };

  const schedule = () => {
    cancel();
    if (!canSave()) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, delayMs);
  };

  return { schedule, cancel, flush };
}

export type DebouncedAutosaveOptions = {
  delayMs: number;
  canSave(): boolean;
  onSave(): Promise<unknown> | undefined;
};

/**
 * Coalesces rapid local edits into one background save after `delayMs`.
 * Pauses automatically whenever `canSave()` returns false (e.g. conflict or read-only).
 */
export function createDebouncedAutosaveScheduler({ delayMs, canSave, onSave }: DebouncedAutosaveOptions) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = () => {
    cancel();
    timer = setTimeout(() => {
      timer = null;
      if (canSave()) {
        void onSave();
      }
    }, delayMs);
  };

  const flushNow = () => {
    cancel();
    if (canSave()) {
      void onSave();
    }
  };

  return { schedule, cancel, flushNow };
}

export type DebouncedTaskOptions<T> = {
  delayMs: number;
  onRun(payload: T): void;
};

/**
 * Coalesces rapid payloads into a single trailing invocation after `delayMs`,
 * with synchronous `flushNow()` and `cancel()` controls.
 */
export function createDebouncedTaskScheduler<T>({ delayMs, onRun }: DebouncedTaskOptions<T>) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { value: T } | null = null;

  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pending = null;
  };

  const schedule = (payload: T) => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pending = { value: payload };
    timer = setTimeout(() => {
      timer = null;
      const next = pending;
      pending = null;
      if (next) {
        onRun(next.value);
      }
    }, delayMs);
  };

  const flushNow = (): boolean => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const next = pending;
    pending = null;
    if (!next) return false;
    onRun(next.value);
    return true;
  };

  const hasPending = (): boolean => pending !== null;

  return { schedule, cancel, flushNow, hasPending };
}

export type DraftFlushLifecycleOptions = {
  onFlush(): void;
  windowTarget?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
  documentTarget?:
    | (Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { visibilityState?: string })
    | null;
};

/**
 * Registers synchronous draft-flush listeners for `beforeunload`, `pagehide`,
 * and hidden `visibilitychange` events so pending debounced drafts survive
 * immediate tab close, reload, or backgrounding.
 */
export function createDraftFlushLifecycleListeners({
  onFlush,
  windowTarget = typeof window !== 'undefined' ? window : null,
  documentTarget = typeof document !== 'undefined' ? document : null,
}: DraftFlushLifecycleOptions): () => void {
  const onBeforeUnload = () => {
    onFlush();
  };
  const onPageHide = () => {
    onFlush();
  };
  const onVisibilityChange = () => {
    if (documentTarget?.visibilityState === 'hidden') {
      onFlush();
    }
  };

  windowTarget?.addEventListener('beforeunload', onBeforeUnload);
  windowTarget?.addEventListener('pagehide', onPageHide);
  documentTarget?.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    windowTarget?.removeEventListener('beforeunload', onBeforeUnload);
    windowTarget?.removeEventListener('pagehide', onPageHide);
    documentTarget?.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

/**
 * Commits a pending sub-item draft (e.g. typed fibre, new size, fit comment, section title)
 * when closing a drawer or clicking Done so valid text is never silently dropped.
 */
export function flushPendingSubDraft<T>(draft: T | null | undefined, commit: (value: T) => void): boolean {
  if (draft === null || draft === undefined) return false;
  if (typeof draft === 'string' && draft.trim() === '') return false;
  commit(draft);
  return true;
}

export function shouldBlockNavigationForUnsaved(autosaveStatus: AutosaveState, costingDirty: boolean): boolean {
  return (
    autosaveStatus === 'unsaved_changes' || autosaveStatus === 'saving' || autosaveStatus === 'error' || costingDirty
  );
}

export type OnlineAutosaveRecoveryOptions = {
  canRetry(): boolean;
  onRetry(): Promise<unknown> | undefined;
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null;
};

/**
 * Listens for browser `online` events and triggers a single recovery save when
 * `canRetry()` returns true (e.g. `autosaveStatus === 'error'` and no conflict or
 * session expiry dialog is blocking).
 */
export function createOnlineAutosaveRecovery({
  canRetry,
  onRetry,
  target = typeof window !== 'undefined' ? window : null,
}: OnlineAutosaveRecoveryOptions): () => void {
  if (!target) return () => undefined;
  const onOnline = () => {
    if (canRetry()) {
      void onRetry();
    }
  };
  target.addEventListener('online', onOnline);
  return () => {
    target.removeEventListener('online', onOnline);
  };
}

export function shouldGuardAlertNavigation(params: {
  activeNav: string;
  currentProjectId: string | null;
  isStaff: boolean;
  notificationProjectId: string;
}): boolean {
  if (params.activeNav !== 'active_spec') return false;
  if (params.isStaff) return true;
  return params.currentProjectId !== params.notificationProjectId;
}

function shouldGuardHistoryNavigation(params: {
  activeNav: string;
  currentProjectId: string | null;
  nextNav: string;
  nextProjectId: string | null;
  autosaveStatus: AutosaveState;
  costingDirty: boolean;
}): boolean {
  if (params.activeNav !== 'active_spec') return false;
  if (!shouldBlockNavigationForUnsaved(params.autosaveStatus, params.costingDirty)) return false;
  if (
    params.nextNav === 'active_spec' &&
    params.currentProjectId !== null &&
    params.nextProjectId === params.currentProjectId
  ) {
    return false;
  }
  return true;
}

export type PopstateGuardParams<TRoute extends { nav: string; projectId: string | null }> = {
  currentNav: string;
  currentProjectId: string | null;
  currentHref: string;
  nextHref: string;
  nextRoute: TRoute;
  autosaveStatus: AutosaveState;
  costingDirty: boolean;
  isSavePending: boolean;
  restoreHref: (href: string) => void;
  applyRoute: (route: TRoute, href: string) => void;
  requestLeaveConfirmation: (confirmAction: () => void) => void;
};

export function handlePopstateWithUnsavedGuard<TRoute extends { nav: string; projectId: string | null }>(
  params: PopstateGuardParams<TRoute>,
): 'blocked' | 'applied' {
  const shouldBlock = shouldGuardHistoryNavigation({
    activeNav: params.currentNav,
    currentProjectId: params.currentProjectId,
    nextNav: params.nextRoute.nav,
    nextProjectId: params.nextRoute.projectId,
    autosaveStatus: params.autosaveStatus,
    costingDirty: params.costingDirty,
  });

  if (!shouldBlock) {
    params.applyRoute(params.nextRoute, params.nextHref);
    return 'applied';
  }

  params.restoreHref(params.currentHref);
  if (!params.isSavePending) {
    params.requestLeaveConfirmation(() => {
      params.applyRoute(params.nextRoute, params.nextHref);
    });
  }
  return 'blocked';
}

export type LeaveSaveResult = { status: 'saved' } | { status: 'failed'; errorMessage: string };

const DEFAULT_LEAVE_SAVE_ERROR = 'Your changes could not be saved. Try again, stay here, or leave without saving.';

export async function executeLeaveSave(options: {
  saveProject: () => Promise<boolean>;
  saveCosting?: () => Promise<boolean>;
  getFailureMessage: () => string | null;
  getCostingFailureMessage?: () => string | null;
  fallbackMessage?: string;
}): Promise<LeaveSaveResult> {
  const fallback = options.fallbackMessage || DEFAULT_LEAVE_SAVE_ERROR;
  try {
    const ok = await options.saveProject();
    if (!ok) {
      return {
        status: 'failed',
        errorMessage: options.getFailureMessage() || fallback,
      };
    }
    if (options.saveCosting) {
      const costingOk = await options.saveCosting();
      if (!costingOk) {
        return {
          status: 'failed',
          errorMessage: options.getCostingFailureMessage?.() || options.getFailureMessage() || fallback,
        };
      }
    }
    return { status: 'saved' };
  } catch (err) {
    return {
      status: 'failed',
      errorMessage:
        (err instanceof Error && err.message) ||
        options.getCostingFailureMessage?.() ||
        options.getFailureMessage() ||
        fallback,
    };
  }
}
