import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PRODUCT_CATEGORY_CATALOG } from '../domain/categories.ts';
import type { ProductCategoryId } from '../domain/schemas.ts';

// Plan 2, Task 4: one line drawing per kind of product, for the new-pack flow
// and the Projects home.
const { GARMENT_ART, GarmentPicture } = await import('../ui/art/garments.tsx');

const categoryIds = Object.keys(PRODUCT_CATEGORY_CATALOG) as ProductCategoryId[];
const draw = (categoryId: ProductCategoryId) => renderToStaticMarkup(createElement(GarmentPicture, { categoryId }));

test('every kind of product the studio offers has a picture', () => {
  assert.equal(categoryIds.length, 11);
  for (const id of categoryIds) assert.ok(GARMENT_ART[id], `no picture for ${id}`);
  assert.deepEqual(
    Object.keys(GARMENT_ART).sort(),
    [...categoryIds].sort(),
    'a picture for a kind the studio does not offer',
  );
});

test('every picture has a plain name, read out as an image', () => {
  const names = new Set<string>();
  for (const id of categoryIds) {
    const markup = draw(id);
    assert.match(markup, /^<svg[^>]* role="img"/, `${id}: not marked as an image`);
    const name = markup.match(/aria-label="([^"]*)"/)?.[1] ?? '';
    assert.ok(name.trim().length > 0, `${id}: no name`);
    assert.ok(!/[_]|svg|icon/i.test(name), `${id}: "${name}" is not a plain name`);
    names.add(name);
  }
  assert.equal(names.size, categoryIds.length, 'two pictures share a name');
});

test('no two pictures are the same drawing', () => {
  const drawings = new Map<string, ProductCategoryId>();
  for (const id of categoryIds) {
    const shape = draw(id).replace(/aria-label="[^"]*"/, '');
    assert.ok(!drawings.has(shape), `${id} is drawn the same as ${drawings.get(shape)}`);
    drawings.set(shape, id);
  }
});

test('ink lines only: no fill colours, the line takes the text colour', () => {
  for (const id of categoryIds) {
    const markup = draw(id);
    assert.ok(!/fill="(?!none)[^"]*"/.test(markup), `${id}: has a fill colour`);
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(markup), `${id}: has a fixed colour`);
    assert.match(markup, /stroke="currentColor"/, `${id}: line does not follow the text colour`);
    assert.ok(/<(path|circle|rect|ellipse|line)\b/.test(markup), `${id}: nothing drawn`);
  }
});

test('a picture inside something already named can be hidden from screen readers', () => {
  const markup = renderToStaticMarkup(
    createElement(GarmentPicture, { categoryId: 'hoodies_sweatshirts', decorative: true }),
  );
  assert.match(markup, /aria-hidden="true"/);
  assert.ok(!/role="img"/.test(markup));
});
