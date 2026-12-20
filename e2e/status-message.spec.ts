import { expect, type Locator, type Page, test } from '@playwright/test';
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
});
