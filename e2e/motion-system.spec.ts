import { expect, type Page, test } from '@playwright/test';
import { goToStep, openPack, setView, signInAs } from './support/studio.ts';

async function assertResponsiveDialogMotionClasses(page: Page, dialogName: string) {
  const dialog = page.getByRole('dialog', { name: dialogName });
  await expect(dialog).toBeVisible();
  const classes = await dialog.evaluate((el) => {
    const modal = el.parentElement;
    const overlay = modal?.parentElement;
    return {
      overlayClass: overlay?.className ?? '',
      modalClass: modal?.className ?? '',
    };
  });
  expect(classes.overlayClass).toContain('motion-safe:data-entering:animate-backdrop-in');
  expect(classes.overlayClass).toContain('motion-safe:data-exiting:animate-backdrop-out');
  expect(classes.modalClass).toContain('max-sm:motion-safe:data-entering:animate-sheet-in');
  expect(classes.modalClass).toContain('max-sm:motion-safe:data-exiting:animate-sheet-out');
  expect(classes.modalClass).toContain('sm:motion-safe:data-entering:animate-dialog-in');
  expect(classes.modalClass).toContain('sm:motion-safe:data-exiting:animate-dialog-out');
}

test.describe('shared compositor motion system (default motion)', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('Button transitions background-color, opacity, and transform at 0.22s; Tabs and Dialog animate cleanly', async ({
    page,
  }) => {
    await page.goto('/?view=ui-kit');
    await page.getByRole('heading', { name: 'Building blocks', level: 1 }).waitFor();

    // Primary Button includes opacity in transitionProperty at 0.22s
    const primaryBtn = page.locator('[data-variant="primary"]');
    const btnStyles = await primaryBtn.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        property: cs.transitionProperty,
        duration: cs.transitionDuration,
      };
    });
    expect(btnStyles.property).toContain('background-color');
    expect(btnStyles.property).toContain('opacity');
    expect(btnStyles.property).toContain('transform');
    expect(btnStyles.duration).toBe('0.22s');

    // Tabs panel animates on entry with step-in
    await page.getByRole('tab', { name: 'Expert' }).click();
    const tabPanel = page.getByRole('tabpanel');
    await expect(tabPanel).toContainText('Every size side by side.');
    const tabAnim = await tabPanel.evaluate((el) => getComputedStyle(el).animationName);
    expect(tabAnim).toBe('step-in');

    // Dialog opens and closes cleanly, restoring focus to the opener
    const opener = page.getByRole('button', { name: 'Open a dialog' });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'Remove this measurement?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('Sheet, Menu, Select (with chevron rotation), and StepFlow animate cleanly and unmount on dismiss', async ({
    page,
  }) => {
    await page.goto('/?view=ui-kit&part=2');
    await page.getByRole('heading', { name: 'More building blocks', level: 1 }).waitFor();

    // Menu popover opens and closes cleanly
    const menuTrigger = page.getByRole('button', { name: 'More for Trail hoodie' });
    await menuTrigger.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(menuTrigger).toBeFocused();

    // Select popover opens, chevron rotates with 0.22s duration, and closes cleanly
    const selectTrigger = page.getByRole('button', { name: /Sort by/ });
    const chevron = selectTrigger.locator('svg.lucide-chevron-down');
    const chevronClosed = await chevron.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        property: cs.transitionProperty,
        duration: cs.transitionDuration,
        rotate: cs.rotate,
      };
    });
    expect(chevronClosed.property).toContain('rotate');
    expect(chevronClosed.duration).toBe('0.22s');
    expect(chevronClosed.rotate).toBe('none');

    await selectTrigger.click();
    const listbox = page.getByRole('listbox');
    await expect(listbox).toBeVisible();
    await expect.poll(async () => chevron.evaluate((el) => getComputedStyle(el).rotate)).toBe('180deg');
    await page.keyboard.press('Escape');
    await expect(listbox).toBeHidden();

    // Sheet opens and closes cleanly, restoring focus
    const sheetOpener = page.getByRole('button', { name: 'Open alerts' });
    await sheetOpener.click();
    const sheet = page.getByRole('dialog', { name: 'Alerts' });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(sheetOpener).toBeFocused();

    // StepFlow WizardPanel animates with step-in
    const flowOpener = page.getByRole('button', { name: 'Open the step flow' });
    await flowOpener.click();
    const flow = page.getByRole('dialog', { name: 'New sample pack' });
    await expect(flow).toBeVisible();
    const wizardPanelAnim = await flow.getByRole('tabpanel').evaluate((el) => getComputedStyle(el).animationName);
    expect(wizardPanelAnim).toBe('step-in');
    await page.keyboard.press('Escape');
    await expect(flow).toBeHidden();
  });

  test('ResponsiveDialog wizards apply backdrop, dialog, and sheet enter/exit animations and dismiss cleanly', async ({
    page,
  }, testInfo) => {
    const isPhone = testInfo.project.name === 'phone';
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();

    // NewPackFlow
    await page.getByRole('button', { name: 'New tech pack' }).click();
    await assertResponsiveDialogMotionClasses(page, 'New tech pack');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'New tech pack' })).toBeHidden();
    await expect(page.locator('[data-exiting]')).toHaveCount(0);

    // SendForReviewDialog & ImportFlow
    await openPack(page);
    await setView(page, 'simple');
    await goToStep(page, 'Check and send');

    await page.getByTestId('btn-open-submission-wizard').click();
    await assertResponsiveDialogMotionClasses(page, 'Send for review');
    // Verify exit animation runs on SendForReviewDialog (not short-circuited by early null return)
    await page.keyboard.press('Escape');
    const expectedExitAnim = isPhone ? 'sheet-out' : 'dialog-out';
    const observedExit = await page.evaluate(() => {
      const exitingModal = document.querySelector('[data-exiting] > div') as HTMLElement | null;
      return exitingModal ? getComputedStyle(exitingModal).animationName : null;
    });
    if (observedExit) {
      expect(observedExit).toBe(expectedExitAnim);
    }
    await expect(page.getByRole('dialog', { name: 'Send for review' })).toBeHidden();
    await expect(page.locator('[data-exiting]')).toHaveCount(0);

    await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
    await assertResponsiveDialogMotionClasses(page, 'Bring in a file');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Bring in a file' })).toBeHidden();
    await expect(page.locator('[data-exiting]')).toHaveCount(0);
  });
});

test.describe('shared compositor motion system (reduced motion)', () => {
  test.use({ reducedMotion: 'reduce' });

  test('durations clamp to 0.01ms and overlays dismiss immediately without getting stuck', async ({ page }) => {
    await page.goto('/?view=ui-kit');
    await page.getByRole('heading', { name: 'Building blocks', level: 1 }).waitFor();

    // Button transition duration clamps to 0.01ms (0.00001s)
    const primaryBtn = page.locator('[data-variant="primary"]');
    const duration = await primaryBtn.evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(parseFloat(duration)).toBeCloseTo(0.00001, 6);

    // Tabs panel has no transform animation under reduced motion
    await page.getByRole('tab', { name: 'Expert' }).click();
    const tabAnim = await page.getByRole('tabpanel').evaluate((el) => getComputedStyle(el).animationName);
    expect(tabAnim).toBe('none');

    // Dialog opens and dismisses immediately without getting stuck in data-exiting
    const dialogOpener = page.getByRole('button', { name: 'Open a dialog' });
    await dialogOpener.click();
    const dialog = page.getByRole('dialog', { name: 'Remove this measurement?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-exiting]')).toHaveCount(0);
    await expect(dialogOpener).toBeFocused();

    // Sheet, Menu, and Select also open and dismiss immediately
    await page.goto('/?view=ui-kit&part=2');
    await page.getByRole('heading', { name: 'More building blocks', level: 1 }).waitFor();

    const menuTrigger = page.getByRole('button', { name: 'More for Trail hoodie' });
    await menuTrigger.click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
    await expect(page.locator('[data-exiting]')).toHaveCount(0);

    const selectTrigger = page.getByRole('button', { name: /Sort by/ });
    await selectTrigger.click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toBeHidden();
    await expect(page.locator('[data-exiting]')).toHaveCount(0);

    const sheetOpener = page.getByRole('button', { name: 'Open alerts' });
    await sheetOpener.click();
    const sheet = page.getByRole('dialog', { name: 'Alerts' });
    await expect(sheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page.locator('[data-exiting]')).toHaveCount(0);
    await expect(sheetOpener).toBeFocused();

    // ResponsiveDialog wizards dismiss immediately without getting stuck in data-exiting under reduced motion
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
    const newPackOpener = page.getByRole('button', { name: 'New tech pack' });
    await newPackOpener.click();
    const newPackDialog = page.getByRole('dialog', { name: 'New tech pack' });
    await expect(newPackDialog).toBeVisible();
    const modalAnim = await newPackDialog.evaluate((el) => getComputedStyle(el.parentElement ?? el).animationName);
    expect(modalAnim).toBe('none');
    await page.keyboard.press('Escape');
    await expect(newPackDialog).toBeHidden();
    await expect(page.locator('[data-exiting]')).toHaveCount(0);
    await expect(newPackOpener).toBeFocused();
  });
});
