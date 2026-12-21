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

test('sample matrix uses semantic colgroup/col/td cells and photo Remove buttons are >= 44x44px with descriptive labels', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Semantic table and button target verification.');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');

  await page.getByRole('button', { name: 'Sample type' }).click();
  await page.getByRole('option', { name: 'Size set' }).click();
  await page.getByRole('button', { name: /Start round/ }).click();

  const matrix = page.getByTestId('sample-matrix-table');
  await expect(matrix).toBeVisible();

  const sizeCount = pack.sizeSystem.sizes.length;
  const structure = await matrix.evaluate((table) => {
    const headerRows = table.querySelectorAll('thead tr');
    const row1Ths = [...(headerRows[0]?.querySelectorAll('th') ?? [])];
    const row2Ths = [...(headerRows[1]?.querySelectorAll('th') ?? [])];
    const firstBodyRow = table.querySelector('tbody tr');
    const bodyTds = [...(firstBodyRow?.querySelectorAll('td') ?? [])];
    return {
      measurementScope: row1Ths[0]?.getAttribute('scope'),
      tolScope: row1Ths[1]?.getAttribute('scope'),
      sizeGroupHeaders: row1Ths.slice(2).map((th) => ({
        scope: th.getAttribute('scope'),
        colSpan: th.colSpan,
        text: th.textContent?.trim(),
      })),
      subHeaders: row2Ths.map((th) => ({
        scope: th.getAttribute('scope'),
        colSpan: th.colSpan,
        text: th.textContent?.trim(),
      })),
      bodyTdCount: bodyTds.length,
      bodyColSpanOver1: bodyTds.filter((td) => td.colSpan > 1).length,
    };
  });

  expect(structure.measurementScope).toBe('col');
  expect(structure.tolScope).toBe('col');
  expect(structure.sizeGroupHeaders).toHaveLength(sizeCount);
  for (const group of structure.sizeGroupHeaders) {
    expect(group.scope).toBe('colgroup');
    expect(group.colSpan).toBe(4);
  }
  expect(structure.subHeaders).toHaveLength(sizeCount * 4);
  for (const sub of structure.subHeaders) {
    expect(sub.scope).toBe('col');
    expect(sub.colSpan).toBe(1);
  }
  expect(structure.subHeaders.slice(0, 4).map((s) => s.text)).toEqual(['Spec', 'Measured', 'Status', 'New spec']);
  // 1 Tol. td + 4 tds per size
  expect(structure.bodyTdCount).toBe(1 + sizeCount * 4);
  expect(structure.bodyColSpanOver1).toBe(0);

  // Create a valid synthetic PNG via canvas for comment and round photo uploads.
  const pngBase64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 120;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('2d canvas context unavailable');
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, 160, 120);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(40, 20, 80, 80);
    return c.toDataURL('image/png').split(',')[1];
  });
  const pngBuffer = Buffer.from(pngBase64, 'base64');

  // 1. Comment photo Remove button in SampleRoundCard
  await page.getByRole('button', { name: 'Add fit comment' }).click();
  await page.getByLabel('Garment area').fill('Hemline');
  await page.getByLabel('What you see').fill('Hemline waves slightly.');
  await page.getByRole('button', { name: 'Add comment' }).click();

  const commentFileInput = page.locator('input[type="file"][accept="image/*"]').first();
  await commentFileInput.setInputFiles({ name: 'comment-photo.png', mimeType: 'image/png', buffer: pngBuffer });

  const commentRemoveBtn = page.getByRole('button', { name: 'Remove comment 1 (Hemline) photo 1' });
  await expect(commentRemoveBtn).toBeVisible({ timeout: 10_000 });
  await expect(commentRemoveBtn).toHaveAttribute('data-variant', 'link');
  const commentRemoveBox = must(await commentRemoveBtn.boundingBox(), 'comment photo remove button rect');
  expect(commentRemoveBox.width).toBeGreaterThanOrEqual(44);
  expect(commentRemoveBox.height).toBeGreaterThanOrEqual(44);
  await commentRemoveBtn.click();
  await expect(commentRemoveBtn).toHaveCount(0);

  // 2. Round photo Remove button in RoundDetailsSheet
  await page.getByRole('button', { name: /Details/i }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  const roundFileInput = sheet.locator('input[type="file"][accept="image/*"]').first();
  await roundFileInput.setInputFiles({ name: 'round-photo.png', mimeType: 'image/png', buffer: pngBuffer });

  const roundRemoveBtn = sheet.getByRole('button', { name: 'Remove Round 1 photo 1' });
  await expect(roundRemoveBtn).toBeVisible({ timeout: 10_000 });
  await expect(roundRemoveBtn).toHaveAttribute('data-variant', 'link');
  const roundRemoveBox = must(await roundRemoveBtn.boundingBox(), 'round photo remove button rect');
  expect(roundRemoveBox.width).toBeGreaterThanOrEqual(44);
  expect(roundRemoveBox.height).toBeGreaterThanOrEqual(44);

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/round-details-photo-remove.png', fullPage: false });
  }

  await roundRemoveBtn.click();
  await expect(roundRemoveBtn).toHaveCount(0);
});

test('PhotoMarkupDialog supports keyboard placement, arrow-key nudging, single-pointer coordinates, aria-pressed, and 24px+ hit targets', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Keyboard and single-pointer photo markup check once on desktop.');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');
  await page.getByRole('button', { name: /Start round/ }).click();

  // Add a fit comment and upload a synthetic fit photo
  await page.getByRole('button', { name: 'Add fit comment' }).click();
  await page.getByLabel('Garment area').fill('Hem & Cuff');
  await page.getByLabel('What you see').fill('Hem flares out slightly on the left side.');
  await page.getByLabel('Change to make').fill('Taper side seam by 0.5 cm.');
  await page.getByRole('button', { name: 'Add comment' }).click();

  const pngBase64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('2d canvas context unavailable');
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = '#475569';
    ctx.fillRect(180, 80, 280, 320);
    return c.toDataURL('image/png').split(',')[1];
  });

  await page
    .locator('input[type="file"][accept="image/*"]')
    .first()
    .setInputFiles({
      name: 'fit-keyboard.png',
      mimeType: 'image/png',
      buffer: Buffer.from(pngBase64, 'base64'),
    });

  const thumbBtn = page.locator('button[aria-label*="Markup comment photo"]').first();
  await expect(thumbBtn).toBeVisible({ timeout: 10_000 });
  await thumbBtn.click();

  const dialog = page.getByTestId('photo-markup-dialog');
  const liveRegion = page.getByTestId('photo-markup-live-region');
  const reticle = page.getByTestId('photo-markup-reticle');
  await expect(dialog).toBeVisible();
  await expect(reticle).toBeVisible();

  // Move reticle with Arrow keys + Shift fine step and place Pin #1 with Enter
  await reticle.focus();
  await expect(reticle).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowRight');
  expect(Number(await reticle.getAttribute('data-reticle-x'))).toBe(52.5);
  expect(Number(await reticle.getAttribute('data-reticle-y'))).toBe(48);
  await expect(liveRegion).toContainText('52.5%, 48%');

  await page.keyboard.press('Enter');
  const pin1 = page.getByTestId('markup-pin-1');
  await expect(pin1).toBeVisible();
  await expect(liveRegion).toContainText('Placed Pin 1');
  await expect(page.getByTestId('callout-select-1')).toHaveAttribute('aria-pressed', 'true');

  // Switch to Arrow tool, move reticle, and place Arrow #2 with Space
  await page.getByTestId('markup-tool-arrow').click();
  await reticle.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');

  const arrowTail2 = page.getByTestId('markup-arrow-tail-2');
  const arrowTip2 = page.getByTestId('markup-arrow-tip-2');
  await expect(arrowTail2).toBeVisible();
  await expect(arrowTip2).toBeVisible();
  await expect(liveRegion).toContainText('Placed Arrow 2');
  await expect(page.getByTestId('callout-select-2')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('callout-select-1')).toHaveAttribute('aria-pressed', 'false');

  // Verify >= 24x24 CSS px hit targets on pin, arrow tail, and arrow tip
  for (const [label, loc] of [
    ['pin 1', pin1],
    ['arrow 2 tail', arrowTail2],
    ['arrow 2 tip', arrowTip2],
  ] as const) {
    const box = must(await loc.boundingBox(), `${label} boundingBox`);
    expect(box.width, `${label} width`).toBeGreaterThanOrEqual(24);
    expect(box.height, `${label} height`).toBeGreaterThanOrEqual(24);
  }

  // Focus Pin #1, verify explicit focus ring, nudge with ArrowRight + Shift+ArrowDown
  await pin1.focus();
  await expect(pin1).toBeFocused();
  await expect(pin1.locator('[data-focus-ring="pin"]')).toBeVisible();
  const pinLabelBefore = await pin1.getAttribute('aria-label');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(liveRegion).toContainText('Moved Pin 1');
  expect(await pin1.getAttribute('aria-label')).not.toBe(pinLabelBefore);

  await page.screenshot({ path: '/tmp/photo-markup-keyboard-focus.png', fullPage: false });

  // Cycle roving focus with PageDown to Arrow #2 tail and Arrow #2 tip, then nudge tip
  await page.keyboard.press('PageDown');
  await expect(arrowTail2).toBeFocused();
  await expect(arrowTail2.locator('[data-focus-ring="arrow-tail"]')).toBeVisible();

  await page.keyboard.press('PageDown');
  await expect(arrowTip2).toBeFocused();
  await expect(arrowTip2.locator('[data-focus-ring="arrow-tip"]')).toBeVisible();
  const tipLabelBefore = await arrowTip2.getAttribute('aria-label');
  await page.keyboard.press('ArrowRight');
  await expect(liveRegion).toContainText('Moved Arrow 2 tip');
  expect(await arrowTip2.getAttribute('aria-label')).not.toBe(tipLabelBefore);

  // Single-pointer coordinate editing in the legend for Arrow #2 (tail + tip)
  const tailXInput = page.getByLabel('Callout 2 tail X percent');
  const tipXInput = page.getByLabel('Callout 2 tip X percent');
  const tipYInput = page.getByLabel('Callout 2 tip Y percent');
  await expect(tailXInput).toBeVisible();
  await expect(tipXInput).toBeVisible();
  const tipXBox = must(await tipXInput.boundingBox(), 'tip X input boundingBox');
  expect(tipXBox.height).toBeGreaterThanOrEqual(24);

  await tailXInput.fill('30');
  await tipXInput.fill('75');
  await tipYInput.fill('65');
  await expect(arrowTail2).toHaveAttribute('aria-label', /30%,/);
  await expect(arrowTip2).toHaveAttribute('aria-label', /75%, 65%/);

  await page.screenshot({ path: '/tmp/photo-markup-single-pointer-coords.png', fullPage: false });

  // Select Pin #1 via legend button (aria-pressed toggles) and edit its X/Y coordinates
  await page.getByTestId('callout-select-1').click();
  await expect(page.getByTestId('callout-select-1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('callout-select-2')).toHaveAttribute('aria-pressed', 'false');
  await page.getByLabel('Callout 1 X percent').fill('25');
  await page.getByLabel('Callout 1 Y percent').fill('40');
  await expect(pin1).toHaveAttribute('aria-label', /25%, 40%/);

  // Zero axe violations inside the open PhotoMarkupDialog
  expect(await axeViolations(page, ['[data-testid="photo-markup-dialog"]'])).toEqual([]);

  // Delete focused handles via Delete key and confirm focus moves to next handle, then back to reticle
  await arrowTail2.focus();
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('markup-arrow-2')).toBeHidden();
  await expect(liveRegion).toContainText('Deleted Arrow 2');
  await expect(pin1).toBeFocused();

  await page.keyboard.press('Delete');
  await expect(page.getByTestId('markup-pin-1')).toBeHidden();
  await expect(liveRegion).toContainText('Deleted Pin 1');
  await expect(reticle).toBeFocused();
});
