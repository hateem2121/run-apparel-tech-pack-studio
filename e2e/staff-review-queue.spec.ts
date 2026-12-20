import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, setTheme, signInAs } from './support/studio.ts';

// Plan 5, Task 2: Staff Review Queue rebuilt on Paper & Ink building blocks.

const QUEUE = '[data-testid="staff-review-queue"]';
const WIDTHS = [320, 390, 640, 768, 1280, 1440];

function expectCalm(m: ScreenMetrics, label: string, width?: number) {
  expect.soft(m.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(m.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(m.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(m.borderColours, `${label}: line colours`).toBeLessThanOrEqual(3);
  expect.soft(m.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(m.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(m.pctUppercaseText, `${label}: text in capitals`).toBeLessThanOrEqual(10);
  expect.soft(m.sideways, `${label}: page scrolls sideways`).toBe(false);
  if (width !== undefined && width <= 390) {
    expect.soft(m.controlsOnFirstScreen, `${label}: phone first screen`).toBeLessThanOrEqual(15);
  }
}

let counter = 0;
async function seedSubmission(page: Page, styleName?: string) {
  counter += 1;
  const code = `RQ5-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: styleName ?? `Review Queue Pack ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const pack = ((await res.json()) as { project: TechPackProject }).project;
  const subRes = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `rq5-${pack.id}`,
    },
  });
  expect(subRes.ok(), await subRes.text()).toBe(true);
  const sub = ((await subRes.json()) as { submission: { id: string } }).submission;
  return { pack, sub };
}

test('Review queue meets the rules at six widths with 15 or fewer controls on phones', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await seedSubmission(page, 'Calm Queue Hoodie');
  await signInAs(page, 'run_staff');

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await page.goto('/?view=review-queue');
    await expect(page.locator(QUEUE)).toBeVisible();
    await expect(page.getByText('Loading submissions…')).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));

    expectCalm(await measureScreen(page, QUEUE), `Review queue at ${width}px`, width);
    if (width <= 390) {
      const whole = await measureScreen(page);
      expect.soft(whole.controlsOnFirstScreen, `Review queue full viewport at ${width}px`).toBeLessThanOrEqual(15);
    }
  }
});

test('Review queue and More filters drawer are clean under axe in three looks', async ({ page }) => {
  test.setTimeout(90_000);
  await seedSubmission(page, 'Axe Queue Hoodie');
  await signInAs(page, 'run_staff');
  await page.goto('/?view=review-queue');
  await expect(page.locator(QUEUE)).toBeVisible();
  await expect(page.getByText('Loading submissions…')).toHaveCount(0);

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [QUEUE]), `Review queue ${theme}`).toEqual([]);
  }

  await page.getByRole('button', { name: /More filters/i }).click();
  await expect(page.getByRole('dialog', { name: 'More filters' })).toBeVisible();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, ['[role="dialog"]']), `More filters ${theme}`).toEqual([]);
  }
});

test('Review queue filters by status, opens More filters, assigns to self, and shows customer guard card', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Functional flow once is enough');
  const { pack, sub } = await seedSubmission(page, 'Filter Queue Parka');

  await signInAs(page, 'run_staff');
  await page.goto('/?view=review-queue');
  await expect(page.locator(QUEUE)).toBeVisible();

  await page.getByTestId('input-queue-search').fill(pack.style.styleCode);
  const row = page.getByTestId(`queue-row-${sub.id}`);
  await expect(row).toBeVisible({ timeout: 10_000 });

  // Open More filters drawer, filter to Unassigned, verify still found
  await page.getByRole('button', { name: /More filters/i }).click();
  const sheet = page.getByRole('dialog', { name: 'More filters' });
  await sheet.getByRole('button', { name: /Reviewer/i }).click();
  await page.getByRole('option', { name: 'Unassigned' }).click();
  await page.keyboard.press('Escape');
  await expect(row).toBeVisible();

  // Assign to self
  await row.getByRole('button', { name: 'Assign to me' }).click();
  await expect(row).toBeHidden({ timeout: 10_000 }); // no longer unassigned!

  // Clear filters restores the assigned row
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByTestId('input-queue-search').fill(pack.style.styleCode);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await expect(row).toContainText(/Marcus Chen|Reviewer/i);

  // Customer account gets a calm Paper & Ink notice
  await signInAs(page, 'customer_alpha');
  await page.goto('/?view=review-queue');
  await expect(page.getByRole('heading', { name: 'Staff review page' })).toBeVisible();
  await page.getByRole('button', { name: 'Go to Projects' }).click();
  await expect(page.getByRole('heading', { name: 'Your tech packs', level: 1 })).toBeVisible();
});
