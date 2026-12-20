import assert from 'node:assert/strict';
import test from 'node:test';

// The view choice lives in the browser's local storage. Node has no `window`,
// so each test gets a small in-memory one.
function useMemoryStorage(): Map<string, string> {
  const items = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, String(value)),
      removeItem: (key: string) => void items.delete(key),
      get length() {
        return items.size;
      },
      key: (index: number) => [...items.keys()][index] ?? null,
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  return items;
}

const { readEditorView, writeEditorView, readMeasurementLayout, writeMeasurementLayout } = await import(
  '../ui/editor/viewPreference.ts'
);
const { parseMeasureInput } = await import('../ui/components/measureInput.ts');
const { fleschKincaidGrade, countSyllables } = await import('../ui/copy/readingLevel.ts');
const { TERMS, HELP, termLabel } = await import('../ui/copy/terms.ts');

test('the reading level matches the worked example in Kincaid (1975), via Wikipedia', () => {
  const sentence = 'The Australian platypus is seemingly a hybrid of a mammal and reptilian creature.';
  const words = sentence.match(/[A-Za-z]+/g) ?? [];
  assert.equal(words.length, 13);
  assert.equal(
    words.reduce((sum, word) => sum + countSyllables(word), 0),
    24,
  );
  assert.equal(Math.round(fleschKincaidGrade(sentence) * 10) / 10, 11.3);
});

test('every help text reads at grade 6 or lower', () => {
  for (const [field, text] of Object.entries(HELP)) {
    assert.ok(fleschKincaidGrade(text) <= 6, `${field}: grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
  }
});

test('no sentence in the word list or help reads above grade 9', () => {
  // The formula is made for sentences: one word like "Measurements" scores 32
  // on syllables alone. Labels under 5 words are held by the plain-word rule.
  const strings = [
    ...(Object.values(TERMS) as { plain: string; trade?: string }[]).flatMap((term) => [term.plain, term.trade ?? '']),
    ...Object.values(HELP),
  ].filter((text) => text.split(/\s+/).filter(Boolean).length >= 5);
  assert.ok(strings.length >= Object.keys(HELP).length, 'every help text is a sentence');
  for (const text of strings)
    assert.ok(fleschKincaidGrade(text) <= 9, `grade ${fleschKincaidGrade(text).toFixed(1)}: "${text}"`);
});

test('British spelling in the word list and help', () => {
  const all = JSON.stringify({ TERMS, HELP });
  for (const american of [/\bcolor/i, /\bcenter/i, /\bgray\b/i, /\bmeter\b/i, /\bfiber/i]) {
    assert.doesNotMatch(all, american);
  }
});

test('the plain word comes first and the trade word follows', () => {
  assert.equal(termLabel('measurements'), 'Measurements (POM)');
  assert.equal(termLabel('allowedDifference'), 'Allowed difference (tolerance)');
  assert.equal(termLabel('needed'), 'Needed');
});

test('a measurement box reads 52.5 and 52,5 the same way', () => {
  assert.deepEqual(parseMeasureInput('52.5'), { value: 52.5 });
  assert.deepEqual(parseMeasureInput('52,5'), { value: 52.5 });
  assert.deepEqual(parseMeasureInput(' 52.50 '), { value: 52.5 });
  assert.deepEqual(parseMeasureInput('٥٢٫٥'), { value: 52.5 });
});

test('an empty measurement box means no value', () => {
  assert.deepEqual(parseMeasureInput(''), { value: null });
  assert.deepEqual(parseMeasureInput('   '), { value: null });
});

test('a measurement box asks instead of guessing, and refuses words', () => {
  assert.ok('error' in parseMeasureInput('1,250'));
  assert.ok('error' in parseMeasureInput('abc'));
});

test('a negative number needs permission', () => {
  assert.ok('error' in parseMeasureInput('-1'));
  assert.deepEqual(parseMeasureInput('-1', true), { value: -1 });
  assert.deepEqual(parseMeasureInput('−0.5', true), { value: -0.5 });
});
const { saveWorkspacePreferences } = await import('../services/draftRecoveryService.ts');

test('readEditorView falls back to the pack’s old setting', () => {
  useMemoryStorage();
  assert.equal(readEditorView('u1', 'professional'), 'expert');
  assert.equal(readEditorView('u1', 'guided'), 'simple');
  assert.equal(readEditorView('u1'), 'simple');
});

test('writeEditorView keeps one choice per person', () => {
  useMemoryStorage();
  writeEditorView('u1', 'expert');
  assert.equal(readEditorView('u1'), 'expert');
  assert.equal(readEditorView('u2'), 'simple');
  // A person's own choice beats the pack's old setting.
  assert.equal(readEditorView('u1', 'guided'), 'expert');
});

test('other layout settings keep the view choice', () => {
  useMemoryStorage();
  writeEditorView('u1', 'expert');
  saveWorkspacePreferences({ tableDensity: 'comfortable' });
  assert.equal(readEditorView('u1'), 'expert');
});

test('a damaged stored value falls back to simple', () => {
  const items = useMemoryStorage();
  items.set('run_tp_workspace_prefs_v1', JSON.stringify({ editorViewByUser: { u1: 'banana' } }));
  assert.equal(readEditorView('u1'), 'simple');
  items.set('run_tp_workspace_prefs_v1', '{not json');
  assert.equal(readEditorView('u1'), 'simple');
});

test('readMeasurementLayout seeds from legacy editorViewByUser and project editingMode', () => {
  const items = useMemoryStorage();
  assert.equal(readMeasurementLayout('u1', 'professional'), 'table');
  assert.equal(readMeasurementLayout('u1', 'guided'), 'cards');
  assert.equal(readMeasurementLayout('u1'), 'cards');

  // Existing table users stored in legacy editorViewByUser keep their preference.
  items.set('run_tp_workspace_prefs_v1', JSON.stringify({ editorViewByUser: { u1: 'expert', u2: 'simple' } }));
  assert.equal(readMeasurementLayout('u1', 'guided'), 'table');
  assert.equal(readMeasurementLayout('u2', 'professional'), 'cards');
});

test('writeMeasurementLayout persists independently from editorViewByUser and survives other pref saves', () => {
  const items = useMemoryStorage();
  items.set('run_tp_workspace_prefs_v1', JSON.stringify({ editorViewByUser: { u1: 'simple' } }));

  writeMeasurementLayout('u1', 'table');
  assert.equal(readMeasurementLayout('u1'), 'table');
  assert.equal(readMeasurementLayout('u1', 'guided'), 'table');
  assert.equal(readMeasurementLayout('u2'), 'cards');
  // Legacy editorViewByUser is not mutated when Step 2 layout changes.
  assert.equal(readEditorView('u1'), 'simple');

  saveWorkspacePreferences({ tableDensity: 'comfortable' });
  assert.equal(readMeasurementLayout('u1'), 'table');

  // Damaged measurementLayoutByUser falls back to legacy editorViewByUser or cards.
  items.set(
    'run_tp_workspace_prefs_v1',
    JSON.stringify({ measurementLayoutByUser: { u1: 'grid' }, editorViewByUser: { u1: 'expert' } }),
  );
  assert.equal(readMeasurementLayout('u1'), 'table');
  items.set('run_tp_workspace_prefs_v1', JSON.stringify({ measurementLayoutByUser: { u1: 'grid' } }));
  assert.equal(readMeasurementLayout('u1'), 'cards');
});

test('Final Gate: theme preference defaults to system, saves valid choices, and ignores damaged values', async () => {
  const items = useMemoryStorage();
  const dataset: Record<string, string | undefined> = {};
  let dispatched = 0;
  (globalThis as { window?: unknown }).window = {
    ...(globalThis as unknown as { window?: Record<string, unknown> }).window,
    dispatchEvent: () => {
      dispatched += 1;
      return true;
    },
  };
  (globalThis as { document?: unknown }).document = {
    documentElement: { dataset },
  };

  const { THEME_STORAGE_KEY, applyThemeChoice, parseThemeChoice, readThemeChoice } = await import(
    '../ui/theme/themePreference.ts'
  );

  assert.equal(readThemeChoice(), 'system');
  assert.equal(parseThemeChoice('dark'), 'dark');
  assert.equal(parseThemeChoice('light'), 'light');
  assert.equal(parseThemeChoice('high-contrast'), 'high-contrast');
  assert.equal(parseThemeChoice('neon'), 'system');
  assert.equal(parseThemeChoice(null), 'system');

  applyThemeChoice('dark');
  assert.equal(items.get(THEME_STORAGE_KEY), 'dark');
  assert.equal(dataset.theme, 'dark');
  assert.equal(readThemeChoice(), 'dark');
  assert.equal(dispatched, 1);

  applyThemeChoice('high-contrast');
  assert.equal(items.get(THEME_STORAGE_KEY), 'high-contrast');
  assert.equal(dataset.theme, 'high-contrast');
  assert.equal(readThemeChoice(), 'high-contrast');

  applyThemeChoice('system');
  assert.equal(items.has(THEME_STORAGE_KEY), false);
  assert.equal('theme' in dataset, false);
  assert.equal(readThemeChoice(), 'system');

  items.set(THEME_STORAGE_KEY, 'not-a-theme');
  assert.equal(readThemeChoice(), 'system');
});

test('Final Gate: THEME copy is British, grade 6 or lower, and index.html no longer hardcodes light mode', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { THEME } = await import('../ui/copy/terms.ts');

  assert.ok(
    fleschKincaidGrade(THEME.help) <= 6,
    `THEME.help grade ${fleschKincaidGrade(THEME.help).toFixed(1)} — "${THEME.help}"`,
  );
  const allThemeCopy = JSON.stringify(THEME);
  for (const american of [/\bcolor/i, /\bcenter/i, /\bgray\b/i, /\bmeter\b/i, /\bfiber/i]) {
    assert.doesNotMatch(allThemeCopy, american);
  }

  const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
  assert.doesNotMatch(indexHtml, /<html[^>]*data-theme=/, 'index.html must not lock data-theme on <html>');
  assert.match(indexHtml, /run_techpack_theme/, 'index.html startup script restores saved theme before first paint');
});

test('TEMPLATE_LIBRARY copy is British, help texts are grade 6 or lower, and all sentences are grade 9 or lower', async () => {
  const { TEMPLATE_LIBRARY } = await import('../ui/copy/terms.ts');
  const helpStrings = [
    TEMPLATE_LIBRARY.subtitle,
    TEMPLATE_LIBRARY.emptyHelp,
    TEMPLATE_LIBRARY.partsHelp,
    TEMPLATE_LIBRARY.fixedParts,
    TEMPLATE_LIBRARY.partConflictHelp,
    TEMPLATE_LIBRARY.drawingDetailsHint,
    TEMPLATE_LIBRARY.measurementsHelp,
    TEMPLATE_LIBRARY.materialsHelp,
    TEMPLATE_LIBRARY.includedStepsHelp,
    TEMPLATE_LIBRARY.fillNextHelp,
  ];
  for (const text of helpStrings) {
    assert.ok(fleschKincaidGrade(text) <= 6, `help grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
  }

  const allSentences: string[] = [
    ...helpStrings,
    ...TEMPLATE_LIBRARY.fillNextItems,
    TEMPLATE_LIBRARY.emptyMessage,
    TEMPLATE_LIBRARY.partConflictTitle,
    TEMPLATE_LIBRARY.partClash('Short sleeve', 'Long sleeve'),
    TEMPLATE_LIBRARY.partNeeds('Hood', 'Neck seam'),
    TEMPLATE_LIBRARY.partOtherType('Hood'),
  ].filter((text) => text.split(/\s+/).filter(Boolean).length >= 5);

  for (const text of allSentences) {
    assert.ok(fleschKincaidGrade(text) <= 9, `sentence grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
  }

  const collectStrings = (value: unknown): string[] => {
    if (typeof value === 'string') return [value];
    if (Array.isArray(value)) return value.flatMap(collectStrings);
    if (value && typeof value === 'object') return Object.values(value).flatMap(collectStrings);
    return [];
  };
  const allCopy = collectStrings(TEMPLATE_LIBRARY).join(' ');
  for (const american of [/\bcolor/i, /\bcenter/i, /\bgray\b/i, /\bmeter\b/i, /\bfiber/i]) {
    assert.doesNotMatch(allCopy, american);
  }
});
