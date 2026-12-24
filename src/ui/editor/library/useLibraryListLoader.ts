import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryListStatusState } from './LibraryDrawerShell';

export function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError';
}

type UseLibraryListLoaderOptions<TResult> = {
  isFormOpen: boolean;
  loadingMessage: string;
  errorFallbackMessage: string;
  fetchItems: (signal: AbortSignal) => Promise<TResult>;
  onLoaded: (result: TResult) => void;
  formatSettledStatus: (result: TResult) => string;
  onError: (message: string | null) => void;
};

export function useLibraryListLoader<TResult>({
  isFormOpen,
  loadingMessage,
  errorFallbackMessage,
  fetchItems,
  onLoaded,
  formatSettledStatus,
  onError,
}: UseLibraryListLoaderOptions<TResult>) {
  const [loading, setLoading] = useState(false);
  const [listStatus, setListStatus] = useState<LibraryListStatusState>({ message: null, key: 0 });

  const isFormOpenRef = useRef(isFormOpen);
  isFormOpenRef.current = isFormOpen;
  const loadRequestSeqRef = useRef(0);
  const activeRequestRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<number | null>(null);

  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const formatSettledStatusRef = useRef(formatSettledStatus);
  formatSettledStatusRef.current = formatSettledStatus;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const loadLibrary = useCallback(
    async (options?: { announce?: boolean; forceAnnounce?: boolean }) => {
      clearDebounceTimer();
      const shouldAnnounce = (options?.announce ?? true) && (options?.forceAnnounce || !isFormOpenRef.current);
      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;
      const seq = ++loadRequestSeqRef.current;
      setLoading(true);
      onErrorRef.current(null);
      if (shouldAnnounce) {
        setListStatus((prev) => ({ message: loadingMessage, key: prev.key + 1 }));
      }
      try {
        const result = await fetchItems(controller.signal);
        if (seq !== loadRequestSeqRef.current || controller.signal.aborted) return;
        onLoadedRef.current(result);
        if (shouldAnnounce && (options?.forceAnnounce || !isFormOpenRef.current)) {
          setListStatus((prev) => ({
            message: formatSettledStatusRef.current(result),
            key: prev.key + 1,
          }));
        }
      } catch (err) {
        if (seq !== loadRequestSeqRef.current || controller.signal.aborted || isAbortError(err)) return;
        onErrorRef.current(err instanceof Error ? err.message : errorFallbackMessage);
        setListStatus((prev) => ({ message: null, key: prev.key }));
      } finally {
        if (activeRequestRef.current === controller) {
          activeRequestRef.current = null;
        }
        if (seq === loadRequestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [clearDebounceTimer, fetchItems, loadingMessage, errorFallbackMessage],
  );

  const scheduleLoad = useCallback(
    (delayMs: number, options?: { announce?: boolean; forceAnnounce?: boolean }) => {
      clearDebounceTimer();
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void loadLibrary(options);
      }, delayMs);
    },
    [clearDebounceTimer, loadLibrary],
  );

  const cancelPendingLoad = useCallback(() => {
    clearDebounceTimer();
    loadRequestSeqRef.current += 1;
    activeRequestRef.current?.abort();
    activeRequestRef.current = null;
    setLoading(false);
    setListStatus((prev) => ({ message: null, key: prev.key }));
  }, [clearDebounceTimer]);

  useEffect(() => {
    return () => {
      clearDebounceTimer();
      loadRequestSeqRef.current += 1;
      activeRequestRef.current?.abort();
      activeRequestRef.current = null;
    };
  }, [clearDebounceTimer]);

  return { loading, listStatus, loadLibrary, scheduleLoad, cancelPendingLoad };
}
