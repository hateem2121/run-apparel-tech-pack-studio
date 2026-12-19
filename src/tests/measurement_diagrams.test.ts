import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInitialCategoryStructures } from '../domain/categories';
import {
  ProductCategoryIdSchema,
  TechnicalDrawingDocSchema,
  createMissingTraceableNumber,
  type PointOfMeasure,
} from '../domain/schemas';
import {
  getCategoryDiagramSpec,
  resolvePomCalloutLine,
} from '../ui/art/measurementDiagrams';

const NOW = '2026-12-17T00:00:00.000Z';

function makePom(code: string, name: string): PointOfMeasure {
  return {
    id: `pom_${code}`,
    pomCode: code,
    name,
    measurementMethod: '',
    dimensionType: 'finished_garment',
    unit: 'cm',
    toleranceMinus: createMissingTraceableNumber('usr_1', NOW),
    tolerancePlus: createMissingTraceableNumber('usr_1', NOW),
    gradingMethod: 'manual',
    stepIncrement: null,
    baseSizeValue: createMissingTraceableNumber('usr_1', NOW),
    gradedValues: {},
    linkedDrawingAnnotationIds: [],
    notes: '',
  };
}

test('all 11 garment categories have distinct non-empty front and back SVG silhouettes', () => {
  const categories = ProductCategoryIdSchema.options;
  assert.equal(categories.length, 11);

  const frontSignatures = new Map<string, string>();
  for (const cat of categories) {
    const spec = getCategoryDiagramSpec(cat);
    assert.ok(spec.frontPaths.length >= 2, `${cat} must define front silhouette + detail paths`);
    assert.ok(spec.backPaths.length >= 2, `${cat} must define back silhouette + detail paths`);
    frontSignatures.set(cat, spec.frontPaths.map(p => p.d).join('|'));
  }

  // Distinct silhouettes across key apparel families
  assert.notEqual(frontSignatures.get('hoodies_sweatshirts'), frontSignatures.get('tshirts_polos'));
  assert.notEqual(frontSignatures.get('jackets_outerwear'), frontSignatures.get('tshirts_polos'));
  assert.notEqual(frontSignatures.get('jackets_outerwear'), frontSignatures.get('hoodies_sweatshirts'));
  assert.notEqual(frontSignatures.get('jerseys_uniforms'), frontSignatures.get('tshirts_polos'));
  assert.notEqual(frontSignatures.get('activewear_compression'), frontSignatures.get('tshirts_polos'));
  assert.notEqual(frontSignatures.get('shorts_trousers_leggings'), frontSignatures.get('tshirts_polos'));
  assert.notEqual(frontSignatures.get('caps_headwear'), frontSignatures.get('bags_packs'));
  assert.notEqual(frontSignatures.get('sewn_accessories'), frontSignatures.get('bags_packs'));
});

test('resolvePomCalloutLine maps chest, length, sleeve, waist, and inseam to distinct garment zones', () => {
  const chest = resolvePomCalloutLine('jackets_outerwear', makePom('POM-O01', 'Chest Width (1/2) Below Armhole'));
  const length = resolvePomCalloutLine('jackets_outerwear', makePom('POM-O02', 'Center Back Length from Neck Seam to Hem'));
  const sleeve = resolvePomCalloutLine('jackets_outerwear', makePom('POM-O03', 'Sleeve Length from Center Back Neck'));

  // Chest is horizontal, Length is vertical, Sleeve spans out to cuff
  assert.ok(Math.abs(chest.x2 - chest.x1) > Math.abs(chest.y2 - chest.y1), 'Chest arrow should be horizontal');
  assert.ok(Math.abs(length.y2 - length.y1) > Math.abs(length.x2 - length.x1), 'Length arrow should be vertical');
  assert.notDeepEqual(
    [chest.x1, chest.y1, chest.x2, chest.y2],
    [sleeve.x1, sleeve.y1, sleeve.x2, sleeve.y2],
  );

  const waist = resolvePomCalloutLine('shorts_trousers_leggings', makePom('POM-B01', 'Relaxed Waist Width'));
  const inseam = resolvePomCalloutLine('shorts_trousers_leggings', makePom('POM-B03', 'Inseam Length'));
  assert.ok(Math.abs(waist.x2 - waist.x1) > Math.abs(waist.y2 - waist.y1));
  assert.ok(Math.abs(inseam.y2 - inseam.y1) > Math.abs(inseam.x2 - inseam.x1));
});

test('buildInitialCategoryStructures hydrates starter drawings with visible vectors and real POM arrow positions', () => {
  const struct = buildInitialCategoryStructures('jackets_outerwear', 'usr_1', NOW, 'in');
  const front = struct.drawings[0];
  assert.ok(front.vectorObjects.length >= 2, 'Starter front drawing must include hydrated vector silhouette');
  assert.ok(front.vectorObjects.some(o => o.visible));
  assert.ok(front.annotations.length >= 2);
  // Not hardcoded dummy (250,180)->(550,180)
  const a0 = front.annotations[0];
  const a1 = front.annotations[1];
  assert.notEqual(`${a0.anchorX},${a0.anchorY},${a0.targetX},${a0.targetY}`, '250,180,550,180');
  assert.notEqual(
    `${a0.anchorX},${a0.anchorY},${a0.targetX},${a0.targetY}`,
    `${a1.anchorX},${a1.anchorY},${a1.targetX},${a1.targetY}`,
  );

  // TechnicalDrawingDoc supports optional backgroundAssetId for custom photo pinning
  const withPhoto = TechnicalDrawingDocSchema.parse({
    ...front,
    backgroundAssetId: 'ast_custom_photo_1',
  });
  assert.equal(withPhoto.backgroundAssetId, 'ast_custom_photo_1');
});
