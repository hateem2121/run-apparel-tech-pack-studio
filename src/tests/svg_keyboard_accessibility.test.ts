import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialCategoryStructures } from '../domain/categories';
import { createMissingTraceableString, type TechPackProject } from '../domain/schemas';
import { updatePin } from '../ui/editor/drawings/drawingChanges';
import { clampArtboardPoint } from '../ui/editor/useSvgCanvasKeyboard';

const NOW = '2026-12-18T00:00:00.000Z';

test('clampArtboardPoint keeps nudged coordinates within artboard bounds', () => {
  assert.deepEqual(clampArtboardPoint(-25, 700, 1000, 620), { x: 0, y: 620 });
  assert.deepEqual(clampArtboardPoint(1040, -10, 1000, 620), { x: 1000, y: 0 });
  assert.deepEqual(clampArtboardPoint(480.4, 210.6, 1000, 620), { x: 480, y: 211 });
});

test('updatePin updates both anchorX/anchorY and targetX/targetY badge coordinates', () => {
  const structures = buildInitialCategoryStructures('hoodies_sweatshirts', 'usr_1', NOW, 'cm');
  const project = {
    id: 'prj_test',
    revisionNumber: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ownerUserId: 'usr_1',
    style: {
      styleCode: 'TST-01',
      styleName: 'Test Hoodie',
      categoryId: 'hoodies_sweatshirts' as const,
      season: createMissingTraceableString('usr_1', NOW),
      gender: createMissingTraceableString('usr_1', NOW),
      fitProfile: createMissingTraceableString('usr_1', NOW),
      targetDemographic: createMissingTraceableString('usr_1', NOW),
      brandName: createMissingTraceableString('usr_1', NOW),
      designNotes: '',
    },
    sizeSystem: structures.sizeSystem,
    pointsOfMeasure: structures.pointsOfMeasure,
    bomEntries: structures.bomEntries,
    constructionSpecs: structures.constructionSpecs,
    colorways: [],
    drawings: structures.drawings,
    customSections: [],
  } as unknown as TechPackProject;

  const drawing = project.drawings[0];
  const pin = drawing.annotations[0];
  assert.ok(pin, 'starter drawing has at least one pin');

  const updated = updatePin(
    project,
    drawing.id,
    pin.id,
    { anchorX: 320, anchorY: 240, targetX: 780, targetY: 140 },
    NOW,
  );
  const nextPin = updated.drawings[0].annotations.find((a) => a.id === pin.id);
  assert.equal(nextPin?.anchorX, 320);
  assert.equal(nextPin?.anchorY, 240);
  assert.equal(nextPin?.targetX, 780);
  assert.equal(nextPin?.targetY, 140);
});
