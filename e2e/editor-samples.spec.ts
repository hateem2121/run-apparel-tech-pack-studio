import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, must, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 9: step 7, Samples and fit, factory comments and 3D.

const PANEL = '[data-testid="step-panel"]';
const FRAME = '[data-testid="editor-frame"]';
const WIDTHS = [320, 390, 640, 768, 1280, 1440];

function expectCalm(m: ScreenMetrics, label: string) {
  expect.soft(m.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(m.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(m.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(m.borderColours, `${label}: line colours`).toBeLessThanOrEqual(3);
  expect.soft(m.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(m.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(m.pctUppercaseText, `${label}: text in capitals`).toBeLessThanOrEqual(10);
  expect.soft(m.sideways, `${label}: page scrolls sideways`).toBe(false);
}

let counter = 0;
async function makePack(page: Page) {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `SMP-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Samples hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const created = ((await res.json()) as { project: TechPackProject }).project;
  // Give the first measurement a spec value & tolerance and mark submitted so Step 7 (Samples) is unlocked per A5.
  const updated: TechPackProject = {
    ...created,
    lifecycleState: 'submitted',
    pointsOfMeasure: created.pointsOfMeasure.map((pom, idx) =>
      idx === 0
        ? {
            ...pom,
            baseSizeValue: { ...pom.baseSizeValue, value: 52 },
            toleranceMinus: { ...pom.toleranceMinus, value: 0.5 },
            tolerancePlus: { ...pom.tolerancePlus, value: 0.5 },
          }
        : pom,
    ),
  };
  const put = await page.request.put(`/api/v1/projects/${created.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: updated, expectedUpdatedAt: created.updatedAt },
  });
  expect(put.status(), await put.text()).toBe(200);
  // Submit once so Step 7 (Samples and fit) is unlocked per A5.
  const sub = await page.request.post(`/api/v1/projects/${created.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: { customerNotes: 'Sample round setup', confirmedByUser: true, includeSubmissionPdf: false },
  });
  expect(sub.status(), await sub.text()).toBe(201);
  return readPack(page, created.id);
}

const readPack = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') })).json()) as {
      project: TechPackProject;
    }
  ).project;

test('step 7 meets the rules at six widths', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, 'Samples and fit');
    expectCalm(await measureScreen(page, PANEL), `step 7 at ${width}px`);
    if (width <= 390) {
      const frame = await measureScreen(page, FRAME);
      expect
        .soft(frame.controlsOnFirstScreen, `step 7 at ${width}px: controls on a phone's first screen`)
        .toBeLessThanOrEqual(15);
    }
  }
});

test('step 7 is clean under axe in three looks (with a sample round open)', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');
  await page.getByRole('button', { name: /Start round/ }).click();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `step 7 ${theme}`).toEqual([]);
  }
});

test('number boxes are 72px+ wide, out-of-range values are said in words, and Apply agreed changes shows a preview Dialog', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');

  await page.getByRole('button', { name: /Start round/ }).click();
  const measuredBox = page.getByLabel(/^Measured /).first();
  await expect(measuredBox).toBeVisible();
  const boxRect = must(await measuredBox.boundingBox(), 'measured number box rect');
  expect(boxRect.width, 'measured number box width').toBeGreaterThanOrEqual(72);

  // Enter a value above spec (52 +/- 0.5): must say out-of-range in words, not colour only.
  await measuredBox.fill('55');
  await expect(page.getByText(/Over allowed difference/i)).toBeVisible();

  // Propose a new spec value and set decision to Approved with changes so Apply agreed changes opens a Dialog.
  const newSpecBox = page.getByLabel(/^New spec for /).first();
  const newSpecRect = must(await newSpecBox.boundingBox(), 'new spec number box rect');
  expect(newSpecRect.width, 'new spec number box width').toBeGreaterThanOrEqual(72);
  await newSpecBox.fill('53.5');

  await page.getByRole('button', { name: 'Decision' }).click();
  await page.getByRole('option', { name: 'Approved with changes' }).click();

  await page.getByRole('button', { name: /Apply agreed changes/ }).click();
  const dialog = page.getByRole('dialog', { name: /Apply agreed changes/i });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('53.5');
  await dialog.getByRole('button', { name: 'Apply changes' }).click();
  await expect(dialog).toBeHidden();

  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await readPack(page, pack.id)).pointsOfMeasure[0].baseSizeValue.value).toBe(53.5);
});

test('multi-size size_set matrix supports TSV clipboard paste and SVG photo markup persists after reload', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop matrix and photo markup check');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');

  // Switch Sample type to Size set — defaults to all pack sizes.
  await page.getByRole('button', { name: 'Sample type' }).click();
  await page.getByRole('option', { name: 'Size set' }).click();
  await expect(page.getByTestId('size-set-selector')).toBeVisible();
  await page.getByRole('button', { name: /Start round/ }).click();

  // Matrix table appears with all sizes.
  const matrix = page.getByTestId('sample-matrix-table');
  await expect(matrix).toBeVisible();

  const firstPomCode = pack.pointsOfMeasure[0].pomCode;
  const sizeCodes = pack.sizeSystem.sizes.map((s) => s.code);
  const firstMeasured = page.getByTestId(`matrix-measured-${firstPomCode}-${sizeCodes[0]}`);
  await expect(firstMeasured).toBeVisible();

  // Paste a 4-column TSV row from Excel/Google Sheets into the first Measured cell.
  const pastedRow = ['50.2', '53.2', '54.0', '56.1'].slice(0, sizeCodes.length).join('\t');
  await firstMeasured.evaluate((el, text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', `${text}\r\n`);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, pastedRow);

  await expect(page.getByTestId('sample-paste-feedback')).toContainText(/Pasted \d+ measured/);
  if (sizeCodes.length >= 2) {
    await expect(page.getByTestId(`matrix-measured-${firstPomCode}-${sizeCodes[1]}`)).toHaveValue('53.2');
  }
  await expect(matrix).toContainText(/OVER|UNDER/);

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await matrix.scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/samples-matrix-tsv.png', fullPage: false });
  }

  // Add a fit comment, upload a synthetic fit photo, and place a numbered pin and arrow.
  await page.getByRole('button', { name: 'Add fit comment' }).click();
  await page.getByLabel('Garment area').fill('Collar & Sleeve');
  await page.getByLabel('What you see').fill('Collar gaping at center back and sleeve twists forward.');
  await page.getByLabel('Change to make').fill('Tighten neckline 0.8 cm and rotate sleeve pitch.');
  await page.getByRole('button', { name: 'Add comment' }).click();

  const pngBase64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('2d canvas context unavailable');
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = '#334155';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(250, 90);
    ctx.lineTo(390, 90);
    ctx.lineTo(490, 170);
    ctx.lineTo(455, 210);
    ctx.lineTo(410, 175);
    ctx.lineTo(410, 400);
    ctx.lineTo(230, 400);
    ctx.lineTo(230, 175);
    ctx.lineTo(185, 210);
    ctx.lineTo(150, 170);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(320, 95, 36, 0, Math.PI);
    ctx.fill();
    ctx.stroke();
    return c.toDataURL('image/png').split(',')[1];
  });

  const fileInput = page.locator('input[type="file"][accept="image/*"]').first();
  await fileInput.setInputFiles({
    name: 'fit-sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(pngBase64, 'base64'),
  });

  const thumbBtn = page.locator('button[aria-label*="Markup comment photo"]').first();
  await expect(thumbBtn).toBeVisible({ timeout: 10_000 });
  await thumbBtn.click();

  const svg = page.getByTestId('photo-markup-svg');
  await expect(svg).toBeVisible();
  const box = must(await svg.boundingBox(), 'photo markup svg bounding box');

  // Place Pin #1 on collar
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.24);
  await page.getByLabel('Callout 1 note').fill('Collar gaping 0.8 cm');

  // Switch to Arrow tool and draw Arrow #2 on sleeve
  await page.getByTestId('markup-tool-arrow').click();
  await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * 0.36);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.48, { steps: 5 });
  await page.mouse.up();
  await page.getByLabel('Callout 2 note').fill('Rotate sleeve pitch forward');

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/photo-markup-dialog.png', fullPage: false });
  }

  await page.getByRole('button', { name: 'Save markup' }).click();
  await expect(page.locator('[data-testid^="comment-photo-badge-"]').first()).toHaveText('2');

  // Save pack, reload, and verify annotations persisted in the same positions.
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(async () => {
      const saved = await readPack(page, pack.id);
      const comment = saved.sampleRounds?.[0]?.comments?.[0];
      const assetId = comment?.photoAssetIds?.[0];
      return assetId ? (comment?.photoAnnotations?.[assetId]?.length ?? 0) : 0;
    })
    .toBe(2);

  await page.reload();
  await goToStep(page, 'Samples and fit');
  await expect(page.locator('[data-testid^="comment-photo-badge-"]').first()).toHaveText('2');
  await page.locator('button[aria-label*="Markup comment photo"]').first().click();
  await expect(page.getByTestId('markup-pin-1')).toBeVisible();
  await expect(page.getByTestId('markup-arrow-2')).toBeVisible();
  await expect(page.getByLabel('Callout 1 note')).toHaveValue('Collar gaping 0.8 cm');
  await expect(page.getByLabel('Callout 2 note')).toHaveValue('Rotate sleeve pitch forward');
});

test('at 390x844 sample matrix clamps sticky Measurement column to <=136px and exposes adjacent Tol. and Size inputs', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone 390x844 sample matrix sticky column check.');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');

  await page.getByRole('button', { name: 'Sample type' }).click();
  await page.getByRole('option', { name: 'Size set' }).click();
  await expect(page.getByTestId('size-set-selector')).toBeVisible();
  await page.getByRole('button', { name: /Start round/ }).click();

  const matrix = page.getByTestId('sample-matrix-table');
  await expect(matrix).toBeVisible();
  await matrix.scrollIntoViewIfNeeded();

  const metrics = await matrix.evaluate((tableEl) => {
    const scroller = tableEl.parentElement;
    const header = tableEl.querySelector('thead th:first-child') as HTMLElement | null;
    const tolHeader = tableEl.querySelector('thead th:nth-child(2)') as HTMLElement | null;
    const bodySticky = tableEl.querySelector('tbody tr:first-child th[scope="row"]') as HTMLElement | null;
    const firstInput = tableEl.querySelector('tbody tr:first-child input') as HTMLElement | null;
    if (!scroller || !header || !tolHeader || !bodySticky || !firstInput) {
      throw new Error('Expected sample matrix sticky header, Tol. header, body header, and input');
    }
    const scrollerRect = scroller.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const tolRect = tolHeader.getBoundingClientRect();
    const bodyRect = bodySticky.getBoundingClientRect();
    const inputRect = firstInput.getBoundingClientRect();
    return {
      scrollerWidth: scrollerRect.width,
      headerWidth: headerRect.width,
      bodyWidth: bodyRect.width,
      tolLeft: tolRect.left,
      tolRight: tolRect.right,
      stickyRight: bodyRect.right,
      scrollerRight: scrollerRect.right,
      inputLeft: inputRect.left,
      titleAttr: bodySticky.getAttribute('title'),
      scrollPaddingStart: parseFloat(getComputedStyle(scroller).scrollPaddingInlineStart),
    };
  });

  expect(metrics.headerWidth).toBeLessThanOrEqual(136.5);
  expect(metrics.bodyWidth).toBeLessThanOrEqual(136.5);
  expect(metrics.tolLeft).toBeGreaterThanOrEqual(metrics.stickyRight - 1);
  expect(metrics.tolRight).toBeLessThanOrEqual(metrics.scrollerRight + 1);
  expect(metrics.inputLeft).toBeGreaterThanOrEqual(metrics.stickyRight - 1);
  expect(metrics.titleAttr).toBeTruthy();
  expect(metrics.scrollPaddingStart).toBeCloseTo(136, 0);

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/sample-matrix-mobile-390.png', fullPage: false });
  }
});
