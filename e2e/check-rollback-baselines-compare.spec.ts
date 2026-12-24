import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

let counter = 0;

async function makePackWithSavedRevision(page: Page) {
  counter += 1;
  const code = `RBG-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const created = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: `Baseline Midlayer ${counter}`,
      categoryId: 'training_apparel',
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const pack = ((await created.json()) as { project: TechPackProject }).project;

  // Save a milestone snapshot (Rev 2.0)
  const snapRes = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: {
      project: { ...pack, style: { ...pack.style, styleName: `Proto 1 Midlayer ${counter}` } },
      expectedUpdatedAt: pack.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Proto 1 chest update',
    },
  });
  expect(snapRes.ok(), await snapRes.text()).toBe(true);
  const afterSnap = ((await snapRes.json()) as { project: TechPackProject }).project;

  // Edit working draft so it differs from Rev 2.0
  const editRes = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: {
      project: { ...afterSnap, style: { ...afterSnap.style, styleName: `Working Draft Midlayer ${counter}` } },
      expectedUpdatedAt: afterSnap.updatedAt,
    },
  });
  expect(editRes.ok(), await editRes.text()).toBe(true);
  return {
    id: pack.id,
    rev2Name: `Proto 1 Midlayer ${counter}`,
    draftName: `Working Draft Midlayer ${counter}`,
  };
}

test('standalone compare panel opens under Pack readiness at 1280x800 with clean labels and restores focus on close', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop viewport check');
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAs(page, 'customer_alpha');
  const pack = await makePackWithSavedRevision(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');

  const studio = page.getByTestId('customer-submission-studio');
  await expect(studio).toBeVisible();

  // No duplicated (Rev #N) labels in readiness header or saved versions
  await expect(studio).not.toContainText('(Rev #');

  // Open Compare versions with zero submissions
  const toggleBtn = page.getByTestId('btn-toggle-customer-comparison');
  await toggleBtn.click();

  const cmp = page.getByTestId('submission-comparison-view');
  await expect(cmp).toBeVisible();
  await expect(cmp).toContainText(pack.rev2Name);
  await expect(cmp).toContainText(pack.draftName);

  // Verify CompareVersionsPanel is outside "Sent for review" and immediately follows "Pack readiness"
  const placement = await page.evaluate(() => {
    const cmpEl = document.querySelector('[data-testid="submission-comparison-view"]');
    const sentEl = document.querySelector('section[aria-label="Sent for review"]');
    const readinessEl = document.querySelector('section[aria-label="Pack readiness"]');
    return {
      insideSentForReview: Boolean(sentEl && cmpEl && sentEl.contains(cmpEl)),
      immediatelyAfterReadiness: Boolean(readinessEl && readinessEl.nextElementSibling === cmpEl),
    };
  });
  expect(placement.insideSentForReview).toBe(false);
  expect(placement.immediatelyAfterReadiness).toBe(true);

  // Clean flat Before / After headers without nested parentheses or (Rev #N)
  await expect(cmp).toContainText('Before · Rev 2.0');
  await expect(cmp).toContainText('After · Working draft');
  await expect(cmp).not.toContainText('(Rev #');
  await expect(cmp).not.toContainText('Before (');
  await expect(cmp).not.toContainText('After (');

  // Wait for smooth scroll to settle and verify diff card is visible inside 1280x800 viewport
  await page.waitForTimeout(400);
  const firstDiffBox = await cmp.locator('ul[aria-label="Changed details"] li').first().boundingBox();
  expect(firstDiffBox).not.toBeNull();
  if (firstDiffBox) {
    expect(firstDiffBox.y).toBeGreaterThanOrEqual(0);
    expect(firstDiffBox.y + firstDiffBox.height).toBeLessThanOrEqual(800);
  }

  if (process.env.CAPTURE_COMPARE_SCREENSHOT === '1') {
    await page.screenshot({ path: '/tmp/compare-panel-1280x800.png', fullPage: false });
  }

  // Closing restores focus to Compare versions toggle button
  await cmp.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(cmp).toBeHidden();
  await expect(toggleBtn).toBeFocused();
});

test('restore dialog disables confirm on preview error and keeps dialog open with inline alert and retry on restore failure', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'API guard; once is enough');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePackWithSavedRevision(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');

  // Fail compare preview requests until we explicitly retry
  let shouldFailCompare = true;
  await page.route(new RegExp(`/api/v1/projects/${pack.id}/compare\\?`), async (route) => {
    if (shouldFailCompare) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Preview failed' }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByTestId('btn-restore-revision-2').click();
  const preview = page.getByTestId('restore-diff-preview');
  const confirmBtn = page.getByTestId('btn-confirm-restore-version');

  await expect(preview).toContainText('We could not load the change preview. Try again.');
  await expect(confirmBtn).toBeDisabled();

  // Retry preview succeeds and enables Restore version
  shouldFailCompare = false;
  await preview.getByRole('button', { name: 'Try again' }).click();
  await expect(preview).toContainText(pack.rev2Name);
  await expect(confirmBtn).toBeEnabled();

  // Fail restore POST requests until we explicitly retry
  let shouldFailRestore = true;
  await page.route(new RegExp(`/api/v1/projects/${pack.id}/revisions/[^/]+/restore$`), async (route) => {
    if (shouldFailRestore) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Simulated restore failure' }),
      });
      return;
    }
    await route.continue();
  });

  await confirmBtn.click();
  const errorAlert = page.getByTestId('restore-error-alert');
  await expect(errorAlert).toBeVisible();
  await expect(errorAlert).toContainText('Simulated restore failure');
  await expect(confirmBtn).toBeVisible();

  // Retry restore succeeds and closes dialog
  shouldFailRestore = false;
  await errorAlert.getByRole('button', { name: 'Try again' }).click();
  await expect(confirmBtn).toBeHidden({ timeout: 10_000 });
});

test('PDF automated changelog filters out active revision snapshot and shows empty state when no other baseline exists', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'PDF settings guard; once is enough');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');

  // 1. Fresh pack with only 1 saved revision (Rev 1.0) and 0 submissions
  counter += 1;
  const code = `PDFB-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const created = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: `PDF Baseline Single ${counter}`,
      categoryId: 'training_apparel',
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const singlePack = ((await created.json()) as { project: TechPackProject }).project;

  await openPack(page, singlePack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');
  await page.getByRole('button', { name: 'Factory PDF' }).click();
  await page.getByRole('button', { name: 'Print settings', exact: true }).click();
  const settingsSheet = page.getByRole('dialog', { name: 'Print settings' });
  await expect(settingsSheet).toBeVisible();

  const changelogCard = settingsSheet.getByTestId('pdf-automated-changelog-card');
  await expect(changelogCard).toBeVisible({ timeout: 20_000 });

  // Switch Pack copy to export to Saved version (only Rev 1.0 exists)
  await settingsSheet.getByRole('button', { name: /Pack copy to export/i }).click();
  await page.getByRole('option', { name: /Saved version/i }).click();

  // Self-diff is excluded, leaving 0 alternate baselines
  await expect(changelogCard).toContainText('Save one more copy or send a round to add a change list.');
  await expect(changelogCard.getByRole('checkbox')).toHaveCount(0);
  await expect(changelogCard.getByRole('button', { name: /Compare against/i })).toHaveCount(0);

  // 2. Pack with two saved revisions (Rev 1.0 and Rev 2.0): exporting Rev 2.0 excludes Rev 2.0 from baselines
  const twoRevPack = await makePackWithSavedRevision(page);
  await openPack(page, twoRevPack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');
  await page.getByRole('button', { name: 'Factory PDF' }).click();
  await page.getByRole('button', { name: 'Print settings', exact: true }).click();
  await expect(settingsSheet).toBeVisible();

  await expect(changelogCard).toBeVisible({ timeout: 20_000 });
  await settingsSheet.getByRole('button', { name: /Pack copy to export/i }).click();
  await page.getByRole('option', { name: /Saved version/i }).click();

  await changelogCard.getByRole('checkbox', { name: /Include automated changelog/i }).check();
  await changelogCard.getByRole('button', { name: /Compare against/i }).click();
  const options = page.getByRole('option');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toHaveText('Rev 1.0');
});
