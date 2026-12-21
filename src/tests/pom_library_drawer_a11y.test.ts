import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusMessage } from '../ui/components/StatusMessage.tsx';
import { formatLibraryActionLabel, formatLibraryListStatus } from '../ui/editor/library/LibraryDrawerShell.tsx';

test('PomLibraryDrawer uses LibraryDrawerShell with contiguous h2->h3->h4 headings, focus handoff, and item-specific labels', () => {
  const source = fs.readFileSync(path.resolve('src/ui/editor/measurements/PomLibraryDrawer.tsx'), 'utf8');

  // Shared shell & live status hook.
  assert.match(source, /<LibraryDrawerShell\b/);
  assert.match(source, /useLibraryListStatus\(/);
  assert.match(source, /listStatusTestId="pom-library-list-status"/);

  // Contiguous headings: h3 card title + h4 Where used, zero h4/h5 skipped levels directly in PomLibraryDrawer.
  assert.match(source, /<LibraryCardTitle\b/);
  assert.match(source, /<LibraryWhereUsedHeading\s+count=\{whereUsed\.length\}\s*\/>/);
  assert.doesNotMatch(source, /<h4\b/);
  assert.doesNotMatch(source, /<h5\b/);

  // Focus handoff keys on New brand POM and Edit buttons.
  assert.match(source, /data-library-focus-key="new"/);
  assert.match(source, /data-library-focus-key=\{item\.id\}/);

  // All 4 POM row action buttons (Edit, Archive/Restore, Link to style, Copy detached) use formatLibraryActionLabel.
  const actionLabelCalls = source.match(/aria-label=\{formatLibraryActionLabel\(/g) ?? [];
  assert.equal(actionLabelCalls.length, 4, 'Expected item-specific aria-label on all 4 POM row action buttons');
  assert.match(source, /formatLibraryActionLabel\('Edit', item\.pomCode, item\.name\)/);
  assert.match(
    source,
    /formatLibraryActionLabel\(\s*item\.isArchived \? 'Restore' : 'Archive',\s*item\.pomCode,\s*item\.name/,
  );
  assert.match(source, /formatLibraryActionLabel\('Link to style', item\.pomCode, item\.name\)/);
  assert.match(source, /formatLibraryActionLabel\('Copy detached', item\.pomCode, item\.name\)/);

  // HTM sketch Remove button exposes an HTM-sketch-specific accessible name prefixed with "Remove".
  assert.match(source, /Remove HTM sketch: \$\{draft\.htmAssetFileName\.trim\(\)\}/);
  assert.match(source, /'Remove HTM sketch'/);

  // Post-mutation reloads suppress duplicate list announcements.
  const quietReloads = source.match(/loadLibrary\(\{\s*announce:\s*false\s*\}\)/g) ?? [];
  assert.equal(quietReloads.length, 3, 'Expected save, propagate, and archive reloads to pass { announce: false }');
});

test('MeasurementStep exposes Insert from POM library below 640px alongside Add measurement', () => {
  const source = fs.readFileSync(path.resolve('src/ui/editor/measurements/MeasurementStep.tsx'), 'utf8');

  assert.match(source, /data-testid="btn-open-pom-library-step"/);
  assert.match(source, /data-testid="btn-open-pom-library-step-mobile"/);
  assert.match(source, /className="flex flex-wrap items-center gap-2 sm:hidden"/);
});

test('POM list status and action label helpers format screen-reader copy accurately', () => {
  assert.equal(formatLibraryActionLabel('Edit', 'POM-A01', 'Chest Width'), 'Edit: POM-A01 Chest Width');
  assert.equal(formatLibraryActionLabel('Archive', 'POM-A01', 'Chest Width'), 'Archive: POM-A01 Chest Width');
  assert.equal(formatLibraryActionLabel('Restore', 'POM-A01', 'Chest Width'), 'Restore: POM-A01 Chest Width');
  assert.equal(
    formatLibraryActionLabel('Copy detached', 'POM-A01', 'Chest Width'),
    'Copy detached: POM-A01 Chest Width',
  );

  const html = renderToStaticMarkup(
    React.createElement(StatusMessage, {
      visuallyHidden: true,
      tone: 'info',
      message: formatLibraryListStatus('pom', 2, 'chest'),
      messageKey: 3,
      testId: 'pom-library-list-status',
    }),
  );
  assert.match(html, /role="status"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /data-testid="pom-library-list-status"/);
  assert.match(html, /Showing 2 Points of Measure/);
});
