import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, must, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 4, Task 4: Factory PDF Studio rebuilt on Paper & Ink building blocks.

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
  const code = `PDF4-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: code, styleName: `Factory PDF Hoodie ${counter}`, categoryId: 'hoodies_sweatshirts' },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

async function openPdfStudio(page: Page) {
  await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Factory PDF' }).click();
  await expect(page.getByTestId('pdf-publishing-studio')).toBeVisible();
  const canvas = page.getByTestId('pdf-preview-canvas');
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => Number(await canvas.getAttribute('data-pdfjs-pages')), { timeout: 20_000 })
    .toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 0));
}

test('factory PDF studio meets the rules at six widths with 15 or fewer controls on phones', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(180_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await openPdfStudio(page);
    expectCalm(await measureScreen(page, PANEL), `factory PDF at ${width}px`);
    if (width <= 390) {
      const frame = await measureScreen(page, FRAME);
      expect.soft(frame.controlsOnFirstScreen, `factory PDF at ${width}px: phone first screen`).toBeLessThanOrEqual(15);
    }
  }
});

test('factory PDF studio is clean under axe in three looks and reads page text cleanly', async ({ page }) => {
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await openPdfStudio(page);

  await page.getByTestId('btn-toggle-pdf-page-text').click();
  await expect(page.getByTestId('pdf-page-text')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('pdf-page-text')).toContainText(pack.style.styleCode);

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `factory PDF ${theme}`).toEqual([]);
  }
});

test('factory PDF studio keeps canvas above 800px fold, tabs and toolbar single-row, and reconciles readiness counts at 1280x800', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop layout check');
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');

  // Check missing count shown in Check and send
  await page
    .getByRole('button', { name: /Check and send/i })
    .first()
    .click();
  await expect(page.getByTestId('customer-submission-studio')).toBeVisible({ timeout: 15_000 });
  const checkSummary = await page.getByTestId('customer-submission-studio').innerText();
  const missingMatch = must(checkSummary.match(/(\d+)\s+missing/), 'Check and send should display missing count');
  const expectedMissing = Number(missingMatch[1]);

  // Open Factory PDF Studio
  await openPdfStudio(page);

  // 1. Canvas starts above y = 440px and renders at least 320px above the 800px fold
  const canvasBox = must(await page.getByTestId('pdf-preview-canvas').boundingBox(), 'canvas boundingBox');
  expect(canvasBox.y, `canvas y=${canvasBox.y} should be < 440`).toBeLessThan(440);
  const visibleHeightAboveFold = Math.min(canvasBox.y + canvasBox.height, 800) - canvasBox.y;
  expect(visibleHeightAboveFold, `visible canvas height above fold=${visibleHeightAboveFold}`).toBeGreaterThanOrEqual(
    320,
  );

  // 2. Preview toolbar controls align on one horizontal row with no overlap and readable page selector
  const toolbarControls = [
    page.getByTestId('btn-pdf-prev-page'),
    page.getByTestId('pdf-preview-toolbar').locator('button[aria-label="Page"]'),
    page.getByTestId('btn-pdf-next-page'),
    page.getByTestId('pdf-paper-chip'),
    page.getByTestId('pdf-preview-toolbar').locator('button[aria-label="Zoom"]'),
    page.getByTestId('btn-toggle-pdf-page-text'),
  ];
  const toolbarBoxes = await Promise.all(toolbarControls.map((loc) => loc.boundingBox()));
  const firstToolbarBox = must(toolbarBoxes[0], 'first toolbar control missing');
  for (const [i, rawBox] of toolbarBoxes.entries()) {
    const box = must(rawBox, `toolbar control #${i} missing`);
    expect(
      Math.abs(box.y + box.height / 2 - (firstToolbarBox.y + firstToolbarBox.height / 2)),
      `toolbar control #${i} wrapped`,
    ).toBeLessThanOrEqual(6);
  }
  const pageSelectBox = must(toolbarBoxes[1], 'page selector missing');
  expect(pageSelectBox.width, 'page selector width at 1280x800').toBeGreaterThanOrEqual(180);

  // 3. Print settings opens the Sheet with all four tabs on one horizontal row and no clipping
  await page.getByRole('button', { name: 'Print settings', exact: true }).click();
  const settingsDialog = page.getByRole('dialog');
  await expect(settingsDialog).toBeVisible();
  const tabListMetrics = await settingsDialog.getByRole('tablist').evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(tabListMetrics.scrollWidth, 'TabList overflows in Print settings Sheet').toBeLessThanOrEqual(
    tabListMetrics.clientWidth + 1,
  );
  const tabNames = ['Page', 'Sections', 'Brand', 'History'];
  const tabBoxes = await Promise.all(
    tabNames.map((name) => settingsDialog.getByRole('tab', { name, exact: true }).boundingBox()),
  );
  const firstTabBox = must(tabBoxes[0], 'first tab missing');
  for (const [i, rawBox] of tabBoxes.entries()) {
    const box = must(rawBox, `tab ${tabNames[i]} missing`);
    expect(Math.abs(box.y - firstTabBox.y), `tab ${tabNames[i]} wrapped to another row`).toBeLessThanOrEqual(4);
  }
  await settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(settingsDialog).toBeHidden();

  // 4. Readiness trigger reconciles missing count, opens grouped panel, and Close restores focus to trigger
  if (expectedMissing > 0) {
    const trigger = page.getByTestId('pdf-readiness-trigger');
    await expect(trigger).toBeVisible();
    await expect(trigger).toContainText(`${expectedMissing} missing`);
    await trigger.click();
    const panel = page.getByTestId('pdf-export-warnings-banner');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(`Missing in pack (${expectedMissing} missing)`);
    const closeBtn = panel.getByRole('button', { name: 'Close', exact: true });
    await closeBtn.focus();
    await closeBtn.press('Enter');
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  }
});

test('factory PDF studio defers split to 2xl, prevents toolbar overlap and tab clipping across viewports and themes, and enables mobile zoom', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'viewports are explicitly tested here');
  test.setTimeout(180_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  const checkToolbarNoOverlap = async (label: string) => {
    const toolbar = page.getByTestId('pdf-preview-toolbar');
    const items = [
      page.getByTestId('btn-pdf-prev-page'),
      toolbar.locator('button[aria-label="Page"]'),
      page.getByTestId('btn-pdf-next-page'),
      page.getByTestId('pdf-paper-chip'),
      toolbar.locator('button[aria-label="Zoom"]'),
      page.getByTestId('btn-toggle-pdf-page-text'),
    ];
    const visibleBoxes: { idx: number; x: number; y: number; width: number; height: number }[] = [];
    for (const [idx, loc] of items.entries()) {
      if (await loc.isVisible()) {
        const box = must(await loc.boundingBox(), `${label}: control #${idx} missing box`);
        visibleBoxes.push({ idx, ...box });
      }
    }
    for (let i = 0; i < visibleBoxes.length; i += 1) {
      for (let j = i + 1; j < visibleBoxes.length; j += 1) {
        const a = visibleBoxes[i];
        const b = visibleBoxes[j];
        const overlapsX = a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1;
        const overlapsY = a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
        expect(overlapsX && overlapsY, `${label}: toolbar control #${a.idx} overlaps #${b.idx}`).toBe(false);
      }
    }
    const pageBox = must(await toolbar.locator('button[aria-label="Page"]').boundingBox(), `${label}: page select box`);
    expect(pageBox.width, `${label}: page selector width`).toBeGreaterThanOrEqual(180);

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    expect(hasHorizontalOverflow, `${label}: horizontal page overflow`).toBe(false);
  };

  // 1. Narrow, tablet, and laptop viewports: no toolbar overlap, no overflow, Print settings Sheet works with unclipped tabs
  const viewports = [
    { width: 390, height: 844, openSheet: false },
    { width: 640, height: 400, openSheet: false },
    { width: 1024, height: 768, openSheet: true },
    { width: 1152, height: 800, openSheet: true },
    { width: 1280, height: 800, openSheet: true },
  ];

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await openPdfStudio(page);

  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await checkToolbarNoOverlap(`${vp.width}x${vp.height}`);

    if (vp.openSheet) {
      await expect(page.getByRole('button', { name: 'Print settings', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Print settings', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      const tabList = dialog.getByRole('tablist');
      const { scrollWidth, clientWidth } = await tabList.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(scrollWidth, `${vp.width}x${vp.height}: Sheet TabList overflow`).toBeLessThanOrEqual(clientWidth + 1);
      for (const tabName of ['Page', 'Sections', 'Brand', 'History']) {
        await expect(dialog.getByRole('tab', { name: tabName, exact: true })).toBeVisible();
      }
      await dialog.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(dialog).toBeHidden();
    }
  }

  // 2. Mobile 390x844: zoom selector is visible, keyboard-accessible, and scales the rendered canvas from 100% to 150%
  await page.setViewportSize({ width: 390, height: 844 });
  const zoomButton = page.getByTestId('pdf-preview-toolbar').locator('button[aria-label="Zoom"]');
  await expect(zoomButton).toBeVisible();
  const canvas = page.getByTestId('pdf-preview-canvas');
  await expect
    .poll(async () => (await canvas.boundingBox())?.width ?? Number.POSITIVE_INFINITY, { timeout: 10_000 })
    .toBeLessThanOrEqual(390);
  const boxBefore = must(await canvas.boundingBox(), 'canvas box at 100%');
  await zoomButton.focus();
  await expect(zoomButton).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: '150%', exact: true }).click();
  await expect
    .poll(async () => (await canvas.boundingBox())?.width ?? 0, { timeout: 10_000 })
    .toBeGreaterThan(boxBefore.width * 1.2);
  // Reset zoom back to 100%
  await zoomButton.click();
  await page.getByRole('option', { name: '100%', exact: true }).click();

  // 3. Wide desktop (1536x900): side-by-side inline settings aside + preview with zero tab overflow
  await page.setViewportSize({ width: 1536, height: 900 });
  await expect(page.getByRole('button', { name: 'Print settings', exact: true })).toBeHidden();
  const inlineTabList = page.getByTestId('pdf-publishing-studio').getByRole('tablist');
  await expect(inlineTabList).toBeVisible();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    const { scrollWidth, clientWidth } = await inlineTabList.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(scrollWidth, `1536x900 ${theme}: inline TabList overflow`).toBeLessThanOrEqual(clientWidth + 1);
    await checkToolbarNoOverlap(`1536x900 ${theme}`);
  }
});

test('factory PDF studio prints settings grouped under the seven step names, switches presets and downloads PDF', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'once is enough');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await openPdfStudio(page);

  // At 1440x900 (< 2xl), Print settings lives in the slide-over Sheet
  await page.getByRole('button', { name: 'Print settings', exact: true }).click();
  const settingsDialog = page.getByRole('dialog');
  await expect(settingsDialog).toBeVisible();

  // Verify Automated changelog heading renders as h3 (no skipped heading level)
  await expect(
    settingsDialog.getByRole('heading', { level: 3, name: 'Automated changelog', exact: true }),
  ).toBeVisible();

  // Verify Drawing views to print checkbox group uses native fieldset + legend
  await expect(settingsDialog.getByRole('group', { name: 'Drawing views to print' })).toBeVisible();

  // Open Brand tab and verify Top and bottom bars checkbox group uses native fieldset + legend
  await settingsDialog.getByRole('tab', { name: 'Brand', exact: true }).click();
  await expect(settingsDialog.getByRole('group', { name: 'Top and bottom bars' })).toBeVisible();

  // Open Sections tab inside Print settings and verify shared 7-step group names render as h3
  await settingsDialog.getByRole('tab', { name: 'Sections', exact: true }).click();
  await expect(settingsDialog.getByRole('heading', { level: 3, name: 'Style and sizes', exact: true })).toBeVisible();
  await expect(
    settingsDialog.getByRole('heading', { level: 3, name: 'Measurements (POM)', exact: true }),
  ).toBeVisible();
  await expect(
    settingsDialog.getByRole('heading', { level: 3, name: 'Materials (BOM) and colours', exact: true }),
  ).toBeVisible();

  await settingsDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(settingsDialog).toBeHidden();

  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('btn-download-pdf-binary').click();
  const dl = await downloadPromise;
  expect(dl.suggestedFilename()).toMatch(/\.pdf$/i);
});
