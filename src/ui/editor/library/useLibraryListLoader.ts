import { useCallback, useRef, useState } from 'react';

type LibraryListStatus = {
  message: string | null;
  key: number;
};

type UseLibraryListLoaderOptions<TResult> = {
  isFormOpen: boolean;
  loadingMessage: string;
  errorFallbackMessage: string;
  fetchItems: () => Promise<TResult>;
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
  const [listStatus, setListStatus] = useState<LibraryListStatus>({ message: null, key: 0 });

  const isFormOpenRef = useRef(isFormOpen);
  isFormOpenRef.current = isFormOpen;
  const loadRequestSeqRef = useRef(0);

  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const formatSettledStatusRef = useRef(formatSettledStatus);
  formatSettledStatusRef.current = formatSettledStatus;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const loadLibrary = useCallback(
    async (options?: { announce?: boolean; forceAnnounce?: boolean }) => {
      const shouldAnnounce = (options?.announce ?? true) && (options?.forceAnnounce || !isFormOpenRef.current);
      const seq = ++loadRequestSeqRef.current;
      setLoading(true);
      onErrorRef.current(null);
      if (shouldAnnounce) {
        setListStatus((prev) => ({ message: loadingMessage, key: prev.key + 1 }));
      }
      try {
        const result = await fetchItems();
        if (seq !== loadRequestSeqRef.current) return;
        onLoadedRef.current(result);
        if (shouldAnnounce && (options?.forceAnnounce || !isFormOpenRef.current)) {
          setListStatus((prev) => ({
            message: formatSettledStatusRef.current(result),
            key: prev.key + 1,
          }));
        }
      } catch (err) {
        if (seq !== loadRequestSeqRef.current) return;
        onErrorRef.current(err instanceof Error ? err.message : errorFallbackMessage);
        setListStatus((prev) => ({ message: null, key: prev.key }));
      } finally {
        if (seq === loadRequestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [fetchItems, loadingMessage, errorFallbackMessage],
  );

  const cancelPendingLoad = useCallback(() => {
    loadRequestSeqRef.current += 1;
    setListStatus((prev) => ({ message: null, key: prev.key }));
  }, []);

  return { loading, listStatus, loadLibrary, cancelPendingLoad };
}
