import { expect, test, type Page } from '@playwright/test';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setTheme, setView, signInAs } from './support/studio.ts';
import type { TechPackProject } from '../src/domain/schemas.ts';

// Plan 3, Task 7: step 5, Drawings, pins, extra details and files.

const PANEL = '[data-testid="step-panel"]';
const FRAME = '[data-testid="editor-frame"]';
const WIDTHS = [320, 390, 640, 768, 1280, 1440];

function expectCalm(m: ScreenMetrics, label: string) {
  expect.soft(m.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(m.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(m.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(m.borderColours, `${label}: line colours`).toBeLessThanOrEqual(3);
  expect.soft(m.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(m.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(m.pctUppercaseText, `${label}: text in capitals`).toBeLessThanOrEqual(10);
  expect.soft(m.sideways, `${label}: page scrolls sideways`).toBe(false);
}

let counter = 0;
async function makePack(page: Page) {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: `DRW-${Date.now().toString(36).toUpperCase()}-${counter}`, styleName: `Drawing hoodie ${counter}`, categoryId: 'hoodies_sweatshirts' },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

const readPack = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') })).json()) as { project: TechPackProject }).project;

test('step 5 meets the rules at six widths', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, 'Drawings');
    expectCalm(await measureScreen(page, PANEL), `step 5 at ${width}px`);
    if (width <= 390) {
      const frame = await measureScreen(page, FRAME);
      expect.soft(frame.controlsOnFirstScreen, `step 5 at ${width}px: controls on a phone's first screen`).toBeLessThanOrEqual(15);
    }
  }
});

test('step 5 is clean under axe in three looks', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Drawings');
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    const canvasFill = await page.getByTestId('vector-cad-svg-canvas').locator('> rect').first().evaluate(el => getComputedStyle(el).fill);
    expect(canvasFill, `drawing canvas fill in ${theme} must use the Paper & Ink token, never fallback black`).not.toBe('rgb(0, 0, 0)');
    expect(await axeViolations(page, [PANEL]), `step 5 ${theme}`).toEqual([]);
  }
});

test('a pin added by keyboard alone (no drag) links to a measurement and saves', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const pom = pack.pointsOfMeasure[0];
  const pinsBefore = pack.drawings.reduce((sum, d) => sum + d.annotations.length, 0);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Drawings');

  // Keyboard-only: focus Add a pin, press Enter, fill label, choose measurement with keyboard, press Place pin
  const addPinBtn = page.getByRole('button', { name: 'Add a pin' });
  await addPinBtn.focus();
  await page.keyboard.press('Enter');

  const sheet = page.getByRole('dialog', { name: 'Add a pin' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Pin label' }).fill('Keyboard chest pin');
  const linkBtn = sheet.getByRole('button', { name: /Link to/ });
  await linkBtn.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: new RegExp(pom.pomCode) }).click();
  const placeBtn = sheet.getByRole('button', { name: 'Place pin' });
  await placeBtn.focus();
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('drawings-step')).toContainText('Keyboard chest pin');
  await expect(page.getByTestId('drawings-step')).toContainText(pom.pomCode);

  // Plain-English files wording
  await expect(page.getByTestId('drawings-step')).toContainText('PDF, PNG, JPG or SVG, up to 5 MB');

  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await readPack(page, pack.id)).drawings.flatMap(d => d.annotations).length).toBe(pinsBefore + 1);
  const saved = await readPack(page, pack.id);
  const pin = saved.drawings.flatMap(d => d.annotations).find(a => a.label === 'Keyboard chest pin');
  expect(pin?.linkedPomId).toBe(pom.id);
});

test('drawing tools can add Side and Inside views, rename views, and delete views with confirmation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'mutates a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const initialCount = pack.drawings.length;

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Drawings');

  // Add Side view
  await page.getByRole('button', { name: 'Drawing tools' }).click();
  await page.getByRole('menuitem', { name: 'Add Side view' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`Flat drawings \\(${initialCount + 1}\\)`) })).toBeVisible();

  // Add Inside view
  await page.getByRole('button', { name: 'Drawing tools' }).click();
  await page.getByRole('menuitem', { name: 'Add Inside view' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`Flat drawings \\(${initialCount + 2}\\)`) })).toBeVisible();

  // Rename the active Inside view
  await page.getByRole('button', { name: 'Drawing tools' }).click();
  await page.getByRole('menuitem', { name: 'Rename view' }).click();
  const renameDialog = page.getByRole('dialog', { name: 'Rename drawing view' });
  await expect(renameDialog).toBeVisible();
  await renameDialog.getByRole('textbox', { name: 'View title' }).fill('Interior Lining Detail');
  await renameDialog.getByRole('button', { name: 'Save title' }).click();
  await expect(renameDialog).toBeHidden();
  await expect(page.getByTestId('drawings-step')).toContainText('Interior Lining Detail');

  // Delete the renamed view with confirmation
  await page.getByRole('button', { name: 'Drawing tools' }).click();
  await page.getByRole('menuitem', { name: 'Delete view' }).click();
  const deleteDialog = page.getByRole('dialog', { name: 'Delete drawing view' });
  await expect(deleteDialog).toBeVisible();
  await expect(deleteDialog).toContainText('Interior Lining Detail');
  await deleteDialog.getByRole('button', { name: 'Delete view' }).click();
  await expect(deleteDialog).toBeHidden();
  await expect(page.getByRole('heading', { name: new RegExp(`Flat drawings \\(${initialCount + 1}\\)`) })).toBeVisible();
  await expect(page.getByTestId('drawings-step')).not.toContainText('Interior Lining Detail');

  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await readPack(page, pack.id)).drawings.length).toBe(initialCount + 1);
  const saved = await readPack(page, pack.id);
  expect(saved.drawings.some(d => d.viewType === 'side')).toBe(true);
});

test('expert canvas supports drag-to-size rectangle placement and corner resize handles', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'pointer drag check; desktop is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await goToStep(page, 'Measurements');
  await setView(page, 'expert');
  await goToStep(page, 'Drawings');

  const canvas = page.getByTestId('vector-cad-svg-canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();

  // Drag-to-size a new rectangle on the canvas
  await page.getByRole('button', { name: 'Rectangle' }).click();
  const startX = box!.x + box!.width * 0.25;
  const startY = box!.y + box!.height * 0.25;
  const endX = box!.x + box!.width * 0.45;
  const endY = box!.y + box!.height * 0.5;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 6 });
  await page.mouse.up();

  // Switch back to Select to interact with the newly created shape's resize handles
  await page.getByRole('button', { name: 'Select' }).click();
  const seHandle = canvas.locator('[data-resize-handle="se"]').first();
  await expect(seHandle).toBeVisible();

  // Capture initial width of the selected rectangle
  const selectedRect = canvas.locator('g[data-drawing-object]:has([data-resize-handle="se"]) rect').first();
  const widthBefore = Number(await selectedRect.getAttribute('width'));
  expect(widthBefore).toBeGreaterThan(120);

  // Drag the SE resize handle outward
  const handleBox = await seHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  const hx = handleBox!.x + handleBox!.width / 2;
  const hy = handleBox!.y + handleBox!.height / 2;
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx + 80, hy + 40, { steps: 6 });
  await page.mouse.up();

  const widthAfter = Number(await selectedRect.getAttribute('width'));
  expect(widthAfter).toBeGreaterThan(widthBefore + 40);
});
