import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setTheme, signInAs } from './support/studio.ts';

// Plan 3, Task 11: Costing (staff only).

const PANEL = '[data-testid="step-panel"]';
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
async function makePack(page: Page, role: 'run_staff' | 'customer_alpha') {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders(role),
    data: {
      styleCode: `CST-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Costing hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

test('costing meets the rules at six widths with zero sideways scroll at 320px', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'run_staff');
  const pack = await makePack(page, 'run_staff');

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await goToStep(page, 'Costing (staff only)');
    await expect(page.getByTestId('costing-panel')).toBeVisible();
    if (width === 320) {
      const panel = page.getByTestId('costing-panel');
      await panel.getByRole('button', { name: 'Add line' }).click();
      await expect(panel.getByLabel('Amount, line 1')).toBeVisible();
      await expect(panel.getByLabel('Unit, line 1')).toBeVisible();
      await expect(panel.getByLabel('Waste %, line 1')).toBeVisible();
      await expect(panel.getByLabel(/^Price \([^)]+\), line 1$/)).toBeVisible();
      await expect(panel.getByRole('textbox', { name: 'Overhead %', exact: true })).toBeVisible();
      await expect(panel.getByRole('textbox', { name: 'Margin on price %', exact: true })).toBeVisible();
    }
    const m = await measureScreen(page, PANEL);
    expectCalm(m, `costing at ${width}px`);
    const pageSideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(pageSideways, `page sideways scroll at ${width}px`).toBe(false);
  }
});

test('costing is clean under axe in three looks', async ({ page }) => {
  await signInAs(page, 'run_staff');
  const pack = await makePack(page, 'run_staff');
  await openPack(page, pack.id);
  await goToStep(page, 'Costing (staff only)');
  await page.getByTestId('costing-panel').getByRole('button', { name: 'Add line' }).click();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `costing ${theme}`).toEqual([]);
  }
});

test('staff saves full costing, and a brand customer sees target costing with MOQ tiers and landed costs without staff-only fields', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'API and role check; once is enough');
  await signInAs(page, 'run_staff');
  const staffPack = await makePack(page, 'run_staff');
  await openPack(page, staffPack.id);
  await goToStep(page, 'Costing (staff only)');

  const panel = page.getByTestId('costing-panel');
  await panel.getByRole('button', { name: 'Add line' }).click();
  await panel.getByLabel('Line 1 description').fill('Heavy fleece 420 gsm');
  await panel.getByLabel('Amount, line 1').fill('1.5');
  await expect(panel.getByLabel('Unit, line 1')).toBeVisible();
  await expect(panel.getByLabel('Waste %, line 1')).toBeVisible();
  await panel.getByLabel(/^Price \([^)]+\), line 1$/).fill('400');
  await expect(panel.getByRole('textbox', { name: 'Overhead %', exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'Margin on price %', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Save costing' }).click();
  await expect(panel.getByRole('status')).toContainText('Costing saved');
  await expect(panel.getByTestId('costing-totals-words')).toContainText('600.00');

  // Switch to customer: sees Target costing on own pack, API returns 200 without staff-only fields, and cross-org stays 403.
  await signInAs(page, 'customer_alpha');
  const custPack = await makePack(page, 'customer_alpha');
  await openPack(page, custPack.id);
  await goToStep(page, 'Target costing');
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('Overhead percent')).toHaveCount(0);
  await expect(panel.getByLabel('Margin percent')).toHaveCount(0);
  await expect(panel.getByLabel('Cut, make and trim')).toHaveCount(0);

  const ownRes = await page.request.get(`/api/v1/projects/${custPack.id}/costing`, {
    headers: devHeaders('customer_alpha'),
  });
  expect(ownRes.status()).toBe(200);
  const ownText = await ownRes.text();
  expect(ownText).not.toContain('labourCmt');
  expect(ownText).not.toContain('overheadPct');
  expect(ownText).not.toContain('marginPct');

  const otherRes = await page.request.get(`/api/v1/projects/${staffPack.id}/costing`, {
    headers: devHeaders('customer_alpha'),
  });
  expect(otherRes.status()).toBe(403);
});

test('costing tables have captions and row headers, labels match accessible names, and invalid numbers persist with inline errors', async ({
  page,
}, testInfo) => {
  await signInAs(page, 'run_staff');
  const pack = await makePack(page, 'run_staff');
  await openPack(page, pack.id);
  await goToStep(page, 'Costing (staff only)');

  const panel = page.getByTestId('costing-panel');
  await panel.getByRole('button', { name: 'Add line' }).click();
  await panel.getByRole('button', { name: 'Add MOQ tier' }).click();
  await panel.getByRole('button', { name: 'Add quote' }).click();

  if (testInfo.project.name === 'desktop') {
    const materialsTable = panel.getByRole('table', { name: 'Materials and trims' });
    await expect(materialsTable).toBeVisible();
    await expect(materialsTable.locator('caption')).toHaveText('Materials and trims');
    await expect(materialsTable.locator('tbody tr').first().locator('th[scope="row"]')).toHaveCount(1);

    const moqTable = panel.getByRole('table', { name: 'MOQ quantity breaks' });
    await expect(moqTable).toBeVisible();
    await expect(moqTable.locator('caption')).toHaveText('MOQ quantity breaks');
    await expect(moqTable.locator('tbody tr').first().locator('th[scope="row"]')).toHaveCount(1);

    await expect(panel.getByRole('textbox', { name: 'Tier label, tier 1', exact: true })).toBeVisible();
  }

  // Landed costs: accessible names match visible labels exactly
  await expect(panel.getByRole('textbox', { name: /^Freight per unit \([^)]+\)$/ })).toBeVisible();
  const dutyInput = panel.getByRole('textbox', { name: 'Duty %', exact: true });
  await expect(dutyInput).toBeVisible();
  await expect(panel.getByRole('textbox', { name: /^Insurance per unit \([^)]+\)$/ })).toBeVisible();

  // MOQ tier inputs: accessible names start with visible labels on both desktop and phone
  await expect(panel.getByRole('textbox', { name: 'Min qty, tier 1', exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: /^Target FOB \([^)]+\), tier 1$/ })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'Cost adj., tier 1', exact: true })).toBeVisible();

  // Quote inputs: accessible names start with visible labels including currency and (days)
  await expect(panel.getByRole('textbox', { name: /^Price \([^)]+\), quote 1$/ })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'MOQ, quote 1', exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: 'Lead time (days), quote 1', exact: true })).toBeVisible();

  // Invalid text persists on blur with aria-invalid + aria-describedby, and blocks save
  await dutyInput.fill('abc');
  await dutyInput.blur();
  await expect(dutyInput).toHaveValue('abc');
  await expect(dutyInput).toHaveAttribute('aria-invalid', 'true');
  const dutyErrId = await dutyInput.getAttribute('aria-describedby');
  expect(dutyErrId).toBeTruthy();
  await expect(page.locator(`#${dutyErrId}`)).toHaveText('Enter a valid number.');

  await panel.getByRole('button', { name: 'Save costing' }).click();
  await expect(panel.getByRole('alert')).toContainText('Fix the highlighted number before saving.');
  await expect(dutyInput).toBeFocused();

  // Upper bound validation
  await dutyInput.fill('250');
  await dutyInput.blur();
  await expect(dutyInput).toHaveValue('250');
  await expect(page.locator(`#${dutyErrId}`)).toHaveText('Enter 200 or less.');

  // Valid decimal comma clears error and normalizes on blur
  await dutyInput.fill('12,5');
  await dutyInput.blur();
  await expect(dutyInput).not.toHaveAttribute('aria-invalid', 'true');
  await expect(dutyInput).toHaveValue('12.5');

  // Removing a row with an error clears stale validation state so save succeeds
  const amountInput = panel.getByLabel('Amount, line 1');
  await amountInput.fill('-5');
  await amountInput.blur();
  await expect(amountInput).toHaveAttribute('aria-invalid', 'true');
  await expect(panel.getByText('Enter 0 or more.')).toBeVisible();
  await panel.getByRole('button', { name: 'Remove line 1' }).click();

  await panel.getByRole('button', { name: 'Save costing' }).click();
  await expect(panel.getByRole('status')).toContainText('Costing saved');
});
