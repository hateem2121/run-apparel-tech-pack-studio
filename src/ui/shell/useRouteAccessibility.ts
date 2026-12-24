import { useEffect, useRef } from 'react';
import type { NavPlace } from './AppHeader';

export const STUDIO_TITLE = 'RUN APPAREL Tech Pack Studio';

export interface RouteTitleOptions {
  activeNav: NavPlace;
  activePackName?: string | null;
  isStaffAuthorized: boolean;
  isAdminAuthorized?: boolean;
  isAuthenticated?: boolean;
  hasActiveSubmission?: boolean;
}

export interface RouteAccessibilityOptions extends RouteTitleOptions {
  routeKey: string;
  mainContentId?: string;
}

const AUTH_GATED_VIEWS: ReadonlySet<NavPlace> = new Set([
  'workspace',
  'materials',
  'active_spec',
  'review_queue',
  'account',
]);

/**
 * Computes a unique, descriptive document.title following WCAG 2.2 SC 2.4.2
 * (G88 & G127): `<View Title> - RUN APPAREL Tech Pack Studio`.
 */
export function computeDocumentTitle({
  activeNav,
  activePackName,
  isStaffAuthorized,
  isAdminAuthorized = false,
  isAuthenticated = true,
  hasActiveSubmission = false,
}: RouteTitleOptions): string {
  if (!isAuthenticated && AUTH_GATED_VIEWS.has(activeNav)) {
    return `Sign in - ${STUDIO_TITLE}`;
  }

  let viewTitle: string;
  switch (activeNav) {
    case 'workspace':
      viewTitle = 'Projects';
      break;
    case 'templates':
      viewTitle = 'Templates';
      break;
    case 'materials':
      viewTitle = 'Materials';
      break;
    case 'active_spec': {
      const packName = activePackName?.trim();
      viewTitle = packName ? `${packName} - Editor` : 'Editor';
      break;
    }
    case 'review_queue':
      if (!isStaffAuthorized) {
        viewTitle = 'Staff review page';
      } else {
        viewTitle = hasActiveSubmission ? 'Review submission' : 'Review queue';
      }
      break;
    case 'access':
      viewTitle = isAdminAuthorized ? 'Manage access' : 'Administrator access required';
      break;
    case 'audit':
      viewTitle = isStaffAuthorized ? 'Audit log' : 'Staff access required';
      break;
    case 'architecture':
      viewTitle = isStaffAuthorized ? 'System status' : 'Staff access required';
      break;
    case 'account':
      viewTitle = 'Account';
      break;
  }

  return `${viewTitle} - ${STUDIO_TITLE}`;
}

/**
 * Focuses an element without scrolling, falling back to plain `focus()` for
 * browsers that do not support FocusOptions.
 */
export function focusWithoutScroll(element: Pick<HTMLElement, 'focus'> | null): boolean {
  if (!element) return false;
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
  return true;
}

/**
 * Checks whether an element captured before blur is still connected and enabled
 * so keyboard focus can be safely restored after flushing an edit.
 */
export function isElementFocusableAfterFlush(element: HTMLElement | null): element is HTMLElement {
  if (!element) return false;
  if (typeof document !== 'undefined' && element === document.body) return false;
  if (element.tagName === 'BODY') return false;
  if (!element.isConnected) return false;
  if ('disabled' in element && (element as HTMLInputElement).disabled) return false;
  if (element.getAttribute?.('aria-disabled') === 'true') return false;
  return true;
}

/**
 * Centralizes WCAG 2.2 document.title updates and post-mount #main-content
 * focus management across client-side navigations and popstate transitions.
 */
export function useRouteAccessibility({
  activeNav,
  routeKey,
  activePackName,
  isStaffAuthorized,
  isAdminAuthorized = false,
  isAuthenticated = true,
  hasActiveSubmission = false,
  mainContentId = 'main-content',
}: RouteAccessibilityOptions): void {
  const title = computeDocumentTitle({
    activeNav,
    activePackName,
    isStaffAuthorized,
    isAdminAuthorized,
    isAuthenticated,
    hasActiveSubmission,
  });

  useEffect(() => {
    document.title = title;
  }, [title]);

  const previousRouteKeyRef = useRef<string>(routeKey);

  useEffect(() => {
    if (previousRouteKeyRef.current === routeKey) {
      return;
    }
    previousRouteKeyRef.current = routeKey;

    const rafId = window.requestAnimationFrame(() => {
      const main = document.getElementById(mainContentId);
      if (main instanceof HTMLElement) {
        focusWithoutScroll(main);
      }
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [routeKey, mainContentId]);
}
