import { expect, test } from '@playwright/test';
import { devHeaders, signInAs } from './support/studio.ts';

test.describe('RUN Staff Factory Engineering Overlay E2E', () => {
  test('customer submits pack, staff edits Factory Engineering Overlay without mutating customer snapshot, customer gets 403, and Factory PDF prints merged overlay', async ({
    page,
  }) => {
    const custHeaders = devHeaders('customer_alpha');
    const staffHeaders = devHeaders('run_staff');

    // 1. Customer creates and submits a jacket pack
    const created = await page.request.post('/api/v1/projects', {
      headers: custHeaders,
      data: {
        styleCode: `OVL-${Date.now().toString().slice(-4)}`,
        styleName: 'Overlay Verification Jacket',
        categoryId: 'jackets_outerwear',
        baseMeasurementUnit: 'in',
      },
    });
    expect(created.status()).toBe(201);
    const { project } = (await created.json()) as {
      project: { id: string; revisionNumber: number; materials: Array<{ id: string }> };
    };

    const subRes = await page.request.post(`/api/v1/projects/${encodeURIComponent(project.id)}/submissions`, {
      headers: custHeaders,
      data: {
        title: 'Overlay Jacket — Round 1',
        customerNotes: 'Ready for RUN technical engineering',
        includeSubmissionPdf: true,
        expectedRevision: project.revisionNumber,
        confirmedByUser: true,
        idempotencyKey: `ovl-sub-${project.id}`,
      },
    });
    expect(subRes.status(), await subRes.text()).toBe(201);
    const subJson = (await subRes.json()) as { submission: { id: string } };

    // 2. Customer receives 403 on factory-overlay API
    const custOverlayRes = await page.request.get(
      `/api/v1/projects/${encodeURIComponent(project.id)}/factory-overlay`,
      { headers: custHeaders },
    );
    expect(custOverlayRes.status()).toBe(403);

    // 3. RUN Staff opens Staff Review Workspace & edits RUN Factory Engineering Overlay UI
    await signInAs(page, 'run_staff');
    await page.goto(`/review-queue/${encodeURIComponent(subJson.submission.id)}`);
    await expect(page.getByTestId('staff-review-workspace')).toBeVisible({ timeout: 10_000 });

    const navBtn = page.getByTestId('review-nav-factory_overlay');
    if (await navBtn.isVisible()) {
      await navBtn.click();
    } else {
      await page.getByLabel('Review section').selectOption('factory_overlay');
    }

    const panel = page.getByTestId('staff-factory-overlay-panel');
    await expect(panel).toBeVisible();
    const notesBox = panel.getByLabel(/RUN APPAREL engineering & pattern notes/i);
    await notesBox.fill('RUN JKT BLOCK V9 — 20mm waterproof seam tape');
    await panel.getByRole('button', { name: /Save factory specs/i }).click();
    await expect(panel).toContainText(/Saved/i);

    // 4. Customer's immutable submitted snapshot remains completely untouched
    const verifySub = await page.request.get(
      `/api/v1/submissions/${encodeURIComponent(subJson.submission.id)}`,
      { headers: staffHeaders },
    );
    expect(verifySub.status()).toBe(200);
    const subDetail = await verifySub.json();
    expect(JSON.stringify(subDetail)).not.toContain('RUN JKT BLOCK V9');

    // 5. Staff Factory PDF export merges the overlay cleanly
    const pdfRes = await page.request.post(`/api/v1/projects/${encodeURIComponent(project.id)}/pdf-publish`, {
      headers: staffHeaders,
      data: {
        sourceType: 'submitted_snapshot',
        sourceReferenceId: subJson.submission.id,
        recordAuditEvent: false,
      },
    });
    expect(pdfRes.status()).toBe(200);
    const pdfJson = (await pdfRes.json()) as { layoutModel: unknown };
    expect(JSON.stringify(pdfJson.layoutModel)).toContain('RUN JKT BLOCK V9');
  });
});
