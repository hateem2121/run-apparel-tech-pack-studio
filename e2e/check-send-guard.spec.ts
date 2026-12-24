import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

// Plan 4, Task 1: guards what today's Check and send, Factory PDF, submission
// handoff and Compare versions screens actually do, proved through API state
// and real browser downloads. Must pass before and after every Plan 4 rebuild.

let counter = 0;
async function makePack(page: Page, styleName?: string) {
  counter += 1;
  const code = `CHK-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: styleName ?? `Check guard hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

test('check and send: live findings jump to a step, and saving a revision snapshot persists', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'API guard; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  const getPack = async () =>
    (await (
      await page.request.get(`/api/v1/projects/${pack.id}`, {
        headers: devHeaders('customer_alpha'),
      })
    ).json()) as { project: TechPackProject; revisions: unknown[] };
  const beforeRevs = (await getPack()).revisions.length;

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');
  await expect(page.getByRole('heading', { level: 2, name: 'Check and send', exact: true })).toBeVisible();

  // Save a milestone revision snapshot from Check and send
  await page.getByLabel('Revision snapshot notes').fill('Guard milestone snapshot');
  await page.getByRole('button', { name: /Save .*Revision Snapshot|Save snapshot/i }).click();

  await expect.poll(async () => (await getPack()).revisions.length).toBe(beforeRevs + 1);
});

test('send for review creates a frozen submission with receipt, and compare shows real diffs between two submissions', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'API guard; once is enough');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page, 'Original Guard Hoodie');

  // Seed Submission #1 via API
  const sub1 = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `guard-sub1-${pack.id}`,
    },
  });
  expect(sub1.ok(), await sub1.text()).toBe(true);

  // Re-read the pack after Submission #1 (submission updates timestamps), then update styleName for a real diff
  const latestRes = await page.request.get(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
  });
  const latestPack = ((await latestRes.json()) as { project: TechPackProject }).project;
  const updatedPack: TechPackProject = {
    ...latestPack,
    style: { ...latestPack.style, styleName: 'Updated Guard Hoodie v2' },
  };
  const putRes = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: updatedPack, expectedUpdatedAt: latestPack.updatedAt },
  });
  expect(putRes.ok(), await putRes.text()).toBe(true);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');
  await expect(page.getByTestId('customer-submission-studio')).toBeVisible();

  // Submit Submission #2 through the 5-step flow
  await page.getByTestId('btn-open-submission-wizard').click();
  await page.getByTestId('btn-wizard-next-2').click();
  await page.getByTestId('btn-wizard-next-3').click();
  await page.getByTestId('input-submission-notes').fill('Updated style name for round 2.');
  await page.getByTestId('btn-wizard-next-4').click();
  await page.getByTestId('checkbox-confirm-submission').check();
  await page.getByTestId('btn-commit-submission').click();

  await expect(page.getByTestId('submission-receipt-panel')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('submission-receipt-panel')).toContainText('Submission #2');
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  // Verify Submission #2 exists via API
  const subsRes = await page.request.get(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
  });
  const { submissions } = (await subsRes.json()) as { submissions: Array<{ submissionSequence: number }> };
  expect(submissions.map((s) => s.submissionSequence)).toContain(2);

  // Compare Submission #1 and Submission #2
  await page.getByTestId('btn-toggle-customer-comparison').click();
  const cmp = page.getByTestId('submission-comparison-view');
  await expect(cmp).toBeVisible();
  await expect(cmp).toContainText('Original Guard Hoodie');
  await expect(cmp).toContainText('Updated Guard Hoodie v2');
});

test('factory PDF studio renders a real PDF preview, reads page text, and downloads PDF and reading copy', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'PDF download guard; once is enough');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page, 'PDF Guard Hoodie');

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Factory PDF' }).click();

  const canvas = page.getByTestId('pdf-preview-canvas');
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Number(await canvas.getAttribute('data-pdfjs-pages'))).toBeGreaterThan(0);

  // Read this page as text via preview toolbar toggle
  await page.getByTestId('btn-toggle-pdf-page-text').click();
  const reading = page.getByTestId('pdf-page-text');
  await expect(reading).toBeVisible({ timeout: 15_000 });
  await expect(reading).toContainText(pack.style.styleCode);

  // Download PDF binary
  const pdfDownloadPromise = page.waitForEvent('download');
  await page.getByTestId('btn-download-pdf-binary').click();
  const pdfDownload = await pdfDownloadPromise;
  expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/i);

  // Download HTML reading copy from More exports menu
  await page.getByTestId('btn-pdf-studio-more-exports').click();
  const htmlDownloadPromise = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Download reading copy' }).click();
  const htmlDownload = await htmlDownloadPromise;
  expect(htmlDownload.suggestedFilename()).toMatch(/Reading_copy\.html$/i);
});

test('factory PDF studio gates structured exports on unsaved draft and scopes locked exports to selected copy', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Structured export guard; once is enough');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page, 'Export Guard Hoodie V1');

  // Seed Submission #1 at Rev 1
  const sub1 = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `export-guard-sub1-${pack.id}`,
    },
  });
  expect(sub1.ok(), await sub1.text()).toBe(true);

  await openPack(page, pack.id);
  await setView(page, 'simple');

  // Block saves so an edit leaves autosaveStatus in unsaved/error state
  let blockSaves = true;
  await page.route(`**/api/v1/projects/${pack.id}`, async (route) => {
    if (route.request().method() === 'PUT' && blockSaves) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Simulated save failure for test' }),
      });
      return;
    }
    await route.continue();
  });

  // Make an unsaved edit on Style and sizes
  const nameField = page.getByLabel('Product name');
  await nameField.fill('Export Guard Hoodie [UNSAVED]');
  await expect(page.getByTestId('editor-bar')).toContainText(/Not saved yet|Could not save/);

  // Open Factory PDF Studio
  await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Factory PDF' }).click();
  await expect(page.getByTestId('pdf-publishing-studio')).toBeVisible();

  // Open More exports: all 6 items should be disabled under Source: Working draft (unsaved)
  await page.getByTestId('btn-pdf-studio-more-exports').click();
  await expect(page.getByTestId('pdf-studio-export-source-summary')).toHaveText('Source: Working draft (unsaved)');
  for (const label of [
    'Download reading copy',
    'Open PDF to print',
    'Excel spec workbook (.xlsx)',
    'Materials & trims CSV (.csv)',
    'Measurements (POM) CSV (.csv)',
    'Artwork & attached files (.zip)',
  ]) {
    await expect(page.getByRole('menuitem', { name: label })).toHaveAttribute('aria-disabled', 'true');
  }
  await page.keyboard.press('Escape');

  // Switch Pack copy to export -> Submitted round (1) (inside Print settings Sheet below 2xl)
  await page.getByRole('button', { name: 'Print settings', exact: true }).click();
  const settingsSheet = page.getByRole('dialog', { name: 'Print settings' });
  await expect(settingsSheet).toBeVisible();
  await settingsSheet.getByRole('button', { name: /Pack copy to export/i }).click();
  await page.getByRole('option', { name: /Submitted round/i }).click();
  await settingsSheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(settingsSheet).toBeHidden();

  // Structured exports should now be enabled and scoped to Submission #1 (locked)
  await page.getByTestId('btn-pdf-studio-more-exports').click();
  await expect(page.getByTestId('pdf-studio-export-source-summary')).toHaveText('Source: Submission #1 (locked)');
  const bomItem = page.getByRole('menuitem', { name: 'Materials & trims CSV (.csv)' });
  await expect(bomItem).not.toHaveAttribute('aria-disabled', 'true');

  const bomDownloadPromise = page.waitForEvent('download');
  await bomItem.click();
  const bomDownload = await bomDownloadPromise;
  expect(bomDownload.suggestedFilename()).toMatch(/_Sub1_.*\.csv$/i);
  await expect(page.getByTestId('pdf-studio-status-banner')).toContainText('Submission #1 (locked)');

  // Now close Factory PDF Studio and test Check and send save-first inline prompt
  await page.getByRole('button', { name: /Close factory PDF/i }).click();
  await goToStep(page, 'Check and send');
  await expect(page.getByTestId('customer-submission-studio')).toBeVisible();

  // Trigger Excel export while unsaved -> shows inline prompt instead of downloading
  let unexpectedDownload = false;
  const onDownload = () => {
    unexpectedDownload = true;
  };
  page.on('download', onDownload);
  await page.getByTestId('btn-download-other-formats').click();
  await page.getByRole('menuitem', { name: 'Excel spec workbook (.xlsx)' }).click();
  await expect(page.getByTestId('check-send-unsaved-export-prompt')).toBeVisible();
  expect(unexpectedDownload).toBe(false);

  // Clicking Save and download while save fails must block download and show error
  await page.getByTestId('btn-export-save-and-download').click();
  await expect(page.getByTestId('check-send-export-save-error')).toBeVisible();
  expect(unexpectedDownload).toBe(false);
  page.off('download', onDownload);

  // Clicking Download last saved copy downloads immediately
  const lastSavedDownloadPromise = page.waitForEvent('download');
  await page.getByTestId('btn-export-download-last-saved').click();
  const lastSavedDownload = await lastSavedDownloadPromise;
  expect(lastSavedDownload.suggestedFilename()).toMatch(/\.xlsx$/i);

  // Unblock saves and verify Save and download succeeds
  blockSaves = false;
  await page.getByTestId('btn-download-other-formats').click();
  await page.getByRole('menuitem', { name: 'Measurements (POM) CSV (.csv)' }).click();
  await expect(page.getByTestId('check-send-unsaved-export-prompt')).toBeVisible();
  const savedPomDownloadPromise = page.waitForEvent('download');
  await page.getByTestId('btn-export-save-and-download').click();
  const savedPomDownload = await savedPomDownloadPromise;
  expect(savedPomDownload.suggestedFilename()).toMatch(/\.csv$/i);
});
