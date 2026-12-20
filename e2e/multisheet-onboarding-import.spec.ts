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
  const importStatus = flow.locator('[data-testid="document-import-studio"] > [role="status"][aria-atomic="true"]');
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
