import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics, waitForStillScreen } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, STARTER_PACK_ID, signInAs } from './support/studio.ts';

// Phase 5 — Final Gate: themes unlocked everywhere (Light / Dark / High
// Contrast + Match device), synced header & Account switchers, persistence
// across reload, parked legacy screen protection, and a full 6 widths × 3
// themes verification across every rebuilt area of the studio.

const WIDTHS = [320, 390, 640, 768, 1280, 1440];
const THEMES = ['light', 'dark', 'high-contrast'] as const;

async function computedBg(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle(document.body).backgroundColor);
}

async function pickThemeFromHeader(page: Page, itemLabel: string): Promise<void> {
  const menuButton = page.getByRole('button', { name: 'Menu', exact: true });
  if (await menuButton.isVisible()) {
    const expanded = await menuButton.getAttribute('aria-expanded');
    if (expanded !== 'true') await menuButton.click();
  }
  await page.getByTestId('btn-theme-menu').click();
  await page.getByRole('menuitemradio', { name: itemLabel }).click();
  await waitForStillScreen(page);
}

function expectCalm(m: ScreenMetrics, label: string, width?: number) {
  expect.soft(m.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(m.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(m.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(m.borderColours, `${label}: line colours`).toBeLessThanOrEqual(3);
  expect.soft(m.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(m.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(m.pctUppercaseText, `${label}: text in capitals`).toBeLessThanOrEqual(10);
  expect.soft(m.sideways, `${label}: sideways scrolling`).toBe(false);
  if (width !== undefined && width <= 390) {
    expect.soft(m.controlsOnFirstScreen, `${label}: phone first screen`).toBeLessThanOrEqual(15);
  }
}

let submissionSeedCounter = 0;
async function seedSubmission(page: Page): Promise<string> {
  submissionSeedCounter += 1;
  const code = `FG-${Date.now().toString(36).toUpperCase()}-${submissionSeedCounter}`;
  const created = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: `Final Gate Hoodie ${submissionSeedCounter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const pack = ((await created.json()) as { project: TechPackProject }).project;
  const sub = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      title: `${code} — Round 1`,
      customerNotes: 'Final Gate theme verification round.',
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `fg-sub-${pack.id}`,
    },
  });
  expect(sub.ok(), await sub.text()).toBe(true);
  return ((await sub.json()) as { submission: { id: string } }).submission.id;
}

test('header Theme menu switches Light, Dark, High contrast and Match device and persists across reload', async ({
  page,
}) => {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();

  // Switch to Dark (Night Shift) and prove it persists on reload with zero reset.
  await pickThemeFromHeader(page, 'Dark (Night Shift)');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await computedBg(page)).toBe('rgb(28, 31, 24)');
  expect(await page.locator('[data-brand]').evaluate((el) => getComputedStyle(el).color)).toBe('rgb(236, 235, 228)');

  await page.reload();
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await computedBg(page)).toBe('rgb(28, 31, 24)');

  // Switch to High contrast and prove it persists.
  await pickThemeFromHeader(page, 'High contrast');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'high-contrast');
  expect(await computedBg(page)).toBe('rgb(241, 239, 234)');
  expect(await page.locator('[data-brand]').evaluate((el) => getComputedStyle(el).color)).toBe('rgb(29, 31, 26)');

  await page.reload();
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'high-contrast');

  // Switch to Light (Workshop) and prove it overrides OS dark preference.
  await page.emulateMedia({ colorScheme: 'dark' });
  await pickThemeFromHeader(page, 'Light (Workshop)');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await computedBg(page)).toBe('rgb(241, 239, 234)');

  // Switch back to Match device and prove OS dark preference takes over again.
  await pickThemeFromHeader(page, 'Match device');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
  expect(await computedBg(page)).toBe('rgb(28, 31, 24)');
});

test('Account page Appearance cards stay synced with the header Theme menu across reload', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Sync behaviour is width-independent.');
  await signInAs(page, 'customer_alpha');
  await page.goto('/?view=account');
  await page.getByRole('heading', { name: 'Your account', level: 1 }).waitFor();

  const appearanceGroup = page.getByRole('radiogroup', { name: 'Appearance' });
  const darkRadio = appearanceGroup.getByRole('radio', { name: 'Dark (Night Shift)' });
  await appearanceGroup.getByText('Dark (Night Shift)').click();
  await waitForStillScreen(page);
  await expect(darkRadio).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.reload();
  await page.getByRole('heading', { name: 'Your account', level: 1 }).waitFor();
  await expect(
    page.getByRole('radiogroup', { name: 'Appearance' }).getByRole('radio', { name: 'Dark (Night Shift)' }),
  ).toBeChecked();

  // Changing from header menu immediately updates the Account page radio selection.
  await pickThemeFromHeader(page, 'High contrast');
  await expect(
    page.getByRole('radiogroup', { name: 'Appearance' }).getByRole('radio', { name: 'High contrast' }),
  ).toBeChecked();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'high-contrast');
});

test('Templates and System views follow Dark mode cleanly with zero light-theme lock', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop check is sufficient.');
  await signInAs(page, 'run_admin');
  await page.goto('/');
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();

  await pickThemeFromHeader(page, 'Dark (Night Shift)');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  for (const target of ['/?view=templates', '/?view=system']) {
    await page.goto(target);
    await page.getByTestId('app-header').waitFor();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('main [data-theme="light"]')).toHaveCount(0);
  }
});

test.describe('full rebuilt studio: 3 themes × whole-page WCAG 2.2 AA', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Runs once across every theme and rebuilt screen.');
  });

  for (const theme of THEMES) {
    test(`zero axe violations across all rebuilt screens in ${theme}`, async ({ page }) => {
      const submissionId = await seedSubmission(page);
      await page.addInitScript((value) => window.localStorage.setItem('run_techpack_theme', value), theme);

      // 1. Projects home
      await signInAs(page, 'customer_alpha');
      await page.goto('/');
      await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
      await waitForStillScreen(page);
      expect(await axeViolations(page), `Projects home (${theme})`).toEqual([]);

      // 2. Your account
      await page.goto('/?view=account');
      await page.getByRole('heading', { name: 'Your account', level: 1 }).waitFor();
      await waitForStillScreen(page);
      expect(await axeViolations(page), `Account (${theme})`).toEqual([]);

      // 3. Editor (Measurements step)
      await openPack(page, STARTER_PACK_ID);
      await waitForStillScreen(page);
      expect(await axeViolations(page), `Editor (${theme})`).toEqual([]);

      // 4. Check and send
      await goToStep(page, 'Check and send');
      await page.getByTestId('customer-submission-studio').waitFor();
      await waitForStillScreen(page);
      expect(await axeViolations(page), `Check and send (${theme})`).toEqual([]);

      // 5. Staff review queue
      await signInAs(page, 'run_staff');
      await page.goto('/?view=review-queue');
      await page.getByTestId('staff-review-queue').waitFor();
      await waitForStillScreen(page);
      expect(await axeViolations(page), `Review queue (${theme})`).toEqual([]);

      // 6. Staff review workspace
      await page.goto(`/?view=review-queue&submission=${encodeURIComponent(submissionId)}`);
      await page.getByTestId('staff-review-workspace').waitFor();
      await waitForStillScreen(page);
      expect(await axeViolations(page), `Review workspace (${theme})`).toEqual([]);
    });
  }
});

test.describe('full rebuilt studio: 6 widths in Dark mode', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set inside the test.');
  });

  for (const width of WIDTHS) {
    test(`home, account, editor and review queue stay calm at ${width}px in Dark mode`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript(() => window.localStorage.setItem('run_techpack_theme', 'dark'));

      await signInAs(page, 'customer_alpha');
      await page.goto('/');
      await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
      await waitForStillScreen(page);
      expectCalm(await measureScreen(page, '[data-testid="projects-home"]'), `Home ${width}px`, width);
      expect.soft((await measureScreen(page)).primaryButtons, `Home ${width}px primary buttons`).toBeLessThanOrEqual(1);

      await page.goto('/?view=account');
      await page.getByRole('heading', { name: 'Your account', level: 1 }).waitFor();
      await waitForStillScreen(page);
      expectCalm(await measureScreen(page, 'main'), `Account ${width}px`, width);

      await openPack(page, STARTER_PACK_ID);
      await waitForStillScreen(page);
      expectCalm(await measureScreen(page, '[data-testid="editor-frame"]'), `Editor ${width}px`, width);

      await signInAs(page, 'run_staff');
      await page.goto('/?view=review-queue');
      await page.getByTestId('staff-review-queue').waitFor();
      await waitForStillScreen(page);
      expectCalm(await measureScreen(page, '[data-testid="staff-review-queue"]'), `Review queue ${width}px`, width);
    });
  }
});

test('standalone factory reading copy keeps 390px phone width while wide tables scroll inside .table-scroll', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone width check.');
  const submissionId = await seedSubmission(page);
  const res = await page.request.get(`/api/v1/submissions/${encodeURIComponent(submissionId)}/reading-copy`, {
    headers: devHeaders('customer_alpha'),
  });
  expect(res.ok(), await res.text()).toBe(true);
  const { html } = (await res.json()) as { html: string };

  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent(html, { waitUntil: 'domcontentloaded' });
  const layout = await page.evaluate(() => {
    const regions = [...document.querySelectorAll<HTMLElement>('.table-scroll')];
    return {
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      bodyWidth: document.body.getBoundingClientRect().width,
      hasScrollingTable: regions.some((el) => el.scrollWidth > el.clientWidth + 1),
      allRegionsFit: regions.every((el) => el.getBoundingClientRect().width <= window.innerWidth + 1),
    };
  });
  expect(layout.docScrollWidth, 'page must not scroll sideways at 390px').toBeLessThanOrEqual(layout.innerWidth + 1);
  expect(layout.bodyWidth, 'body stays inside 390px viewport').toBeLessThanOrEqual(layout.innerWidth + 1);
  expect(layout.allRegionsFit, 'every .table-scroll stays inside 390px viewport').toBe(true);
  expect(layout.hasScrollingTable, 'wide measurement table scrolls inside its own .table-scroll box').toBe(true);
});
