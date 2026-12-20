import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import type { ValidationReadinessReport } from '../src/domain/validationEngine.ts';
import { STEPS } from '../src/ui/copy/terms.ts';
import { completedSteps, stepStatus } from '../src/ui/editor/stepStatus.ts';
import { axeViolations, measureScreen } from './support/metrics.ts';
import {
  devHeaders,
  goToStep,
  must,
  openPack,
  STARTER_PACK_ID,
  setTheme,
  setView,
  signInAs,
} from './support/studio.ts';

// Plan 3, Task 2: the editor's frame and step list, its first screen.

const FRAME = '[data-testid="editor-frame"]';
const BAR = '[data-testid="editor-bar"]';
const DRAFT_STEPS = STEPS.filter((step) => step.key !== 'samples');
const NAMES = DRAFT_STEPS.map((step) => step.name);

async function open(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
  await signInAs(page, 'customer_alpha');
  await openPack(page);
}

test('the bar is one row: 64px or less at 1280, 56px or less at 390 and 320', async ({ page }) => {
  for (const [width, most] of [
    [1280, 64],
    [390, 56],
    [320, 56],
  ] as const) {
    await open(page, width);
    const box = must(await page.locator(BAR).boundingBox(), `bar boundingBox at ${width}px`);
    expect(box.height, `bar height at ${width}px`).toBeLessThanOrEqual(most);
  }
});

test('draft packs show the six active steps in order, any one can be chosen, done ones are ticked', async ({
  page,
}) => {
  await open(page, 1440);
  const tabs = page.getByRole('tablist', { name: 'Steps' }).getByRole('tab');
  await expect(tabs).toHaveCount(DRAFT_STEPS.length);
  const names = await tabs.locator('[data-step-name]').allInnerTexts();
  expect(names).toEqual(NAMES);
  await expect(tabs.first()).toHaveAttribute('aria-current', 'step');

  // Any step, in any order: straight from step 1 to step 6.
  await tabs.nth(5).click();
  await expect(tabs.nth(5)).toHaveAttribute('aria-current', 'step');
  await expect(page.getByRole('heading', { level: 2, name: NAMES[5], exact: true })).toBeVisible();

  // Ticks come from the engine's checks.
  const res = await page.request.get(`/api/v1/projects/${STARTER_PACK_ID}`, { headers: devHeaders('customer_alpha') });
  const { project, validationReport } = (await res.json()) as {
    project: TechPackProject;
    validationReport: ValidationReadinessReport;
  };
  const done = completedSteps(stepStatus(project, validationReport));
  for (const [index, step] of DRAFT_STEPS.entries()) {
    if (done.includes(step.key)) await expect(tabs.nth(index), step.name).toHaveAttribute('data-completed', 'true');
    else await expect(tabs.nth(index), step.name).not.toHaveAttribute('data-completed');
  }
});

test('on a phone: "Step 1 of 6", 15 controls or fewer on the first screen', async ({ page }) => {
  await open(page, 390);
  await expect(
    page
      .locator(FRAME)
      .getByText(/^Step 1 of 6/)
      .first(),
  ).toBeVisible();
  const m = await measureScreen(page, FRAME);
  expect(m.controlsOnFirstScreen).toBeLessThanOrEqual(15);
  await goToStep(page, NAMES[2]);
  await expect(page.getByRole('heading', { level: 2, name: NAMES[2], exact: true })).toBeVisible();
});

test('one main button, and none of the old words', async ({ page }) => {
  for (const width of [390, 1440]) {
    await open(page, width);
    for (const view of ['simple', 'expert'] as const) {
      await setView(page, view);
      const m = await measureScreen(page, BAR);
      expect(m.primaryButtons, `${view} at ${width}px`).toBeLessThanOrEqual(1);
      const text = await page.locator(FRAME).innerText();
      expect(text).not.toMatch(
        /Chapter \d|Guided editor|Professional|Dossier|Workspace Editing Mode|POM & Grading|BLUEPRINT/,
      );
      expect(text, 'no section codes like "02 POM"').not.toMatch(/^\s*(0\d|1[01])\s+[A-Z]/m);
    }
  }
});

test('every old pack tool is still there', async ({ page }) => {
  await open(page, 1440);
  await page.locator(BAR).getByRole('button', { name: 'More', exact: true }).click();
  for (const name of [
    /centimetres/i,
    /millimetres/i,
    /inches/i,
    'Bring in a file',
    'Factory PDF',
    'Duplicate this pack',
    'Download a copy',
  ]) {
    await expect(page.getByRole('menuitem', { name })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await page.locator(BAR).getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
  await expect(page.getByRole('heading', { name: 'Bring in a file' })).toBeVisible();
});

test('a step change moves at 220ms, and at once under reduced motion', async ({ page }) => {
  await open(page, 1440);
  const duration = () =>
    page.locator('[data-testid="step-panel"]').evaluate((el) => getComputedStyle(el).animationDuration);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await goToStep(page, NAMES[1]);
  expect(await duration()).toBe('0.22s');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await goToStep(page, NAMES[2]);
  expect(parseFloat(await duration())).toBeLessThanOrEqual(0.00001);
});

test('the frame is clean under axe in three looks', async ({ page }) => {
  await open(page, 1440);
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [BAR, '[data-testid="editor-steps"]']), theme).toEqual([]);
  }
});
