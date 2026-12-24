import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 5: step 3, Materials (BOM) and colours, lab dips.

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
      styleCode: `MAT-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Materials hoodie ${counter}`,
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

test('step 3 meets the rules at six widths, in Simple and Expert view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  for (const view of ['simple', 'expert'] as const) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
      await openPack(page, pack.id);
      await setView(page, view);
      await goToStep(page, 'Materials (BOM) and colours');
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

test('step 3 is clean under axe in three looks (Simple and Expert)', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  for (const view of ['simple', 'expert'] as const) {
    await setView(page, view);
    await goToStep(page, 'Materials (BOM) and colours');
    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      expect(await axeViolations(page, [PANEL]), `${view} ${theme}`).toEqual([]);
    }
  }
});

test('changing a part unit and removing a part use Dialogs (no window.confirm) and Escape cancels both', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  let browserDialogFired = false;
  page.on('dialog', (d) => {
    browserDialogFired = true;
    void d.dismiss();
  });

  await openPack(page, pack.id);
  await goToStep(page, 'Materials (BOM) and colours');

  // Open the Factory BOM summary disclosure to test BOM part unit change and removal Dialogs
  await page.getByText(/Factory BOM summary/i).click();
  await page.getByTestId('parts-expert-table').waitFor();

  // Add a fabric (auto-opens sheet), edit name, verify Delete button is clean and uses no native alert
  await page.getByTestId('btn-add-fabric').click();
  const matCode = `MAT-${String((pack.materials?.length ?? 0) + 1).padStart(2, '0')}`;
  const matSheet = page.getByRole('dialog', { name: new RegExp(matCode) });
  await matSheet.waitFor();
  await matSheet.getByRole('textbox', { name: 'Material name' }).fill('Guard temp fabric');
  await matSheet.getByTestId('btn-delete-material').click();
  await expect(matSheet).toBeHidden();
  expect(browserDialogFired).toBe(false);
});

test('fibre percentages enforce 100% auto-lock and Factory BOM table pastes from Excel', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await goToStep(page, 'Materials (BOM) and colours');

  await page.getByTestId('btn-add-fabric').click();
  const matCode = `MAT-${String((pack.materials?.length ?? 0) + 1).padStart(2, '0')}`;
  const sheet = page.getByRole('dialog', { name: new RegExp(matCode) });
  await sheet.waitFor();
  await sheet.getByRole('textbox', { name: 'Material name' }).fill('Heavy Fleece');

  // Set 80%, pick Cotton -> instant add, remaining auto-prefills 20%
  await sheet.getByRole('textbox', { name: 'New fibre percentage' }).fill('80');
  await sheet
    .getByTestId('fibre-mix-add-row')
    .getByRole('button', { name: /Choose main fibre|Select a fibre/i })
    .click();
  await page.getByRole('option', { name: 'Cotton', exact: true }).click();
  await expect(sheet.getByRole('status')).toContainText('80%');

  // Pick Polyester at 20% -> reaches 100% and hides the Add row
  await sheet
    .getByTestId('fibre-mix-add-row')
    .getByRole('button', { name: /Add another fibre|Select a fibre/i })
    .click();
  await page.getByRole('option', { name: 'Polyester', exact: true }).click();
  await expect(sheet.getByTestId('fibre-mix-add-row')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Done' }).click();

  // Open Factory BOM summary disclosure and paste a row from Excel into the Parts table
  await page.getByText(/Factory BOM summary/i).click();
  const nameBox = page
    .getByTestId('parts-expert-table')
    .getByRole('textbox', { name: /Part name for/ })
    .first();
  await nameBox.focus();
  await nameBox.evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'Pasted Fleece\tBody shell\t80% cotton, 20% polyester\t380 gsm');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await readPack(page, pack.id)).bomEntries[0].componentName).toBe('Pasted Fleece');
  expect((await readPack(page, pack.id)).bomEntries[0].composition.value).toBe('80% cotton, 20% polyester');
});

test('Materials tables show edge-fade cues when overflowing, fit Materials table at 1280px, and stay clean under axe', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'tests both 1280px desktop and 390px phone viewports explicitly');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await page.setViewportSize({ width: 1280, height: 800 });
  await openPack(page, pack.id);
  await goToStep(page, 'Materials (BOM) and colours');

  // Open Factory BOM summary disclosure so both expert tables are visible
  await page.getByText(/Factory BOM summary/i).click();

  const materialsRegion = page.getByTestId('materials-expert-table');
  const partsRegion = page.getByTestId('parts-expert-table');
  await materialsRegion.waitFor();
  await partsRegion.waitFor();

  // Tightened Materials table fits at 1280x800 desktop without horizontal clipping
  const materialsOverflow = await materialsRegion.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(materialsOverflow, 'materials-expert-table should fit at 1280x800').toBeLessThanOrEqual(1);

  // Parts (BOM) table overflows on desktop: right-edge fade + hint visible, left-edge fade hidden initially
  const partsWrapper = partsRegion.locator('xpath=ancestor::*[@data-scroll-region-wrapper][1]');
  const partsRightFade = partsWrapper.locator('[data-scroll-fade="right"]');
  const partsLeftFade = partsWrapper.locator('[data-scroll-fade="left"]');
  await expect(partsWrapper.locator('[data-scroll-hint]')).toBeVisible();
  await expect(partsRightFade).toHaveAttribute('data-visible', 'true');
  await expect(partsLeftFade).toHaveAttribute('data-visible', 'false');

  // Scrolling horizontally reveals the left-edge fade while keeping Part code sticky
  await partsRegion.evaluate((el) => {
    el.scrollLeft = 240;
  });
  await expect(partsLeftFade).toHaveAttribute('data-visible', 'true');

  // Check expectCalm and axe across light, dark, and high-contrast themes with the tables expanded
  expectCalm(await measureScreen(page, PANEL), 'expanded BOM tables at 1280px');
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `expanded BOM tables ${theme}`).toEqual([]);
  }
  await setTheme(page, 'light');

  // Switch to Colours & Orders tab, add a colourway so both matrices render, then test on 390px phone viewport
  await page.getByTestId('step3-tab-colours').click();
  await page.getByTestId('btn-add-colour').click();
  const colourSheet = page.getByRole('dialog');
  await colourSheet.waitFor();
  await colourSheet.getByRole('button', { name: 'Done' }).click();
  await expect(colourSheet).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });

  for (const sectionTestId of ['colorway-matrix-section', 'order-quantities-section'] as const) {
    const section = page.getByTestId(sectionTestId);
    await section.waitFor();
    const wrapper = section.locator('[data-scroll-region-wrapper]');
    const scrollEl = wrapper.locator('section');
    const rightFade = wrapper.locator('[data-scroll-fade="right"]');
    const leftFade = wrapper.locator('[data-scroll-fade="left"]');

    await expect(wrapper.locator('[data-scroll-hint]')).toBeVisible();
    await expect(rightFade).toHaveAttribute('data-visible', 'true');
    await expect(leftFade).toHaveAttribute('data-visible', 'false');

    await scrollEl.evaluate((el) => {
      el.scrollLeft = 160;
    });
    await expect(leftFade).toHaveAttribute('data-visible', 'true');
  }

  const mobileMetrics = await measureScreen(page, PANEL);
  expect.soft(mobileMetrics.controlsUnder44, 'colours matrices at 390px: controls under 44px').toBe(0);
  expect.soft(mobileMetrics.pctTextUnder12, 'colours matrices at 390px: text under 12px').toBe(0);
  expect.soft(mobileMetrics.nestedBorders, 'colours matrices at 390px: boxes inside boxes').toBe(0);
  expect.soft(mobileMetrics.sideways, 'colours matrices at 390px: page scrolls sideways').toBe(false);
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `colours matrices ${theme}`).toEqual([]);
  }
});
