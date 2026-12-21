import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

// Minimal valid 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

let counter = 0;
async function makePack(page: Page) {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `SAFE-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Safety test hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

async function uploadFixtureAsset(page: Page, projectId: string, fileName: string) {
  const res = await page.request.post(`/api/v1/projects/${projectId}/assets`, {
    headers: devHeaders('customer_alpha'),
    data: {
      fileName,
      mimeType: 'image/png',
      contentBase64OrUtf8: TINY_PNG.toString('base64'),
      encoding: 'base64',
      assetCategory: 'technical_drawing',
      isSubmissionShared: true,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as { asset: { id: string; fileName: string } };
}

test('FilesSection requires confirmation, disables pending deletes, handles errors, and removes on confirm', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'runs once on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const { asset } = await uploadFixtureAsset(page, pack.id, 'front-spec.png');

  let deleteCalls = 0;
  let releaseDelete: () => void = () => {
    throw new Error('Expected an in-flight DELETE request.');
  };
  let shouldFailDelete = true;

  await page.route(`**/api/v1/projects/${pack.id}/assets/${asset.id}`, async (route) => {
    if (route.request().method() !== 'DELETE') {
      await route.continue();
      return;
    }
    deleteCalls += 1;
    if (deleteCalls === 1) {
      await new Promise<void>((resolve) => {
        releaseDelete = resolve;
      });
    }
    if (shouldFailDelete) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Storage service unavailable' }),
      });
    } else {
      await route.continue();
    }
  });

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Drawings');

  const filesSection = page.locator('section[aria-labelledby="drawings-files-title"]');
  await expect(filesSection).toContainText('front-spec.png');

  // 1. Clicking Remove opens confirmation dialog without calling delete API
  const removeBtn = filesSection.getByRole('button', { name: 'Remove front-spec.png' });
  await removeBtn.click();

  const dialog = page.getByRole('dialog', { name: 'Remove file permanently?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('front-spec.png');
  await expect(dialog).toContainText('cannot be undone');
  expect(deleteCalls).toBe(0);

  await page.screenshot({ path: '/tmp/confirm-delete-file-dialog.png' });

  // 2. Escape cancels and returns focus to the triggering Remove button
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(removeBtn).toBeFocused();
  expect(deleteCalls).toBe(0);
  await expect(filesSection).toContainText('front-spec.png');

  // 3. Confirming shows pending disabled state and a rejected delete shows role="alert" without removing row
  await removeBtn.click();
  await expect(dialog).toBeVisible();
  const confirmBtn = dialog.getByRole('button', { name: 'Remove permanently' });
  await confirmBtn.click();

  await expect(dialog.getByRole('button', { name: 'Removing…' })).toBeDisabled();
  expect(deleteCalls).toBe(1);

  releaseDelete();
  await expect(dialog).toBeHidden();
  await expect(filesSection.getByRole('alert')).toContainText('Storage service unavailable');
  await expect(filesSection).toContainText('front-spec.png');

  // 4. Confirming when API succeeds removes the file and announces status
  shouldFailDelete = false;
  await removeBtn.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Remove permanently' }).click();
  await expect(dialog.getByRole('button', { name: 'Removing…' })).toBeDisabled();
  releaseDelete();

  await expect(dialog).toBeHidden();
  await expect(filesSection.getByRole('status')).toContainText('Removed front-spec.png');
  await expect(filesSection).not.toContainText('PNG image');
});

test('PastImportsSheet requires confirmation before deleting saved mapping profiles and reports errors', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'runs once on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  const profileName = `Factory Spec Map ${Date.now().toString(36)}`;
  const createProfRes = await page.request.post('/api/v1/imports/mapping-profiles', {
    headers: devHeaders('customer_alpha'),
    data: {
      name: profileName,
      targetDomain: 'measurements_pom',
      config: {
        targetDomain: 'measurements_pom',
        headerRowIndex: 0,
        dataStartRowIndex: 1,
        columnRules: [{ sourceColIndex: 0, sourceHeader: 'POM Code', targetField: 'pom_code', confidence: 1 }],
      },
    },
  });
  expect(createProfRes.status(), await createProfRes.text()).toBe(201);
  const { profile } = (await createProfRes.json()) as { profile: { id: string; name: string } };

  let deleteCalls = 0;
  let shouldFailDelete = true;
  let releaseDelete: () => void = () => {
    throw new Error('Expected an in-flight DELETE request.');
  };

  await page.route(`**/api/v1/imports/mapping-profiles/${profile.id}`, async (route) => {
    if (route.request().method() !== 'DELETE') {
      await route.continue();
      return;
    }
    deleteCalls += 1;
    if (deleteCalls === 1) {
      await new Promise<void>((resolve) => {
        releaseDelete = resolve;
      });
    }
    if (shouldFailDelete) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Could not delete mapping profile' }),
      });
    } else {
      await route.continue();
    }
  });

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Past imports' }).click();

  const sheet = page.getByRole('dialog', { name: 'Past imports' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(profileName);

  // 1. Clicking Remove opens confirmation dialog without calling API
  const removeBtn = sheet.getByRole('button', { name: `Remove ${profileName}` });
  await removeBtn.click();

  const confirmDialog = page.getByRole('dialog', { name: 'Remove saved column match?' });
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog).toContainText(profileName);
  expect(deleteCalls).toBe(0);

  // 2. Rejected delete shows role="alert" and keeps profile
  await confirmDialog.getByRole('button', { name: 'Remove permanently' }).click();
  await expect(confirmDialog.getByRole('button', { name: 'Removing…' })).toBeDisabled();
  releaseDelete();

  await expect(confirmDialog).toBeHidden();
  await expect(sheet.getByRole('alert')).toContainText('Could not delete mapping profile');
  await expect(sheet).toContainText(profileName);

  // 3. Confirmed delete succeeds and removes profile
  shouldFailDelete = false;
  await removeBtn.click();
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole('button', { name: 'Remove permanently' }).click();
  releaseDelete();

  await expect(confirmDialog).toBeHidden();
  await expect(sheet.getByRole('status')).toContainText(`Removed saved column match "${profileName}"`);
  await expect(sheet.getByRole('button', { name: `Remove ${profileName}` })).toHaveCount(0);
});

test('DrawingsStep validates 25 MB underlay limit and displays inline upload error alert', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'runs once on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  let uploadCalls = 0;
  await page.route(`**/api/v1/projects/${pack.id}/assets`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    uploadCalls += 1;
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Underlay upload rejected by server' }),
    });
  });

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Drawings');

  const drawingsSection = page.locator('section[aria-labelledby="drawings-main-title"]');
  const underlayInput = drawingsSection.locator('input[type="file"]');

  // 1. Oversized (> 25 MB) file shows inline alert without calling upload API
  const oversized = Buffer.alloc(25 * 1024 * 1024 + 1024, 1);
  await underlayInput.setInputFiles({
    name: 'huge-sketch.png',
    mimeType: 'image/png',
    buffer: oversized,
  });
  await expect(drawingsSection.getByRole('alert')).toContainText('huge-sketch.png is larger than 25 MB');
  expect(uploadCalls).toBe(0);

  // 2. Failed upload API shows inline alert near drawing toolbar
  await underlayInput.setInputFiles({
    name: 'front-sketch.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  });
  await expect(drawingsSection.getByRole('alert')).toContainText('Underlay upload rejected by server');
  expect(uploadCalls).toBe(1);

  await page.screenshot({ path: '/tmp/drawings-underlay-error.png' });
});

test('MediaAttachmentStrip keeps succeeded files attached when a later file in the batch fails', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'runs once on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  let uploadIndex = 0;
  await page.route(`**/api/v1/projects/${pack.id}/assets`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    uploadIndex += 1;
    if (uploadIndex === 2) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Corrupt image payload' }),
      });
      return;
    }
    await route.continue();
  });

  await openPack(page, pack.id);
  await setView(page, 'simple');

  // Style step renders MediaAttachmentStrip
  const strip = page.getByTestId('media-attachment-strip').first();
  await expect(strip).toBeVisible();
  const fileInput = strip.locator('input[type="file"]');

  await fileInput.setInputFiles([
    { name: 'good-photo.png', mimeType: 'image/png', buffer: TINY_PNG },
    { name: 'broken-photo.png', mimeType: 'image/png', buffer: TINY_PNG },
  ]);

  // File 1 stays attached AND alert names file 2 with its error
  await expect(strip.locator('ul li')).toHaveCount(1);
  await expect(strip.getByRole('alert')).toContainText('broken-photo.png');
  await expect(strip.getByRole('alert')).toContainText('Corrupt image payload');

  await strip.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/media-strip-partial-error.png' });
});

test('ProjectWorkspace surfaces listProjectAssets failures in FilesSection with a working Retry button', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'runs once on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await uploadFixtureAsset(page, pack.id, 'factory-pack-sheet.png');

  let shouldFailList = true;
  let listAttempts = 0;
  await page.route(`**/api/v1/projects/${pack.id}/assets`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    listAttempts += 1;
    if (shouldFailList) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Database temporarily unavailable' }),
      });
      return;
    }
    await route.continue();
  });

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Drawings');

  const filesSection = page.locator('section[aria-labelledby="drawings-files-title"]');
  const filesAlert = filesSection.getByRole('alert').filter({ hasText: 'Database temporarily unavailable' });
  await expect(filesAlert).toBeVisible();
  await expect(filesSection).not.toContainText('No files attached yet');

  const retryBtn = filesSection.getByRole('button', { name: 'Retry' });
  await expect(retryBtn).toBeVisible();

  await filesSection.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/files-load-error-retry.png' });

  shouldFailList = false;
  await retryBtn.click();
  await expect(filesAlert).toHaveCount(0);
  await expect(filesSection).toContainText('factory-pack-sheet.png');
  expect(listAttempts).toBeGreaterThanOrEqual(2);
});
