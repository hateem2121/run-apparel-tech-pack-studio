import { expect, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, goToStep, openPack, signInAs } from './support/studio.ts';

test('CostingPage shows Try again on initial load failure and recovers on retry', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop recovery check');
  await signInAs(page, 'run_staff');

  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('run_staff'),
    data: {
      styleCode: `ERR-CST-${Date.now().toString(36).toUpperCase()}`,
      styleName: 'Costing retry hoodie',
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { project } = (await res.json()) as { project: TechPackProject };

  let shouldFailCosting = true;
  let attempts = 0;
  await page.route(`**/api/v1/projects/${project.id}/costing`, async (route) => {
    attempts += 1;
    if (route.request().method() === 'GET' && shouldFailCosting) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Temporary costing service outage.' }),
      });
      return;
    }
    await route.continue();
  });

  await openPack(page, project.id);
  await goToStep(page, 'Costing (staff only)');

  const panel = page.getByTestId('costing-panel');
  const alert = panel.getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Temporary costing service outage.');
  const retryButton = alert.getByRole('button', { name: 'Try again' });
  await expect(retryButton).toBeVisible();

  await page.screenshot({ path: '/tmp/costing-error-retry.png' });

  shouldFailCosting = false;
  await retryButton.click();
  await expect(panel.getByTestId('costing-totals-words')).toBeVisible();
  await expect(alert).toHaveCount(0);
  expect(attempts).toBeGreaterThanOrEqual(2);
});

test('AppErrorBoundary catches failing lazy views and clears automatically on navigation', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop recovery check');
  await signInAs(page, 'run_staff');

  await page.route('**/TemplateLibraryStudio*', (route) => route.abort('failed'));

  await page.goto('/');
  await page.getByRole('heading', { name: /Tech packs/i }).waitFor();

  await page.goto('/?view=templates');
  const alert = page.locator('[data-error-scope="view"][role="alert"]');
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Couldn’t open the template library.');
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Reload studio' })).toBeVisible();

  await page.screenshot({ path: '/tmp/view-error-boundary.png' });

  // Navigating to another view via header resets the view error boundary automatically.
  await page.getByRole('link', { name: 'Projects' }).first().click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Tech packs/i })).toBeVisible();
});

test('AppErrorBoundary isolates failing lazy dialogs without unmounting the main view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop recovery check');
  await signInAs(page, 'customer_alpha');

  await page.route('**/NewPackFlow*', (route) => route.abort('failed'));

  await page.goto('/');
  const mainHeading = page.getByRole('heading', { name: /Tech packs/i });
  await expect(mainHeading).toBeVisible();

  await page
    .getByRole('button', { name: /New tech pack/i })
    .first()
    .click();

  const dialogAlert = page.locator('[data-error-scope="dialog"][role="alert"]');
  await expect(dialogAlert).toBeVisible();
  await expect(dialogAlert).toContainText('Couldn’t open the new pack form.');
  await expect(dialogAlert.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(dialogAlert.getByRole('button', { name: 'Reload studio' })).toBeVisible();
  await expect(mainHeading).toBeVisible();

  await page.screenshot({ path: '/tmp/dialog-error-boundary.png' });

  await dialogAlert.getByRole('button', { name: 'Close' }).click();
  await expect(dialogAlert).toHaveCount(0);
  await expect(mainHeading).toBeVisible();
});
