import { expect, test } from '@playwright/test';
import { createLargePack, goToStep, must, openPack, signInAs } from './support/studio.ts';

const CAPTURE = process.env.CAPTURE_POM_SCREENSHOTS === '1';

test('desktop: link state, unclipped layout, inline validation, debounced search, and archive confirmation', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop 1280x800 verification.');
  await page.setViewportSize({ width: 1280, height: 800 });

  const projectId = await createLargePack(page, 2);
  await signInAs(page, 'customer_alpha');
  await openPack(page, projectId);
  await goToStep(page, 'Measurements (POM)');
  await page.getByTestId('measurement-step').waitFor();

  // 1. Save measurement to library: Save to library hides, Detach appears
  const saveBtn = page.getByTestId('btn-save-pom-to-library');
  await expect(saveBtn).toBeVisible();
  await saveBtn.click();

  await expect(saveBtn).toHaveCount(0);
  await expect(page.getByTestId('btn-detach-pom-from-library')).toBeVisible();
  await expect(page.getByTestId('pom-library-link-chip')).toContainText('Linked · v1');

  // 2. Open Brand POM Library drawer and verify honest local-draft link status & full-width search
  await page.getByTestId('btn-open-pom-library-step').click();
  const drawer = page.getByTestId('pom-library-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('Linked in current draft (save pack to sync)');

  const searchInput = page.getByTestId('pom-library-search-input');
  const searchBox = must(await searchInput.boundingBox(), 'search input box');
  expect(searchBox.width).toBeGreaterThanOrEqual(360);

  if (CAPTURE) {
    await page.screenshot({ path: '/tmp/pom-library-desktop-1280.png' });
  }

  // 3. Inline validation blocks blank POM code / Measurement name & grading select is unclipped
  await page.getByTestId('btn-new-pom-library-item').click();
  await expect(page.getByTestId('pom-library-editor')).toBeVisible();

  const gradingSelect = page.getByTestId('pom-library-grading-select');
  const gradingClipped = await gradingSelect.evaluate((el) => {
    const span = el.querySelector('span');
    return span ? span.scrollWidth > span.clientWidth + 1 : false;
  });
  expect(gradingClipped).toBe(false);

  let createRequests = 0;
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/api/v1/library/poms') && !req.url().includes('htm-assets')) {
      createRequests += 1;
    }
  });

  await page.getByTestId('pom-library-code-input').fill('   ');
  await page.getByTestId('pom-library-name-input').fill('');
  await page.getByTestId('btn-save-pom-library-form').click();

  await expect(page.getByText('Enter a POM code.')).toBeVisible();
  await expect(page.getByText('Enter a measurement name.')).toBeVisible();
  expect(createRequests).toBe(0);

  if (CAPTURE) {
    await page.screenshot({ path: '/tmp/pom-library-form-validation-1280.png' });
  }

  // 4. Create a valid brand POM so we have a status banner, then test debounced search + No matching POMs
  const uniqueCode = `POM-Z${Date.now().toString().slice(-3)}`;
  await page.getByTestId('pom-library-code-input').fill(uniqueCode);
  await page.getByTestId('pom-library-name-input').fill('Waist Width Relaxed');
  await page.getByTestId('btn-save-pom-library-form').click();

  const statusBanner = drawer.getByTestId('pom-library-status-banner').locator('[role="status"]');
  await expect(statusBanner).toContainText(`Added ${uniqueCode}`);

  const searchQueries: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'GET' && req.url().includes('/api/v1/library/poms')) {
      const url = new URL(req.url());
      searchQueries.push(url.searchParams.get('search') ?? '');
    }
  });

  await searchInput.click();
  await searchInput.pressSequentially('zzz-no-match', { delay: 15 });
  await expect(page.getByTestId('pom-library-no-matches')).toBeVisible();
  await expect(page.getByTestId('pom-library-no-matches')).toContainText('No matching POMs');
  // Status banner must survive search updates
  await expect(statusBanner).toContainText(`Added ${uniqueCode}`);
  // Debounce ensures only a single request for the typed query
  expect(searchQueries.filter((q) => q.length > 0)).toEqual(['zzz-no-match']);

  // Clear search
  await searchInput.fill('');
  await expect(page.getByTestId(`library-pom-${uniqueCode}`)).toBeVisible();

  // 5. Archive requires ConfirmDialog; Cancel keeps POM unchanged, Confirm archives it
  await page.getByTestId(`btn-archive-library-pom-${uniqueCode}`).click();
  const confirmHeading = page.getByRole('heading', { name: 'Archive brand POM?' });
  await expect(confirmHeading).toBeVisible();
  await expect(page.getByText(`${uniqueCode} · Waist Width Relaxed`)).toBeVisible();

  if (CAPTURE) {
    await page.screenshot({ path: '/tmp/pom-library-confirm-dialog-1280.png' });
  }

  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmHeading).toHaveCount(0);
  await expect(page.getByTestId(`library-pom-${uniqueCode}`)).toBeVisible();

  await page.getByTestId(`btn-archive-library-pom-${uniqueCode}`).click();
  await page.getByRole('button', { name: 'Archive POM', exact: true }).click();
  await expect(statusBanner).toContainText(`Archived ${uniqueCode}.`);
  await expect(page.getByTestId(`library-pom-${uniqueCode}`)).toHaveCount(0);
});

test('phone: mobile Card view footer opens Brand POM Library with existing measurements', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Mobile 390x844 verification.');
  await page.setViewportSize({ width: 390, height: 844 });

  await signInAs(page, 'customer_alpha');
  await openPack(page);
  await goToStep(page, 'Measurements (POM)');
  await page.getByTestId('measurement-step').waitFor();

  const mobileLibraryBtn = page.getByTestId('btn-open-pom-library-step-mobile');
  await mobileLibraryBtn.scrollIntoViewIfNeeded();
  await expect(mobileLibraryBtn).toBeVisible();

  if (CAPTURE) {
    await page.screenshot({ path: '/tmp/pom-library-mobile-footer-390.png' });
  }

  await mobileLibraryBtn.click();
  await expect(page.getByTestId('pom-library-drawer')).toBeVisible();
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  expect(sideways).toBe(false);

  if (CAPTURE) {
    await page.screenshot({ path: '/tmp/pom-library-mobile-drawer-390.png' });
  }
});
