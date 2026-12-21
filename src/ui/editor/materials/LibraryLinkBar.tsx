import { BookMarked, Link2, Unlink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { LibrarySyncMode } from '../../../domain/schemas';
import { Button } from '../../components/Button';

export type SavedLibraryRef = {
  id: string;
  version: number;
};

export type LibraryEntityLabel = 'colour' | 'fabric' | 'trim';

export type LibraryLinkBarProps = {
  itemId: string;
  libraryItemId?: string;
  libraryVersion?: number;
  syncMode?: LibrarySyncMode;
  entityLabel: LibraryEntityLabel;
  testIdPrefix: 'colour' | 'material' | 'trim';
  isReadOnly: boolean;
  onDetach(): void;
  onSave(): Promise<SavedLibraryRef>;
  onLink(saved: SavedLibraryRef): void;
};

export const LIBRARY_DETACH_NOTICE = 'Detached from library. Future library updates will skip this style.';

export async function executeLibrarySave(options: {
  entityLabel: LibraryEntityLabel;
  onSave(): Promise<SavedLibraryRef>;
  onLink(saved: SavedLibraryRef): void;
  setSaving(saving: boolean): void;
  setNotice(notice: string | null): void;
}): Promise<void> {
  options.setSaving(true);
  options.setNotice(null);
  try {
    const saved = await options.onSave();
    options.onLink(saved);
    options.setNotice(`Saved to brand library (v${saved.version}) and linked.`);
  } catch (err) {
    options.setNotice(err instanceof Error ? err.message : `Could not save ${options.entityLabel} to brand library.`);
  } finally {
    options.setSaving(false);
  }
}

export function LibraryLinkBar({
  itemId,
  libraryItemId,
  libraryVersion,
  syncMode,
  entityLabel,
  testIdPrefix,
  isReadOnly,
  onDetach,
  onSave,
  onLink,
}: LibraryLinkBarProps) {
  const [librarySaving, setLibrarySaving] = useState(false);
  const [libraryNotice, setLibraryNotice] = useState<string | null>(null);

  const lastItemIdRef = useRef(itemId);
  useEffect(() => {
    if (lastItemIdRef.current === itemId) return;
    lastItemIdRef.current = itemId;
    setLibraryNotice(null);
  }, [itemId]);

  const isLinked = Boolean(libraryItemId) && syncMode !== 'detached';

  return (
    <>
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3"
        data-testid={`${testIdPrefix}-library-banner`}
      >
        <div className="flex items-center gap-2 text-compact">
          {isLinked ? (
            <>
              <Link2 aria-hidden className="size-4 text-accent" />
              <span>
                <strong>Linked to brand library</strong> (v{libraryVersion ?? 1})
              </span>
            </>
          ) : syncMode === 'detached' ? (
            <>
              <Unlink aria-hidden className="size-4 text-muted" />
              <span className="text-muted">
                <strong>Local copy</strong> — detached from brand library updates
              </span>
            </>
          ) : (
            <>
              <BookMarked aria-hidden className="size-4 text-muted" />
              <span className="text-muted">Project-local {entityLabel}</span>
            </>
          )}
        </div>
        {!isReadOnly && (
          <div className="flex flex-wrap items-center gap-2">
            {isLinked ? (
              <Button
                size="small"
                variant="quiet"
                data-testid={`btn-detach-library-${testIdPrefix}`}
                onPress={() => {
                  onDetach();
                  setLibraryNotice(LIBRARY_DETACH_NOTICE);
                }}
              >
                <Unlink aria-hidden className="size-4" />
                Detach from library
              </Button>
            ) : (
              <Button
                size="small"
                isDisabled={librarySaving}
                data-testid={`btn-save-library-${testIdPrefix}`}
                onPress={() =>
                  executeLibrarySave({
                    entityLabel,
                    onSave,
                    onLink,
                    setSaving: setLibrarySaving,
                    setNotice: setLibraryNotice,
                  })
                }
              >
                <BookMarked aria-hidden className="size-4" />
                {librarySaving ? 'Saving…' : 'Save to library'}
              </Button>
            )}
          </div>
        )}
      </div>
      {libraryNotice && (
        <p role="status" className="text-compact text-muted">
          {libraryNotice}
        </p>
      )}
    </>
  );
}
