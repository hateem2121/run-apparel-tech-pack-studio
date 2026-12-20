import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import {
  clampArtboardPoint,
  cycleRovingFocusKey,
  deleteDrawingObjectByKeyboard,
  getDrawingCanvasEntities,
  getNudgeDelta,
  nudgeDrawingEntity,
  objectEntityKey,
  pinAnchorEntityKey,
  pinTargetEntityKey,
  resolveRovingFocusKey,
} from '../ui/editor/drawings/canvasKeyboard';
import { must } from './testHelpers';

const NOW = '2026-12-18T00:00:00.000Z';

function makeStarterDrawing() {
  const struct = buildInitialCategoryStructures('hoodies_sweatshirts', 'usr_1', NOW, 'cm');
  return struct.drawings[0];
}

test('getDrawingCanvasEntities lists visible objects in layer order followed by pin anchors and badges', () => {
  const drawing = makeStarterDrawing();
  const entities = getDrawingCanvasEntities(drawing);

  const objectEntities = entities.filter((e) => e.kind === 'object');
  const pinAnchors = entities.filter((e) => e.kind === 'pin_anchor');
  const pinTargets = entities.filter((e) => e.kind === 'pin_target');

  assert.ok(objectEntities.length >= 2);
  assert.equal(pinAnchors.length, drawing.annotations.length);
  assert.equal(pinTargets.length, drawing.annotations.length);
  assert.equal(objectEntities[0].key, objectEntityKey(objectEntities[0].id));
  assert.equal(pinAnchors[0].key, pinAnchorEntityKey(drawing.annotations[0].id));
  assert.equal(pinTargets[0].key, pinTargetEntityKey(drawing.annotations[0].id));

  // Hidden objects are excluded
  const hiddenFirst = {
    ...drawing,
    vectorObjects: drawing.vectorObjects.map((o, idx) => (idx === 0 ? { ...o, visible: false } : o)),
  };
  const nextEntities = getDrawingCanvasEntities(hiddenFirst);
  assert.equal(
    nextEntities.some((e) => e.key === objectEntityKey(drawing.vectorObjects[0].id)),
    false,
  );
});

test('roving focus key resolves and cycles with wrap-around', () => {
  const keys = ['a', 'b', 'c'];
  assert.equal(resolveRovingFocusKey(keys, null, null), 'a');
  assert.equal(resolveRovingFocusKey(keys, null, 'b'), 'b');
  assert.equal(resolveRovingFocusKey(keys, 'c', 'b'), 'c');
  assert.equal(resolveRovingFocusKey(keys, 'missing', 'b'), 'b');
  assert.equal(resolveRovingFocusKey([], 'a', null), null);

  assert.equal(cycleRovingFocusKey(keys, 'a', 1), 'b');
  assert.equal(cycleRovingFocusKey(keys, 'c', 1), 'a');
  assert.equal(cycleRovingFocusKey(keys, 'a', -1), 'c');
  assert.equal(cycleRovingFocusKey(keys, 'b', -1), 'a');
});

test('getNudgeDelta and clampArtboardPoint support grid steps, Shift fine steps, and clamping', () => {
  assert.deepEqual(getNudgeDelta('ArrowRight', 20, false), { dx: 20, dy: 0 });
  assert.deepEqual(getNudgeDelta('ArrowLeft', 20, false), { dx: -20, dy: 0 });
  assert.deepEqual(getNudgeDelta('ArrowUp', 20, false), { dx: 0, dy: -20 });
  assert.deepEqual(getNudgeDelta('ArrowDown', 20, false), { dx: 0, dy: 20 });
  assert.deepEqual(getNudgeDelta('ArrowRight', 20, true), { dx: 2, dy: 0 });
  assert.deepEqual(getNudgeDelta('ArrowUp', 20, true, 4), { dx: 0, dy: -4 });
  assert.equal(getNudgeDelta('Enter', 20, false), null);

  assert.deepEqual(clampArtboardPoint({ x: -15, y: 700 }, 1000, 620), { x: 0, y: 620 });
  assert.deepEqual(clampArtboardPoint({ x: 1200, y: -5 }, 1000, 620), { x: 1000, y: 0 });
});

test('nudgeDrawingEntity moves unlocked shapes, pin anchors, and pin badges and updates coordinates', () => {
  const drawing = makeStarterDrawing();
  const entities = getDrawingCanvasEntities(drawing);

  const shape = entities.find((e) => e.kind === 'object' && !e.locked);
  assert.ok(shape && shape.kind === 'object');
  const movedShape = nudgeDrawingEntity(drawing, shape, 20, -10, false);
  assert.ok(movedShape.next);
  const updatedShape = movedShape.next.vectorObjects.find((o) => o.id === shape.id);
  assert.equal(updatedShape?.x, shape.object.x + 20);
  assert.equal(updatedShape?.y, shape.object.y - 10);
  assert.match(movedShape.announcement, /Moved .* to /);

  const anchor = entities.find((e) => e.kind === 'pin_anchor');
  assert.ok(anchor && anchor.kind === 'pin_anchor');
  const movedAnchor = nudgeDrawingEntity(drawing, anchor, 20, 20, false);
  assert.ok(movedAnchor.next);
  const updatedAnchor = movedAnchor.next.annotations.find((a) => a.id === anchor.pinId);
  assert.equal(updatedAnchor?.anchorX, Math.min(drawing.artboard.width, Math.round(anchor.annotation.anchorX + 20)));
  assert.equal(updatedAnchor?.anchorY, Math.min(drawing.artboard.height, Math.round(anchor.annotation.anchorY + 20)));

  const target = entities.find((e) => e.kind === 'pin_target');
  assert.ok(target && target.kind === 'pin_target');
  const movedTarget = nudgeDrawingEntity(drawing, target, -20, 10, false);
  assert.ok(movedTarget.next);
  const updatedTarget = movedTarget.next.annotations.find((a) => a.id === target.pinId);
  assert.equal(updatedTarget?.targetX, Math.max(0, Math.round(target.annotation.targetX - 20)));
  assert.equal(updatedTarget?.targetY, Math.min(drawing.artboard.height, Math.round(target.annotation.targetY + 10)));
});

test('nudgeDrawingEntity and deleteDrawingObjectByKeyboard respect isReadOnly, layer.locked, and obj.locked', () => {
  const drawing = makeStarterDrawing();
  const entities = getDrawingCanvasEntities(drawing);
  const shape = entities.find((e) => e.kind === 'object');
  assert.ok(shape && shape.kind === 'object');

  // Read-only guard
  const roNudge = nudgeDrawingEntity(drawing, shape, 20, 0, true);
  assert.equal(roNudge.next, null);
  assert.match(roNudge.announcement, /read-only/i);

  const roDelete = deleteDrawingObjectByKeyboard(drawing, shape.id, true);
  assert.equal(roDelete.next, null);
  assert.match(roDelete.announcement, /read-only/i);

  // Object locked guard
  const lockedObjDoc = {
    ...drawing,
    vectorObjects: drawing.vectorObjects.map((o) => (o.id === shape.id ? { ...o, locked: true } : o)),
  };
  const lockedObjEntity = must(
    getDrawingCanvasEntities(lockedObjDoc).find((e) => e.key === shape.key),
    'locked object entity',
  );
  const lockedObjNudge = nudgeDrawingEntity(lockedObjDoc, lockedObjEntity, 20, 0, false);
  assert.equal(lockedObjNudge.next, null);
  assert.match(lockedObjNudge.announcement, /locked/i);

  const lockedObjDelete = deleteDrawingObjectByKeyboard(lockedObjDoc, shape.id, false);
  assert.equal(lockedObjDelete.next, null);
  assert.match(lockedObjDelete.announcement, /locked/i);

  // Layer locked guard
  const lockedLayerDoc = {
    ...drawing,
    layers: drawing.layers.map((l) => (l.id === shape.object.layerId ? { ...l, locked: true } : l)),
  };
  const lockedLayerEntity = must(
    getDrawingCanvasEntities(lockedLayerDoc).find((e) => e.key === shape.key),
    'locked layer entity',
  );
  const lockedLayerNudge = nudgeDrawingEntity(lockedLayerDoc, lockedLayerEntity, 20, 0, false);
  assert.equal(lockedLayerNudge.next, null);
  assert.match(lockedLayerNudge.announcement, /locked/i);

  const lockedLayerDelete = deleteDrawingObjectByKeyboard(lockedLayerDoc, shape.id, false);
  assert.equal(lockedLayerDelete.next, null);
  assert.match(lockedLayerDelete.announcement, /locked/i);

  // Unlocked delete succeeds
  const deleted = deleteDrawingObjectByKeyboard(drawing, shape.id, false);
  assert.ok(deleted.next);
  assert.equal(
    deleted.next.vectorObjects.some((o) => o.id === shape.id),
    false,
  );
  assert.match(deleted.announcement, /Deleted/);
});
