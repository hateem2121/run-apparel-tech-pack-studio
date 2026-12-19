import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen } from './support/metrics.ts';
import { createLargePack, devHeaders, goToStep, must, openPack, signInAs } from './support/studio.ts';

// Plan 1, Task 7: the Simple view of the Measurements step. One measurement
// at a time, numbers you can see on a phone, and Back and Next.

async function openMeasurements(page: Page, projectId?: string) {
  await signInAs(page, 'customer_alpha');
  await openPack(page, projectId);
  await goToStep(page, 'Measurements (POM)');
  await page.getByTestId('measurement-step').waitFor();
}

const startingBox = (page: Page) => page.getByRole('textbox', { name: /^Starting size/ });
const allowedBox = (page: Page) => page.getByRole('textbox', { name: /^Allowed difference/ });

/** Renames the first measurement of a pack through the API, as customer_alpha. */
async function renameFirstMeasurement(page: Page, projectId: string, name: string) {
  const headers = devHeaders('customer_alpha');
  const { project } = (await (await page.request.get(`/api/v1/projects/${projectId}`, { headers })).json()) as {
    project: TechPackProject;
  };
  const [first, ...rest] = [...project.pointsOfMeasure].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const saved = await page.request.put(`/api/v1/projects/${projectId}`, {
    headers,
    data: {
      project: { ...project, pointsOfMeasure: [{ ...first, name }, ...rest] },
      expectedRevision: project.revisionNumber,
      expectedUpdatedAt: project.updatedAt,
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
}

for (const width of [390, 320]) {
  test(`the typed value stays visible at ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'Phone widths.');
    await page.setViewportSize({ width, height: 800 });
    await openMeasurements(page);
    await startingBox(page).fill('52.5');
    await startingBox(page).press('Tab');
    await expect(startingBox(page)).toHaveValue('52.5');
    const box = must(await startingBox(page).boundingBox(), 'startingBox boundingBox');
    expect(box.width).toBeGreaterThanOrEqual(72);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    expect(sideways).toBe(false);
  });
}

test('52,5 is accepted as 52.5', async ({ page }) => {
  await openMeasurements(page);
  await startingBox(page).fill('52,5');
  await startingBox(page).press('Tab');
  await expect(startingBox(page)).toHaveValue('52.5');
});

test('Next moves focus to the next measurement’s name', async ({ page }) => {
  await openMeasurements(page);
  const first = await page.getByTestId('measurement-step').getByRole('heading', { level: 3 }).innerText();
  await page.getByRole('button', { name: 'Next measurement →' }).click();
  const focused = page.locator(':focus');
  await expect(focused).toHaveJSProperty('tagName', 'H3');
  await expect(focused).not.toHaveText(first);
  await expect(page.getByText(/^Measurement 2 of \d+/)).toBeVisible();
  await page.getByRole('button', { name: '← Back' }).click();
  await expect(page.locator(':focus')).toHaveText(first);
});

test('save and reload keep 52.5 cm and ±1.0 cm', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Saves a pack; once is enough.');
  const id = await createLargePack(page, 3);
  await openMeasurements(page, id);
  await startingBox(page).fill('52.5');
  await startingBox(page).press('Tab');
  await allowedBox(page).fill('1.0');
  await allowedBox(page).press('Tab');
  // After an edit the button reads "Save Changes"; at rest it reads "Save".
  await page.getByRole('button', { name: /^Save( changes)?$/i }).click();
  await expect(page.getByText('Saved', { exact: true }).filter({ visible: true })).toHaveCount(1);

  await page.reload();
  await goToStep(page, 'Measurements (POM)');
  await expect(startingBox(page)).toHaveValue('52.5');
  await expect(allowedBox(page)).toHaveValue('1');
  await expect(page.getByTestId(/^start-.*-unit$/)).toHaveText('cm');

  const saved = (await (
    await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') })
  ).json()) as { project: TechPackProject };
  const row = [...saved.project.pointsOfMeasure].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0];
  expect(row.baseSizeValue.value).toBe(52.5);
  expect(row.baseSizeValue.origin).toBe('user_supplied');
  expect(row.toleranceMinus.value).toBe(-1);
  expect(row.tolerancePlus.value).toBe(1);
});

for (const width of [320, 640]) {
  test(`a long name with Arabic wraps without clipping at ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Saves a pack; widths are set here.');
    const id = await createLargePack(page, 2);
    const name =
      `Chest width measured 2 cm below the armhole, side to side — عرض الصدر من الإبط إلى الإبط ${'x'.repeat(40)}`.slice(
        0,
        120,
      );
    expect(name.length).toBe(120);
    await renameFirstMeasurement(page, id, name);
    await page.setViewportSize({ width, height: 900 });
    await openMeasurements(page, id);
    const heading = page.getByTestId('measurement-step').getByRole('heading', { level: 3 });
    await expect(heading).toHaveText(name);
    const clipped = await heading.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(clipped).toBe(false);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    expect(sideways).toBe(false);
    await expect(startingBox(page)).toBeInViewport({ ratio: 0 });
  });
}

test('built-in interactive measurement guide diagram is shown on every pack', async ({ page }) => {
  await openMeasurements(page);
  await expect(page.getByTestId('measurement-diagram-panel')).toBeVisible();
  await expect(
    page.getByTestId('measurement-diagram-panel').getByRole('group', { name: /Measurement guide/ }),
  ).toBeVisible();
});

test('a beginner’s first screen has 15 controls or fewer', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'A phone is the smallest first screen.');
  await openMeasurements(page);
  // Choosing the step scrolls down to it; the first screen is the top of the page.
  await page.evaluate(() => window.scrollTo(0, 0));
  const metrics = await measureScreen(page);
  testInfo.annotations.push({ type: 'controlsOnFirstScreen', description: String(metrics.controlsOnFirstScreen) });
  expect(metrics.controlsOnFirstScreen).toBeLessThanOrEqual(15);
});

test('the measurements step: axe finds nothing', async ({ page }) => {
  await openMeasurements(page);
  expect(await axeViolations(page)).toEqual([]);
});

test('Next and Back on a 210-measurement pack paint in under 100ms', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Timed at 1440px.');
  const id = await createLargePack(page, 210);
  await openMeasurements(page, id);
  const timings: number[] = [];
  for (const label of ['Next measurement →', 'Next measurement →', '← Back']) {
    timings.push(
      await page.evaluate(async (text) => {
        const button = [...document.querySelectorAll('button')].find((el) => el.textContent?.trim() === text);
        if (!button) throw new Error(`Button "${text}" not found`);
        const start = performance.now();
        button.click();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return performance.now() - start;
      }, label),
    );
  }
  testInfo.annotations.push({ type: 'paint ms', description: timings.map((ms) => ms.toFixed(1)).join(', ') });
  expect(Math.max(...timings)).toBeLessThan(100);
});

test('keyboard callout selection and single-pointer photo pinning work without a mouse drag', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'verifies full keyboard diagram + photo pinning workflow once');
  const id = await createLargePack(page, 3);
  await openMeasurements(page, id);

  const panel = page.getByTestId('measurement-diagram-panel');
  const diagram = panel.getByRole('group', { name: /Measurement guide/ });
  await expect(diagram).toBeVisible();

  // 1. Focus a second callout arrow, verify SVG focus ring, activate with Enter
  const callouts = diagram.locator('[data-diagram-callout]');
  const count = await callouts.count();
  expect(count).toBeGreaterThanOrEqual(2);
  const secondCallout = callouts.nth(1);
  const secondLabel = await secondCallout.getAttribute('aria-label');
  await secondCallout.focus();
  await expect(secondCallout.locator('[data-focus-ring="callout"]')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(secondCallout).toHaveAttribute('aria-pressed', 'true');
  expect(secondLabel).toBeTruthy();

  // 2. Upload a small PNG photo and verify Pin mode toggle exposes aria-pressed
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
    'base64',
  );
  await panel.locator('input[type="file"]').setInputFiles({
    name: 'garment-photo.png',
    mimeType: 'image/png',
    buffer: tinyPng,
  });

  const pinToggle = panel.getByRole('button', { name: /^(Pin|Click photo to place) POM_/ });
  await expect(pinToggle).toBeVisible();
  await expect(pinToggle).toHaveAttribute('aria-pressed', 'false');
  await pinToggle.click();
  await expect(pinToggle).toHaveAttribute('aria-pressed', 'true');

  // 3. Place photo pin via preset spot button, then via coordinate inputs
  await panel.getByRole('button', { name: 'Chest', exact: true }).click();
  await expect(pinToggle).toHaveAttribute('aria-pressed', 'false');

  await panel.getByText(/Place .* by spot or coordinates/).click();
  await panel.getByRole('textbox', { name: /^Pin X/ }).fill('180');
  await panel.getByRole('textbox', { name: /^Pin Y/ }).fill('210');
  await panel.getByRole('button', { name: /Place .* at coordinates/ }).click();

  // 4. Focus photo pin in SVG, verify focus ring and keyboard activation
  const photoPin = diagram.locator('[data-photo-pin]').first();
  await photoPin.focus();
  await expect(photoPin.locator('[data-focus-ring="photo-pin"]')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(photoPin).toHaveAttribute('aria-pressed', 'true');

  expect(await axeViolations(page, ['[data-testid="measurement-diagram-panel"]'])).toEqual([]);
});
