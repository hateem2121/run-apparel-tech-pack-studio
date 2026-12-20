import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Button } from './Button.tsx';

type StatusMessageTone = 'info' | 'success' | 'error';

export type StatusMessageProps = {
  /** Message text to announce. Null, undefined, or blank strings keep both live regions empty. */
  message: string | null | undefined;
  /** Urgency and visual tone. Errors announce via assertive role="alert"; info and success via polite role="status". */
  tone?: StatusMessageTone;
  /** Keep announcements visually hidden (sr-only) with no visible banner chrome. */
  visuallyHidden?: boolean;
  /** Optional dismiss handler. Renders a dismiss button inside the active visible banner. */
  onDismiss?: () => void;
  /** Accessible label for the dismiss control (defaults to "Dismiss"). */
  dismissLabel?: string;
  /** Visible label for the dismiss control (defaults to "Dismiss"). */
  dismissText?: string;
  /** Dismiss control style: standard quiet Button or underlined link-style button. */
  dismissVariant?: 'button' | 'link';
  /** Optional action control rendered alongside the message (for example, a refresh button). */
  action?: React.ReactNode;
  /** Optional bold heading rendered above the message text. */
  title?: string;
  /** Optional decorative icon rendered before the message text. */
  icon?: React.ReactNode;
  /** Optional key to trigger a clear-and-reinsert tick when an identical message repeats. */
  messageKey?: string | number;
  /** Optional container class override applied only when the live region has an active visible message. */
  className?: string;
  /** Optional class override for the message text element. */
  textClassName?: string;
  /** Optional data-testid placed on the active container when a message is shown. */
  testId?: string;
};

/**
 * Out-of-flow zero-height styling for idle live regions so they stay mounted in the DOM
 * and accessibility tree without adding visible height, borders, or flex/grid gaps.
 */
const IDLE_CLASS = 'pointer-events-none absolute m-0 h-0 w-0 overflow-hidden border-0 p-0';

function defaultVisibleClass(tone: StatusMessageTone, hasControls: boolean, hasIcon: boolean): string {
  const colour = tone === 'error' ? 'text-danger' : 'text-text';
  if (hasControls) {
    return `flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4 text-label ${colour}`;
  }
  if (hasIcon) {
    return `flex items-center gap-2 rounded-card bg-wash px-4 py-3 text-label ${colour}`;
  }
  return `rounded-card bg-wash px-4 py-3 text-label ${colour}`;
}

/**
 * Shared persistent live-region component (WCAG 2.2 SC 4.1.3).
 *
 * Always mounts two fixed live regions inside a persistent wrapper:
 * - Polite container: role="status" aria-live="polite" aria-atomic="true" (ARIA22)
 * - Assertive container: role="alert" aria-live="assertive" aria-atomic="true" (ARIA19)
 *
 * Interactive controls (action / dismiss button) and decorative icons render as siblings
 * outside the live-region nodes so assistive technologies announce only the status text.
 */
export function StatusMessage({
  message,
  tone = 'info',
  visuallyHidden = false,
  onDismiss,
  dismissLabel = 'Dismiss',
  dismissText = 'Dismiss',
  dismissVariant = 'button',
  action,
  title,
  icon,
  messageKey,
  className,
  textClassName,
  testId,
}: StatusMessageProps) {
  const normalizedMessage = message?.trim() ? message : null;
  const [clearedForRepeat, setClearedForRepeat] = useState(false);
  const prevRef = useRef<{ message: string | null; key: string | number | undefined }>({
    message: normalizedMessage,
    key: messageKey,
  });

  useEffect(() => {
    const prev = prevRef.current;
    const repeatedSameText =
      normalizedMessage !== null &&
      normalizedMessage === prev.message &&
      messageKey !== undefined &&
      messageKey !== prev.key;

    prevRef.current = { message: normalizedMessage, key: messageKey };

    if (!repeatedSameText) {
      setClearedForRepeat(false);
      return;
    }

    setClearedForRepeat(true);
    let cancelled = false;
    let rafId: number | undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        if (!cancelled) setClearedForRepeat(false);
      });
    } else {
      timerId = setTimeout(() => {
        if (!cancelled) setClearedForRepeat(false);
      }, 0);
    }

    return () => {
      cancelled = true;
      if (rafId !== undefined && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (timerId !== undefined) {
        clearTimeout(timerId);
      }
    };
  }, [normalizedMessage, messageKey]);

  const activeMessage = clearedForRepeat ? null : normalizedMessage;
  const isError = tone === 'error';
  const politeMessage = activeMessage && !isError ? activeMessage : null;
  const assertiveMessage = activeMessage && isError ? activeMessage : null;
  const hasControls = Boolean(action || onDismiss);
  const hasIcon = Boolean(icon);
  const isVisibleActive = Boolean(activeMessage) && !visuallyHidden;
  const baseActiveClass = className ?? defaultVisibleClass(tone, hasControls, hasIcon);
  const wrapperActiveClass =
    hasIcon && !/\b(?:inline-)?flex\b|\bgrid\b/.test(baseActiveClass)
      ? `${baseActiveClass} flex items-center gap-2`
      : baseActiveClass;
  const wrapperClass = isVisibleActive ? wrapperActiveClass : activeMessage && visuallyHidden ? 'sr-only' : IDLE_CLASS;
  const activeLiveTextClass = visuallyHidden
    ? 'sr-only'
    : (textClassName ?? (hasControls || hasIcon ? 'min-w-0 flex-1' : undefined));

  const renderLiveText = (text: string) => {
    if (visuallyHidden || !title) return text;
    return (
      <>
        <p className="font-bold">{title}</p>
        <p className="mt-1">{text}</p>
      </>
    );
  };

  return (
    <div data-testid={isVisibleActive ? testId : undefined} className={wrapperClass}>
      {isVisibleActive && icon ? icon : null}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid={visuallyHidden && politeMessage ? testId : undefined}
        className={politeMessage ? activeLiveTextClass : IDLE_CLASS}
      >
        {politeMessage ? renderLiveText(politeMessage) : null}
      </div>
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        data-testid={visuallyHidden && assertiveMessage ? testId : undefined}
        className={assertiveMessage ? activeLiveTextClass : IDLE_CLASS}
      >
        {assertiveMessage ? renderLiveText(assertiveMessage) : null}
      </div>
      {isVisibleActive && hasControls ? (
        <div className="flex shrink-0 items-center gap-2">
          {action}
          {onDismiss &&
            (dismissVariant === 'link' ? (
              <button
                type="button"
                onClick={onDismiss}
                aria-label={dismissLabel}
                className="ml-4 inline-flex min-h-11 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-button px-2 font-semibold underline outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
              >
                {dismissText}
              </button>
            ) : (
              <Button size="small" variant="quiet" onPress={onDismiss} aria-label={dismissLabel}>
                {dismissText}
              </Button>
            ))}
        </div>
      ) : null}
    </div>
  );
}
