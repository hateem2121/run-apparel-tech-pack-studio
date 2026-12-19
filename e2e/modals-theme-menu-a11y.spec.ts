import { expect, test, type Page } from '@playwright/test';
import { goToStep, openPack, setView, signInAs, STARTER_PACK_ID } from './support/studio.ts';

async function assertBackgroundHiddenFromAT(page: Page) {
  const state = await page.evaluate(() => {
    const root = document.getElementById('root');
    const header = document.querySelector('header');
    const main = document.querySelector('main');
    const isHidden = (el: Element | null) => {
      if (!el) return true;
      let cur: Element | null = el;
      while (cur && cur !== document.body) {
        if (cur.getAttribute('aria-hidden') === 'true' || (cur as HTMLElement).inert) {
          return true;
        }
        cur = cur.parentElement;
      }
      return false;
    };
    return {
      rootHidden: isHidden(root),
      headerHidden: isHidden(header),
      mainHidden: isHidden(main),
    };
  });
  expect(state.rootHidden, '#root should be hidden from assistive technology').toBe(true);
  expect(state.headerHidden, '<header> should be hidden from assistive technology').toBe(true);
  expect(state.mainHidden, '<main> should be hidden from assistive technology').toBe(true);
}

test('AppHeader theme menu supports keyboard navigation, menuitemradio state, and Escape focus restoration', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');

  // On phone viewport, open the header navigation drawer first.
  const mobileMenuBtn = page.getByRole('button', { name: 'Menu', exact: true });
  if (await mobileMenuBtn.isVisible()) {
    await mobileMenuBtn.click();
  }

  const trigger = page.getByTestId('btn-theme-menu');
  await expect(trigger).toBeVisible();
  await trigger.focus();

  // Open with Enter and verify focus moves into the menu
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Theme' });
  await expect(menu).toBeVisible();

  const items = menu.getByRole('menuitemradio');
  await expect(items).toHaveCount(4);

  // Active option (Match device / system by default) has aria-checked="true", others "false"
  const checkedStates = await items.evaluateAll(nodes =>
    nodes.map(node => ({
      text: node.textContent?.trim(),
      checked: node.getAttribute('aria-checked'),
    })),
  );
  expect(checkedStates.filter(item => item.checked === 'true')).toHaveLength(1);
  expect(checkedStates.filter(item => item.checked === 'false')).toHaveLength(3);

  // Verify focus moved inside the menu
  const focusedInsideMenu = await page.evaluate(() => Boolean(document.activeElement?.closest('[role="menu"]')));
  expect(focusedInsideMenu).toBe(true);

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    const vp = page.viewportSize();
    await page.screenshot({ path: `/tmp/theme-menu-${vp?.width ?? 0}px.png` });
  }

  // Navigate with ArrowDown, End, Home, ArrowUp
  await page.keyboard.press('Home');
  const firstText = await page.evaluate(() => document.activeElement?.textContent?.trim());
  expect(firstText).toBe('Match device');

  await page.keyboard.press('ArrowDown');
  const secondText = await page.evaluate(() => document.activeElement?.textContent?.trim());
  expect(secondText).toBe('Light (Workshop)');

  await page.keyboard.press('End');
  const lastText = await page.evaluate(() => document.activeElement?.textContent?.trim());
  expect(lastText).toBe('High contrast');

  await page.keyboard.press('ArrowUp');
  const thirdText = await page.evaluate(() => document.activeElement?.textContent?.trim());
  expect(thirdText).toBe('Dark (Night Shift)');

  // Escape closes popover and restores document.activeElement to btn-theme-menu
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  const activeTestId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
  expect(activeTestId).toBe('btn-theme-menu');

  // Open with Space, select Dark, and verify aria-checked updates when reopened
  await page.keyboard.press('Space');
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitemradio', { name: 'Dark (Night Shift)' }).click();
  await expect(menu).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  if (await mobileMenuBtn.isVisible()) {
    const expanded = await mobileMenuBtn.getAttribute('aria-expanded');
    if (expanded !== 'true') await mobileMenuBtn.click();
  }
  await trigger.click();
  await expect(menu.getByRole('menuitemradio', { name: 'Dark (Night Shift)' })).toHaveAttribute('aria-checked', 'true');
  await expect(menu.getByRole('menuitemradio', { name: 'Light (Workshop)' })).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
});

test('AuthWorkspaceModal hides background landmarks and restores focus on Escape and Close', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Admin modal verification runs on desktop');
  await signInAs(page, 'run_admin');
  await page.goto('/');

  const manageAccessBtn = page.getByRole('button', { name: 'Manage access' });
  await expect(manageAccessBtn).toBeVisible();
  await manageAccessBtn.click();

  const dialog = page.getByRole('dialog', { name: 'Account' });
  await expect(dialog).toBeVisible();
  await assertBackgroundHiddenFromAT(page);

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/auth-workspace-modal.png' });
  }

  // Pressing Escape closes dialog and restores focus to Manage access button
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const activeAfterEscape = await page.evaluate(() => document.activeElement?.textContent?.trim());
  expect(activeAfterEscape).toBe('Manage access');

  // Reopen and close via Close account button -> also restores focus
  await manageAccessBtn.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close account' }).click();
  await expect(dialog).toBeHidden();
  const activeAfterClose = await page.evaluate(() => document.activeElement?.textContent?.trim());
  expect(activeAfterClose).toBe('Manage access');
});

test('MeasurementCodeDialog and MeasurementRemovalDialog hide background landmarks and restore focus', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Measurement dialogs run on desktop');
  await signInAs(page, 'customer_alpha');
  await openPack(page, STARTER_PACK_ID);
  await goToStep(page, /Measurements/);
  await setView(page, 'expert');

  const rowSettingsBtn = page.getByRole('button', { name: /Row settings/ }).first();
  await expect(rowSettingsBtn).toBeVisible();
  await rowSettingsBtn.click();

  const settingsDialog = page.getByRole('dialog', { name: /Measurement settings/ });
  await expect(settingsDialog).toBeVisible();

  // Open MeasurementCodeDialog
  await settingsDialog.getByRole('button', { name: /Change code/ }).click();
  const codeDialog = page.getByRole('dialog', { name: 'Change measurement code' });
  await expect(codeDialog).toBeVisible();
  await assertBackgroundHiddenFromAT(page);

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/measurement-code-dialog.png' });
  }

  await page.keyboard.press('Escape');
  await expect(codeDialog).toBeHidden();

  // Settings sheet reopens; open MeasurementRemovalDialog from it
  await expect(settingsDialog).toBeVisible();
  await settingsDialog.getByRole('button', { name: 'Remove measurement' }).click();
  const removeDialog = page.getByRole('dialog', { name: 'Remove measurement' });
  await expect(removeDialog).toBeVisible();
  await assertBackgroundHiddenFromAT(page);
  await expect(removeDialog).toHaveAttribute('aria-describedby', /.+/);

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/measurement-removal-dialog.png' });
  }

  await page.keyboard.press('Escape');
  await expect(removeDialog).toBeHidden();
});

test('TemplateLibraryStudio modals hide background landmarks and restore focus on Escape', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Template studio modals run on desktop');
  await signInAs(page, 'run_admin');
  await page.goto('/');
  await page.getByRole('link', { name: 'Templates' }).click();

  // Open Create template draft modal
  const createDraftBtn = page.getByTestId('btn-open-create-template-draft');
  await expect(createDraftBtn).toBeVisible();
  await createDraftBtn.click();

  const draftDialog = page.getByRole('dialog', { name: 'Create a template draft' });
  await expect(draftDialog).toBeVisible();
  await assertBackgroundHiddenFromAT(page);

  await page.keyboard.press('Escape');
  await expect(draftDialog).toBeHidden();
  const activeDraftTrigger = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
  expect(activeDraftTrigger).toBe('btn-open-create-template-draft');
});
