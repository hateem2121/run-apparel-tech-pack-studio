import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeDocumentTitle,
  focusWithoutScroll,
  isElementFocusableAfterFlush,
  STUDIO_TITLE,
} from '../ui/shell/useRouteAccessibility';

test('computeDocumentTitle produces descriptive view-specific titles ending with studio name', () => {
  assert.equal(
    computeDocumentTitle({ activeNav: 'workspace', isStaffAuthorized: false }),
    `Projects - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'templates', isStaffAuthorized: false }),
    `Templates - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'materials', isStaffAuthorized: false }),
    `Materials - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'active_spec', isStaffAuthorized: false }),
    `Editor - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({
      activeNav: 'active_spec',
      activePackName: 'Alpine Shell Jacket',
      isStaffAuthorized: false,
    }),
    `Alpine Shell Jacket - Editor - ${STUDIO_TITLE}`,
  );
  assert.equal(computeDocumentTitle({ activeNav: 'account', isStaffAuthorized: false }), `Account - ${STUDIO_TITLE}`);
});

test('computeDocumentTitle handles staff authorization and submission states', () => {
  assert.equal(
    computeDocumentTitle({ activeNav: 'review_queue', isStaffAuthorized: true }),
    `Review queue - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({
      activeNav: 'review_queue',
      isStaffAuthorized: true,
      hasActiveSubmission: true,
    }),
    `Review submission - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'review_queue', isStaffAuthorized: false }),
    `Staff review page - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'access', isStaffAuthorized: true, isAdminAuthorized: true }),
    `Manage access - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'access', isStaffAuthorized: true, isAdminAuthorized: false }),
    `Administrator access required - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'access', isStaffAuthorized: false, isAdminAuthorized: false }),
    `Administrator access required - ${STUDIO_TITLE}`,
  );
  assert.equal(computeDocumentTitle({ activeNav: 'audit', isStaffAuthorized: true }), `Audit log - ${STUDIO_TITLE}`);
  assert.equal(
    computeDocumentTitle({ activeNav: 'audit', isStaffAuthorized: false }),
    `Staff access required - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'architecture', isStaffAuthorized: true }),
    `System status - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'architecture', isStaffAuthorized: false }),
    `Staff access required - ${STUDIO_TITLE}`,
  );
});

test('computeDocumentTitle shows Sign in on auth-gated views when unauthenticated', () => {
  for (const activeNav of ['workspace', 'materials', 'active_spec', 'review_queue', 'account'] as const) {
    assert.equal(
      computeDocumentTitle({ activeNav, isStaffAuthorized: false, isAuthenticated: false }),
      `Sign in - ${STUDIO_TITLE}`,
    );
  }
  assert.equal(
    computeDocumentTitle({ activeNav: 'templates', isStaffAuthorized: false, isAuthenticated: false }),
    `Templates - ${STUDIO_TITLE}`,
  );
  assert.equal(
    computeDocumentTitle({ activeNav: 'architecture', isStaffAuthorized: false, isAuthenticated: false }),
    `Staff access required - ${STUDIO_TITLE}`,
  );
});

test('focusWithoutScroll uses preventScroll and falls back to plain focus()', () => {
  const calls: Array<FocusOptions | undefined> = [];
  const modernEl = {
    focus(options?: FocusOptions) {
      calls.push(options);
    },
  };
  assert.equal(focusWithoutScroll(modernEl), true);
  assert.deepEqual(calls, [{ preventScroll: true }]);

  const fallbackCalls: Array<FocusOptions | undefined> = [];
  const legacyEl = {
    focus(options?: FocusOptions) {
      fallbackCalls.push(options);
      if (options !== undefined) {
        throw new TypeError('FocusOptions not supported');
      }
    },
  };
  assert.equal(focusWithoutScroll(legacyEl), true);
  assert.deepEqual(fallbackCalls, [{ preventScroll: true }, undefined]);

  assert.equal(focusWithoutScroll(null), false);
});

test('isElementFocusableAfterFlush only accepts connected, enabled non-body elements', () => {
  const makeMockElement = (overrides: Record<string, unknown> = {}) =>
    ({
      tagName: 'INPUT',
      isConnected: true,
      disabled: false,
      getAttribute: () => null,
      ...overrides,
    }) as unknown as HTMLElement;

  assert.equal(isElementFocusableAfterFlush(null), false);
  assert.equal(isElementFocusableAfterFlush(makeMockElement()), true);
  assert.equal(isElementFocusableAfterFlush(makeMockElement({ tagName: 'BODY' })), false);
  assert.equal(isElementFocusableAfterFlush(makeMockElement({ isConnected: false })), false);
  assert.equal(isElementFocusableAfterFlush(makeMockElement({ disabled: true })), false);
  assert.equal(
    isElementFocusableAfterFlush(
      makeMockElement({ getAttribute: (name: string) => (name === 'aria-disabled' ? 'true' : null) }),
    ),
    false,
  );
});
