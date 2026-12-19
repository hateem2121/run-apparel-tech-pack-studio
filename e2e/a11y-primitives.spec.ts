import { expect, test, type Locator, type Page } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

let counter = 0;
async function makePack(page: Page) {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `A11Y-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `A11y primitives hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

async function focusViaKeyboard(page: Page, target: Locator) {
  // Trigger keyboard modality first so :focus-visible and React Aria data-focus-visible activate.
  await page.keyboard.press('Tab');
  await target.focus();
}

test('MaterialsStep tabs support arrow keys, Home/End, roving tabindex, and tabpanel association', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keyboard interaction verified on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Materials (BOM) and colours');

  const fabricsTab = page.getByTestId('step3-tab-fabrics');
  const trimsTab = page.getByTestId('step3-tab-trims');
  const coloursTab = page.getByTestId('step3-tab-colours');

  await expect(fabricsTab).toHaveAttribute('role', 'tab');
  await expect(fabricsTab).toHaveAttribute('aria-selected', 'true');
  await expect(fabricsTab).toHaveAttribute('tabindex', '0');
  await expect(trimsTab).toHaveAttribute('tabindex', '-1');
  await expect(coloursTab).toHaveAttribute('tabindex', '-1');

  const controlsId = await fabricsTab.getAttribute('aria-controls');
  expect(controlsId).toBeTruthy();
  await expect(page.locator(`[id="${controlsId}"]`)).toHaveAttribute('role', 'tabpanel');

  await focusViaKeyboard(page, fabricsTab);
  await expect(fabricsTab).toBeFocused();

  // ArrowRight -> Trims
  await page.keyboard.press('ArrowRight');
  await expect(trimsTab).toBeFocused();
  await expect(trimsTab).toHaveAttribute('aria-selected', 'true');
  await expect(trimsTab).toHaveAttribute('tabindex', '0');
  await expect(fabricsTab).toHaveAttribute('tabindex', '-1');
  await expect(page.getByRole('tabpanel', { name: /Trims & Hardware/i })).toContainText('Trims & Hardware');

  // Capture screenshot showing visible focus ring on active tab
  await page.screenshot({ path: '/tmp/a11y-materials-tabs.png' });

  // End -> Colours
  await page.keyboard.press('End');
  await expect(coloursTab).toBeFocused();
  await expect(coloursTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: /Colours & Orders/i })).toContainText('Colours');

  // Home -> Fabrics
  await page.keyboard.press('Home');
  await expect(fabricsTab).toBeFocused();
  await expect(fabricsTab).toHaveAttribute('aria-selected', 'true');

  // ArrowLeft -> wraps to Colours
  await page.keyboard.press('ArrowLeft');
  await expect(coloursTab).toBeFocused();
  await expect(coloursTab).toHaveAttribute('aria-selected', 'true');
});

test('DrawingCanvas ScrollableRegion omits tabIndex at 100% and pans with arrow keys at 200%', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keyboard zoom panning verified on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Drawings');

  const viewport = page.getByRole('region', { name: /drawing viewport/i });
  await expect(viewport).toBeVisible();

  // At 100% zoom with no overflow, tabIndex is omitted
  await expect(viewport).not.toHaveAttribute('tabindex', '0');

  // Zoom to 200% (4 increments of 25%)
  for (let i = 0; i < 4; i += 1) {
    await page.getByRole('button', { name: 'Drawing tools', exact: true }).click();
    await page.getByRole('menuitem', { name: /Zoom in/i }).click();
  }

  await expect(viewport).toHaveAttribute('tabindex', '0');
  await focusViaKeyboard(page, viewport);
  await expect(viewport).toBeFocused();

  const outline = await viewport.evaluate(el => {
    const cs = getComputedStyle(el);
    return { width: cs.outlineWidth, style: cs.outlineStyle };
  });
  expect(outline.width).toBe('3px');
  expect(outline.style).toBe('solid');

  const beforeScroll = await viewport.evaluate(el => el.scrollLeft);
  await page.keyboard.press('ArrowRight');
  const afterRight = await viewport.evaluate(el => el.scrollLeft);
  expect(afterRight).toBeGreaterThan(beforeScroll);

  await page.screenshot({ path: '/tmp/a11y-drawing-zoom-focus.png' });

  await page.keyboard.press('ArrowLeft');
  const afterLeft = await viewport.evaluate(el => el.scrollLeft);
  expect(afterLeft).toBeLessThan(afterRight);

  // Reset zoom to 100% -> tabIndex removed again
  await page.getByRole('button', { name: 'Drawing tools', exact: true }).click();
  await page.getByRole('menuitem', { name: /Fit drawing/i }).click();
  await expect(viewport).not.toHaveAttribute('tabindex', '0');
});

test('FactoryPdfStudio ScrollableRegion omits tabIndex at 100% and pans with arrow keys at 150%', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'PDF zoom verified on desktop');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');

  await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Factory PDF' }).click();
  await expect(page.getByTestId('pdf-publishing-studio')).toBeVisible();
  const canvas = page.getByTestId('pdf-preview-canvas');
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Number(await canvas.getAttribute('data-pdfjs-pages'))).toBeGreaterThan(0);

  const viewport = page.getByRole('region', { name: /PDF page 1 preview viewport/i });
  await expect(viewport).toBeVisible();
  await expect(viewport).not.toHaveAttribute('tabindex', '0');

  // Switch Zoom to 150%
  await page.getByRole('button', { name: /Zoom/i }).click();
  await page.getByRole('option', { name: '150%', exact: true }).click();

  await expect(viewport).toHaveAttribute('tabindex', '0', { timeout: 10_000 });
  await focusViaKeyboard(page, viewport);
  await expect(viewport).toBeFocused();

  const outline = await viewport.evaluate(el => {
    const cs = getComputedStyle(el);
    return { width: cs.outlineWidth, style: cs.outlineStyle };
  });
  expect(outline.width).toBe('3px');
  expect(outline.style).toBe('solid');

  const beforeScroll = await viewport.evaluate(el => el.scrollLeft);
  await page.keyboard.press('ArrowRight');
  const afterRight = await viewport.evaluate(el => el.scrollLeft);
  expect(afterRight).toBeGreaterThan(beforeScroll);

  await page.screenshot({ path: '/tmp/a11y-pdf-zoom-focus.png' });
});

test('FileUploadButton renders visible focus outline and opens file dialog in ColourSheet, MaterialComplianceSheet, and FilesSection', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keyboard focus verified on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');

  // 1. ColourSheet
  await goToStep(page, 'Materials (BOM) and colours');
  await page.getByTestId('step3-tab-colours').click();
  await page.getByTestId('btn-add-colour').click();
  const colourSheet = page.getByRole('dialog');
  await expect(colourSheet).toBeVisible();
  await colourSheet.getByText(/Lab dips & colour tolerances/i).click();
  await colourSheet.getByRole('button', { name: 'New lab-dip round' }).click();

  const colourAttachBtn = colourSheet.getByRole('button', { name: 'Attach file' });
  await expect(colourAttachBtn).toBeVisible();
  await focusViaKeyboard(page, colourAttachBtn);
  await expect(colourAttachBtn).toBeFocused();

  const colourOutline = await colourAttachBtn.evaluate(el => {
    const cs = getComputedStyle(el);
    return { width: cs.outlineWidth, style: cs.outlineStyle };
  });
  expect(colourOutline.width).toBe('3px');
  expect(colourOutline.style).toBe('solid');

  await page.screenshot({ path: '/tmp/a11y-colour-attach-focus.png' });

  const [colourChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.keyboard.press('Enter'),
  ]);
  expect(colourChooser).toBeTruthy();

  // Verify accept attribute on sibling hidden file input
  const colourInputAccept = await colourAttachBtn.evaluate(el => {
    const input = el.previousElementSibling as HTMLInputElement | null;
    return input?.getAttribute('accept');
  });
  expect(colourInputAccept).toBe('.cxf,.qtx,image/*,application/pdf');
  await colourSheet.getByRole('button', { name: 'Done' }).click();

  // 2. MaterialComplianceSheet
  await goToStep(page, 'Markets and rules');
  await page.getByRole('checkbox', { name: 'European Union' }).check();
  await page.getByText(/Detailed market & compliance records/i).click();
  const editComplianceBtn = page.getByRole('button', { name: 'Edit records' }).first();
  await editComplianceBtn.click();
  const complianceSheet = page.getByRole('dialog');
  await expect(complianceSheet).toBeVisible();
  await complianceSheet.getByRole('button', { name: /Add certificate/i }).click();

  const complianceAttachBtn = complianceSheet.getByRole('button', { name: 'Attach file' });
  await expect(complianceAttachBtn).toBeVisible();
  await focusViaKeyboard(page, complianceAttachBtn);
  await expect(complianceAttachBtn).toBeFocused();

  const complianceOutline = await complianceAttachBtn.evaluate(el => {
    const cs = getComputedStyle(el);
    return { width: cs.outlineWidth, style: cs.outlineStyle };
  });
  expect(complianceOutline.width).toBe('3px');
  expect(complianceOutline.style).toBe('solid');

  const [complianceChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.keyboard.press('Enter'),
  ]);
  expect(complianceChooser).toBeTruthy();
  const complianceInputAccept = await complianceAttachBtn.evaluate(el => {
    const input = el.previousElementSibling as HTMLInputElement | null;
    return input?.getAttribute('accept');
  });
  expect(complianceInputAccept).toBe('application/pdf,image/png,image/jpeg');
  await complianceSheet.getByRole('button', { name: 'Done' }).click();

  // 3. FilesSection
  await goToStep(page, 'Drawings');
  const uploadFileBtn = page.getByRole('button', { name: 'Choose a file' });
  await expect(uploadFileBtn).toBeVisible();
  await focusViaKeyboard(page, uploadFileBtn);
  await expect(uploadFileBtn).toBeFocused();

  const filesOutline = await uploadFileBtn.evaluate(el => {
    const cs = getComputedStyle(el);
    return { width: cs.outlineWidth, style: cs.outlineStyle };
  });
  expect(filesOutline.width).toBe('3px');
  expect(filesOutline.style).toBe('solid');

  const [filesChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.keyboard.press('Space'),
  ]);
  expect(filesChooser).toBeTruthy();
});
