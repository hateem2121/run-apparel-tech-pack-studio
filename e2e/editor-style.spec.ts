import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import {
  createLargePack,
  devHeaders,
  goToStep,
  must,
  openPack,
  setTheme,
  setView,
  signInAs,
} from './support/studio.ts';

// Plan 3, Task 4: step 1, Style and sizes, rebuilt on the building blocks.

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
    data: {
      styleCode: `STYLE-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Style hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

const readPack = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') })).json()) as {
      project: TechPackProject;
    }
  ).project;

test('step 1 meets the rules at six widths, in Simple and Expert view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  for (const view of ['simple', 'expert'] as const) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
      await openPack(page, pack.id);
      await setView(page, view);
      await goToStep(page, 'Style and sizes');
      expectCalm(await measureScreen(page, PANEL), `${view} at ${width}px`);
      if (width <= 390) {
        const frame = await measureScreen(page, FRAME);
        expect
          .soft(frame.controlsOnFirstScreen, `${view} at ${width}px: controls on a phone's first screen`)
          .toBeLessThanOrEqual(15);
      }
    }
  }
});

test('step 1 is clean under axe in three looks', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), theme).toEqual([]);
  }
});

test('the plain words: names first, no old capital labels', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  const panel = page.locator(PANEL);
  await expect(panel.getByRole('textbox', { name: 'Product name' })).toHaveValue(pack.style.styleName);
  await expect(panel.getByRole('textbox', { name: 'Style code' })).toHaveValue(pack.style.styleCode);
  await expect(panel.getByRole('radiogroup', { name: /^Starting size/ })).toBeVisible();
  await expect(panel).not.toContainText(
    /PRODUCT SILHOUETTE|Category Family|Fit Block|Workspace Folder|Add Size to Scale|Base Size:/,
  );
});

test('changing the starting size shows what changes first, and Escape keeps it as it was', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const sizes = [...pack.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder);
  const base = must(
    sizes.find((size) => size.isBaseSize),
    'base size',
  );
  const next = must(
    sizes.find((size) => size.sortOrder > base.sortOrder),
    'next size',
  );
  await openPack(page, pack.id);
  const group = page.getByRole('radiogroup', { name: /^Starting size/ });
  await group.getByText(next.code, { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: `Use ${next.code} as the starting size?` });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(group.getByRole('radio', { name: base.code, exact: true })).toBeChecked();

  await group.getByText(next.code, { exact: true }).click();
  await dialog.getByRole('button', { name: `Use ${next.code}` }).click();
  await expect(group.getByRole('radio', { name: next.code, exact: true })).toBeChecked();
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(async () => (await readPack(page, pack.id)).sizeSystem.sizes.find((size) => size.isBaseSize)?.code)
    .toBe(next.code);
});

test('sizes are added and removed in one place, and the starting size cannot be removed', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const base = must(
    pack.sizeSystem.sizes.find((size) => size.isBaseSize),
    'base size',
  );
  const other = must(
    pack.sizeSystem.sizes.find((size) => !size.isBaseSize),
    'non-base size',
  );
  await openPack(page, pack.id);
  await page.getByRole('button', { name: 'Add or remove sizes' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sizes' });
  await dialog.getByRole('textbox', { name: 'New size' }).fill('5xl');
  await dialog.getByRole('button', { name: 'Add size' }).click();
  await expect(dialog.getByRole('button', { name: `Remove ${base.code}` })).toBeDisabled();
  await dialog.getByRole('button', { name: `Remove ${other.code}` }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(async () => (await readPack(page, pack.id)).sizeSystem.sizes.map((size) => size.code).join(','))
    .toContain('5XL');
  expect((await readPack(page, pack.id)).sizeSystem.sizes.map((size) => size.code)).not.toContain(other.code);
});

test('typing a name in a 210-measurement pack paints in under 100ms', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'timed at 1440px');
  const id = await createLargePack(page, 210);
  await signInAs(page, 'customer_alpha');
  await openPack(page, id);
  await page.getByRole('textbox', { name: 'Product name' }).click();
  const timings = await page.evaluate(async () => {
    const box = document.activeElement as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('HTMLInputElement value setter missing');
    const out: number[] = [];
    for (const text of ['T', 'Tr', 'Tra', 'Trai', 'Trail']) {
      const start = performance.now();
      setValue.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      out.push(performance.now() - start);
    }
    return out;
  });
  testInfo.annotations.push({ type: 'keystroke ms', description: timings.map((ms) => ms.toFixed(1)).join(', ') });
  expect(Math.max(...timings)).toBeLessThan(100);
});
