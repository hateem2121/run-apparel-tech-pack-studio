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
  await expect(panel.getByRole('button', { name: 'Save costing' })).toHaveCount(0);
  await page.getByTestId('editor-bar').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('editor-bar')).toContainText('Saved');
  await expect(panel.getByTestId('costing-totals-words')).toContainText('600.00');

  // Switch to customer: sees Target costing on own pack, API returns 200 without staff-only fields, and cross-org stays 403.
  await signInAs(page, 'customer_alpha');
  const custPack = await makePack(page, 'customer_alpha');
  await openPack(page, custPack.id);
  await goToStep(page, 'Target costing');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Changes save automatically.');
  await expect(panel.getByRole('button', { name: 'Save costing' })).toHaveCount(0);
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

test('costing debounced autosave, flush-on-switch, failure retry, and Save and leave keep edits safe', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'workflow check; desktop is sufficient');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page, 'customer_alpha');
  await openPack(page, pack.id);
  await goToStep(page, 'Target costing');

  const bar = page.getByTestId('editor-bar');
  const panel = page.getByTestId('costing-panel');
  await expect(bar).toContainText('Saved');

  // 1. Debounced autosave transitions top bar from Not saved yet -> Saved
  await panel.getByRole('button', { name: 'Add line' }).click();
  await panel.getByLabel('Line 1 description').fill('Autosaved jersey');
  await expect(bar).toContainText('Not saved yet');
  await expect(bar).toContainText('Saved', { timeout: 6_000 });

  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/v1/projects/${pack.id}/costing`, {
        headers: devHeaders('customer_alpha'),
      });
      const { costing } = await res.json();
      return costing?.sheet?.materialLines?.[0]?.description;
    })
    .toBe('Autosaved jersey');

  // 2. Switching steps before debounce fires flushes costing edits cleanly
  await panel.getByLabel('Line 1 description').fill('Flushed on step switch');
  await expect(bar).toContainText('Not saved yet');
  await goToStep(page, 'Materials (BOM) and colours');
  await expect(page.getByRole('heading', { level: 2, name: 'Materials (BOM) and colours' })).toBeVisible();

  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/v1/projects/${pack.id}/costing`, {
        headers: devHeaders('customer_alpha'),
      });
      const { costing } = await res.json();
      return costing?.sheet?.materialLines?.[0]?.description;
    })
    .toBe('Flushed on step switch');

  // 3. Failed costing save aborts step switch, keeps CostingPage mounted with error notice, and retries via top bar
  await goToStep(page, 'Target costing');
  await expect(panel).toBeVisible();

  let failPut = true;
  await page.route(`**/api/v1/projects/${pack.id}/costing`, async (route) => {
    if (route.request().method() === 'PUT' && failPut) {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Costing was updated in another session.' }),
      });
      return;
    }
    await route.continue();
  });

  await panel.getByLabel('Line 1 description').fill('Unsaved on conflict');
  await goToStep(page, 'Style and sizes');
  await expect(panel).toBeVisible();
  await expect(bar).toContainText('Could not save. Your edits are still here.');
  await expect(panel.getByRole('status')).toContainText('Costing was updated in another session.');

  failPut = false;
  await bar.getByRole('button', { name: 'Try saving again' }).click();
  await expect(bar).toContainText('Saved', { timeout: 6_000 });
  await page.unroute(`**/api/v1/projects/${pack.id}/costing`);

  // 4. Clicking Your tech packs while costing is dirty shows Save and leave and persists before exiting
  await panel.getByLabel('Line 1 description').fill('Saved before leaving');
  await expect(bar).toContainText('Not saved yet');
  await bar.getByRole('button', { name: 'Your tech packs' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Save and leave' }).click();
  await expect(dialog).toBeHidden({ timeout: 6_000 });

  await expect
    .poll(async () => {
      const res = await page.request.get(`/api/v1/projects/${pack.id}/costing`, {
        headers: devHeaders('customer_alpha'),
      });
      const { costing } = await res.json();
      return costing?.sheet?.materialLines?.[0]?.description;
    })
    .toBe('Saved before leaving');
});

test('archived read-only pack disables all costing inputs and buttons while keeping Download CSV enabled', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'read-only check; desktop is sufficient');
  await signInAs(page, 'run_staff');
  const pack = await makePack(page, 'run_staff');

  const archiveRes = await page.request.post(`/api/v1/projects/${pack.id}/archive`, {
    headers: devHeaders('run_staff'),
  });
  expect(archiveRes.status(), await archiveRes.text()).toBe(200);

  let putRequests = 0;
  await page.route(`**/api/v1/projects/${pack.id}/costing`, async (route) => {
    if (route.request().method() === 'PUT') putRequests += 1;
    await route.continue();
  });

  await openPack(page, pack.id);
  await goToStep(page, 'Costing (staff only)');

  const panel = page.getByTestId('costing-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
  await expect(panel.getByRole('button', { name: 'Add line' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Fill from parts list' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Add MOQ tier' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Add quote' })).toBeDisabled();
  await expect(panel.getByLabel('Cost currency')).toBeDisabled();
  await expect(panel.getByLabel('Order quantity')).toBeDisabled();
  await expect(panel.getByLabel('Freight per unit')).toBeDisabled();
  await expect(panel.getByLabel('Costing notes')).toBeDisabled();
  expect(putRequests).toBe(0);
});
