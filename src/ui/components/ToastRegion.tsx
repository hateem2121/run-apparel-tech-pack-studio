import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { StatusMessage } from './StatusMessage';

export type ToastMessage = {
  id?: number;
  type: 'success' | 'error';
  message: string;
};

export type ToastRegionProps = {
  toast: ToastMessage | null;
  onDismiss: () => void;
  /** Auto-dismiss delay in ms for success toasts (default 6000ms). Error toasts stay until dismissed. */
  autoDismissMs?: number;
};

/**
 * Viewport-anchored toast notification region.
 * Pinned bottom-right on desktop (`>= 640px`) and bottom-center on mobile so
 * scrolled users always see save, archive, delete, export, and error notices.
 * Delegates live-region announcements to the persistent StatusMessage primitive
 * so polite and assertive containers remain mounted across idle/active transitions.
 */
export function ToastRegion({ toast, onDismiss, autoDismissMs = 6000 }: ToastRegionProps) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    void toast;
    setPaused(false);
  }, [toast]);

  useEffect(() => {
    if (toast?.type !== 'success' || paused) return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, autoDismissMs);
    return () => window.clearTimeout(timer);
  }, [toast, paused, autoDismissMs, onDismiss]);

  const isError = toast?.type === 'error';

  return (
    <section
      aria-label="Notifications"
      data-testid="toast-region"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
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
        textClassName={`flex min-w-0 flex-1 items-center gap-3 text-compact leading-snug ${
          isError ? 'text-danger' : 'text-text'
        }`}
        className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-card border bg-raised px-4 py-2.5 text-text shadow-xl ${
          isError ? 'border-danger' : 'border-line'
        }`}
      />
    </section>
  );
}
