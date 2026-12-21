import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SHARED_STEPS } from '../domain/stepNames.ts';
import { fleschKincaidGrade } from '../ui/copy/readingLevel.ts';
import {
  buildDiagnosticSummary,
  filterHelpGuides,
  filterShortcutGroups,
  getShortcutGroups,
  HELP_COPY,
  HELP_GUIDES,
  isEditableTarget,
  isMacPlatform,
  shouldIgnoreHelpHotkey,
} from '../ui/shell/helpContent.ts';
import { SupportFallback } from '../ui/shell/SupportFallback.tsx';
import {
  copyTextToClipboard,
  DEFAULT_SUPPORT_EMAIL,
  DEFAULT_SUPPORT_URL,
  getSupportEmail,
  getSupportUrl,
} from '../ui/shell/supportLink.ts';

test('HELP_GUIDES covers all seven SHARED_STEPS plus account and sharing topics', () => {
  const titles = new Set(HELP_GUIDES.map((guide) => guide.title));
  for (const step of SHARED_STEPS) {
    assert.ok(titles.has(step.name), `missing workflow guide for step "${step.name}"`);
  }
  assert.ok(
    HELP_GUIDES.some((guide) => guide.id === 'sharing-review'),
    'includes sharing and review guide',
  );
  assert.ok(
    HELP_GUIDES.some((guide) => guide.id === 'account-access'),
    'includes account and access guide',
  );
});

test('HELP_GUIDES and HELP_COPY use plain British English at grade 6 or lower', () => {
  const helpSentences: string[] = [
    ...HELP_GUIDES.flatMap((guide) => [guide.summary, ...guide.tips]),
    HELP_COPY.noGuidesMatch,
    HELP_COPY.noShortcutsMatch,
    HELP_COPY.supportIntro,
    HELP_COPY.diagnosticsIntro,
    HELP_COPY.manualCopyHint,
  ];

  for (const sentence of helpSentences) {
    const grade = fleschKincaidGrade(sentence);
    assert.ok(grade <= 6, `grade ${grade.toFixed(1)} exceeds 6.0 — "${sentence}"`);
  }

  const allCopy = JSON.stringify({ HELP_GUIDES, HELP_COPY });
  for (const american of [/\bcolor/i, /\bcenter/i, /\bgray\b/i, /\bmeter\b/i, /\bfiber/i]) {
    assert.doesNotMatch(allCopy, american);
  }
});

test('filterHelpGuides filters workflow guides by step name, keywords, and body text', () => {
  assert.equal(filterHelpGuides('').length, HELP_GUIDES.length);
  assert.equal(filterHelpGuides('   ').length, HELP_GUIDES.length);

  const gradingMatches = filterHelpGuides('grading');
  assert.ok(gradingMatches.some((guide) => guide.id === 'step-measurements'));

  const bomMatches = filterHelpGuides('lab dips');
  assert.ok(bomMatches.some((guide) => guide.id === 'step-materials'));

  const multiTerm = filterHelpGuides('password support');
  assert.ok(multiTerm.some((guide) => guide.id === 'account-access'));

  assert.equal(filterHelpGuides('nonexistent-xyz-topic').length, 0);
});

test('getShortcutGroups documents all workspace, costing, and measurement bindings with platform-aware modifiers', () => {
  const macGroups = getShortcutGroups(true);
  const winGroups = getShortcutGroups(false);

  const macItems = macGroups.flatMap((group) => group.items);
  const winItems = winGroups.flatMap((group) => group.items);

  const macSave = macItems.find((item) => item.id === 'save-pack');
  const winSave = winItems.find((item) => item.id === 'save-pack');
  assert.deepEqual(macSave?.chords, [['Cmd', 'S']]);
  assert.deepEqual(winSave?.chords, [['Ctrl', 'S']]);

  const macUndo = macItems.find((item) => item.id === 'undo');
  const macRedo = macItems.find((item) => item.id === 'redo');
  const winRedo = winItems.find((item) => item.id === 'redo');
  assert.match(macUndo?.label ?? '', /outside text fields/i);
  assert.match(macRedo?.label ?? '', /outside text fields/i);
  assert.deepEqual(macRedo?.chords, [['Cmd', 'Shift', 'Z']]);
  assert.deepEqual(winRedo?.chords, [
    ['Ctrl', 'Shift', 'Z'],
    ['Ctrl', 'Y'],
  ]);

  for (const requiredId of [
    'save-pack',
    'save-costing',
    'undo',
    'redo',
    'open-shortcuts',
    'fill-down',
    'move-cells',
    'row-start-end',
    'edit-cell',
    'clear-cell',
    'cancel-edit',
    'paste-spreadsheet',
  ]) {
    assert.ok(
      macItems.some((item) => item.id === requiredId),
      `missing shortcut entry "${requiredId}"`,
    );
  }

  assert.equal(isMacPlatform('MacIntel'), true);
  assert.equal(isMacPlatform('Win32'), false);
  assert.equal(isMacPlatform('Linux x86_64'), false);

  const filtered = filterShortcutGroups('fill down', macGroups);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].items[0].id, 'fill-down');
  assert.equal(filterShortcutGroups('zzzz-no-match', macGroups).length, 0);
});

test('shouldIgnoreHelpHotkey suppresses ? inside inputs, contenteditable, dialogs, and with modifiers', () => {
  const nonEditableTarget = {
    tagName: 'DIV',
    isContentEditable: false,
    getAttribute: () => null,
    closest: () => null,
  };

  assert.equal(shouldIgnoreHelpHotkey({ key: '?', target: nonEditableTarget }), false);
  assert.equal(shouldIgnoreHelpHotkey({ key: '/', target: nonEditableTarget }), true);
  assert.equal(shouldIgnoreHelpHotkey({ key: '?', ctrlKey: true, target: nonEditableTarget }), true);
  assert.equal(shouldIgnoreHelpHotkey({ key: '?', metaKey: true, target: nonEditableTarget }), true);
  assert.equal(shouldIgnoreHelpHotkey({ key: '?', altKey: true, target: nonEditableTarget }), true);
  assert.equal(shouldIgnoreHelpHotkey({ key: '?', defaultPrevented: true, target: nonEditableTarget }), true);
  assert.equal(shouldIgnoreHelpHotkey({ key: '?', target: nonEditableTarget }, { hasOpenDialog: true }), true);

  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
    assert.equal(
      shouldIgnoreHelpHotkey({ key: '?', target: { ...nonEditableTarget, tagName } }),
      true,
      `should ignore ? in <${tagName.toLowerCase()}>`,
    );
  }

  assert.equal(shouldIgnoreHelpHotkey({ key: '?', target: { ...nonEditableTarget, isContentEditable: true } }), true);
  assert.equal(
    shouldIgnoreHelpHotkey({
      key: '?',
      target: { ...nonEditableTarget, getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null) },
    }),
    true,
  );
  assert.equal(
    shouldIgnoreHelpHotkey({
      key: '?',
      target: { ...nonEditableTarget, closest: (selector: string) => (selector.includes('dialog') ? {} : null) },
    }),
    true,
  );
  assert.equal(
    shouldIgnoreHelpHotkey({
      key: '?',
      target: { ...nonEditableTarget, tagName: 'INPUT', type: 'checkbox' },
    }),
    false,
  );
});

test('isEditableTarget detects editable form fields and contenteditable while excluding non-text inputs', () => {
  const baseTarget = {
    tagName: 'DIV',
    isContentEditable: false,
    getAttribute: () => null as string | null,
    closest: () => null as unknown,
  };

  assert.equal(isEditableTarget(null), false);
  assert.equal(isEditableTarget(undefined), false);
  assert.equal(isEditableTarget(baseTarget), false);
  assert.equal(isEditableTarget({ ...baseTarget, tagName: 'BUTTON' }), false);

  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
    assert.equal(isEditableTarget({ ...baseTarget, tagName }), true, `expected ${tagName} to be editable`);
  }
  for (const type of ['text', 'search', 'number', 'email', 'password', 'url']) {
    assert.equal(
      isEditableTarget({ ...baseTarget, tagName: 'INPUT', type }),
      true,
      `expected <input type="${type}"> to be editable`,
    );
  }
  assert.equal(
    isEditableTarget({
      ...baseTarget,
      tagName: 'INPUT',
      getAttribute: (name: string) => (name === 'type' ? 'search' : null),
    }),
    true,
  );

  for (const type of ['checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image']) {
    assert.equal(
      isEditableTarget({ ...baseTarget, tagName: 'INPUT', type }),
      false,
      `expected <input type="${type}"> to allow non-text shortcuts`,
    );
  }

  assert.equal(isEditableTarget({ ...baseTarget, isContentEditable: true }), true);
  assert.equal(
    isEditableTarget({
      ...baseTarget,
      getAttribute: (name: string) => (name === 'contenteditable' ? '' : null),
    }),
    true,
  );
  assert.equal(
    isEditableTarget({
      ...baseTarget,
      getAttribute: (name: string) => (name === 'contenteditable' ? 'true' : null),
    }),
    true,
  );
  assert.equal(
    isEditableTarget({
      ...baseTarget,
      getAttribute: (name: string) => (name === 'contenteditable' ? 'plaintext-only' : null),
    }),
    true,
  );
  assert.equal(
    isEditableTarget({
      ...baseTarget,
      getAttribute: (name: string) => (name === 'contenteditable' ? 'false' : null),
      closest: () => ({}),
    }),
    false,
  );
  assert.equal(
    isEditableTarget({
      ...baseTarget,
      closest: (selector: string) => (selector.includes('contenteditable') ? {} : null),
    }),
    true,
  );
});

test('getSupportEmail extracts display email from mailto URLs and returns null for https portals', () => {
  assert.equal(getSupportEmail(''), DEFAULT_SUPPORT_EMAIL);
  assert.equal(getSupportEmail(DEFAULT_SUPPORT_URL), DEFAULT_SUPPORT_EMAIL);
  assert.equal(getSupportEmail('mailto:help%2Bstudio@example.com?subject=Hi'), 'help+studio@example.com');
  assert.equal(getSupportEmail('https://help.runapparel.com/hc'), null);
  assert.equal(getSupportUrl('https://help.runapparel.com/hc'), 'https://help.runapparel.com/hc');
});

test('copyTextToClipboard returns true on success and false cleanly when blocked or unavailable', async () => {
  let written = '';
  const ok = await copyTextToClipboard('support@runapparel.com', {
    writeText: async (text) => {
      written = text;
    },
  });
  assert.equal(ok, true);
  assert.equal(written, 'support@runapparel.com');

  const blocked = await copyTextToClipboard('support@runapparel.com', {
    writeText: async () => {
      throw new Error('Clipboard permission denied');
    },
  });
  assert.equal(blocked, false);

  const missing = await copyTextToClipboard('support@runapparel.com', undefined);
  assert.equal(missing, false);
});

test('buildDiagnosticSummary formats safe non-sensitive context and SupportFallback renders copy + link controls', () => {
  const summary = buildDiagnosticSummary({
    activeView: 'the tech pack editor',
    pathname: '/?view=specification',
    theme: 'dark',
    platform: 'MacIntel',
    timestamp: '2026-12-20T10:00:00.000Z',
  });
  assert.match(summary, /View: the tech pack editor/);
  assert.match(summary, /Theme: dark/);
  assert.match(summary, /Platform: MacIntel/);

  const mailtoHtml = renderToStaticMarkup(React.createElement(SupportFallback, { configuredUrl: DEFAULT_SUPPORT_URL }));
  assert.match(mailtoHtml, /Copy email/);
  assert.match(mailtoHtml, /support@runapparel\.com/);
  assert.match(mailtoHtml, /mailto:support@runapparel\.com/);

  const portalHtml = renderToStaticMarkup(
    React.createElement(SupportFallback, { configuredUrl: 'https://help.runapparel.com/hc' }),
  );
  assert.doesNotMatch(portalHtml, /Copy email/);
  assert.match(portalHtml, /Open support portal/);
  assert.match(portalHtml, /https:\/\/help\.runapparel\.com\/hc/);
});
