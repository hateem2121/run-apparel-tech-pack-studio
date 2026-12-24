import { expect, test } from '@playwright/test';
import { axeViolations } from './support/metrics.ts';
import { openPack, signInAs } from './support/studio.ts';

const STUDIO_TITLE = 'RUN APPAREL Tech Pack Studio';

test.describe('route titles, main focus, unauthorized h1, and save focus', () => {
  test('initial load sets document.title without shifting focus to #main-content', async ({ page }) => {
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByRole('banner').waitFor();
    await page.waitForLoadState('networkidle');

    await expect(page).toHaveTitle(`Projects - ${STUDIO_TITLE}`);
    const activeId = await page.evaluate(() => document.activeElement?.id ?? '');
    expect(activeId).not.toBe('main-content');
  });

  test('header navigation and browser Back/Forward update title and focus #main-content', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop inline header links.');
    await signInAs(page, 'run_admin');
    await page.goto('/');
    const header = page.getByRole('banner');
    await header.waitFor();
    await page.waitForLoadState('networkidle');

    await expect(page).toHaveTitle(`Projects - ${STUDIO_TITLE}`);

    // Navigate to Templates
    await header.getByRole('link', { name: 'Templates' }).click();
    await expect(page).toHaveTitle(`Templates - ${STUDIO_TITLE}`);
    await expect(page.locator('#main-content')).toBeFocused();

    // Navigate to Review queue
    await header.getByRole('link', { name: 'Review queue' }).click();
    await expect(page).toHaveTitle(`Review queue - ${STUDIO_TITLE}`);
    await expect(page.locator('#main-content')).toBeFocused();

    // Navigate to Admin tools -> Manage access
    await header.getByRole('button', { name: 'Admin tools' }).click();
    await page.getByRole('menuitem', { name: 'Manage access' }).click();
    await expect(page).toHaveTitle(`Manage access - ${STUDIO_TITLE}`);
    await expect(page.locator('#main-content')).toBeFocused();

    // Navigate to Admin tools -> System status
    await header.getByRole('button', { name: 'Admin tools' }).click();
    await page.getByRole('menuitem', { name: 'System status' }).click();
    await expect(page).toHaveTitle(`System status - ${STUDIO_TITLE}`);
    await expect(page.locator('#main-content')).toBeFocused();

    // Navigate to Admin tools -> Audit log
    await header.getByRole('button', { name: 'Admin tools' }).click();
    await page.getByRole('menuitem', { name: 'Audit log' }).click();
    await expect(page).toHaveTitle(`Audit log - ${STUDIO_TITLE}`);
    await expect(page.locator('#main-content')).toBeFocused();

    // Navigate to Account
    await header.getByRole('button', { name: /Sample:|Account/ }).click();
    await page
      .getByRole('menu', { name: /Sample:|Account/ })
      .getByRole('menuitem', { name: /^Account/ })
      .click();
    await expect(page).toHaveTitle(`Account - ${STUDIO_TITLE}`);
    await expect(page.locator('#main-content')).toBeFocused();

    // Browser Back -> Audit log
    await page.goBack();
    await expect(page).toHaveTitle(`Audit log - ${STUDIO_TITLE}`);
    await expect(page.locator('#main-content')).toBeFocused();

    // Browser Forward -> Account
    await page.goForward();
    await expect(page).toHaveTitle(`Account - ${STUDIO_TITLE}`);
    await expect(page.locator('#main-content')).toBeFocused();
  });

  test('opening restricted staff views as a customer sets title and renders one h1', async ({ page }) => {
    await signInAs(page, 'customer_alpha');

    for (const path of ['/?view=system', '/?view=audit-log']) {
      await page.goto(path);
      await page.getByRole('banner').waitFor();
      await page.waitForLoadState('networkidle');

      await expect(page).toHaveTitle(`Staff access required - ${STUDIO_TITLE}`);
      const h1s = page.locator('h1');
      await expect(h1s).toHaveCount(1);
      await expect(h1s).toHaveText('Staff access required');
      expect(await axeViolations(page)).toEqual([]);
    }

    await page.goto('/?view=access');
    await page.getByRole('banner').waitFor();
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveTitle(`Administrator access required - ${STUDIO_TITLE}`);
    const accessH1s = page.locator('h1');
    await expect(accessH1s).toHaveCount(1);
    await expect(accessH1s).toHaveText('Administrator access required');
    expect(await axeViolations(page)).toEqual([]);
  });

  test('Ctrl+S in ProjectWorkspace flushes, saves, and keeps focus on the active input', async ({ page }) => {
    await signInAs(page, 'customer_alpha');
    await openPack(page);

    await expect(page).toHaveTitle(new RegExp(`- Editor - ${STUDIO_TITLE}$`));

    const summaryInput = page
      .locator('main input:not([disabled]):not([type="hidden"]), main textarea:not([disabled])')
      .first();
    await summaryInput.waitFor({ state: 'visible' });
    await summaryInput.click();
    await expect(summaryInput).toBeFocused();

    const originalValue = await summaryInput.inputValue();
    const updatedValue = `${originalValue} `;
    await summaryInput.fill(updatedValue);
    await expect(summaryInput).toBeFocused();

    const savePromise = page.waitForResponse(
      (response) => response.url().includes('/api/v1/projects/') && response.request().method() === 'PUT',
    );
    await page.keyboard.press('Control+s');
    const saveResponse = await savePromise;
    expect(saveResponse.ok()).toBe(true);

    // Focus must remain on the same input field after the flush & save tick
    await expect(summaryInput).toBeFocused();

    // Restore original value cleanly
    await summaryInput.fill(originalValue);
    const restorePromise = page.waitForResponse(
      (response) => response.url().includes('/api/v1/projects/') && response.request().method() === 'PUT',
    );
    await page.keyboard.press('Control+s');
    expect((await restorePromise).ok()).toBe(true);
    await expect(summaryInput).toBeFocused();
  });
});
