import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useEffect } from 'react';
import { StatusMessage } from './StatusMessage';

export type ToastMessage = {
  id?: number;
  type: 'success' | 'error';
  message: string;
};

export type ToastRegionProps = {
  toast: ToastMessage | null;
  onDismiss: () => void;
};

const OPEN_OVERLAY_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], [role="menu"], [role="listbox"]';

type EscapeEventLike = Pick<KeyboardEvent, 'key' | 'defaultPrevented' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>;
type DocumentQueryLike = Pick<Document, 'querySelector'>;

function hasOpenDialogOrPopup(doc: DocumentQueryLike): boolean {
  if (doc.querySelector(OPEN_OVERLAY_SELECTOR)) return true;
  try {
    if (doc.querySelector(':popover-open')) return true;
  } catch {
    // :popover-open is not supported in every DOM environment.
  }
  return false;
}

/**
 * Determines whether an Escape keydown event should dismiss the active toast.
 * Returns false if another handler already consumed the event or an open modal
 * dialog, menu, listbox, or native popover should handle Escape first.
 */
export function shouldDismissToastOnEscape(event: EscapeEventLike, doc: DocumentQueryLike): boolean {
  if (event.key !== 'Escape') return false;
  if (event.defaultPrevented) return false;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  if (hasOpenDialogOrPopup(doc)) return false;
  return true;
}

/**
 * Viewport-anchored toast notification region.
 * Pinned bottom-right on desktop (`>= 640px`) and bottom-center on mobile so
 * scrolled users always see save, archive, delete, export, and error notices.
 * Toasts remain visible until dismissed via the Dismiss button, Escape, or
 * replaced by a newer toast (WCAG 2.2 SC 2.2.1 / SC 2.2.3).
 * Delegates live-region announcements to the persistent StatusMessage primitive
 * so polite and assertive containers remain mounted across idle/active transitions.
 */
export function ToastRegion({ toast, onDismiss }: ToastRegionProps) {
  const hasActiveToast = Boolean(toast?.message.trim());

  useEffect(() => {
    if (!hasActiveToast) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldDismissToastOnEscape(event, document)) {
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasActiveToast, onDismiss]);

  const isError = toast?.type === 'error';

  return (
    <section
      aria-label="Notifications"
      data-testid="toast-region"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-40 flex justify-center sm:inset-x-auto sm:right-6 sm:bottom-6 sm:justify-end"
    >
      <StatusMessage
        message={toast?.message ?? null}
        tone={isError ? 'error' : 'success'}
        messageKey={toast?.id}
        testId="toast-notification"
        onDismiss={onDismiss}
        dismissLabel="Dismiss notification"
        dismissVariant="link"
        icon={
          isError ? (
            <AlertCircle aria-hidden="true" className="size-5 shrink-0 text-danger" />
          ) : (
            <CheckCircle2 aria-hidden="true" className="size-5 shrink-0 text-done" />
          )
        }
        textClassName={`min-w-0 flex-1 text-compact leading-snug ${isError ? 'text-danger' : 'text-text'}`}
        className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-card border bg-raised px-4 py-2.5 text-text shadow-xl ${
          isError ? 'border-danger' : 'border-line'
        }`}
      />
    </section>
  );
}
