import { expect, type Locator, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, goToStep, must, openPack, setView, signInAs } from './support/studio.ts';

let counter = 0;
async function makePack(page: Page, styleName?: string) {
  counter += 1;
  const code = `RD-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: styleName ?? `Responsive Dialog Hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

async function assertSheetLayout(dialog: Locator) {
  const modal = dialog.locator('..');
  await expect
    .poll(async () => {
      const box = await modal.boundingBox();
      return box ? Math.round(box.width) : 0;
    })
    .toBe(390);
  const box = must(await modal.boundingBox(), 'sheet modal bounding box');
  expect(box.height).toBeGreaterThanOrEqual(840);
  expect(box.width).toBeCloseTo(390, 0);
  const borderRadius = await modal.evaluate((el) => getComputedStyle(el).borderRadius);
  expect(borderRadius).toBe('0px');
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
}

async function assertCenteredDialogLayout(dialog: Locator) {
  const modal = dialog.locator('..');
  await expect
    .poll(async () => parseFloat(await modal.evaluate((el) => getComputedStyle(el).borderRadius)))
    .toBeGreaterThan(0);
  const box = must(await modal.boundingBox(), 'dialog modal bounding box');
  // max-w-3xl is 48rem = 768px; at 844px viewport width it should be <= 768px and centered.
  expect(box.width).toBeLessThanOrEqual(768.5);
  expect(box.width).toBeGreaterThan(600);
  expect(box.x).toBeGreaterThan(20);
  const borderRadius = await modal.evaluate((el) => parseFloat(getComputedStyle(el).borderRadius));
  expect(borderRadius).toBeGreaterThan(0);
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeHidden();
}

test.describe('ResponsiveDialog across 640px breakpoint', () => {
  test('NewPackFlow preserves Step 2 inputs across 640px resize and resets on close/reopen', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'resizes viewport explicitly across 640px');
    await signInAs(page, 'customer_alpha');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();

    await page.getByRole('button', { name: 'New tech pack' }).click();
    const dialog = page.getByRole('dialog', { name: 'New tech pack' });
    await expect(dialog).toBeVisible();
    await assertSheetLayout(dialog);

    // Step 1 -> Step 2
    const radio = dialog.getByRole('radio', { name: 'Hoodies and sweatshirts', exact: true });
    await radio.locator('xpath=ancestor::label[1]').click();
    await dialog.getByRole('button', { name: 'Next' }).click();

    await expect(dialog.getByRole('textbox', { name: 'Product name' })).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Product name' }).fill('Rotated Hoodie');
    await dialog.getByRole('textbox', { name: 'Style code' }).fill('ROT-640');

    // Resize narrow (390px) -> wide (844px)
    await page.setViewportSize({ width: 844, height: 844 });
    await assertCenteredDialogLayout(dialog);
    await expect(dialog.getByRole('textbox', { name: 'Product name' })).toHaveValue('Rotated Hoodie');
    await expect(dialog.getByRole('textbox', { name: 'Style code' })).toHaveValue('ROT-640');

    // Resize wide (844px) -> narrow (390px)
    await page.setViewportSize({ width: 390, height: 844 });
    await assertSheetLayout(dialog);
    await expect(dialog.getByRole('textbox', { name: 'Product name' })).toHaveValue('Rotated Hoodie');
    await expect(dialog.getByRole('textbox', { name: 'Style code' })).toHaveValue('ROT-640');

    // Close via Escape and verify focus returns and reopening starts clean at Step 1
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'New tech pack' })).toBeFocused();

    await page.getByRole('button', { name: 'New tech pack' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Step 1 of 3')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  test('SendForReviewDialog preserves notes, selections, receipt, and idempotencyKey across 640px resize', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'resizes viewport explicitly across 640px');
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page, 'Resize Review Hoodie');

    // Attach a shared file so attachment selection state can be verified
    const uploadRes = await page.request.post(`/api/v1/projects/${pack.id}/assets`, {
      headers: devHeaders('customer_alpha'),
      data: {
        fileName: 'fit-reference.txt',
        mimeType: 'text/plain',
        assetCategory: 'specification_doc',
        contentBase64OrUtf8: Buffer.from('fit notes').toString('base64'),
        encoding: 'base64',
        isSubmissionShared: true,
      },
    });
    expect(uploadRes.ok(), await uploadRes.text()).toBe(true);

    await page.setViewportSize({ width: 390, height: 844 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, 'Check and send');

    await page.getByTestId('btn-open-submission-wizard').click();
    const dialog = page.getByRole('dialog', { name: 'Send for review' });
    await expect(dialog).toBeVisible();
    await assertSheetLayout(dialog);

    // Step 1 -> Step 2 (Files)
    await dialog.getByTestId('btn-wizard-next-2').click();
    const attachmentCheckbox = dialog.getByRole('checkbox', { name: /fit-reference\.txt/i });
    await expect(attachmentCheckbox).toBeChecked();
    await attachmentCheckbox.uncheck();
    await expect(attachmentCheckbox).not.toBeChecked();

    // Step 2 -> Step 3 (Notes)
    await dialog.getByTestId('btn-wizard-next-3').click();
    await dialog.getByTestId('input-submission-notes').fill('Keep collar rib firm.');
    await dialog.getByTestId('input-submission-questions').fill('Can we use 420gsm fleece?');
    const reviewArea = dialog.getByRole('checkbox').first();
    await reviewArea.check();

    // Resize across 640px: 390 -> 844 -> 390 -> 844
    await page.setViewportSize({ width: 844, height: 844 });
    await assertCenteredDialogLayout(dialog);
    await expect(dialog.getByTestId('input-submission-notes')).toHaveValue('Keep collar rib firm.');
    await expect(dialog.getByTestId('input-submission-questions')).toHaveValue('Can we use 420gsm fleece?');
    await expect(reviewArea).toBeChecked();

    // Verify Step 2 attachment pick survived as well by advancing to Confirm (Step 4)
    await dialog.getByTestId('btn-wizard-next-4').click();
    await expect(dialog.getByText('No extra files selected.')).toBeVisible();

    // Resize to narrow on Confirm step, confirm and submit, and verify receipt survives resize back to wide
    await page.setViewportSize({ width: 390, height: 844 });
    await assertSheetLayout(dialog);
    await dialog.getByTestId('checkbox-confirm-submission').check();

    // Capture the submission payload to check idempotencyKey format and verify receipt state
    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes(`/api/v1/projects/${pack.id}/submissions`) && r.method() === 'POST'),
      dialog.getByTestId('btn-commit-submission').click(),
    ]);
    const body = req.postDataJSON() as { idempotencyKey: string; customerNotes: string; selectedAssetIds: string[] };
    expect(body.idempotencyKey).toMatch(/^subwiz_/);
    expect(body.customerNotes).toBe('Keep collar rib firm.');
    expect(body.selectedAssetIds).toEqual([]);

    await expect(dialog.getByTestId('submission-receipt-panel')).toBeVisible();

    // Resize while on Receipt step -> receipt stays mounted
    await page.setViewportSize({ width: 844, height: 844 });
    await assertCenteredDialogLayout(dialog);
    await expect(dialog.getByTestId('submission-receipt-panel')).toBeVisible();

    // Close and reopen -> resets to Step 1
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();

    await page.getByTestId('btn-open-submission-wizard').click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId('btn-wizard-next-2')).toBeVisible();
  });

  test('ImportFlow preserves uploaded file, parsed doc, mapping, preview, and row overrides across 640px resize', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'resizes viewport explicitly across 640px');
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page, 'Resize Import Hoodie');
    const base = must(
      pack.sizeSystem.sizes.find((s) => s.isBaseSize),
      'base size',
    );
    const pom = pack.pointsOfMeasure[0];
    const csv = [`POM Code,Point of Measure,Unit,${base.code}`, `${pom.pomCode},${pom.name},${pom.unit},69.5`].join(
      '\n',
    );

    await page.setViewportSize({ width: 844, height: 844 });
    await openPack(page, pack.id);
    await setView(page, 'simple');

    await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
    const dialog = page.getByRole('dialog', { name: 'Bring in a file' });
    await expect(dialog).toBeVisible();
    await assertCenteredDialogLayout(dialog);

    // Step 1: upload CSV
    await dialog.getByTestId('import-file-input').setInputFiles({
      name: 'resize-check.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    await expect(dialog.getByText('resize-check.csv', { exact: true })).toBeVisible();

    // Step 2: Check what we read
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Check what we read' })).toBeVisible();

    // Resize wide -> narrow on Step 2
    await page.setViewportSize({ width: 390, height: 844 });
    await assertSheetLayout(dialog);
    await expect(dialog.getByRole('heading', { name: 'Check what we read' })).toBeVisible();
    await expect(dialog.getByText('resize-check.csv')).toBeVisible();

    // Step 3: Match the columns
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(dialog.getByTestId('import-mapping-stage')).toBeVisible();

    // Resize narrow -> wide on Step 3
    await page.setViewportSize({ width: 844, height: 844 });
    await assertCenteredDialogLayout(dialog);
    await expect(dialog.getByTestId('import-mapping-stage')).toBeVisible();

    // Step 4: Check the changes (generates previewPlan)
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(dialog.getByTestId('import-reconcile-stage')).toBeVisible();
    const firstRow = dialog.getByTestId('reconciled-record-0');
    await expect(firstRow).toBeVisible();

    // Change row override to skip
    await firstRow.getByRole('button', { name: /What should happen for/i }).click();
    await page.getByRole('option', { name: 'Skip this row' }).click();
    await expect(dialog.getByText('1 skipped')).toBeVisible();

    // Resize wide -> narrow on Step 4 -> previewPlan and rowOverrides survive
    await page.setViewportSize({ width: 390, height: 844 });
    await assertSheetLayout(dialog);
    await expect(dialog.getByTestId('import-reconcile-stage')).toBeVisible();
    await expect(dialog.getByText('1 skipped')).toBeVisible();

    // Close via narrow Close button and reopen -> resets to Step 1 with no file selected
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();

    await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Choose a file' })).toBeVisible();
    await expect(dialog.getByText('resize-check.csv')).toBeHidden();
  });

  test('ImportNewPackDialog preserves filePayload, inspection, inputs, and focus across 640px and 320px resize', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'resizes viewport explicitly across 640px');
    await signInAs(page, 'customer_alpha');
    await page.setViewportSize({ width: 844, height: 844 });
    await page.goto('/');
    await page.getByTestId('projects-home').waitFor();

    await page.getByTestId('projects-home').getByRole('button', { name: 'Import tech pack' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import tech pack' });
    await expect(dialog).toBeVisible();
    await assertCenteredDialogLayout(dialog);

    const body = dialog.getByTestId('import-new-pack-dialog');
    await body.evaluate((el) => {
      (el as unknown as Record<string, string>).__mountMarker = 'same-tree';
    });

    await dialog.getByTestId('onboarding-import-file-input').setInputFiles({
      name: 'Reflow_Hoodie.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('POM Code,Point of Measure,Unit,M\nA1,Chest Width,cm,54\n'),
    });

    const productNameInput = dialog.getByRole('textbox', { name: 'Product name' });
    const styleCodeInput = dialog.getByRole('textbox', { name: 'Style code' });
    await expect(productNameInput).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByText(/1 table found/i)).toBeVisible();

    await productNameInput.fill('Reflow Preserved Hoodie');
    await styleCodeInput.fill('RFLW-640');
    await styleCodeInput.focus();
    await expect(styleCodeInput).toBeFocused();

    // Cross 640px downward to narrow phone sheet (390px)
    await page.setViewportSize({ width: 390, height: 844 });
    await assertSheetLayout(dialog);
    await expect(productNameInput).toHaveValue('Reflow Preserved Hoodie');
    await expect(styleCodeInput).toHaveValue('RFLW-640');
    await expect(styleCodeInput).toBeFocused();
    await expect(dialog.getByText('Reflow_Hoodie.csv')).toBeVisible();
    await expect(dialog.getByText(/1 table found/i)).toBeVisible();
    expect(await body.evaluate((el) => (el as unknown as Record<string, string>).__mountMarker)).toBe('same-tree');

    // Reflow to 320px (400% zoom equivalent)
    await page.setViewportSize({ width: 320, height: 844 });
    await expect(productNameInput).toHaveValue('Reflow Preserved Hoodie');
    await expect(styleCodeInput).toHaveValue('RFLW-640');
    await expect(styleCodeInput).toBeFocused();
    if (process.env.CAPTURE_SCREENSHOTS === '1') {
      await page.screenshot({ path: '/tmp/import-new-pack-320px.png', fullPage: false });
    }

    // Cross 640px back upward to centered dialog (844px)
    await page.setViewportSize({ width: 844, height: 844 });
    await assertCenteredDialogLayout(dialog);
    await expect(productNameInput).toHaveValue('Reflow Preserved Hoodie');
    await expect(styleCodeInput).toHaveValue('RFLW-640');
    await expect(styleCodeInput).toBeFocused();
    expect(await body.evaluate((el) => (el as unknown as Record<string, string>).__mountMarker)).toBe('same-tree');
    if (process.env.CAPTURE_SCREENSHOTS === '1') {
      await page.screenshot({ path: '/tmp/import-new-pack-844px.png', fullPage: false });
    }
  });
});
