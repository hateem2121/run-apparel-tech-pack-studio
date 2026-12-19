import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, must, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 9: step 7, Samples and fit, factory comments and 3D.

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
      styleCode: `SMP-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Samples hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const created = ((await res.json()) as { project: TechPackProject }).project;
  // Give the first measurement a spec value & tolerance and mark submitted so Step 7 (Samples) is unlocked per A5.
  const updated: TechPackProject = {
    ...created,
    lifecycleState: 'submitted',
    pointsOfMeasure: created.pointsOfMeasure.map((pom, idx) =>
      idx === 0
        ? {
            ...pom,
            baseSizeValue: { ...pom.baseSizeValue, value: 52 },
            toleranceMinus: { ...pom.toleranceMinus, value: 0.5 },
            tolerancePlus: { ...pom.tolerancePlus, value: 0.5 },
          }
        : pom,
    ),
  };
  const put = await page.request.put(`/api/v1/projects/${created.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: updated, expectedUpdatedAt: created.updatedAt },
  });
  expect(put.status(), await put.text()).toBe(200);
  // Submit once so Step 7 (Samples and fit) is unlocked per A5.
  const sub = await page.request.post(`/api/v1/projects/${created.id}/submit`, {
    headers: devHeaders('customer_alpha'),
    data: { customerNotes: 'Sample round setup' },
  });
  expect(sub.status(), await sub.text()).toBe(201);
  return ((await sub.json()) as { project: TechPackProject }).project;
}

const readPack = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') })).json()) as {
      project: TechPackProject;
    }
  ).project;

test('step 7 meets the rules at six widths', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, 'Samples and fit');
    expectCalm(await measureScreen(page, PANEL), `step 7 at ${width}px`);
    if (width <= 390) {
      const frame = await measureScreen(page, FRAME);
      expect
        .soft(frame.controlsOnFirstScreen, `step 7 at ${width}px: controls on a phone's first screen`)
        .toBeLessThanOrEqual(15);
    }
  }
});

test('step 7 is clean under axe in three looks (with a sample round open)', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');
  await page.getByRole('button', { name: /Start round/ }).click();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `step 7 ${theme}`).toEqual([]);
  }
});

test('number boxes are 72px+ wide, out-of-range values are said in words, and Apply agreed changes shows a preview Dialog', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');

  await page.getByRole('button', { name: /Start round/ }).click();
  const measuredBox = page.getByLabel(/^Measured /).first();
  await expect(measuredBox).toBeVisible();
  const boxRect = must(await measuredBox.boundingBox(), 'measured number box rect');
  expect(boxRect.width, 'measured number box width').toBeGreaterThanOrEqual(72);

  // Enter a value above spec (52 +/- 0.5): must say out-of-range in words, not colour only.
  await measuredBox.fill('55');
  await expect(page.getByText(/Over allowed difference/i)).toBeVisible();

  // Propose a new spec value and set decision to Approved with changes so Apply agreed changes opens a Dialog.
  const newSpecBox = page.getByLabel(/^New spec for /).first();
  const newSpecRect = must(await newSpecBox.boundingBox(), 'new spec number box rect');
  expect(newSpecRect.width, 'new spec number box width').toBeGreaterThanOrEqual(72);
  await newSpecBox.fill('53.5');

  await page.getByRole('button', { name: 'Decision' }).click();
  await page.getByRole('option', { name: 'Approved with changes' }).click();

  await page.getByRole('button', { name: /Apply agreed changes/ }).click();
  const dialog = page.getByRole('dialog', { name: /Apply agreed changes/i });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('53.5');
  await dialog.getByRole('button', { name: 'Apply changes' }).click();
  await expect(dialog).toBeHidden();

  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await readPack(page, pack.id)).pointsOfMeasure[0].baseSizeValue.value).toBe(53.5);
});
