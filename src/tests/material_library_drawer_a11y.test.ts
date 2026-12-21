import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusMessage } from '../ui/components/StatusMessage.tsx';
import { formatLibraryActionLabel, formatLibraryListStatus } from '../ui/editor/materials/MaterialLibraryDrawer.tsx';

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

  assert.equal(formatLibraryListStatus('fabric', 0, 'merino'), 'No fabrics match your search');
  assert.equal(formatLibraryListStatus('trim', 0, 'brass'), 'No trims match your search');
  assert.equal(formatLibraryListStatus('colorway', 0, 'cobalt'), 'No colours match your search');

  assert.equal(formatLibraryListStatus('fabric', 0, ''), 'No fabrics in your brand library yet.');
  assert.equal(formatLibraryListStatus('trim', 0, ''), 'No trims in your brand library yet.');
  assert.equal(formatLibraryListStatus('colorway', 0, ''), 'No colours in your brand library yet.');
});

test('MaterialLibraryDrawer maintains contiguous h2 -> h3 -> h4 headings, item-specific row labels, and persistent live regions', () => {
  const source = fs.readFileSync(path.resolve('src/ui/editor/materials/MaterialLibraryDrawer.tsx'), 'utf8');

  // Contiguous heading levels under Sheet's h2 title: form uses h3, Where used uses h4, no h5.
  assert.match(source, /<h3 className="text-body font-bold">/);
  assert.match(source, /<h4 className="text-label font-bold">Where used \(\{whereUsed\.length\}\)<\/h4>/);
  assert.doesNotMatch(source, /<h5\b/);

  // No conditionally mounted role="alert" or role="status" divs remain.
  assert.doesNotMatch(source, /<div[^>]*role="(?:alert|status)"/);

  // Two persistent StatusMessage instances: visible error/status banner + visuallyHidden list status with messageKey.
  const statusMessageTags = source.match(/<StatusMessage\b[\s\S]*?\/>/g) ?? [];
  assert.equal(statusMessageTags.length, 2, 'Expected exactly two persistent <StatusMessage> instances');
  assert.ok(
    statusMessageTags.some((tag) => /tone=\{error \? 'error' : 'info'\}/.test(tag)),
    'Expected visible banner <StatusMessage> switching between error and info tones',
  );
  assert.ok(
    statusMessageTags.some((tag) => /\bvisuallyHidden\b/.test(tag) && /\bmessageKey=\{listStatus\.key\}/.test(tag)),
    'Expected visuallyHidden <StatusMessage> with incrementing messageKey for list status announcements',
  );

  // Request sequence guard prevents stale loadLibrary responses from overwriting state or announcements.
  assert.match(source, /loadRequestSeqRef\.current/);

  // All 6 row action buttons (3 colorway + 3 material) use formatLibraryActionLabel.
  const actionLabelCalls = source.match(/aria-label=\{formatLibraryActionLabel\(/g) ?? [];
  assert.equal(actionLabelCalls.length, 6, 'Expected item-specific aria-label on all 6 row action buttons');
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
