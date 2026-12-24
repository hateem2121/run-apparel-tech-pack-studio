import { expect, type Page, test } from '@playwright/test';
import type { PointOfMeasure, TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations } from './support/metrics.ts';
import { createLargePack, devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

// Plan 1, Task 8: the Expert view's quick measurement table. Paste from a
// spreadsheet, undo, and the W3C grid keys.

/** Changes rows of a pack through the API, as customer_alpha. */
async function changeRows(
  page: Page,
  projectId: string,
  change: (pom: PointOfMeasure, index: number) => PointOfMeasure,
) {
  const headers = devHeaders('customer_alpha');
  const { project } = (await (await page.request.get(`/api/v1/projects/${projectId}`, { headers })).json()) as {
    project: TechPackProject;
  };
  const sorted = [...project.pointsOfMeasure].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const saved = await page.request.put(`/api/v1/projects/${projectId}`, {
    headers,
    data: {
      project: { ...project, pointsOfMeasure: sorted.map(change) },
      expectedRevision: project.revisionNumber,
      expectedUpdatedAt: project.updatedAt,
    },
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
  await page.evaluate((value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    if (!document.activeElement) throw new Error('Expected an active element');
    document.activeElement.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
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
  await expect(page.getByTestId('measurement-table').getByRole('status')).toContainText(
    'worked out from the measurement’s rule',
  );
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

test('at 390px the table scrolls sideways and every size box is 68px or wider', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone width.');
  const id = await createLargePack(page, 3);
  await openExpertMeasurements(page, id);
  const region = page.getByTestId('measurement-table').locator('[data-scroll-region]');
  const scrolls = await region.evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(scrolls).toBe(true);
  const pageSideways = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  expect(pageSideways).toBe(false);
  const widths = await page
    .locator('[data-cell^="POM_001:size:"]')
    .evaluateAll((cells) => cells.map((el) => el.getBoundingClientRect().width));
  expect(widths.length).toBe(7);
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(68);
});

test('typing in a 210-row pack paints in under 100ms', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Timed at 1440px.');
  const id = await createLargePack(page, 210);
  await openExpertMeasurements(page, id);
  await cell(page, 'POM_001', 'tolerancePlus').click();
  await page.keyboard.press('Enter');
  const timings = await page.evaluate(async () => {
    const box = document.activeElement as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setValue) throw new Error('Expected HTMLInputElement value setter');
    const out: number[] = [];
    for (const text of ['1', '1.', '1.2', '1.25']) {
      const start = performance.now();
      setValue.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      out.push(performance.now() - start);
    }
    return out;
  });
  testInfo.annotations.push({ type: 'keystroke ms', description: timings.map((ms) => ms.toFixed(1)).join(', ') });
  expect(Math.max(...timings)).toBeLessThan(100);

  // Saving the value into a 210-row pack, for the record.
  const saveMs = await page.evaluate(async () => {
    const start = performance.now();
    (document.activeElement as HTMLInputElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return performance.now() - start;
  });
  testInfo.annotations.push({ type: 'commit ms', description: saveMs.toFixed(1) });
});

test('the Expert table: axe finds nothing', async ({ page }) => {
  const id = await createLargePack(page, 3);
  await openExpertMeasurements(page, id);
  expect(await axeViolations(page)).toEqual([]);
});

test('All settings is retired and row settings opens cleanly inside the table', async ({ page }, testInfo) => {
  await openExpertMeasurements(page);
  await expect(page.getByRole('button', { name: 'All settings' })).toHaveCount(0);
  if (testInfo.project.name === 'phone') {
    await page.getByRole('button', { name: 'Actions' }).click();
    await page.getByRole('menuitem', { name: /Row settings/ }).click();
  } else {
    await page.getByRole('button', { name: /Row settings/ }).click();
  }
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
  if (!describedBy) throw new Error('Expected aria-describedby');
  const alert = cell(page, 'POM_001', 'tolerancePlus').getByRole('alert');
  await expect(alert).toBeVisible();
  await expect(alert).toHaveAttribute('id', describedBy);
});

test('inline Step (+/-) edit recalculates graded sizes and supports Cmd/Ctrl+D fill-down', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Once is enough.');
  const id = await createLargePack(page, 3);
  await changeRows(page, id, (pom) => ({
    ...pom,
    gradingMethod: 'incremental',
    stepIncrement: 1,
    baseSizeValue: { ...pom.baseSizeValue, value: 50 },
  }));
  await openExpertMeasurements(page, id);

  await cell(page, 'POM_001', 'stepIncrement').click();
  await page.keyboard.press('Enter');
  const box = cell(page, 'POM_001', 'stepIncrement').getByRole('textbox');
  await box.fill('2.5');
  await page.keyboard.press('Enter');

  await expect(cell(page, 'POM_001', 'stepIncrement')).toHaveText('2.50');
  await expect(cell(page, 'POM_001', 'size:L')).toHaveText('52.50');
  await expect(cell(page, 'POM_001', 'size:S')).toHaveText('47.50');

  // Active cell moved down to POM_002:stepIncrement after Enter — fill down with Cmd/Ctrl+D
  await page.keyboard.press('ControlOrMeta+d');
  await expect(cell(page, 'POM_002', 'stepIncrement')).toHaveText('2.50');
  await expect(cell(page, 'POM_002', 'size:L')).toHaveText('52.50');
});

test('inline single-size override unlocks a graded cell and reverts back to rule', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Once is enough.');
  const id = await createLargePack(page, 2);
  await changeRows(page, id, (pom) => ({
    ...pom,
    gradingMethod: 'incremental',
    stepIncrement: 2,
    baseSizeValue: { ...pom.baseSizeValue, value: 50 },
  }));
  await openExpertMeasurements(page, id);

  const xlCell = cell(page, 'POM_001', 'size:XL');
  await xlCell.click();
  await xlCell.getByRole('button', { name: /Unlock .* XL override/i }).click();
  const box = xlCell.getByRole('textbox');
  await expect(box).toBeFocused();
  await box.fill('61.5');
  await page.keyboard.press('Enter');

  await expect(xlCell).toHaveAttribute('data-overridden', 'true');
  await expect(xlCell).toContainText('61.50');

  await xlCell.click();
  await xlCell.getByRole('button', { name: /Revert .* XL to grading rule/i }).click();
  await expect(xlCell).not.toHaveAttribute('data-overridden', 'true');
  await expect(xlCell).toContainText('54.00');
});

test('bulk actions drawer applies shared tolerances and grading step in one undoable step', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Once is enough.');
  const id = await createLargePack(page, 3);
  await changeRows(page, id, (pom) => ({
    ...pom,
    gradingMethod: 'manual',
    baseSizeValue: { ...pom.baseSizeValue, value: 50 },
  }));
  await openExpertMeasurements(page, id);

  await page.getByTestId('measurement-table').getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'Bulk check' }).click();
  const bulk = page.getByRole('dialog', { name: 'Bulk check measurements' });
  await expect(bulk).toBeVisible();
  await bulk.getByLabel(/Select all/).click();

  await bulk.getByLabel('Smaller by (−)').fill('0.75');
  await bulk.getByLabel('Larger by (+)').fill('1.25');
  await bulk.getByRole('button', { name: /Apply tolerances/ }).click();
  await expect(bulk.getByRole('status')).toContainText('Updated tolerances on 3 measurements');

  await bulk.getByLabel(/Step \(\+\/-\)/).fill('2');
  await bulk.getByRole('button', { name: /Apply grading/ }).click();
  await expect(bulk.getByRole('status')).toContainText('Updated grading on 3 measurements');

  await bulk.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(cell(page, 'POM_001', 'toleranceMinus')).toHaveText('0.75');
  await expect(cell(page, 'POM_001', 'tolerancePlus')).toHaveText('1.25');
  await expect(cell(page, 'POM_001', 'stepIncrement')).toHaveText('2.00');
  await expect(cell(page, 'POM_001', 'size:L')).toContainText('52.00');
  await expect(cell(page, 'POM_003', 'size:L')).toContainText('52.00');
});

test('row actions duplicate active row and reorder rows up and down', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Once is enough.');
  const id = await createLargePack(page, 3);
  await openExpertMeasurements(page, id);

  const table = page.getByTestId('measurement-table');
  const firstRowHeader = table.locator('tbody tr').nth(0).locator('th[scope="row"]');
  await expect(firstRowHeader).toContainText('POM_001');

  await table.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate row' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(4);
  const dupHeader = table.locator('tbody tr').nth(1).locator('th[scope="row"]');
  await expect(dupHeader).toContainText('POM-04');
  await expect(dupHeader).not.toContainText('Pin (');

  await table.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(table.locator('tbody tr').nth(0).locator('th[scope="row"]')).toContainText('POM-04');

  await table.getByRole('button', { name: 'Actions' }).click();
  await page.getByRole('menuitem', { name: 'Move down' }).click();
  await expect(table.locator('tbody tr').nth(1).locator('th[scope="row"]')).toContainText('POM-04');
});

test('inline cm/mm/in unit switcher converts measurements immediately and supports Undo', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Once is enough.');
  const id = await createLargePack(page, 2);
  await changeRows(page, id, (pom) => ({
    ...pom,
    unit: 'cm',
    gradingMethod: 'incremental',
    stepIncrement: 2.54,
    baseSizeValue: { ...pom.baseSizeValue, value: 50.8 },
  }));
  await openExpertMeasurements(page, id);

  const unitGroup = page.getByTestId('measurement-table-unit');
  await expect(unitGroup.getByRole('button', { name: 'cm', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, 'POM_001', 'base')).toHaveText('50.80');

  await unitGroup.getByRole('button', { name: 'in', exact: true }).click();
  await expect(unitGroup.getByRole('button', { name: 'in', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, 'POM_001', 'base')).toHaveText('20.00');
  await expect(cell(page, 'POM_001', 'stepIncrement')).toHaveText('1.00');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(unitGroup.getByRole('button', { name: 'cm', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, 'POM_001', 'base')).toHaveText('50.80');
});

test('at 1280x800 all default size columns fit without clipping and diagram drawer toggles on demand', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop 1280x800 check.');
  await page.setViewportSize({ width: 1280, height: 800 });
  await openExpertMeasurements(page);

  const table = page.getByTestId('measurement-table');
  const toolbar = table.getByTestId('measurement-table-toolbar');
  // Diagram drawer is closed by default below 2xl
  await expect(page.getByTestId('measurement-diagram-panel')).toHaveCount(0);
  const showDiagramBtn = table.getByRole('button', { name: 'Show diagram' });
  await expect(showDiagramBtn).toBeVisible();

  // Single-row desktop toolbar at 1280x800
  const toolbarMetrics = await toolbar.evaluate((el) => {
    const controls = [el.querySelector('input[type="search"]'), ...el.querySelectorAll('button')].filter(
      (node): node is HTMLElement => {
        if (!node) return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      },
    );
    return {
      toolbarWidth: Math.round(el.getBoundingClientRect().width),
      items: controls.map((c) => ({
        text: c.tagName === 'INPUT' ? 'Search' : (c.textContent?.trim() ?? ''),
        top: Math.round(c.getBoundingClientRect().top),
        width: Math.round(c.getBoundingClientRect().width),
      })),
    };
  });
  const toolbarItemTops = toolbarMetrics.items.map((item) => item.top);
  expect(toolbarItemTops.length).toBeGreaterThanOrEqual(5);
  expect(
    Math.max(...toolbarItemTops) - Math.min(...toolbarItemTops),
    JSON.stringify(toolbarMetrics),
  ).toBeLessThanOrEqual(8);

  // SearchField uses pr-4 when empty (no placeholder clipping) and pr-12 when text is typed
  const searchInput = toolbar.getByRole('searchbox', { name: 'Search measurements' });
  expect(await searchInput.evaluate((el) => getComputedStyle(el).paddingRight)).toBe('16px');
  await searchInput.fill('Chest');
  expect(await searchInput.evaluate((el) => getComputedStyle(el).paddingRight)).toBe('48px');
  await toolbar.getByRole('button', { name: 'Clear search' }).click();
  await expect(searchInput).toHaveValue('');
  expect(await searchInput.evaluate((el) => getComputedStyle(el).paddingRight)).toBe('16px');

  // All default columns fit without horizontal scrolling or header clipping
  const region = table.locator('[data-scroll-region]');
  const checkTableLayout = () =>
    region.evaluate((el) => {
      const regionRect = el.getBoundingClientRect();
      const headers = [...el.querySelectorAll('thead th')].map((th) => {
        const r = th.getBoundingClientRect();
        return {
          text: th.textContent?.trim() ?? '',
          clipped: th.scrollWidth > th.clientWidth + 1,
          withinRegion: r.left >= regionRect.left - 1 && r.right <= regionRect.right + 1,
        };
      });
      return {
        scrolls: el.scrollWidth > el.clientWidth + 1,
        headers,
      };
    });

  const layoutCheck = await checkTableLayout();
  expect(layoutCheck.scrolls).toBe(false);
  expect(layoutCheck.headers.map((h) => h.text)).toEqual(
    expect.arrayContaining(['Measurement', 'Step', 'Tol −', 'Tol +']),
  );
  for (const h of layoutCheck.headers) {
    expect(h.clipped, `header "${h.text}" should not clip`).toBe(false);
    expect(h.withinRegion, `header "${h.text}" should be visible without scrolling`).toBe(true);
  }

  // Open diagram sheet below 2xl: renders in right-edge Sheet without shrinking the table
  await showDiagramBtn.click();
  const sheet = page.getByRole('dialog', { name: 'Where to measure' });
  await expect(sheet).toBeVisible();
  const diagram = sheet.getByTestId('measurement-diagram-panel');
  await expect(diagram).toBeVisible();

  const layoutWhileOpen = await checkTableLayout();
  expect(layoutWhileOpen.scrolls).toBe(false);

  // Click a non-active callout group on the SVG diagram to select that row
  const inactiveCallout = diagram.locator('svg g.cursor-pointer[opacity="0.32"]').first();
  if ((await inactiveCallout.count()) > 0) {
    await inactiveCallout.dispatchEvent('click');
    const selectedRowIndex = await table
      .locator('tbody tr')
      .evaluateAll((rows) => rows.findIndex((r) => r.querySelector('[aria-selected="true"]') !== null));
    expect(selectedRowIndex).toBeGreaterThan(0);
  }

  // Pressing Escape closes the sheet and restores focus to Show diagram
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('measurement-diagram-panel')).toHaveCount(0);
  await expect(showDiagramBtn).toBeFocused();

  // Clicking Close also dismisses the sheet cleanly
  await showDiagramBtn.click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(showDiagramBtn).toBeFocused();

  // At 2xl (1536px and wider), Show diagram uses the side-by-side split layout without a modal Sheet
  await page.setViewportSize({ width: 1536, height: 900 });
  await showDiagramBtn.click();
  await expect(page.getByRole('dialog', { name: 'Where to measure' })).toHaveCount(0);
  const inlineDiagram = table.getByTestId('measurement-diagram-panel');
  await expect(inlineDiagram).toBeVisible();
  await expect(table.getByRole('button', { name: 'Hide diagram' })).toBeVisible();
  const [regionBox, diagramBox] = await Promise.all([region.boundingBox(), inlineDiagram.boundingBox()]);
  expect(regionBox).toBeTruthy();
  expect(diagramBox).toBeTruthy();
  if (regionBox && diagramBox) {
    expect(diagramBox.x).toBeGreaterThanOrEqual(regionBox.x + regionBox.width - 2);
  }
  const wideLayout = await checkTableLayout();
  const baseHeader = wideLayout.headers.find((h) => h.text.startsWith('Base ('));
  expect(baseHeader?.withinRegion).toBe(true);
  await table.getByRole('button', { name: 'Hide diagram' }).click();
  await expect(page.getByTestId('measurement-diagram-panel')).toHaveCount(0);
});

test('wide size range shows dynamic left and right horizontal scroll shadows', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop 1280x800 scroll shadow check.');
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await createLargePack(page, 3);
  await openExpertMeasurements(page, id);

  const table = page.getByTestId('measurement-table');
  const region = table.locator('[data-scroll-region]');
  // Ensure the table actually overflows at 1280px (or narrow slightly if needed)
  const overflows = await region.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  if (!overflows) {
    await page.setViewportSize({ width: 900, height: 800 });
  }

  // Initially at scrollLeft = 0: right shadow visible, left shadow hidden
  await expect(table.getByTestId('measurement-table-scroll-right')).toBeVisible();
  await expect(table.getByTestId('measurement-table-scroll-left')).toHaveCount(0);

  // Scroll to middle: both shadows visible
  await region.evaluate((el) => {
    el.scrollLeft = Math.floor((el.scrollWidth - el.clientWidth) / 2);
  });
  await expect(table.getByTestId('measurement-table-scroll-left')).toBeVisible();
  await expect(table.getByTestId('measurement-table-scroll-right')).toBeVisible();

  // Scroll to end: left shadow visible, right shadow hidden
  await region.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(table.getByTestId('measurement-table-scroll-left')).toBeVisible();
  await expect(table.getByTestId('measurement-table-scroll-right')).toHaveCount(0);
});

test('at 390x844 mobile toolbar fits in two rows, hides keyboard shortcuts, and shows at least 3 rows above the fold', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone 390x844 layout check.');
  const id = await createLargePack(page, 6);
  await openExpertMeasurements(page, id);

  const table = page.getByTestId('measurement-table');
  // Keyboard shortcut copy is hidden below md
  await expect(table.getByText(/Arrows move/)).toBeHidden();

  // Toolbar fits in 2 rows or fewer (each row is 44px + 8px gap = ~96px)
  const toolbarHeight = await table
    .getByTestId('measurement-table-toolbar')
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(toolbarHeight).toBeLessThanOrEqual(112);

  // Search, Add measurement, and Actions menu are visible
  await expect(table.getByRole('searchbox', { name: 'Search measurements' })).toBeVisible();
  await expect(table.getByRole('button', { name: 'Add measurement' })).toBeVisible();
  await expect(table.getByRole('button', { name: 'Actions' })).toBeVisible();

  // At least 3 measurement rows are visible above the fold on 390x844
  const foldStats = await table.evaluate((el) => {
    const tableEl = el.querySelector('table');
    if (!tableEl) throw new Error('Expected table element');
    const tableRect = tableEl.getBoundingClientRect();
    const visibleRows = [...el.querySelectorAll('tbody tr')].filter((tr) => {
      const r = tr.getBoundingClientRect();
      return r.top < window.innerHeight && r.bottom <= window.innerHeight + 2;
    }).length;
    return { tableTop: tableRect.top, visibleRows };
  });
  expect(foldStats.visibleRows).toBeGreaterThanOrEqual(3);
});

test('at 390x844 and 414x896 sticky Measurement column stays <=136px and exposes at least two full data cells across scroll positions', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone viewport sticky column clamp check.');
  const id = await createLargePack(page, 4);
  // Use long measurement names to confirm two-line clamping and strict width cap under w-max table layout.
  await changeRows(page, id, (pom, index) => ({
    ...pom,
    name:
      index === 0
        ? 'Center Front Zipper Opening Length With Extended Storm Guard Flap'
        : index === 1
          ? 'Collar Stand Height at Center Back Seam Allowance'
          : pom.name,
  }));
  await openExpertMeasurements(page, id);

  const table = page.getByTestId('measurement-table');
  const region = table.locator('[data-scroll-region]');

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 414, height: 896 },
  ]) {
    await page.setViewportSize(viewport);

    const layout = await region.evaluate((el) => {
      const regionRect = el.getBoundingClientRect();
      const headerCell = el.querySelector('thead th:first-child') as HTMLElement | null;
      const bodyCell = el.querySelector('tbody tr:first-child th[scope="row"]') as HTMLElement | null;
      if (!headerCell || !bodyCell) throw new Error('Expected sticky header and body cells');
      const headerRect = headerCell.getBoundingClientRect();
      const bodyRect = bodyCell.getBoundingClientRect();
      return {
        regionWidth: regionRect.width,
        headerWidth: headerRect.width,
        bodyWidth: bodyRect.width,
        visibleDataArea: regionRect.right - bodyRect.right,
        titleAttr: bodyCell.getAttribute('title'),
        scrollPaddingStart: parseFloat(getComputedStyle(el).scrollPaddingInlineStart),
        maxScroll: el.scrollWidth - el.clientWidth,
      };
    });

    expect(layout.headerWidth, `header width at ${viewport.width}px`).toBeLessThanOrEqual(136.5);
    expect(layout.bodyWidth, `body sticky width at ${viewport.width}px`).toBeLessThanOrEqual(136.5);
    expect(layout.bodyWidth / layout.regionWidth, `sticky ratio at ${viewport.width}px`).toBeLessThanOrEqual(0.45);
    expect(layout.visibleDataArea, `visible data area at ${viewport.width}px`).toBeGreaterThanOrEqual(185);
    expect(layout.titleAttr).toBe('Center Front Zipper Opening Length With Extended Storm Guard Flap');
    expect(layout.scrollPaddingStart).toBeCloseTo(136, 0);

    const midScroll = await region.evaluate((el) => {
      const sticky = el.querySelector('tbody tr:first-child th[scope="row"]') as HTMLElement | null;
      const cells = [...el.querySelectorAll('tbody tr:first-child td[role="gridcell"]')] as HTMLElement[];
      const midCell = cells[Math.floor(cells.length / 2)];
      if (!sticky || !midCell) return Math.round((el.scrollWidth - el.clientWidth) / 2);
      return Math.max(0, midCell.offsetLeft - sticky.offsetWidth);
    });

    for (const [label, targetScroll] of [
      ['start', 0],
      ['mid', midScroll],
      ['max', layout.maxScroll],
    ] as const) {
      await region.evaluate((el, left) => {
        el.scrollLeft = left;
      }, targetScroll);

      const fullyVisibleCells = await region.evaluate((el) => {
        const regionRect = el.getBoundingClientRect();
        const sticky = el.querySelector('tbody tr:first-child th[scope="row"]');
        if (!sticky) throw new Error('Expected sticky row header');
        const stickyRight = sticky.getBoundingClientRect().right;
        const cells = [...el.querySelectorAll('tbody tr:first-child td[role="gridcell"]')];
        return cells.filter((td) => {
          const r = td.getBoundingClientRect();
          return r.left >= stickyRight - 1 && r.right <= regionRect.right + 1;
        }).length;
      });
      expect(
        fullyVisibleCells,
        `fully visible data cells at ${viewport.width}px (${label} scrollLeft=${targetScroll})`,
      ).toBeGreaterThanOrEqual(2);
    }

    if (process.env.CAPTURE_SCREENSHOTS === '1' && viewport.width === 390) {
      await region.evaluate((el) => {
        el.scrollLeft = 0;
      });
      await page.screenshot({ path: '/tmp/measurements-table-mobile-390.png', fullPage: false });
    }
  }
});

test('inline Unlock and Revert buttons use shared compact Button with >= 24x24 CSS px target size', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Target size verification runs once on desktop.');
  const id = await createLargePack(page, 2);
  await changeRows(page, id, (pom) => ({
    ...pom,
    gradingMethod: 'incremental',
    stepIncrement: 2,
    baseSizeValue: { ...pom.baseSizeValue, value: 50 },
  }));
  await openExpertMeasurements(page, id);

  const xlCell = cell(page, 'POM_001', 'size:XL');
  await xlCell.click();

  const unlockBtn = xlCell.getByRole('button', { name: /Unlock .* XL override/i });
  await expect(unlockBtn).toBeVisible();
  await expect(unlockBtn).toHaveAttribute('data-variant', 'quiet');
  const unlockBox = await unlockBtn.boundingBox();
  expect(unlockBox).not.toBeNull();
  expect(unlockBox?.width).toBeGreaterThanOrEqual(24);
  expect(unlockBox?.height).toBeGreaterThanOrEqual(24);

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await xlCell.scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/measurement-unlock-button.png', fullPage: false });
  }

  await unlockBtn.click();
  const box = xlCell.getByRole('textbox');
  await expect(box).toBeFocused();
  await box.fill('61.5');
  await page.keyboard.press('Enter');

  await xlCell.click();
  const revertBtn = xlCell.getByRole('button', { name: /Revert .* XL to grading rule/i });
  await expect(revertBtn).toBeVisible();
  await expect(revertBtn).toHaveAttribute('data-variant', 'quiet');
  const revertBox = await revertBtn.boundingBox();
  expect(revertBox).not.toBeNull();
  expect(revertBox?.width).toBeGreaterThanOrEqual(24);
  expect(revertBox?.height).toBeGreaterThanOrEqual(24);

  await revertBtn.click();
  await expect(xlCell).not.toHaveAttribute('data-overridden', 'true');
});
