import { expect, test, type Page } from '@playwright/test';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, setTheme, signInAs } from './support/studio.ts';
import { createUserTraceableNumber, type TechPackProject } from '../src/domain/schemas.ts';

// Plan 5, Task 4: Gate 5. Verifies every screen Plan 5 rebuilt — Staff review
// queue, More filters drawer, and Staff review workspace (Overview,
// Measurements, Drawings overlay, Compare rounds, Feedback composer, Review
// decision) — at 6 widths and in 3 looks, with phone first screens at 15
// controls or fewer, plus strict Technical Review vs Factory Approval separation.

const WIDTHS = [320, 390, 640, 768, 1280, 1440];
const THEMES = ['light', 'dark', 'high-contrast'] as const;
const QUEUE = '[data-testid="staff-review-queue"]';
const WORKSPACE = '[data-testid="staff-review-workspace"]';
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
    expect.soft(m.controlsOnFirstScreen, `${label}: phone first screen`).toBeLessThanOrEqual(15);
  }
}

let counter = 0;
async function seedGate5Fixture(page: Page) {
  counter += 1;
  const code = `G5-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const createRes = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: `Gate 5 Fleece Hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(createRes.status(), await createRes.text()).toBe(201);
  let pack = ((await createRes.json()) as { project: TechPackProject }).project;
  const now = new Date().toISOString();
  const actor = pack.ownerUserId;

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

  const sub1Res = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      title: `${code} — Submission #1`,
      customerNotes: 'Initial proto pack.',
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `g5-s1-${pack.id}`,
    },
  });
  expect(sub1Res.ok(), await sub1Res.text()).toBe(true);
  const sub1Id = ((await sub1Res.json()) as { submission: { id: string } }).submission.id;

  await page.request.post(`/api/v1/submissions/${sub1Id}/start-review`, {
    headers: devHeaders('run_staff'),
    data: {},
  });
  await page.request.post(`/api/v1/submissions/${sub1Id}/decisions`, {
    headers: devHeaders('run_staff'),
    data: {
      decision: 'revision_requested',
      rationale: 'Widen chest to 59.5 cm.',
      idempotencyKey: `g5-d1-${sub1Id}`,
    },
  });

  const latestRes = await page.request.get(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
  });
  pack = ((await latestRes.json()) as { project: TechPackProject }).project;
  pack = {
    ...pack,
    style: { ...pack.style, styleName: `Gate 5 Fleece Hoodie ${counter} Relaxed` },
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

  const sub2Res = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      title: `${code} — Submission #2`,
      customerNotes: 'Widened chest to 59.5 cm as requested.',
      previousSubmissionId: sub1Id,
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `g5-s2-${pack.id}`,
    },
  });
  expect(sub2Res.ok(), await sub2Res.text()).toBe(true);
  const sub2Id = ((await sub2Res.json()) as { submission: { id: string } }).submission.id;

  return { pack, sub1Id, sub2Id };
}

async function selectSection(page: Page, width: number, id: string) {
  if (width < 1024) {
    await page.getByLabel('Review section').selectOption(id);
  } else {
    await page.getByTestId(`review-nav-${id}`).click();
  }
}

test.describe('gate 5', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set here; one project runs the gate.');
  });

  for (const width of WIDTHS) {
    test(`Review queue and Staff review workspace meet the rules at ${width}px`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const { sub2Id } = await seedGate5Fixture(page);
      await signInAs(page, 'run_staff');
      await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });

      const recorded: Record<string, ScreenMetrics> = {};

      // 1. Review queue
      await page.goto('/?view=review-queue');
      await expect(page.locator(QUEUE)).toBeVisible();
      await expect(page.getByText('Loading submissions…')).toHaveCount(0);
      await page.evaluate(() => window.scrollTo(0, 0));
      recorded.reviewQueue = await measureScreen(page, QUEUE);
      expectCalm(recorded.reviewQueue, `Review queue ${width}px`, width);
      if (width <= 390) {
        recorded.reviewQueueViewport = await measureScreen(page);
        expect.soft(
          recorded.reviewQueueViewport.controlsOnFirstScreen,
          `Review queue full viewport ${width}px`,
        ).toBeLessThanOrEqual(15);
      }

      // 2. Staff review workspace — Overview
      await page.goto(`/review-queue/${sub2Id}`);
      await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      recorded.workspaceOverview = await measureScreen(page, WORKSPACE);
      expectCalm(recorded.workspaceOverview, `Workspace overview ${width}px`, width);
      if (width <= 390) {
        recorded.workspaceViewport = await measureScreen(page);
        expect.soft(
          recorded.workspaceViewport.controlsOnFirstScreen,
          `Workspace full viewport ${width}px`,
        ).toBeLessThanOrEqual(15);
      }

      // 3. Measurements
      await selectSection(page, width, 'measurements');
      await expect(page.getByRole('heading', { name: 'Measurements' })).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      recorded.workspaceMeasurements = await measureScreen(page, WORKSPACE);
      expectCalm(recorded.workspaceMeasurements, `Workspace measurements ${width}px`, width);

      // 4. Drawings
      await selectSection(page, width, 'drawings');
      await expect(page.getByTestId('review-drawing-overlay-svg')).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      recorded.workspaceDrawings = await measureScreen(page, WORKSPACE);
      expectCalm(recorded.workspaceDrawings, `Workspace drawings ${width}px`, width);

      // 5. Compare rounds
      await selectSection(page, width, 'compare');
      await expect(page.getByTestId('submission-comparison-view')).toBeVisible({ timeout: 10_000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      recorded.workspaceCompare = await measureScreen(page, WORKSPACE);
      expectCalm(recorded.workspaceCompare, `Workspace compare ${width}px`, width);

      // 6. On compact widths, check Add feedback & Review decision Sheets
      if (width < 1024) {
        await page.getByRole('button', { name: 'Add feedback' }).click();
        await expect(page.getByRole('dialog', { name: 'Add feedback' })).toBeVisible();
        recorded.feedbackSheet = await measureScreen(page, DIALOG);
        expectCalm(recorded.feedbackSheet, `Add feedback sheet ${width}px`, width);
        await page.keyboard.press('Escape');

        await page.getByRole('button', { name: 'Review decision' }).click();
        await expect(page.getByRole('dialog', { name: 'Review decision' })).toBeVisible();
        recorded.decisionSheet = await measureScreen(page, DIALOG);
        expectCalm(recorded.decisionSheet, `Review decision sheet ${width}px`, width);
        await page.keyboard.press('Escape');
      }

      await testInfo.attach(`metrics-${width}`, {
        body: JSON.stringify(recorded, null, 2),
        contentType: 'application/json',
      });
    });
  }

  for (const theme of THEMES) {
    test(`Review queue and workspace pass axe WCAG 2.0-2.2 A/AA in ${theme}`, async ({ page }) => {
      test.setTimeout(150_000);
      const { sub2Id } = await seedGate5Fixture(page);
      await signInAs(page, 'run_staff');

      // Desktop 1280px
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto('/?view=review-queue');
      await expect(page.locator(QUEUE)).toBeVisible();
      await expect(page.getByText('Loading submissions…')).toHaveCount(0);
      await setTheme(page, theme);
      expect(await axeViolations(page, [QUEUE]), `Queue desktop ${theme}`).toEqual([]);

      await page.getByRole('button', { name: /More filters/i }).click();
      await expect(page.getByRole('dialog', { name: 'More filters' })).toBeVisible();
      expect(await axeViolations(page, [DIALOG]), `More filters ${theme}`).toEqual([]);
      await page.keyboard.press('Escape');

      await page.goto(`/review-queue/${sub2Id}`);
      await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });
      await setTheme(page, theme);
      expect(await axeViolations(page, [WORKSPACE]), `Overview desktop ${theme}`).toEqual([]);

      await page.getByTestId('review-nav-measurements').click();
      await expect(page.getByRole('heading', { name: 'Measurements' })).toBeVisible();
      expect(await axeViolations(page, [WORKSPACE]), `Measurements desktop ${theme}`).toEqual([]);

      await page.getByTestId('review-nav-drawings').click();
      await expect(page.getByTestId('review-drawing-overlay-svg')).toBeVisible();
      expect(await axeViolations(page, [WORKSPACE]), `Drawings desktop ${theme}`).toEqual([]);

      await page.getByTestId('review-nav-compare').click();
      await expect(page.getByTestId('submission-comparison-view')).toBeVisible({ timeout: 10_000 });
      expect(await axeViolations(page, [WORKSPACE]), `Compare desktop ${theme}`).toEqual([]);

      // Phone 390px
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/review-queue/${sub2Id}`);
      await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });
      await setTheme(page, theme);
      expect(await axeViolations(page, [WORKSPACE]), `Overview phone ${theme}`).toEqual([]);

      await page.getByRole('button', { name: 'Add feedback' }).click();
      await expect(page.getByRole('dialog', { name: 'Add feedback' })).toBeVisible();
      expect(await axeViolations(page, [DIALOG]), `Feedback sheet phone ${theme}`).toEqual([]);
      await page.keyboard.press('Escape');

      await page.getByRole('button', { name: 'Review decision' }).click();
      await expect(page.getByRole('dialog', { name: 'Review decision' })).toBeVisible();
      expect(await axeViolations(page, [DIALOG]), `Decision sheet phone ${theme}`).toEqual([]);
      await page.keyboard.press('Escape');
    });
  }

  test('Accepting technical review strictly keeps Factory Approval separate', async ({ page }) => {
    const { sub2Id } = await seedGate5Fixture(page);
    await signInAs(page, 'run_staff');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/review-queue/${sub2Id}`);
    await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });

    await page.getByTestId('btn-start-technical-review').click();
    await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/In Review/i, {
      timeout: 10_000,
    });

    await page.getByTestId('select-review-decision').selectOption('staff_accepted');
    await expect(page.getByTestId('staff-decision-panel')).toContainText(
      /Factory sign-off is a separate step/i,
    );
    await page.getByTestId('input-review-decision-rationale').fill(
      'Technical specification checked and accepted for proto stage.',
    );
    await page.getByTestId('btn-record-review-decision').click();

    await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/Staff Accepted/i, {
      timeout: 10_000,
    });
    await expect(page.getByTestId('review-workspace-factory-approval-badge')).toContainText(
      'Not approved for factory use',
    );

    const apiDetail = await (
      await page.request.get(`/api/v1/submissions/${sub2Id}`, { headers: devHeaders('run_staff') })
    ).json();
    expect(apiDetail.submission.submissionState).toBe('staff_accepted');
    expect(apiDetail.submission.factoryApprovalStatus).toBe('not_approved');
  });
});
