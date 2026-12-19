import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { STEPS } from '../src/ui/copy/terms.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import {
  createLargePack,
  devHeaders,
  goToStep,
  must,
  openPack,
  setTheme,
  setView,
  signInAs,
} from './support/studio.ts';

// Plan 3, Task 13: the gate. The programme's rules
// (docs/REDESIGN_PROGRAMME_2026-12-03.md) on every screen Plan 3 rebuilt —
// the editor frame, all seven steps in Simple and Expert view, Check and send's
// entry, Bring in a file, and Costing (staff only) — at six widths and in three
// looks, with phone first screens at 15 controls or fewer, undo in every step,
// motion at 220ms / 0ms under reduced motion, and 210-row typing under 100ms.

const WIDTHS = [320, 390, 640, 768, 1280, 1440];
const THEMES = ['light', 'dark', 'high-contrast'] as const;
const FRAME = '[data-testid="editor-frame"]';
const BAR = '[data-testid="editor-bar"]';
const STEPS_NAV = '[data-testid="editor-steps"]';
const PANEL = '[data-testid="step-panel"]';
const DIALOG = '[role="dialog"]';

function expectCalm(m: ScreenMetrics, label: string, width?: number) {
  expect.soft(m.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(m.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(m.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(m.borderColours, `${label}: line colours`).toBeLessThanOrEqual(3);
  expect.soft(m.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(m.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(m.pctUppercaseText, `${label}: text in capitals`).toBeLessThanOrEqual(10);
  expect.soft(m.sideways, `${label}: page scrolls sideways`).toBe(false);
  if (width !== undefined && width <= 390) {
    expect.soft(m.controlsOnFirstScreen, `${label}: controls on a phone's first screen`).toBeLessThanOrEqual(15);
  }
}

let counter = 0;
async function makePack(page: Page, role: 'customer_alpha' | 'run_staff' = 'customer_alpha') {
  counter += 1;
  const code = `G3-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders(role),
    data: {
      styleCode: code,
      styleName: `Gate 3 hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const created = ((await res.json()) as { project: TechPackProject }).project;
  if (role === 'customer_alpha') {
    // Submit once so Step 7 (Samples and fit) is unlocked across all 7-step gate checks.
    const sub = await page.request.post(`/api/v1/projects/${created.id}/submissions`, {
      headers: devHeaders(role),
      data: { customerNotes: 'Unlock samples for Gate 3', confirmedByUser: true, includeSubmissionPdf: false },
    });
    expect(sub.status(), await sub.text()).toBe(201);
    return readPack(page, created.id);
  }
  return created;
}

async function readPack(page: Page, id: string) {
  const res = await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') });
  return ((await res.json()) as { project: TechPackProject }).project;
}

const STEP_TEST_IDS: Record<string, (view: 'simple' | 'expert') => string> = {
  'Style and sizes': () => 'style-step',
  'Measurements (POM)': (view) => (view === 'simple' ? 'measurement-step' : 'measurement-table'),
  'Materials (BOM) and colours': () => 'materials-step',
  'Sewing, artwork and labels': () => 'sewing-step',
  Drawings: () => 'drawings-step',
  'Markets and rules': () => 'markets-step',
  'Samples and fit': () => 'samples-step',
};

async function openStepAndWait(page: Page, stepName: string, view: 'simple' | 'expert') {
  await goToStep(page, stepName);
  await setView(page, view);
  await expect(page.getByRole('heading', { level: 2, name: stepName, exact: true })).toBeVisible();
  const testId = STEP_TEST_IDS[stepName]?.(view);
  if (testId) await page.getByTestId(testId).waitFor();
  await expect(page.locator(PANEL).getByText(/^Loading /)).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function openImport(page: Page) {
  await page.locator(BAR).getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
  await expect(page.getByRole('dialog', { name: 'Bring in a file' })).toBeVisible();
  await page.getByTestId('document-import-studio').waitFor();
}

async function closeImport(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.locator(DIALOG)).toHaveCount(0);
}

test.describe('gate 3', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set here; one project runs the gate.');
  });

  for (const width of WIDTHS) {
    test(`frame, Check and send entry, all 7 steps (Simple and Expert) and Bring in a file meet the rules at ${width}px`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000);
      await signInAs(page, 'customer_alpha');
      const pack = await makePack(page, 'customer_alpha');
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
      await openPack(page, pack.id);
      await setView(page, 'simple');

      const recorded: Record<string, ScreenMetrics> = {};

      // Editor frame (bar + step list)
      recorded.bar = await measureScreen(page, BAR);
      expectCalm(recorded.bar, `editor bar ${width}px`);
      recorded.stepsNav = await measureScreen(page, STEPS_NAV);
      expectCalm(recorded.stepsNav, `editor steps nav ${width}px`);

      // Check and send's entry (rebuilt entry in EditorFrame; Plan 4 rebuilds its body)
      if (width >= 1024) {
        const entry = page.locator(STEPS_NAV).getByRole('button', { name: /Check and send/ });
        await expect(entry).toBeVisible();
        const box = must(await entry.boundingBox(), 'Check and send entry boundingBox');
        expect.soft(box.height, `Check and send entry height at ${width}px`).toBeGreaterThanOrEqual(44);
        await entry.click();
      } else {
        await page.getByTestId('step-menu').click();
        const menu = page.getByRole('menu');
        await expect(menu).toBeVisible();
        recorded.stepMenu = await measureScreen(page, '[role="menu"]');
        expectCalm(recorded.stepMenu, `step menu ${width}px`);
        await menu.getByRole('menuitem', { name: /Check and send/ }).click();
      }
      await expect(page.getByRole('heading', { level: 2, name: 'Check and send', exact: true })).toBeVisible();

      // All 7 steps in Simple view
      for (const step of STEPS) {
        await openStepAndWait(page, step.name, 'simple');
        const panel = await measureScreen(page, PANEL);
        recorded[`simple:${step.key}`] = panel;
        expectCalm(panel, `simple ${step.name} ${width}px`);
        if (width <= 390) {
          const frame = await measureScreen(page, FRAME);
          recorded[`simpleFrame:${step.key}`] = frame;
          expect
            .soft(frame.controlsOnFirstScreen, `simple ${step.name} ${width}px: phone first screen`)
            .toBeLessThanOrEqual(15);
        }
      }

      // All 7 steps in Expert view
      await setView(page, 'expert');
      for (const step of STEPS) {
        await openStepAndWait(page, step.name, 'expert');
        const panel = await measureScreen(page, PANEL);
        recorded[`expert:${step.key}`] = panel;
        expectCalm(panel, `expert ${step.name} ${width}px`);
        if (width <= 390) {
          const frame = await measureScreen(page, FRAME);
          recorded[`expertFrame:${step.key}`] = frame;
          expect
            .soft(frame.controlsOnFirstScreen, `expert ${step.name} ${width}px: phone first screen`)
            .toBeLessThanOrEqual(15);
        }
      }

      // Bring in a file (ImportFlow)
      await openImport(page);
      recorded.import = await measureScreen(page, DIALOG);
      expectCalm(recorded.import, `Bring in a file ${width}px`, width);
      await closeImport(page);

      testInfo.annotations.push({ type: `${width}px`, description: JSON.stringify(recorded) });
    });

    test(`costing (staff only) meets the rules and passes axe in three looks at ${width}px`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000);
      await signInAs(page, 'run_staff');
      const pack = await makePack(page, 'run_staff');
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
      await openPack(page, pack.id);
      await goToStep(page, 'Costing (staff only)');
      await expect(page.getByTestId('costing-panel')).toBeVisible();
      await page.getByTestId('costing-panel').getByRole('button', { name: 'Add line' }).click();
      await page.evaluate(() => window.scrollTo(0, 0));

      const panel = await measureScreen(page, PANEL);
      expectCalm(panel, `costing ${width}px`);
      if (width <= 390) {
        const frame = await measureScreen(page, FRAME);
        expect.soft(frame.controlsOnFirstScreen, `costing ${width}px: phone first screen`).toBeLessThanOrEqual(15);
      }

      for (const theme of THEMES) {
        await setTheme(page, theme);
        expect(await axeViolations(page, [PANEL]), `costing ${width}px ${theme}`).toEqual([]);
      }
      testInfo.annotations.push({ type: `costing-${width}px`, description: JSON.stringify(panel) });
    });

    test(`axe finds nothing on frame, all 7 steps (Simple and Expert) and Bring in a file at ${width}px in three looks`, async ({
      page,
    }) => {
      test.setTimeout(240_000);
      await signInAs(page, 'customer_alpha');
      const pack = await makePack(page, 'customer_alpha');
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
      await openPack(page, pack.id);

      for (const theme of THEMES) {
        await setTheme(page, theme);
        expect(await axeViolations(page, [BAR, STEPS_NAV]), `frame ${width}px ${theme}`).toEqual([]);

        await setView(page, 'simple');
        for (const step of STEPS) {
          await openStepAndWait(page, step.name, 'simple');
          expect(await axeViolations(page, [PANEL]), `simple ${step.name} ${width}px ${theme}`).toEqual([]);
        }

        await setView(page, 'expert');
        for (const step of STEPS) {
          await openStepAndWait(page, step.name, 'expert');
          expect(await axeViolations(page, [PANEL]), `expert ${step.name} ${width}px ${theme}`).toEqual([]);
        }

        await openImport(page);
        expect(await axeViolations(page, [DIALOG]), `import ${width}px ${theme}`).toEqual([]);
        await closeImport(page);
      }
    });
  }

  test('undo works in every one of the seven steps and saves cleanly', async ({ page }) => {
    test.setTimeout(120_000);
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page, 'customer_alpha');
    await openPack(page, pack.id);
    await setView(page, 'simple');

    type StepUndoCase = { step: string; change(): Promise<void>; value(p: TechPackProject): unknown };
    const cases: StepUndoCase[] = [
      {
        step: 'Style and sizes',
        change: () => page.getByRole('textbox', { name: 'Product name' }).fill('Gate 3 Undo Name'),
        value: (p) => p.style.styleName,
      },
      {
        step: 'Measurements (POM)',
        change: async () => {
          const box = page.getByRole('textbox', { name: /^Starting size/ });
          await box.fill('63.5');
          await box.press('Tab');
        },
        value: (p) =>
          [...p.pointsOfMeasure].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0].baseSizeValue.value,
      },
      {
        step: 'Materials (BOM) and colours',
        change: async () => {
          await page.getByTestId('btn-add-fabric').click();
          await page.keyboard.press('Escape');
        },
        value: (p) => (p.materials ?? []).length,
      },
      {
        step: 'Sewing, artwork and labels',
        change: async () => {
          await page.getByRole('button', { name: 'Add a sewing step' }).click();
          await page.keyboard.press('Escape');
        },
        value: (p) => p.constructionSpecs.length,
      },
      {
        step: 'Drawings',
        change: async () => {
          await page.getByRole('textbox', { name: 'New section title' }).fill('Gate 3 undo section');
          await page.getByRole('button', { name: 'Add section' }).click();
        },
        value: (p) => p.customSections.length,
      },
      {
        step: 'Markets and rules',
        change: () => page.getByRole('checkbox', { name: 'European Union' }).check(),
        value: (p) => (p.compliance?.targetMarkets ?? []).join(','),
      },
      {
        step: 'Samples and fit',
        change: () => page.getByRole('button', { name: /Add 3D file/ }).click(),
        value: (p) => (p.threeDLinks ?? []).length,
      },
    ];

    for (const item of cases) {
      const before = item.value(await readPack(page, pack.id));
      await openStepAndWait(page, item.step, 'simple');
      await item.change();
      // Leave the step and come back so browser input-undo cannot mask the pack undo list.
      await goToStep(page, item.step === 'Drawings' ? 'Markets and rules' : 'Drawings');
      await openStepAndWait(page, item.step, 'simple');
      await page.getByRole('heading', { level: 2 }).first().click();
      await page.keyboard.press('ControlOrMeta+z');
      await page
        .locator(BAR)
        .getByRole('button', { name: /^Save$|^Try saving again$/ })
        .click();
      await expect(page.locator(BAR).getByText('Saved', { exact: true })).toBeVisible();
      expect(item.value(await readPack(page, pack.id)), `undo saved for ${item.step}`).toEqual(before);
    }
  });

  test('motion takes 220ms normally and 0ms under reduced motion', async ({ page }) => {
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page, 'customer_alpha');
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPack(page, pack.id);
    const duration = () => page.locator(PANEL).evaluate((el) => getComputedStyle(el).animationDuration);

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await goToStep(page, STEPS[1].name);
    expect(await duration()).toBe('0.22s');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await goToStep(page, STEPS[2].name);
    expect(parseFloat(await duration())).toBeLessThanOrEqual(0.00001);
  });

  test('one keystroke paints in under 100ms on a 210-measurement pack', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await signInAs(page, 'customer_alpha');
    const id = await createLargePack(page, 210);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPack(page, id);
    await openStepAndWait(page, 'Measurements (POM)', 'expert');

    await page.locator('[data-cell="POM_001:tolerancePlus"]').click();
    await page.keyboard.press('Enter');
    const timings = await page.evaluate(async () => {
      const box = document.activeElement as HTMLInputElement;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (!setValue) throw new Error('HTMLInputElement value setter missing');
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
    testInfo.annotations.push({ type: 'keystroke-ms', description: timings.map((ms) => ms.toFixed(1)).join(', ') });
    expect(Math.max(...timings)).toBeLessThan(100);
  });
});
