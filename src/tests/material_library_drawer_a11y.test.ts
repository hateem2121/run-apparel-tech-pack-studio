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
import { LibrarySearchToolbar } from '../ui/editor/library/LibrarySearchToolbar.tsx';
import { LibraryWhereUsedPanel } from '../ui/editor/library/LibraryWhereUsedPanel.tsx';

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

test('LibraryDrawerShell and shared library primitives enforce contiguous headings, focus handoff, sequence guards, and persistent live regions', () => {
  const cardTitleHtml = renderToStaticMarkup(React.createElement(LibraryCardTitle, null, 'Heavyweight French Terry'));
  assert.match(cardTitleHtml, /^<h3\b[^>]*>Heavyweight French Terry<\/h3>$/);

  const whereUsedHtml = renderToStaticMarkup(React.createElement(LibraryWhereUsedHeading, { count: 2 }));
  assert.equal(whereUsedHtml, '<h4 class="text-label font-bold">Where used (2)</h4>');

  const shellSource = fs.readFileSync(path.resolve('src/ui/editor/library/LibraryDrawerShell.tsx'), 'utf8');
  const whereUsedSource = fs.readFileSync(path.resolve('src/ui/editor/library/LibraryWhereUsedPanel.tsx'), 'utf8');
  const listLoaderSource = fs.readFileSync(path.resolve('src/ui/editor/library/useLibraryListLoader.ts'), 'utf8');
  const materialSource = fs.readFileSync(path.resolve('src/ui/editor/materials/MaterialLibraryDrawer.tsx'), 'utf8');
  const pomSource = fs.readFileSync(path.resolve('src/ui/editor/measurements/PomLibraryDrawer.tsx'), 'utf8');

  assert.match(shellSource, /<Sheet\b/);
  assert.match(shellSource, /<h3[\s\S]*?ref=\{editorHeadingRef\}[\s\S]*?tabIndex=\{-1\}/);
  assert.match(shellSource, /editorHeadingRef\.current\?\.focus\(\)/);
  assert.match(shellSource, /\[data-library-focus-key\]/);
  assert.match(shellSource, /input\[type="search"\]/);
  assert.match(shellSource, /<StatusMessage[\s\S]*?\bvisuallyHidden\b[\s\S]*?\bmessageKey=\{listStatus\.key\}/);
  assert.doesNotMatch(shellSource, /<h5\b/);

  // Shared where-used primitive delegates its h4 heading to LibraryWhereUsedHeading and has no h5.
  assert.match(whereUsedSource, /<LibraryWhereUsedHeading\s+count=\{whereUsed\.length\}\s*\/>/);
  assert.doesNotMatch(whereUsedSource, /<h5\b/);

  // Shared list loader guards async fetches with loadRequestSeqRef.
  assert.match(listLoaderSource, /loadRequestSeqRef\.current/);

  for (const [label, source] of [
    ['MaterialLibraryDrawer', materialSource],
    ['PomLibraryDrawer', pomSource],
  ] as const) {
    assert.match(source, /<LibraryDrawerShell\b/, `${label} must use shared LibraryDrawerShell`);
    assert.match(source, /<LibraryWhereUsedPanel\b/, `${label} must render shared LibraryWhereUsedPanel`);
    assert.match(source, /<LibrarySearchToolbar\b/, `${label} must render shared LibrarySearchToolbar`);
    assert.match(source, /useLibraryListLoader\b/, `${label} must use shared useLibraryListLoader hook`);
    assert.match(source, /useLibraryPropagation\b/, `${label} must use shared useLibraryPropagation hook`);
    assert.match(source, /createButtonFocusKey="new"/, `${label} must pass focus handoff key for New button`);
    assert.doesNotMatch(source, /<h5\b/, `${label} must not skip heading levels to h5`);
    assert.doesNotMatch(
      source,
      /<div[^>]*role="(?:alert|status)"/,
      `${label} must not render raw role="alert" or role="status" divs`,
    );
    assert.match(source, /<StatusMessage[\s\S]*?tone=\{error \? 'error' : 'info'\}/);
  }

  // MaterialLibraryDrawer renders LibraryCardTitle on both colorway and material cards,
  // and consolidated MaterialLibraryItemActions applies formatLibraryActionLabel to all 4 row actions with editFocusKey.
  const cardTitleTags = materialSource.match(/<LibraryCardTitle\b/g) ?? [];
  assert.equal(cardTitleTags.length, 2, 'Expected h3 LibraryCardTitle on both colorway and material cards');
  const actionLabelCalls = materialSource.match(/aria-label=\{formatLibraryActionLabel\(/g) ?? [];
  assert.equal(actionLabelCalls.length, 4, 'Expected item-specific aria-label on all 4 shared row action buttons');
  assert.match(materialSource, /data-library-focus-key=\{editFocusKey\}/);
  const actionBarUsages = materialSource.match(/<MaterialLibraryItemActions\b/g) ?? [];
  assert.equal(actionBarUsages.length, 2, 'Expected MaterialLibraryItemActions for both colorways and materials');
  const editFocusKeys = materialSource.match(/editFocusKey=\{item\.id\}/g) ?? [];
  assert.equal(editFocusKeys.length, 2, 'Expected focus restoration keys on colorway and material Edit & sync buttons');
});

test('LibraryWhereUsedPanel renders h4 heading, eligible/skipped summary, and domain-specific prefixes', () => {
  const sampleEntries = [
    {
      projectId: 'proj-1',
      styleCode: 'RUN-001',
      styleName: 'Merino Singlet',
      lifecycleState: 'draft' as const,
      projectItemId: 'item-1',
      projectItemCode: 'FAB-01',
      linkedVersion: 2,
      syncMode: 'linked' as const,
      isDraftEligible: true,
      hasSubmittedSnapshot: false,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    {
      projectId: 'proj-2',
      styleCode: 'RUN-002',
      styleName: 'Submitted Tee',
      lifecycleState: 'submitted' as const,
      projectItemId: 'item-2',
      projectItemCode: 'FAB-02',
      linkedVersion: 1,
      syncMode: 'linked' as const,
      isDraftEligible: false,
      hasSubmittedSnapshot: true,
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  ];

  const materialHtml = renderToStaticMarkup(
    React.createElement(LibraryWhereUsedPanel, {
      whereUsed: sampleEntries,
      propagating: false,
      onPropagate: () => undefined,
      itemLabelPrefix: 'Item',
      panelTestId: 'library-where-used-panel',
      propagateButtonTestId: 'btn-propagate-library-item',
    }),
  );
  assert.match(materialHtml, /data-testid="library-where-used-panel"/);
  assert.match(materialHtml, /<h4[^>]*>Where used \(2\)<\/h4>/);
  assert.match(materialHtml, /1 linked draft style\(s\) eligible for update/);
  assert.match(materialHtml, /1 skipped \(submitted or detached\)/);
  assert.match(materialHtml, /data-testid="btn-propagate-library-item"/);
  assert.match(materialHtml, /Item FAB-01 · linked v2/);

  const pomHtml = renderToStaticMarkup(
    React.createElement(LibraryWhereUsedPanel, {
      whereUsed: sampleEntries,
      propagating: false,
      onPropagate: () => undefined,
      itemLabelPrefix: 'Row',
      panelTestId: 'pom-library-where-used',
      propagateButtonTestId: 'btn-propagate-pom-library-item',
    }),
  );
  assert.match(pomHtml, /data-testid="pom-library-where-used"/);
  assert.match(pomHtml, /<h4[^>]*>Where used \(2\)<\/h4>/);
  assert.match(pomHtml, /data-testid="btn-propagate-pom-library-item"/);
  assert.match(pomHtml, /Row FAB-01 · linked v2/);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(LibraryWhereUsedPanel, {
      whereUsed: [],
      propagating: false,
      onPropagate: () => undefined,
      itemLabelPrefix: 'Item',
      panelTestId: 'library-where-used-panel',
      propagateButtonTestId: 'btn-propagate-library-item',
    }),
  );
  assert.match(emptyHtml, /Not linked to any tech packs yet\./);
  assert.doesNotMatch(emptyHtml, /btn-propagate-library-item/);
});

test('LibrarySearchToolbar renders search field, archive toggle, and conditional create button', () => {
  const editableHtml = renderToStaticMarkup(
    React.createElement(LibrarySearchToolbar, {
      search: '',
      onSearchChange: () => undefined,
      searchLabel: 'Search brand POM library',
      searchPlaceholder: 'Search POM code or name',
      searchInputTestId: 'pom-library-search-input',
      showArchived: false,
      onToggleShowArchived: () => undefined,
      isReadOnly: false,
      createButtonLabel: 'New brand POM',
      createButtonTestId: 'btn-new-pom-library-item',
      createButtonFocusKey: 'new',
      onCreate: () => undefined,
    }),
  );
  assert.match(editableHtml, /data-testid="pom-library-search-input"/);
  assert.match(editableHtml, /Show archived/);
  assert.match(editableHtml, /data-testid="btn-new-pom-library-item"/);
  assert.match(editableHtml, /data-library-focus-key="new"/);
  assert.match(editableHtml, /New brand POM/);

  const readOnlyHtml = renderToStaticMarkup(
    React.createElement(LibrarySearchToolbar, {
      search: '',
      onSearchChange: () => undefined,
      searchLabel: 'Search brand POM library',
      searchPlaceholder: 'Search POM code or name',
      searchInputTestId: 'pom-library-search-input',
      showArchived: true,
      onToggleShowArchived: () => undefined,
      isReadOnly: true,
      createButtonLabel: 'New brand POM',
      createButtonTestId: 'btn-new-pom-library-item',
      onCreate: () => undefined,
    }),
  );
  assert.match(readOnlyHtml, /Hide archived/);
  assert.doesNotMatch(readOnlyHtml, /btn-new-pom-library-item/);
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
