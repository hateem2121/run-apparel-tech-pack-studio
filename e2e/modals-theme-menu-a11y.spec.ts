import { expect, type Locator, type Page, test } from '@playwright/test';
import { goToStep, must, openPack, STARTER_PACK_ID, setTheme, setView, signInAs } from './support/studio.ts';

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

test('AppHeader theme menu supports keyboard navigation, menuitemradio state, and Escape focus restoration', async ({
  page,
}) => {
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
  const checkedStates = await items.evaluateAll((nodes) =>
    nodes.map((node) => ({
      text: node.textContent?.trim(),
      checked: node.getAttribute('aria-checked'),
    })),
  );
  expect(checkedStates.filter((item) => item.checked === 'true')).toHaveLength(1);
  expect(checkedStates.filter((item) => item.checked === 'false')).toHaveLength(3);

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
  await expect(page.getByTestId('btn-theme-menu').first()).toBeFocused();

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

test('AuthWorkspaceModal hides background landmarks and restores focus on Escape and Close', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Admin modal verification runs on desktop');
  await signInAs(page, 'run_admin');
  await page.goto('/?view=access');

  await page.getByTestId('admin-invite-email').fill(`a11y-modal-${Date.now()}@brand.example`);
  await page.getByTestId('admin-invite-role').click();
  await page.getByRole('option', { name: 'RUN APPAREL Staff' }).click();
  await page.getByTestId('btn-create-invitation').click();

  const openTestInviteBtn = page.getByTestId('btn-open-last-test-invitation');
  await expect(openTestInviteBtn).toBeVisible();
  await openTestInviteBtn.click();

  const dialog = page.getByRole('dialog', { name: 'Account', exact: true });
  await expect(dialog).toBeVisible();
  await assertBackgroundHiddenFromAT(page);

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/auth-workspace-modal.png' });
  }

  // Pressing Escape closes dialog and restores focus to Open test invitation button
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(openTestInviteBtn).toBeFocused();

  // Reopen and close via Close account button -> also restores focus
  await openTestInviteBtn.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close account' }).click();
  await expect(dialog).toBeHidden();
  await expect(openTestInviteBtn).toBeFocused();
});

test('MeasurementCodeDialog and MeasurementRemovalDialog hide background landmarks and restore focus', async ({
  page,
}, testInfo) => {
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

test('TemplateLibraryStudio modals hide background landmarks and restore focus on Escape', async ({
  page,
}, testInfo) => {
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
  await expect(createDraftBtn).toBeFocused();
});

test('SkeletonModalOverlay traps focus, marks #root inert, and hands focus cleanly to the loaded modal', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Skeleton modal fallback verification runs on desktop');

  let releaseChunk: (() => void) | undefined;
  const chunkGate = new Promise<void>((resolve) => {
    releaseChunk = resolve;
  });
  await page.route(/\/AuthWorkspaceModal(\.tsx|-[^/]+\.js)(\?|$)/, async (route) => {
    await chunkGate;
    await route.continue();
  });

  await signInAs(page, 'run_admin');
  await page.goto('/?view=access');

  await page.getByTestId('admin-invite-email').fill(`skeleton-modal-${Date.now()}@brand.example`);
  await page.getByTestId('admin-invite-role').click();
  await page.getByRole('option', { name: 'RUN APPAREL Staff' }).click();
  await page.getByTestId('btn-create-invitation').click();

  const openTestInviteBtn = page.getByTestId('btn-open-last-test-invitation');
  await expect(openTestInviteBtn).toBeVisible();
  await openTestInviteBtn.focus();
  await openTestInviteBtn.click();

  const overlay = page.getByTestId('skeleton-modal-overlay');
  await expect(overlay).toBeVisible();

  const skeletonDialog = overlay.getByRole('dialog', { name: 'Opening your account…' });
  await expect(skeletonDialog).toHaveAttribute('aria-modal', 'true');
  await expect(skeletonDialog).toHaveAttribute('aria-busy', 'true');
  await expect(skeletonDialog.getByRole('status')).toHaveText('Opening your account…');

  await assertBackgroundHiddenFromAT(page);
  const portalAndInert = await page.evaluate(() => {
    const root = document.getElementById('root');
    const el = document.querySelector('[data-testid="skeleton-modal-overlay"]');
    return {
      isPortaledToBody: el?.parentElement === document.body,
      rootInert: Boolean(root?.inert),
      rootAriaHidden: root?.getAttribute('aria-hidden'),
      focusInsideOverlay: Boolean(document.activeElement && el?.contains(document.activeElement)),
    };
  });
  expect(portalAndInert.isPortaledToBody).toBe(true);
  expect(portalAndInert.rootInert).toBe(true);
  expect(portalAndInert.rootAriaHidden).toBe('true');
  expect(portalAndInert.focusInsideOverlay).toBe(true);

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/skeleton-modal-overlay.png' });
  }

  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const stillInsideAfterTab = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="skeleton-modal-overlay"]');
    return Boolean(document.activeElement && el?.contains(document.activeElement));
  });
  expect(stillInsideAfterTab).toBe(true);

  releaseChunk?.();

  const loadedDialog = page.getByRole('dialog', { name: 'Account', exact: true });
  await expect(loadedDialog).toBeVisible();
  await expect(overlay).toBeHidden();
  await assertBackgroundHiddenFromAT(page);

  await page.keyboard.press('Escape');
  await expect(loadedDialog).toBeHidden();
  await expect(openTestInviteBtn).toBeFocused();
});

test('SkeletonSheetOverlay traps focus, marks #root inert, and hands focus cleanly to the loaded sheet', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Skeleton sheet fallback verification runs on desktop');

  let releaseChunk: (() => void) | undefined;
  const chunkGate = new Promise<void>((resolve) => {
    releaseChunk = resolve;
  });
  await page.route(/\/AlertsSheet(\.tsx|-[^/]+\.js)(\?|$)/, async (route) => {
    await chunkGate;
    await route.continue();
  });

  await signInAs(page, 'customer_alpha');
  await page.goto('/');

  const alertsBtn = page.getByTestId('btn-open-notifications');
  await expect(alertsBtn).toBeVisible();
  await alertsBtn.focus();
  await alertsBtn.click();

  const overlay = page.getByTestId('skeleton-sheet-overlay');
  await expect(overlay).toBeVisible();

  const skeletonDialog = overlay.getByRole('dialog', { name: 'Opening alerts…' });
  await expect(skeletonDialog).toHaveAttribute('aria-modal', 'true');
  await expect(skeletonDialog).toHaveAttribute('aria-busy', 'true');
  await expect(skeletonDialog.getByRole('status')).toHaveText('Opening alerts…');

  await assertBackgroundHiddenFromAT(page);
  const portalAndInert = await page.evaluate(() => {
    const root = document.getElementById('root');
    const el = document.querySelector('[data-testid="skeleton-sheet-overlay"]');
    return {
      isPortaledToBody: el?.parentElement === document.body,
      rootInert: Boolean(root?.inert),
      rootAriaHidden: root?.getAttribute('aria-hidden'),
      focusInsideOverlay: Boolean(document.activeElement && el?.contains(document.activeElement)),
    };
  });
  expect(portalAndInert.isPortaledToBody).toBe(true);
  expect(portalAndInert.rootInert).toBe(true);
  expect(portalAndInert.rootAriaHidden).toBe('true');
  expect(portalAndInert.focusInsideOverlay).toBe(true);

  if (process.env.CAPTURE_A11Y_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/skeleton-sheet-overlay.png' });
  }

  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const stillInsideAfterTab = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="skeleton-sheet-overlay"]');
    return Boolean(document.activeElement && el?.contains(document.activeElement));
  });
  expect(stillInsideAfterTab).toBe(true);

  releaseChunk?.();

  const loadedSheet = page.getByRole('dialog', { name: 'Alerts', exact: true });
  await expect(loadedSheet).toBeVisible();
  await expect(overlay).toBeHidden();
  await assertBackgroundHiddenFromAT(page);

  await page.keyboard.press('Escape');
  await expect(loadedSheet).toBeHidden();
  await expect(alertsBtn).toBeFocused();
});

test('DeferredMenu exposes menu ARIA before hydration and preserves passive keyboard focus', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'DeferredMenu idle hydration check runs on desktop');

  let releaseMenuChunk: (() => void) | undefined;
  const menuChunkGate = new Promise<void>((resolve) => {
    releaseMenuChunk = resolve;
  });
  let markMenuRequested: (() => void) | undefined;
  const menuRequested = new Promise<void>((resolve) => {
    markMenuRequested = resolve;
  });

  await page.route(/\/Menu(\.tsx|-[^/]+\.js)(\?|$)/, async (route) => {
    markMenuRequested?.();
    await menuChunkGate;
    await route.continue();
  });

  await signInAs(page, 'customer_alpha');
  await page.goto('/');

  const trigger = page.getByTestId('btn-theme-menu');
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  await trigger.focus();
  await expect(trigger).toBeFocused();

  await trigger.evaluate((el) => {
    el.setAttribute('data-pre-hydration-marker', '1');
  });

  await menuRequested;
  releaseMenuChunk?.();

  // Wait until DeferredMenu replaces the placeholder trigger with the hydrated Menu trigger.
  await expect(trigger).not.toHaveAttribute('data-pre-hydration-marker', '1');

  // Passive focus must remain on the trigger rather than dropping to document.body.
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  // Keyboard activation continues to work after passive focus preservation.
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Theme' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('DeferredMenu restores focus to trigger when activated before hydration and dismissed with Escape', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'DeferredMenu pre-hydration activation check runs on desktop');

  let releaseMenuChunk: (() => void) | undefined;
  const menuChunkGate = new Promise<void>((resolve) => {
    releaseMenuChunk = resolve;
  });
  await page.route(/\/Menu(\.tsx|-[^/]+\.js)(\?|$)/, async (route) => {
    await menuChunkGate;
    await route.continue();
  });

  await signInAs(page, 'customer_alpha');
  await page.goto('/');

  const trigger = page.getByTestId('btn-theme-menu');
  await expect(trigger).toBeVisible();
  await trigger.focus();
  await page.keyboard.press('Enter');

  releaseMenuChunk?.();

  const menu = page.getByRole('menu', { name: 'Theme' });
  await expect(menu).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

async function assertDialogActionButtonsAccessible(dialog: Locator, label: string) {
  const buttons = dialog.locator('button[data-variant]');
  const count = await buttons.count();
  expect(count, `${label}: expected at least one shared Button`).toBeGreaterThan(0);

  for (let i = 0; i < count; i++) {
    const btn = buttons.nth(i);
    if (!(await btn.isVisible())) continue;
    const text = (await btn.innerText()).trim() || (await btn.getAttribute('aria-label')) || `button#${i}`;
    const metrics = await btn.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const isTransparent = (color: string) =>
        color === 'transparent' || color === 'rgba(0, 0, 0, 0)' || color === 'rgb(0 0 0 / 0)';
      const borderWidth = Number.parseFloat(cs.borderTopWidth) || 0;
      const hasVisibleBorder = borderWidth > 0 && cs.borderTopStyle !== 'none' && !isTransparent(cs.borderTopColor);
      const hasVisibleFill = !isTransparent(cs.backgroundColor);
      return {
        width: rect.width,
        height: rect.height,
        hasVisibleBorder,
        hasVisibleFill,
        variant: el.getAttribute('data-variant'),
      };
    });
    expect(metrics.width, `${label} "${text}": width >= 44px (WCAG 2.5.8 >= 24px)`).toBeGreaterThanOrEqual(44);
    expect(metrics.height, `${label} "${text}": height >= 44px (WCAG 2.5.8 >= 24px)`).toBeGreaterThanOrEqual(44);
    expect(
      metrics.hasVisibleBorder || metrics.hasVisibleFill,
      `${label} "${text}" (${metrics.variant}): must render visible border or fill`,
    ).toBe(true);
  }
}

async function assertFocusIndicatorVisible(button: Locator, label: string) {
  const indicator = await button.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      isFocused: document.activeElement === el,
      focusVisible: el.hasAttribute('data-focus-visible'),
      outlineStyle: cs.outlineStyle,
      outlineWidth: Number.parseFloat(cs.outlineWidth) || 0,
    };
  });
  expect(indicator.isFocused, `${label}: button should be focused`).toBe(true);
  expect(indicator.focusVisible, `${label}: button should expose data-focus-visible`).toBe(true);
  expect(indicator.outlineStyle, `${label}: focus outline style must not be none`).not.toBe('none');
  expect(indicator.outlineWidth, `${label}: focus outline width must be > 0`).toBeGreaterThan(0);
}

test('AuthWorkspaceModal desktop buttons meet 44x44px target size, contrast boundaries across themes, and keyboard focus restoration', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop target-size audit runs on desktop');
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAs(page, 'run_admin');
  // Issue a test invitation on Manage access, open AuthWorkspaceModal via Open test invitation, then cancel via keyboard
  await page.goto('/?view=access');
  await expect(page.getByRole('heading', { name: 'Manage access', level: 1 })).toBeVisible();
  const inviteEmail = `a11y-cancel-${Date.now()}@brand.example`;
  await page.getByTestId('admin-invite-email').fill(inviteEmail);
  await page.getByTestId('admin-invite-role').click();
  await page.getByRole('option', { name: 'RUN APPAREL Staff', exact: true }).click();
  const submitBtn = page.getByTestId('btn-create-invitation');
  await expect(submitBtn).toBeEnabled();
  await submitBtn.click();

  const openInviteModalBtn = page.getByTestId('btn-open-last-test-invitation');
  await expect(openInviteModalBtn).toBeVisible();
  await openInviteModalBtn.click();
  const dialog = page.getByRole('dialog', { name: 'Account', exact: true });
  await expect(dialog).toBeVisible();

  const closeBtn = dialog.getByRole('button', { name: 'Close account' });
  await expect(closeBtn).toBeVisible();

  // Verify target sizes and visible borders/fills in light, dark, and high-contrast themes.
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    await assertDialogActionButtonsAccessible(dialog, `AuthWorkspaceModal (${theme})`);
  }

  // Verify forced-colors mode keeps visible button boundaries.
  await setTheme(page, 'light');
  await page.emulateMedia({ forcedColors: 'active' });
  await assertDialogActionButtonsAccessible(dialog, 'AuthWorkspaceModal (forced-colors)');
  await page.emulateMedia({ forcedColors: 'none' });

  // Verify keyboard focus ring on Close account button via keyboard navigation.
  await dialog.focus();
  await page.keyboard.press('Tab');
  await expect(closeBtn).toBeFocused();
  await assertFocusIndicatorVisible(closeBtn, 'Close account');
  await closeBtn.click();
  await expect(dialog).toBeHidden();

  const cancelBtn = page.getByRole('button', { name: `Cancel invitation for ${inviteEmail}` });
  await expect(cancelBtn).toBeVisible();
  const cancelBox = must(await cancelBtn.boundingBox(), 'Cancel invitation button box');
  expect(cancelBox.width).toBeGreaterThanOrEqual(44);
  expect(cancelBox.height).toBeGreaterThanOrEqual(44);

  // Focus the Cancel invitation button via keyboard flow and activate with Enter.
  await cancelBtn.focus();
  await expect(cancelBtn).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(cancelBtn).toBeHidden();
  const invitationLabel = page.locator('[data-invitation-label]', { hasText: inviteEmail });
  await expect(invitationLabel).toBeFocused();
});

test('MeasurementCodeDialog desktop buttons meet 44x44px target size, disabled state, contrast boundaries, and focus indicators', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop target-size audit runs on desktop');
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAs(page, 'customer_alpha');
  await openPack(page, STARTER_PACK_ID);
  await goToStep(page, /Measurements/);
  await setView(page, 'expert');

  await page
    .getByRole('button', { name: /Row settings/ })
    .first()
    .click();
  const settingsDialog = page.getByRole('dialog', { name: /Measurement settings/ });
  await expect(settingsDialog).toBeVisible();

  await settingsDialog.getByRole('button', { name: /Change code/ }).click();
  const codeDialog = page.getByRole('dialog', { name: 'Change measurement code' });
  await expect(codeDialog).toBeVisible();

  const cancelBtn = codeDialog.getByRole('button', { name: 'Cancel' });
  const applyBtn = codeDialog.getByRole('button', { name: 'Apply code change' });
  await expect(cancelBtn).toBeVisible();
  await expect(applyBtn).toBeDisabled();
  await expect(applyBtn).toHaveAttribute('data-disabled', 'true');

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    await assertDialogActionButtonsAccessible(codeDialog, `MeasurementCodeDialog (${theme})`);
  }

  await setTheme(page, 'light');
  await page.emulateMedia({ forcedColors: 'active' });
  await assertDialogActionButtonsAccessible(codeDialog, 'MeasurementCodeDialog (forced-colors)');
  await page.emulateMedia({ forcedColors: 'none' });

  // Entering a valid new code enables Apply code change, and Tab exposes visible focus rings on both buttons.
  const codeInput = codeDialog.getByLabel('New measurement code');
  await codeInput.fill('POM-A11Y-99');
  await expect(applyBtn).toBeEnabled();
  await expect(applyBtn).not.toHaveAttribute('data-disabled', 'true');

  await page.keyboard.press('Tab');
  await expect(cancelBtn).toBeFocused();
  await assertFocusIndicatorVisible(cancelBtn, 'MeasurementCodeDialog Cancel');

  await page.keyboard.press('Tab');
  await expect(applyBtn).toBeFocused();
  await assertFocusIndicatorVisible(applyBtn, 'MeasurementCodeDialog Apply code change');
});
