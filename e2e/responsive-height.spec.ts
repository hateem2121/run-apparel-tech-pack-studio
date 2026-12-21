import { expect, type Page, test } from '@playwright/test';
import { goToStep, must, openPack, setTheme, setView, signInAs } from './support/studio.ts';

const CAPTURE = process.env.CAPTURE_RESPONSIVE_SCREENSHOTS === '1';

async function maybeScreenshot(page: Page, name: string) {
  if (!CAPTURE) return;
  await page.screenshot({ path: `/tmp/${name}.png` });
}

test.describe('Height-aware modals, menus, and sheets', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    // Viewports are explicitly controlled inside each test; running once under desktop avoids duplicates.
    test.skip(testInfo.project.name !== 'desktop', 'Viewports are explicitly set per test.');
  });

  test('NewPackFlow at 844x390 shows garment cards, compact step label, and reachable template link', async ({
    page,
  }) => {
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
    const dialogBox = must(await dialog.boundingBox(), 'dialog bounding box');
    expect(dialogBox.y).toBeGreaterThanOrEqual(0);
    expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(390);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(sideways).toBe(false);

    // At least one full row of garment cards is visible above the sticky footer.
    const firstCard = dialog
      .getByRole('radio', { name: 'T-shirts and polos', exact: true })
      .locator('xpath=ancestor::label[1]');
    const nextButton = dialog.getByRole('button', { name: 'Next' });
    const firstCardBox = must(await firstCard.boundingBox(), 'first card bounding box');
    const nextBox = must(await nextButton.boundingBox(), 'next button bounding box');
    expect(firstCardBox.height).toBeGreaterThanOrEqual(80);
    expect(firstCardBox.y + firstCardBox.height).toBeLessThanOrEqual(nextBox.y + 2);
    expect(nextBox.y + nextBox.height).toBeLessThanOrEqual(390);

    await maybeScreenshot(page, 'new-pack-844x390');

    // Selecting a card and scrolling to "Start from a template instead" works inside the dialog body.
    await firstCard.click();
    await expect(nextButton).toBeEnabled();
    const templateButton = dialog.getByRole('button', { name: 'Start from a template instead' });
    await templateButton.scrollIntoViewIfNeeded();
    await expect(templateButton).toBeVisible();
  });

  test('AuthWorkspaceModal Manage access at 844x390 is unclipped across light, dark, and high-contrast themes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await signInAs(page, 'run_admin');
    await page.goto('/');
    await page.getByRole('button', { name: 'Manage access' }).click();

    const dialog = page.getByRole('dialog', { name: 'Account', exact: true });
    await expect(dialog).toBeVisible();

    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      const modalCard = dialog.locator('> div').first();
      const box = must(await modalCard.boundingBox(), `${theme}: modal box`);
      const modalClipped = box.y < -1 || box.x < -1 || box.y + box.height > 391 || box.x + box.width > 845;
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

  test('AppHeader #studio-menu at 844x390 stays within calc(100dvh - 4rem), scrolls, and closes on outside tap', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await signInAs(page, 'run_admin');
    await page.goto('/');

    const menuButton = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menuButton).toBeVisible();
    await menuButton.click();
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');

    const menu = page.locator('#studio-menu');
    await expect(menu).toBeVisible();

    const metrics = await menu.evaluate((el) => {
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

  test('VectorCraftSheet fits 844x390 with reachable Done button and preserves >=260px canvas on taller screens', async ({
    page,
  }) => {
    await signInAs(page, 'customer_alpha');
    // Mock vectorCraftAvailable=true so the iframe canvas is rendered even when vendor bundle is absent.
    await page.route('**/api/v1/drawing-tools', async (route) => {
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

    const iframeBoxShort = must(await iframe.boundingBox(), 'iframe short box');
    const doneBoxShort = must(await doneBtn.boundingBox(), 'done short box');
    expect(iframeBoxShort.height).toBeGreaterThanOrEqual(120);
    expect(doneBoxShort.y + doneBoxShort.height).toBeLessThanOrEqual(390);

    await maybeScreenshot(page, 'vectorcraft-sheet-844x390');

    // On taller screens (1280x800 and 390x844), iframe preserves at least 260px of canvas height.
    for (const vp of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await expect
        .poll(async () => (await iframe.boundingBox())?.height ?? 0, {
          message: `${vp.width}x${vp.height} canvas height`,
        })
        .toBeGreaterThanOrEqual(260);
      const doneBoxTall = must(await doneBtn.boundingBox(), `${vp.width}x${vp.height} done`);
      expect(doneBoxTall.y + doneBoxTall.height, `${vp.width}x${vp.height} done reachable`).toBeLessThanOrEqual(
        vp.height,
      );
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
      const authModal = page.getByRole('dialog', { name: 'Account', exact: true });
      await expect(authModal).toBeVisible();
      const box = must(await authModal.locator('> div').first().boundingBox(), 'auth modal box');
      expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
      await page.keyboard.press('Escape');
      await expect(authModal).toBeHidden();
    }
  });

  test('NewPackFlow, SendForReviewDialog, and ImportFlow separate scrollable body from flush footer with zero bleed-through', async ({
    page,
  }) => {
    const assertWizardContainment = async (label: string, isShort: boolean) => {
      const metrics = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]') as HTMLElement | null;
        const modal = dialog?.parentElement as HTMLElement | null;
        const panels = dialog?.querySelector('[data-step-flow-panels]') as HTMLElement | null;
        const footer = panels?.nextElementSibling as HTMLElement | null;
        if (!dialog || !modal || !panels || !footer) {
          throw new Error('Missing wizard dialog structure');
        }
        // Scroll the wizard body halfway down when it overflows so any bleed-through would be exposed.
        if (panels.scrollHeight > panels.clientHeight) {
          panels.scrollTop = Math.min(120, panels.scrollHeight - panels.clientHeight);
        }
        const modalRect = modal.getBoundingClientRect();
        const panelsRect = panels.getBoundingClientRect();
        const footerRect = footer.getBoundingClientRect();
        const footerStyle = getComputedStyle(footer);
        const panelsStyle = getComputedStyle(panels);

        // Verify no ancestor between panels and modal creates a second scrollbar.
        let doubleScrollbar = false;
        for (let el = panels.parentElement; el && el !== modal; el = el.parentElement) {
          const cs = getComputedStyle(el);
          if (['auto', 'scroll'].includes(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) {
            doubleScrollbar = true;
          }
        }

        return {
          panelsOverflowY: panelsStyle.overflowY,
          panelsBottom: panelsRect.bottom,
          footerTop: footerRect.top,
          footerBottom: footerRect.bottom,
          modalBottom: modalRect.bottom,
          footerPosition: footerStyle.position,
          footerBorderTopWidth: parseFloat(footerStyle.borderTopWidth),
          footerPaddingBottom: parseFloat(footerStyle.paddingBottom),
          doubleScrollbar,
        };
      });

      expect(['auto', 'scroll'], `${label}: WizardPanels must be scrollable`).toContain(metrics.panelsOverflowY);
      expect(metrics.footerPosition, `${label}: footer must not be sticky`).not.toBe('sticky');
      expect(metrics.footerBorderTopWidth, `${label}: footer must have top divider`).toBeGreaterThan(0);
      expect(metrics.panelsBottom, `${label}: scrollable panels must clip at or above footer top`).toBeLessThanOrEqual(
        metrics.footerTop + 1,
      );
      expect(
        Math.abs(metrics.footerBottom - metrics.modalBottom),
        `${label}: footer bottom must sit flush with modal bottom (zero gap for bleed-through)`,
      ).toBeLessThanOrEqual(1);
      expect(metrics.doubleScrollbar, `${label}: must not render double scrollbars`).toBe(false);
      if (isShort) {
        expect(metrics.footerPaddingBottom, `${label}: short viewport footer pb-safe-3`).toBeCloseTo(12, 0);
      } else {
        expect(metrics.footerPaddingBottom, `${label}: standard viewport footer pb-safe-8`).toBeCloseTo(32, 0);
      }
    };

    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();

    // 1. NewPackFlow across 640x400, 844x390, 1280x800, and 390x844
    for (const vp of [
      { width: 640, height: 400, short: true, shot: 'wizard-new-pack-640x400' },
      { width: 844, height: 390, short: true, shot: 'wizard-new-pack-844x390' },
      { width: 1280, height: 800, short: false, shot: 'wizard-new-pack-1280x800' },
      { width: 390, height: 844, short: false, shot: 'wizard-new-pack-390x844' },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.getByRole('button', { name: 'New tech pack' }).click();
      const dialog = page.getByRole('dialog', { name: 'New tech pack' });
      await expect(dialog).toBeVisible();
      await assertWizardContainment(`NewPackFlow ${vp.width}x${vp.height}`, vp.short);
      await maybeScreenshot(page, vp.shot);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }

    // 2. SendForReviewDialog and ImportFlow at 640x400 and 844x390
    await openPack(page);
    await setView(page, 'simple');
    await goToStep(page, 'Check and send');

    for (const vp of [
      { width: 640, height: 400, shot: 'wizard-send-review-640x400' },
      { width: 844, height: 390, shot: 'wizard-send-review-844x390' },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.getByTestId('btn-open-submission-wizard').click();
      const reviewDialog = page.getByRole('dialog', { name: 'Send for review' });
      await expect(reviewDialog).toBeVisible();
      await assertWizardContainment(`SendForReviewDialog ${vp.width}x${vp.height}`, true);
      await maybeScreenshot(page, vp.shot);
      await page.keyboard.press('Escape');
      await expect(reviewDialog).toBeHidden();

      await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
      const importDialog = page.getByRole('dialog', { name: 'Bring in a file' });
      await expect(importDialog).toBeVisible();
      await assertWizardContainment(`ImportFlow ${vp.width}x${vp.height}`, true);
      await page.keyboard.press('Escape');
      await expect(importDialog).toBeHidden();
    }
  });
});
