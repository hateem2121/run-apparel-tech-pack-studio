import { expect, test, type Page } from '@playwright/test';
import { goToStep, openPack, setTheme, setView, signInAs } from './support/studio.ts';

const CAPTURE = process.env.CAPTURE_RESPONSIVE_SCREENSHOTS === '1';

async function maybeScreenshot(page: Page, name: string) {
  if (!CAPTURE) return;
  await page.screenshot({ path: `/tmp/${name}.png` });
}

test.describe('Height-aware modals, menus, and sheets', () => {
  test.beforeEach(({ }, testInfo) => {
    // Viewports are explicitly controlled inside each test; running once under desktop avoids duplicates.
    test.skip(testInfo.project.name !== 'desktop', 'Viewports are explicitly set per test.');
  });

  test('NewPackFlow at 844x390 shows garment cards, compact step label, and reachable template link', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
    await page.getByRole('button', { name: 'New tech pack' }).click();

    const dialog = page.getByRole('dialog', { name: 'New tech pack' });
    await expect(dialog).toBeVisible();

    // Compact step indicator is shown instead of the full WizardStepList on short viewports.
    await expect(dialog.getByText('Step 1 of 3')).toBeVisible();

    // Dialog fits inside the 390px viewport with no horizontal overflow.
    const dialogBox = await dialog.boundingBox();
    expect(dialogBox).not.toBeNull();
    expect(dialogBox!.y).toBeGreaterThanOrEqual(0);
    expect(dialogBox!.y + dialogBox!.height).toBeLessThanOrEqual(390);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(sideways).toBe(false);

    // At least one full row of garment cards is visible above the sticky footer.
    const firstCard = dialog.getByRole('radio', { name: 'T-shirts and polos', exact: true }).locator('xpath=ancestor::label[1]');
    const nextButton = dialog.getByRole('button', { name: 'Next' });
    const firstCardBox = await firstCard.boundingBox();
    const nextBox = await nextButton.boundingBox();
    expect(firstCardBox).not.toBeNull();
    expect(nextBox).not.toBeNull();
    expect(firstCardBox!.height).toBeGreaterThanOrEqual(80);
    expect(firstCardBox!.y + firstCardBox!.height).toBeLessThanOrEqual(nextBox!.y + 2);
    expect(nextBox!.y + nextBox!.height).toBeLessThanOrEqual(390);

    await maybeScreenshot(page, 'new-pack-844x390');

    // Selecting a card and scrolling to "Start from a template instead" works inside the dialog body.
    await firstCard.click();
    await expect(nextButton).toBeEnabled();
    const templateButton = dialog.getByRole('button', { name: 'Start from a template instead' });
    await templateButton.scrollIntoViewIfNeeded();
    await expect(templateButton).toBeVisible();
  });

  test('AuthWorkspaceModal Manage access at 844x390 is unclipped across light, dark, and high-contrast themes', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await signInAs(page, 'run_admin');
    await page.goto('/');
    await page.getByRole('button', { name: 'Manage access' }).click();

    const dialog = page.getByRole('dialog', { name: 'Account' });
    await expect(dialog).toBeVisible();

    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      const modalCard = dialog.locator('> div').first();
      const box = await modalCard.boundingBox();
      expect(box, `${theme}: modal box`).not.toBeNull();
      const modalClipped =
        box!.y < -1 || box!.x < -1 || box!.y + box!.height > 391 || box!.x + box!.width > 845;
      expect(modalClipped, `${theme}: modalClipped must be false`).toBe(false);

      // Invite form inputs and submit button are reachable inside the scrollable panel.
      const emailInput = dialog.getByLabel('Email address');
      await emailInput.scrollIntoViewIfNeeded();
      await expect(emailInput).toBeVisible();
      const submitBtn = dialog.getByRole('button', { name: /Send invitation|Create test invitation/ });
      await submitBtn.scrollIntoViewIfNeeded();
      await expect(submitBtn).toBeVisible();

      if (theme === 'light') {
        await emailInput.scrollIntoViewIfNeeded();
        await maybeScreenshot(page, 'auth-manage-access-844x390-light');
      }
      if (theme === 'dark') {
        await maybeScreenshot(page, 'auth-manage-access-844x390-dark');
      }
    }

    // Verify the form can be filled in landscape without clipping.
    await setTheme(page, 'light');
    await dialog.getByLabel('Email address').fill('landscape-invite@brand.example');
    await dialog.getByLabel('Access level').selectOption('staff');
    const submitBtn = dialog.getByRole('button', { name: /Send invitation|Create test invitation/ });
    await submitBtn.scrollIntoViewIfNeeded();
    await expect(submitBtn).toBeVisible();
  });

  test('AppHeader #studio-menu at 844x390 stays within calc(100dvh - 4rem), scrolls, and closes on outside tap', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await signInAs(page, 'run_admin');
    await page.goto('/');

    const menuButton = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menuButton).toBeVisible();
    await menuButton.click();
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');

    const menu = page.locator('#studio-menu');
    await expect(menu).toBeVisible();

    const metrics = await menu.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        bottom: rect.bottom,
        height: rect.height,
        maxHeight: cs.maxHeight,
        overflowY: cs.overflowY,
      };
    });
    // calc(100dvh - 4rem) at 390px = 326px; menu bottom must fit inside viewport height (390px).
    expect(metrics.height).toBeLessThanOrEqual(327);
    expect(metrics.bottom).toBeLessThanOrEqual(390);
    expect(['auto', 'scroll']).toContain(metrics.overflowY);

    await maybeScreenshot(page, 'studio-menu-844x390');

    // Tapping outside the menu closes it.
    await page.mouse.click(420, 385);
    await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    await expect(menu).toBeHidden();
  });

  test('VectorCraftSheet fits 844x390 with reachable Done button and preserves >=260px canvas on taller screens', async ({ page }) => {
    await signInAs(page, 'customer_alpha');
    // Mock vectorCraftAvailable=true so the iframe canvas is rendered even when vendor bundle is absent.
    await page.route('**/api/v1/drawing-tools', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ vectorCraftAvailable: true }),
      });
    });

    await page.setViewportSize({ width: 844, height: 390 });
    await openPack(page);
    await setView(page, 'simple');
    await goToStep(page, 'Drawings');

    await page.getByRole('button', { name: 'Drawing tools' }).click();
    await page.getByRole('menuitem', { name: 'Open VectorCraft CAD editor' }).click();

    const sheet = page.getByRole('dialog', { name: 'VectorCraft CAD workbench' });
    await expect(sheet).toBeVisible();

    const iframe = sheet.locator('iframe[title="VectorCraft vector editor"]');
    const doneBtn = sheet.getByRole('button', { name: 'Done' });
    await expect(iframe).toBeVisible();
    await expect(doneBtn).toBeVisible();

    const iframeBoxShort = await iframe.boundingBox();
    const doneBoxShort = await doneBtn.boundingBox();
    expect(iframeBoxShort).not.toBeNull();
    expect(doneBoxShort).not.toBeNull();
    expect(iframeBoxShort!.height).toBeGreaterThanOrEqual(120);
    expect(doneBoxShort!.y + doneBoxShort!.height).toBeLessThanOrEqual(390);

    await maybeScreenshot(page, 'vectorcraft-sheet-844x390');

    // On taller screens (1280x800 and 390x844), iframe preserves at least 260px of canvas height.
    for (const vp of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      const iframeBoxTall = await iframe.boundingBox();
      const doneBoxTall = await doneBtn.boundingBox();
      expect(iframeBoxTall, `${vp.width}x${vp.height} iframe`).not.toBeNull();
      expect(doneBoxTall, `${vp.width}x${vp.height} done`).not.toBeNull();
      expect(iframeBoxTall!.height, `${vp.width}x${vp.height} canvas height`).toBeGreaterThanOrEqual(260);
      expect(doneBoxTall!.y + doneBoxTall!.height, `${vp.width}x${vp.height} done reachable`).toBeLessThanOrEqual(vp.height);
    }

    await doneBtn.click();
    await expect(sheet).toBeHidden();
  });

  test('NewPackFlow and AuthWorkspaceModal have no horizontal overflow at 390x844 and 1280x800', async ({ page }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      await signInAs(page, 'customer_alpha');
      await page.goto('/');
      await page.getByRole('button', { name: 'New tech pack' }).click();
      const newPack = page.getByRole('dialog', { name: 'New tech pack' });
      await expect(newPack).toBeVisible();
      if (vp.width >= 1280) {
        // Desktop keeps full WizardStepList visible (not collapsed to Step 1 of 3).
        await expect(newPack.getByText('Step 1 of 3')).toBeHidden();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
      await page.keyboard.press('Escape');
      await expect(newPack).toBeHidden();

      await signInAs(page, 'run_admin');
      await page.goto('/');
      await page.getByRole('button', { name: 'Manage access' }).click();
      const authModal = page.getByRole('dialog', { name: 'Account' });
      await expect(authModal).toBeVisible();
      const box = await authModal.locator('> div').first().boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
      await page.keyboard.press('Escape');
      await expect(authModal).toBeHidden();
    }
  });
});
