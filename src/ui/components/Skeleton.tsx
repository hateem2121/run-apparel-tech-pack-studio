import { type HTMLAttributes, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const activeOverlayStack: HTMLDivElement[] = [];
let pendingFocusRestoreTarget: HTMLElement | null = null;

function consumeSkeletonFocusRestoreTarget(): HTMLElement | null {
  const target = pendingFocusRestoreTarget;
  pendingFocusRestoreTarget = null;
  return target;
}

/**
 * Mounted inside a React Aria `AriaDialog` so it stays alive during CSS exit
 * animations (`animate-dialog-out` / `animate-sheet-out`) and restores focus to
 * the original trigger element once the dialog actually unmounts.
 */
export function SkeletonFocusRestorer() {
  useIsomorphicLayoutEffect(() => {
    const target = consumeSkeletonFocusRestoreTarget();
    if (!target) return;
    return () => {
      window.requestAnimationFrame(() => {
        if (target.isConnected && (!document.activeElement || document.activeElement === document.body)) {
          target.focus({ preventScroll: true });
        }
      });
    };
  }, []);
  return null;
}

type SkeletonProps = HTMLAttributes<HTMLDivElement> & {
  variant?: 'block' | 'text' | 'circle';
};

const VARIANT_CLASSES: Record<NonNullable<SkeletonProps['variant']>, string> = {
  block: 'rounded-button',
  text: 'h-4 rounded',
  circle: 'rounded-full',
};

/**
 * Shared Paper & Ink skeleton primitive. Decorative only (`aria-hidden="true"`).
 * Uses `.skeleton-shimmer` for motion-safe shimmer and falls back to a static
 * `bg-wash` placeholder under `prefers-reduced-motion: reduce`.
 */
function Skeleton({ variant = 'block', className = '', ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      {...props}
      className={['skeleton-shimmer shrink-0', VARIANT_CLASSES[variant], className].filter(Boolean).join(' ')}
    />
  );
}

function SkeletonText({ className = 'w-full', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <Skeleton variant="text" className={className} {...props} />;
}

function skeletonKeys(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, offset) => `${prefix}-${offset + 1}`);
}

/**
 * Matches `PackCard` in `ProjectsHome`: 3-column responsive grid of 6 cards
 * with thumbnail, 3 stacked metadata lines, status pill, progress line, and
 * action/menu placeholders.
 */
export function SkeletonCardGrid({ count = 6 }: { count?: number }) {
  return (
    <div data-testid="skeleton-card-grid" aria-hidden="true" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {skeletonKeys('card', count).map((key) => (
        <div key={key} className="flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5">
          <div className="flex gap-4">
            <Skeleton className="size-16 rounded-button" />
            <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
              <SkeletonText className="h-4 w-4/5" />
              <SkeletonText className="h-3 w-1/2" />
              <SkeletonText className="h-3 w-1/3" />
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Skeleton className="h-7 w-28 rounded-full" />
          </div>
          <SkeletonText className="h-3.5 w-44" />
          <div className="mt-auto flex items-center justify-between gap-2 pt-1">
            <Skeleton className="h-11 w-28 rounded-button" />
            <Skeleton className="h-2.5 w-6 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Matches `PackTable` in `ProjectsHome`: 7-column table skeleton with
 * Name, Code, Kind, Status, Progress, Changed, and Actions columns.
 */
export function SkeletonTableRows({ count = 6 }: { count?: number }) {
  return (
    <div data-testid="skeleton-table-rows" aria-hidden="true" className="overflow-x-auto rounded-card bg-surface">
      <table className="w-full min-w-[56rem] border-collapse text-left">
        <thead>
          <tr className="text-label text-muted">
            <th scope="col" className="px-4 py-3 font-semibold">
              Name
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Code
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Kind
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Status
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Progress
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Changed
            </th>
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {skeletonKeys('row', count).map((key) => (
            <tr key={key} className="border-t border-line align-middle">
              <td className="px-4 py-3.5">
                <SkeletonText className="h-4 w-44" />
              </td>
              <td className="px-4 py-3.5">
                <SkeletonText className="h-3.5 w-24" />
              </td>
              <td className="px-4 py-3.5">
                <SkeletonText className="h-3.5 w-20" />
              </td>
              <td className="px-4 py-3.5">
                <Skeleton className="h-7 w-24 rounded-full" />
              </td>
              <td className="px-4 py-3.5">
                <SkeletonText className="h-3.5 w-32" />
              </td>
              <td className="px-4 py-3.5">
                <SkeletonText className="h-3.5 w-24" />
              </td>
              <td className="px-4 py-3.5">
                <div className="flex justify-end">
                  <Skeleton className="h-2.5 w-6 rounded-full" />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Matches submission list rows in `StaffReviewQueuePage`.
 */
export function SkeletonSubmissionList({ count = 4 }: { count?: number }) {
  return (
    <ul data-testid="skeleton-submission-list" aria-hidden="true" className="flex flex-col gap-3">
      {skeletonKeys('submission', count).map((key) => (
        <li
          key={key}
          className="flex flex-col gap-4 rounded-panel bg-surface p-5 lg:flex-row lg:items-start lg:justify-between"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <SkeletonText className="h-5 w-52" />
              <Skeleton className="h-6 w-24 rounded-full" />
            </div>
            <SkeletonText className="h-3.5 w-64" />
            <SkeletonText className="h-3.5 w-72 max-w-full" />
            <SkeletonText className="h-3.5 w-80 max-w-full" />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Skeleton className="h-11 w-32 rounded-button" />
            <Skeleton className="h-11 w-28 rounded-button" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Matches alert cards inside `AlertsSheet`.
 */
export function SkeletonAlertList({ count = 3 }: { count?: number }) {
  return (
    <ul data-testid="skeleton-alert-list" aria-hidden="true" className="flex flex-col gap-3">
      {skeletonKeys('alert', count).map((key, idx) => (
        <li key={key} className="flex flex-col gap-2.5 rounded-card bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <SkeletonText className="h-3 w-28" />
            {idx === 0 && <Skeleton className="h-6 w-16 rounded-full" />}
          </div>
          <SkeletonText className="h-4 w-3/4" />
          <SkeletonText className="h-3.5 w-full" />
          <SkeletonText className="h-3.5 w-2/3" />
          <div className="flex items-center gap-2 pt-1">
            <Skeleton className="h-11 w-32 rounded-button" />
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Full-page boot shell replacing the blank boot div in `App.tsx` and the null
 * fallback in `main.tsx`. Renders a header bar placeholder and page frame with
 * zero visible text before account state resolves.
 */
export function SkeletonShell({ label = 'Loading RUN APPAREL Tech Pack Studio…' }: { label?: string }) {
  return (
    <div data-testid="skeleton-shell" aria-busy="true" className="flex min-h-screen flex-col bg-bg text-text">
      <span role="status" className="sr-only">
        {label}
      </span>
      <div aria-hidden="true" className="bg-surface">
        <div className="flex min-h-14 items-center gap-4 px-4 py-1.5 lg:min-h-16 lg:px-4 lg:py-2.5 xl:px-6">
          <Skeleton className="h-5 w-36 rounded" />
          <div className="hidden items-center gap-3 lg:flex">
            <Skeleton className="h-4 w-16 rounded" />
            <Skeleton className="h-4 w-20 rounded" />
            <Skeleton className="h-4 w-14 rounded" />
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Skeleton className="hidden h-8 w-20 rounded-button sm:block" />
            <Skeleton className="h-8 w-24 rounded-button" />
          </div>
        </div>
      </div>
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6">
        <div aria-hidden="true" className="mx-auto flex w-full max-w-6xl flex-col gap-8 rounded-panel bg-bg p-4 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-2">
              <SkeletonText className="h-3.5 w-36" />
              <SkeletonText className="h-8 w-56" />
            </div>
            <Skeleton className="h-11 w-36 rounded-button" />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Skeleton className="h-11 min-w-0 flex-1 basis-64 rounded-button" />
            <Skeleton className="h-11 w-36 rounded-button" />
            <Skeleton className="hidden h-11 w-36 rounded-button lg:block" />
          </div>
          <SkeletonCardGrid count={6} />
        </div>
      </main>
    </div>
  );
}

/**
 * Main viewport Suspense fallback inside `<main>` in `App.tsx`.
 */
export function SkeletonViewport({ label = 'Opening the studio…' }: { label?: string }) {
  return (
    <div
      data-testid="skeleton-viewport"
      aria-busy="true"
      className="mx-auto flex w-full max-w-6xl flex-col gap-6 rounded-panel bg-bg p-4 sm:p-8"
    >
      <p role="status" className="text-label text-muted">
        {label}
      </p>
      <div aria-hidden="true" className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <SkeletonText className="h-3.5 w-32" />
            <SkeletonText className="h-7 w-52" />
          </div>
          <Skeleton className="h-11 w-32 rounded-button" />
        </div>
        <SkeletonCardGrid count={3} />
      </div>
    </div>
  );
}

/**
 * Shared modal focus-containment frame for lazy dialog and sheet Suspense
 * fallbacks. Portals into `document.body`, marks `#root` as `inert` and
 * `aria-hidden="true"`, traps Tab focus inside the loading dialog, and
 * restores prior focus on unmount so React Aria `Dialog` / `Sheet` captures
 * the original trigger when Suspense resolves.
 */
function SkeletonOverlayFrame({
  testId,
  label,
  backdropClassName,
  panelClassName,
  children,
}: {
  testId: string;
  label: string;
  backdropClassName: string;
  panelClassName: string;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useIsomorphicLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = document.getElementById('root');

    if (activeOverlayStack.length === 0 && root) {
      root.inert = true;
      root.setAttribute('aria-hidden', 'true');
    }
    activeOverlayStack.push(dialog);

    dialog.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      if (activeOverlayStack[activeOverlayStack.length - 1] !== dialog) return;
      event.preventDefault();
      dialog.focus({ preventScroll: true });
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const index = activeOverlayStack.lastIndexOf(dialog);
      if (index !== -1) {
        activeOverlayStack.splice(index, 1);
      }
      if (activeOverlayStack.length === 0 && root) {
        root.inert = false;
        root.removeAttribute('aria-hidden');
      }
      if (previousFocus?.isConnected) {
        pendingFocusRestoreTarget = previousFocus;
        previousFocus.focus({ preventScroll: true });
        queueMicrotask(() => {
          if (pendingFocusRestoreTarget === previousFocus) {
            pendingFocusRestoreTarget = null;
          }
        });
      }
    };
  }, []);

  const overlay = (
    <div data-testid={testId} className={backdropClassName}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-busy="true"
        aria-label={label}
        tabIndex={-1}
        className={`outline-hidden ${panelClassName}`}
      >
        <span role="status" className="sr-only">
          {label}
        </span>
        {children}
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return overlay;
  }
  return createPortal(overlay, document.body);
}

/**
 * Centered overlay skeleton for lazy-loaded modals (`NewPackFlow`, `RenameDialog`, `AuthWorkspaceModal`).
 */
export function SkeletonModalOverlay({
  size = 'regular',
  label = 'Opening dialog…',
}: {
  size?: 'regular' | 'wide';
  label?: string;
}) {
  const widthClass = size === 'wide' ? 'max-w-3xl' : 'max-w-lg';
  return (
    <SkeletonOverlayFrame
      testId="skeleton-modal-overlay"
      label={label}
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
      panelClassName={`flex max-h-[calc(100dvh-2rem)] w-full flex-col gap-5 rounded-panel bg-raised p-8 text-text shadow-2xl ${widthClass}`}
    >
      <div aria-hidden="true" className="flex flex-col gap-5">
        <SkeletonText className="h-6 w-48" />
        <SkeletonText className="h-4 w-3/4" />
        <div className="flex flex-col gap-3">
          <SkeletonText className="h-3.5 w-28" />
          <Skeleton className="h-11 w-full rounded-button" />
        </div>
        <div className="flex flex-col gap-3">
          <SkeletonText className="h-3.5 w-24" />
          <Skeleton className="h-11 w-full rounded-button" />
        </div>
        <div className="flex justify-end gap-3 pt-2">
          <Skeleton className="h-11 w-24 rounded-button" />
          <Skeleton className="h-11 w-28 rounded-button" />
        </div>
      </div>
    </SkeletonOverlayFrame>
  );
}

/**
 * Right-aligned drawer skeleton for lazy-loaded `AlertsSheet`.
 */
export function SkeletonSheetOverlay({
  width = 'narrow',
  label = 'Opening alerts…',
}: {
  width?: 'narrow' | 'wide';
  label?: string;
}) {
  const widthClass = width === 'wide' ? 'sm:max-w-xl' : 'sm:max-w-md';
  return (
    <SkeletonOverlayFrame
      testId="skeleton-sheet-overlay"
      label={label}
      backdropClassName="fixed inset-0 z-50 flex justify-end bg-scrim"
      panelClassName={`flex h-dvh w-full flex-col bg-raised text-text shadow-2xl ${widthClass}`}
    >
      <div aria-hidden="true" className="flex items-center justify-between gap-4 px-6 pt-4 pb-2">
        <SkeletonText className="h-6 w-24" />
        <Skeleton className="size-11 rounded-button" />
      </div>
      <div aria-hidden="true" className="flex flex-1 flex-col gap-5 overflow-hidden px-6 pt-3 pb-8">
        <div className="flex items-center justify-between gap-3">
          <SkeletonText className="h-4 w-24" />
          <Skeleton className="h-11 w-24 rounded-button" />
        </div>
        <SkeletonAlertList count={3} />
      </div>
    </SkeletonOverlayFrame>
  );
}
