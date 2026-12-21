import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 4, Task 5: Check and send, 5-step Send for review flow, feedback reply,
// revision restore confirmation, and withdrawal confirmation on Paper & Ink.

const PANEL = '[data-testid="step-panel"]';
const FRAME = '[data-testid="editor-frame"]';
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
async function makePack(page: Page, styleName?: string) {
  counter += 1;
  const code = `CS5-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: styleName ?? `Check & Send Hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

test('Check and send meets the rules at six widths with 15 or fewer controls on phones and no shouty jargon', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, 'Check and send');
    await expect(page.getByTestId('customer-submission-studio')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));

    expectCalm(await measureScreen(page, PANEL), `Check and send at ${width}px`);
    if (width <= 390) {
      const frame = await measureScreen(page, FRAME);
      expect
        .soft(frame.controlsOnFirstScreen, `Check and send at ${width}px: phone first screen`)
        .toBeLessThanOrEqual(15);
    }
    const text = await page.locator(PANEL).innerText();
    expect.soft(text).not.toMatch(/CRITICAL ERROR|IMMUTABLE SNAPSHOT|READY FOR SUBMISSION|\[ERROR\]|\[WARNING\]/);
  }
});

test('Check and send, Send for review flow, and feedback drawer are clean under axe in three looks', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page, 'Axe Check Hoodie');

  // Seed one submission with staff feedback so all three surfaces can be audited
  const subRes = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `cs5-axe-${pack.id}`,
    },
  });
  expect(subRes.ok(), await subRes.text()).toBe(true);
  const submissionId = ((await subRes.json()) as { submission: { id: string } }).submission.id;
  await page.request.post(`/api/v1/submissions/${submissionId}/start-review`, {
    headers: devHeaders('run_staff'),
    data: {},
  });
  await page.request.post(`/api/v1/submissions/${submissionId}/feedback`, {
    headers: devHeaders('run_staff'),
    data: {
      sectionId: 'measurements',
      entityType: 'pom',
      entityId: pack.pointsOfMeasure[0]?.id ?? null,
      entityCodeOrLabel: pack.pointsOfMeasure[0]?.pomCode ?? 'POM-01',
      category: 'measurement_clarification',
      priority: 'high',
      description: 'Please double check chest tolerance.',
      requestedCorrection: 'Confirm +/- 1.0 cm tolerance.',
    },
  });

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');
  await expect(page.getByTestId('customer-submission-studio')).toBeVisible();

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [PANEL]), `Check and send ${theme}`).toEqual([]);
  }

  // Send for review dialog axe check
  await page.getByTestId('btn-open-submission-wizard').click();
  await expect(page.getByRole('dialog', { name: 'Send for review' })).toBeVisible();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, ['[role="dialog"]']), `Send dialog ${theme}`).toEqual([]);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Send for review' })).toBeHidden();

  // Feedback drawer axe check
  await page.getByTestId('btn-inspect-submission-1').click();
  await expect(page.getByTestId('customer-submission-inspector')).toBeVisible();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, ['[role="dialog"]']), `Feedback sheet ${theme}`).toEqual([]);
  }
});

test('Check and send jumps from missing item, confirms version restore, submits with receipt downloads, replies to feedback, and confirms withdrawal', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Full end-to-end flow once is enough');
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page, 'Flow Test Hoodie');

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');

  // 1. Missing item jumps to its step
  const firstFinding = page.getByTestId('check-finding-button').first();
  if (await firstFinding.isVisible()) {
    await firstFinding.click();
    await expect(page.getByRole('heading', { level: 2, name: 'Check and send', exact: true })).toBeHidden();
    await goToStep(page, 'Check and send');
  }

  // 2. Save a revision snapshot and verify Restore asks in a Dialog (not window.confirm)
  await page.getByLabel('Revision snapshot notes').fill('Before proto 1');
  await page.getByRole('button', { name: 'Save snapshot', exact: true }).click();
  await expect(page.getByText('Before proto 1')).toBeVisible({ timeout: 10_000 });
  await page
    .getByRole('button', { name: /^Restore/ })
    .first()
    .click();
  const restoreDialog = page.getByRole('dialog', { name: /Restore saved version/i });
  await expect(restoreDialog).toBeVisible();
  await restoreDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(restoreDialog).toBeHidden();

  // 3. Complete 5-step Send for review flow and download both PDF + reading copy from Receipt
  await page.getByTestId('btn-open-submission-wizard').click();
  await page.getByTestId('btn-wizard-next-2').click();
  await page.getByTestId('btn-wizard-next-3').click();
  await page.getByTestId('input-submission-notes').fill('Ready for round 1 fit review.');
  await expect(page.getByRole('group', { name: 'Which steps should staff check first? (optional)' })).toBeVisible();
  await page.getByTestId('btn-wizard-next-4').click();
  await page.getByTestId('checkbox-confirm-submission').check();
  await page.getByTestId('btn-commit-submission').click();

  const receipt = page.getByTestId('submission-receipt-panel');
  await expect(receipt).toBeVisible({ timeout: 30_000 });
  await expect(receipt).toContainText('Submission #1');

  const pdfDlPromise = page.waitForEvent('download');
  await receipt.getByRole('button', { name: /Download submitted PDF/i }).click();
  expect((await pdfDlPromise).suggestedFilename()).toMatch(/\.pdf$/i);

  const htmlDlPromise = page.waitForEvent('download');
  await receipt.getByRole('button', { name: /Download reading copy/i }).click();
  expect((await htmlDlPromise).suggestedFilename()).toMatch(/Reading_copy\.html$/i);

  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Send for review' })).toBeHidden();

  // 4. Staff adds feedback -> customer opens View feedback, replies, and jumps to measurement
  const subsRes = await page.request.get(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
  });
  const sub1 = ((await subsRes.json()) as { submissions: Array<{ id: string }> }).submissions[0];
  await page.request.post(`/api/v1/submissions/${sub1.id}/start-review`, {
    headers: devHeaders('run_staff'),
    data: {},
  });
  const fbRes = await page.request.post(`/api/v1/submissions/${sub1.id}/feedback`, {
    headers: devHeaders('run_staff'),
    data: {
      sectionId: 'measurements',
      entityType: 'pom',
      entityId: pack.pointsOfMeasure[0]?.id ?? null,
      entityCodeOrLabel: pack.pointsOfMeasure[0]?.pomCode ?? 'POM-01',
      category: 'measurement_clarification',
      priority: 'high',
      description: 'Confirm chest half-width at 2.5 cm below armhole.',
      requestedCorrection: 'Update measurement note.',
    },
  });
  expect(fbRes.ok(), await fbRes.text()).toBe(true);
  const fbId = ((await fbRes.json()) as { feedbackItem: { id: string } }).feedbackItem.id;
  await page.request.post(`/api/v1/submissions/${sub1.id}/decisions`, {
    headers: devHeaders('run_staff'),
    data: {
      decision: 'revision_requested',
      rationale: 'Please clarify chest measurement.',
      associatedFeedbackIds: [fbId],
    },
  });

  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByTestId('btn-inspect-submission-1').click();
  const inspector = page.getByTestId('customer-submission-inspector');
  await expect(inspector).toBeVisible();
  await expect(inspector).toContainText('Measurements (POM)');
  await expect(inspector).toContainText('Confirm chest half-width');

  // Reply to feedback
  await inspector.getByRole('button', { name: /Reply type/i }).click();
  await page.getByRole('option', { name: 'I fixed this' }).click();
  await page.getByTestId(`input-customer-feedback-response-${fbId}`).fill('Updated chest note in working draft.');
  await page.getByTestId(`btn-submit-customer-response-${fbId}`).click();
  await expect(inspector).toContainText('Reply saved.');
  await expect(inspector).toContainText('Updated chest note in working draft.');

  // Jump to measurement from feedback drawer
  await page.getByTestId(`btn-jump-to-draft-${fbId}`).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Measurements (POM)', exact: true })).toBeVisible();

  // 5. Return to Check and send and withdraw Submission #1 via confirmation Dialog
  await goToStep(page, 'Check and send');
  await page.getByTestId('customer-submission-row-1').getByRole('button', { name: /^More/ }).click();
  await page.getByRole('menuitem', { name: 'Withdraw submission' }).click();
  const withdrawDialog = page.getByRole('dialog', { name: /Take round #1 out of review/i });
  await expect(withdrawDialog).toBeVisible();
  await withdrawDialog
    .getByRole('textbox', { name: /Why are you withdrawing/i })
    .fill('Need to adjust shoulder slope first.');
  await withdrawDialog.getByRole('button', { name: 'Confirm withdrawal', exact: true }).click();
  await expect(withdrawDialog).toBeHidden();
  await expect(page.getByTestId('customer-submission-row-1')).toContainText('Withdrawn');
});

test('saved revision buttons expose revision labels, rollback preview uses semantic diff and h3, and repeat Compare moves heading focus', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Full revision accessibility check once is enough');
  test.setTimeout(90_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page, 'Rollback A11y Hoodie V1');

  // Create two saved revision snapshots and then update the working draft so both diffs have visible field changes
  const saveRev1 = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: {
      project: { ...pack, style: { ...pack.style, styleName: 'Rollback A11y Hoodie V1' } },
      expectedUpdatedAt: pack.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Proto 1 baseline',
    },
  });
  expect(saveRev1.ok(), await saveRev1.text()).toBe(true);
  const rev1Proj = ((await saveRev1.json()) as { project: TechPackProject }).project;

  const saveRev2 = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: {
      project: { ...rev1Proj, style: { ...rev1Proj.style, styleName: 'Rollback A11y Hoodie V2' } },
      expectedUpdatedAt: rev1Proj.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Proto 2 fit update',
    },
  });
  expect(saveRev2.ok(), await saveRev2.text()).toBe(true);
  const rev2Proj = ((await saveRev2.json()) as { project: TechPackProject }).project;

  const updateDraft = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: {
      project: { ...rev2Proj, style: { ...rev2Proj.style, styleName: 'Rollback A11y Hoodie V3 Draft' } },
      expectedUpdatedAt: rev2Proj.updatedAt,
      saveRevisionSnapshot: false,
    },
  });
  expect(updateDraft.ok(), await updateDraft.text()).toBe(true);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Check and send');
  await expect(page.getByTestId('customer-submission-studio')).toBeVisible();

  // 1. Saved revision Compare and Restore buttons have unique revision-specific aria-labels starting with visible text
  const compareRev1 = page.getByTestId(`btn-compare-revision-${rev1Proj.revisionNumber}`);
  const compareRev2 = page.getByTestId(`btn-compare-revision-${rev2Proj.revisionNumber}`);
  const restoreRev1 = page.getByTestId(`btn-restore-revision-${rev1Proj.revisionNumber}`);
  await expect(compareRev1).toHaveAttribute(
    'aria-label',
    `Compare ${rev1Proj.revisionLabel} (Rev #${rev1Proj.revisionNumber})`,
  );
  await expect(compareRev2).toHaveAttribute(
    'aria-label',
    `Compare ${rev2Proj.revisionLabel} (Rev #${rev2Proj.revisionNumber})`,
  );
  await expect(restoreRev1).toHaveAttribute(
    'aria-label',
    `Restore ${rev1Proj.revisionLabel} (Rev #${rev1Proj.revisionNumber})`,
  );

  // 2. First Compare click opens panel and focuses its h3 heading; second Compare click while already open re-focuses it
  await compareRev1.click();
  const cmp = page.getByTestId('submission-comparison-view');
  await expect(cmp).toBeVisible();
  const cmpHeading = cmp.getByRole('heading', { level: 3, name: 'Compare two versions' });
  await expect(cmpHeading).toBeFocused();
  await expect(cmp.locator('dl dt').first()).toBeVisible();
  await expect(cmp.locator('dl dd del').first()).toContainText('Rollback A11y Hoodie V1');
  await expect(cmp.locator('dl dd ins').first()).toContainText('Rollback A11y Hoodie V3 Draft');

  await compareRev2.focus();
  await expect(compareRev2).toBeFocused();
  await compareRev2.press('Enter');
  await expect(cmpHeading).toBeFocused();
  await expect(cmp.locator('dl dd del').first()).toContainText('Rollback A11y Hoodie V2');

  // 3. Rollback confirmation dialog renders h3 preview heading and semantic <dl>/<dt>/<dd>/<del>/<ins>
  await restoreRev1.click();
  const restoreDialog = page.getByRole('dialog', { name: /Restore saved version/i });
  await expect(restoreDialog).toBeVisible();
  await expect(restoreDialog.getByRole('heading', { level: 3, name: 'What will change in your draft' })).toBeVisible();
  const preview = restoreDialog.getByTestId('restore-diff-preview');
  await preview.locator('details summary').first().click();
  await expect(preview.locator('dl dt').first()).toHaveText('Before');
  await expect(preview.locator('dl dd del').first()).toContainText('Rollback A11y Hoodie V3 Draft');
  await expect(preview.locator('dl dd ins').first()).toContainText('Rollback A11y Hoodie V1');
  expect(await axeViolations(page, ['[role="dialog"]']), 'Restore dialog axe').toEqual([]);
  await restoreDialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(restoreDialog).toBeHidden();
});
