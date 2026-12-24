import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { computeArrowPanStep, measureScrollState, ScrollableRegion } from '../ui/components/ScrollableRegion.tsx';

test('measureScrollState reports no fades when content fits within the viewport', () => {
  const state = measureScrollState({
    scrollLeft: 0,
    scrollWidth: 640,
    clientWidth: 640,
    scrollHeight: 200,
    clientHeight: 200,
  });

  assert.deepEqual(state, {
    isOverflowing: false,
    overflowsX: false,
    canScrollLeft: false,
    canScrollRight: false,
  });
});

test('measureScrollState transitions edge-fade flags across mount, scroll, and resize', () => {
  // Mount at scrollLeft=0 with horizontal overflow -> right fade only
  const atStart = measureScrollState({
    scrollLeft: 0,
    scrollWidth: 1200,
    clientWidth: 700,
    scrollHeight: 200,
    clientHeight: 200,
  });
  assert.deepEqual(atStart, {
    isOverflowing: true,
    overflowsX: true,
    canScrollLeft: false,
    canScrollRight: true,
  });

  // Scrolled into middle -> both fades visible
  const inMiddle = measureScrollState({
    scrollLeft: 250,
    scrollWidth: 1200,
    clientWidth: 700,
    scrollHeight: 200,
    clientHeight: 200,
  });
  assert.deepEqual(inMiddle, {
    isOverflowing: true,
    overflowsX: true,
    canScrollLeft: true,
    canScrollRight: true,
  });

  // Scrolled to right end -> left fade only
  const atEnd = measureScrollState({
    scrollLeft: 500,
    scrollWidth: 1200,
    clientWidth: 700,
    scrollHeight: 200,
    clientHeight: 200,
  });
  assert.deepEqual(atEnd, {
    isOverflowing: true,
    overflowsX: true,
    canScrollLeft: true,
    canScrollRight: false,
  });

  // Resized wider so content fits -> neither fade visible
  const afterResize = measureScrollState({
    scrollLeft: 0,
    scrollWidth: 1200,
    clientWidth: 1200,
    scrollHeight: 200,
    clientHeight: 200,
  });
  assert.deepEqual(afterResize, {
    isOverflowing: false,
    overflowsX: false,
    canScrollLeft: false,
    canScrollRight: false,
  });
});

test('measureScrollState keeps vertical-only overflow keyboard focusable without horizontal fades', () => {
  const verticalOnly = measureScrollState({
    scrollLeft: 0,
    scrollWidth: 500,
    clientWidth: 500,
    scrollHeight: 900,
    clientHeight: 400,
  });
  assert.deepEqual(verticalOnly, {
    isOverflowing: true,
    overflowsX: false,
    canScrollLeft: false,
    canScrollRight: false,
  });
});

test('computeArrowPanStep enforces a 40px minimum and scales with viewport quarter', () => {
  assert.equal(computeArrowPanStep(100), 40);
  assert.equal(computeArrowPanStep(160), 40);
  assert.equal(computeArrowPanStep(800), 200);
});

test('ScrollableRegion renders accessible non-interactive edge-fade overlays and surface token attribute', () => {
  const html = renderToStaticMarkup(
    <ScrollableRegion aria-label="Sample table" fadeSurface="wash" showScrollHint data-testid="sample-scroll">
      <table>
        <tbody>
          <tr>
            <td>Cell</td>
          </tr>
        </tbody>
      </table>
    </ScrollableRegion>,
  );

  assert.match(html, /data-scroll-region-wrapper=""/);
  assert.match(html, /data-fade-surface="wash"/);
  assert.match(html, /<section[^>]*aria-label="Sample table"[^>]*data-testid="sample-scroll"/);
  assert.match(html, /data-scroll-fade="left"/);
  assert.match(html, /data-scroll-fade="right"/);
  assert.match(html, /aria-hidden="true"[^>]*data-scroll-fade="left"/);
  assert.match(html, /aria-hidden="true"[^>]*data-scroll-fade="right"/);
  assert.match(html, /pointer-events-none/);
});

test('All four Materials tables adopt ScrollableRegion with showScrollHint and sticky first columns', () => {
  const materialsFiles = [
    'src/ui/editor/materials/MaterialsExpertTables.tsx',
    'src/ui/editor/materials/OrderQuantitiesSection.tsx',
    'src/ui/editor/materials/ColorwayMatrixSection.tsx',
  ];

  for (const relPath of materialsFiles) {
    const content = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.match(content, /import\s+\{\s*ScrollableRegion\s*\}\s+from/, `${relPath} must import ScrollableRegion`);
    assert.match(content, /<ScrollableRegion\b[\s\S]*showScrollHint/, `${relPath} must pass showScrollHint`);
    assert.match(content, /sticky left-0 z-10/, `${relPath} must pin the first column`);
    assert.doesNotMatch(content, /<div[^>]*overflow-x-auto/, `${relPath} must not use bare overflow-x-auto divs`);
  }

  const drawingCanvas = fs.readFileSync(path.resolve('src/ui/editor/drawings/DrawingCanvas.tsx'), 'utf8');
  assert.match(drawingCanvas, /fadeSurface="wash"/);

  const pdfStudio = fs.readFileSync(path.resolve('src/ui/editor/check/FactoryPdfStudio.tsx'), 'utf8');
  assert.match(pdfStudio, /fadeSurface="wash"/);
});
