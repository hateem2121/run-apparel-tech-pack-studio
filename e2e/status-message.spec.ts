import { expect, type Locator, type Page, test } from '@playwright/test';
import { axeViolations } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, signInAs } from './support/studio.ts';

async function makePack(page: Page) {
  const code = `SM-${Date.now().toString(36).toUpperCase()}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: code, styleName: `Status Check ${code}`, categoryId: 'jackets_outerwear' },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).project as { id: string };
}

async function expectZeroHeightIdle(locator: Locator) {
  const metrics = await locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      text: el.textContent ?? '',
      height: rect.height,
      width: rect.width,
      borderTop: cs.borderTopWidth,
      borderBottom: cs.borderBottomWidth,
      position: cs.position,
      ariaAtomic: el.getAttribute('aria-atomic'),
      ariaLive: el.getAttribute('aria-live'),
    };
  });
  expect(metrics.text).toBe('');
  expect(metrics.height).toBe(0);
  expect(metrics.width).toBe(0);
  expect(metrics.borderTop).toBe('0px');
  expect(metrics.borderBottom).toBe('0px');
  expect(metrics.position).toBe('absolute');
  expect(metrics.ariaAtomic).toBe('true');
  return metrics;
}

test.describe('StatusMessage persistent live regions', () => {
  test.beforeEach(({ page }, testInfo) => {
    void page;
    test.skip(testInfo.project.name !== 'desktop', 'Live-region DOM persistence is viewport-independent.');
  });

  test('App global banner keeps persistent zero-height polite and assertive containers when idle', async ({ page }) => {
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();

    // Global StatusMessage lives inside the persistent toast-region sibling of app-header.
    const globalStatus = page
      .locator('[data-testid="app-header"] ~ [data-testid="toast-region"] [role="status"]')
      .first();
    const globalAlert = page
      .locator('[data-testid="app-header"] ~ [data-testid="toast-region"] [role="alert"]')
      .first();

    const statusMetrics = await expectZeroHeightIdle(globalStatus);
    expect(statusMetrics.ariaLive).toBe('polite');

    const alertMetrics = await expectZeroHeightIdle(globalAlert);
    expect(alertMetrics.ariaLive).toBe('assertive');
  });

  test('ImportFlow keeps persistent live-region nodes mounted across idle -> error -> status transitions without remounting', async ({
    page,
  }) => {
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page);

    await openPack(page, pack.id);

    await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
    const dialog = page.getByRole('dialog', { name: 'Bring in a file' });
    await dialog.waitFor();

    const importStatus = dialog.locator(
      '[data-testid="document-import-studio"] > div > [role="status"][aria-atomic="true"]',
    );
    const importAlert = dialog.locator(
      '[data-testid="document-import-studio"] > div > [role="alert"][aria-atomic="true"]',
    );

    await expect(importStatus).toHaveCount(1);
    await expect(importAlert).toHaveCount(1);

    // 1. Idle containers exist on initial mount with zero height and no borders/gap.
    const idleStatus = await expectZeroHeightIdle(importStatus);
    expect(idleStatus.ariaLive).toBe('polite');
    const idleAlert = await expectZeroHeightIdle(importAlert);
    expect(idleAlert.ariaLive).toBe('assertive');

    // Tag both DOM nodes so we can prove React never unmounts/remounts them.
    await importStatus.evaluate((el) => {
      (el as unknown as Record<string, string>).__statusMarker = 'persistent-status-node';
    });
    await importAlert.evaluate((el) => {
      (el as unknown as Record<string, string>).__alertMarker = 'persistent-alert-node';
    });

    // 2. Trigger an error by uploading an empty CSV -> populates the SAME alert node.
    await dialog.getByTestId('import-file-input').setInputFiles({
      name: 'empty.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(''),
    });

    await expect(importAlert).toBeVisible();
    await expect(importAlert).toContainText(/empty/i);
    await expect(importAlert).toHaveAttribute('aria-live', 'assertive');
    expect(await importAlert.evaluate((el) => (el as unknown as Record<string, string>).__alertMarker)).toBe(
      'persistent-alert-node',
    );
    // Polite container stays empty and zero-height during error.
    await expectZeroHeightIdle(importStatus);

    await page.screenshot({ path: '/tmp/status-message-import-alert.png' });

    // 3. Upload a valid CSV -> clears alert and populates the SAME status node.
    await dialog.getByTestId('import-file-input').setInputFiles({
      name: 'sizes.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('POM Code,Point of Measure,Unit,M\nA,Chest,cm,52\n'),
    });

    await expect(importStatus).toBeVisible();
    await expect(importStatus).toHaveAttribute('aria-live', 'polite');
    expect(await importStatus.evaluate((el) => (el as unknown as Record<string, string>).__statusMarker)).toBe(
      'persistent-status-node',
    );
    // Alert container returns to empty zero-height without unmounting.
    await expectZeroHeightIdle(importAlert);
    expect(await importAlert.evaluate((el) => (el as unknown as Record<string, string>).__alertMarker)).toBe(
      'persistent-alert-node',
    );
  });

  test('FilesSection and FactoryPdfStudio mount persistent assertive alert regions without aria-live="polite" overrides', async ({
    page,
  }) => {
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page);

    await openPack(page, pack.id);

    // Drawings step -> FilesSection
    await goToStep(page, 'Drawings');
    const filesSection = page.locator('section[aria-labelledby="drawings-files-title"]');
    await filesSection.waitFor();

    const filesStatus = filesSection.locator('> div > [role="status"][aria-atomic="true"]');
    const filesAlert = filesSection.locator('> div > [role="alert"][aria-atomic="true"]');
    await expect(filesStatus).toHaveCount(1);
    await expect(filesAlert).toHaveCount(1);
    expect((await expectZeroHeightIdle(filesStatus)).ariaLive).toBe('polite');
    expect((await expectZeroHeightIdle(filesAlert)).ariaLive).toBe('assertive');

    // Factory PDF Studio -> persistent stale-preview & statusMessage live regions
    await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Factory PDF' }).click();
    await page
      .getByRole('button', { name: /Download PDF|Refresh/i })
      .first()
      .waitFor();

    const pdfAlerts = page.locator('#main-content [role="alert"][aria-live="assertive"][aria-atomic="true"]');
    expect(await pdfAlerts.count()).toBeGreaterThanOrEqual(2);
    // No role="alert" anywhere on the page overrides aria-live to polite.
    await expect(page.locator('[role="alert"][aria-live="polite"]')).toHaveCount(0);
    await page.screenshot({ path: '/tmp/status-message-pdf-studio.png' });
  });

  test('ToastRegion keeps success toasts persistent, renders Dismiss outside role="status", and respects dialog Escape precedence', async ({
    page,
  }) => {
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();

    // Create a new pack to trigger a real global success toast.
    await page.getByRole('button', { name: 'New tech pack' }).click();
    const createDialog = page.getByRole('dialog', { name: 'New tech pack' });
    await createDialog.waitFor();
    const radio = createDialog.getByRole('radio', { name: 'Jackets', exact: true });
    await radio.locator('xpath=ancestor::label[1]').click();
    await createDialog.getByRole('button', { name: 'Next' }).click();
    const code = `TP-${Date.now().toString(36).toUpperCase()}`;
    await createDialog.getByRole('textbox', { name: 'Product name' }).fill(`Toast Check ${code}`);
    await createDialog.getByRole('textbox', { name: 'Style code' }).fill(code);
    await createDialog.getByRole('button', { name: 'Next' }).click();
    await createDialog.getByRole('button', { name: 'Create tech pack' }).click();
    await page.getByTestId('editor-frame').waitFor();

    const toast = page.getByTestId('toast-notification');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText(`Created project ${code}`);

    // The live region contains only the status text, with zero buttons or icons inside it.
    const toastStatus = toast.locator('[role="status"][aria-live="polite"][aria-atomic="true"]');
    await expect(toastStatus).toHaveCount(1);
    await expect(toastStatus).toContainText(`Created project ${code}`);
    await expect(toastStatus.locator('button')).toHaveCount(0);
    await expect(toastStatus.locator('svg')).toHaveCount(0);
    await expect(toastStatus).not.toContainText('Dismiss');

    // Dismiss button renders as a sibling inside the toast banner wrapper.
    const dismissButton = toast.getByRole('button', { name: 'Dismiss notification' });
    await expect(dismissButton).toBeVisible();

    await page.screenshot({ path: '/tmp/status-message-toast-persistent.png' });

    // Wait beyond the former 6000ms auto-dismiss interval: toast must remain visible.
    await page.waitForTimeout(6500);
    await expect(toast).toBeVisible();

    // Open a modal dialog while the toast is visible; first Escape closes the dialog only.
    await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
    const importDialog = page.getByRole('dialog', { name: 'Bring in a file' });
    await expect(importDialog).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(importDialog).toHaveCount(0);
    await expect(toast).toBeVisible();

    // Second Escape with no modal dialog open dismisses the toast.
    await page.keyboard.press('Escape');
    await expect(toast).toHaveCount(0);
  });

  test('ImportNewPackDialog keeps persistent StatusMessage nodes mounted across idle -> status -> error transitions', async ({
    page,
  }) => {
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByTestId('projects-home').waitFor();

    await page.getByTestId('projects-home').getByRole('button', { name: 'Import tech pack' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import tech pack' });
    await dialog.waitFor();

    const statusNode = dialog.locator(
      '[data-testid="import-new-pack-dialog"] > div > [role="status"][aria-atomic="true"]',
    );
    const alertNode = dialog.locator(
      '[data-testid="import-new-pack-dialog"] > div > [role="alert"][aria-atomic="true"]',
    );
    await expect(statusNode).toHaveCount(1);
    await expect(alertNode).toHaveCount(1);

    const idleStatus = await expectZeroHeightIdle(statusNode);
    expect(idleStatus.ariaLive).toBe('polite');
    const idleAlert = await expectZeroHeightIdle(alertNode);
    expect(idleAlert.ariaLive).toBe('assertive');

    await statusNode.evaluate((el) => {
      (el as unknown as Record<string, string>).__statusMarker = 'persistent-onboarding-status';
    });
    await alertNode.evaluate((el) => {
      (el as unknown as Record<string, string>).__alertMarker = 'persistent-onboarding-alert';
    });

    // Valid file populates the persistent polite status container
    await dialog.getByTestId('onboarding-import-file-input').setInputFiles({
      name: 'sizes.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('POM Code,Point of Measure,Unit,M\nA,Chest,cm,52\n'),
    });

    await expect(statusNode).toBeVisible({ timeout: 10_000 });
    await expect(statusNode).toContainText(/1 table found/i);
    expect(await statusNode.evaluate((el) => (el as unknown as Record<string, string>).__statusMarker)).toBe(
      'persistent-onboarding-status',
    );
    await expectZeroHeightIdle(alertNode);

    // Oversized file populates the persistent assertive alert container without remounting
    await dialog.getByTestId('onboarding-import-file-input').setInputFiles({
      name: 'too-big.csv',
      mimeType: 'text/csv',
      buffer: Buffer.alloc(26 * 1024 * 1024, 'a'),
    });

    await expect(alertNode).toBeVisible();
    await expect(alertNode).toContainText(/Could not continue/i);
    await expect(alertNode).toContainText(/too large/i);
    expect(await alertNode.evaluate((el) => (el as unknown as Record<string, string>).__alertMarker)).toBe(
      'persistent-onboarding-alert',
    );
    await expectZeroHeightIdle(statusNode);
  });

  test('MaterialLibraryDrawer keeps contiguous h2->h3->h4 headings, item-specific row labels, and live search status', async ({
    page,
  }) => {
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page);

    await openPack(page, pack.id);
    await goToStep(page, 'Materials (BOM) and colours');

    await page.getByTestId('btn-pick-library-fabric').click();
    const dialog = page.getByRole('dialog', { name: 'Brand Fabric Library' });
    await dialog.waitFor();

    // Drawer root title is h2, and persistent live regions stay mounted inside the drawer.
    await expect(dialog.locator('h2')).toHaveText('Brand Fabric Library');
    const drawer = dialog.getByTestId('material-library-drawer');
    await expect(drawer.locator('> div > [role="status"][aria-atomic="true"]')).toHaveCount(2);
    await expect(drawer.locator('> div > [role="alert"][aria-atomic="true"]')).toHaveCount(2);

    const uniqueCode = `LIB-A11Y-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const itemName = 'Heavyweight French Terry';

    // Create form heading must be h3 (no skipped level) and receives focus on view switch.
    await dialog.getByTestId('btn-new-library-item').click();
    await expect(dialog.locator('h3')).toHaveText('New brand library fabric');
    await expect(dialog.locator('h3')).toBeFocused();
    await expect(dialog.locator('h5')).toHaveCount(0);

    // Returning to list restores focus to the triggering New button.
    await dialog.getByRole('button', { name: 'Back to list' }).click();
    await expect(dialog.getByTestId('btn-new-library-item')).toBeFocused();

    await dialog.getByTestId('btn-new-library-item').click();
    await expect(dialog.locator('h3')).toBeFocused();

    await dialog.getByRole('textbox', { name: 'Material code' }).fill(uniqueCode);
    await dialog.getByRole('textbox', { name: 'Fabric name' }).fill(itemName);
    await dialog.getByTestId('btn-save-library-form').click();

    // Visible action banner announces save via persistent role="status".
    await expect(drawer.locator('> div > [role="status"]').first()).toContainText(
      `Added ${uniqueCode} to brand library.`,
    );

    // Card title is rendered as h3 under h2 dialog title.
    const itemCard = dialog.getByTestId(`library-material-${uniqueCode}`);
    await expect(itemCard.locator('h3')).toHaveText(itemName);

    // Row action buttons have item-specific accessible names starting with visible button text.
    const expectedDetail = `${uniqueCode} ${itemName}`;
    await expect(dialog.getByTestId(`btn-link-library-${uniqueCode}`)).toHaveAttribute(
      'aria-label',
      `Link to pack: ${expectedDetail}`,
    );
    await expect(dialog.getByTestId(`btn-copy-library-${uniqueCode}`)).toHaveAttribute(
      'aria-label',
      `Copy detached: ${expectedDetail}`,
    );
    await expect(dialog.getByTestId(`btn-edit-library-${uniqueCode}`)).toHaveAttribute(
      'aria-label',
      `Edit & sync: ${expectedDetail}`,
    );

    // Search announces settled match count and zero-match count via visuallyHidden StatusMessage.
    const searchInput = dialog.getByTestId('library-search-input');
    await searchInput.fill(uniqueCode);
    await expect(dialog.getByTestId('library-list-status')).toHaveText('Showing 1 fabric');
    await page.screenshot({ path: '/tmp/material-library-drawer-list.png' });

    expect(await axeViolations(page, ['[role="dialog"]']), 'drawer list view axe').toEqual([]);

    await searchInput.fill('zzzz-nonexistent-fabric-query');
    await expect(dialog.getByTestId('library-list-status')).toHaveText('No fabrics match your search');

    // Open edit view and verify contiguous h2 -> h3 -> h4 heading outline with zero h5 and focus handoff.
    await searchInput.fill(uniqueCode);
    await expect(dialog.getByTestId(`btn-edit-library-${uniqueCode}`)).toBeVisible();
    await dialog.getByTestId(`btn-edit-library-${uniqueCode}`).click();

    await expect(dialog.locator('h3')).toContainText(`Edit ${uniqueCode}`);
    await expect(dialog.locator('h3')).toBeFocused();
    await expect(dialog.locator('h4')).toContainText('Where used');
    await expect(dialog.locator('h5')).toHaveCount(0);
    // List-status live region is suppressed while form is open.
    await expect(dialog.getByTestId('library-list-status')).toHaveCount(0);
    await page.screenshot({ path: '/tmp/material-library-drawer-edit.png' });

    expect(await axeViolations(page, ['[role="dialog"]']), 'drawer edit view axe').toEqual([]);

    // Back to list restores focus to the triggering Edit & sync button.
    await dialog.getByRole('button', { name: 'Back to list' }).click();
    await expect(dialog.getByTestId(`btn-edit-library-${uniqueCode}`)).toBeFocused();
  });

  test('PomLibraryDrawer is reachable at 320px and keeps contiguous headings, focus handoff, item labels, and live search status', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page);

    await openPack(page, pack.id);
    await goToStep(page, 'Measurements (POM)');
    await page.getByTestId('measurement-step').waitFor();

    // At 320px with existing measurements, Insert from POM library is visible with >=44px target and zero horizontal overflow.
    const mobilePomButton = page.getByTestId('btn-open-pom-library-step-mobile');
    await mobilePomButton.scrollIntoViewIfNeeded();
    await expect(mobilePomButton).toBeVisible();
    const buttonBox = await mobilePomButton.boundingBox();
    expect(buttonBox).not.toBeNull();
    expect(buttonBox?.height).toBeGreaterThanOrEqual(44);
    const sidewaysBefore = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    expect(sidewaysBefore).toBe(false);
    await page.screenshot({ path: '/tmp/measurement-step-320px.png' });

    await mobilePomButton.focus();
    await expect(mobilePomButton).toBeFocused();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Brand POM Library' });
    await dialog.waitFor();
    await expect(dialog.locator('h2')).toHaveText('Brand POM Library');

    const uniqueCode = `POM-A11Y-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const pomName = 'Chest Width Below Armhole';

    // New brand POM moves focus to h3 editor heading; Back to list restores focus to New brand POM.
    await dialog.getByTestId('btn-new-pom-library-item').click();
    await expect(dialog.locator('h3')).toHaveText('New brand POM');
    await expect(dialog.locator('h3')).toBeFocused();
    await expect(dialog.locator('h4')).toHaveCount(0);
    await expect(dialog.locator('h5')).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Back to list' }).click();
    await expect(dialog.getByTestId('btn-new-pom-library-item')).toBeFocused();

    // Create a brand POM to verify h3 card title, item-specific row labels, live search status, and edit focus handoff.
    await dialog.getByTestId('btn-new-pom-library-item').click();
    await dialog.getByRole('textbox', { name: 'POM code' }).fill(uniqueCode);
    await dialog.getByRole('textbox', { name: 'Measurement name' }).fill(pomName);
    await dialog.getByTestId('btn-save-pom-library-form').click();

    const pomCard = dialog.getByTestId(`library-pom-${uniqueCode}`);
    await expect(pomCard).toBeVisible();
    await expect(pomCard.locator('h3')).toHaveText(pomName);

    const expectedDetail = `${uniqueCode} ${pomName}`;
    await expect(dialog.getByTestId(`btn-link-library-pom-${uniqueCode}`)).toHaveAttribute(
      'aria-label',
      `Link to style: ${expectedDetail}`,
    );
    await expect(dialog.getByTestId(`btn-detach-library-pom-${uniqueCode}`)).toHaveAttribute(
      'aria-label',
      `Copy detached: ${expectedDetail}`,
    );
    await expect(dialog.getByTestId(`btn-edit-library-pom-${uniqueCode}`)).toHaveAttribute(
      'aria-label',
      `Edit: ${expectedDetail}`,
    );

    const searchInput = dialog.getByTestId('pom-library-search-input');
    await searchInput.fill(uniqueCode);
    await expect(dialog.getByTestId('pom-library-list-status')).toHaveText('Showing 1 Point of Measure');
    await page.screenshot({ path: '/tmp/pom-library-drawer-list-320px.png' });

    expect(await axeViolations(page, ['[role="dialog"]']), 'POM drawer list view axe').toEqual([]);

    await searchInput.fill('zzzz-nonexistent-pom-query');
    await expect(dialog.getByTestId('pom-library-list-status')).toHaveText('No Points of Measure match your search');

    await searchInput.fill(uniqueCode);
    await expect(dialog.getByTestId(`btn-edit-library-pom-${uniqueCode}`)).toBeVisible();
    await dialog.getByTestId(`btn-edit-library-pom-${uniqueCode}`).click();

    await expect(dialog.locator('h3')).toContainText(`Edit ${uniqueCode}`);
    await expect(dialog.locator('h3')).toBeFocused();
    await expect(dialog.locator('h4')).toContainText('Where used');
    await expect(dialog.locator('h5')).toHaveCount(0);
    await expect(dialog.getByTestId('pom-library-list-status')).toHaveCount(0);
    await page.screenshot({ path: '/tmp/pom-library-drawer-edit-320px.png' });

    expect(await axeViolations(page, ['[role="dialog"]']), 'POM drawer edit view axe').toEqual([]);

    await dialog.getByRole('button', { name: 'Back to list' }).click();
    await expect(dialog.getByTestId(`btn-edit-library-pom-${uniqueCode}`)).toBeFocused();
  });
});
