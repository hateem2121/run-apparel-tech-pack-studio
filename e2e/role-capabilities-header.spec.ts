import { expect, type Page, test } from '@playwright/test';
import { axeViolations } from './support/metrics.ts';
import { openPack, signInAs } from './support/studio.ts';

async function interceptActor(
  page: Page,
  overrides: {
    role: 'customer' | 'factory';
    brandRole?: 'owner' | 'editor' | 'viewer';
    organizationId?: string;
    organizationName?: string;
    displayName?: string;
  },
) {
  const patchResponse = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    const response = await route.fetch();
    const json = (await response.json()) as {
      activeActor?: Record<string, unknown>;
      actor?: Record<string, unknown>;
    };
    if (json.activeActor) {
      json.activeActor = {
        ...json.activeActor,
        ...overrides,
      };
    }
    if (json.actor) {
      json.actor = {
        ...json.actor,
        ...overrides,
      };
    }
    await route.fulfill({ response, json });
  };

  await page.route('**/api/v1/system/status', patchResponse);
  await page.route('**/api/v1/auth/session', patchResponse);
}

test.describe('Centralized role capabilities and header menus', () => {
  test('non-admin customer never sees Admin tools even with devAuthFixturesEnabled', async ({ page }, testInfo) => {
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    const header = page.getByRole('banner');
    await header.waitFor();
    await page.waitForLoadState('networkidle');

    if (testInfo.project.name === 'phone') {
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
    }

    await expect(header.getByRole('button', { name: 'Admin tools' })).toHaveCount(0);
    await expect(header.locator('summary', { hasText: 'Admin tools' })).toHaveCount(0);
    await expect(header.getByRole('link', { name: 'Templates' })).toBeVisible();
  });

  test('clicking Editor with zero projects shows clear status feedback instead of doing nothing', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop inline header links.');
    await signInAs(page, 'customer_beta');
    await page.goto('/');
    const header = page.getByRole('banner');
    await header.waitFor();
    await page.waitForLoadState('networkidle');

    await header.getByRole('link', { name: 'Editor' }).click();
    await expect(page.getByRole('status').filter({ hasText: /Open or create a tech pack first/i })).toBeVisible();
  });

  test('staff and admin can dismiss Admin tools via Escape, outside click, and Alerts interaction', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop inline header links.');
    await signInAs(page, 'run_admin');
    await page.goto('/');
    const header = page.getByRole('banner');
    await header.waitFor();
    await page.waitForLoadState('networkidle');

    const adminButton = header.getByTestId('btn-admin-tools');
    await expect(adminButton).toBeVisible();

    // 1. Open and dismiss with Escape
    await adminButton.click();
    const menu = page.getByRole('menu', { name: 'Admin tools' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Audit log' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'System status' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(adminButton).toBeFocused();

    // 2. Open and dismiss with outside pointer click
    await adminButton.click();
    await expect(menu).toBeVisible();
    await page.mouse.click(24, 240);
    await expect(menu).toBeHidden();

    // 3. Open and dismiss by clicking Alerts button
    await adminButton.click();
    await expect(menu).toBeVisible();
    const alertsBox = await header.getByTestId('btn-open-notifications').boundingBox();
    expect(alertsBox).not.toBeNull();
    if (alertsBox) {
      await page.mouse.click(alertsBox.x + alertsBox.width / 2, alertsBox.y + alertsBox.height / 2);
    }
    await expect(menu).toBeHidden();

    // 4. Staff user sees System status only (not Audit log)
    await signInAs(page, 'run_staff');
    await page.goto('/');
    await header.waitFor();
    await page.waitForLoadState('networkidle');
    await header.getByTestId('btn-admin-tools').click();
    const staffMenu = page.getByRole('menu', { name: 'Admin tools' });
    await expect(staffMenu.getByRole('menuitem', { name: 'System status' })).toBeVisible();
    await expect(staffMenu.getByRole('menuitem', { name: 'Audit log' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(staffMenu).toBeHidden();
  });

  test('brand viewer sees no creation or mutation actions on ProjectsHome and opens packs read-only without 403 or unsaved traps', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop inline header links.');
    await signInAs(page, 'customer_alpha');
    await interceptActor(page, {
      role: 'customer',
      brandRole: 'viewer',
      displayName: 'Vera Viewer (Atelier Nord)',
    });

    const failedWrites: string[] = [];
    page.on('response', (res) => {
      if (res.status() === 403 && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(res.request().method())) {
        failedWrites.push(`${res.request().method()} ${res.url()}`);
      }
    });

    await page.goto('/');
    await page.getByRole('banner').waitFor();
    await page.waitForLoadState('networkidle');

    // No creation buttons or toolbar More (import/restore) menu
    await expect(page.getByRole('button', { name: 'New tech pack' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
    await expect(page.getByRole('banner').getByRole('button', { name: 'Admin tools' })).toHaveCount(0);

    // Pack menu only exposes read-only Download a copy
    const packMoreBtn = page.getByRole('button', { name: /^More for / }).first();
    await packMoreBtn.click();
    await expect(page.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible();
    for (const forbidden of [
      'Rename',
      'Duplicate',
      'Archive',
      'Restore',
      'Add to favourites',
      'Remove from favourites',
      'Delete draft permanently',
    ]) {
      await expect(page.getByRole('menuitem', { name: forbidden })).toHaveCount(0);
    }
    await page.keyboard.press('Escape');

    // Templates page hides Use template button
    await page.getByRole('banner').getByRole('link', { name: 'Templates' }).click();
    await page.getByTestId('template-detail-inspector').waitFor();
    await expect(page.getByTestId('btn-instantiate-from-template')).toHaveCount(0);

    // Editor opens in read-only mode without Duplicate action and leaves cleanly without unsaved guard
    await openPack(page);
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await expect(page.getByRole('menuitem', { name: /Duplicate/i })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByRole('banner').getByRole('link', { name: 'Projects' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page).toHaveTitle(/^Projects - /);
    expect(failedWrites).toEqual([]);
  });

  test('factory user does not see Templates or Review queue, cannot use templates, and sees recovery card on review_queue', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop inline header links.');
    await signInAs(page, 'customer_alpha');
    await interceptActor(page, {
      role: 'factory',
      brandRole: undefined,
      organizationId: 'org_factory_partner',
      organizationName: 'Partner Factory Co.',
      displayName: 'Kenji Sato (Partner Factory)',
    });

    await page.goto('/');
    const header = page.getByRole('banner');
    await header.waitFor();
    await page.waitForLoadState('networkidle');

    await expect(header.getByRole('link', { name: 'Templates' })).toHaveCount(0);
    await expect(header.getByRole('link', { name: 'Review queue' })).toHaveCount(0);
    await expect(header.getByRole('button', { name: 'Admin tools' })).toHaveCount(0);

    // Direct visit to review_queue shows clear recovery card instead of blank screen
    await page.goto('/?view=review-queue');
    await header.waitFor();
    await expect(page.getByRole('heading', { name: 'Staff review page' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Go to Projects' })).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);

    // Direct visit to templates cannot open create modal
    await page.goto('/?view=templates');
    await page.getByTestId('template-detail-inspector').waitFor();
    await expect(page.getByTestId('btn-instantiate-from-template')).toHaveCount(0);
  });
});
