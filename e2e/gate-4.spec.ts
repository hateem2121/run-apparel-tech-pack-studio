import { expect, type Page, test } from '@playwright/test';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createUserTraceableNumber, type TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 4, Task 6: Gate 4. Verifies every screen Plan 4 rebuilt — Check and send,
// 5-step Send for review, Submission feedback drawer, Compare two versions, and
// Factory PDF Studio — at 6 widths and in 3 looks, with phone first screens at
// 15 controls or fewer, plus the factory-person phone reading-copy check and
// SUB #N printed beside Rev on every page of a submitted factory PDF.

const WIDTHS = [320, 390, 640, 768, 1280, 1440];
const THEMES = ['light', 'dark', 'high-contrast'] as const;
const FRAME = '[data-testid="editor-frame"]';
const PANEL = '[data-testid="step-panel"]';
const DIALOG = '[role="dialog"]';
const CMP = '[data-testid="submission-comparison-view"]';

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
    expect.soft(m.controlsOnFirstScreen, `${label}: phone first screen`).toBeLessThanOrEqual(15);
  }
}

let counter = 0;
async function seedTwoSubmissionPack(page: Page, includePdf = false) {
  counter += 1;
  const code = `G4-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const createRes = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: code, styleName: `Gate 4 Hoodie ${counter}`, categoryId: 'hoodies_sweatshirts' },
  });
  expect(createRes.status(), await createRes.text()).toBe(201);
  let pack = ((await createRes.json()) as { project: TechPackProject }).project;
  const now = new Date().toISOString();
  const actor = pack.ownerUserId;

  // Set realistic chest measurement (58 cm)
  pack = {
    ...pack,
    pointsOfMeasure: pack.pointsOfMeasure.map((pom, idx) =>
      idx === 0
        ? {
            ...pom,
            baseSizeValue: createUserTraceableNumber(58, actor, now),
            toleranceMinus: createUserTraceableNumber(-0.5, actor, now),
            tolerancePlus: createUserTraceableNumber(0.5, actor, now),
          }
        : pom,
    ),
  };
  const save1 = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: pack, expectedUpdatedAt: pack.updatedAt },
  });
  expect(save1.ok(), await save1.text()).toBe(true);
  pack = ((await save1.json()) as { project: TechPackProject }).project;

  // Submission #1
  const sub1Res = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `g4-sub1-${pack.id}`,
    },
  });
  expect(sub1Res.ok(), await sub1Res.text()).toBe(true);
  const sub1Id = ((await sub1Res.json()) as { submission: { id: string } }).submission.id;

  // Staff feedback on Submission #1
  await page.request.post(`/api/v1/submissions/${sub1Id}/start-review`, {
    headers: devHeaders('run_staff'),
    data: {},
  });
  const fbRes = await page.request.post(`/api/v1/submissions/${sub1Id}/feedback`, {
    headers: devHeaders('run_staff'),
    data: {
      sectionId: 'measurements',
      entityType: 'pom',
      entityId: pack.pointsOfMeasure[0]?.id ?? null,
      entityCodeOrLabel: pack.pointsOfMeasure[0]?.pomCode ?? 'POM-01',
      category: 'measurement_clarification',
      priority: 'high',
      description: 'Confirm chest width for relaxed fit.',
      requestedCorrection: 'Update to 59.5 cm.',
    },
  });
  expect(fbRes.ok(), await fbRes.text()).toBe(true);

  // Update chest to 59.5 cm + style name for Submission #2
  const latestRes = await page.request.get(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
  });
  pack = ((await latestRes.json()) as { project: TechPackProject }).project;
  pack = {
    ...pack,
    style: { ...pack.style, styleName: `Gate 4 Hoodie ${counter} Relaxed` },
    pointsOfMeasure: pack.pointsOfMeasure.map((pom, idx) =>
      idx === 0 ? { ...pom, baseSizeValue: createUserTraceableNumber(59.5, actor, now) } : pom,
    ),
  };
  const save2 = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: pack, expectedUpdatedAt: pack.updatedAt },
  });
  expect(save2.ok(), await save2.text()).toBe(true);
  pack = ((await save2.json()) as { project: TechPackProject }).project;

  // Submission #2
  const sub2Res = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      previousSubmissionId: sub1Id,
      includeSubmissionPdf: includePdf,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `g4-sub2-${pack.id}`,
    },
  });
  expect(sub2Res.ok(), await sub2Res.text()).toBe(true);
  const sub2Id = ((await sub2Res.json()) as { submission: { id: string } }).submission.id;

  return { pack, sub1Id, sub2Id };
}

test.describe('gate 4', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set here; one project runs the gate.');
  });

  for (const width of WIDTHS) {
    test(`Check and send, Send flow, Feedback drawer, Compare versions and Factory PDF meet the rules at ${width}px`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000);
      await signInAs(page, 'customer_alpha');
      const { pack } = await seedTwoSubmissionPack(page, false);
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
      await openPack(page, pack.id);
      await setView(page, 'simple');

      const recorded: Record<string, ScreenMetrics> = {};

      // 1. Check and send
      await goToStep(page, 'Check and send');
      await expect(page.getByTestId('customer-submission-studio')).toBeVisible();
      await expect(page.getByTestId('customer-submission-row-2')).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      recorded.checkSend = await measureScreen(page, PANEL);
      expectCalm(recorded.checkSend, `Check and send ${width}px`);
      if (width <= 390) {
        recorded.checkSendFrame = await measureScreen(page, FRAME);
        expect
          .soft(recorded.checkSendFrame.controlsOnFirstScreen, `Check and send frame ${width}px`)
          .toBeLessThanOrEqual(15);
      }

      // 2. Send for review dialog / sheet
      await page.getByTestId('btn-open-submission-wizard').click();
      await expect(page.getByTestId('submission-wizard-panel')).toBeVisible();
      recorded.sendFlow = await measureScreen(page, DIALOG);
      expectCalm(recorded.sendFlow, `Send for review ${width}px`, width);
      await page.keyboard.press('Escape');
      await expect(page.locator(DIALOG)).toHaveCount(0);

      // 3. Feedback drawer
      await page.getByTestId('btn-inspect-submission-1').click();
      await expect(page.getByTestId('customer-submission-inspector')).toBeVisible();
      await expect(page.getByTestId('customer-submission-inspector')).toContainText('Measurements (POM)');
      recorded.feedback = await measureScreen(page, DIALOG);
      expectCalm(recorded.feedback, `Feedback drawer ${width}px`);
      await page.keyboard.press('Escape');
      await expect(page.locator(DIALOG)).toHaveCount(0);

      // 4. Compare two versions
      await page.getByTestId('btn-toggle-customer-comparison').click();
      await expect(page.locator(CMP)).toBeVisible();
      await expect(page.locator(CMP)).toContainText('Relaxed');
      recorded.compare = await measureScreen(page, CMP);
      expectCalm(recorded.compare, `Compare two versions ${width}px`);
      await page.getByTestId('btn-toggle-customer-comparison').click();

      // 5. Factory PDF Studio (with real rendered PDF.js preview)
      await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Factory PDF' }).click();
      const canvas = page.getByTestId('pdf-preview-canvas');
      await expect(canvas).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => Number(await canvas.getAttribute('data-pdfjs-pages'))).toBeGreaterThan(0);
      await page.evaluate(() => window.scrollTo(0, 0));
      recorded.factoryPdf = await measureScreen(page, PANEL);
      expectCalm(recorded.factoryPdf, `Factory PDF ${width}px`);
      if (width <= 390) {
        recorded.factoryPdfFrame = await measureScreen(page, FRAME);
        expect
          .soft(recorded.factoryPdfFrame.controlsOnFirstScreen, `Factory PDF frame ${width}px`)
          .toBeLessThanOrEqual(15);
      }

      testInfo.annotations.push({ type: `${width}px`, description: JSON.stringify(recorded) });
    });

    test(`axe finds nothing across Plan 4 screens at ${width}px in three looks`, async ({ page }) => {
      test.setTimeout(240_000);
      await signInAs(page, 'customer_alpha');
      const { pack } = await seedTwoSubmissionPack(page, false);
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
      await openPack(page, pack.id);
      await setView(page, 'simple');

      await goToStep(page, 'Check and send');
      await expect(page.getByTestId('customer-submission-row-2')).toBeVisible();
      for (const theme of THEMES) {
        await setTheme(page, theme);
        expect(await axeViolations(page, [PANEL]), `Check and send ${width}px ${theme}`).toEqual([]);
      }

      await page.getByTestId('btn-toggle-customer-comparison').click();
      await expect(page.locator(CMP)).toContainText('Relaxed');
      for (const theme of THEMES) {
        await setTheme(page, theme);
        expect(await axeViolations(page, [CMP]), `Compare ${width}px ${theme}`).toEqual([]);
      }
      await page.getByTestId('btn-toggle-customer-comparison').click();

      await page.getByTestId('btn-open-submission-wizard').click();
      await expect(page.getByTestId('submission-wizard-panel')).toBeVisible();
      for (const theme of THEMES) {
        await setTheme(page, theme);
        expect(await axeViolations(page, [DIALOG]), `Send flow ${width}px ${theme}`).toEqual([]);
      }
      await page.keyboard.press('Escape');

      await page.getByTestId('btn-inspect-submission-1').click();
      await expect(page.getByTestId('customer-submission-inspector')).toContainText('Measurements (POM)');
      for (const theme of THEMES) {
        await setTheme(page, theme);
        expect(await axeViolations(page, [DIALOG]), `Feedback ${width}px ${theme}`).toEqual([]);
      }
      await page.keyboard.press('Escape');

      await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Factory PDF' }).click();
      const canvas = page.getByTestId('pdf-preview-canvas');
      await expect(canvas).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => Number(await canvas.getAttribute('data-pdfjs-pages'))).toBeGreaterThan(0);
      for (const theme of THEMES) {
        await setTheme(page, theme);
        expect(await axeViolations(page, [PANEL]), `Factory PDF ${width}px ${theme}`).toEqual([]);
      }
    });
  }

  test('factory phone reading copy shows Submission #2 beside Rev 1.0 with 0px sideways scroll, and every submitted PDF page prints SUB #2', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await signInAs(page, 'customer_alpha');
    const { pack, sub2Id } = await seedTwoSubmissionPack(page, true);

    // 1. Verify submitted PDF binary prints SUB #2 beside REV on EVERY page
    const pdfRes = await page.request.get(`/api/v1/submissions/${sub2Id}/pdf?format=json`, {
      headers: devHeaders('customer_alpha'),
    });
    expect(pdfRes.ok(), await pdfRes.text()).toBe(true);
    const { pdfBase64 } = (await pdfRes.json()) as { pdfBase64: string };
    const pdfBytes = new Uint8Array(Buffer.from(pdfBase64, 'base64'));
    const doc = await getDocument({ data: pdfBytes, disableFontFace: true, enableXfa: false }).promise;
    expect(doc.numPages).toBeGreaterThanOrEqual(2);
    for (let p = 1; p <= doc.numPages; p += 1) {
      const pdfPage = await doc.getPage(p);
      const tc = await pdfPage.getTextContent();
      const text = tc.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ');
      expect(text, `Submitted PDF page ${p} must print SUB #2 beside Rev`).toMatch(/REV:.*SUB #2/);
    }
    await doc.cleanup();

    // 2. Open submitted HTML Reading Copy at 390x844 phone width
    const readingRes = await page.request.get(`/api/v1/submissions/${sub2Id}/reading-copy`, {
      headers: devHeaders('customer_alpha'),
    });
    expect(readingRes.ok(), await readingRes.text()).toBe(true);
    const { html } = (await readingRes.json()) as { html: string; fileName: string };
    expect(html.startsWith('<!doctype html>')).toBe(true);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.setContent(html, { waitUntil: 'load' });

    await expect(page.locator('header')).toContainText(pack.style.styleCode);
    await expect(page.locator('header')).toContainText('Submission #2');
    await expect(page.locator('header')).toContainText(/Rev\s+\d+\.\d+/);
    await expect(page.locator('nav')).toContainText('Measurements (POM)');

    // Zero sideways page scroll on a 390px phone
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(sideways, 'Reading copy page must not scroll sideways at 390px').toBe(false);

    // Tap measurements link in contents and read the key 59.50 cm chest measurement
    await page.locator('nav li').filter({ hasText: 'Measurements (POM)' }).locator('a').first().click();
    await expect(page.locator('main')).toContainText('59.50');
  });
});
