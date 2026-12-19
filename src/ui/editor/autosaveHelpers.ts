export type AutosaveState = 'saved' | 'unsaved_changes' | 'saving' | 'error';

export type DebouncedAutosaveOptions = {
  delayMs: number;
  canSave(): boolean;
  onSave(): Promise<unknown> | void;
};

/**
 * Coalesces rapid local edits into one background save after `delayMs`.
 * Pauses automatically whenever `canSave()` returns false (e.g. conflict or read-only).
 */
export function createDebouncedAutosaveScheduler({
  delayMs,
  canSave,
  onSave,
}: DebouncedAutosaveOptions) {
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

/**
 * Commits a pending sub-item draft (e.g. typed fibre, new size, fit comment, section title)
 * when closing a drawer or clicking Done so valid text is never silently dropped.
 */
export function flushPendingSubDraft<T>(
  draft: T | null | undefined,
  commit: (value: T) => void,
): boolean {
  if (draft === null || draft === undefined) return false;
  if (typeof draft === 'string' && draft.trim() === '') return false;
  commit(draft);
  return true;
}

export function shouldBlockNavigationForUnsaved(
  autosaveStatus: AutosaveState,
  costingDirty: boolean,
): boolean {
  return autosaveStatus === 'unsaved_changes' || autosaveStatus === 'saving' || costingDirty;
}
