import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useEffect, useState } from 'react';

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

  if (!toast) return null;

  const isError = toast.type === 'error';

  return (
    <div
      data-testid="toast-region"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-40 flex justify-center sm:inset-x-auto sm:right-6 sm:bottom-6 sm:justify-end"
    >
      <aside
        data-testid="toast-notification"
        role={isError ? 'alert' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
        aria-atomic="true"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
        className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-card border bg-raised px-4 py-2.5 text-text shadow-xl ${
          isError ? 'border-danger' : 'border-line'
        }`}
      >
        {isError ? (
          <AlertCircle aria-hidden="true" className="size-5 shrink-0 text-danger" />
        ) : (
          <CheckCircle2 aria-hidden="true" className="size-5 shrink-0 text-done" />
        )}
        <p className={`min-w-0 flex-1 text-[14px] leading-snug ${isError ? 'text-danger' : 'text-text'}`}>
          {toast.message}
        </p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-button px-2 text-[14px] font-bold text-text underline decoration-line-control underline-offset-4 outline-hidden hover:decoration-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          Dismiss
        </button>
      </aside>
    </div>
  );
}
