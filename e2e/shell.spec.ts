import { expect, type Page, test } from '@playwright/test';
import { axeViolations } from './support/metrics.ts';
import { type DevFixture, must, openPack, signInAs } from './support/studio.ts';

// Plan 1, Task 6: a one-row header that always shows where you are.
// Staff accounts see the most links, so they are the hardest case.

const header = (page: Page) => page.getByRole('banner');

async function headerHeight(page: Page): Promise<number> {
  return must(await header(page).boundingBox(), 'header boundingBox').height;
}

async function open(page: Page, fixture: DevFixture, path: string) {
  await signInAs(page, fixture);
  await page.goto(path);
  await header(page).waitFor();
  await page.waitForLoadState('networkidle');
}

for (const width of [1280, 1024]) {
  test(`header is one row, 64px or less, at ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set here.');
    await page.setViewportSize({ width, height: 900 });
    for (const fixture of ['run_staff', 'run_admin', 'customer_alpha'] as const) {
      await open(page, fixture, '/');
      expect(await headerHeight(page), `${fixture} at ${width}px`).toBeLessThanOrEqual(64);
    }
  });
}

for (const width of [390, 320]) {
  test(`header is one row, 56px or less, on a ${width}px phone`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'Phone width only.');
    await page.setViewportSize({ width, height: 800 });
    for (const fixture of ['run_staff', 'customer_alpha'] as const) {
      await open(page, fixture, '/');
      expect(await headerHeight(page), fixture).toBeLessThanOrEqual(56);
    }
    // The main action stays one tap away for people who start packs.
    await expect(page.getByRole('button', { name: 'New tech pack' })).toBeVisible();
  });
}

const PAGES: { name: string; fixture: DevFixture; path: string; link: string | RegExp }[] = [
  { name: 'projects', fixture: 'customer_alpha', path: '/', link: 'Projects' },
  { name: 'templates', fixture: 'customer_alpha', path: '/?view=templates', link: 'Templates' },
  { name: 'review queue', fixture: 'run_staff', path: '/?view=review-queue', link: 'Review queue' },
  { name: 'manage access', fixture: 'run_admin', path: '/?view=access', link: 'Manage access' },
  { name: 'system status', fixture: 'run_admin', path: '/?view=system', link: 'System status' },
  { name: 'audit log', fixture: 'run_admin', path: '/?view=audit-log', link: 'Audit log' },
];

for (const target of PAGES) {
  test(`"you are here" on ${target.name}`, async ({ page }) => {
    await open(page, target.fixture, target.path);
    const current = header(page).locator('[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveText(target.link);
  });
}

test('"you are here" in the editor', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  await openPack(page);
  const current = header(page).locator('[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveText('Editor');
});

test('Review queue is not highlighted on other pages', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Links are inline on desktop.');
  await open(page, 'run_staff', '/');
  const review = header(page).getByRole('link', { name: 'Review queue' });
  const templates = header(page).getByRole('link', { name: 'Templates' });
  await expect(review).not.toHaveAttribute('aria-current', 'page');
  const look = (el: Element) => {
    const cs = getComputedStyle(el);
    return [cs.fontWeight, cs.color, cs.textDecorationLine].join('|');
  };
  expect(await review.evaluate(look)).toBe(await templates.evaluate(look));
});

test('on a phone one Menu button opens the same links', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone width only.');
  await open(page, 'run_staff', '/');
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  for (const name of ['Projects', 'Templates', 'Editor', 'Review queue']) {
    await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('link', { name: 'Templates', exact: true }).click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(header(page).locator('[aria-current="page"]')).toHaveText('Templates');
});

test('header: axe finds nothing', async ({ page }) => {
  await open(page, 'run_staff', '/');
  expect(await axeViolations(page)).toEqual([]);
});
