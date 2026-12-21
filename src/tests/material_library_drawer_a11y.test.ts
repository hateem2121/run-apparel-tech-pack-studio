import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusMessage } from '../ui/components/StatusMessage.tsx';
import {
  formatLibraryActionLabel,
  formatLibraryListStatus,
  LibraryCardTitle,
  LibraryWhereUsedHeading,
} from '../ui/editor/library/LibraryDrawerShell.tsx';

test('formatLibraryActionLabel prefixes exact visible label and omits empty names cleanly', () => {
  assert.equal(
    formatLibraryActionLabel('Link to pack', 'LIB-FAB-01', 'Heavyweight French Terry'),
    'Link to pack: LIB-FAB-01 Heavyweight French Terry',
  );
  assert.equal(
    formatLibraryActionLabel('Copy detached', 'LIB-CW-01', 'Obsidian Black'),
    'Copy detached: LIB-CW-01 Obsidian Black',
  );
  assert.equal(
    formatLibraryActionLabel('Edit & sync', 'LIB-TRM-02', 'YKK #5 Zipper'),
    'Edit & sync: LIB-TRM-02 YKK #5 Zipper',
  );
  assert.equal(
    formatLibraryActionLabel('Link to style', 'POM-A01', 'Chest Width'),
    'Link to style: POM-A01 Chest Width',
  );

  // Empty or whitespace-only name must not leave trailing spaces or dangling punctuation.
  assert.equal(formatLibraryActionLabel('Link to pack', 'LIB-FAB-01', ''), 'Link to pack: LIB-FAB-01');
  assert.equal(formatLibraryActionLabel('Copy detached', 'LIB-CW-01', '   '), 'Copy detached: LIB-CW-01');
  assert.equal(formatLibraryActionLabel('Edit & sync', 'LIB-TRM-02', null), 'Edit & sync: LIB-TRM-02');
  assert.equal(formatLibraryActionLabel('Link to pack', '   ', ''), 'Link to pack');
});

test('formatLibraryListStatus announces settled counts, zero-match searches, and empty library states', () => {
  assert.equal(formatLibraryListStatus('fabric', 4, ''), 'Showing 4 fabrics');
  assert.equal(formatLibraryListStatus('fabric', 1, 'terry'), 'Showing 1 fabric');
  assert.equal(formatLibraryListStatus('trim', 2, ''), 'Showing 2 trims');
  assert.equal(formatLibraryListStatus('trim', 1, 'zip'), 'Showing 1 trim');
  assert.equal(formatLibraryListStatus('colorway', 3, ''), 'Showing 3 colours');
  assert.equal(formatLibraryListStatus('colorway', 1, 'black'), 'Showing 1 colour');
  assert.equal(formatLibraryListStatus('pom', 3, ''), 'Showing 3 Points of Measure');
  assert.equal(formatLibraryListStatus('pom', 1, 'chest'), 'Showing 1 Point of Measure');

  assert.equal(formatLibraryListStatus('fabric', 0, 'merino'), 'No fabrics match your search');
  assert.equal(formatLibraryListStatus('trim', 0, 'brass'), 'No trims match your search');
  assert.equal(formatLibraryListStatus('colorway', 0, 'cobalt'), 'No colours match your search');
  assert.equal(formatLibraryListStatus('pom', 0, 'sleeve'), 'No Points of Measure match your search');

  assert.equal(formatLibraryListStatus('fabric', 0, ''), 'No fabrics in your brand library yet.');
  assert.equal(formatLibraryListStatus('trim', 0, ''), 'No trims in your brand library yet.');
  assert.equal(formatLibraryListStatus('colorway', 0, ''), 'No colours in your brand library yet.');
  assert.equal(formatLibraryListStatus('pom', 0, ''), 'No Points of Measure in your brand library yet.');
});

test('LibraryDrawerShell enforces contiguous headings, focus handoff, and persistent live search status', () => {
  const cardTitleHtml = renderToStaticMarkup(React.createElement(LibraryCardTitle, null, 'Heavyweight French Terry'));
  assert.match(cardTitleHtml, /^<h3\b[^>]*>Heavyweight French Terry<\/h3>$/);

  const whereUsedHtml = renderToStaticMarkup(React.createElement(LibraryWhereUsedHeading, { count: 2 }));
  assert.equal(whereUsedHtml, '<h4 class="text-label font-bold">Where used (2)</h4>');

  const shellSource = fs.readFileSync(path.resolve('src/ui/editor/library/LibraryDrawerShell.tsx'), 'utf8');
  assert.match(shellSource, /<Sheet\b/);
  assert.match(shellSource, /<h3[\s\S]*?ref=\{editorHeadingRef\}[\s\S]*?tabIndex=\{-1\}/);
  assert.match(shellSource, /editorHeadingRef\.current\?\.focus\(\)/);
  assert.match(shellSource, /\[data-library-focus-key\]/);
  assert.match(shellSource, /input\[type="search"\]/);
  assert.match(shellSource, /loadRequestSeqRef\.current/);
  assert.match(shellSource, /<StatusMessage[\s\S]*?\bvisuallyHidden\b[\s\S]*?\bmessageKey=\{listStatus\.key\}/);
  assert.doesNotMatch(shellSource, /<h5\b/);
});

test('MaterialLibraryDrawer uses LibraryDrawerShell with h3 card titles, focus handoff, and item-specific row labels', () => {
  const source = fs.readFileSync(path.resolve('src/ui/editor/materials/MaterialLibraryDrawer.tsx'), 'utf8');

  // Migrated to shared shell and contiguous headings with zero h5.
  assert.match(source, /<LibraryDrawerShell\b/);
  assert.match(source, /useLibraryListStatus\(/);
  assert.match(source, /<LibraryWhereUsedHeading\s+count=\{whereUsed\.length\}\s*\/>/);
  const cardTitleTags = source.match(/<LibraryCardTitle\b/g) ?? [];
  assert.equal(cardTitleTags.length, 2, 'Expected h3 LibraryCardTitle on both colorway and material cards');
  assert.doesNotMatch(source, /<h5\b/);

  // Focus handoff keys on New and Edit & sync triggers.
  assert.match(source, /data-library-focus-key="new"/);
  const editFocusKeys = source.match(/data-library-focus-key=\{item\.id\}/g) ?? [];
  assert.equal(editFocusKeys.length, 2, 'Expected focus restoration keys on colorway and material Edit & sync buttons');

  // Visible StatusMessage banner remains mounted; no conditionally mounted role="alert" or role="status" divs.
  assert.doesNotMatch(source, /<div[^>]*role="(?:alert|status)"/);
  assert.match(source, /<StatusMessage[\s\S]*?tone=\{error \? 'error' : 'info'\}/);

  // All 8 row action buttons (4 colorway + 4 material) use formatLibraryActionLabel.
  const actionLabelCalls = source.match(/aria-label=\{formatLibraryActionLabel\(/g) ?? [];
  assert.equal(actionLabelCalls.length, 8, 'Expected item-specific aria-label on all 8 row action buttons');
});

test('StatusMessage renders visuallyHidden loading and settled search status announcements', () => {
  const loadingHtml = renderToStaticMarkup(
    React.createElement(StatusMessage, {
      visuallyHidden: true,
      tone: 'info',
      message: 'Loading brand library…',
      messageKey: 1,
      testId: 'library-list-status',
    }),
  );
  assert.match(loadingHtml, /role="status"/);
  assert.match(loadingHtml, /aria-live="polite"/);
  assert.match(loadingHtml, /\bsr-only\b/);
  assert.match(loadingHtml, /data-testid="library-list-status"/);
  assert.match(loadingHtml, /Loading brand library…/);

  const filteredHtml = renderToStaticMarkup(
    React.createElement(StatusMessage, {
      visuallyHidden: true,
      tone: 'info',
      message: formatLibraryListStatus('colorway', 0, 'cobalt'),
      messageKey: 2,
      testId: 'library-list-status',
    }),
  );
  assert.match(filteredHtml, /No colours match your search/);
});
