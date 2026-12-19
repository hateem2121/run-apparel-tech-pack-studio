import { expect, test, type Page } from '@playwright/test';
import type { PointOfMeasure, TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations } from './support/metrics.ts';
import { createLargePack, devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

// Plan 1, Task 8: the Expert view's quick measurement table. Paste from a
// spreadsheet, undo, and the W3C grid keys.

/** Changes rows of a pack through the API, as customer_alpha. */
async function changeRows(page: Page, projectId: string, change: (pom: PointOfMeasure, index: number) => PointOfMeasure) {
  const headers = devHeaders('customer_alpha');
  const { project } = (await (await page.request.get(`/api/v1/projects/${projectId}`, { headers })).json()) as { project: TechPackProject };
  const sorted = [...project.pointsOfMeasure].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const saved = await page.request.put(`/api/v1/projects/${projectId}`, {
    headers,
    data: { project: { ...project, pointsOfMeasure: sorted.map(change) }, expectedRevision: project.revisionNumber, expectedUpdatedAt: project.updatedAt },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
}

async function openExpertMeasurements(page: Page, projectId?: string) {
  await signInAs(page, 'customer_alpha');
  await openPack(page, projectId);
  await goToStep(page, 'Measurements (POM)');
  await setView(page, 'expert');
  await page.getByTestId('measurement-table').waitFor();
}

const cell = (page: Page, code: string, column: string) => page.locator(`[data-cell="${code}:${column}"]`);

/** Sends a paste of `text` to the focused cell, as a spreadsheet copy would. */
async function paste(page: Page, text: string) {
  await page.evaluate(value => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test('pasting a 3 by 4 block updates 12 cells, and Cmd/Ctrl+Z undoes it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Once is enough.');
  const id = await createLargePack(page, 5);
  // Sizes are typed by hand on the first three rows, so the size column takes the paste.
  await changeRows(page, id, (pom, index) => (index < 3 ? { ...pom, gradingMethod: 'manual' } : pom));
  await openExpertMeasurements(page, id);

  const before = await cell(page, 'POM_001', 'toleranceMinus').innerText();
  await cell(page, 'POM_001', 'toleranceMinus').click();
  await paste(page, '0,8\t0.8\t52,5\t44\r\n1\t1\t60\t50\r\n0.5\t0.5\t70\t62\r\n');

  await expect(page.getByRole('status').filter({ hasText: 'Pasted 12 cells.' })).toBeVisible();
  await expect(cell(page, 'POM_001', 'toleranceMinus')).toHaveText('0.80');
  await expect(cell(page, 'POM_001', 'tolerancePlus')).toHaveText('0.80');
  await expect(cell(page, 'POM_001', 'base')).toHaveText('52.50');
  await expect(cell(page, 'POM_001', 'size:XXS')).toHaveText('44.00');
  await expect(cell(page, 'POM_003', 'base')).toHaveText('70.00');
  await expect(cell(page, 'POM_003', 'size:XXS')).toHaveText('62.00');
  await expect(page.getByText('Not saved yet').filter({ visible: true }).first()).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 'POM_001', 'toleranceMinus')).toHaveText(before);
  await expect(page.getByRole('status').filter({ hasText: 'Undone.' })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(cell(page, 'POM_001', 'base')).toHaveText('52.50');
});

test('a paste into sizes worked out by a rule is refused with a reason', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Once is enough.');
  const id = await createLargePack(page, 2);
  await openExpertMeasurements(page, id);
  await cell(page, 'POM_001', 'size:XXS').click();
  await paste(page, '44');
  // The table's own status; the editor's bar has a second one for the save state (Plan 3).
  await expect(page.getByTestId('measurement-table').getByRole('status')).toContainText('worked out from the measurement’s rule');
});

test('arrows move between cells, Enter edits, Escape cancels', async ({ page }) => {
  const id = await createLargePack(page, 3);
  await openExpertMeasurements(page, id);
  await cell(page, 'POM_001', 'toleranceMinus').click();
  await page.keyboard.press('ArrowRight');
  await expect(cell(page, 'POM_001', 'tolerancePlus')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(cell(page, 'POM_002', 'tolerancePlus')).toBeFocused();
  const before = await cell(page, 'POM_002', 'tolerancePlus').innerText();

  await page.keyboard.press('Enter');
  const box = cell(page, 'POM_002', 'tolerancePlus').getByRole('textbox');
  await expect(box).toBeFocused();
  await box.fill('9');
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(cell(page, 'POM_002', 'tolerancePlus')).toHaveText(before);
  await expect(cell(page, 'POM_002', 'tolerancePlus')).toBeFocused();

  await page.keyboard.press('F2');
  await box.fill('1,5');
  await page.keyboard.press('Enter');
  await expect(cell(page, 'POM_002', 'tolerancePlus')).toHaveText('1.50');
  await expect(cell(page, 'POM_003', 'tolerancePlus')).toBeFocused();
});

test('at 390px the table scrolls sideways and every size box is 72px or wider', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone width.');
  const id = await createLargePack(page, 3);
  await openExpertMeasurements(page, id);
  const region = page.getByTestId('measurement-table').locator('[data-scroll-region]');
  const scrolls = await region.evaluate(el => el.scrollWidth > el.clientWidth);
  expect(scrolls).toBe(true);
  const pageSideways = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  expect(pageSideways).toBe(false);
  const widths = await page.locator('[data-cell^="POM_001:size:"]').evaluateAll(cells => cells.map(el => el.getBoundingClientRect().width));
  expect(widths.length).toBe(7);
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(72);
});

test('typing in a 210-row pack paints in under 100ms', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Timed at 1440px.');
  const id = await createLargePack(page, 210);
  await openExpertMeasurements(page, id);
  await cell(page, 'POM_001', 'tolerancePlus').click();
  await page.keyboard.press('Enter');
  const timings = await page.evaluate(async () => {
    const box = document.activeElement as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const out: number[] = [];
    for (const text of ['1', '1.', '1.2', '1.25']) {
      const start = performance.now();
      setValue.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      out.push(performance.now() - start);
    }
    return out;
  });
  testInfo.annotations.push({ type: 'keystroke ms', description: timings.map(ms => ms.toFixed(1)).join(', ') });
  expect(Math.max(...timings)).toBeLessThan(100);

  // Saving the value into a 210-row pack, for the record.
  const saveMs = await page.evaluate(async () => {
    const start = performance.now();
    (document.activeElement as HTMLInputElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return performance.now() - start;
  });
  testInfo.annotations.push({ type: 'commit ms', description: saveMs.toFixed(1) });
});

test('the Expert table: axe finds nothing', async ({ page }) => {
  const id = await createLargePack(page, 3);
  await openExpertMeasurements(page, id);
  expect(await axeViolations(page)).toEqual([]);
});

test('All settings is retired and row settings opens cleanly inside the table', async ({ page }) => {
  await openExpertMeasurements(page);
  await expect(page.getByRole('button', { name: 'All settings' })).toHaveCount(0);
  await page.getByRole('button', { name: /Row settings/ }).click();
  await expect(page.getByRole('dialog', { name: /Measurement settings/ })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByTestId('measurement-table')).toBeVisible();
});

test('invalid inline measurement value links error alert via aria-describedby', async ({ page }) => {
  const id = await createLargePack(page, 2);
  await openExpertMeasurements(page, id);
  await cell(page, 'POM_001', 'tolerancePlus').click();
  await page.keyboard.press('Enter');
  const box = cell(page, 'POM_001', 'tolerancePlus').getByRole('textbox');
  await box.fill('1,250');
  await page.keyboard.press('Enter');

  await expect(box).toBeFocused();
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  const describedBy = await box.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  const alert = cell(page, 'POM_001', 'tolerancePlus').getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).toHaveAttribute('id', describedBy!);
});
