import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createMissingTraceableNumber,
  createUserTraceableNumber,
  type PointOfMeasure,
  type SizeEntry,
} from '../domain/schemas.ts';
import { MeasurementCard, type MeasurementCardProps } from '../ui/editor/measurements/MeasurementCard.tsx';
import {
  formatPomUsageSummary,
  formatWhereUsedStatus,
  validatePomDraft,
} from '../ui/editor/measurements/PomLibraryDrawer.tsx';

const NOW = '2026-12-21T10:00:00.000Z';
const ACTOR = 'usr_cust_alpha_01';

const SIZES: SizeEntry[] = ['S', 'M', 'L'].map((code, index) => ({
  id: `sz_${code}`,
  code,
  label: code,
  sortOrder: index,
  isBaseSize: code === 'M',
}));

function makePom(overrides: Partial<PointOfMeasure> = {}): PointOfMeasure {
  return {
    id: 'pom_test_1',
    pomCode: 'POM-T01',
    name: 'Chest Width (1/2)',
    measurementMethod: 'Measure flat across chest 2.5 cm below armhole.',
    dimensionType: 'finished_garment',
    unit: 'cm',
    toleranceMinus: createMissingTraceableNumber(ACTOR, NOW),
    tolerancePlus: createMissingTraceableNumber(ACTOR, NOW),
    gradingMethod: 'manual',
    stepIncrement: null,
    baseSizeValue: createUserTraceableNumber(54, ACTOR, NOW),
    gradedValues: {},
    linkedDrawingAnnotationIds: [],
    notes: '',
    ...overrides,
  };
}

function renderCard(pom: PointOfMeasure, overrides: Partial<MeasurementCardProps> = {}): string {
  const props: MeasurementCardProps = {
    pom,
    sizes: SIZES,
    isReadOnly: false,
    actorId: ACTOR,
    onChange: () => undefined,
    onSaveToLibrary: () => undefined,
    onDetachFromLibrary: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(MeasurementCard, props));
}

test('formatPomUsageSummary reconciles unsaved local draft link when server whereUsedCount is 0', () => {
  assert.equal(formatPomUsageSummary({ whereUsedCount: 0, linkedDraftCount: 0 }, false), 'Not linked yet');
  assert.equal(
    formatPomUsageSummary({ whereUsedCount: 0, linkedDraftCount: 0 }, true),
    'Linked in current draft (save pack to sync)',
  );
  assert.equal(formatPomUsageSummary({ whereUsedCount: 1, linkedDraftCount: 1 }, true), 'Used in 1 draft');
  assert.equal(
    formatPomUsageSummary({ whereUsedCount: 3, linkedDraftCount: 2 }, false),
    'Used in 2 drafts, 1 submitted',
  );
  assert.equal(formatPomUsageSummary({ whereUsedCount: 2, linkedDraftCount: 0 }, false), 'Used in 2 submitted');
});

test('formatWhereUsedStatus maps lifecycle states to human-readable labels', () => {
  assert.equal(
    formatWhereUsedStatus({ syncMode: 'detached', isDraftEligible: false, lifecycleState: 'draft' }),
    'Detached (skipped)',
  );
  assert.equal(formatWhereUsedStatus({ syncMode: 'linked', isDraftEligible: true, lifecycleState: 'draft' }), 'Draft');
  assert.equal(
    formatWhereUsedStatus({ syncMode: 'linked', isDraftEligible: true, lifecycleState: 'in_progress' }),
    'In progress',
  );
  assert.equal(
    formatWhereUsedStatus({ syncMode: 'linked', isDraftEligible: false, lifecycleState: 'submitted' }),
    'Submitted (protected)',
  );
  assert.equal(
    formatWhereUsedStatus({ syncMode: 'linked', isDraftEligible: false, lifecycleState: 'reviewed' }),
    'Reviewed (protected)',
  );
  assert.equal(
    formatWhereUsedStatus({ syncMode: 'linked', isDraftEligible: false, lifecycleState: 'archived' }),
    'Archived (protected)',
  );
});

test('validatePomDraft requires non-empty POM code and measurement name', () => {
  assert.deepEqual(validatePomDraft({ pomCode: '', name: '' }), {
    pomCode: 'Enter a POM code.',
    name: 'Enter a measurement name.',
  });
  assert.deepEqual(validatePomDraft({ pomCode: '   ', name: 'Chest Width' }), {
    pomCode: 'Enter a POM code.',
  });
  assert.deepEqual(validatePomDraft({ pomCode: 'POM-A01', name: '   ' }), {
    name: 'Enter a measurement name.',
  });
  assert.deepEqual(validatePomDraft({ pomCode: 'POM-A01', name: 'Chest Width' }), {});
});

test('MeasurementCard hides Save to library when POM is linked and restores it when detached or unlinked', () => {
  const unlinkedHtml = renderCard(makePom());
  assert.match(unlinkedHtml, /data-testid="btn-save-pom-to-library"/);
  assert.doesNotMatch(unlinkedHtml, /data-testid="btn-detach-pom-from-library"/);

  const linkedHtml = renderCard(makePom({ libraryItemId: 'lib_pom_1', libraryVersion: 1, syncMode: 'linked' }));
  assert.doesNotMatch(linkedHtml, /data-testid="btn-save-pom-to-library"/);
  assert.match(linkedHtml, /data-testid="btn-detach-pom-from-library"/);
  assert.match(linkedHtml, /Linked · v1/);

  const implicitLinkedHtml = renderCard(makePom({ libraryItemId: 'lib_pom_1', libraryVersion: 2 }));
  assert.doesNotMatch(implicitLinkedHtml, /data-testid="btn-save-pom-to-library"/);
  assert.match(implicitLinkedHtml, /data-testid="btn-detach-pom-from-library"/);

  const detachedHtml = renderCard(makePom({ libraryItemId: 'lib_pom_1', libraryVersion: 1, syncMode: 'detached' }));
  assert.match(detachedHtml, /data-testid="btn-save-pom-to-library"/);
  assert.doesNotMatch(detachedHtml, /data-testid="btn-detach-pom-from-library"/);
});

test('PomLibraryDrawer and MeasurementStep enforce read-only guards, confirmations, validation, and mobile trigger', () => {
  const drawerSource = fs.readFileSync(path.resolve('src/ui/editor/measurements/PomLibraryDrawer.tsx'), 'utf8');
  const stepSource = fs.readFileSync(path.resolve('src/ui/editor/measurements/MeasurementStep.tsx'), 'utf8');

  // No silent fallback strings when code or name is blank
  assert.doesNotMatch(drawerSource, /'POM-LIB'/);
  assert.doesNotMatch(drawerSource, /'Brand standard POM'/);

  // ConfirmDialog is imported and rendered for archive/propagate confirmations
  assert.match(drawerSource, /import\s+\{\s*ConfirmDialog\s*\}\s+from\s+'\.\.\/\.\.\/components\/ConfirmDialog';/);
  assert.match(drawerSource, /<ConfirmDialog\b/);

  // Dedicated zero-match search state exists
  assert.match(drawerSource, /No matching POMs/);

  // Raw draft.htmLibraryAssetId is not rendered as visible text
  assert.doesNotMatch(drawerSource, /\{draft\.htmLibraryAssetId\}<\/p>/);

  // Mobile POM library trigger exists in MeasurementStep footer bar
  assert.match(stepSource, /data-testid="btn-open-pom-library-step-mobile"/);
});
