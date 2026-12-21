import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FieldChangeEntry } from '../domain/submissionComparisonEngine.ts';
import { RevisionDiffEntry } from '../ui/editor/check/RevisionDiffEntry.tsx';

function makeEntry(overrides: Partial<FieldChangeEntry> = {}): FieldChangeEntry {
  return {
    section: 'pom_values',
    entityType: 'pom',
    entityId: 'pom-1',
    entityCode: 'A1',
    entityLabel: 'Chest width',
    fieldPath: 'baseSizeValue',
    changeKind: 'modified',
    previousValue: 54,
    currentValue: 56,
    previousUnit: 'cm',
    currentUnit: 'cm',
    ...overrides,
  };
}

test('RevisionDiffEntry renders semantic dl/dt/dd with del and ins for modified entries in both layouts', () => {
  for (const layout of ['detailed', 'compact'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(RevisionDiffEntry, {
        entry: makeEntry({ unitMismatchWarning: 'Unit changed from cm to in' }),
        layout,
        fromLabel: 'Before (Rev #1)',
        toLabel: 'After (Working draft)',
      }),
    );

    assert.match(html, /<dl\b/, `${layout}: expected <dl>`);
    assert.match(html, /<dt\b[^>]*>Before \(Rev #1\)<\/dt>/, `${layout}: expected before <dt>`);
    assert.match(html, /<dt\b[^>]*>After \(Working draft\)<\/dt>/, `${layout}: expected after <dt>`);
    assert.match(html, /<dd\b[^>]*><del\b[^>]*>54 cm<\/del><\/dd>/, `${layout}: expected <del> for previous value`);
    assert.match(html, /<dd\b[^>]*><ins\b[^>]*>56 cm<\/ins><\/dd>/, `${layout}: expected <ins> for current value`);
    assert.match(html, /Unit changed/, `${layout}: expected unit mismatch chip`);
    assert.doesNotMatch(html, /<span[^>]*line-through/, `${layout}: must not use CSS-only line-through span`);
  }
});

test('RevisionDiffEntry wraps only added values in ins and only removed values in del', () => {
  const addedHtml = renderToStaticMarkup(
    React.createElement(RevisionDiffEntry, {
      entry: makeEntry({
        changeKind: 'added',
        previousValue: null,
        currentValue: 56,
        previousUnit: undefined,
        currentUnit: 'cm',
      }),
      layout: 'compact',
    }),
  );
  assert.match(addedHtml, /<dt\b[^>]*>Before<\/dt>/);
  assert.match(addedHtml, /<dt\b[^>]*>After<\/dt>/);
  assert.doesNotMatch(addedHtml, /<del\b/, 'added entry should not wrap Missing in <del>');
  assert.match(addedHtml, /<dd\b[^>]*>Missing<\/dd>/);
  assert.match(addedHtml, /<dd\b[^>]*><ins\b[^>]*>56 cm<\/ins><\/dd>/);

  const removedHtml = renderToStaticMarkup(
    React.createElement(RevisionDiffEntry, {
      entry: makeEntry({
        changeKind: 'removed',
        previousValue: 54,
        currentValue: null,
        previousUnit: 'cm',
        currentUnit: undefined,
      }),
      layout: 'detailed',
    }),
  );
  assert.match(removedHtml, /<dd\b[^>]*><del\b[^>]*>54 cm<\/del><\/dd>/);
  assert.doesNotMatch(removedHtml, /<ins\b/, 'removed entry should not wrap Removed in <ins>');
  assert.match(removedHtml, /<dd\b[^>]*>Removed<\/dd>/);
});

test('CompareVersionsPanel, CheckAndSendPage, and PdfSettingsPanel share RevisionDiffEntry and use valid headings', () => {
  const compareSource = fs.readFileSync(path.resolve('src/ui/editor/check/CompareVersionsPanel.tsx'), 'utf8');
  const checkSendSource = fs.readFileSync(path.resolve('src/ui/editor/check/CheckAndSendPage.tsx'), 'utf8');
  const pdfSettingsSource = fs.readFileSync(path.resolve('src/ui/editor/check/PdfSettingsPanel.tsx'), 'utf8');

  assert.match(compareSource, /<RevisionDiffEntry\b/);
  assert.match(checkSendSource, /<RevisionDiffEntry\b/);
  assert.doesNotMatch(compareSource, /line-through/);
  assert.doesNotMatch(checkSendSource, /line-through/);

  assert.match(checkSendSource, /<h3[^>]*>\{CHECK_SEND\.restorePreviewHeading\}<\/h3>/);
  assert.doesNotMatch(pdfSettingsSource, /<h4\b/, 'PdfSettingsPanel must not skip h3 heading levels');
});
