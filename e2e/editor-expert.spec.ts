import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { STEPS } from '../src/ui/copy/terms.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 12: Expert view grouped under the seven steps, and every tool
// from the retired "All settings" measurement table reachable inside MeasurementTable.

const PANEL = '[data-testid="step-panel"]';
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
      styleCode: `EXP-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Expert hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const created = ((await res.json()) as { project: TechPackProject }).project;
  // Give the first row a starting value and link a drawing pin so pins & bulk check can be verified.
  const updated: TechPackProject = {
    ...created,
    pointsOfMeasure: created.pointsOfMeasure.map((p, idx) =>
      idx === 0
        ? {
            ...p,
            baseSizeValue: { ...p.baseSizeValue, value: 54, origin: 'user_supplied' },
            linkedDrawingAnnotationIds: ['ann_expert_pin_1'],
          }
        : p,
    ),
  };
  const put = await page.request.put(`/api/v1/projects/${created.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: updated, expectedUpdatedAt: created.updatedAt },
  });
  expect(put.status(), await put.text()).toBe(200);
  return ((await put.json()) as { project: TechPackProject }).project;
}

const readPack = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') })).json()) as {
      project: TechPackProject;
    }
  ).project;

async function save(page: Page) {
  await page
    .getByTestId('editor-bar')
    .getByRole('button', { name: /^Save$|^Try saving again$/ })
    .click();
  await expect(page.getByTestId('editor-bar').getByText('Saved', { exact: true })).toBeVisible();
}

test('Unified editor shows the six pre-submission STEPS names in order on the real screen', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'side list is shown on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);

  const visibleSteps = STEPS.filter((s) => s.key !== 'samples');
  const tabs = page.getByRole('tablist', { name: 'Steps' }).getByRole('tab');
  await expect(tabs).toHaveCount(visibleSteps.length);
  for (let i = 0; i < visibleSteps.length; i += 1) {
    await expect(tabs.nth(i)).toContainText(visibleSteps[i].name);
  }
  await expect(page.getByTestId('editor-steps').getByRole('button', { name: /Check and send/ })).toBeVisible();
});

test('Expert measurements table meets the rules at six widths and is clean under axe in three looks', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await goToStep(page, 'Measurements (POM)');
    await setView(page, 'expert');
    await expect(page.getByTestId('measurement-table')).toBeVisible();
    expectCalm(await measureScreen(page, PANEL), `expert measurements at ${width}px`);
  }

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `expert measurements ${theme}`).toEqual([]);
  }
});

test('every tool from All settings works inside the Expert measurement table and saves', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const firstPom = pack.pointsOfMeasure[0];

  await openPack(page, pack.id);
  await goToStep(page, 'Measurements (POM)');
  await setView(page, 'expert');
  const table = page.getByTestId('measurement-table');

  // 1. Pins indicator is visible on linked row
  await expect(
    table.locator('tbody th[scope="row"]').filter({ hasText: firstPom.pomCode }).getByText('Pin (1)'),
  ).toBeVisible();

  // 2. Search filters rows
  const search = table.getByRole('searchbox', { name: 'Search measurements' });
  await search.fill(firstPom.pomCode);
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await search.fill('');

  // 3. Add measurement row
  const startCount = pack.pointsOfMeasure.length;
  await table.getByRole('button', { name: 'Add measurement' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(startCount + 1);

  // 4. Open Row settings on the new row: edit how to measure, type, grading rule, step, formula, and code dialog
  await table.getByRole('button', { name: /Row settings/ }).click();
  const settings = page.getByRole('dialog', { name: /Measurement settings/ });
  await expect(settings).toBeVisible();
  await settings.getByRole('textbox', { name: 'How to measure' }).fill('Measure flat across seam');
  await settings.getByRole('button', { name: 'Dimension type' }).click();
  await page.getByRole('option', { name: 'Body reference' }).click();
  await settings.getByRole('button', { name: 'Grading rule' }).click();
  await page.getByRole('option', { name: 'Use a formula' }).click();
  await settings.getByRole('textbox', { name: /Step/ }).fill('1.5');
  await settings.getByRole('textbox', { name: /Formula/ }).fill('BASE + INDEX * STEP');

  // 5. Change code via MeasurementCodeDialog
  await settings.getByRole('button', { name: /Change code/ }).click();
  const codeDialog = page.getByRole('dialog', { name: 'Change measurement code' });
  await codeDialog.getByLabel('New measurement code').fill('POM-EXP9');
  await codeDialog.getByRole('button', { name: 'Apply code change' }).click();
  await expect(codeDialog).toBeHidden();
  await settings.getByRole('button', { name: 'Done', exact: true }).click();

  // 6. Bulk check on the first measurement (which has baseSizeValue 54)
  await table.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'Bulk check' }).click();
  const bulk = page.getByRole('dialog', { name: 'Bulk check measurements' });
  await bulk.getByRole('checkbox', { name: new RegExp(firstPom.pomCode) }).check();
  await bulk.getByRole('textbox', { name: /Check note/ }).fill('Measured proto sample');
  await bulk.getByRole('button', { name: /Record check/ }).click();
  await bulk.getByRole('button', { name: 'Done', exact: true }).click();

  await save(page);
  const afterSave = await readPack(page, pack.id);
  const addedRow = afterSave.pointsOfMeasure.find((p) => p.pomCode === 'POM-EXP9');
  expect(addedRow, 'added and renamed row saved').toBeTruthy();
  expect(addedRow?.measurementMethod).toBe('Measure flat across seam');
  expect(addedRow?.dimensionType).toBe('body_reference');
  expect(addedRow?.gradingMethod).toBe('formula');
  expect(addedRow?.stepIncrement).toBe(1.5);
  expect(addedRow?.gradingFormula).toBe('BASE + INDEX * STEP');
  expect(afterSave.pointsOfMeasure.find((p) => p.id === firstPom.id)?.baseSizeValue.verificationStatus).toBe(
    'customer_checked',
  );

  // 7. Remove measurement via MeasurementRemovalDialog
  await table.locator('tbody th[scope="row"]').filter({ hasText: 'POM-EXP9' }).click();
  await table.getByRole('button', { name: /Row settings/ }).click();
  await page
    .getByRole('dialog', { name: /Measurement settings/ })
    .getByRole('button', { name: 'Remove measurement' })
    .click();
  const removeDialog = page.getByRole('dialog', { name: 'Remove measurement' });
  const removeButton = removeDialog.getByRole('button', { name: 'Remove from draft' });
  const cancelButton = removeDialog.getByRole('button', { name: 'Cancel' });
  await expect(removeButton).toHaveAttribute('data-variant', 'danger');
  await expect(cancelButton).toHaveAttribute('data-variant', 'secondary');
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    const ratios = await removeButton.evaluate((el) => {
      const parseRgba = (css: string): [number, number, number, number] => {
        const match = css.match(/rgba?\(([^)]+)\)/);
        if (!match) throw new Error(`Unexpected color: ${css}`);
        const parts = match[1]
          .split(/[\s,/]+/)
          .filter(Boolean)
          .map(Number);
        return [parts[0], parts[1], parts[2], parts[3] ?? 1];
      };
      const composite = (
        fg: [number, number, number, number],
        bg: [number, number, number, number],
      ): [number, number, number] => {
        const a = fg[3];
        return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
      };
      const luminance = ([r, g, b]: [number, number, number]) => {
        const ch = (v: number) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
      };
      const ratio = (c1: [number, number, number], c2: [number, number, number]) => {
        const l1 = luminance(c1);
        const l2 = luminance(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const cs = getComputedStyle(el);
      const bg = parseRgba(cs.backgroundColor);
      const bgRgb: [number, number, number] = [bg[0], bg[1], bg[2]];
      return {
        textContrast: ratio(composite(parseRgba(cs.color), bg), bgRgb),
        borderContrast: ratio(composite(parseRgba(cs.borderTopColor), bg), bgRgb),
      };
    });
    expect(ratios.textContrast, `danger button text contrast in ${theme}`).toBeGreaterThanOrEqual(4.5);
    expect(ratios.borderContrast, `danger button border contrast in ${theme}`).toBeGreaterThanOrEqual(3);
  }
  await setTheme(page, 'light');
  await removeButton.click();
  await save(page);
  const afterRemove = await readPack(page, pack.id);
  expect(afterRemove.pointsOfMeasure.some((p) => p.pomCode === 'POM-EXP9')).toBe(false);
});
