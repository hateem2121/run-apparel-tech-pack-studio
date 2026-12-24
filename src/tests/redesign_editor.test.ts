import assert from 'node:assert/strict';
import test from 'node:test';
import { PDF_SECTION_CATALOG, PdfSectionIdSchema } from '../domain/pdfPublishingSchemas.ts';
import { pdfSectionStepName } from '../domain/stepNames.ts';
import { FeedbackSectionSchema } from '../domain/submissionWorkflowSchemas.ts';
import { must } from './testHelpers.ts';

// Plan 3: the editor's other steps. One list of seven names that every screen
// reads (programme rule "one name per place"), and each step's own words held
// to grade 6. The PDF's visible contents join the names test in Plan 4
// (Hateem, 4 Dec 2026); here every PDF section is mapped to a step.
const { STEPS, WHOLE_PACK } = await import('../ui/copy/terms.ts');
const { fleschKincaidGrade } = await import('../ui/copy/readingLevel.ts');
const steps = await import('../ui/editor/steps.ts');
const { FEEDBACK_SECTION_GROUPS } = await import('../ui/review/reviewHelpers.ts');
const { COMPARISON_SECTION_GROUPS } = await import('../ui/editor/check/compareHelpers.ts');

const NAMES = STEPS.map((step) => step.name);

test('the seven steps have the names Hateem chose, in the engine order', () => {
  assert.deepEqual(NAMES, [
    'Style and sizes',
    'Measurements (POM)',
    'Materials (BOM) and colours',
    'Sewing, artwork and labels',
    'Drawings',
    'Markets and rules',
    'Samples and fit',
  ]);
  assert.deepEqual(
    STEPS.map((step) => step.key),
    steps.STEP_ORDER,
  );
});

test('the line under each step name reads at grade 6 or lower', () => {
  for (const step of STEPS) {
    const grade = fleschKincaidGrade(step.line);
    assert.ok(grade <= 6, `${step.name}: grade ${grade.toFixed(1)} — "${step.line}"`);
  }
});

test('every PDF section and review section belongs to one step or to the whole pack', () => {
  assert.deepEqual(Object.keys(steps.STEP_OF_PDF_SECTION).sort(), [...PdfSectionIdSchema.options].sort());
  assert.deepEqual(Object.keys(steps.STEP_OF_FEEDBACK_SECTION).sort(), [...FeedbackSectionSchema.options].sort());
  const allowed = new Set<string>([...steps.STEP_ORDER, 'whole_pack']);
  for (const map of [
    steps.STEP_OF_PDF_SECTION,
    steps.STEP_OF_FEEDBACK_SECTION,
    steps.STEP_OF_VALIDATION_SECTION,
    steps.STEP_OF_CHANGE_SECTION,
  ]) {
    for (const [section, step] of Object.entries(map)) assert.ok(allowed.has(step), `${section} → ${step}`);
  }
  // A check, a change between versions and a feedback note always sit in a step a person can open.
  for (const step of Object.values(steps.STEP_OF_VALIDATION_SECTION)) assert.notEqual(step, 'whole_pack');
  for (const step of Object.values(steps.STEP_OF_CHANGE_SECTION)) assert.notEqual(step, 'whole_pack');
});

for (const [screen, groups] of [
  ['the review workspace', FEEDBACK_SECTION_GROUPS],
  ['comparing two versions', COMPARISON_SECTION_GROUPS],
  [
    'the PDF contents',
    steps.groupByStep(
      Object.fromEntries(PDF_SECTION_CATALOG.map((meta) => [meta.id, meta.title])) as Record<
        (typeof PDF_SECTION_CATALOG)[number]['id'],
        string
      >,
      steps.STEP_OF_PDF_SECTION,
    ),
  ],
] as const) {
  test(`${screen} groups its sections under the seven names, in order`, () => {
    const names = groups.map((group) => group.name);
    const order = [...NAMES, WHOLE_PACK];
    for (const name of names) assert.ok(order.includes(name), `"${name}" is not a step name`);
    assert.deepEqual(
      names,
      [...names].sort((a, b) => order.indexOf(a) - order.indexOf(b)),
      'groups out of step order',
    );
    assert.equal(new Set(names).size, names.length, 'a step appears twice');
    const values = groups.flatMap((group) => group.items.map((item) => item.value));
    assert.equal(new Set(values).size, values.length, 'a section appears twice');
    for (const group of groups) assert.ok(group.items.length > 0, `${group.name} is empty`);
  });
}

test('every PDF section in PDF_SECTION_CATALOG resolves to a shared STEPS name or Whole pack', () => {
  const allowed = new Set([...NAMES, WHOLE_PACK]);
  for (const meta of PDF_SECTION_CATALOG) {
    assert.ok(allowed.has(pdfSectionStepName(meta.id)), `${meta.id} → ${pdfSectionStepName(meta.id)}`);
  }
  const covered = new Set(PDF_SECTION_CATALOG.map((meta) => pdfSectionStepName(meta.id)));
  for (const name of NAMES) {
    assert.ok(covered.has(name), `PDF catalog does not cover step "${name}"`);
  }
});

// Plan 3, Task 2: which steps count as done, from the engine's own checks. The
// step list ticks these (React Aria Wizard `completedKeys`); any step can be
// chosen in any order (`allowsSelectingIncompleteSteps`).
const { createFictionalDemoProjectFixture } = await import('../domain/manufacturingEngine.ts');
const { validateTechPackProject } = await import('../domain/validationEngine.ts');
const { stepStatus, completedSteps } = await import('../ui/editor/stepStatus.ts');

const demo = () =>
  createFictionalDemoProjectFixture(
    'basic_knit_tshirt',
    'usr_cust_alpha_01',
    'org_customer_alpha',
    '2026-12-04T10:00:00.000Z',
  );

test('every step has a status in plain words', () => {
  const project = demo();
  const status = stepStatus(project, validateTechPackProject(project));
  assert.deepEqual(Object.keys(status), steps.STEP_ORDER);
  for (const [key, entry] of Object.entries(status)) {
    assert.equal(typeof entry.done, 'boolean', key);
    assert.ok(entry.summary.trim().length > 0, `${key}: no summary`);
    assert.ok(
      !/POMs?\b|\bCW\b|BOM\b|critical/i.test(entry.summary),
      `${key}: trade short form or shouting in "${entry.summary}"`,
    );
  }
});

test('the measurements step is done only when every measurement has its starting value', () => {
  const project = demo();
  const full = stepStatus(project, validateTechPackProject(project)).measurements;
  const blank = structuredClone(project);
  blank.pointsOfMeasure[0].baseSizeValue = {
    ...blank.pointsOfMeasure[0].baseSizeValue,
    value: null,
    origin: 'missing',
  };
  const partial = stepStatus(blank, validateTechPackProject(blank)).measurements;
  assert.equal(partial.done, false);
  assert.match(
    partial.summary,
    new RegExp(`^${project.pointsOfMeasure.length - 1} of ${project.pointsOfMeasure.length} filled in$`),
  );
  assert.equal(
    full.done,
    project.pointsOfMeasure.every((p) => p.baseSizeValue.value !== null && p.baseSizeValue.origin !== 'missing'),
  );
});

test('markets are done once a market is chosen and nothing there is blocking', () => {
  const project = demo();
  project.compliance = undefined;
  const none = stepStatus(project, validateTechPackProject(project)).markets;
  assert.equal(none.done, false);
  assert.equal(none.summary, 'No markets chosen');
});

test('completed steps follow the engine order and include only finished steps', () => {
  const project = demo();
  const status = stepStatus(project, validateTechPackProject(project));
  const done = completedSteps(status);
  assert.deepEqual(
    done,
    steps.STEP_ORDER.filter((key) => status[key].done),
  );
});

test("the editor frame's help and lines read at grade 6 or lower", async () => {
  const { STEP_HELP, EDITOR } = await import('../ui/copy/terms.ts');
  for (const text of [
    ...Object.values(STEP_HELP),
    EDITOR.checkLine,
    EDITOR.costingLine,
    EDITOR.readOnly,
    EDITOR.saveFailed,
    EDITOR.conflict,
  ]) {
    const grade = fleschKincaidGrade(text);
    assert.ok(grade <= 6, `grade ${grade.toFixed(1)} — "${text}"`);
  }
});

test('EditorFrame shows the same seven names as everything else (the frame, rendered)', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { EditorFrame } = await import('../ui/editor/EditorFrame.tsx');
  const project = demo();
  const status = stepStatus(project, validateTechPackProject(project));
  const markup = renderToStaticMarkup(
    createElement(EditorFrame, {
      packName: 'Names check',
      styleCode: 'NAMES-01',
      saveState: 'saved',
      hasConflict: false,
      isReadOnly: false,
      onSave() {},
      onBack() {},
      place: 'style',
      onPlaceChange() {},
      status,
      checkSummary: 'Ready to send',
      showCosting: false,
      moreActions: [],
      onMoreAction() {},
      children: null,
    }),
  );
  const names = [...markup.matchAll(/data-step-name="[^"]*"[^>]*>([^<]+)</g)].map((match) => match[1]);
  assert.deepEqual(names, NAMES);
});

test('DrawingsStep exposes Seam line and Rectangle in editable mode and hides toolbar actions when read-only', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { DrawingsStep } = await import('../ui/editor/drawings/DrawingsStep.tsx');
  const project = demo();
  const editableMarkup = renderToStaticMarkup(
    createElement(DrawingsStep, {
      project,
      assets: [],
      isReadOnly: false,
      actorId: 'usr_cust_alpha_01',
      selectedDrawingId: project.drawings[0]?.id ?? null,
      onSelectDrawingId() {},
      onChange() {},
      onAssetsChange() {},
    }),
  );
  assert.match(editableMarkup, /role="toolbar"/);
  assert.match(editableMarkup, /Seam line/);
  assert.match(editableMarkup, /Rectangle/);
  assert.doesNotMatch(editableMarkup, /Delete shape/);

  const readOnlyMarkup = renderToStaticMarkup(
    createElement(DrawingsStep, {
      project,
      assets: [],
      isReadOnly: true,
      actorId: 'usr_cust_alpha_01',
      selectedDrawingId: project.drawings[0]?.id ?? null,
      onSelectDrawingId() {},
      onChange() {},
      onAssetsChange() {},
    }),
  );
  assert.doesNotMatch(readOnlyMarkup, /role="toolbar"/);
  assert.doesNotMatch(readOnlyMarkup, /Seam line/);
  assert.doesNotMatch(readOnlyMarkup, /Rectangle/);
  assert.doesNotMatch(readOnlyMarkup, /Delete shape/);
});

test('StyleStep renders More about it as a local collapsible disclosure', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { StyleStep } = await import('../ui/editor/style/StyleStep.tsx');
  const project = demo();
  const markup = renderToStaticMarkup(
    createElement(StyleStep, {
      project,
      isReadOnly: false,
      actorId: 'usr_cust_alpha_01',
      onChange() {},
    }),
  );
  assert.match(markup, /More about it ▾/);
  assert.match(markup, /aria-expanded="false"/);
});

// Plan 3, Task 3: one undo list for the whole pack (Hateem, 4 Dec 2026), 100 changes.
const { createEditorHistory, BURST_MS } = await import('../ui/editor/editorHistory.ts');

const withName = (base: ReturnType<typeof demo>, name: string) => ({
  ...base,
  style: { ...base.style, styleName: name },
});

test('typing in one box is one change until you pause or leave the box', () => {
  const p0 = demo();
  const history = createEditorHistory();
  const box = {};
  history.record(p0, { place: 'style', target: box, at: 0 });
  history.record(withName(p0, 'A'), { place: 'style', target: box, at: 300 });
  history.record(withName(p0, 'AB'), { place: 'style', target: box, at: 600 });
  const back = history.undo(withName(p0, 'ABC'));
  assert.equal(back?.project.style.styleName, p0.style.styleName);
  assert.equal(history.undo(p0), null);

  const paused = createEditorHistory();
  paused.record(p0, { place: 'style', target: box, at: 0 });
  paused.record(withName(p0, 'A'), { place: 'style', target: box, at: BURST_MS + 1 });
  assert.equal(paused.undo(withName(p0, 'AB'))?.project.style.styleName, 'A');

  const otherBox = createEditorHistory();
  otherBox.record(p0, { place: 'style', target: box, at: 0 });
  otherBox.record(withName(p0, 'A'), { place: 'style', target: {}, at: 100 });
  assert.equal(otherBox.undo(withName(p0, 'AB'))?.project.style.styleName, 'A');
});

test('the 101st change drops the oldest; a new change clears redo', () => {
  const p0 = demo();
  const history = createEditorHistory();
  const states = Array.from({ length: 102 }, (_, i) => withName(p0, `Name ${i}`));
  for (let i = 0; i < 101; i++) history.record(states[i], { place: 'style', target: {}, at: i * 10_000 });
  let current = states[101];
  let undone = 0;
  for (let back = history.undo(current); back; back = history.undo(current)) {
    current = back.project;
    undone += 1;
  }
  assert.equal(undone, 100);
  assert.equal(current.style.styleName, 'Name 1', 'the oldest change dropped off');

  const fresh = createEditorHistory();
  fresh.record(states[0], { place: 'style', target: {}, at: 0 });
  const back = must(fresh.undo(states[1]), 'fresh undo entry');
  assert.ok(fresh.canRedo());
  fresh.record(back.project, { place: 'style', target: {}, at: 20_000 });
  assert.equal(fresh.canRedo(), false);
});

test('undo goes back to the step where the change was made, and redo comes forward again', () => {
  const p0 = demo();
  const history = createEditorHistory();
  history.record(p0, { place: 'materials', target: {}, at: 0 });
  const changed = withName(p0, 'Changed');
  const back = must(history.undo(changed), 'undo entry');
  assert.equal(back.place, 'materials');
  const forward = must(history.redo(back.project), 'redo entry');
  assert.equal(forward.place, 'materials');
  assert.equal(forward.project.style.styleName, 'Changed');
});

test('an undone pack keeps the version the studio saved last, so a save cannot clash', () => {
  const p0 = demo();
  const history = createEditorHistory();
  history.record(p0, { place: 'style', target: {}, at: 0 });
  const saved = { ...withName(p0, 'Saved name'), revisionNumber: p0.revisionNumber + 1, revisionLabel: 'Rev 2' };
  const back = must(history.undo(saved), 'undo entry after save');
  assert.equal(back.project.style.styleName, p0.style.styleName);
  assert.equal(back.project.revisionNumber, saved.revisionNumber);
  assert.equal(back.project.revisionLabel, 'Rev 2');
});

test('global workspace undo/redo skips editable targets, dialogs, data-own-undo, and costing while allowing non-text inputs', async () => {
  const { resolveWorkspaceUndoAction } = await import('../ui/editor/undoShortcut.ts');
  const divTarget = {
    tagName: 'DIV',
    isContentEditable: false,
    getAttribute: () => null as string | null,
    closest: () => null as unknown,
  };

  // Pack-backed steps trigger undo/redo outside editable fields.
  assert.equal(resolveWorkspaceUndoAction({ key: 'z', metaKey: true, target: divTarget }, 'style'), 'undo');
  assert.equal(resolveWorkspaceUndoAction({ key: 'z', ctrlKey: true, target: divTarget }, 'measurements'), 'undo');
  assert.equal(
    resolveWorkspaceUndoAction({ key: 'z', metaKey: true, shiftKey: true, target: divTarget }, 'materials'),
    'redo',
  );
  assert.equal(resolveWorkspaceUndoAction({ key: 'y', ctrlKey: true, target: divTarget }, 'check'), 'redo');
  assert.equal(resolveWorkspaceUndoAction({ key: 'y', metaKey: true, target: divTarget }, 'style'), null);
  assert.equal(resolveWorkspaceUndoAction({ key: 'z', metaKey: true, altKey: true, target: divTarget }, 'style'), null);
  assert.equal(
    resolveWorkspaceUndoAction({ key: 'z', metaKey: true, defaultPrevented: true, target: divTarget }, 'style'),
    null,
  );

  // Non-text inputs continue to trigger pack-level undo/redo.
  for (const type of ['checkbox', 'radio', 'button', 'submit', 'color', 'file']) {
    const input = { ...divTarget, tagName: 'INPUT', type };
    assert.equal(
      resolveWorkspaceUndoAction({ key: 'z', ctrlKey: true, target: input }, 'markets'),
      'undo',
      `expected <input type="${type}"> to trigger pack undo`,
    );
    assert.equal(
      resolveWorkspaceUndoAction({ key: 'y', ctrlKey: true, target: input }, 'markets'),
      'redo',
      `expected <input type="${type}"> to trigger pack redo`,
    );
  }

  // Editable fields leave Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, and Ctrl+Y to the browser.
  const editableTargets = [
    { ...divTarget, tagName: 'INPUT', type: 'text' },
    { ...divTarget, tagName: 'INPUT', type: 'search' },
    { ...divTarget, tagName: 'INPUT', type: 'number' },
    { ...divTarget, tagName: 'TEXTAREA' },
    { ...divTarget, tagName: 'SELECT' },
    { ...divTarget, isContentEditable: true },
    { ...divTarget, closest: (selector: string) => (selector.includes('contenteditable') ? {} : null) },
  ];
  for (const target of editableTargets) {
    assert.equal(resolveWorkspaceUndoAction({ key: 'z', metaKey: true, target }, 'style'), null);
    assert.equal(resolveWorkspaceUndoAction({ key: 'z', ctrlKey: true, target }, 'check'), null);
    assert.equal(resolveWorkspaceUndoAction({ key: 'z', metaKey: true, shiftKey: true, target }, 'style'), null);
    assert.equal(resolveWorkspaceUndoAction({ key: 'y', ctrlKey: true, target }, 'style'), null);
  }

  // Dialogs, aria-modal, and data-own-undo keep local undo control.
  for (const matchToken of ['dialog', 'aria-modal', 'data-own-undo']) {
    const guarded = {
      ...divTarget,
      closest: (selector: string) => (selector.includes(matchToken) ? {} : null),
    };
    assert.equal(resolveWorkspaceUndoAction({ key: 'z', metaKey: true, target: guarded }, 'measurements'), null);
    assert.equal(resolveWorkspaceUndoAction({ key: 'y', ctrlKey: true, target: guarded }, 'measurements'), null);
  }

  // Costing step never runs pack-level keyboard undo/redo even on non-editable page background.
  assert.equal(resolveWorkspaceUndoAction({ key: 'z', metaKey: true, target: divTarget }, 'costing'), null);
  assert.equal(resolveWorkspaceUndoAction({ key: 'z', ctrlKey: true, target: null }, 'costing'), null);
  assert.equal(
    resolveWorkspaceUndoAction({ key: 'z', metaKey: true, shiftKey: true, target: divTarget }, 'costing'),
    null,
  );
  assert.equal(resolveWorkspaceUndoAction({ key: 'y', ctrlKey: true, target: divTarget }, 'costing'), null);
});

// Plan 3, Task 4: step 1's changes, moved out of ProjectWorkspace.tsx.
const style = await import('../ui/editor/style/styleChanges.ts');
const NOW = '2026-12-04T12:00:00.000Z';

test('step 1 sets a field and leaves everything else alone', () => {
  const project = demo();
  const named = style.setStyleField(project, 'styleName', 'Trail hoodie', NOW);
  assert.equal(named.style.styleName, 'Trail hoodie');
  assert.equal(named.style.styleCode, project.style.styleCode);
  assert.equal(named.updatedAt, NOW);
  assert.equal(style.setStyleField(project, 'folder', 'Winter', NOW).organization.folder, 'Winter');
  assert.equal(
    style.setStyleField(project, 'styleName', project.style.styleName, NOW),
    project,
    'no change, same pack',
  );
});

test('adding a size takes a new code, in capitals, and works out every measurement for it', () => {
  const project = demo();
  const added = style.addSize(project, ' 3xl ', '', 'usr_cust_alpha_01', NOW);
  assert.ok('project' in added);
  const sizes = added.project.sizeSystem.sizes;
  assert.equal(sizes.at(-1)?.code, '3XL');
  assert.equal(sizes.at(-1)?.label, '3XL');
  for (const pom of added.project.pointsOfMeasure) {
    if (pom.gradingMethod === 'incremental' && pom.baseSizeValue.value !== null)
      assert.ok('3XL' in pom.gradedValues, `${pom.pomCode} has no 3XL value`);
  }
  const twice = style.addSize(added.project, '3xl', '', 'usr_cust_alpha_01', NOW);
  assert.ok('error' in twice && /already/.test(twice.error));
  const blank = style.addSize(project, '  ', '', 'usr_cust_alpha_01', NOW);
  assert.ok('error' in blank);
});

test('the starting size and the last size cannot be removed', () => {
  const project = demo();
  const base = must(
    project.sizeSystem.sizes.find((size) => size.isBaseSize),
    'starting size',
  );
  const other = must(
    project.sizeSystem.sizes.find((size) => !size.isBaseSize),
    'non-base size',
  );
  assert.ok('error' in style.removeSize(project, base.id, 'usr_cust_alpha_01', NOW));
  const removed = style.removeSize(project, other.id, 'usr_cust_alpha_01', NOW);
  assert.ok('project' in removed);
  assert.equal(
    removed.project.sizeSystem.sizes.some((size) => size.id === other.id),
    false,
  );
  assert.deepEqual(
    removed.project.sizeSystem.sizes.map((size) => size.sortOrder),
    removed.project.sizeSystem.sizes.map((_, i) => i),
  );
});

test('the size choices for fit are plain words', () => {
  for (const label of Object.values(style.FIT_NAMES)) assert.ok(!/Block|\//.test(label), label);
});

test("step 1's help reads at grade 6 or lower", async () => {
  const { STYLE_STEP } = await import('../ui/copy/terms.ts');
  for (const text of [
    STYLE_STEP.summaryHelp,
    STYLE_STEP.startingSizeHelp,
    STYLE_STEP.newSizeHelp,
    STYLE_STEP.cannotRemoveStart,
    STYLE_STEP.baseKeeps('L', 'M'),
    STYLE_STEP.baseBlank(3, 'L'),
    STYLE_STEP.baseNoChanges,
  ]) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
  }
});

// Plan 3, Task 5: step 3's changes (materials, parts/BOM, colours & lab dips), moved out of ProjectWorkspace.tsx.
const materials = await import('../ui/editor/materials/materialChanges.ts');

test('step 3 adds, renames, and protects linked materials while keeping fibre checks at ±0.05%', async () => {
  const { validateMaterialFiberComposition } = await import('../domain/manufacturingEngine.ts');
  const { BomEntrySchema, MaterialSpecSchema } = await import('../domain/schemas.ts');
  const p0 = demo();
  const added = materials.addMaterial(p0, 'usr_cust_alpha_01', NOW);
  const mat = MaterialSpecSchema.parse(added.created);
  assert.match(mat.materialCode, /^MAT-\d{2}$/);

  // Adding fibres updates summary and checks ±0.05% via the engine.
  const f1 = materials.addMaterialFiber(added.project, mat.id, 'Cotton', 79.96, 'usr_cust_alpha_01', NOW);
  assert.ok('project' in f1);
  const f2 = materials.addMaterialFiber(f1.project, mat.id, 'Polyester', 20, 'usr_cust_alpha_01', NOW);
  assert.ok('project' in f2);
  const savedMat = must(
    f2.project.materials?.find((m) => m.id === mat.id),
    'saved material',
  );
  assert.equal(validateMaterialFiberComposition(savedMat).status, 'valid_complete_100');

  // Linking a part blocks deleting the material and syncs its code on rename.
  const partAdded = materials.addPart(f2.project, 'usr_cust_alpha_01', NOW);
  BomEntrySchema.parse(partAdded.created);
  const linked = materials.updatePart(
    partAdded.project,
    partAdded.created.id,
    (part) => ({
      ...part,
      materialId: mat.id,
      materialCode: mat.materialCode,
    }),
    NOW,
  );
  assert.ok('error' in materials.deleteMaterial(linked, mat.id, NOW), 'cannot delete a linked material');
  const renamed = materials.updateMaterialCode(linked, mat.id, 'FLEECE-01', NOW);
  assert.equal(renamed.bomEntries.find((e) => e.id === partAdded.created.id)?.materialCode, 'FLEECE-01');
});

test('step 3 asks before changing a part unit or removing a part, with no window.confirm in ProjectWorkspace', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const p0 = demo();
  const added = materials.addPart(p0, 'usr_cust_alpha_01', NOW);
  assert.equal(materials.needsPartUnitConfirm(added.created, 'cm'), false, 'blank unverified part needs no confirm');
  const withQty = materials.updatePart(
    added.project,
    added.created.id,
    (part) => ({
      ...part,
      consumptionPerUnit: { ...part.consumptionPerUnit, value: 1.2 },
    }),
    NOW,
  );
  const partWithQty = must(
    withQty.bomEntries.find((e) => e.id === added.created.id),
    'part with saved amount',
  );
  assert.equal(materials.needsPartUnitConfirm(partWithQty, 'cm'), true, 'part with saved amount asks first');
  const changed = materials.applyPartUnit(withQty, partWithQty.id, 'cm', 'usr_cust_alpha_01', NOW);
  assert.equal(changed.bomEntries.find((e) => e.id === partWithQty.id)?.consumptionUnit, 'cm');

  const removed = materials.removePart(changed, partWithQty.id, NOW);
  assert.equal(
    removed.bomEntries.some((e) => e.id === partWithQty.id),
    false,
  );

  const workspace = fs.readFileSync(path.resolve('src/components/ProjectWorkspace.tsx'), 'utf8');
  assert.ok(!workspace.includes('window.confirm'), 'ProjectWorkspace.tsx has no window.confirm left');
});

test('step 3 Expert tables paste tab-separated cells from Excel into parts and materials', () => {
  const p0 = demo();
  const pastedParts = materials.pastePartsFromGrid(
    p0,
    0,
    'componentName',
    'Heavy Fleece\tMain body\t80% cotton, 20% polyester\t380 gsm',
    'usr_cust_alpha_01',
    NOW,
  );
  assert.ok(pastedParts.changed > 0);
  assert.equal(pastedParts.project.bomEntries[0].componentName, 'Heavy Fleece');
  assert.equal(pastedParts.project.bomEntries[0].placement, 'Main body');
  assert.equal(pastedParts.project.bomEntries[0].composition.value, '80% cotton, 20% polyester');
  assert.equal(pastedParts.project.bomEntries[0].weightSpec.value, '380 gsm');

  const withMat = materials.addMaterial(p0, 'usr_cust_alpha_01', NOW).project;
  const idx = (withMat.materials?.length ?? 1) - 1;
  const pastedMats = materials.pasteMaterialsFromGrid(
    withMat,
    idx,
    'materialName',
    'Brushed French Terry\t360\t165',
    'usr_cust_alpha_01',
    NOW,
  );
  assert.ok(pastedMats.changed > 0);
  const pastedMat = must(pastedMats.project.materials?.[idx], 'pasted material');
  assert.equal(pastedMat.materialName, 'Brushed French Terry');
  assert.equal(pastedMat.weightSpec.value, 360);
  assert.equal(pastedMat.usableWidth.value, 165);
});

test('step 3 adds colours, references and lab-dip rounds cleanly', async () => {
  const { ColorwayVariantSchema } = await import('../domain/schemas.ts');
  const p0 = demo();
  const added = materials.addColour(p0, 'usr_cust_alpha_01', NOW);
  ColorwayVariantSchema.parse(added.created);
  const withRef = materials.setColourReference(
    added.project,
    added.created.id,
    '19-4006 TCX',
    'usr_cust_alpha_01',
    NOW,
  );
  const withDip = materials.addLabDip(withRef, added.created.id, 'usr_cust_alpha_01', NOW);
  const colour = must(
    withDip.colorways.find((c) => c.id === added.created.id),
    'added colour',
  );
  assert.equal(colour.pantoneOrColorRef.value, '19-4006 TCX');
  assert.equal(colour.labDips?.length, 1);
});

test('step 3 help strings read at grade 6 or lower and use British spelling', async () => {
  const { MATERIALS_STEP } = await import('../ui/copy/terms.ts');
  const helpTexts = [
    MATERIALS_STEP.materialsHelp,
    MATERIALS_STEP.partsHelp,
    MATERIALS_STEP.coloursHelp,
    MATERIALS_STEP.fibresHelp,
    MATERIALS_STEP.labDipsHelp,
    MATERIALS_STEP.excelPasteHelp,
  ];
  for (const text of helpTexts) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
  }
});

// Plan 3, Task 6: step 4's changes (sewing, artwork, labels and care, packing, quality).
const sewing = await import('../ui/editor/sewing/sewingChanges.ts');

test('step 4 names stitch types in plain words first with ISO code after, and adds schema-valid sewing steps', async () => {
  const { ConstructionSpecSchema } = await import('../domain/schemas.ts');
  assert.equal(sewing.formatStitchLabel('514'), 'Overlock, 4 threads (ISO 514)');
  assert.equal(sewing.formatStitchLabel('ISO 301'), 'Lockstitch, straight (ISO 301)');
  assert.equal(sewing.formatStitchLabel('ISO 4915-607'), 'Flatlock, 6 threads (ISO 607)');
  assert.equal(sewing.formatStitchLabel('999'), 'ISO 999');

  const p0 = demo();
  const added = sewing.addSewingStep(p0, 'usr_cust_alpha_01', NOW);
  const spec = ConstructionSpecSchema.parse(added.created);
  const updated = sewing.updateSewingStep(added.project, spec.id, { stitchTypeIsoCode: '514' }, NOW);
  const saved = must(
    updated.constructionSpecs.find((s) => s.id === spec.id),
    'updated sewing step',
  );
  assert.equal(saved.stitchTypeIsoCode, '514');
  assert.equal(saved.iso4915Verified, false);
  const removed = sewing.removeSewingStep(updated, spec.id, NOW);
  assert.equal(
    removed.constructionSpecs.some((s) => s.id === spec.id),
    false,
  );
});

test('step 4 adds schema-valid artwork, labels, packing config and quality checks', async () => {
  const { DecorationSpecSchema, LabelPackagingSpecSchema, PackagingConfigurationSchema, QualityTestRequirementSchema } =
    await import('../domain/schemas.ts');
  const p0 = demo();

  const art = sewing.addArtwork(p0, 'usr_cust_alpha_01', NOW);
  DecorationSpecSchema.parse(art.created);
  const lbl = sewing.addLabelSpec(art.project, 'usr_cust_alpha_01', NOW);
  LabelPackagingSpecSchema.parse(lbl.created);
  const pkg = sewing.updatePackagingConfig(
    lbl.project,
    'usr_cust_alpha_01',
    {
      unitsPerCarton: {
        ...sewing.ensurePackagingConfig(lbl.project, 'usr_cust_alpha_01', NOW).unitsPerCarton,
        value: 24,
      },
    },
    NOW,
  );
  PackagingConfigurationSchema.parse(pkg.packagingConfig);
  assert.equal(pkg.packagingConfig?.unitsPerCarton.value, 24);
  const qa = sewing.addQualityCheck(pkg, 'usr_cust_alpha_01', NOW);
  QualityTestRequirementSchema.parse(qa.created);
});

test('step 4 label sheets keep legal languages for EU and Saudi Arabia', async () => {
  const { buildLabelSheets } = await import('../domain/labelSheetEngine.ts');
  const p0 = demo();
  const withMat = materials.addMaterial(p0, 'usr_cust_alpha_01', NOW);
  const withCotton = materials.addMaterialFiber(
    withMat.project,
    withMat.created.id,
    'Cotton',
    100,
    'usr_cust_alpha_01',
    NOW,
  );
  assert.ok('project' in withCotton);
  const withProfile = sewing.updateComplianceProfile(
    withCotton.project,
    (profile) => ({
      ...profile,
      targetMarkets: ['EU', 'SA'],
      euMemberStates: ['DE', 'FR'],
    }),
    NOW,
  );
  const sheets = buildLabelSheets(withProfile);
  const eu = must(
    sheets.find((s) => s.market === 'EU'),
    'EU label sheet',
  );
  const sa = must(
    sheets.find((s) => s.market === 'SA'),
    'Saudi label sheet',
  );
  const euLangs = new Set(
    eu.sections
      .flatMap((s) => s.lines)
      .map((l) => l.lang)
      .filter(Boolean),
  );
  assert.ok(euLangs.has('de') && euLangs.has('fr'), 'EU sheet keeps German and French legal fibre names');
  const saLines = sa.sections.flatMap((s) => s.lines);
  assert.ok(
    saLines.some((l) => l.lang === 'ar' && l.dir === 'rtl'),
    'Saudi sheet keeps RTL Arabic legal text',
  );
});

test('step 4 help strings read at grade 6 or lower and use British spelling', async () => {
  const { SEWING_STEP } = await import('../ui/copy/terms.ts');
  for (const text of [
    SEWING_STEP.sewingHelp,
    SEWING_STEP.artworkHelp,
    SEWING_STEP.labelsHelp,
    SEWING_STEP.careHelp,
    SEWING_STEP.labelSheetsHelp,
    SEWING_STEP.packingHelp,
    SEWING_STEP.qualityHelp,
  ]) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber|\blabeling\b/i, text);
  }
});

// Plan 3, Task 7: step 5's changes (drawings, pins, extra details & files).
const drawings = await import('../ui/editor/drawings/drawingChanges.ts');

test('step 5 adds, edits, links, and removes pins and drawing views cleanly', async () => {
  const { CustomSectionSchema, DrawingAnnotationSchema } = await import('../domain/schemas.ts');
  const p0 = demo();
  const drawing = p0.drawings[0];
  const pom = p0.pointsOfMeasure[0];
  assert.ok(drawing && pom, 'starter pack has a drawing and a measurement');

  const added = drawings.addPin(
    p0,
    drawing.id,
    { label: 'Chest width', kind: 'callout_pom', spotKey: 'chest', linkedPomId: pom.id },
    NOW,
  );
  DrawingAnnotationSchema.parse(added.created);
  assert.equal(added.created.linkedPomId, pom.id);
  assert.match(drawings.describePinLink(added.project, added.created), new RegExp(pom.pomCode));

  const updated = drawings.updatePin(added.project, drawing.id, added.created.id, { label: 'Chest across' }, NOW);
  assert.equal(updated.drawings[0].annotations.find((a) => a.id === added.created.id)?.label, 'Chest across');

  const removed = drawings.removePin(updated, drawing.id, added.created.id, NOW);
  assert.equal(
    removed.drawings[0].annotations.some((a) => a.id === added.created.id),
    false,
  );

  const withBack = drawings.addDrawingView(removed, 'back', NOW);
  assert.equal(withBack.project.drawings.length, removed.drawings.length + 1);

  const withExtra = drawings.addExtraSection(withBack.project, 'Wash notes', '', 'usr_cust_alpha_01', NOW);
  CustomSectionSchema.parse(withExtra.created);
  assert.equal(withExtra.created.title, 'Wash notes');
});

test('step 5 help strings read at grade 6 or lower and use British spelling', async () => {
  const { DRAWINGS_STEP } = await import('../ui/copy/terms.ts');
  for (const text of [
    DRAWINGS_STEP.drawingsHelp,
    DRAWINGS_STEP.pinsHelp,
    DRAWINGS_STEP.extraDetailsHelp,
    DRAWINGS_STEP.filesHelp,
  ]) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
  }
});

// Plan 3, Task 8: step 6's changes (markets and rules).
const markets = await import('../ui/editor/markets/marketChanges.ts');

test('step 6 shows only the records the chosen markets ask for, matching the engine findings', async () => {
  const { complianceFindings } = await import('../domain/complianceEngine.ts');
  const p0 = demo();
  const none = markets.requiredMarketRecords(p0);
  assert.equal(none.needsWeights, false);
  assert.equal(none.needsBatches, false);
  assert.equal(none.needsPfas, false);
  assert.equal(none.needsCottonOrigin, false);
  assert.equal(none.needsEuPassport, false);

  // Add a cotton material and choose EU: needs weights, batches, PFAS, supply chain, EU passport — NOT US cotton origin.
  const matAdded = materials.addMaterial(p0, 'usr_cust_alpha_01', NOW);
  const withCotton = materials.addMaterialFiber(
    matAdded.project,
    matAdded.created.id,
    'Cotton',
    100,
    'usr_cust_alpha_01',
    NOW,
  );
  assert.ok('project' in withCotton);
  const euPack = markets.toggleMarket(withCotton.project, 'EU', true, NOW);
  const euReq = markets.requiredMarketRecords(euPack);
  const euRules = new Set(complianceFindings(euPack).map((f) => f.ruleId));
  assert.equal(euReq.needsWeights, true);
  assert.ok(euRules.has('CMP-015'), 'engine asks for garment weights for EU');
  assert.equal(euReq.needsPfas, true);
  assert.ok(euRules.has('CMP-010'), 'engine asks for PFAS status for EU');
  assert.equal(euReq.needsBatches, true);
  assert.equal(euReq.needsEuPassport, true);
  assert.equal(euReq.needsCottonOrigin, false);

  // Choose US instead: asks for US cotton origin (CMP-013), weights, PFAS, NOT EU passport or EU/SA batches.
  const usPack = markets.toggleMarket(withCotton.project, 'US', true, NOW);
  const usReq = markets.requiredMarketRecords(usPack);
  const usRules = new Set(complianceFindings(usPack).map((f) => f.ruleId));
  assert.equal(usReq.needsCottonOrigin, true);
  assert.ok(usRules.has('CMP-013'), 'engine asks for US cotton origin');
  assert.equal(usReq.needsEuPassport, false);
  assert.equal(usReq.needsBatches, false);

  // Setting garment weight updates immediately without blur.
  const weighed = markets.setGarmentWeight(euPack, 'M', '420', NOW);
  assert.equal(weighed.compliance?.garmentWeightsGrams.M, 420);
  const cleared = markets.setGarmentWeight(weighed, 'M', '', NOW);
  assert.equal(cleared.compliance?.garmentWeightsGrams.M, undefined);
});

test('step 6 help strings read at grade 6 or lower and use British spelling', async () => {
  const { MARKETS_STEP } = await import('../ui/copy/terms.ts');
  for (const text of [
    MARKETS_STEP.whereHelp,
    MARKETS_STEP.noMarkets,
    MARKETS_STEP.weightsWhy,
    MARKETS_STEP.batchesWhy,
    MARKETS_STEP.pfasWhy,
    MARKETS_STEP.rslWhy,
    MARKETS_STEP.supplyChainWhy,
    MARKETS_STEP.passportWhy,
  ]) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
  }
});

// Plan 3, Task 9: step 7's changes (samples and fit, factory comments, 3D).
const samples = await import('../ui/editor/samples/sampleChanges.ts');

test('step 7 starts a round, flags out-of-range measurements in words, previews pending changes, and adds 3D links', async () => {
  const { SampleRoundSchema } = await import('../domain/sampleSchemas.ts');
  const { ThreeDLinkSchema } = await import('../domain/threeDSchemas.ts');
  const p0 = demo();
  const base = must(
    p0.sizeSystem.sizes.find((s) => s.isBaseSize),
    'base size',
  );
  const pom = p0.pointsOfMeasure[0];
  // Give the first measurement a clear spec and tolerance so we can test out-of-range status words.
  const pWithSpec = {
    ...p0,
    pointsOfMeasure: p0.pointsOfMeasure.map((entry, idx) =>
      idx === 0
        ? {
            ...entry,
            baseSizeValue: { ...entry.baseSizeValue, value: 50 },
            toleranceMinus: { ...entry.toleranceMinus, value: 0.5 },
            tolerancePlus: { ...entry.tolerancePlus, value: 0.5 },
          }
        : entry,
    ),
  };

  const started = samples.startSampleRound(
    pWithSpec,
    { stage: 'proto', sizeCode: base.code, factoryName: 'Lahore Sample Room' },
    'usr_cust_alpha_01',
    NOW,
  );
  SampleRoundSchema.parse(started.created);
  assert.equal(started.project.sampleRounds?.length, 1);

  const measured = samples.updateRoundMeasurement(
    started.project,
    started.created.id,
    pom.id,
    { measuredValue: 53, requestedSpecValue: 51.5 },
    NOW,
  );
  const round = must(measured.sampleRounds?.[0], 'started sample round');
  const row = must(
    round.measurements.find((m) => m.pomId === pom.id),
    'sample measurement row',
  );
  const check = samples.describeSampleMeasurementForSize(row, round.sizeCode, round.sizeCode);
  assert.equal(check.status, 'over');
  assert.match(check.label, /over allowed difference/i);

  const preview = samples.pendingSpecChanges(measured, round);
  assert.equal(preview.length, 1);
  assert.equal(preview[0].fromValue, 50);
  assert.equal(preview[0].toValue, 51.5);

  const with3d = samples.addThreeDLink(measured, NOW);
  ThreeDLinkSchema.parse(with3d.created);
  assert.equal(with3d.project.threeDLinks?.length, 1);
});

test('step 7 help strings read at grade 6 or lower and use British spelling', async () => {
  const { SAMPLES_STEP } = await import('../ui/copy/terms.ts');
  for (const text of [
    SAMPLES_STEP.roundsHelp,
    SAMPLES_STEP.noRounds,
    SAMPLES_STEP.needMeasurements,
    SAMPLES_STEP.applyDialogHelp,
    SAMPLES_STEP.factoryHelp,
    SAMPLES_STEP.threeDHelp,
  ]) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
  }
});

// Plan 3, Task 10: Bring in a file (import) & Past imports.
const importFlow = await import('../ui/editor/import/importHelpers.ts');

test('bring in a file validates file size limits in plain words and maps target domains to the 7 step keys', async () => {
  assert.match(importFlow.validateImportFileSize(0) ?? '', /empty/i);
  assert.equal(importFlow.validateImportFileSize(6 * 1024 * 1024), null);
  assert.match(importFlow.validateImportFileSize(26 * 1024 * 1024) ?? '', /25 MB/i);
  assert.equal(importFlow.validateImportFileSize(1024), null);

  assert.equal(importFlow.stepForImportDomain('measurements_pom'), 'measurements');
  assert.equal(importFlow.stepForImportDomain('materials'), 'materials');
  assert.equal(importFlow.stepForImportDomain('bom'), 'materials');
  assert.equal(importFlow.stepForImportDomain('colorways'), 'materials');
  assert.equal(importFlow.stepForImportDomain('construction'), 'sewing');
  assert.equal(importFlow.stepForImportDomain('drawing_svg_or_reference'), 'drawings');
  assert.equal(importFlow.IMPORT_STEP_TITLES.length, 6);
  assert.deepEqual(importFlow.IMPORT_STEP_TITLES, [
    'Choose a file',
    'Check what we read',
    'Match the columns',
    'Check the changes',
    'Bring them in',
    'Receipt',
  ]);
});

test('bring in a file help strings read at grade 6 or lower and use British spelling', async () => {
  const { IMPORT_FLOW } = await import('../ui/copy/terms.ts');
  for (const text of [
    IMPORT_FLOW.pastImportsHelp,
    IMPORT_FLOW.chooseHelp,
    IMPORT_FLOW.readHelp,
    IMPORT_FLOW.matchHelp,
    IMPORT_FLOW.changesHelp,
    IMPORT_FLOW.applyHelp,
    IMPORT_FLOW.fileTooBig,
    IMPORT_FLOW.fileEmpty,
    IMPORT_FLOW.fileUnreadable,
    IMPORT_FLOW.needFile,
    IMPORT_FLOW.needReadableRows,
    IMPORT_FLOW.needRowsToApply,
    IMPORT_FLOW.needConfirm,
    IMPORT_FLOW.noPastImports,
  ]) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
  }
});

// Plan 3, Task 11: Costing (staff only).
const costingUi = await import('../ui/editor/costing/costingHelpers.ts');

test('costing summary describes totals in plain words and numbers', async () => {
  const { CostingSheetSchema } = await import('../domain/costingSchemas.ts');
  const { computeCosting } = await import('../domain/costingEngine.ts');
  const sheet = CostingSheetSchema.parse({
    costCurrency: 'PKR',
    quoteCurrency: 'USD',
    exchangeRate: 280,
    labourCmt: 300,
    overheadPct: 10,
    marginPct: 20,
    materialLines: [
      {
        id: 'c1',
        description: 'Fleece',
        consumption: 1.5,
        unit: 'm',
        wastePct: 5,
        unitPrice: 400,
        supplierQuoteRef: '',
      },
    ],
  });
  const result = computeCosting(sheet);
  const sentence = costingUi.describeCostingTotals(sheet, result);
  assert.match(sentence, /PKR/);
  assert.match(sentence, /USD/);
  assert.match(sentence, /garment/i);
  assert.equal(costingUi.parseNonNegativeNumber('12,5'), 12.5);
  assert.equal(costingUi.parseNonNegativeNumber('-5'), null);
  assert.equal(costingUi.parseNonNegativeNumber(''), null);
});

test('costing help strings read at grade 6 or lower and use British spelling', async () => {
  const { COSTING_PAGE } = await import('../ui/copy/terms.ts');
  for (const text of [COSTING_PAGE.help, COSTING_PAGE.brandHelp, COSTING_PAGE.noLines, COSTING_PAGE.noQuotes]) {
    assert.ok(fleschKincaidGrade(text) <= 6, `grade ${fleschKincaidGrade(text).toFixed(1)} — "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
  }
});

// Plan 3, Task 12: Expert view under the seven steps; old "All settings" measurement table retired.
const expertMeasure = await import('../ui/editor/measurements/measurementTableHelpers.ts');

test('Expert measurement helpers add rows, apply code changes with formulas, apply bulk checks, and ProjectWorkspace retires All settings', async () => {
  const p0 = demo();
  const added = expertMeasure.addMeasurementRow(p0, 'usr_cust_alpha_01', NOW);
  assert.equal(added.project.pointsOfMeasure.length, p0.pointsOfMeasure.length + 1);
  assert.ok(added.created.pomCode.length > 0);

  // Give the new row a base value so bulk verification accepts it.
  const withVal = {
    ...added.project,
    pointsOfMeasure: added.project.pointsOfMeasure.map((p) =>
      p.id === added.created.id
        ? { ...p, baseSizeValue: { ...p.baseSizeValue, value: 42, origin: 'user_supplied' as const } }
        : p,
    ),
  };
  const checked = expertMeasure.applyBulkMeasurementUpdate(
    withVal,
    [added.created.id],
    { userId: 'usr_cust_alpha_01', displayName: 'Elena Vance', role: 'customer' },
    { applyVerification: { method: 'customer_self_check', basis: 'Measured flat sample' } },
    NOW,
  );
  const row = must(
    checked.project.pointsOfMeasure.find((p) => p.id === added.created.id),
    'checked measurement row',
  );
  assert.equal(row.baseSizeValue.verificationStatus, 'customer_checked');

  const renamed = expertMeasure.applyMeasurementCodeChange(
    checked.project,
    added.created.id,
    'POM-Z99',
    new Map(),
    NOW,
  );
  assert.equal(renamed.pointsOfMeasure.find((p) => p.id === added.created.id)?.pomCode, 'POM-Z99');

  const { readFileSync } = await import('node:fs');
  const workspaceSource = readFileSync(new URL('../components/ProjectWorkspace.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(workspaceSource, /showAllMeasurementSettings|Multi-Size Grading Matrix/);
});

// Plan 4, Task 3: Compare two versions helpers & reading level
test('Plan 4 Task 3: compare helpers format plain field labels, values, and grade-6 copy', async () => {
  const { COMPARE_VIEW } = await import('../ui/copy/terms.ts');
  const compare = await import('../ui/editor/check/compareHelpers.ts');

  assert.equal(compare.formatCompareFieldLabel('baseSizeValue'), 'Starting size measurement');
  assert.equal(compare.formatCompareFieldLabel('gradedValues.L'), 'Measurement for size L');
  assert.equal(compare.formatCompareValue('quantityBySize.M', null), 'Uses usual amount');
  assert.equal(compare.formatCompareValue('baseSizeValue', 58, 'cm'), '58 cm');
  assert.equal(compare.formatCompareValue('baseSizeValue', null, 'cm'), 'Missing (cm)');
  assert.ok(compare.COMPARISON_SECTION_GROUPS.length > 0);
  for (const text of [
    COMPARE_VIEW.help,
    COMPARE_VIEW.chooseTwo,
    COMPARE_VIEW.noChanges,
    COMPARE_VIEW.unitMismatch,
    COMPARE_VIEW.loadFailed,
  ]) {
    const grade = fleschKincaidGrade(text);
    assert.ok(grade <= 6, `compare copy grade ${grade.toFixed(1)} > 6: "${text}"`);
  }
});

// Plan 4, Task 4: Factory PDF Studio helpers, section grouping & reading level
test('Plan 4 Task 4: PDF studio helpers group sections under the seven STEPS names and keep copy at grade 6', async () => {
  const { PDF_STUDIO } = await import('../ui/copy/terms.ts');
  const pdf = await import('../ui/editor/check/pdfHelpers.ts');
  const { createDefaultPdfConfigurationForPreset } = await import('../domain/pdfPublishingSchemas.ts');

  const groupNames = pdf.PDF_SECTION_GROUPS.map((g) => g.name);
  for (const stepName of NAMES) {
    assert.ok(groupNames.includes(stepName), `PDF_SECTION_GROUPS missing step "${stepName}"`);
  }
  const cfg = createDefaultPdfConfigurationForPreset('compact_sample_room');
  const toggled = pdf.togglePdfSection(cfg, 'measurements');
  assert.equal(toggled.presetId, 'custom_configuration');
  assert.notEqual(
    toggled.sections.find((s) => s.sectionId === 'measurements')?.included,
    cfg.sections.find((s) => s.sectionId === 'measurements')?.included,
  );
  const moved = pdf.movePdfSection(cfg, 1, -1);
  assert.equal(moved.presetId, 'custom_configuration');

  for (const text of [
    PDF_STUDIO.unsavedHelp,
    PDF_STUDIO.staleSettings,
    PDF_STUDIO.stalePack,
    PDF_STUDIO.warningsHelp,
    PDF_STUDIO.noHistory,
    PDF_STUDIO.readPageError,
  ]) {
    const grade = fleschKincaidGrade(text);
    assert.ok(grade <= 6, `PDF studio copy grade ${grade.toFixed(1)} > 6: "${text}"`);
  }
});

// Plan 4, Task 5: Check and send helpers, canonical domain step names & reading level
test('Plan 4 Task 5: domain engines emit the seven STEPS names directly, helpers group findings, and copy stays at grade 6', async () => {
  const { CHECK_SEND } = await import('../ui/copy/terms.ts');
  const check = await import('../ui/editor/check/checkHelpers.ts');
  const { factoryCommentFindings } = await import('../domain/factoryCommentEngine.ts');
  const { FactoryCommentSchema } = await import('../domain/factoryCommentSchemas.ts');
  const { recalculateAllProjectPoms } = await import('../domain/measurementEngine.ts');
  const { createUserTraceableNumber } = await import('../domain/schemas.ts');

  const p0 = demo();
  const applicableSizes = p0.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const nonBaseSize = must(
    applicableSizes.find((s) => !s.isBaseSize),
    'non-base applicable size',
  ).code;
  const { poms: recalculated } = recalculateAllProjectPoms(
    p0.pointsOfMeasure.map((pom, idx) =>
      idx === 0 ? { ...pom, baseSizeValue: createUserTraceableNumber(50, 'usr_1', NOW) } : pom,
    ),
    applicableSizes,
    'usr_1',
    1,
    NOW,
  );
  const customStyleReport = validateTechPackProject(
    {
      ...p0,
      style: { ...p0.style, categoryId: 'custom_category', customCategoryName: '' },
      pointsOfMeasure: recalculated.map((pom, idx) =>
        idx === 0
          ? {
              ...pom,
              gradedValues: {
                ...pom.gradedValues,
                [nonBaseSize]: {
                  ...pom.gradedValues[nonBaseSize],
                  value: (pom.gradedValues[nonBaseSize]?.value ?? 50) + 5,
                  origin: 'calculated' as const,
                },
              },
            }
          : pom,
      ),
    },
    NOW,
  );
  assert.equal(
    customStyleReport.findings.find((f) => f.ruleId === 'VAL-GRD-006')?.remediationHint,
    'Open Measurements (POM), choose Recalculate sizes, review the numbers, then save the pack.',
  );
  assert.equal(
    customStyleReport.findings.find((f) => f.ruleId === 'VAL-ID-002')?.remediationHint,
    'Specify a descriptive custom product category name in Style and sizes.',
  );
  assert.equal(
    factoryCommentFindings({
      factoryComments: [
        FactoryCommentSchema.parse({
          id: 'fc_plan4',
          source: 'reading_copy_file',
          author: 'Factory',
          about: 'Fit',
          text: 'Confirm sleeve length.',
          receivedAt: NOW,
          receivedByUserId: 'usr_1',
        }),
      ],
    })[0]?.remediationHint,
    'Open Samples and fit, then Factory comments.',
  );

  assert.equal(check.feedbackStepName('measurements'), 'Measurements (POM)');
  assert.equal(check.feedbackStepName('bom'), 'Materials (BOM) and colours');
  assert.equal(check.feedbackStepName('general'), 'Whole pack');

  const report = validateTechPackProject(p0, NOW);
  const summary = check.readinessSummary(report);
  assert.equal(summary.ready, report.counts.errors === 0);
  const grouped = check.groupFindingsByStep(report.findings);
  for (const group of grouped) {
    assert.ok(
      (NAMES as readonly string[]).includes(group.stepName),
      `finding group "${group.stepName}" must be one of STEPS`,
    );
  }

  for (const text of [
    CHECK_SEND.readyHelp,
    CHECK_SEND.missingHelp,
    CHECK_SEND.versionsHelp,
    CHECK_SEND.historyHelp,
    CHECK_SEND.emptyHistory,
    CHECK_SEND.restoreBody,
    CHECK_SEND.withdrawHelp,
    CHECK_SEND.confirmHelp,
  ]) {
    const grade = fleschKincaidGrade(text);
    assert.ok(grade <= 6, `check & send copy grade ${grade.toFixed(1)} > 6: "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
  }
});

// Plan 5, Task 2: Staff Review Queue & Workspace helpers + grade-6 British copy
test('Plan 5 Task 2: review helpers group feedback sections under the seven STEPS names, format counts, and keep copy at grade 6', async () => {
  const { STAFF_REVIEW } = await import('../ui/copy/terms.ts');
  const review = await import('../ui/review/reviewHelpers.ts');

  const allowed = [...NAMES, WHOLE_PACK];
  const groupNames = review.FEEDBACK_SECTION_GROUPS.map((g) => g.name);
  assert.ok(groupNames.length >= 5);
  for (const name of groupNames) {
    assert.ok((allowed as readonly string[]).includes(name), `unexpected group "${name}"`);
  }
  assert.deepEqual(
    groupNames,
    [...groupNames].sort((a, b) => allowed.indexOf(a as never) - allowed.indexOf(b as never)),
  );
  assert.equal(review.formatQueueIssueSummary(1, 0), '1 missing · 0 to check');
  assert.equal(review.formatQueueIssueSummary(2, 3), '2 missing · 3 to check');
  assert.equal(review.formatQueueFeedbackSummary(1, 1, 1), '1 open of 1 note · 1 file');
  assert.equal(review.formatQueueFeedbackSummary(2, 5, 0), '2 open of 5 notes · 0 files');
  assert.equal(
    review.countActiveExtraFilters({
      search: '',
      state: 'all',
      organizationId: 'org_customer_alpha',
      categoryId: 'all',
      assignment: 'unassigned',
      sortBy: 'priority_default',
      page: 1,
      pageSize: 20,
    }),
    2,
  );

  for (const text of [
    STAFF_REVIEW.queueHelp,
    STAFF_REVIEW.emptyHelp,
    STAFF_REVIEW.customerOnlyHelp,
    STAFF_REVIEW.acceptWarning,
    STAFF_REVIEW.archiveHelp,
    STAFF_REVIEW.noFeedbackYet,
    STAFF_REVIEW.noDecisionsYet,
    STAFF_REVIEW.compareEmpty,
    STAFF_REVIEW.drawingPinHelp,
  ]) {
    const grade = fleschKincaidGrade(text);
    assert.ok(grade <= 6, `staff review copy grade ${grade.toFixed(1)} > 6: "${text}"`);
    assert.doesNotMatch(text, /\bcolor|\bcenter|\bgray\b|\bmeter\b|\bfiber/i, text);
  }
});

// Plan 5, Task 3: Staff Review Workspace formatting & status helpers
test('Plan 5 Task 3: review workspace helpers format decisions, feedback status, pins, and measurements plainly', async () => {
  const review = await import('../ui/review/reviewHelpers.ts');

  assert.equal(review.formatDecisionLabel('comment_only'), 'Leave a comment');
  assert.equal(review.formatDecisionLabel('revision_requested'), 'Request changes');
  assert.equal(review.formatDecisionLabel('staff_accepted'), 'Accept technical review');

  assert.equal(review.feedbackStatusLabel('open'), 'Open');
  assert.equal(review.feedbackStatusLabel('customer_addressed'), 'Customer replied');
  assert.equal(review.feedbackStatusLabel('reviewer_verified'), 'Verified resolved');
  assert.equal(review.feedbackStatusTone('reviewer_verified'), 'done');
  assert.equal(review.feedbackStatusTone('open'), 'warning');

  assert.equal(review.formatDrawingPinLabel('Front View', 120, 240), 'Front View (120, 240)');
  assert.equal(review.formatMeasurementCell(58, 'cm', 'cm'), '58');
  assert.equal(review.formatMeasurementCell(22.5, 'in', 'cm'), '22.5 in');
  assert.equal(review.formatMeasurementCell(null, 'cm', 'cm'), '—');
  assert.equal(review.formatTolerancePair(0.5, 0.5, 'cm', 'cm'), '−0.5 / +0.5');
  assert.equal(review.formatTolerancePair(null, 1, 'in', 'cm'), 'Missing / +1 in');
  assert.equal(review.formatVerificationLabel('staff_verified'), 'Staff verified');
});

// Plan 6, Task 2: Spring-cleaning & zero browser pop-up permanent guard
test('Plan 6: zero browser confirm/alert/prompt calls, zero prototype references, and only intentional legacy components remain', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  function walkSrc(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'tests') continue;
        out.push(...walkSrc(full));
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        out.push(full);
      }
    }
    return out;
  }

  const files = walkSrc(path.resolve('src'));
  assert.ok(files.length > 50, 'should inspect all active src files');

  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      text,
      /\b(?:window\.)?(?:confirm|alert|prompt)\s*\(/,
      `Found native browser dialog call in ${path.relative(process.cwd(), file)}`,
    );
    assert.doesNotMatch(
      text,
      /DesignExplorationStudio|design_concepts/,
      `Found removed prototype reference in ${path.relative(process.cwd(), file)}`,
    );
  }

  const remaining = fs
    .readdirSync(path.resolve('src/components'))
    .filter((name) => /\.(ts|tsx)$/.test(name))
    .sort();
  assert.deepEqual(remaining, [
    'AuthWorkspaceModal.tsx',
    'MeasurementCodeDialog.tsx',
    'MeasurementRemovalDialog.tsx',
    'ProjectWorkspace.tsx',
    'SystemGovernanceView.tsx',
    'TemplateLibraryStudio.tsx',
    'useMediaQuery.ts',
  ]);
});

test('version label helpers deduplicate revision numbers, avoid nested parentheses, and filter PDF self-diff baselines', async () => {
  const { CHECK_SEND, PDF_STUDIO } = await import('../ui/copy/terms.ts');
  const compare = await import('../ui/editor/check/compareHelpers.ts');
  const pdf = await import('../ui/editor/check/pdfHelpers.ts');

  assert.equal(compare.formatRevisionLabel('Rev 4.0', 4), 'Rev 4.0');
  assert.equal(compare.formatRevisionLabel('Rev #4', 4), 'Rev #4');
  assert.equal(compare.formatRevisionLabel('Rev 1.0 (Demo Fixture)', 1), 'Rev 1.0 (Demo Fixture)');
  assert.equal(compare.formatRevisionLabel('Proto fit', 4), 'Proto fit · Rev 4');
  assert.equal(compare.formatRevisionLabel('Rev 1.0', 4), 'Rev 1.0 · Rev 4');
  assert.equal(compare.formatRevisionLabel('', 3), 'Rev 3.0');

  assert.equal(compare.formatComparisonColumnLabel('Before', 'Rev 4.0'), 'Before · Rev 4.0');
  assert.equal(compare.formatComparisonColumnLabel('After', 'Working draft'), 'After · Working draft');
  assert.equal(
    compare.formatComparisonColumnLabel('Before', 'Rev 1.0 (Demo Fixture)'),
    'Before · Rev 1.0 (Demo Fixture)',
  );
  assert.equal(compare.formatComparisonColumnLabel('Before', ''), 'Before');

  // Filtering currentSourceRef out of PDF changelog baselines
  const singleRev = [{ id: 'rev-1', revisionLabel: 'Rev 1.0', revisionNumber: 1 }];
  const revOnlySelf = pdf.getAvailableChangelogBaselines({
    sourceType: 'revision_snapshot',
    sourceReferenceId: 'rev-1',
    revisions: singleRev,
    submissions: [],
    isExternalStaffSnapshotReader: false,
  });
  assert.equal(revOnlySelf.currentSourceRef, 'revision:rev-1');
  assert.equal(revOnlySelf.allOptionsCount, 1);
  assert.deepEqual(revOnlySelf.baselineOptions, []);
  assert.equal(revOnlySelf.defaultBaseline, undefined);

  const twoRevsAndSub = pdf.getAvailableChangelogBaselines({
    sourceType: 'revision_snapshot',
    sourceReferenceId: 'rev-2',
    revisions: [
      { id: 'rev-2', revisionLabel: 'Rev 2.0', revisionNumber: 2 },
      { id: 'rev-1', revisionLabel: 'Rev 1.0', revisionNumber: 1 },
    ],
    submissions: [{ id: 'sub-1', submittedRevision: 1 }],
    isExternalStaffSnapshotReader: false,
  });
  assert.deepEqual(
    twoRevsAndSub.baselineOptions.map((o) => o.ref),
    ['revision:rev-1', 'submission:sub-1'],
  );
  assert.equal(twoRevsAndSub.baselineOptions[0]?.label, 'Rev 1.0');
  assert.equal(twoRevsAndSub.defaultBaseline, 'revision:rev-1');

  const subSelfFiltered = pdf.getAvailableChangelogBaselines({
    sourceType: 'submitted_snapshot',
    sourceReferenceId: 'sub-1',
    revisions: [],
    submissions: [{ id: 'sub-1', submittedRevision: 1 }],
    isExternalStaffSnapshotReader: true,
  });
  assert.equal(subSelfFiltered.currentSourceRef, 'submission:sub-1');
  assert.deepEqual(subSelfFiltered.baselineOptions, []);

  for (const text of [CHECK_SEND.restoreFailed, PDF_STUDIO.changelogNoAlternateBaselines]) {
    const grade = fleschKincaidGrade(text);
    assert.ok(grade <= 6, `new copy grade ${grade.toFixed(1)} > 6: "${text}"`);
  }
});
