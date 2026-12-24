import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusMessage } from '../ui/components/StatusMessage.tsx';

function extractContainer(html: string, role: 'status' | 'alert'): { attrs: string; inner: string } {
  const re = new RegExp(`<div([^>]*role="${role}"[^>]*)>([\\s\\S]*?)<\\/div>`);
  const match = html.match(re);
  assert.ok(match, `Expected a persistent <div role="${role}"> container in:\n${html}`);
  return { attrs: match[1], inner: match[2] };
}

test('StatusMessage renders both persistent empty live regions when idle', () => {
  for (const idleValue of [null, undefined, '', '   ']) {
    const html = renderToStaticMarkup(React.createElement(StatusMessage, { message: idleValue }));
    const status = extractContainer(html, 'status');
    const alert = extractContainer(html, 'alert');

    assert.match(status.attrs, /aria-live="polite"/);
    assert.match(status.attrs, /aria-atomic="true"/);
    assert.match(status.attrs, /\bh-0\b/);
    assert.match(status.attrs, /\bw-0\b/);
    assert.match(status.attrs, /\babsolute\b/);
    assert.match(status.attrs, /\bborder-0\b/);
    assert.equal(status.inner, '');

    assert.match(alert.attrs, /aria-live="assertive"/);
    assert.match(alert.attrs, /aria-atomic="true"/);
    assert.match(alert.attrs, /\bh-0\b/);
    assert.match(alert.attrs, /\bw-0\b/);
    assert.match(alert.attrs, /\babsolute\b/);
    assert.match(alert.attrs, /\bborder-0\b/);
    assert.equal(alert.inner, '');
  }
});

test('StatusMessage routes info and success tones to polite role="status" and keeps role="alert" empty', () => {
  for (const tone of ['info', 'success'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(StatusMessage, {
        message: 'Saved material changes.',
        tone,
        testId: 'live-banner',
      }),
    );

    const status = extractContainer(html, 'status');
    const alert = extractContainer(html, 'alert');

    assert.match(html, /^<div[^>]*data-testid="live-banner"/);
    assert.match(status.attrs, /aria-live="polite"/);
    assert.match(status.attrs, /aria-atomic="true"/);
    assert.doesNotMatch(status.attrs, /\bh-0\b/);
    assert.equal(status.inner, 'Saved material changes.');

    assert.match(alert.attrs, /aria-live="assertive"/);
    assert.match(alert.attrs, /\bh-0\b/);
    assert.doesNotMatch(alert.attrs, /data-testid="live-banner"/);
    assert.equal(alert.inner, '');
  }
});

test('StatusMessage routes error tone to assertive role="alert" with no polite override', () => {
  const html = renderToStaticMarkup(
    React.createElement(StatusMessage, {
      message: 'Could not generate preview.',
      tone: 'error',
      testId: 'pdf-studio-status-banner',
    }),
  );

  const status = extractContainer(html, 'status');
  const alert = extractContainer(html, 'alert');

  assert.match(html, /^<div[^>]*data-testid="pdf-studio-status-banner"/);
  assert.match(status.attrs, /\bh-0\b/);
  assert.equal(status.inner, '');

  assert.match(alert.attrs, /aria-live="assertive"/);
  assert.doesNotMatch(alert.attrs, /aria-live="polite"/);
  assert.match(alert.attrs, /aria-atomic="true"/);
  assert.doesNotMatch(alert.attrs, /\bh-0\b/);
  assert.equal(alert.inner, 'Could not generate preview.');
});

test('StatusMessage visuallyHidden renders active container with sr-only and omits banner controls', () => {
  const html = renderToStaticMarkup(
    React.createElement(StatusMessage, {
      message: 'Added SEW-03.',
      tone: 'info',
      visuallyHidden: true,
      onDismiss: () => undefined,
      action: React.createElement('button', { type: 'button' }, 'Refresh'),
      icon: React.createElement('svg', { 'aria-hidden': 'true' }),
    }),
  );

  const status = extractContainer(html, 'status');
  const alert = extractContainer(html, 'alert');

  assert.match(status.attrs, /\bsr-only\b/);
  assert.equal(status.inner, 'Added SEW-03.');
  assert.doesNotMatch(html, /Refresh/);
  assert.doesNotMatch(html, /Dismiss/);
  assert.doesNotMatch(html, /<svg/);
  assert.equal(alert.inner, '');
});

test('StatusMessage keeps icon, action, and dismiss button outside role="status" and role="alert"', () => {
  for (const tone of ['info', 'error'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(StatusMessage, {
        message: 'Preview is out of date.',
        title: 'Preview notice',
        tone,
        testId: 'action-banner',
        icon: React.createElement('span', { 'data-testid': 'banner-icon', 'aria-hidden': 'true' }, '!'),
        onDismiss: () => undefined,
        dismissLabel: 'Dismiss status message',
        dismissVariant: 'link',
        action: React.createElement('button', { type: 'button' }, 'Refresh preview'),
      }),
    );

    const status = extractContainer(html, 'status');
    const alert = extractContainer(html, 'alert');
    const active = tone === 'error' ? alert : status;
    const inactive = tone === 'error' ? status : alert;

    assert.match(html, /^<div[^>]*data-testid="action-banner"/);
    assert.match(active.inner, /<p class="font-bold">Preview notice<\/p>/);
    assert.match(active.inner, /<p class="mt-1">Preview is out of date\.<\/p>/);
    assert.equal(inactive.inner, '');

    // Neither live region contains any <button>, action text, dismiss text, or decorative icon.
    for (const region of [status, alert]) {
      assert.doesNotMatch(region.inner, /<button\b/i);
      assert.doesNotMatch(region.inner, /Refresh preview/);
      assert.doesNotMatch(region.inner, /Dismiss/);
      assert.doesNotMatch(region.inner, /banner-icon/);
    }

    // Sibling icon, action button, and dismiss button render inside the shared wrapper container.
    assert.match(html, /data-testid="banner-icon"/);
    assert.match(html, /<button type="button">Refresh preview<\/button>/);
    assert.match(html, /aria-label="Dismiss status message"/);
    assert.match(html, />Dismiss<\/button>/);
  }

  // When idle, neither icon, action, nor dismiss button is rendered.
  const idleHtml = renderToStaticMarkup(
    React.createElement(StatusMessage, {
      message: null,
      tone: 'info',
      icon: React.createElement('span', { 'data-testid': 'banner-icon', 'aria-hidden': 'true' }, '!'),
      onDismiss: () => undefined,
      dismissLabel: 'Dismiss status message',
      action: React.createElement('button', { type: 'button' }, 'Refresh preview'),
    }),
  );
  assert.doesNotMatch(idleHtml, /banner-icon/);
  assert.doesNotMatch(idleHtml, /Refresh preview/);
  assert.doesNotMatch(idleHtml, /Dismiss/);
});

test('All 20 migrated surfaces use StatusMessage and FilesSection has no polite override on role="alert"', () => {
  const migratedFiles = [
    'src/ui/components/ToastRegion.tsx',
    'src/ui/account/AccountPage.tsx',
    'src/ui/account/SignInPage.tsx',
    'src/components/AuthWorkspaceModal.tsx',
    'src/components/ProjectWorkspace.tsx',
    'src/ui/editor/materials/MaterialsStep.tsx',
    'src/ui/editor/materials/MaterialsExpertTables.tsx',
    'src/ui/editor/materials/MaterialLibraryDrawer.tsx',
    'src/ui/editor/materials/ColourSheet.tsx',
    'src/ui/editor/measurements/BulkCheckSheet.tsx',
    'src/ui/editor/sewing/SewingTab.tsx',
    'src/ui/editor/sewing/ArtworkTab.tsx',
    'src/ui/editor/sewing/LabelsCareTab.tsx',
    'src/ui/editor/sewing/QualityTab.tsx',
    'src/ui/editor/import/ImportFlow.tsx',
    'src/ui/editor/import/PastImportsSheet.tsx',
    'src/ui/editor/check/FactoryPdfStudio.tsx',
    'src/ui/editor/drawings/ExtraDetailsSection.tsx',
    'src/ui/editor/drawings/FilesSection.tsx',
    'src/ui/editor/markets/MaterialComplianceSheet.tsx',
  ];

  for (const relPath of migratedFiles) {
    const content = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.match(content, /import\s+\{\s*StatusMessage\s*\}\s+from/, `${relPath} must import StatusMessage`);
    assert.match(content, /<StatusMessage\b/, `${relPath} must render <StatusMessage>`);
  }

  const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert.match(appSource, /<ToastRegion\b/, 'src/App.tsx must render <ToastRegion>');

  const filesSection = fs.readFileSync(path.resolve('src/ui/editor/drawings/FilesSection.tsx'), 'utf8');
  assert.doesNotMatch(filesSection, /role=\{[^}]*alert[^}]*\}[\s\S]*aria-live="polite"/);

  // Existing persistent patterns in EditorFrame and CostingPage remain intact.
  const editorFrame = fs.readFileSync(path.resolve('src/ui/editor/EditorFrame.tsx'), 'utf8');
  assert.match(editorFrame, /role="status"\s+aria-live="polite"/);
  const costingPage = fs.readFileSync(path.resolve('src/ui/editor/costing/CostingPage.tsx'), 'utf8');
  assert.match(costingPage, /<div\s+role="status"\s+aria-live="polite">/);
});

test('ImportNewPackDialog uses ResponsiveDialog and persistent StatusMessage without conditional role="alert"', () => {
  const source = fs.readFileSync(path.resolve('src/ui/home/ImportNewPackDialog.tsx'), 'utf8');
  assert.match(source, /import\s+\{\s*ResponsiveDialog\s*\}\s+from/);
  assert.match(source, /import\s+\{\s*StatusMessage\s*\}\s+from/);
  assert.match(source, /<ResponsiveDialog\b/);
  assert.match(source, /<StatusMessage\b/);
  assert.doesNotMatch(source, /useMediaQuery/);
  assert.doesNotMatch(source, /role="alert"/);
});
