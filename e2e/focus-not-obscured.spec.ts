import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { createLargePack, devHeaders, goToStep, must, openPack, setView, signInAs } from './support/studio.ts';

// WCAG 2.2 SC 2.4.11 Focus Not Obscured (Minimum) via CSS scroll-padding / scroll-margin tokens (Technique C43).

const BAR = '[data-testid="editor-bar"]';
const PANEL = '[data-testid="step-panel"]';

async function openStarter(page: Page) {
  await signInAs(page, 'customer_alpha');
  await openPack(page);
}

test('root scroll-padding-top adapts at lg breakpoint and Shift+Tab keeps focused controls below editor-bar', async ({
  page,
}, testInfo) => {
  await openStarter(page);

  const isDesktop = testInfo.project.name === 'desktop';
  const expectedScrollPaddingTop = isDesktop ? 76 : 68; // (4rem or 3.5rem) + 0.75rem
  const computedPadding = await page.evaluate(() =>
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop),
  );
  expect(computedPadding).toBeCloseTo(expectedScrollPaddingTop, 0);

  // Scroll to the bottom of the Style step and focus the Next button, then Shift+Tab backward.
  const nextButton = page.locator(PANEL).getByRole('button', { name: /^Next:/ });
  await nextButton.scrollIntoViewIfNeeded();
  await nextButton.focus();

  let checkedInsidePanel = 0;
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press('Shift+Tab');
    const state = await page.evaluate(
      ({ barSel, panelSel }) => {
        const active = document.activeElement as HTMLElement | null;
        const bar = document.querySelector(barSel);
        const panel = document.querySelector(panelSel);
        if (!active || !bar || !panel?.contains(active)) return null;
        const a = active.getBoundingClientRect();
        const b = bar.getBoundingClientRect();
        return {
          tag: active.tagName,
          label: active.getAttribute('aria-label') || active.textContent?.trim().slice(0, 40) || '',
          top: a.top,
          bottom: a.bottom,
          barBottom: b.bottom,
        };
      },
      { barSel: BAR, panelSel: PANEL },
    );
    if (!state) break;
    checkedInsidePanel += 1;
    expect(
      state.top,
      `Shift+Tab #${i + 1} (${state.tag} "${state.label}") obscured by editor-bar`,
    ).toBeGreaterThanOrEqual(state.barBottom - 1);
  }
  expect(checkedInsidePanel).toBeGreaterThan(3);
});

test('programmatic scrollIntoView on step heading and main work area lands below editor-bar', async ({ page }) => {
  await openStarter(page);

  // Scroll to bottom and click Next to trigger EditorFrame headingRef.scrollIntoView({ block: 'nearest' }).
  const nextButton = page.locator(PANEL).getByRole('button', { name: /^Next:/ });
  await nextButton.scrollIntoViewIfNeeded();
  await nextButton.click();

  const heading = page.locator(PANEL).locator('h2').first();
  await expect(heading).toBeFocused();
  const headingCheck = await page.evaluate(
    ({ barSel, panelSel }) => {
      const barEl = document.querySelector(barSel);
      const h2El = document.querySelector(`${panelSel} h2`);
      if (!barEl || !h2El) throw new Error('Expected editor bar and step heading.');
      const bar = barEl.getBoundingClientRect();
      const h2 = h2El.getBoundingClientRect();
      return { headingTop: h2.top, barBottom: bar.bottom };
    },
    { barSel: BAR, panelSel: PANEL },
  );
  expect(headingCheck.headingTop).toBeGreaterThanOrEqual(headingCheck.barBottom - 1);

  // Scroll down, then invoke mainSectionRef scrollIntoView({ block: 'start' }) as ProjectWorkspace.focusSection does.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const sectionCheck = await page.evaluate(
    ({ barSel }) => {
      const section = document.querySelector('[aria-label="Project work area"]');
      const barEl = document.querySelector(barSel);
      if (!(section instanceof HTMLElement) || !barEl) {
        throw new Error('Expected project work area and editor bar.');
      }
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: 'start' });
      const bar = barEl.getBoundingClientRect();
      const rect = section.getBoundingClientRect();
      return { sectionTop: rect.top, barBottom: bar.bottom };
    },
    { barSel: BAR },
  );
  expect(sectionCheck.sectionTop).toBeGreaterThanOrEqual(sectionCheck.barBottom - 1);
});

test('moving left across size cells in MeasurementTable keeps each focused cell clear of the sticky first column', async ({
  page,
}, testInfo) => {
  const id = await createLargePack(page, 4);
  if (testInfo.project.name === 'desktop') {
    // Use a width where the 10-column table scrolls horizontally while remaining at desktop layout.
    await page.setViewportSize({ width: 1024, height: 800 });
  }
  await signInAs(page, 'customer_alpha');
  await openPack(page, id);
  await goToStep(page, 'Measurements (POM)');
  await setView(page, 'expert');
  await page.getByTestId('measurement-table').waitFor();

  const region = page.getByTestId('measurement-table').locator('[data-scroll-region]');
  const overflows = await region.evaluate((el) => el.scrollWidth > el.clientWidth);
  expect(overflows, 'table should scroll horizontally').toBe(true);

  // Focus a cell, jump to the far right column with End, then walk left across every data cell.
  await page.locator('[data-cell="POM_001:toleranceMinus"]').click();
  await page.keyboard.press('End');

  let checkedCells = 0;
  for (let step = 0; step < 12; step += 1) {
    const info = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active?.tagName !== 'TD') return null;
      const row = active.closest('tr');
      const stickyCol = row?.querySelector('th[scope="row"]');
      if (!stickyCol) return null;
      const cellRect = active.getBoundingClientRect();
      const stickyRect = stickyCol.getBoundingClientRect();
      const regionEl = active.closest('[data-scroll-region]');
      if (!regionEl) return null;
      const regionRect = regionEl.getBoundingClientRect();
      return {
        cell: active.getAttribute('data-cell'),
        cellLeft: cellRect.left,
        cellRight: cellRect.right,
        cellWidth: cellRect.width,
        stickyRight: stickyRect.right,
        regionRight: regionRect.right,
        availableWidth: regionRect.right - stickyRect.right,
      };
    });
    if (!info) break;
    checkedCells += 1;
    if (info.cellWidth <= info.availableWidth) {
      expect(info.cellLeft, `cell ${info.cell} obscured by sticky first column`).toBeGreaterThanOrEqual(
        info.stickyRight - 1,
      );
    } else {
      // On narrow phones, wide columns (e.g. Base/Tolerance) exceed the strip beside the 224px sticky column;
      // verify most of the available strip displays the unobscured cell.
      const visibleWidth = Math.min(info.cellRight, info.regionRight) - Math.max(info.cellLeft, info.stickyRight);
      expect(visibleWidth, `cell ${info.cell} hidden behind sticky column`).toBeGreaterThanOrEqual(
        info.availableWidth * 0.75,
      );
    }
    await page.keyboard.press('ArrowLeft');
  }
  expect(checkedCells).toBeGreaterThanOrEqual(7);
});

test('tabbing downward in ImportFlow StepFlow keeps focused controls above the sticky bottom footer', async ({
  page,
}, testInfo) => {
  const isPhone = testInfo.project.name === 'phone';
  await page.setViewportSize({ width: isPhone ? 390 : 1280, height: 520 });

  await signInAs(page, 'customer_alpha');
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `SCR-${Date.now().toString(36).toUpperCase()}`,
      styleName: 'Scroll padding hoodie',
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { project } = (await res.json()) as { project: TechPackProject };
  const base = must(
    project.sizeSystem.sizes.find((s) => s.isBaseSize),
    'base size',
  );
  const pom = project.pointsOfMeasure[0];
  const csv = [`POM Code,Point of Measure,Unit,${base.code}`, `${pom.pomCode},${pom.name},${pom.unit},68.5`].join('\n');

  await openPack(page, project.id);
  await page.locator(BAR).getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bring in a file' });
  await expect(dialog).toBeVisible();

  // Upload a CSV and advance to Step 3 ("Match the columns") which has many form controls inside StepFlow.
  await dialog.getByTestId('import-file-input').setInputFiles({
    name: 'measure.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Check what we read' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Match the columns' })).toBeVisible();

  // Focus the step heading at the top of Step 3, then Tab downward through panel controls.
  await dialog.getByRole('heading', { name: 'Match the columns' }).focus();

  let checkedControls = 0;
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const panels = document.querySelector('[data-step-flow-panels]');
      const active = document.activeElement as HTMLElement | null;
      if (!panels || !active || !panels.contains(active)) return null;
      const footer = panels.nextElementSibling as HTMLElement | null;
      if (!footer) return null;
      const a = active.getBoundingClientRect();
      const f = footer.getBoundingClientRect();
      return {
        tag: active.tagName,
        label: active.getAttribute('aria-label') || active.textContent?.trim().slice(0, 40) || '',
        bottom: a.bottom,
        footerTop: f.top,
      };
    });
    if (!info) break;
    checkedControls += 1;
    expect(
      info.bottom,
      `Tab #${i + 1} (${info.tag} "${info.label}") obscured by StepFlow sticky footer`,
    ).toBeLessThanOrEqual(info.footerTop + 1);
  }
  expect(checkedControls).toBeGreaterThan(3);
});

test('reduced-motion scroll-behavior remains auto while scroll-padding-top stays active', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Once is enough.');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openStarter(page);

  const styles = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      scrollBehavior: cs.scrollBehavior,
      scrollPaddingTop: parseFloat(cs.scrollPaddingTop),
    };
  });
  expect(styles.scrollBehavior).toBe('auto');
  expect(styles.scrollPaddingTop).toBeGreaterThanOrEqual(64);
});

test('at 820x900 MeasurementTable and SampleRoundCard keep focused cells 0px obscured behind wide sticky headers', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', '820x900 viewport check runs once under desktop project.');
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 820, height: 900 });

  await signInAs(page, 'customer_alpha');
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `OBS-${Date.now().toString(36).toUpperCase()}`,
      styleName: 'Wide sticky header pack',
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { project: created } = (await res.json()) as { project: TechPackProject };

  // Give the first POM a long name so the sticky header expands to its max-w-72 (288px) cap.
  const updated: TechPackProject = {
    ...created,
    lifecycleState: 'submitted',
    pointsOfMeasure: created.pointsOfMeasure.map((pom, idx) =>
      idx === 0
        ? {
            ...pom,
            name: 'Centre Back Body Length Including Ribbed Waistband And Neck Tape Allowance',
            baseSizeValue: { ...pom.baseSizeValue, value: 68 },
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
  const sub = await page.request.post(`/api/v1/projects/${created.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: { customerNotes: 'Unlock samples for 820px test', confirmedByUser: true, includeSubmissionPdf: false },
  });
  expect(sub.status(), await sub.text()).toBe(201);

  await openPack(page, created.id);
  await goToStep(page, 'Measurements (POM)');
  await setView(page, 'expert');
  await page.getByTestId('measurement-table').waitFor();

  const mRegion = page.getByTestId('measurement-table').locator('[data-scroll-region]');
  await expect
    .poll(async () =>
      mRegion.evaluate((el) => {
        const sticky = el.querySelector('th.sticky');
        const stickyW = sticky ? sticky.getBoundingClientRect().width : 0;
        const pad = parseFloat(getComputedStyle(el).scrollPaddingInlineStart);
        return pad >= stickyW;
      }),
    )
    .toBe(true);

  const firstPomCode = created.pointsOfMeasure[0].pomCode;
  await page.locator(`[data-cell="${firstPomCode}:toleranceMinus"]`).click();
  await page.keyboard.press('End');

  for (let step = 0; step < 10; step += 1) {
    const info = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active?.tagName !== 'TD') return null;
      const stickyCol = active.closest('tr')?.querySelector('th[scope="row"]');
      if (!stickyCol) return null;
      const cellRect = active.getBoundingClientRect();
      const stickyRect = stickyCol.getBoundingClientRect();
      return {
        cell: active.getAttribute('data-cell'),
        cellLeft: cellRect.left,
        stickyRight: stickyRect.right,
        stickyWidth: stickyRect.width,
      };
    });
    if (!info) break;
    expect(info.stickyWidth).toBeLessThanOrEqual(290);
    expect(info.cellLeft, `MeasurementTable cell ${info.cell} obscured at 820px`).toBeGreaterThanOrEqual(
      info.stickyRight - 1,
    );
    await page.keyboard.press('ArrowLeft');
  }

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await page.getByTestId('measurement-table').scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/measurement-table-820px.png', fullPage: false });
  }

  // Now check SampleRoundCard multi-size matrix at 820x900
  await setView(page, 'simple');
  await goToStep(page, 'Samples and fit');
  await page.getByRole('button', { name: 'Sample type' }).click();
  await page.getByRole('option', { name: 'Size set' }).click();
  await page.getByRole('button', { name: /Start round/ }).click();

  const matrix = page.getByTestId('sample-matrix-table');
  await expect(matrix).toBeVisible();
  const sRegion = page.getByTestId('sample-matrix-container').locator('[data-scroll-region]');
  await expect
    .poll(async () =>
      sRegion.evaluate((el) => {
        const sticky = el.querySelector('th.sticky');
        const stickyW = sticky ? sticky.getBoundingClientRect().width : 0;
        const pad = parseFloat(getComputedStyle(el).scrollPaddingInlineStart);
        return stickyW > 0 && stickyW <= 290 && pad >= stickyW;
      }),
    )
    .toBe(true);

  // Scroll horizontally all the way right, then focus the first size's Measured input and verify 0px obscuration.
  await sRegion.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  const sizeCodes = created.sizeSystem.sizes.map((s) => s.code);
  const firstMeasured = page.getByTestId(`matrix-measured-${firstPomCode}-${sizeCodes[0]}`);
  await firstMeasured.focus();
  await firstMeasured.evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }));

  const sampleObs = await firstMeasured.evaluate((el) => {
    const row = el.closest('tr');
    const stickyCol = row?.querySelector('th[scope="row"]');
    if (!stickyCol) throw new Error('Expected sticky row header in sample matrix');
    const inputRect = el.getBoundingClientRect();
    const stickyRect = stickyCol.getBoundingClientRect();
    return {
      inputLeft: inputRect.left,
      stickyRight: stickyRect.right,
      stickyWidth: stickyRect.width,
    };
  });
  expect(sampleObs.stickyWidth).toBeLessThanOrEqual(290);
  expect(sampleObs.inputLeft, 'SampleRoundCard focused input obscured at 820px').toBeGreaterThanOrEqual(
    sampleObs.stickyRight - 1,
  );

  if (process.env.CAPTURE_SCREENSHOTS === '1') {
    await matrix.scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/sample-matrix-820px.png', fullPage: false });
  }
});
