import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations } from './support/metrics.ts';
import { devHeaders, goToStep, must, openPack, setView, signInAs } from './support/studio.ts';

let counter = 0;
async function makePack(page: Page) {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `KBD-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Keyboard Canvas Hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('DrawingCanvas supports roving tabIndex, shape nudging/deletion, pin anchor/badge nudging, and placement reticle', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Keyboard canvas flow once on desktop.');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await setView(page, 'expert');
  await goToStep(page, 'Drawings');

  const svg = page.getByTestId('vector-cad-svg-canvas');
  const liveRegion = page.getByTestId('drawing-canvas-live-region');
  await expect(svg).toBeVisible();

  // Exactly one entity holds tabIndex=0 inside the SVG (roving tabIndex)
  const zeroTabCount = await svg.locator('[tabindex="0"]').count();
  expect(zeroTabCount).toBe(1);

  // Focus the first shape, verify roving focus, nudge with ArrowRight & Shift+ArrowDown, verify live region
  const firstShape = svg.locator('[data-drawing-object]').first();
  const firstShapeId = await firstShape.getAttribute('data-drawing-object');
  expect(firstShapeId).toBeTruthy();
  const labelBefore = await firstShape.getAttribute('aria-label');
  await firstShape.focus();
  await expect(firstShape).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(liveRegion).toContainText('Selected');

  await page.keyboard.press('ArrowRight');
  await expect(liveRegion).toContainText('Moved');
  const labelAfterRight = await firstShape.getAttribute('aria-label');
  expect(labelAfterRight).not.toBe(labelBefore);

  await page.keyboard.press('Shift+ArrowDown');
  const labelAfterFine = await firstShape.getAttribute('aria-label');
  expect(labelAfterFine).not.toBe(labelAfterRight);

  // Capture screenshot of focused/selected shape with focus outline
  await page.screenshot({ path: '/tmp/drawing-canvas-shape-focus.png' });

  // Pressing Tab exits the SVG cleanly (no focus trap)
  await page.keyboard.press('Tab');
  const insideSvgAfterTab = await page.evaluate(() =>
    Boolean(document.activeElement?.closest('[data-testid="vector-cad-svg-canvas"]')),
  );
  expect(insideSvgAfterTab).toBe(false);

  // Focus a pin anchor and pin badge and nudge both
  const firstPinAnchor = svg.locator('[data-drawing-pin-anchor]').first();
  const anchorLabelBefore = await firstPinAnchor.getAttribute('aria-label');
  await firstPinAnchor.focus();
  await page.keyboard.press('ArrowRight');
  await expect(liveRegion).toContainText('Moved');
  expect(await firstPinAnchor.getAttribute('aria-label')).not.toBe(anchorLabelBefore);

  const firstPinBadge = svg.locator('[data-drawing-pin-badge]').first();
  const badgeLabelBefore = await firstPinBadge.getAttribute('aria-label');
  await firstPinBadge.focus();
  await page.keyboard.press('ArrowDown');
  await expect(liveRegion).toContainText('Moved');
  expect(await firstPinBadge.getAttribute('aria-label')).not.toBe(badgeLabelBefore);

  // Delete a shape using Delete key
  const shapesBefore = await svg.locator('[data-drawing-object]').count();
  expect(shapesBefore).toBeGreaterThanOrEqual(2);
  const lastShape = svg.locator('[data-drawing-object]').last();
  await lastShape.focus();
  await page.keyboard.press('Delete');
  await expect(svg.locator('[data-drawing-object]')).toHaveCount(shapesBefore - 1);
  await expect(liveRegion).toContainText('Deleted');

  // Switch to Note mode, move reticle with Arrow keys, capture screenshot, and press Enter -> opens Add a note sheet
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const reticle = page.getByTestId('drawing-canvas-reticle');
  await expect(reticle).toBeVisible();
  await reticle.focus();
  const xBefore = Number(await reticle.getAttribute('data-reticle-x'));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  expect(Number(await reticle.getAttribute('data-reticle-x'))).toBeGreaterThan(xBefore);

  await page.screenshot({ path: '/tmp/drawing-canvas-reticle.png' });

  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // Switch to Pin mode, move reticle, press Enter -> opens Add a pin sheet
  await page.getByRole('button', { name: 'Pin', exact: true }).click();
  await expect(reticle).toBeVisible();
  await reticle.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Add a pin' })).toBeVisible();
  await page.keyboard.press('Escape');

  expect(await axeViolations(page, ['[data-testid="step-panel"]'])).toEqual([]);
});

test('MeasurementDiagramPanel supports keyboard callout selection and photo pinning reticle', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Keyboard measurement flow once on desktop.');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Measurements (POM)');

  const panel = page.getByTestId('measurement-diagram-panel');
  const liveRegion = page.getByTestId('measurement-diagram-live-region');
  await expect(panel).toBeVisible();

  // Focus active POM callout, cycle with ArrowRight, activate with Enter
  const callouts = panel.locator('[data-measurement-callout]');
  const count = await callouts.count();
  expect(count).toBeGreaterThanOrEqual(2);

  const firstCallout = callouts.first();
  await firstCallout.focus();
  await expect(firstCallout).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const secondCode = await callouts.nth(1).getAttribute('data-measurement-callout');
  await expect(callouts.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(liveRegion).toContainText(secondCode ?? '');

  // Upload a garment photo and pin active POM using keyboard reticle (and test Escape cancel)
  const fileInput = panel.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: 'garment-front.png',
    mimeType: 'image/png',
    buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
  });

  const pinButton = panel.getByRole('button', { name: /^Pin / });
  await expect(pinButton).toBeVisible({ timeout: 10_000 });
  await pinButton.click();

  const reticle = page.getByTestId('measurement-pin-reticle');
  await expect(reticle).toBeVisible();
  await expect(reticle).toBeFocused();

  // Cancel with Escape
  await page.keyboard.press('Escape');
  await expect(reticle).toBeHidden();
  await expect(liveRegion).toContainText('Pin placement cancelled');

  // Re-enter pinning mode, move reticle with Arrow keys, commit with Enter
  await pinButton.click();
  await expect(reticle).toBeVisible();
  await expect(reticle).toBeFocused();
  const rxBefore = Number(await reticle.getAttribute('data-reticle-x'));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  expect(Number(await reticle.getAttribute('data-reticle-x'))).toBeGreaterThan(rxBefore);

  await page.screenshot({ path: '/tmp/measurement-diagram-reticle.png' });

  await page.keyboard.press('Enter');
  await expect(reticle).toBeHidden();
  await expect(liveRegion).toContainText('Pinned');

  expect(await axeViolations(page, ['[data-testid="measurement-diagram-panel"]'])).toEqual([]);
});

test('ReviewDrawingOverlay supports keyboard placement reticle and focusable staff pin markers', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Review keyboard flow once on desktop.');
  test.setTimeout(90_000);
  const pack = await makePack(page);

  // Submit pack so run_staff can review it
  const subRes = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      title: `${pack.style.styleCode} — Keyboard Review`,
      customerNotes: 'Checking review drawing keyboard reticle.',
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `kbd-rev-${pack.id}`,
    },
  });
  expect(subRes.ok(), await subRes.text()).toBe(true);
  const sub = ((await subRes.json()) as { submission: { id: string } }).submission;

  await signInAs(page, 'run_staff');
  await page.goto(`/review-queue/${sub.id}`);
  await expect(page.getByTestId('staff-review-workspace')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('review-nav-drawings').click();

  const reticle = page.getByTestId('review-drawing-reticle');
  const liveRegion = page.getByTestId('review-drawing-live-region');
  await expect(reticle).toBeVisible();

  await reticle.focus();
  await expect(reticle).toBeFocused();
  const startX = Number(await reticle.getAttribute('data-reticle-x'));
  const startY = Number(await reticle.getAttribute('data-reticle-y'));

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');

  const movedX = Number(await reticle.getAttribute('data-reticle-x'));
  const movedY = Number(await reticle.getAttribute('data-reticle-y'));
  expect(movedX).toBe(startX + 40);
  expect(movedY).toBe(startY - 20);
  await expect(liveRegion).toContainText(`${movedX}, ${movedY}`);

  await page.screenshot({ path: '/tmp/review-drawing-reticle.png' });

  await page.keyboard.press('Enter');
  await expect(liveRegion).toContainText(`Pinned review note`);

  // Save the pinned feedback so R1 marker appears on the drawing
  await page.getByTestId('input-staff-feedback-description').fill('Check hood seam alignment via keyboard reticle.');
  await page.getByTestId('btn-submit-staff-feedback').click();
  await expect(page.getByTestId('staff-feedback-composer')).toContainText('Feedback saved.', { timeout: 10_000 });

  // Cycle from reticle to the R1 staff pin marker with PageDown
  await reticle.focus();
  await page.keyboard.press('PageDown');
  const firstStaffPin = page.locator('[data-review-pin]').first();
  await expect(firstStaffPin).toBeFocused();
  await expect(liveRegion).toContainText('R1');

  expect(await axeViolations(page, ['[data-testid="staff-review-workspace"]'])).toEqual([]);
});

test('MediaAttachmentStrip Remove buttons have unique aria-labels and 44px minimum height', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'MediaAttachmentStrip check once on desktop.');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await goToStep(page, 'Style');

  const strip = page.getByTestId('media-attachment-strip').first();
  await expect(strip).toBeVisible();

  const fileInput = strip.locator('input[type="file"]');
  await fileInput.setInputFiles([
    { name: 'ref-1.png', mimeType: 'image/png', buffer: Buffer.from(TINY_PNG_BASE64, 'base64') },
    { name: 'ref-2.png', mimeType: 'image/png', buffer: Buffer.from(TINY_PNG_BASE64, 'base64') },
  ]);

  const removeButtons = strip.getByRole('button', { name: /^Remove .+ \d+$/ });
  await expect(removeButtons).toHaveCount(2, { timeout: 10_000 });

  const name1 = await removeButtons.nth(0).getAttribute('aria-label');
  const name2 = await removeButtons.nth(1).getAttribute('aria-label');
  expect(name1).toBeTruthy();
  expect(name2).toBeTruthy();
  expect(name1).not.toBe(name2);

  for (let i = 0; i < 2; i += 1) {
    const rawBox = await removeButtons.nth(i).boundingBox();
    expect(rawBox).not.toBeNull();
    expect(must(rawBox, `remove button ${i} boundingBox`).height).toBeGreaterThanOrEqual(44);
  }

  expect(await axeViolations(page, ['[data-testid="media-attachment-strip"]'])).toEqual([]);
});
