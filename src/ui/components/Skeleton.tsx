import type { HTMLAttributes } from 'react';

export type SkeletonProps = HTMLAttributes<HTMLDivElement> & {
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
export function Skeleton({ variant = 'block', className = '', ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      {...props}
      className={['skeleton-shimmer shrink-0', VARIANT_CLASSES[variant], className].filter(Boolean).join(' ')}
    />
  );
}

export function SkeletonText({ className = 'w-full', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <Skeleton variant="text" className={className} {...props} />;
}

export function SkeletonCircle({ className = 'size-10', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <Skeleton variant="circle" className={className} {...props} />;
}

/**
 * Matches `PackCard` in `ProjectsHome`: 3-column responsive grid of 6 cards
 * with thumbnail, 3 stacked metadata lines, status pill, progress line, and
 * action/menu placeholders.
 */
export function SkeletonCardGrid({ count = 6 }: { count?: number }) {
  return (
    <div data-testid="skeleton-card-grid" aria-hidden="true" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: count }, (_, i) => `card-${i}`).map((slot) => (
        <div key={slot} className="flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5">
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
          <tr className="text-[15px] text-muted">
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
          {Array.from({ length: count }, (_, i) => `row-${i}`).map((slot) => (
            <tr key={slot} className="border-t border-line align-middle">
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
      {Array.from({ length: count }, (_, i) => `sub-${i}`).map((slot) => (
        <li
          key={slot}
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
      {Array.from({ length: count }, (_, i) => `alert-${i}`).map((slot, idx) => (
        <li key={slot} className="flex flex-col gap-2.5 rounded-card bg-surface p-4">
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
      <main aria-hidden="true" className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 rounded-panel bg-bg p-4 sm:p-8">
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
      <p role="status" className="text-[15px] text-muted">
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
    <div
      data-testid="skeleton-modal-overlay"
      role="status"
      aria-busy="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-text/40 p-4"
    >
      <div
        className={`flex max-h-[calc(100dvh-2rem)] w-full flex-col gap-5 rounded-panel bg-raised p-8 text-text shadow-2xl ${widthClass}`}
      >
        <span className="sr-only">{label}</span>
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
      </div>
    </div>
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
    <div
      data-testid="skeleton-sheet-overlay"
      role="status"
      aria-busy="true"
      className="fixed inset-0 z-50 flex justify-end bg-text/40"
    >
      <div className={`flex h-dvh w-full flex-col bg-raised text-text shadow-2xl ${widthClass}`}>
        <span className="sr-only">{label}</span>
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
      </div>
    </div>
  );
}
