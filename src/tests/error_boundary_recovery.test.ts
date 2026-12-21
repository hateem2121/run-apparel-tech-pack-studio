import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceTool } from '../components/ProjectWorkspace.tsx';
import {
  AppErrorBoundary,
  type AppErrorBoundaryProps,
  haveResetKeysChanged,
  isChunkLoadError,
} from '../ui/components/AppErrorBoundary.tsx';

function createBoundary(props: AppErrorBoundaryProps): AppErrorBoundary {
  const boundary = new AppErrorBoundary(props);
  boundary.setState = ((updater: unknown, callback?: () => void) => {
    const patch =
      typeof updater === 'function'
        ? (updater as (prev: typeof boundary.state, p: AppErrorBoundaryProps) => Partial<typeof boundary.state>)(
            boundary.state,
            boundary.props,
          )
        : (updater as Partial<typeof boundary.state>);
    boundary.state = { ...boundary.state, ...patch };
    callback?.();
  }) as typeof boundary.setState;
  return boundary;
}

test('isChunkLoadError identifies stale deployment and dynamic import failures across browsers', () => {
  const chunkErr = new Error('Loading chunk 42 failed.');
  chunkErr.name = 'ChunkLoadError';
  assert.equal(isChunkLoadError(chunkErr), true);
  assert.equal(
    isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://studio.test/assets/View.js')),
    true,
  );
  assert.equal(isChunkLoadError(new Error('Importing a module script failed.')), true);
  assert.equal(isChunkLoadError(new Error('error loading dynamically imported module')), true);
  assert.equal(isChunkLoadError(new Error('Loading CSS chunk 7 failed.')), true);
  assert.equal(isChunkLoadError(new Error('Unable to preload CSS for /assets/style.css')), true);

  assert.equal(isChunkLoadError(new TypeError('Cannot read properties of undefined (reading "id")')), false);
  assert.equal(isChunkLoadError(new Error('Network timeout')), false);
  assert.equal(isChunkLoadError(null), false);
  assert.equal(isChunkLoadError(undefined), false);
});

test('haveResetKeysChanged compares resetKeys using Object.is semantics', () => {
  assert.equal(haveResetKeysChanged(undefined, undefined), false);
  assert.equal(haveResetKeysChanged(['workspace', null], ['workspace', null]), false);
  assert.equal(haveResetKeysChanged([Number.NaN, 'a'], [Number.NaN, 'a']), false);
  assert.equal(haveResetKeysChanged(['workspace', 'p1'], ['templates', 'p1']), true);
  assert.equal(haveResetKeysChanged(['p1', 'costing'], ['p1', 'measurements']), true);
  assert.equal(haveResetKeysChanged(['p1'], ['p1', 'extra']), true);
  assert.equal(haveResetKeysChanged(undefined, ['p1']), true);
});

test('AppErrorBoundary root scope renders full-page recovery card with Reload studio and hides stack traces', () => {
  const secretStack = 'TypeError: internal crash\n    at SecretComponent (src/internal.tsx:99:12)';
  const error = new Error('Internal crash detail');
  error.stack = secretStack;

  const boundary = createBoundary({
    scope: 'root',
    label: 'the studio',
    children: React.createElement('div', null, 'Healthy app'),
  });

  boundary.state = {
    ...boundary.state,
    ...AppErrorBoundary.getDerivedStateFromError(error),
  };

  const html = renderToStaticMarkup(boundary.render() as React.ReactElement);
  assert.match(html, /role="alert"/);
  assert.match(html, /data-error-scope="root"/);
  assert.match(html, /Reload studio/);
  assert.match(html, /Try again/);
  assert.doesNotMatch(html, /SecretComponent/);
  assert.doesNotMatch(html, /Internal crash detail/);
});

test('AppErrorBoundary view/tool/dialog scopes offer Reload studio only for chunk errors and support inline retry', () => {
  let resetCalls = 0;
  let reloadCalls = 0;

  const boundary = createBoundary({
    scope: 'tool',
    label: 'measurements',
    resetKeys: ['proj-1', 'measurements'],
    onReset: () => {
      resetCalls += 1;
    },
    onReload: () => {
      reloadCalls += 1;
    },
    children: React.createElement('div', null, 'Tool body'),
  });

  // 1. Transient runtime error: shows Try again, not Reload studio
  boundary.state = {
    ...boundary.state,
    ...AppErrorBoundary.getDerivedStateFromError(new Error('Unexpected render error')),
  };
  const runtimeHtml = renderToStaticMarkup(boundary.render() as React.ReactElement);
  assert.match(runtimeHtml, /role="alert"/);
  assert.match(runtimeHtml, /Couldn’t load measurements\./);
  assert.match(runtimeHtml, /Try again/);
  assert.doesNotMatch(runtimeHtml, /Reload studio/);

  // 2. Clicking Try again clears error, increments resetCount to remount children, and calls onReset
  const beforeResetCount = boundary.state.resetCount;
  boundary.handleRetry();
  assert.equal(boundary.state.error, null);
  assert.equal(boundary.state.resetCount, beforeResetCount + 1);
  assert.equal(resetCalls, 1);

  const recoveredElement = boundary.render() as React.ReactElement;
  assert.equal(recoveredElement.key, String(beforeResetCount + 1));
  assert.match(renderToStaticMarkup(recoveredElement), /Tool body/);

  // 3. Stale chunk error: shows both Try again and Reload studio
  boundary.state = {
    ...boundary.state,
    ...AppErrorBoundary.getDerivedStateFromError(
      new TypeError('Failed to fetch dynamically imported module: /assets/MeasurementStep.js'),
    ),
  };
  const chunkHtml = renderToStaticMarkup(boundary.render() as React.ReactElement);
  assert.match(chunkHtml, /Try again/);
  assert.match(chunkHtml, /Reload studio/);

  boundary.handleReload();
  assert.equal(reloadCalls, 1);
});

test('AppErrorBoundary resets automatically in componentDidUpdate when resetKeys change', () => {
  const initialProps: AppErrorBoundaryProps = {
    scope: 'view',
    label: 'the template library',
    resetKeys: ['templates', null, null],
    children: React.createElement('div', null, 'View body'),
  };
  const boundary = createBoundary(initialProps);
  boundary.state = {
    ...boundary.state,
    ...AppErrorBoundary.getDerivedStateFromError(new Error('Failed view')),
  };

  // Same resetKeys -> error stays active
  boundary.componentDidUpdate({ ...initialProps, resetKeys: ['templates', null, null] });
  assert.ok(boundary.state.error !== null);

  // Navigating to another view -> resetKeys change -> error clears and resetCount increments
  const prevProps = { ...boundary.props };
  (boundary as { props: AppErrorBoundaryProps }).props = { ...initialProps, resetKeys: ['workspace', null, null] };
  boundary.componentDidUpdate(prevProps);
  assert.equal(boundary.state.error, null);
  assert.equal(boundary.state.resetCount, 1);
});

test('AppErrorBoundary dialog scope renders Close action when onDismiss is provided', () => {
  const boundary = createBoundary({
    scope: 'dialog',
    label: 'the new pack form',
    onDismiss: () => undefined,
    children: React.createElement('div', null, 'Dialog content'),
  });
  boundary.state = {
    ...boundary.state,
    ...AppErrorBoundary.getDerivedStateFromError(new Error('Dialog failed')),
  };
  const html = renderToStaticMarkup(boundary.render() as React.ReactElement);
  assert.match(html, /data-error-scope="dialog"/);
  assert.match(html, /Couldn’t open the new pack form\./);
  assert.match(html, /Try again/);
  assert.match(html, /Close/);
});

test('WorkspaceTool composes AppErrorBoundary with tool scope and [projectId, label] resetKeys', () => {
  const element = WorkspaceTool({
    projectId: 'proj-42',
    label: 'costing',
    loadingTestId: 'costing-loading',
    children: React.createElement('div', null, 'Costing content'),
  }) as React.ReactElement<AppErrorBoundaryProps>;

  assert.equal(element.type, AppErrorBoundary);
  assert.equal(element.props.scope, 'tool');
  assert.equal(element.props.label, 'costing');
  assert.deepEqual(element.props.resetKeys, ['proj-42', 'costing']);

  const html = renderToStaticMarkup(element);
  assert.match(html, /Costing content/);
});

test('AppErrorBoundary renders Help and support action for view, dialog, and tool scopes when onOpenHelp is provided', () => {
  for (const scope of ['view', 'dialog', 'tool'] as const) {
    let helpOpened = 0;
    const boundary = createBoundary({
      scope,
      label: `${scope} panel`,
      onOpenHelp: () => {
        helpOpened += 1;
      },
      children: React.createElement('div', null, 'Healthy'),
    });
    boundary.state = {
      ...boundary.state,
      ...AppErrorBoundary.getDerivedStateFromError(new Error(`${scope} failure`)),
    };

    const html = renderToStaticMarkup(boundary.render() as React.ReactElement);
    assert.match(html, /data-testid="error-boundary-help"/, `${scope} scope renders help action`);
    assert.match(html, /Help and support/, `${scope} scope labels help action`);
    boundary.props.onOpenHelp?.();
    assert.equal(helpOpened, 1);
  }
});

test('AppErrorBoundary root scope renders inline copy-email fallback and support link without requiring shell drawer', async () => {
  const boundary = createBoundary({
    scope: 'root',
    label: 'the studio',
    children: React.createElement('div', null, 'Healthy app'),
  });
  boundary.state = {
    ...boundary.state,
    ...AppErrorBoundary.getDerivedStateFromError(new Error('Root crash')),
  };

  const initialHtml = renderToStaticMarkup(boundary.render() as React.ReactElement);
  assert.match(initialHtml, /data-testid="root-error-copy-email"/);
  assert.match(initialHtml, /Copy support email/);
  assert.match(initialHtml, /data-testid="root-error-support-link"/);
  assert.match(initialHtml, /support@runapparel\.com/);

  // In Node (no navigator.clipboard), copying falls back to a selectable read-only input.
  await boundary.handleCopySupportEmail('support@runapparel.com');
  assert.equal(boundary.state.copyState, 'fallback');
  const fallbackHtml = renderToStaticMarkup(boundary.render() as React.ReactElement);
  assert.match(fallbackHtml, /data-testid="root-error-email-manual-input"/);
  assert.match(fallbackHtml, /value="support@runapparel\.com"/);
});
