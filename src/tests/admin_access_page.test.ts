import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('AdminAccessPage uses shared Paper & Ink primitives with zero legacy CSS classes', () => {
  const source = fs.readFileSync(path.resolve('src/ui/account/AdminAccessPage.tsx'), 'utf8');

  for (const primitive of ['Tabs', 'Button', 'TextField', 'Select', 'SearchField', 'StatusChip', 'StatusMessage']) {
    assert.match(source, new RegExp(`\\b${primitive}\\b`), `AdminAccessPage must use ${primitive}`);
  }

  for (const legacyClass of ['border-hair', 'divide-hair', 'studio-primary', 'studio-secondary']) {
    assert.doesNotMatch(
      source,
      new RegExp(`\\b${legacyClass}\\b`),
      `AdminAccessPage must not reference legacy class "${legacyClass}"`,
    );
  }
});

test('AppHeader includes access in NavPlace and ADMIN_PLACES', () => {
  const headerSource = fs.readFileSync(path.resolve('src/ui/shell/AppHeader.tsx'), 'utf8');
  assert.match(headerSource, /export type NavPlace\s*=[\s\S]*'access'/);
  assert.match(headerSource, /const ADMIN_PLACES:\s*NavPlace\[\]\s*=\s*\[[^\]]*'access'/);
});

test('App registers access route, lists Manage access in adminLinks, and removes Home Administration card', () => {
  const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  assert.match(appSource, /access:\s*'access'/);
  assert.match(appSource, /place:\s*'access'\s+as\s+const,\s*label:\s*'Manage access'/);
  assert.doesNotMatch(appSource, /aria-label="Administration"/);
  assert.doesNotMatch(appSource, /admin_console/);
});

test('AuthWorkspaceModal no longer contains admin_console coupling', () => {
  const modalSource = fs.readFileSync(path.resolve('src/components/AuthWorkspaceModal.tsx'), 'utf8');
  assert.doesNotMatch(modalSource, /\badmin_console\b/);
});
