import assert from 'node:assert/strict';
import test from 'node:test';
import type { PhotoAnnotation } from '../domain/sampleSchemas';
import {
  arrowEndHandleKey,
  arrowStartHandleKey,
  buildKeyboardAnnotation,
  clampMarkupPct,
  clampMarkupPoint,
  cycleRovingFocusKey,
  formatMarkupPct,
  getPhotoMarkupHandles,
  getPhotoMarkupNudgeDelta,
  nudgeMarkupPoint,
  nudgePhotoAnnotation,
  PHOTO_MARKUP_DEFAULT_ARROW_OFFSET,
  PHOTO_MARKUP_FINE_NUDGE_STEP,
  PHOTO_MARKUP_NUDGE_STEP,
  pinHandleKey,
  resolveRovingFocusKey,
  updatePhotoAnnotationCoord,
} from '../ui/editor/samples/photoMarkupKeyboard';
import { must } from './testHelpers';

test('clampMarkupPct, clampMarkupPoint, and formatMarkupPct keep coordinates within 0..100', () => {
  assert.equal(clampMarkupPct(-12), 0);
  assert.equal(clampMarkupPct(145.6), 100);
  assert.equal(clampMarkupPct(Number.NaN), 0);
  assert.equal(clampMarkupPct(33.336), 33.34);

  assert.deepEqual(clampMarkupPoint({ x: -5, y: 108 }), { x: 0, y: 100 });
  assert.deepEqual(clampMarkupPoint({ x: 42.5, y: 18 }), { x: 42.5, y: 18 });

  assert.equal(formatMarkupPct(50), '50');
  assert.equal(formatMarkupPct(50.5), '50.5');
  assert.equal(formatMarkupPct(104), '100');
});

test('getPhotoMarkupNudgeDelta and nudgeMarkupPoint support 2% steps, 0.5% Shift fine steps, and clamping', () => {
  assert.deepEqual(getPhotoMarkupNudgeDelta('ArrowRight', false), { dx: PHOTO_MARKUP_NUDGE_STEP, dy: 0 });
  assert.deepEqual(getPhotoMarkupNudgeDelta('ArrowLeft', false), { dx: -PHOTO_MARKUP_NUDGE_STEP, dy: 0 });
  assert.deepEqual(getPhotoMarkupNudgeDelta('ArrowUp', false), { dx: 0, dy: -PHOTO_MARKUP_NUDGE_STEP });
  assert.deepEqual(getPhotoMarkupNudgeDelta('ArrowDown', false), { dx: 0, dy: PHOTO_MARKUP_NUDGE_STEP });
  assert.deepEqual(getPhotoMarkupNudgeDelta('ArrowRight', true), { dx: PHOTO_MARKUP_FINE_NUDGE_STEP, dy: 0 });
  assert.deepEqual(getPhotoMarkupNudgeDelta('ArrowUp', true), { dx: 0, dy: -PHOTO_MARKUP_FINE_NUDGE_STEP });
  assert.equal(getPhotoMarkupNudgeDelta('Enter', false), null);

  assert.deepEqual(nudgeMarkupPoint({ x: 50, y: 50 }, 'ArrowRight', false), { x: 52, y: 50 });
  assert.deepEqual(nudgeMarkupPoint({ x: 50, y: 50 }, 'ArrowUp', true), { x: 50, y: 49.5 });
  assert.deepEqual(nudgeMarkupPoint({ x: 99, y: 1 }, 'ArrowRight', false), { x: 100, y: 1 });
  assert.deepEqual(nudgeMarkupPoint({ x: 1, y: 0.2 }, 'ArrowUp', true), { x: 1, y: 0 });
  assert.equal(nudgeMarkupPoint({ x: 50, y: 50 }, 'Space', false), null);
});

test('buildKeyboardAnnotation creates pins and clamped default-length arrows at the reticle point', () => {
  const pin = buildKeyboardAnnotation('pin', { x: 24, y: 68 }, 1, 'ann_pin_1');
  assert.deepEqual(pin, {
    id: 'ann_pin_1',
    kind: 'pin',
    number: 1,
    x: 24,
    y: 68,
    note: '',
  });

  const arrow = buildKeyboardAnnotation('arrow', { x: 40, y: 30 }, 2, 'ann_arrow_2');
  assert.deepEqual(arrow, {
    id: 'ann_arrow_2',
    kind: 'arrow',
    number: 2,
    x: 40,
    y: 30,
    x2: 40 + PHOTO_MARKUP_DEFAULT_ARROW_OFFSET,
    y2: 30 + PHOTO_MARKUP_DEFAULT_ARROW_OFFSET,
    note: '',
  });

  // Near bottom-right corner: arrow tip clamps cleanly to 100
  const cornerArrow = buildKeyboardAnnotation('arrow', { x: 95, y: 98 }, 3, 'ann_arrow_3');
  assert.equal(cornerArrow.x, 95);
  assert.equal(cornerArrow.y, 98);
  assert.equal(cornerArrow.x2, 100);
  assert.equal(cornerArrow.y2, 100);
});

test('getPhotoMarkupHandles enumerates handles in order, hides arrow tips in read-only mode, and supports roving focus cycling', () => {
  const annotations: PhotoAnnotation[] = [
    { id: 'p1', kind: 'pin', number: 1, x: 20, y: 30, note: 'Collar' },
    { id: 'a2', kind: 'arrow', number: 2, x: 60, y: 40, x2: 70, y2: 50, note: 'Sleeve' },
  ];

  const editableHandles = getPhotoMarkupHandles(annotations, false);
  assert.deepEqual(
    editableHandles.map((h) => h.key),
    [pinHandleKey('p1'), arrowStartHandleKey('a2'), arrowEndHandleKey('a2')],
  );

  const readOnlyHandles = getPhotoMarkupHandles(annotations, true);
  assert.deepEqual(
    readOnlyHandles.map((h) => h.key),
    [pinHandleKey('p1'), arrowStartHandleKey('a2')],
  );

  const keys = editableHandles.map((h) => h.key);
  assert.equal(resolveRovingFocusKey(keys, null, null), pinHandleKey('p1'));
  assert.equal(resolveRovingFocusKey(keys, null, arrowStartHandleKey('a2')), arrowStartHandleKey('a2'));
  assert.equal(cycleRovingFocusKey(keys, pinHandleKey('p1'), 1), arrowStartHandleKey('a2'));
  assert.equal(cycleRovingFocusKey(keys, arrowEndHandleKey('a2'), 1), pinHandleKey('p1'));
  assert.equal(cycleRovingFocusKey(keys, pinHandleKey('p1'), -1), arrowEndHandleKey('a2'));
});

test('nudgePhotoAnnotation moves pins, arrow tails, and arrow tips with clamping and read-only guard', () => {
  const annotations: PhotoAnnotation[] = [
    { id: 'p1', kind: 'pin', number: 1, x: 1, y: 50, note: '' },
    { id: 'a2', kind: 'arrow', number: 2, x: 60, y: 40, x2: 99, y2: 99.5, note: '' },
  ];
  const handles = getPhotoMarkupHandles(annotations, false);
  const pinHandle = must(
    handles.find((h) => h.key === pinHandleKey('p1')),
    'pin handle',
  );
  const tailHandle = must(
    handles.find((h) => h.key === arrowStartHandleKey('a2')),
    'arrow tail handle',
  );
  const tipHandle = must(
    handles.find((h) => h.key === arrowEndHandleKey('a2')),
    'arrow tip handle',
  );

  // Pin clamps at 0
  const movedPin = nudgePhotoAnnotation(annotations, pinHandle, -2, 0.5, false);
  assert.ok(movedPin.next);
  assert.equal(movedPin.next[0].x, 0);
  assert.equal(movedPin.next[0].y, 50.5);
  assert.match(movedPin.announcement, /Moved Pin 1 to 0%, 50\.5%\./);

  // Arrow tail moves x/y without altering x2/y2
  const movedTail = nudgePhotoAnnotation(annotations, tailHandle, 2, -2, false);
  assert.ok(movedTail.next);
  assert.equal(movedTail.next[1].x, 62);
  assert.equal(movedTail.next[1].y, 38);
  assert.equal(movedTail.next[1].x2, 99);
  assert.equal(movedTail.next[1].y2, 99.5);
  assert.match(movedTail.announcement, /Moved Arrow 2 tail to 62%, 38%\./);

  // Arrow tip moves x2/y2 and clamps at 100
  const movedTip = nudgePhotoAnnotation(annotations, tipHandle, 2, 2, false);
  assert.ok(movedTip.next);
  assert.equal(movedTip.next[1].x2, 100);
  assert.equal(movedTip.next[1].y2, 100);
  assert.match(movedTip.announcement, /Moved Arrow 2 tip to 100%, 100%\./);

  // Read-only blocks nudging
  const blocked = nudgePhotoAnnotation(annotations, pinHandle, 2, 0, true);
  assert.equal(blocked.next, null);
  assert.match(blocked.announcement, /read-only/i);
});

test('updatePhotoAnnotationCoord updates and clamps single-pointer coordinate edits', () => {
  const annotations: PhotoAnnotation[] = [
    { id: 'a1', kind: 'arrow', number: 1, x: 20, y: 30, x2: 40, y2: 50, note: '' },
  ];
  const afterX = updatePhotoAnnotationCoord(annotations, 'a1', 'x', 115);
  assert.equal(afterX[0].x, 100);

  const afterY2 = updatePhotoAnnotationCoord(afterX, 'a1', 'y2', -8);
  assert.equal(afterY2[0].y2, 0);

  const afterX2 = updatePhotoAnnotationCoord(afterY2, 'a1', 'x2', 72.5);
  assert.equal(afterX2[0].x2, 72.5);
});
