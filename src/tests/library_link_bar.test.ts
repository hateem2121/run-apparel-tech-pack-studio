import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  executeLibrarySave,
  LIBRARY_DETACH_NOTICE,
  LibraryLinkBar,
  type LibraryLinkBarProps,
  type SavedLibraryRef,
} from '../ui/editor/materials/LibraryLinkBar.tsx';

function renderBar(overrides: Partial<LibraryLinkBarProps> = {}): string {
  const props: LibraryLinkBarProps = {
    itemId: 'item-1',
    entityLabel: 'colour',
    testIdPrefix: 'colour',
    isReadOnly: false,
    onDetach: () => undefined,
    onSave: async () => ({ id: 'lib-1', version: 1 }),
    onLink: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(LibraryLinkBar, props));
}

test('LibraryLinkBar renders project-local state with Save to library button for colour, fabric, and trim', () => {
  const cases = [
    { entityLabel: 'colour' as const, testIdPrefix: 'colour' as const },
    { entityLabel: 'fabric' as const, testIdPrefix: 'material' as const },
    { entityLabel: 'trim' as const, testIdPrefix: 'trim' as const },
  ];

  for (const { entityLabel, testIdPrefix } of cases) {
    const html = renderBar({ entityLabel, testIdPrefix });
    assert.match(html, new RegExp(`^<div[^>]*data-testid="${testIdPrefix}-library-banner"`));
    assert.match(html, new RegExp(`Project-local ${entityLabel}`));
    assert.match(html, new RegExp(`data-testid="btn-save-library-${testIdPrefix}"`));
    assert.match(html, /Save to library/);
    assert.doesNotMatch(html, /btn-detach-library-/);
    assert.doesNotMatch(html, /role="status"/);
  }
});

test('LibraryLinkBar renders linked state with version and Detach from library button', () => {
  const explicitHtml = renderBar({
    libraryItemId: 'lib-fab-1',
    libraryVersion: 3,
    syncMode: 'linked',
    entityLabel: 'fabric',
    testIdPrefix: 'material',
  });
  assert.match(explicitHtml, /data-testid="material-library-banner"/);
  assert.match(explicitHtml, /<strong>Linked to brand library<\/strong> \(v3\)/);
  assert.match(explicitHtml, /data-testid="btn-detach-library-material"/);
  assert.match(explicitHtml, /Detach from library/);
  assert.doesNotMatch(explicitHtml, /btn-save-library-material/);

  const defaultVersionHtml = renderBar({
    libraryItemId: 'lib-col-1',
    entityLabel: 'colour',
    testIdPrefix: 'colour',
  });
  assert.match(defaultVersionHtml, /<strong>Linked to brand library<\/strong> \(v1\)/);
  assert.match(defaultVersionHtml, /data-testid="btn-detach-library-colour"/);
});

test('LibraryLinkBar renders detached state as Local copy with Save to library button', () => {
  const html = renderBar({
    libraryItemId: 'lib-trim-1',
    libraryVersion: 2,
    syncMode: 'detached',
    entityLabel: 'trim',
    testIdPrefix: 'trim',
  });
  assert.match(html, /data-testid="trim-library-banner"/);
  assert.match(html, /<strong>Local copy<\/strong> — detached from brand library updates/);
  assert.match(html, /data-testid="btn-save-library-trim"/);
  assert.match(html, /Save to library/);
  assert.doesNotMatch(html, /btn-detach-library-trim/);
});

test('LibraryLinkBar hides action buttons when isReadOnly is true across all sync states', () => {
  const states: Array<Partial<LibraryLinkBarProps>> = [
    { isReadOnly: true },
    { isReadOnly: true, libraryItemId: 'lib-1', libraryVersion: 2, syncMode: 'linked' },
    { isReadOnly: true, libraryItemId: 'lib-1', syncMode: 'detached' },
  ];

  for (const state of states) {
    const html = renderBar(state);
    assert.match(html, /data-testid="colour-library-banner"/);
    assert.doesNotMatch(html, /btn-save-library-/);
    assert.doesNotMatch(html, /btn-detach-library-/);
    assert.doesNotMatch(html, /<button\b/);
  }
});

test('executeLibrarySave toggles saving state, links saved record, and announces version on success', async () => {
  const events: string[] = [];
  let linked: SavedLibraryRef | null = null;

  await executeLibrarySave({
    entityLabel: 'fabric',
    onSave: async () => {
      events.push('onSave');
      return { id: 'lib-mat-99', version: 4 };
    },
    onLink: (saved) => {
      linked = saved;
      events.push(`onLink:${saved.id}:v${saved.version}`);
    },
    setSaving: (saving) => events.push(`saving:${saving}`),
    setNotice: (notice) => events.push(`notice:${notice}`),
  });

  assert.deepEqual(linked, { id: 'lib-mat-99', version: 4 });
  assert.deepEqual(events, [
    'saving:true',
    'notice:null',
    'onSave',
    'onLink:lib-mat-99:v4',
    'notice:Saved to brand library (v4) and linked.',
    'saving:false',
  ]);
});

test('executeLibrarySave surfaces Error message or entity-specific fallback and resets saving state on failure', async () => {
  const errorEvents: string[] = [];
  let linkCalled = false;

  await executeLibrarySave({
    entityLabel: 'colour',
    onSave: async () => {
      throw new Error('Brand library quota exceeded.');
    },
    onLink: () => {
      linkCalled = true;
    },
    setSaving: (saving) => errorEvents.push(`saving:${saving}`),
    setNotice: (notice) => errorEvents.push(`notice:${notice}`),
  });

  assert.equal(linkCalled, false);
  assert.deepEqual(errorEvents, ['saving:true', 'notice:null', 'notice:Brand library quota exceeded.', 'saving:false']);

  for (const entityLabel of ['colour', 'fabric', 'trim'] as const) {
    const fallbackEvents: string[] = [];
    await executeLibrarySave({
      entityLabel,
      onSave: async () => {
        throw 'network down';
      },
      onLink: () => {
        linkCalled = true;
      },
      setSaving: (saving) => fallbackEvents.push(`saving:${saving}`),
      setNotice: (notice) => fallbackEvents.push(`notice:${notice}`),
    });

    assert.equal(linkCalled, false);
    assert.deepEqual(fallbackEvents, [
      'saving:true',
      'notice:null',
      `notice:Could not save ${entityLabel} to brand library.`,
      'saving:false',
    ]);
  }
});

test('LIBRARY_DETACH_NOTICE and all three material sheets delegate library banner state to LibraryLinkBar', () => {
  assert.equal(LIBRARY_DETACH_NOTICE, 'Detached from library. Future library updates will skip this style.');

  const sheets = [
    'src/ui/editor/materials/ColourSheet.tsx',
    'src/ui/editor/materials/MaterialSheet.tsx',
    'src/ui/editor/materials/TrimSheet.tsx',
  ];

  for (const relPath of sheets) {
    const source = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.match(
      source,
      /import\s+\{\s*LibraryLinkBar\s*\}\s+from\s+'\.\/LibraryLinkBar';/,
      `${relPath} should import LibraryLinkBar`,
    );
    assert.match(source, /<LibraryLinkBar\b/, `${relPath} should render <LibraryLinkBar>`);
    assert.doesNotMatch(source, /\blibrarySaving\b/, `${relPath} must not duplicate librarySaving state`);
    assert.doesNotMatch(source, /\blibraryNotice\b/, `${relPath} must not duplicate libraryNotice state`);
    assert.doesNotMatch(
      source,
      /\b(BookMarked|Link2|Unlink)\b/,
      `${relPath} must not keep unused library icon imports`,
    );
  }
});
