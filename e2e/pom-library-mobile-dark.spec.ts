import { expect, test } from '@playwright/test';
import { createLargePack, goToStep, must, openPack, setTheme, setView, signInAs } from './support/studio.ts';

const DARK_INK_HTM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="#1C1917" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M22 10C25 14 39 14 42 10L54 17L50 28L44 25V54H20V25L14 28L10 17L22 10Z"/>
  <line x1="21" y1="32" x2="43" y2="32" stroke="#586C05" stroke-dasharray="3 2"/>
</svg>`;

const LIGHT_PAPER_RGB = 'rgb(250, 249, 246)';

test.describe('Brand POM library mobile dark-mode UI', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('mobile trigger, readable card width, light-paper HTM previews, and Sheet exit transition at 390x844 dark mode', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'Verifies 390x844 mobile dark-mode layout and drawer behavior.');

    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, 'customer_alpha');
    const packId = await createLargePack(page, 2);
    await openPack(page, packId);
    await setTheme(page, 'dark');
    await goToStep(page, 'Measurements (POM)');
    await page.getByTestId('measurement-step').waitFor();

    // 1. Mobile reachability in Cards view at 390x844
    const openLibBtn = page.getByTestId('btn-open-pom-library-step');
    await expect(openLibBtn).toBeVisible();
    if (process.env.CAPTURE_POM_SCREENSHOTS === '1') {
      await page.screenshot({ path: '/tmp/pom-library-mobile-cards-trigger.png' });
    }
    await openLibBtn.click();

    const drawer = page.getByTestId('pom-library-drawer');
    await expect(drawer).toBeVisible();

    // Create a brand POM with a long title and dark-ink HTM sketch
    const pomCode = `POM-M${Date.now().toString().slice(-4)}`;
    await page.getByTestId('btn-new-pom-library-item').click();
    await page.getByLabel('POM code').fill(pomCode);
    await page.getByLabel('Measurement name').fill('Chest Width (1/2) at 2.5cm Below Armhole Seam');
    await page
      .getByLabel('How to measure')
      .fill('Lay garment flat on table, measure straight across chest 2.5 cm below armhole.');

    await page.getByTestId('pom-htm-file-input').setInputFiles({
      name: 'chest-width-htm.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(DARK_INK_HTM_SVG, 'utf8'),
    });

    // 2a. Edit form HTM sketch preview paints light paper in dark mode
    const editorPreview = page.getByTestId('pom-library-editor-htm-preview');
    await expect(editorPreview).toBeVisible();
    const editorBg = await editorPreview.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(editorBg).toBe(LIGHT_PAPER_RGB);

    await page.getByTestId('btn-save-pom-library-form').click();

    // 2b. List card text width exceeds 200px at 390x844 and card HTM sketch paints light paper
    const card = page.getByTestId(`library-pom-${pomCode}`);
    await expect(card).toBeVisible();

    const contentCol = page.getByTestId(`library-pom-content-${pomCode}`);
    const contentBox = must(await contentCol.boundingBox(), 'POM library card content boundingBox');
    expect(contentBox.width).toBeGreaterThan(200);

    const cardPreview = page.getByTestId(`pom-library-card-htm-preview-${pomCode}`);
    await expect(cardPreview).toBeVisible();
    const cardBg = await cardPreview.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(cardBg).toBe(LIGHT_PAPER_RGB);

    const sideways = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    expect(sideways).toBe(false);

    if (process.env.CAPTURE_POM_SCREENSHOTS === '1') {
      await page.screenshot({ path: '/tmp/pom-library-mobile-dark-drawer.png' });
    }

    // 3. Closing PomLibraryDrawer sets data-exiting="true" on Sheet overlay/modal before unmounting
    await page.evaluate(() => {
      (window as unknown as { __pomDrawerSawExiting?: boolean }).__pomDrawerSawExiting = false;
      const observer = new MutationObserver(() => {
        if (document.querySelector('[data-exiting="true"]')) {
          (window as unknown as { __pomDrawerSawExiting?: boolean }).__pomDrawerSawExiting = true;
          observer.disconnect();
        }
      });
      observer.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-exiting'] });
    });

    await page.getByRole('dialog', { name: 'Brand POM Library' }).getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();

    const sawExiting = await page.evaluate(
      () => (window as unknown as { __pomDrawerSawExiting?: boolean }).__pomDrawerSawExiting === true,
    );
    expect(sawExiting).toBe(true);
    await expect(page.locator('[data-exiting]')).toHaveCount(0);

    // 4. Re-open, link the POM to the style, and verify MeasurementDiagramPanel + MeasurementSettingsSheet previews
    await openLibBtn.click();
    await expect(card).toBeVisible();
    await page.getByTestId(`btn-link-library-pom-${pomCode}`).click();
    await expect(drawer).toBeHidden();

    const diagramPreview = page.getByTestId('measurement-htm-sketch-preview');
    await expect(diagramPreview).toBeVisible();
    const diagramBg = await diagramPreview.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(diagramBg).toBe(LIGHT_PAPER_RGB);
    if (process.env.CAPTURE_POM_SCREENSHOTS === '1') {
      await diagramPreview.scrollIntoViewIfNeeded();
      await page.screenshot({ path: '/tmp/pom-library-mobile-dark-diagram.png' });
    }

    // Switch to Table view, filter to the linked POM, and open Measurement Settings sheet
    await setView(page, 'expert');
    await page.getByPlaceholder('Search measurements').fill(pomCode);
    await page.getByRole('button', { name: 'Actions', exact: true }).click();
    await page.getByRole('menuitem', { name: new RegExp(`Row settings \\(${pomCode}\\)`, 'i') }).click();
    const settingsPreview = page.getByTestId('settings-htm-sketch-preview');
    await expect(settingsPreview).toBeVisible();
    const settingsBg = await settingsPreview.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(settingsBg).toBe(LIGHT_PAPER_RGB);
  });
});
