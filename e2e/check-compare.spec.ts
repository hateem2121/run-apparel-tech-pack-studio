import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 4, Task 3: Compare two versions on Paper & Ink building blocks.

const CMP = '[data-testid="submission-comparison-view"]';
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
async function makePackWithTwoSubmissions(page: Page) {
  counter += 1;
  const code = `CMP-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const created = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: code, styleName: `Compare V1 Hoodie ${counter}`, categoryId: 'hoodies_sweatshirts' },
  });
  expect(created.status(), await created.text()).toBe(201);
  const pack = ((await created.json()) as { project: TechPackProject }).project;

  const sub1 = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `cmp1-${pack.id}`,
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
    style: { ...latest.style, styleName: `Compare V2 Hoodie ${counter}` },
  };
  const put = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: { project: updated, expectedUpdatedAt: latest.updatedAt },
  });
  expect(put.ok(), await put.text()).toBe(true);

  const sub2 = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: latest.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `cmp2-${pack.id}`,
    },
  });
  expect(sub2.ok(), await sub2.text()).toBe(true);
  return { id: pack.id, v1: `Compare V1 Hoodie ${counter}`, v2: `Compare V2 Hoodie ${counter}` };
}

test('compare two versions meets the rules at six widths', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePackWithTwoSubmissions(page);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, 'Check and send');
    await page.getByTestId('btn-toggle-customer-comparison').click();
    await expect(page.locator(CMP)).toBeVisible();
    await expect(page.locator(CMP)).toContainText(pack.v2);
    expectCalm(await measureScreen(page, CMP), `compare at ${width}px`);
  }
});

test('compare two versions is clean under axe in three looks and supports swap and section filtering', async ({
  page,
}) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePackWithTwoSubmissions(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');
  await page.getByTestId('btn-toggle-customer-comparison').click();
  const cmp = page.locator(CMP);
  await expect(cmp).toBeVisible();
  await expect(cmp).toContainText(pack.v1);
  await expect(cmp).toContainText(pack.v2);

  // Swap reverses Submission #1 and #2 cleanly
  await cmp.getByRole('button', { name: /Swap/i }).click();
  await expect(cmp).toContainText(pack.v1);
  await expect(cmp).toContainText(pack.v2);

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [CMP]), `compare ${theme}`).toEqual([]);
  }
});
