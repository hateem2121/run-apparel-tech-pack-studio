import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, must, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 8: step 6, Markets and rules.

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
      styleCode: `MKT-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Markets hoodie ${counter}`,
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

test('step 6 meets the rules at six widths', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, 'Markets and rules');
    expectCalm(await measureScreen(page, PANEL), `step 6 at ${width}px`);
    if (width <= 390) {
      const frame = await measureScreen(page, FRAME);
      expect
        .soft(frame.controlsOnFirstScreen, `step 6 at ${width}px: controls on a phone's first screen`)
        .toBeLessThanOrEqual(15);
    }
  }
});

test('step 6 is clean under axe in three looks (empty and with EU chosen)', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Markets and rules');
  await page.getByRole('checkbox', { name: 'European Union' }).check();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `step 6 ${theme}`).toEqual([]);
  }
});

test('choosing a market reveals only its records, and Cmd/Ctrl+S saves a typed weight without leaving the box', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const base = must(
    pack.sizeSystem.sizes.find((s) => s.isBaseSize),
    'base size',
  );

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Markets and rules');

  // With no market selected, weight boxes and passport are hidden
  await expect(page.getByRole('textbox', { name: `Size ${base.code}`, exact: true })).toBeHidden();
  await expect(page.getByRole('heading', { name: /Product passport/i })).toBeHidden();

  // Ticking European Union reveals the Detailed market & compliance records disclosure
  const marketGroup = page.getByRole('group', { name: 'Where will you sell it?' });
  await expect(marketGroup).toBeVisible();
  await marketGroup.getByRole('checkbox', { name: 'European Union' }).check();
  await page.getByText(/Detailed market & compliance records/i).click();
  const weightBox = page.getByRole('textbox', { name: `Size ${base.code}`, exact: true });
  await expect(weightBox).toBeVisible();
  await expect(page.getByRole('heading', { name: /Product passport/i })).toBeVisible();

  // Type weight and press Cmd/Ctrl+S WITHOUT pressing Tab or leaving the box!
  await weightBox.fill('435');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await readPack(page, pack.id)).compliance?.garmentWeightsGrams?.[base.code]).toBe(435);
});
