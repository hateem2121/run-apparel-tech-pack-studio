import assert from 'node:assert/strict';
import test from 'node:test';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine.ts';
import { createUserTraceableNumber, type SizeEntry, type TechPackProject } from '../domain/schemas.ts';
import { applyPomUpdate } from '../ui/editor/measurements/applyPomUpdate.ts';
import { must } from './testHelpers.ts';

const NOW = '2026-12-03T10:00:00.000Z';
const ACTOR = 'usr_cust_alpha_01';

/** A demo T-shirt with sizes S, M (starting size), L and XL. */
function packWithFourSizes(): TechPackProject {
  const project = createFictionalDemoProjectFixture('basic_knit_tshirt', ACTOR, 'org_customer_alpha', NOW);
  const sizes: SizeEntry[] = ['S', 'M', 'L', 'XL'].map((code, index) => ({
    id: `sz_${code}`,
    code,
    label: code,
    sortOrder: index,
    isBaseSize: code === 'M',
  }));
  return { ...project, sizeSystem: { ...project.sizeSystem, sizes } };
}

function incrementalRow(project: TechPackProject) {
  const row = project.pointsOfMeasure.find((pom) => pom.gradingMethod === 'incremental');
  assert.ok(row, 'the demo pack has a measurement that grows by the same step');
  return row;
}

test('applyPomUpdate regrades the other sizes when the starting size changes', () => {
  const project = packWithFourSizes();
  const row = incrementalRow(project);
  const next = applyPomUpdate(
    project,
    row.id,
    (pom) => ({ ...pom, stepIncrement: 2.5, baseSizeValue: createUserTraceableNumber(52.5, ACTOR, NOW) }),
    ACTOR,
    NOW,
  );
  const graded = must(next.pointsOfMeasure.find((pom) => pom.id === row.id));
  assert.equal(graded.baseSizeValue.value, 52.5);
  assert.equal(graded.gradedValues.S?.value, 50);
  assert.equal(graded.gradedValues.L?.value, 55);
  assert.equal(graded.gradedValues.XL?.value, 57.5);
  assert.equal(next.updatedAt, NOW);
});

test('applyPomUpdate leaves other measurements untouched', () => {
  const project = packWithFourSizes();
  const row = incrementalRow(project);
  const next = applyPomUpdate(project, row.id, (pom) => ({ ...pom, notes: 'Check at fit' }), ACTOR, NOW);
  for (const [index, pom] of next.pointsOfMeasure.entries()) {
    if (pom.id === row.id) assert.equal(pom.notes, 'Check at fit');
    else assert.equal(pom, project.pointsOfMeasure[index], `${pom.pomCode} is the same object`);
  }
});

test('a change that changes nothing returns the same pack', () => {
  const project = packWithFourSizes();
  const row = incrementalRow(project);
  assert.equal(
    applyPomUpdate(project, row.id, (pom) => pom, ACTOR, NOW),
    project,
  );
  assert.equal(
    applyPomUpdate(project, 'no_such_row', (pom) => ({ ...pom, notes: 'x' }), ACTOR, NOW),
    project,
  );
});

test('a typed value is stored as user supplied with the person and the time', async () => {
  const { setStartingValue } = await import('../ui/editor/measurements/applyPomUpdate.ts');
  const project = packWithFourSizes();
  const row = incrementalRow(project);
  const next = applyPomUpdate(project, row.id, (pom) => setStartingValue(pom, 52.5, ACTOR, NOW), ACTOR, NOW);
  const cell = must(next.pointsOfMeasure.find((pom) => pom.id === row.id)).baseSizeValue;
  assert.equal(cell.value, 52.5);
  assert.equal(cell.origin, 'user_supplied');
  assert.equal(cell.updatedBy, ACTOR);
  assert.equal(cell.updatedAt, NOW);
});

test('parseClipboardTable reads a 3 by 4 block copied from Excel', async () => {
  const { parseClipboardTable } = await import('../ui/editor/measurements/gridClipboard.ts');
  // Excel and Google Sheets copy tab-separated rows, Windows line ends and one
  // trailing line end; a quoted cell can hold a tab.
  const copied = '1\t2\t3\t4\r\n5\t"6\t6"\t7\t8\r\n9\t10\t11\t12\r\n';
  assert.deepEqual(parseClipboardTable(copied), [
    ['1', '2', '3', '4'],
    ['5', '6\t6', '7', '8'],
    ['9', '10', '11', '12'],
  ]);
  assert.deepEqual(parseClipboardTable('52.5\n53\n'), [['52.5'], ['53']]);
  assert.deepEqual(parseClipboardTable('"say ""hi"""'), [['say "hi"']]);
});

test('planPaste reads 52,5 as 52.5, keeps empty cells empty and rejects words', async () => {
  const { planPaste } = await import('../ui/editor/measurements/gridClipboard.ts');
  const project = packWithFourSizes();
  const rows = project.pointsOfMeasure;
  const columns = ['toleranceMinus', 'tolerancePlus', 'base'] as const;
  const plan = planPaste(
    { row: 0, column: 0 },
    [
      ['0,5', '0.5', '52,5'],
      ['', 'abc', '60'],
    ],
    rows,
    [...columns],
  );
  assert.deepEqual(plan.edits, [
    { pomId: rows[0].id, column: 'toleranceMinus', value: -0.5 },
    { pomId: rows[0].id, column: 'tolerancePlus', value: 0.5 },
    { pomId: rows[0].id, column: 'base', value: 52.5 },
    { pomId: rows[1].id, column: 'toleranceMinus', value: null },
    { pomId: rows[1].id, column: 'base', value: 60 },
  ]);
  assert.equal(plan.rejected.length, 1);
  assert.deepEqual({ ...plan.rejected[0], reason: undefined }, { row: 1, column: 1, text: 'abc', reason: undefined });
});

test('planPaste stops at the table edge', async () => {
  const { planPaste } = await import('../ui/editor/measurements/gridClipboard.ts');
  const project = packWithFourSizes();
  const rows = project.pointsOfMeasure.slice(0, 2);
  // From the last row and first column: "3" falls past the right edge, the second line past the bottom.
  const plan = planPaste(
    { row: 1, column: 0 },
    [
      ['1', '2', '3'],
      ['4', '5', '6'],
    ],
    rows,
    ['tolerancePlus', 'base'],
  );
  assert.deepEqual(
    plan.edits.map((edit) => [edit.pomId, edit.column, edit.value]),
    [
      [rows[1].id, 'tolerancePlus', 1],
      [rows[1].id, 'base', 2],
    ],
  );
  assert.equal(plan.rejected.length, 0);
});

test('planPaste refuses sizes that are worked out from a rule', async () => {
  const { planPaste } = await import('../ui/editor/measurements/gridClipboard.ts');
  const project = packWithFourSizes();
  const row = incrementalRow(project);
  const plan = planPaste({ row: 0, column: 0 }, [['50']], [row], [{ size: 'S' }]);
  assert.equal(plan.edits.length, 0);
  assert.match(plan.rejected[0].reason, /worked out/);
});

test('planFillDown copies one value to the rows below', async () => {
  const { planFillDown } = await import('../ui/editor/measurements/gridClipboard.ts');
  const project = packWithFourSizes();
  const rows = project.pointsOfMeasure
    .slice(0, 3)
    .map((pom, index) => (index === 0 ? { ...pom, tolerancePlus: createUserTraceableNumber(0.75, ACTOR, NOW) } : pom));
  const edits = planFillDown({ row: 0, column: 0 }, 2, rows, ['tolerancePlus']);
  assert.deepEqual(edits, [
    { pomId: rows[1].id, column: 'tolerancePlus', value: 0.75 },
    { pomId: rows[2].id, column: 'tolerancePlus', value: 0.75 },
  ]);
});

test('applyCellEdits writes every cell and works the other sizes out once', async () => {
  const { applyCellEdits } = await import('../ui/editor/measurements/gridClipboard.ts');
  const project = packWithFourSizes();
  const row = { ...incrementalRow(project), stepIncrement: 2.5 };
  const start = { ...project, pointsOfMeasure: project.pointsOfMeasure.map((pom) => (pom.id === row.id ? row : pom)) };
  const next = applyCellEdits(
    start,
    [
      { pomId: row.id, column: 'base', value: 52.5 },
      { pomId: row.id, column: 'tolerancePlus', value: 1 },
    ],
    ACTOR,
    NOW,
  );
  const saved = must(next.pointsOfMeasure.find((pom) => pom.id === row.id));
  assert.equal(saved.baseSizeValue.value, 52.5);
  assert.equal(saved.tolerancePlus.value, 1);
  assert.equal(saved.gradedValues.L?.value, 55);
});

test('undo then redo returns the same pack', async () => {
  const { createUndoStack } = await import('../ui/editor/undoStack.ts');
  const stack = createUndoStack<string>();
  stack.push('A');
  assert.equal(stack.canUndo(), true);
  assert.equal(stack.undo('B'), 'A');
  assert.equal(stack.canRedo(), true);
  assert.equal(stack.redo('A'), 'B');
  assert.equal(stack.undo('B'), 'A');
  stack.push('A');
  assert.equal(stack.canRedo(), false, 'a new change clears redo');
});

test('the undo stack drops the oldest step after 100', async () => {
  const { createUndoStack } = await import('../ui/editor/undoStack.ts');
  const stack = createUndoStack<number>();
  for (let step = 0; step < 105; step++) stack.push(step);
  let current = 105;
  let undone = 0;
  while (stack.canUndo()) {
    current = must(stack.undo(current));
    undone++;
  }
  assert.equal(undone, 100);
  assert.equal(current, 5);
});

test('one allowed difference sets both sides, the lower one as a minus', async () => {
  const { setAllowedDifference } = await import('../ui/editor/measurements/applyPomUpdate.ts');
  const row = incrementalRow(packWithFourSizes());
  const next = setAllowedDifference(row, 1, ACTOR, NOW);
  assert.equal(next.toleranceMinus.value, -1);
  assert.equal(next.tolerancePlus.value, 1);
  const cleared = setAllowedDifference(row, null, ACTOR, NOW);
  assert.equal(cleared.toleranceMinus.value, null);
  assert.equal(cleared.tolerancePlus.value, null);
});
