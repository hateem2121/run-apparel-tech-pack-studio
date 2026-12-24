import { expect, test } from '@playwright/test';
import { axeViolations } from './support/metrics.ts';
import { setTheme, signInAs } from './support/studio.ts';

test.describe('Dedicated Manage access page', () => {
  test('Admin reaches Manage access via Admin tools, Home has no duplicate Administration card, and direct reload works', async ({
    page,
  }, testInfo) => {
    await signInAs(page, 'run_admin');
    await page.goto('/');
    await page.getByRole('banner').waitFor();
    await page.waitForLoadState('networkidle');

    // Home no longer renders the duplicate Administration card.
    await expect(page.locator('section[aria-label="Administration"]')).toHaveCount(0);

    // Open Admin tools -> Manage access (via Menu on phone).
    const header = page.getByRole('banner');
    if (testInfo.project.name === 'phone') {
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
    }
    await header.getByTestId('btn-admin-tools').click();
    const adminMenu = page.getByRole('menu', { name: 'Admin tools' });
    await expect(adminMenu.getByRole('menuitem', { name: 'Manage access' })).toBeVisible();
    await expect(adminMenu.getByRole('menuitem', { name: 'Audit log' })).toBeVisible();
    await expect(adminMenu.getByRole('menuitem', { name: 'System status' })).toBeVisible();

    await adminMenu.getByRole('menuitem', { name: 'Manage access' }).click();
    await expect(page).toHaveURL(/\/\?view=access$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Manage access' })).toBeVisible();
    await expect(header.locator('[aria-current="page"]')).toHaveText('Admin tools');

    // Direct reload preserves the Manage access page.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Manage access' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Invitations' })).toHaveAttribute('aria-selected', 'true');
  });

  test('Creating, searching, cancelling invitations, managing accounts, and Test inbox handoff work end to end', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'End-to-end CRUD flow runs on desktop.');
    await signInAs(page, 'run_admin');
    await page.goto('/?view=access');
    await expect(page.getByRole('heading', { level: 1, name: 'Manage access' })).toBeVisible();

    const uniqueEmail = `designer-${Date.now()}@brand.example`;

    // Fill invite form for a staff member and submit.
    await page.getByTestId('admin-invite-email').fill(uniqueEmail);
    await page.getByTestId('admin-invite-role').click();
    await page.getByRole('option', { name: 'RUN APPAREL Staff' }).click();
    await page.getByTestId('btn-create-invitation').click();

    await expect(page.getByTestId('admin-access-status')).toContainText(uniqueEmail);

    // Search issued invitations and cancel the newly created invitation.
    await page.getByTestId('search-invitations').fill(uniqueEmail);
    const cancelButton = page.getByRole('button', { name: `Cancel invitation for ${uniqueEmail}` });
    await expect(cancelButton).toBeVisible();
    await cancelButton.click();
    await expect(page.getByTestId('admin-access-status')).toContainText('Invitation cancelled.');
    await expect(cancelButton).toHaveCount(0);

    // Switch to Accounts tab and verify search + suspend/reactivate flow.
    await page.getByRole('tab', { name: 'Accounts' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Accounts' })).toBeVisible();

    const accountsList = page.getByRole('list', { name: 'Workspace accounts' });
    const suspendBtn = accountsList.getByRole('button', { name: /Suspend account for / }).first();
    if ((await suspendBtn.count()) > 0) {
      const label = (await suspendBtn.getAttribute('aria-label')) ?? '';
      const targetEmail = label.replace('Suspend account for ', '');
      await page.getByTestId('search-accounts').fill(targetEmail);
      await suspendBtn.click();
      await expect(page.getByTestId('admin-access-status')).toContainText(`Suspended ${targetEmail}`);

      const reactivateBtn = page.getByRole('button', { name: `Reactivate account for ${targetEmail}` });
      await expect(reactivateBtn).toBeVisible();
      await reactivateBtn.click();
      await expect(page.getByTestId('admin-access-status')).toContainText(`Reactivated account ${targetEmail}`);
    }

    // Test inbox tab is present in development_outbox mode and hands off to accept_invite dialog.
    const testInboxTab = page.getByRole('tab', { name: 'Test inbox' });
    if ((await testInboxTab.count()) > 0) {
      await testInboxTab.click();
      await expect(page.getByRole('heading', { level: 2, name: 'Test inbox' })).toBeVisible();
      await page.getByTestId('search-test-inbox').fill(uniqueEmail);
      const openInviteBtn = page.getByRole('button', { name: 'Open test invitation' }).first();
      await expect(openInviteBtn).toBeVisible();
      await openInviteBtn.click();
      const dialog = page.getByRole('dialog', { name: 'Account', exact: true });
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
  });

  test('Non-admin sessions are guarded on /?view=access', async ({ page }) => {
    for (const role of ['customer_alpha', 'run_staff'] as const) {
      await signInAs(page, role);
      await page.goto('/?view=access');
      await page.getByRole('banner').waitFor();
      await expect(page.getByRole('heading', { level: 1, name: 'Administrator access required' })).toBeVisible();
      await expect(page.getByTestId('admin-access-page')).toHaveCount(0);
      expect(await axeViolations(page)).toEqual([]);
    }
  });

  test('Manage access has zero axe violations across light, dark, and high-contrast themes', async ({ page }) => {
    await signInAs(page, 'run_admin');
    await page.goto('/?view=access');
    await expect(page.getByRole('heading', { level: 1, name: 'Manage access' })).toBeVisible();

    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      expect(await axeViolations(page), `${theme}: axe violations`).toEqual([]);
    }
  });
});
