import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { shouldDismissToastOnEscape, ToastRegion } from '../ui/components/ToastRegion.tsx';

function extractContainer(html: string, role: 'status' | 'alert'): { attrs: string; inner: string } {
  const re = new RegExp(`<div([^>]*role="${role}"[^>]*)>([\\s\\S]*?)<\\/div>`);
  const match = html.match(re);
  assert.ok(match, `Expected a persistent <div role="${role}"> container in:\n${html}`);
  return { attrs: match[1], inner: match[2] };
}

function makeDoc(matchedSelectors: string[] = []): Pick<Document, 'querySelector'> {
  return {
    querySelector(selector: string) {
      return matchedSelectors.some((candidate) => selector.includes(candidate)) ? ({} as Element) : null;
    },
  };
}

function makeEscapeEvent(
  overrides: Partial<
    Pick<KeyboardEvent, 'key' | 'defaultPrevented' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>
  > = {},
) {
  return {
    key: 'Escape',
    defaultPrevented: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  };
}

test('ToastRegion has no fixed auto-dismiss timeout or hover/focus pause handlers', () => {
  const source = fs.readFileSync(path.resolve('src/ui/components/ToastRegion.tsx'), 'utf8');
  assert.doesNotMatch(source, /\bsetTimeout\b/);
  assert.doesNotMatch(source, /\bautoDismissMs\b/);
  assert.doesNotMatch(source, /\bonMouseEnter\b/);
  assert.doesNotMatch(source, /\bonFocus\b/);
  assert.match(source, /addEventListener\(\s*'keydown'/);
});

test('ToastRegion keeps icon and Dismiss button outside role="status" and role="alert"', () => {
  for (const type of ['success', 'error'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(ToastRegion, {
        toast: { id: 1, type, message: 'Tech pack exported.' },
        onDismiss: () => undefined,
      }),
    );

    const status = extractContainer(html, 'status');
    const alert = extractContainer(html, 'alert');
    const active = type === 'error' ? alert : status;
    const inactive = type === 'error' ? status : alert;

    assert.match(html, /data-testid="toast-region"/);
    assert.match(html, /data-testid="toast-notification"/);
    assert.equal(active.inner, 'Tech pack exported.');
    assert.equal(inactive.inner, '');

    for (const region of [status, alert]) {
      assert.doesNotMatch(region.inner, /<button\b/i);
      assert.doesNotMatch(region.inner, /<svg\b/i);
      assert.doesNotMatch(region.inner, /Dismiss/);
    }

    assert.match(html, /<svg\b[^>]*aria-hidden="true"/);
    assert.match(html, /aria-label="Dismiss notification"/);
    assert.match(html, />Dismiss<\/button>/);
  }
});

test('ToastRegion renders idle empty live regions when no toast is active', () => {
  const html = renderToStaticMarkup(
    React.createElement(ToastRegion, {
      toast: null,
      onDismiss: () => undefined,
    }),
  );

  const status = extractContainer(html, 'status');
  const alert = extractContainer(html, 'alert');

  assert.equal(status.inner, '');
  assert.equal(alert.inner, '');
  assert.doesNotMatch(html, /data-testid="toast-notification"/);
  assert.doesNotMatch(html, /Dismiss/);
});

test('shouldDismissToastOnEscape dismisses only on unhandled Escape with no open dialog or popup', () => {
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent(), makeDoc()), true);

  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent({ key: 'Enter' }), makeDoc()), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent({ defaultPrevented: true }), makeDoc()), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent({ ctrlKey: true }), makeDoc()), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent({ metaKey: true }), makeDoc()), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent({ altKey: true }), makeDoc()), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent({ shiftKey: true }), makeDoc()), false);

  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent(), makeDoc(['[role="dialog"]'])), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent(), makeDoc(['[aria-modal="true"]'])), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent(), makeDoc(['dialog[open]'])), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent(), makeDoc(['[role="menu"]'])), false);
  assert.equal(shouldDismissToastOnEscape(makeEscapeEvent(), makeDoc([':popover-open'])), false);
});
