import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, signInAs } from './support/studio.ts';

// Plan 5, Task 1: guards what today's Staff Review Queue and Staff Review Workspace
// actually do, proved through real API state and browser interactions. Must pass
// before and after every Plan 5 rebuild.

let counter = 0;
async function seedSubmittedPack(page: Page, styleName?: string) {
  counter += 1;
  const code = `RVG-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: styleName ?? `Review guard hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const pack = ((await res.json()) as { project: TechPackProject }).project;

  const subRes = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      title: `${code} — Round 1`,
      customerNotes: 'Please check chest width and front drawing.',
      includeSubmissionPdf: true,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `rvg-sub1-${pack.id}`,
    },
  });
  expect(subRes.ok(), await subRes.text()).toBe(true);
  const sub1 = ((await subRes.json()) as { submission: { id: string; submissionSequence: number } }).submission;
  return { pack, sub1 };
}

test('staff review queue searches, assigns to self, and opens review workspace', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'API guard; once is enough');
  const { pack, sub1 } = await seedSubmittedPack(page, 'Queue Guard Fleece');

  await signInAs(page, 'run_staff');
  await page.goto('/?view=review-queue');
  await expect(page.getByTestId('staff-review-queue')).toBeVisible();

  await page.getByTestId('input-queue-search').fill(pack.style.styleCode);
  const row = page.getByTestId(`queue-row-${sub1.id}`);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await expect(row).toContainText('Queue Guard Fleece');

  await row.getByRole('button', { name: 'Assign to me' }).click();
  await expect(row).toContainText(/Marcus Chen|Reviewer/i, { timeout: 10_000 });

  await page.getByTestId(`btn-open-review-workspace-${sub1.id}`).click();
  await expect(page.getByTestId('staff-review-workspace')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('staff-review-workspace')).toContainText(pack.style.styleCode);
});

test('staff review workspace starts review, pins POM and drawing feedback, verifies resolved, accepts technical review without factory approval, and downloads files', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Full workflow guard; once is enough');
  test.setTimeout(90_000);
  const { pack, sub1 } = await seedSubmittedPack(page, 'Workspace Guard Jacket');

  await signInAs(page, 'run_staff');
  await page.goto(`/review-queue/${sub1.id}`);
  await expect(page.getByTestId('staff-review-workspace')).toBeVisible({ timeout: 10_000 });

  // 1. Start technical review
  await page.getByTestId('btn-start-technical-review').click();
  await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/In Review/i, { timeout: 10_000 });

  // 2. Pin feedback to first POM row and save
  await page.getByTestId('review-nav-measurements').click();
  const firstPomCode = pack.pointsOfMeasure[0].pomCode;
  await page.getByTestId(`btn-pin-pom-${firstPomCode}`).click();
  await page.getByTestId('input-staff-feedback-description').fill('Verify chest width allowance.');
  await page.getByTestId('input-staff-feedback-correction').fill('Confirm 58 cm at M.');
  await page.getByTestId('btn-submit-staff-feedback').click();
  await expect(page.getByTestId('staff-feedback-composer')).toContainText('Feedback saved.', { timeout: 10_000 });

  // Verify saved via API and get feedback ID
  const detailAfterFb = await (
    await page.request.get(`/api/v1/submissions/${sub1.id}`, { headers: devHeaders('run_staff') })
  ).json();
  expect(detailAfterFb.feedbackItems.length).toBeGreaterThanOrEqual(1);
  const fbId = detailAfterFb.feedbackItems[0].id as string;

  // 3. Pin feedback on 2D drawing overlay (non-destructive)
  await page.getByTestId('review-nav-drawings').click();
  const svg = page.getByTestId('review-drawing-overlay-svg');
  await expect(svg).toBeVisible();
  await svg.click({ position: { x: 120, y: 100 } });
  await page.getByTestId('input-staff-feedback-description').fill('Check hood seam topstitch callout.');
  await page.getByTestId('btn-submit-staff-feedback').click();
  await expect(page.getByTestId('staff-feedback-composer')).toContainText('Feedback saved.', { timeout: 10_000 });

  // 4. Verify feedback item resolved
  await page.getByTestId(`btn-verify-feedback-${fbId}`).click();
  await expect
    .poll(async () => {
      const res = await (
        await page.request.get(`/api/v1/submissions/${sub1.id}`, { headers: devHeaders('run_staff') })
      ).json();
      return res.feedbackItems.find((item: { id: string }) => item.id === fbId)?.reviewerVerificationStatus;
    })
    .toBe('verified_resolved');

  // 5. Record Accept technical review decision and verify factory approval stays explicit NOT approved
  await page.getByTestId('select-review-decision').selectOption('staff_accepted');
  await page
    .getByTestId('input-review-decision-rationale')
    .fill('Technical specification is clear for proto sampling.');
  await page.getByTestId('btn-record-review-decision').click();
  await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/Staff Accepted/i, { timeout: 10_000 });
  await expect(page.getByTestId('review-workspace-factory-approval-badge')).toContainText(
    /Not .*factory approved|Not approved for factory/i,
  );

  // 6. Downloads: Original PDF & Review Summary PDF
  const downloadsSummary = page.locator('summary', { hasText: 'Downloads' });
  if (await downloadsSummary.isVisible()) {
    await downloadsSummary.click();
  }
  const origPdfPromise = page.waitForEvent('download');
  await page.getByTestId('btn-download-submitted-pdf').click();
  expect((await origPdfPromise).suggestedFilename()).toMatch(/\.pdf$/i);

  const summaryPdfPromise = page.waitForEvent('download');
  await page.getByTestId('btn-download-review-summary-pdf').click();
  expect((await summaryPdfPromise).suggestedFilename()).toMatch(/\.pdf$/i);
});
