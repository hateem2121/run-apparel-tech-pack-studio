import { expect, type Page, test } from '@playwright/test';
import { axeViolations, measureScreen } from './support/metrics.ts';
import { devHeaders, setTheme, signInAs } from './support/studio.ts';

// Plan 2, Task 9: alerts in a Sheet and rename in a Dialog, on the building blocks.

let counter = 0;
async function makePack(page: Page, name: string) {
  counter += 1;
  const code = `ALERT-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: code, styleName: `${name} ${code.slice(6)}`, categoryId: 'jackets_outerwear' },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { project } = await res.json();
  return {
    id: project.id as string,
    code,
    name: project.style.styleName as string,
    revision: project.revisionNumber as number,
  };
}

/** Alpha sends a pack and RUN staff ask for changes: Alpha gets an unread alert. */
async function alertForAlpha(page: Page) {
  const pack = await makePack(page, 'Alert jacket');
  const sent = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revision,
      confirmedByUser: true,
      idempotencyKey: `alert-${pack.id}`,
    },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  const submissionId = (await sent.json()).submission.id as string;
  expect(
    (
      await page.request.post(`/api/v1/submissions/${submissionId}/start-review`, {
        headers: devHeaders('run_staff'),
        data: {},
      })
    ).ok(),
  ).toBe(true);
  const decided = await page.request.post(`/api/v1/submissions/${submissionId}/decisions`, {
    headers: devHeaders('run_staff'),
    data: { decision: 'revision_requested', rationale: 'Please check the hood depth.', associatedFeedbackIds: [] },
  });
  expect(decided.ok(), await decided.text()).toBe(true);
}

const alertsButton = (page: Page) => page.getByTestId('app-header').getByRole('button', { name: /^Alerts/ });

async function unreadInHeader(page: Page): Promise<number> {
  const label = (await alertsButton(page).getAttribute('aria-label')) ?? (await alertsButton(page).innerText());
  return Number(label.match(/(?:\(|,\s*)(\d+)(?:\s+unread)?/)?.[1] ?? 0);
}

async function openHome(page: Page) {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
}

test.describe('alerts', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'desktop',
      'The header shows Alerts in its row from 1024px; the Sheet itself is checked at phone width in ui-kit.spec.ts.',
    );
  });

  test('alerts open in a drawer titled "Alerts"; unread ones say so in words', async ({ page }) => {
    await alertForAlpha(page);
    await openHome(page);
    await expect(alertsButton(page)).toHaveAccessibleName(/^Alerts, \d+ unread$/);
    await expect(page.getByTestId('alerts-unread-badge')).toHaveText(/^\d+$/);
    await alertsButton(page).click();
    const sheet = page.getByRole('dialog', { name: 'Alerts', exact: true });
    await expect(sheet).toBeVisible();
    const unread = sheet.getByRole('listitem').filter({ hasText: 'Unread' });
    await expect(unread.first()).toBeVisible();
    const m = await measureScreen(page, '[role=dialog]');
    expect.soft(m.controlsUnder44, 'controls under 44px').toBe(0);
    expect.soft(m.pctTextUnder12, 'text under 12px').toBe(0);
    expect.soft(m.nestedBorders, 'boxes inside boxes').toBe(0);
    expect.soft(m.borderColours, 'line colours').toBeLessThanOrEqual(3);
    expect.soft(m.fontSizes, 'text sizes').toBeLessThanOrEqual(5);
    expect.soft(m.primaryButtons, 'main buttons').toBeLessThanOrEqual(1);
  });

  test('marking one read lowers the count in the header', async ({ page }) => {
    await alertForAlpha(page);
    await openHome(page);
    await expect(alertsButton(page)).toHaveAccessibleName(/^Alerts, \d+ unread$/);
    const before = await unreadInHeader(page);
    expect(before).toBeGreaterThan(0);
    await alertsButton(page).click();
    const sheet = page.getByRole('dialog', { name: 'Alerts', exact: true });
    await sheet
      .getByRole('button', { name: /^Mark as read/ })
      .first()
      .click();
    await expect.poll(() => unreadInHeader(page)).toBe(before - 1);
    await expect(sheet.getByText(`${before - 1} unread`)).toBeVisible();
  });

  test('Escape closes the alerts and focus goes back to the header button', async ({ page }) => {
    await openHome(page);
    await alertsButton(page).click();
    const sheet = page.getByRole('dialog', { name: 'Alerts', exact: true });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(alertsButton(page)).toBeFocused();
  });

  test('an alert opens its pack', async ({ page }) => {
    await alertForAlpha(page);
    await openHome(page);
    await alertsButton(page).click();
    await page
      .getByRole('dialog', { name: 'Alerts', exact: true })
      .getByRole('link', { name: /^Open/ })
      .first()
      .click();
    await expect(page).toHaveURL(/view=specification/);
  });

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    test(`axe finds nothing in the alerts in ${theme}`, async ({ page }) => {
      await alertForAlpha(page);
      await openHome(page);
      await alertsButton(page).click();
      await page.getByRole('dialog', { name: 'Alerts', exact: true }).getByRole('listitem').first().waitFor();
      await setTheme(page, theme);
      expect(await axeViolations(page, ['[role=dialog]'])).toEqual([]);
    });
  }
});

test.describe('rename', () => {
  test('rename uses a dialog, keeps the code and name rules, and saves', async ({ page }) => {
    const pack = await makePack(page, 'Rename me');
    await openHome(page);
    await page.getByRole('button', { name: `More for ${pack.name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const dialog = page.getByRole('dialog', { name: `Rename ${pack.name}` });
    await expect(dialog).toBeVisible();
    const name = dialog.getByRole('textbox', { name: 'Product name' });
    const code = dialog.getByRole('textbox', { name: 'Style code' });
    await expect(name).toHaveValue(pack.name);
    await expect(code).toHaveValue(pack.code);

    await name.fill('');
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    await expect(dialog.getByText('Type a product name and a style code.')).toBeVisible();
    await name.fill(`${pack.name} renamed`);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: `${pack.name} renamed`, exact: true })).toBeVisible();

    const m = await measureScreen(page);
    expect.soft(m.primaryButtons, 'main buttons on the page').toBeLessThanOrEqual(1);
  });

  test('Escape cancels a rename', async ({ page }) => {
    const pack = await makePack(page, 'Keep my name');
    await openHome(page);
    const more = page.getByRole('button', { name: `More for ${pack.name}`, exact: true });
    await more.click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const dialog = page.getByRole('dialog', { name: `Rename ${pack.name}` });
    await dialog.getByRole('textbox', { name: 'Product name' }).fill('Should not be saved');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: pack.name, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Should not be saved' })).toHaveCount(0);
  });

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    test(`axe finds nothing in the rename dialog in ${theme}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'Looks are checked once.');
      const pack = await makePack(page, 'Axe rename');
      await openHome(page);
      await page.getByRole('button', { name: `More for ${pack.name}`, exact: true }).click();
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      await page.getByRole('dialog', { name: `Rename ${pack.name}` }).waitFor();
      await setTheme(page, theme);
      expect(await axeViolations(page, ['[role=dialog]'])).toEqual([]);
    });
  }
});
