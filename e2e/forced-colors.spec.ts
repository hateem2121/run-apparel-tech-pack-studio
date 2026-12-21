import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { waitForStillScreen } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

async function systemColor(page: Page, keyword: string): Promise<string> {
  return page.evaluate((kw) => {
    const probe = document.createElement('span');
    probe.style.color = kw;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, keyword);
}

let compareCounter = 0;
async function makePackWithDrawingAndTwoSubmissions(page: Page) {
  compareCounter += 1;
  const code = `FC-${Date.now().toString(36).toUpperCase()}-${compareCounter}`;
  const created = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: code, styleName: `Forced Colors V1 ${compareCounter}`, categoryId: 'hoodies_sweatshirts' },
  });
  expect(created.status(), await created.text()).toBe(201);
  const pack = ((await created.json()) as { project: TechPackProject }).project;

  const sampleSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120"><rect x="20" y="15" width="160" height="90" fill="none" stroke="#1C1917" stroke-width="2"/></svg>';

  const existingDrawing = pack.drawings[0];
  const withDrawing: TechPackProject = {
    ...pack,
    drawings: [
      {
        id: existingDrawing?.id ?? `drawing-fc-${compareCounter}`,
        title: existingDrawing?.title ?? 'Front Flat',
        viewType: existingDrawing?.viewType ?? 'front',
        engineAdapter: existingDrawing?.engineAdapter ?? 'svg_native_v1',
        engineVersion: existingDrawing?.engineVersion ?? 'run-cad-2.0.0+vc-0.23.0',
        artboard: existingDrawing?.artboard ?? {
          width: 1000,
          height: 620,
          units: 'px',
          gridSize: 20,
          showGrid: true,
          snapToGrid: true,
          showCenterGuide: true,
          illustrativeDisclaimer:
            'Illustrative 2D Technical Flat — Visual canvas coordinates are not graded production patterns.',
        },
        layers: existingDrawing?.layers ?? [],
        layersCount: existingDrawing?.layersCount ?? 1,
        svgPayload: sampleSvg,
        vectorObjects: existingDrawing?.vectorObjects ?? [],
        annotations: existingDrawing?.annotations ?? [],
        updatedAt: new Date().toISOString(),
      },
    ],
  };

  const put1 = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: withDrawing, expectedUpdatedAt: pack.updatedAt },
  });
  expect(put1.ok(), await put1.text()).toBe(true);
  const afterPut1 = ((await put1.json()) as { project: TechPackProject }).project;

  const sub1 = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: afterPut1.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `fc-sub1-${pack.id}`,
    },
  });
  expect(sub1.ok(), await sub1.text()).toBe(true);

  const latest = (
    (await (
      await page.request.get(`/api/v1/projects/${pack.id}`, {
        headers: devHeaders('customer_alpha'),
      })
    ).json()) as { project: TechPackProject }
  ).project;

  const updated: TechPackProject = {
    ...latest,
    style: { ...latest.style, styleName: `Forced Colors V2 ${compareCounter}` },
    drawings: latest.drawings.map((drawing, index) =>
      index === 0
        ? {
            ...drawing,
            svgPayload:
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120"><rect x="20" y="15" width="160" height="90" fill="none" stroke="#1C1917" stroke-width="2"/><line x1="20" y1="60" x2="180" y2="60" stroke="#1C1917" stroke-width="2"/></svg>',
            updatedAt: new Date().toISOString(),
          }
        : drawing,
    ),
  };
  const put2 = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: updated, expectedUpdatedAt: latest.updatedAt },
  });
  expect(put2.ok(), await put2.text()).toBe(true);

  const sub2 = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: latest.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `fc-sub2-${pack.id}`,
    },
  });
  expect(sub2.ok(), await sub2.text()).toBe(true);

  return pack.id;
}

test.describe('Forced-colors accessibility (WCAG 2.2 SC 1.3.1, 1.4.1, 1.4.3, 1.4.11)', () => {
  test.beforeEach(({ page }, testInfo) => {
    void page;
    test.skip(testInfo.project.name !== 'desktop', 'Forced-colors token and border checks are viewport-independent.');
  });

  test('templates studio: tokens, primary buttons, tabs, and SVG preview surface in dark and light forced-colors', async ({
    page,
  }) => {
    await signInAs(page, 'run_admin');
    await page.goto('/?view=templates');
    await page.getByTestId('template-library-studio').waitFor();
    await page.locator('[data-testid^="template-card-"]').first().click();
    await page.getByTestId('template-svg-preview').waitFor();

    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ forcedColors: 'active', colorScheme });
      await waitForStillScreen(page);

      const canvasText = await systemColor(page, 'CanvasText');
      const grayText = await systemColor(page, 'GrayText');
      const selectedItem = await systemColor(page, 'SelectedItem');
      const selectedItemText = await systemColor(page, 'SelectedItemText');

      // Active .text-muted labels compute CanvasText (not GrayText).
      const mutedColor = await page
        .locator('[data-testid="template-library-studio"] .text-muted')
        .first()
        .evaluate((el) => getComputedStyle(el).color);
      expect(mutedColor, `${colorScheme}: active .text-muted`).toBe(canvasText);
      expect(mutedColor, `${colorScheme}: active .text-muted not GrayText`).not.toBe(grayText);

      // Primary buttons render visible >= 1px solid borders.
      for (const name of ['New tech pack', 'Use this template']) {
        const btnBorder = await page
          .getByRole('button', { name })
          .first()
          .evaluate((el) => {
            const cs = getComputedStyle(el);
            return { width: Number.parseFloat(cs.borderTopWidth), style: cs.borderTopStyle };
          });
        expect(btnBorder.width, `${colorScheme}: ${name} border width`).toBeGreaterThanOrEqual(1);
        expect(btnBorder.style, `${colorScheme}: ${name} border style`).toBe('solid');
      }

      // TabList renders a visible >= 1px solid border; selected vs unselected tabs are distinct.
      const tabList = page.getByRole('tablist', { name: 'Drawing view' });
      const tabListBorder = await tabList.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { width: Number.parseFloat(cs.borderTopWidth), style: cs.borderTopStyle };
      });
      expect(tabListBorder.width, `${colorScheme}: TabList border width`).toBeGreaterThanOrEqual(1);
      expect(tabListBorder.style, `${colorScheme}: TabList border style`).toBe('solid');

      const frontTab = tabList.getByRole('tab', { name: /^front$/i });
      const backTab = tabList.getByRole('tab', { name: /^back$/i });
      await expect(frontTab).toHaveAttribute('aria-selected', 'true');
      await expect(backTab).toHaveAttribute('aria-selected', 'false');

      const frontStyles = await frontTab.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          bg: cs.backgroundColor,
          color: cs.color,
          borderWidth: Number.parseFloat(cs.borderTopWidth),
          borderStyle: cs.borderTopStyle,
        };
      });
      const backStyles = await backTab.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, color: cs.color };
      });

      expect(backStyles.color, `${colorScheme}: unselected tab uses CanvasText`).toBe(canvasText);
      expect(backStyles.color, `${colorScheme}: unselected tab not GrayText`).not.toBe(grayText);
      expect(frontStyles.bg, `${colorScheme}: selected tab uses SelectedItem`).toBe(selectedItem);
      expect(frontStyles.color, `${colorScheme}: selected tab uses SelectedItemText`).toBe(selectedItemText);
      expect(frontStyles.bg, `${colorScheme}: selected tab bg differs from unselected`).not.toBe(backStyles.bg);
      expect(frontStyles.borderWidth, `${colorScheme}: selected tab border width`).toBeGreaterThanOrEqual(1);
      expect(frontStyles.borderStyle, `${colorScheme}: selected tab border style`).toBe('solid');

      // SVG preview surface opts out of forced-colors background inversion and preserves #FAF9F6.
      const previewStyles = await page.getByTestId('template-svg-preview').evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          forcedColorAdjust: cs.forcedColorAdjust,
          bg: cs.backgroundColor,
          borderWidth: Number.parseFloat(cs.borderTopWidth),
          borderStyle: cs.borderTopStyle,
        };
      });
      expect(previewStyles.forcedColorAdjust, `${colorScheme}: template-svg-preview forcedColorAdjust`).toBe('none');
      expect(previewStyles.bg, `${colorScheme}: template-svg-preview paper bg`).toBe('rgb(250, 249, 246)');
      expect(previewStyles.borderWidth, `${colorScheme}: template-svg-preview border width`).toBeGreaterThanOrEqual(1);
      expect(previewStyles.borderStyle, `${colorScheme}: template-svg-preview border style`).toBe('solid');

      if (process.env.CAPTURE_SCREENSHOTS === '1' && colorScheme === 'dark') {
        await page.screenshot({ path: '/tmp/forced-colors-templates-dark.png' });
        await page.getByTestId('template-svg-preview').scrollIntoViewIfNeeded();
        await page.screenshot({ path: '/tmp/forced-colors-templates-drawing-dark.png' });
      }
    }
  });

  test('ui-kit: disabled buttons use GrayText with opacity 1 and StatusChip todo uses CanvasText with a border', async ({
    page,
  }) => {
    await page.goto('/?view=ui-kit');
    await page.getByRole('heading', { name: 'Building blocks', level: 1 }).waitFor();
    await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
    await waitForStillScreen(page);

    const canvasText = await systemColor(page, 'CanvasText');
    const grayText = await systemColor(page, 'GrayText');

    // Verify StatusChip todo badge uses CanvasText (not GrayText) and renders a visible border.
    const todoChip = page.locator('span.rounded-chip.text-muted').first();
    await expect(todoChip).toBeVisible();
    const chipStyles = await todoChip.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        color: cs.color,
        borderWidth: Number.parseFloat(cs.borderTopWidth),
        borderStyle: cs.borderTopStyle,
      };
    });
    expect(chipStyles.color).toBe(canvasText);
    expect(chipStyles.color).not.toBe(grayText);
    expect(chipStyles.borderWidth).toBeGreaterThanOrEqual(1);
    expect(chipStyles.borderStyle).toBe('solid');

    // Verify disabled Button computes GrayText text and border with opacity: 1 (StepFlow Next button).
    await page.goto('/?view=ui-kit&part=2');
    await page.getByRole('heading', { name: 'More building blocks', level: 1 }).waitFor();
    await page.getByRole('button', { name: 'Open the step flow' }).click();
    const flow = page.getByRole('dialog', { name: 'New sample pack' });
    const disabledBtn = flow.getByRole('button', { name: 'Next' });
    await expect(disabledBtn).toBeDisabled();
    const disabledStyles = await disabledBtn.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        color: cs.color,
        borderColor: cs.borderTopColor,
        borderWidth: Number.parseFloat(cs.borderTopWidth),
        opacity: cs.opacity,
      };
    });
    expect(disabledStyles.color).toBe(grayText);
    expect(disabledStyles.borderColor).toBe(grayText);
    expect(disabledStyles.borderWidth).toBeGreaterThanOrEqual(1);
    expect(disabledStyles.opacity).toBe('1');
  });

  test('compare versions panel: DrawingPreviewCard preserves forced-color-adjust: none and #FAF9F6 paper surface', async ({
    page,
  }) => {
    await signInAs(page, 'customer_alpha');
    const packId = await makePackWithDrawingAndTwoSubmissions(page);
    await openPack(page, packId);
    await setView(page, 'simple');
    await goToStep(page, 'Check and send');
    await page.getByTestId('btn-toggle-customer-comparison').click();

    const cmp = page.getByTestId('submission-comparison-view');
    await expect(cmp).toBeVisible();
    const previews = cmp.getByTestId('compare-svg-preview');
    await expect(previews.first()).toBeVisible();

    await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
    await waitForStillScreen(page);

    const previewCount = await previews.count();
    expect(previewCount).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < previewCount; i += 1) {
      const styles = await previews.nth(i).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          forcedColorAdjust: cs.forcedColorAdjust,
          bg: cs.backgroundColor,
          borderWidth: Number.parseFloat(cs.borderTopWidth),
          borderStyle: cs.borderTopStyle,
        };
      });
      expect(styles.forcedColorAdjust).toBe('none');
      expect(styles.bg).toBe('rgb(250, 249, 246)');
      expect(styles.borderWidth).toBeGreaterThanOrEqual(1);
      expect(styles.borderStyle).toBe('solid');
    }

    if (process.env.CAPTURE_SCREENSHOTS === '1') {
      await cmp.screenshot({ path: '/tmp/forced-colors-compare-dark.png' });
    }
  });
});
