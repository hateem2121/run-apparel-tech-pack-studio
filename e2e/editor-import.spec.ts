import { expect, type Page, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, must, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 10: Bring in a file (import) on StepFlow + Past imports under More.

const DIALOG = '[role="dialog"]';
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
      styleCode: `IMP-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Import hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

const readPack = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') })).json()) as {
      project: TechPackProject;
    }
  ).project;

async function openImport(page: Page) {
  await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
  await expect(page.getByRole('dialog', { name: 'Bring in a file' })).toBeVisible();
}

async function makeMeasurementXlsx(pomCode: string, pomName: string, unit: string, baseCode: string, value: number) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Measurements');
  sheet.addRow(['POM Code', 'Point of Measure', 'Unit', baseCode]);
  sheet.addRow([pomCode, pomName, unit, value]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('bring in a file meets the rules at six widths across all five steps', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(180_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const base = must(
    pack.sizeSystem.sizes.find((s) => s.isBaseSize),
    'base size',
  );
  const pom = pack.pointsOfMeasure[0];
  const csv = [`POM Code,Point of Measure,Unit,${base.code}`, `${pom.pomCode},${pom.name},${pom.unit},68.5`].join('\n');

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await openImport(page);

    const dialog = page.getByRole('dialog', { name: 'Bring in a file' });
    // Step 1: Choose a file
    expectCalm(await measureScreen(page, DIALOG), `import step 1 at ${width}px`);
    await dialog.getByTestId('import-file-input').setInputFiles({
      name: 'measure.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    await expect(dialog.getByText('measure.csv', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 2: Check what we read
    await expect(dialog.getByRole('heading', { name: 'Check what we read' })).toBeVisible();
    expectCalm(await measureScreen(page, DIALOG), `import step 2 at ${width}px`);
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 3: Match the columns
    await expect(dialog.getByRole('heading', { name: 'Match the columns' })).toBeVisible();
    expectCalm(await measureScreen(page, DIALOG), `import step 3 at ${width}px`);
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 4: Check the changes
    await expect(dialog.getByRole('heading', { name: 'Check the changes' })).toBeVisible();
    expectCalm(await measureScreen(page, DIALOG), `import step 4 at ${width}px`);
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 5: Bring them in
    await expect(dialog.getByRole('heading', { name: 'Bring them in' })).toBeVisible();
    expectCalm(await measureScreen(page, DIALOG), `import step 5 at ${width}px`);
  }
});

test('bring in a file is clean under axe in three looks', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await openImport(page);
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [DIALOG]), `import ${theme}`).toEqual([]);
  }
});

test('CSV and Excel (.xlsx) measurement files import and save through the API, refused file says why, and Past imports lists them', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const base = must(
    pack.sizeSystem.sizes.find((s) => s.isBaseSize),
    'base size',
  );
  const pom = pack.pointsOfMeasure[0];

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await openImport(page);
  const dialog = page.getByRole('dialog', { name: 'Bring in a file' });

  // 1. Refused empty file says why in plain words
  await dialog.getByTestId('import-file-input').setInputFiles({
    name: 'empty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(''),
  });
  await expect(dialog.getByRole('alert')).toContainText(/empty/i);

  // 2. CSV file imports and updates measurement via API
  const csv = [`POM Code,Point of Measure,Unit,${base.code}`, `${pom.pomCode},${pom.name},${pom.unit},69.5`].join('\n');
  await dialog.getByTestId('import-file-input').setInputFiles({
    name: 'sizes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await expect(dialog.getByText('sizes.csv', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Check the changes' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog.getByRole('checkbox', { name: /^I reviewed these rows/ }).check();
  await dialog.getByRole('button', { name: 'Bring them in', exact: true }).click();

  await expect
    .poll(
      async () => (await readPack(page, pack.id)).pointsOfMeasure.find((p) => p.id === pom.id)?.baseSizeValue.value,
      { timeout: 10_000 },
    )
    .toBe(69.5);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(dialog).toBeHidden();

  // 3. Excel (.xlsx) file imports and updates measurement via API
  const xlsxBuf = await makeMeasurementXlsx(pom.pomCode, pom.name, pom.unit, base.code, 73.25);
  await openImport(page);
  const dialog2 = page.getByRole('dialog', { name: 'Bring in a file' });
  await dialog2.getByTestId('import-file-input').setInputFiles({
    name: 'sizes.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsxBuf,
  });
  await expect(dialog2.getByText('sizes.xlsx', { exact: true })).toBeVisible();
  await dialog2.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog2.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog2.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog2.getByRole('heading', { name: 'Check the changes' })).toBeVisible();
  await dialog2.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog2.getByRole('checkbox', { name: /^I reviewed these rows/ }).check();
  await dialog2.getByRole('button', { name: 'Bring them in', exact: true }).click();

  await expect
    .poll(
      async () => (await readPack(page, pack.id)).pointsOfMeasure.find((p) => p.id === pom.id)?.baseSizeValue.value,
      { timeout: 10_000 },
    )
    .toBe(73.25);
  await dialog2.getByRole('button', { name: 'Done', exact: true }).click();

  // 4. Past imports under More lists both imports and offers Undo
  await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Past imports' }).click();
  const pastSheet = page.getByRole('dialog', { name: 'Past imports' });
  await expect(pastSheet).toBeVisible();
  await expect(pastSheet).toContainText('sizes.xlsx');
  await expect(pastSheet).toContainText('sizes.csv');
});
