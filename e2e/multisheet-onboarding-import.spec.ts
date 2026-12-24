import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { signInAs } from './support/studio';

async function buildMultiSheetXlsx(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();

  const meta = wb.addWorksheet('Style Info');
  meta.addRows([
    ['Style Code', 'Style Name', 'Season', 'Target Gender', 'Country of Origin', 'Summary'],
    ['ALPS-HD-09', 'Alpine Merino Hoodie', 'AW26', 'Unisex', 'Portugal', 'Midweight merino fleece pullover'],
  ]);

  const pom = wb.addWorksheet('Measurements');
  pom.addRows([
    ['POM Code', 'Point of Measure', 'How to Measure', 'Tol -', 'Tol +', 'S', 'M', 'L'],
    ['POM-X01', 'Chest Half Width', 'Measure 2.5cm below armhole', 0.5, 0.5, 52, 55, 58],
    ['POM-X02', 'Body Length HPS', 'Measure from HPS to hem', 0.8, 0.8, 68, 70, 72],
  ]);

  const bom = wb.addWorksheet('BOM');
  bom.addRows([
    ['Part Code', 'Component Name', 'Placement', 'Consumption', 'Unit', 'Wastage %', 'Supplier'],
    ['BOM-MER-01', 'Merino Loopback Fleece 320gsm', 'Main Body', 1.45, 'm', 4, 'Reda Active'],
  ]);

  const artwork = wb.addWorksheet('Artwork');
  artwork.addRows([
    ['Artwork Code', 'Artwork Name', 'Method', 'Placement', 'Dimensions', 'Colors', 'Production Notes'],
    [
      'ART-01',
      'Chest Mountain Crest',
      'Embroidery',
      'Left Chest',
      '4.5cm x 3.0cm',
      'Ivory, Slate',
      'High-density satin stitch',
    ],
  ]);

  const labels = wb.addWorksheet('Labels & Packaging');
  labels.addRows([
    ['Label Type', 'Material', 'Placement', 'Attachment', 'Care Text', 'Origin', 'Dimensions'],
    [
      'Main Brand Label',
      'Woven Damask',
      'Center Back Neck',
      'Sewn all 4 sides',
      'Machine wash cold 30C',
      'Made in Portugal',
      '50mm x 20mm',
    ],
  ]);

  const quality = wb.addWorksheet('Quality Checks');
  quality.addRows([
    ['QC Code', 'Category', 'Required Specification', 'Planned Test', 'Test Method', 'Acceptance Criteria', 'Notes'],
    [
      'QC-SHR-01',
      'Shrinkage',
      'Dimensional stability after 3 washes',
      'Home laundry test',
      'ISO 6330',
      '<= 3% length and width',
      'Test before bulk cut',
    ],
  ]);

  const scratch = wb.addWorksheet('Scratchpad');
  scratch.addRows([
    ['Random Col A', 'Random Col B'],
    ['hello', 'world'],
  ]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('onboarding multi-sheet workbook import creates draft pack, maps sheets, and commits atomically', async ({
  page,
}) => {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByTestId('projects-home').waitFor();

  const importBtn = page.getByTestId('projects-home').getByRole('button', { name: 'Import tech pack' });
  await expect(importBtn).toBeVisible();
  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/home-import-entry.png', fullPage: false });
  }

  await importBtn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  const xlsxBuffer = await buildMultiSheetXlsx();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'Alpine_Merino_Hoodie_TechPack.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsxBuffer,
  });

  // Verify prefilled style identity from project_metadata sheet
  await expect(dialog.getByLabel(/Product name/i)).toHaveValue('Alpine Merino Hoodie', { timeout: 10_000 });
  await expect(dialog.getByLabel(/Style code/i)).toHaveValue('ALPS-HD-09');
  await expect(dialog.getByText(/7 sheets found/i)).toBeVisible();

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/onboarding-import-dialog.png', fullPage: false });
  }

  // Create draft and automatically open ImportFlow
  await dialog.getByRole('button', { name: /Create pack and map sheets/i }).click();

  const flow = page.getByRole('dialog', { name: 'Bring in a file' });
  await expect(flow).toBeVisible({ timeout: 15_000 });

  // Multi-sheet workbook stage should appear automatically with all 7 sheets listed
  await expect(flow.getByText('Workbook sheets (6 of 7 included)')).toBeVisible({ timeout: 15_000 });
  await expect(flow.getByRole('checkbox', { name: 'Style Info' })).toBeChecked();
  await expect(flow.getByRole('checkbox', { name: 'Measurements' })).toBeChecked();
  await expect(flow.getByRole('checkbox', { name: 'BOM' })).toBeChecked();
  await expect(flow.getByRole('checkbox', { name: 'Artwork' })).toBeChecked();
  await expect(flow.getByRole('checkbox', { name: 'Labels & Packaging' })).toBeChecked();
  await expect(flow.getByRole('checkbox', { name: 'Quality Checks' })).toBeChecked();
  await expect(flow.getByRole('checkbox', { name: 'Scratchpad' })).not.toBeChecked();

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/multisheet-import-flow.png', fullPage: false });
  }

  // Advance to Match the columns
  await flow.getByRole('button', { name: /Match the columns|Next/i }).click();

  // Verify ARIA tablist, tab roles, aria-selected, tabpanel, and Left/Right arrow navigation
  const tabsRegion = flow.getByTestId('multisheet-match-tabs');
  const tablist = tabsRegion.getByRole('tablist');
  await expect(tablist).toBeVisible();
  const styleTab = tablist.getByRole('tab', { name: /Style Info/i });
  const measurementsTab = tablist.getByRole('tab', { name: /Measurements \(Measurements/i });
  await expect(styleTab).toHaveAttribute('aria-selected', 'true');
  await expect(measurementsTab).toHaveAttribute('aria-selected', 'false');
  await expect(flow.getByRole('tabpanel', { name: /Style Info/i })).toBeVisible();

  await styleTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(measurementsTab).toBeFocused();
  await expect(measurementsTab).toHaveAttribute('aria-selected', 'true');
  await expect(styleTab).toHaveAttribute('aria-selected', 'false');
  await expect(flow.getByRole('tabpanel', { name: /Measurements/i })).toBeVisible();

  await page.keyboard.press('ArrowLeft');
  await expect(styleTab).toBeFocused();
  await expect(styleTab).toHaveAttribute('aria-selected', 'true');

  // Select the Measurements sheet tab and confirm cm unit
  await measurementsTab.click();
  await expect(measurementsTab).toHaveAttribute('aria-selected', 'true');
  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/multisheet-match-tabs.png', fullPage: false });
  }
  await flow.getByRole('button', { name: /Unit for numbers without one/i }).click();
  await page.getByRole('option', { name: /Centimetres \(cm\)/i }).click();

  // Advance to Check the changes (batch preview)
  await flow.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(flow.getByRole('heading', { name: 'Check the changes' })).toBeVisible({ timeout: 15_000 });
  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/multisheet-import-preview.png', fullPage: false });
  }

  // Advance to Bring them in and confirm
  await flow.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(flow.getByRole('heading', { name: 'Bring them in' })).toBeVisible({ timeout: 10_000 });
  await flow.getByRole('checkbox', { name: /^I reviewed these rows/ }).check();

  // Tag persistent StatusMessage polite container before commit to prove it stays mounted
  const importStatus = flow.locator(
    '[data-testid="document-import-studio"] > div > [role="status"][aria-atomic="true"]',
  );
  await importStatus.evaluate((el) => {
    (el as unknown as Record<string, string>).__commitStatusMarker = 'still-mounted';
  });

  // Commit all 6 sheets atomically
  await flow.getByRole('button', { name: 'Bring them in', exact: true }).click();

  // Verify locked receipt step appears, heading receives focus, and StatusMessage announces version & row count
  const receiptHeading = flow.getByRole('heading', { name: 'Receipt', level: 3 });
  await expect(receiptHeading).toBeVisible({ timeout: 15_000 });
  await expect(receiptHeading).toBeFocused();
  await expect(flow.getByTestId('import-done-panel')).toBeVisible();
  await expect(flow.getByRole('button', { name: 'Back', exact: true })).toBeHidden();
  await expect(importStatus).toContainText(/Imported \d+ rows?\. Saved as version \d+\./i);
  expect(await importStatus.evaluate((el) => (el as unknown as Record<string, string>).__commitStatusMarker)).toBe(
    'still-mounted',
  );
  await expect(flow.getByRole('button', { name: 'Done', exact: true })).toBeVisible({ timeout: 15_000 });
  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/multisheet-import-done.png', fullPage: false });
  }
  await flow.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(flow).toBeHidden();
});

test('new-pack flow step 1 offers "Import a tech pack instead" and opens the onboarding import dialog', async ({
  page,
}) => {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByTestId('projects-home').waitFor();

  await page.getByTestId('projects-home').getByRole('button', { name: 'New tech pack' }).click();
  const importInsteadBtn = page.getByRole('button', { name: 'Import a tech pack instead' });
  await expect(importInsteadBtn).toBeVisible();
  await importInsteadBtn.click();

  await expect(page.getByRole('dialog')).toBeVisible();
});

test('multi-sheet Step 4 supports filters, warning parity with auto-expand, bulk actions, preserved unit on profile load, and per-sheet step links', async ({
  page,
}, testInfo) => {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByTestId('projects-home').waitFor();

  await page.getByTestId('projects-home').getByRole('button', { name: 'Import tech pack' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  // Build workbook with a hidden POM row so importEngine emits a real validationWarning
  const wb = new ExcelJS.Workbook();
  const meta = wb.addWorksheet('Style Info');
  meta.addRows([
    ['Style Code', 'Style Name', 'Season'],
    ['WARN-HD-01', 'Alpine Warning Hoodie', 'AW26'],
  ]);
  const pom = wb.addWorksheet('Measurements');
  pom.addRows([
    ['POM Code', 'Point of Measure', 'How to Measure', 'S', 'M', 'L'],
    ['POM-W01', 'Chest Width', 'Across chest flat', 52, 55, 58],
    ['POM-W02', 'Body Length', 'From HPS to hem', 68, 70, 72],
  ]);
  pom.getRow(3).hidden = true;
  const bom = wb.addWorksheet('BOM');
  bom.addRows([
    ['Part Code', 'Component Name', 'Placement', 'Consumption', 'Unit'],
    ['BOM-W01', 'Organic Terry 340gsm', 'Main Body', 1.5, 'm'],
  ]);
  const xlsxBuffer = Buffer.from(await wb.xlsx.writeBuffer());

  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'Alpine_Warning_Test.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsxBuffer,
  });
  await expect(dialog.getByLabel(/Product name/i)).toHaveValue('Alpine Warning Hoodie', { timeout: 10_000 });
  await dialog.getByRole('button', { name: /Create pack and map sheets/i }).click();

  const flow = page.getByRole('dialog', { name: 'Bring in a file' });
  await expect(flow).toBeVisible({ timeout: 15_000 });
  await expect(flow.getByText('Workbook sheets (3 of 3 included)')).toBeVisible({ timeout: 15_000 });

  // Advance to Step 3: Match the columns
  await flow.getByRole('button', { name: 'Next', exact: true }).click();
  await flow.getByRole('tab', { name: /Measurements \(Measurements/i }).click();

  // Save a profile with no explicit unit, then select cm and load that profile -> cm must be preserved
  const profileName = `NoUnitProfile-${testInfo.project.name}-${Date.now()}`;
  await flow.getByText('Save these column matches for next time').click();
  await flow.getByLabel('Name for these column matches').fill(profileName);
  await flow.getByRole('button', { name: 'Save matches' }).click();
  await expect(flow.getByText(`Saved column matches as "${profileName}".`)).toBeVisible({ timeout: 10_000 });

  await flow.getByRole('button', { name: /Unit for numbers without one/i }).click();
  await page.getByRole('option', { name: /Centimetres \(cm\)/i }).click();

  await flow.getByRole('button', { name: /Load saved column matches/i }).click();
  await page.getByRole('option', { name: profileName }).click();
  await expect(flow.getByText(`Loaded saved column matches "${profileName}".`)).toBeVisible({ timeout: 10_000 });
  await expect(flow.getByRole('button', { name: /Unit for numbers without one/i })).toContainText('Centimetres (cm)');

  // Advance to Step 4: Check the changes
  await flow.getByRole('button', { name: 'Next', exact: true }).click();
  const reviewTable = flow.getByTestId('import-review-table');
  await expect(reviewTable).toBeVisible({ timeout: 15_000 });

  // Verify named sheet region landmarks linked to each sheet's h4 heading
  for (const sheetName of ['Style Info', 'Measurements', 'BOM']) {
    const region = reviewTable.getByRole('region', { name: new RegExp(`^${sheetName} ·`) });
    await expect(region).toBeVisible();
    const labelledBy = await region.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    await expect(region.locator(`h4[id="${labelledBy}"]`)).toContainText(sheetName);
  }

  // Verify compact workbook and per-sheet bulk action menus with unique accessible labels
  const workbookBulkTrigger = reviewTable.getByTestId('workbook-bulk-actions-trigger');
  await expect(workbookBulkTrigger).toBeVisible();
  const bulkButtonLabels = ['Accept all valid', 'Skip all updates', 'Skip all warnings', 'Reset to defaults'];
  await workbookBulkTrigger.click();
  const workbookMenu = page.getByRole('menu', { name: 'Bulk actions' });
  await expect(workbookMenu).toBeVisible();
  for (const visibleLabel of bulkButtonLabels) {
    await expect(workbookMenu.getByRole('menuitem', { name: visibleLabel, exact: true })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(workbookMenu).toHaveCount(0);

  for (const sheetName of ['Style Info', 'Measurements']) {
    const sheetTrigger = reviewTable.getByRole('button', { name: `Actions for ${sheetName}`, exact: true });
    await expect(sheetTrigger).toBeVisible();
    await sheetTrigger.click();
    const sheetMenu = page.getByRole('menu', { name: `Actions for ${sheetName}` });
    await expect(sheetMenu).toBeVisible();
    for (const visibleLabel of bulkButtonLabels) {
      await expect(sheetMenu.getByRole('menuitem', { name: visibleLabel, exact: true })).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(sheetMenu).toHaveCount(0);
  }
  // BOM has only a single valid new row so its Actions trigger is present and disabled
  await expect(reviewTable.getByRole('button', { name: 'Actions for BOM', exact: true })).toBeDisabled();

  // Persistent polite status region stays silent on initial mount
  const filterStatus = reviewTable.getByRole('status');
  await expect(filterStatus).toBeAttached();
  await expect(filterStatus).toHaveAttribute('aria-live', 'polite');
  await expect(filterStatus).toHaveAttribute('aria-atomic', 'true');
  await expect(filterStatus).toHaveText('');

  // Filter chips show live counts and Warnings auto-expands flagged rows with warning text visible
  await expect(flow.getByTestId('review-filter-all')).toContainText('All (4)');
  await expect(flow.getByTestId('review-filter-warnings')).toContainText('Warnings (1)');
  await expect(flow.getByTestId('review-filter-updates_existing')).toContainText('Updates existing (1)');
  await expect(flow.getByTestId('review-filter-new_rows')).toContainText('New rows (3)');

  await flow.getByTestId('review-filter-warnings').click();
  await expect(flow.getByText(/was hidden in the original spreadsheet/i)).toBeVisible();
  await expect(filterStatus).toHaveText('Showing 1 row for Warnings.');

  if (process.env.CAPTURE_SCREENSHOTS === '1' && testInfo.project.name === 'desktop') {
    await page.screenshot({ path: '/tmp/multisheet-import-warnings-expanded.png', fullPage: false });
  }
  if (process.env.CAPTURE_SCREENSHOTS === '1' && testInfo.project.name === 'phone') {
    await page.screenshot({ path: '/tmp/multisheet-import-phone-review.png', fullPage: false });
  }

  // Verify no horizontal overflow on narrow viewports
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);

  // Empty filter announces empty status message and restores count when showing all rows
  await flow.getByTestId('review-filter-needs_fixing').click();
  await expect(flow.getByTestId('review-empty-filter')).toBeVisible();
  await expect(filterStatus).toHaveText('No rows match the Needs fixing filter.');

  // Return to All and test workbook bulk actions via compact Bulk actions menu
  await flow.getByTestId('review-empty-filter').getByRole('button', { name: 'Show all rows' }).click();
  await expect(filterStatus).toHaveText('Showing 4 rows for All.');
  await flow.getByTestId('workbook-bulk-actions-trigger').click();
  await page.getByTestId('bulk-action-all-skip_all_warnings').click();
  await expect(flow.getByText('1 skipped')).toBeVisible();

  await flow.getByTestId('workbook-bulk-actions-trigger').click();
  await page.getByTestId('bulk-action-all-skip_all_updates').click();
  await expect(flow.getByText('2 skipped')).toBeVisible();

  await flow.getByTestId('workbook-bulk-actions-trigger').click();
  await page.getByTestId('bulk-action-all-accept_all_valid').click();
  await expect(flow.getByText('1 to update')).toBeVisible();
  await expect(flow.getByText('3 new')).toBeVisible();

  // Advance to Step 5 and commit
  await flow.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(flow.getByRole('heading', { name: 'Bring them in' })).toBeVisible({ timeout: 10_000 });
  await flow.getByRole('checkbox', { name: /^I reviewed these rows/ }).check();
  await flow.getByRole('button', { name: 'Bring them in', exact: true }).click();

  // Verify post-commit panel lists every imported sheet and navigates directly to Measurements
  await expect(flow.getByTestId('import-done-panel')).toBeVisible({ timeout: 15_000 });
  await expect(flow.getByTestId('import-done-sheets')).toBeVisible();
  await expect(flow.getByTestId('import-done-sheets')).toContainText('Style Info');
  await expect(flow.getByTestId('import-done-sheets')).toContainText('Measurements');
  await expect(flow.getByTestId('import-done-sheets')).toContainText('BOM');

  await flow.getByRole('button', { name: 'Open Measurements (POM) for Measurements' }).click();
  await expect(flow).toBeHidden();
  await expect(page.getByRole('heading', { name: /Measurements/i }).first()).toBeVisible({ timeout: 10_000 });
});

test('onboarding unit default avoids Step 4 blocker, compacts rows above the fold, layers toast above modal, and supports Step 3 badge + Step 4 inline quick-fix', async ({
  page,
}, testInfo) => {
  if (testInfo.project.name === 'desktop') {
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByTestId('projects-home').waitFor();

  await page.getByTestId('projects-home').getByRole('button', { name: 'Import tech pack' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  const xlsxBuffer = await buildMultiSheetXlsx();
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'Alpine_Merino_Hoodie_UnitFlow.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsxBuffer,
  });
  await expect(dialog.getByLabel(/Product name/i)).toHaveValue('Alpine Merino Hoodie', { timeout: 10_000 });

  await dialog.getByRole('button', { name: /Create pack and map sheets/i }).click();
  const flow = page.getByRole('dialog', { name: 'Bring in a file' });
  await expect(flow).toBeVisible({ timeout: 15_000 });

  // ToastRegion should render above the modal backdrop (z-index 60 > 50)
  const toastZ = await page
    .getByTestId('toast-region')
    .evaluate((el) => Number.parseInt(window.getComputedStyle(el).zIndex, 10));
  expect(toastZ).toBeGreaterThanOrEqual(60);

  await expect(flow.getByText('Workbook sheets (6 of 7 included)')).toBeVisible({ timeout: 15_000 });

  // Advance directly to Step 3 -> Step 4 WITHOUT manually picking unit in Step 3
  await flow.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(flow.getByTestId('multisheet-match-tabs')).toBeVisible({ timeout: 10_000 });
  // No "Unit needed" badge initially because onboarding unit (cm) was carried into Measurements
  await expect(flow.getByTestId('multisheet-match-tabs').getByText('Unit needed')).toHaveCount(0);

  await flow.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(flow.getByTestId('import-review-table')).toBeVisible({ timeout: 15_000 });

  // Zero blocking errors and confirmed unit pill visible
  await expect(flow.getByTestId('step4-blocking-errors')).toHaveCount(0);
  await expect(flow.getByTestId('step4-confirmed-unit-pill')).toContainText('Measurements unit: cm');
  await expect(flow.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({
      path: testInfo.project.name === 'phone' ? '/tmp/step4-mobile-390x844.png' : '/tmp/step4-desktop-1280x800.png',
      fullPage: false,
    });
  }

  // Review rows must be visible above the fold inside the scrollable step panels without scrolling
  const visibleRowCount = await flow.evaluate((dialogEl) => {
    const panels = dialogEl.querySelector('[data-step-flow-panels]');
    if (!panels) return 0;
    const panelRect = panels.getBoundingClientRect();
    const rows = Array.from(dialogEl.querySelectorAll('[data-testid^="reconciled-record-"]'));
    return rows.filter((row) => {
      const r = row.getBoundingClientRect();
      return r.height > 0 && r.top < panelRect.bottom - 8 && r.bottom > panelRect.top;
    }).length;
  });
  expect(visibleRowCount).toBeGreaterThanOrEqual(testInfo.project.name === 'phone' ? 1 : 2);

  // Now go back to Step 3 via "Change" link, clear the unit, verify "Unit needed" badge, then fix in Step 4
  await flow.getByTestId('step4-confirmed-unit-pill').getByRole('button', { name: 'Change' }).click();
  await expect(flow.getByTestId('multisheet-match-tabs')).toBeVisible({ timeout: 10_000 });
  await flow.getByRole('button', { name: /Unit for numbers without one/i }).click();
  await page.getByRole('option', { name: /Use the unit in the file/i }).click();

  await expect(flow.getByTestId('multisheet-match-tabs').getByText('Unit needed')).toBeVisible();
  if (process.env.CAPTURE_SCREENSHOTS === '1' && testInfo.project.name === 'desktop') {
    await page.screenshot({ path: '/tmp/step3-unit-needed-1280x800.png', fullPage: false });
  }

  // Advance to Step 4 with unconfirmed unit -> blocking error card with inline unit quick-fix
  await flow.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(flow.getByTestId('step4-blocking-errors')).toBeVisible({ timeout: 15_000 });
  await expect(flow.getByTestId('step4-unit-quickfix')).toBeVisible();
  await expect(flow.getByTestId('step4-goto-measurements-tab')).toBeVisible();
  await expect(flow.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  if (process.env.CAPTURE_SCREENSHOTS === '1' && testInfo.project.name === 'desktop') {
    await page.screenshot({ path: '/tmp/step4-quickfix-1280x800.png', fullPage: false });
  }

  // Resolve in place with "Apply and re-check"
  await flow.getByTestId('step4-apply-unit-btn').click();
  await expect(flow.getByTestId('step4-blocking-errors')).toHaveCount(0, { timeout: 15_000 });
  await expect(flow.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();
});
