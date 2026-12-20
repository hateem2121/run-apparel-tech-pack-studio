import { expect, type Page, test } from '@playwright/test';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { createLargePack, goToStep, must, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 1, Task 9: the gate. The pass marks of the plan and the programme
// (docs/REDESIGN_PROGRAMME_2026-12-03.md), checked on the new parts only — the
// header, the Simple measurements step and the Expert table — at six widths
// and in three looks. Old screens are rebuilt in later plans.

const WIDTHS = [320, 390, 640, 768, 1280, 1440];
const THEMES = ['light', 'dark', 'high-contrast'] as const;
const PARTS = {
  header: '[data-testid="app-header"]',
  step: '[data-testid="measurement-step"]',
  table: '[data-testid="measurement-table"]',
};

async function simpleStep(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await signInAs(page, 'customer_alpha');
  await openPack(page);
  await goToStep(page, 'Measurements (POM)');
  await page.locator(PARTS.step).waitFor();
}

async function expertTable(page: Page, width: number, projectId: string) {
  await page.setViewportSize({ width, height: 900 });
  await signInAs(page, 'customer_alpha');
  await openPack(page, projectId);
  await goToStep(page, 'Measurements (POM)');
  await setView(page, 'expert');
  await page.locator(PARTS.table).waitFor();
}

function expectCalm(metrics: ScreenMetrics, label: string) {
  expect.soft(metrics.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(metrics.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(metrics.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(metrics.borderColours, `${label}: line colours`).toBeLessThanOrEqual(3);
  expect.soft(metrics.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(metrics.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(metrics.pctUppercaseText, `${label}: text in capitals`).toBeLessThanOrEqual(10);
}

test.describe('gate', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set here; one project runs the gate.');
  });

  for (const width of WIDTHS) {
    test(`new parts meet the rules at ${width}px`, async ({ page }, testInfo) => {
      await simpleStep(page, width);
      const header = await measureScreen(page, PARTS.header);
      const step = await measureScreen(page, PARTS.step);
      expectCalm(header, `header ${width}px`);
      expectCalm(step, `Simple step ${width}px`);
      expect.soft(header.sideways, `page scrolls sideways at ${width}px`).toBe(false);

      const id = await createLargePack(page, 12);
      await expertTable(page, width, id);
      const table = await measureScreen(page, PARTS.table);
      expectCalm(table, `Expert table ${width}px`);
      expect.soft(table.sideways, `page scrolls sideways at ${width}px (the table scrolls inside itself)`).toBe(false);
      testInfo.annotations.push({ type: `${width}px`, description: JSON.stringify({ header, step, table }) });
    });

    for (const theme of THEMES) {
      test(`axe finds nothing in the new parts at ${width}px, ${theme}`, async ({ page }) => {
        await simpleStep(page, width);
        await setTheme(page, theme);
        expect(await axeViolations(page, [PARTS.header, PARTS.step]), 'header and Simple step').toEqual([]);
        const id = await createLargePack(page, 3);
        await expertTable(page, width, id);
        await setTheme(page, theme);
        expect(await axeViolations(page, [PARTS.table]), 'Expert table').toEqual([]);
      });
    }
  }

  for (const width of [320, 390]) {
    test(`a beginner's first screen has 15 controls or fewer at ${width}px`, async ({ page }, testInfo) => {
      await simpleStep(page, width);
      await page.evaluate(() => window.scrollTo(0, 0));
      const metrics = await measureScreen(page);
      testInfo.annotations.push({ type: 'controlsOnFirstScreen', description: String(metrics.controlsOnFirstScreen) });
      expect(metrics.controlsOnFirstScreen).toBeLessThanOrEqual(15);
    });

    test(`the typed number stays visible at ${width}px`, async ({ page }) => {
      await simpleStep(page, width);
      const box = page.getByRole('textbox', { name: /^Starting size/ });
      await box.fill('52.5');
      await box.press('Tab');
      await expect(box).toHaveValue('52.5');
      const size = must(await box.boundingBox(), 'box boundingBox');
      expect(size.width).toBeGreaterThanOrEqual(72);
      expect(size.x + size.width).toBeLessThanOrEqual(width);
    });
  }
});
