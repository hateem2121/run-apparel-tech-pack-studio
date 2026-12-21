import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Sheet } from '../../components/Sheet';
import { StatusMessage } from '../../components/StatusMessage';

export type LibraryKind = 'fabric' | 'trim' | 'colorway' | 'pom';

export type LibraryListStatusState = {
  message: string | null;
  key: number;
};

const LIBRARY_KIND_NOUNS: Record<LibraryKind, { singular: string; plural: string }> = {
  fabric: { singular: 'fabric', plural: 'fabrics' },
  trim: { singular: 'trim', plural: 'trims' },
  colorway: { singular: 'colour', plural: 'colours' },
  pom: { singular: 'Point of Measure', plural: 'Points of Measure' },
};

/**
 * Formats an item-identifying accessible label prefixed with the exact visible button text
 * (WCAG 2.2 SC 2.4.6, 2.5.3, 4.1.2).
 */
export function formatLibraryActionLabel(action: string, code: string, name?: string | null): string {
  const detail = [code.trim(), (name ?? '').trim()].filter(Boolean).join(' ');
  return detail ? `${action}: ${detail}` : action;
}

/**
 * Formats polite live-region search/list status copy for brand library drawers
 * (WCAG 2.2 SC 4.1.3 / ARIA22).
 */
export function formatLibraryListStatus(kind: LibraryKind, count: number, search: string): string {
  const { singular, plural } = LIBRARY_KIND_NOUNS[kind];
  if (count === 0) {
    return search.trim().length > 0 ? `No ${plural} match your search` : `No ${plural} in your brand library yet.`;
  }
  return `Showing ${count} ${count === 1 ? singular : plural}`;
}

export type LibraryLoadToken = {
  seq: number;
  shouldAnnounce: boolean;
};

/**
 * Manages request-sequence-guarded polite live search announcements for brand library drawers.
 * Stale responses are ignored, and post-mutation reloads can pass `{ announce: false }`
 * to avoid duplicate announcements alongside action status banners.
 */
export function useLibraryListStatus(isOpen: boolean, isFormOpen: boolean) {
  const [listStatus, setListStatus] = useState<LibraryListStatusState>({
    message: null,
    key: 0,
  });
  const isFormOpenRef = useRef(isFormOpen);
  isFormOpenRef.current = isFormOpen;
  const loadRequestSeqRef = useRef(0);

  useEffect(() => {
    if (!isOpen) {
      loadRequestSeqRef.current += 1;
      setListStatus((prev) => ({ message: null, key: prev.key }));
    }
  }, [isOpen]);

  const markListVisible = useCallback(() => {
    isFormOpenRef.current = false;
  }, []);

  const beginLoad = useCallback((loadingMessage: string, options?: { announce?: boolean }): LibraryLoadToken => {
    const shouldAnnounce = (options?.announce ?? true) && !isFormOpenRef.current;
    const seq = ++loadRequestSeqRef.current;
    if (shouldAnnounce) {
      setListStatus((prev) => ({ message: loadingMessage, key: prev.key + 1 }));
    }
    return { seq, shouldAnnounce };
  }, []);

  const isCurrentRequest = useCallback((seq: number): boolean => {
    return seq === loadRequestSeqRef.current;
  }, []);

  const completeLoad = useCallback((token: LibraryLoadToken, settledMessage: string): boolean => {
    if (token.seq !== loadRequestSeqRef.current) return false;
    if (token.shouldAnnounce && !isFormOpenRef.current) {
      setListStatus((prev) => ({ message: settledMessage, key: prev.key + 1 }));
    }
    return true;
  }, []);

  const failLoad = useCallback((seq: number): boolean => {
    if (seq !== loadRequestSeqRef.current) return false;
    setListStatus((prev) => ({ message: null, key: prev.key }));
    return true;
  }, []);

  return {
    listStatus,
    markListVisible,
    beginLoad,
    isCurrentRequest,
    completeLoad,
    failLoad,
  };
}

/**
 * Contiguous `<h3>` card heading rendered beneath `Sheet`'s `<h2>` title (WCAG 2.2 SC 1.3.1).
 */
export function LibraryCardTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={className ?? 'text-body font-semibold text-text'}>{children}</h3>;
}

/**
 * Contiguous `<h4>` section heading for "Where used" inside the `<h3>` editor view (WCAG 2.2 SC 1.3.1).
 */
export function LibraryWhereUsedHeading({ count }: { count: number }) {
  return <h4 className="text-label font-bold">Where used ({count})</h4>;
}

export type LibraryDrawerShellProps = {
  title: string;
  description: string;
  isOpen: boolean;
  onClose(): void;
  drawerTestId: string;
  editorTestId: string;
  listStatusTestId?: string;
  banners?: ReactNode;
  listStatus: LibraryListStatusState;
  isFormOpen: boolean;
  editorTitle: string;
  onBackToList(): void;
  /**
   * Key matching `data-library-focus-key` on the triggering New or Edit button.
   * Restored on returning from editor to list; falls back to the search input if unmounted.
   */
  returnFocusKey: string | null;
  /** Resets focus-transition tracking when switching drawer sub-kinds (e.g. fabric -> trim). */
  resetKey?: string;
  editorContent: ReactNode;
  listContent: ReactNode;
};

/**
 * Thin shared shell for Brand Material and Brand POM library drawers.
 *
 * Centralizes:
 * - `Sheet` (`<h2>` title) wrapping
 * - Contiguous `<h2> -> <h3>` editor heading and `Back to list` header
 * - Focus handoff into the `<h3>` editor heading and back to the triggering control (or search input fallback)
 * - Persistent visually-hidden `StatusMessage` polite live region for search/list results
 */
export function LibraryDrawerShell({
  title,
  description,
  isOpen,
  onClose,
  drawerTestId,
  editorTestId,
  listStatusTestId = 'library-list-status',
  banners,
  listStatus,
  isFormOpen,
  editorTitle,
  onBackToList,
  returnFocusKey,
  resetKey,
  editorContent,
  listContent,
}: LibraryDrawerShellProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const editorHeadingRef = useRef<HTMLHeadingElement>(null);
  const wasFormOpenRef = useRef(false);
  const lastResetKeyRef = useRef(resetKey);

  useEffect(() => {
    if (!isOpen) {
      wasFormOpenRef.current = false;
      return;
    }

    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      wasFormOpenRef.current = isFormOpen;
      return;
    }

    const wasFormOpen = wasFormOpenRef.current;
    wasFormOpenRef.current = isFormOpen;

    if (isFormOpen && !wasFormOpen) {
      editorHeadingRef.current?.focus();
      return;
    }

    if (!isFormOpen && wasFormOpen) {
      const container = drawerRef.current;
      if (!container) return;

      let trigger: HTMLElement | null = null;
      if (returnFocusKey) {
        const candidates = container.querySelectorAll<HTMLElement>('[data-library-focus-key]');
        for (const candidate of candidates) {
          if (candidate.dataset.libraryFocusKey === returnFocusKey) {
            trigger = candidate;
            break;
          }
        }
      }

      if (trigger) {
        trigger.focus();
        return;
      }

      const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]');
      searchInput?.focus();
    }
  }, [isOpen, isFormOpen, returnFocusKey, resetKey]);

  if (!isOpen) return null;

  return (
    <Sheet
      title={title}
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {() => (
        <div ref={drawerRef} className="flex flex-col gap-5" data-testid={drawerTestId}>
          <p className="text-label text-muted">{description}</p>

          {banners}

          <StatusMessage
            visuallyHidden
            tone="info"
            message={isFormOpen ? null : listStatus.message}
            messageKey={listStatus.key}
            testId={listStatusTestId}
          />

          {isFormOpen ? (
            <div
              className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
              data-testid={editorTestId}
            >
              <div className="flex items-center justify-between gap-2">
                <h3
                  ref={editorHeadingRef}
                  tabIndex={-1}
                  className="text-body font-bold outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {editorTitle}
                </h3>
                <Button size="small" variant="quiet" onPress={onBackToList}>
                  Back to list
                </Button>
              </div>
              {editorContent}
            </div>
          ) : (
            listContent
          )}
        </div>
      )}
    </Sheet>
  );
}
