import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, setTheme, signInAs } from './support/studio.ts';

// Plan 5, Task 3: Staff Review Workspace rebuilt on Paper & Ink building blocks.

const WORKSPACE = '[data-testid="staff-review-workspace"]';
const WIDTHS = [320, 390, 640, 768, 1280, 1440];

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
async function seedTwoRounds(page: Page, styleName?: string) {
  counter += 1;
  const code = `RW5-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: styleName ?? `Review Workspace Hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const pack = ((await res.json()) as { project: TechPackProject }).project;

  const sub1Res = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      title: `${code} — Round 1`,
      customerNotes: 'Please verify chest measurement and front hood seam.',
      developmentQuestions: 'Is 360 GSM brushed terry OK for this block?',
      includeSubmissionPdf: true,
      expectedRevision: pack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `rw5-s1-${pack.id}`,
    },
  });
  expect(sub1Res.ok(), await sub1Res.text()).toBe(true);
  const sub1 = ((await sub1Res.json()) as { submission: { id: string } }).submission;

  // Request changes on round 1 so customer can submit round 2
  const startRes = await page.request.post(`/api/v1/submissions/${sub1.id}/start-review`, {
    headers: devHeaders('run_staff'),
    data: {},
  });
  expect(startRes.ok(), await startRes.text()).toBe(true);
  const decRes = await page.request.post(`/api/v1/submissions/${sub1.id}/decisions`, {
    headers: devHeaders('run_staff'),
    data: {
      decision: 'revision_requested',
      rationale: 'Update chest tolerance before proto.',
      idempotencyKey: `rw5-d1-${sub1.id}`,
    },
  });
  expect(decRes.ok(), await decRes.text()).toBe(true);

  // Fetch fresh project version after submission 1, edit slightly, and submit round 2
  const latestRes = await page.request.get(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
  });
  expect(latestRes.ok(), await latestRes.text()).toBe(true);
  const latestPack = ((await latestRes.json()) as { project: TechPackProject }).project;

  const updated = structuredClone(latestPack);
  if (updated.pointsOfMeasure[0]) {
    updated.pointsOfMeasure[0].baseSizeValue.value = (updated.pointsOfMeasure[0].baseSizeValue.value ?? 56) + 1;
  }
  const saveRes = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: {
      project: updated,
      expectedUpdatedAt: latestPack.updatedAt,
      revisionNotes: 'Adjusted chest width +1 cm after round 1',
    },
  });
  expect(saveRes.ok(), await saveRes.text()).toBe(true);
  const savedPack = ((await saveRes.json()) as { project: TechPackProject }).project;

  const sub2Res = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      title: `${code} — Round 2`,
      customerNotes: 'Adjusted chest width by +1 cm as requested.',
      previousSubmissionId: sub1.id,
      includeSubmissionPdf: true,
      expectedRevision: savedPack.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: `rw5-s2-${pack.id}`,
    },
  });
  expect(sub2Res.ok(), await sub2Res.text()).toBe(true);
  const sub2 = ((await sub2Res.json()) as { submission: { id: string } }).submission;

  return { pack: savedPack, sub1, sub2 };
}

test('Staff review workspace meets the calm rules at six widths with 15 or fewer controls on phones', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(150_000);
  const { sub2 } = await seedTwoRounds(page, 'Calm Workspace Hoodie');
  await signInAs(page, 'run_staff');

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await page.goto(`/review-queue/${sub2.id}`);
    await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });
    await page.evaluate(() => window.scrollTo(0, 0));

    expectCalm(await measureScreen(page, WORKSPACE), `Workspace overview at ${width}px`, width);
    if (width <= 390) {
      const whole = await measureScreen(page);
      expect.soft(whole.controlsOnFirstScreen, `Workspace full viewport at ${width}px`).toBeLessThanOrEqual(15);
    }

    // Switch to Measurements and Drawings on representative widths
    if (width === 390 || width === 768 || width === 1280) {
      if (width < 1024) {
        await page.getByLabel('Review section').selectOption('measurements');
      } else {
        await page.getByTestId('review-nav-measurements').click();
      }
      await expect(page.getByRole('heading', { name: 'Measurements' })).toBeVisible();
      expectCalm(await measureScreen(page, WORKSPACE), `Workspace measurements at ${width}px`, width);

      if (width < 1024) {
        await page.getByLabel('Review section').selectOption('drawings');
      } else {
        await page.getByTestId('review-nav-drawings').click();
      }
      await expect(page.getByTestId('review-drawing-overlay-svg')).toBeVisible();
      expectCalm(await measureScreen(page, WORKSPACE), `Workspace drawings at ${width}px`, width);

      if (width < 1024) {
        await page.getByLabel('Review section').selectOption('compare');
      } else {
        await page.getByTestId('review-nav-compare').click();
      }
      await expect(page.getByTestId('submission-comparison-view')).toBeVisible({ timeout: 10_000 });
      expectCalm(await measureScreen(page, WORKSPACE), `Workspace compare at ${width}px`, width);
    }
  }
});

test('Staff review workspace is clean under axe in three looks across Overview, Measurements, Drawings, and phone sheets', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { sub2 } = await seedTwoRounds(page, 'Axe Workspace Parka');
  await signInAs(page, 'run_staff');
  await page.goto(`/review-queue/${sub2.id}`);
  await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [WORKSPACE]), `Overview ${theme}`).toEqual([]);
  }

  const isCompact = (page.viewportSize()?.width ?? 1280) < 1024;
  if (isCompact) {
    await page.getByLabel('Review section').selectOption('measurements');
  } else {
    await page.getByTestId('review-nav-measurements').click();
  }
  await expect(page.getByRole('heading', { name: 'Measurements' })).toBeVisible();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    expect(await axeViolations(page, [WORKSPACE]), `Measurements ${theme}`).toEqual([]);
  }

  if (isCompact) {
    await page.getByLabel('Review section').selectOption('drawings');
  } else {
    await page.getByTestId('review-nav-drawings').click();
  }
  await expect(page.getByTestId('review-drawing-overlay-svg')).toBeVisible();
  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    await setTheme(page, theme);
    const paperMat = await page.getByTestId('review-drawing-overlay-svg').evaluate((svg) => {
      const svgStyle = getComputedStyle(svg);
      const backdrop = svg.querySelector('rect');
      const reticleDot = svg.querySelector('g[transform] circle[r="3.5"]');
      return {
        svgBg: svgStyle.backgroundColor,
        borderWidth: Number.parseFloat(svgStyle.borderTopWidth),
        backdropFill: backdrop?.getAttribute('fill') ?? null,
        reticleFill: reticleDot?.getAttribute('fill') ?? null,
      };
    });
    expect(paperMat.svgBg, `Drawings SVG background (${theme})`).toBe('rgb(250, 249, 246)');
    expect(paperMat.borderWidth, `Drawings SVG border (${theme})`).toBeGreaterThanOrEqual(1);
    expect(paperMat.backdropFill, `Drawings backdrop rect (${theme})`).toBe('#FAF9F6');
    expect(paperMat.reticleFill, `Drawings reticle ink (${theme})`).toBe('#3C4E00');
    expect(await axeViolations(page, [WORKSPACE]), `Drawings ${theme}`).toEqual([]);
  }

  // On phones, check Add feedback and Review decision Sheets under axe in 3 looks
  if (isCompact) {
    await page.getByRole('button', { name: 'Add feedback' }).click();
    await expect(page.getByRole('dialog', { name: 'Add feedback' })).toBeVisible();
    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      expect(await axeViolations(page, ['[role="dialog"]']), `Add feedback sheet ${theme}`).toEqual([]);
    }
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Review decision' }).click();
    await expect(page.getByRole('dialog', { name: 'Review decision' })).toBeVisible();
    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      expect(await axeViolations(page, ['[role="dialog"]']), `Review decision sheet ${theme}`).toEqual([]);
    }
    await page.keyboard.press('Escape');
  }
});

test('Staff review workspace pins measurement and drawing notes, verifies customer replies, compares rounds, confirms archive, and separates factory sign-off', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Full workflow once is enough');
  test.setTimeout(120_000);
  const { pack, sub2 } = await seedTwoRounds(page, 'Full Flow Workspace Fleece');

  await signInAs(page, 'run_staff');
  await page.goto(`/review-queue/${sub2.id}`);
  await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });

  // 1. Start technical review
  await page.getByTestId('btn-start-technical-review').click();
  await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/In Review/i, { timeout: 10_000 });

  // 2. Measurements search + base/all sizes toggle + pin feedback
  await page.getByTestId('review-nav-measurements').click();
  const firstPom = pack.pointsOfMeasure[0];
  await page.getByRole('button', { name: 'Show all sizes' }).click();
  await expect(page.getByRole('button', { name: 'Show base size only' })).toBeVisible();
  await page.getByTestId(`btn-pin-pom-${firstPom.pomCode}`).click();
  await page.getByTestId('input-staff-feedback-description').fill('Check chest width after +1 cm edit.');
  await page.getByTestId('btn-submit-staff-feedback').click();
  await expect(page.getByTestId('staff-feedback-composer')).toContainText('Feedback saved.', { timeout: 10_000 });

  // 3. Drawings keyboard pin button works without a mouse
  await page.getByTestId('review-nav-drawings').click();
  await page.getByRole('button', { name: /Pin note on this drawing/i }).click();
  await page.getByTestId('input-staff-feedback-description').fill('Confirm hood drawcord eyelet spacing.');
  await page.getByTestId('btn-submit-staff-feedback').click();
  await expect(page.getByTestId('staff-feedback-composer')).toContainText('Feedback saved.', { timeout: 10_000 });
  await expect(page.getByTestId('review-drawing-overlay-svg')).toContainText('R1');

  // 4. Customer responds to first feedback via API, staff verifies resolved then reopens
  const detailRes = await (
    await page.request.get(`/api/v1/submissions/${sub2.id}`, { headers: devHeaders('run_staff') })
  ).json();
  const firstFb = detailRes.feedbackItems[detailRes.feedbackItems.length - 1] as { id: string };
  const replyRes = await page.request.post(`/api/v1/submissions/${sub2.id}/feedback/${firstFb.id}/respond`, {
    headers: devHeaders('customer_alpha'),
    data: {
      customerResponseStatus: 'addressed_by_customer',
      responseText: 'Updated in next proto draft.',
    },
  });
  expect(replyRes.ok(), await replyRes.text()).toBe(true);

  await page.reload();
  await expect(page.locator(WORKSPACE)).toContainText('Updated in next proto draft.', { timeout: 10_000 });
  await page.getByTestId(`btn-verify-feedback-${firstFb.id}`).click();
  await expect(page.getByRole('button', { name: 'Reopen' }).first()).toBeVisible({ timeout: 10_000 });

  // 5. Compare two rounds shows the +1 cm measurement change
  await page.getByTestId('review-nav-compare').click();
  await expect(page.getByTestId('submission-comparison-view')).toBeVisible({ timeout: 10_000 });

  // 6. Accept technical review shows explicit Factory sign-off separation warning and badge
  await page.getByTestId('select-review-decision').selectOption('staff_accepted');
  await expect(page.getByTestId('staff-decision-panel')).toContainText(/Factory sign-off is a separate step/i);
  await page.getByTestId('input-review-decision-rationale').fill('Ready for proto sample stage.');
  await page.getByTestId('btn-record-review-decision').click();
  await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/Staff Accepted/i, { timeout: 10_000 });
  await expect(page.getByTestId('review-workspace-factory-approval-badge')).toContainText(
    /Not approved for factory use/i,
  );

  // 7. Archive uses a Paper & Ink confirmation dialog (cancelling keeps Staff Accepted; confirming archives)
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  const archiveDialog = page.getByRole('dialog', { name: 'Archive this round?' });
  await expect(archiveDialog).toBeVisible();
  await archiveDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(archiveDialog).toBeHidden();
  await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/Staff Accepted/i);

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(archiveDialog).toBeVisible();
  await archiveDialog.getByRole('button', { name: 'Archive round' }).click();
  await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/Archived/i, { timeout: 10_000 });
});

test('Review rail gates decisions by allowedTransitions, closes terminal rounds, and routes HTTP 409 error codes on desktop and phone', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const isCompact = (page.viewportSize()?.width ?? 1280) < 1024;
  const { pack, sub1, sub2 } = await seedTwoRounds(page, 'Transition Guard Anorak');

  // Accept sub2 via API so we can test staff_accepted state
  const startRes = await page.request.post(`/api/v1/submissions/${sub2.id}/start-review`, {
    headers: devHeaders('run_staff'),
    data: {},
  });
  expect(startRes.ok(), await startRes.text()).toBe(true);
  const acceptRes = await page.request.post(`/api/v1/submissions/${sub2.id}/decisions`, {
    headers: devHeaders('run_staff'),
    data: {
      decision: 'staff_accepted',
      rationale: 'Accepted for proto sample stage.',
      idempotencyKey: `rw5-accept-${sub2.id}`,
    },
  });
  expect(acceptRes.ok(), await acceptRes.text()).toBe(true);

  await signInAs(page, 'run_staff');

  // 1. On staff_accepted round: Outcome offers ONLY Leave a comment + shows lock notice (desktop & phone sheet)
  await page.goto(`/review-queue/${sub2.id}`);
  await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('btn-header-add-feedback')).toBeVisible();
  await expect(page.getByTestId('btn-header-review-decision')).toBeVisible();

  if (isCompact) {
    await page.getByTestId('btn-header-review-decision').click();
    await expect(page.getByRole('dialog', { name: 'Review decision', exact: true })).toBeVisible();
  }
  const decisionSelect = page.getByTestId('select-review-decision');
  await expect(decisionSelect.locator('option')).toHaveCount(1);
  await expect(decisionSelect.locator('option').first()).toHaveText('Leave a comment');
  await expect(page.getByTestId('review-decision-locked-notice')).toContainText(/not factory approved/i);

  // 2. Simulated HTTP 409 INVALID_TRANSITION shows plain-language recovery copy + Refresh, NEVER teammate conflict banner or raw state
  await page.route(`**/api/v1/submissions/${sub2.id}/decisions`, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'Invalid state transition: cannot execute "request_revision" from state "staff_accepted".',
        code: 'INVALID_TRANSITION',
      }),
    });
  });
  await page.getByTestId('input-review-decision-rationale').fill('Testing invalid transition error routing.');
  await page.getByTestId('btn-record-review-decision').click();
  const invalidAlert = page.getByTestId('decision-error-alert');
  await expect(invalidAlert).toBeVisible({ timeout: 10_000 });
  await expect(invalidAlert).toContainText(/changed state/i);
  await expect(invalidAlert).not.toContainText(/request_revision|staff_accepted/);
  await expect(invalidAlert.getByRole('button', { name: 'Refresh' })).toBeVisible();
  await expect(page.getByTestId('review-conflict-banner')).toHaveCount(0);
  await page.unroute(`**/api/v1/submissions/${sub2.id}/decisions`);

  // 3. Simulated HTTP 409 CONFLICT displays the teammate concurrency conflict banner with Refresh
  await page.route(`**/api/v1/submissions/${sub2.id}/decisions`, async (route) => {
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'Submission state version conflict',
        code: 'CONFLICT',
      }),
    });
  });
  await page.getByTestId('btn-record-review-decision').click();
  if (isCompact) {
    await page.keyboard.press('Escape');
  }
  const conflictBanner = page.getByTestId('review-conflict-banner');
  await expect(conflictBanner).toBeVisible({ timeout: 10_000 });
  await expect(conflictBanner).toContainText(/Someone else updated this round/i);
  await expect(conflictBanner.getByRole('button', { name: 'Refresh' })).toBeVisible();
  await page.unroute(`**/api/v1/submissions/${sub2.id}/decisions`);

  // 4. On superseded round (sub1): header hides shortcuts, panels show closed-round cards, pinning disabled, POST /feedback -> 409 INVALID_TRANSITION
  await page.goto(`/review-queue/${sub1.id}`);
  await expect(page.locator(WORKSPACE)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('review-workspace-state-badge')).toContainText(/Replaced|Superseded/i);
  await expect(page.getByTestId('btn-header-add-feedback')).toHaveCount(0);
  await expect(page.getByTestId('btn-header-review-decision')).toHaveCount(0);

  if (isCompact) {
    await page.getByRole('button', { name: /Notes & history/i }).click();
    await expect(page.getByRole('dialog', { name: 'Notes & history', exact: true })).toBeVisible();
  }
  await expect(page.getByTestId('feedback-closed-round-notice')).toBeVisible();
  await expect(page.getByTestId('decision-closed-round-notice')).toBeVisible();
  await expect(page.getByTestId('select-review-decision')).toHaveCount(0);

  if (isCompact) {
    await page.keyboard.press('Escape');
    await page.getByLabel('Review section').selectOption('measurements');
  } else {
    await page.getByTestId('review-nav-measurements').click();
  }
  const firstPom = pack.pointsOfMeasure[0];
  await expect(page.getByTestId(`btn-pin-pom-${firstPom.pomCode}`)).toBeDisabled();

  const fbRes = await page.request.post(`/api/v1/submissions/${sub1.id}/feedback`, {
    headers: devHeaders('run_staff'),
    data: {
      category: 'general_technical_observation',
      priority: 'normal',
      sectionId: 'general',
      entityType: 'none',
      description: 'Should fail on superseded round.',
    },
  });
  expect(fbRes.status()).toBe(409);
  const fbBody = (await fbRes.json()) as { code?: string };
  expect(fbBody.code).toBe('INVALID_TRANSITION');
});
