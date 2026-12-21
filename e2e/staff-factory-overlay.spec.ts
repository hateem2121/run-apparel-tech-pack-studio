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
    const verifySub = await page.request.get(`/api/v1/submissions/${encodeURIComponent(subJson.submission.id)}`, {
      headers: staffHeaders,
    });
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

  test('workspace grid defers 3-column layout to xl and container-query factory forms keep inputs >=160px with aligned baselines across 1024x768, 1280x800, and 640x400', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Explicit viewports are tested here');
    test.setTimeout(90_000);

    const custHeaders = devHeaders('customer_alpha');
    const created = await page.request.post('/api/v1/projects', {
      headers: custHeaders,
      data: {
        styleCode: `LYT-${Date.now().toString().slice(-4)}`,
        styleName: 'AeroGrid Quarter-Zip Training Midlayer',
        categoryId: 'jackets_outerwear',
        baseMeasurementUnit: 'cm',
      },
    });
    expect(created.status()).toBe(201);
    const { project } = (await created.json()) as {
      project: {
        id: string;
        revisionNumber: number;
        materials: Array<{ id: string }>;
        constructionSpecs: Array<{ id: string }>;
      };
    };

    const subRes = await page.request.post(`/api/v1/projects/${encodeURIComponent(project.id)}/submissions`, {
      headers: custHeaders,
      data: {
        title: 'Layout Check — Round 1',
        customerNotes: 'Verify responsive factory specs and measurements layout.',
        includeSubmissionPdf: false,
        expectedRevision: project.revisionNumber,
        confirmedByUser: true,
        idempotencyKey: `lyt-sub-${project.id}`,
      },
    });
    expect(subRes.status(), await subRes.text()).toBe(201);
    const { submission } = (await subRes.json()) as { submission: { id: string } };

    // Seed realistic ISO stitch/seam and fabric values in the factory overlay
    const staffHeaders = devHeaders('run_staff');
    const firstMatId = project.materials[0]?.id;
    const firstSpecId = project.constructionSpecs[0]?.id;
    const overlayRes = await page.request.put(`/api/v1/projects/${encodeURIComponent(project.id)}/factory-overlay`, {
      headers: staffHeaders,
      data: {
        expectedStateVersion: 0,
        overlay: {
          materialOverrides: firstMatId
            ? {
                [firstMatId]: {
                  usableWidth: 150,
                  shrinkageRequirement: '±3% warp / ±3% weft',
                  supplierMaterialCode: 'AM-165-GR',
                },
              }
            : {},
          bomOverrides: {},
          constructionOverrides: firstSpecId
            ? {
                [firstSpecId]: {
                  stitchTypeIsoCode: 'ISO 301 (Lockstitch)',
                  seamType: 'SSa-1 with chin guard',
                },
              }
            : {},
          measurementOverrides: {},
          engineeringNotes: '',
        },
      },
    });
    expect(overlayRes.status(), await overlayRes.text()).toBe(200);

    await signInAs(page, 'run_staff');
    await page.goto(`/review-queue/${encodeURIComponent(submission.id)}`);
    await expect(page.getByTestId('staff-review-workspace')).toBeVisible({ timeout: 10_000 });

    const inspectOverlayGeometry = async () =>
      page.evaluate(() => {
        const panel = document.querySelector('[data-testid="staff-factory-overlay-panel"]');
        if (!panel) throw new Error('Missing factory overlay panel');

        const inputs = Array.from(panel.querySelectorAll('input'));
        const inputMetrics = inputs.map((el) => {
          const rect = el.getBoundingClientRect();
          return {
            value: el.value,
            width: Math.round(rect.width * 10) / 10,
            clipped: el.scrollWidth > el.clientWidth + 1,
          };
        });

        const grids = Array.from(panel.querySelectorAll('.grid'));
        const rowAlignmentIssues: string[] = [];
        const labelCollisions: string[] = [];

        for (const grid of grids) {
          const gridInputs = Array.from(grid.querySelectorAll('input')).map((el) => el.getBoundingClientRect());
          // Group inputs into visual rows by vertical midpoint (within 40px)
          const rows: DOMRect[][] = [];
          for (const rect of gridInputs) {
            const row = rows.find((r) => Math.abs(r[0].bottom - rect.bottom) < 40);
            if (row) row.push(rect);
            else rows.push([rect]);
          }
          for (const row of rows) {
            if (row.length < 2) continue;
            const bottoms = row.map((r) => r.bottom);
            const spread = Math.max(...bottoms) - Math.min(...bottoms);
            if (spread > 1.5) {
              rowAlignmentIssues.push(`Input baseline spread ${spread.toFixed(1)}px`);
            }
          }

          const labels = Array.from(grid.querySelectorAll('label')).map((el) => ({
            text: el.textContent?.trim() ?? '',
            rect: el.getBoundingClientRect(),
          }));
          for (let i = 0; i < labels.length; i += 1) {
            for (let j = i + 1; j < labels.length; j += 1) {
              const a = labels[i].rect;
              const b = labels[j].rect;
              const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
              const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (overlapX > 1 && overlapY > 1) {
                labelCollisions.push(`"${labels[i].text}" overlaps "${labels[j].text}"`);
              }
            }
          }
        }

        const sewingSection = Array.from(panel.querySelectorAll('section')).find((sec) =>
          sec.textContent?.includes('Sewing — ISO Stitch Codes'),
        );
        const sewingCard = sewingSection?.querySelector('.grid');
        const sewingInputRows = new Set(
          Array.from(sewingCard?.querySelectorAll('input') ?? []).map((el) =>
            Math.round(el.getBoundingClientRect().top / 10),
          ),
        ).size;
        const sewingInputCols = new Set(
          Array.from(sewingCard?.querySelectorAll('input') ?? []).map((el) =>
            Math.round(el.getBoundingClientRect().left / 10),
          ),
        ).size;

        return {
          inputMetrics,
          rowAlignmentIssues,
          labelCollisions,
          sewingInputRows,
          sewingInputCols,
          hasHorizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        };
      });

    // 1. 1024x768: 2-column layout with Zone 2 >= 640px, Zone 3 below Zone 2 in col 2, Tolerance untruncated
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.getByTestId('review-nav-measurements').click();
    await expect(page.getByRole('heading', { name: 'Measurements' })).toBeVisible();

    const layout1024 = await page.evaluate(() => {
      const ws = document.querySelector('[data-testid="staff-review-workspace"]');
      const zone1 = ws?.querySelector('aside[aria-label="Review navigation and downloads"]');
      const zone2 = ws?.querySelector('section.\\@container');
      const zone3 = ws?.querySelector('aside[aria-label="Review actions and history"]');
      const scrollRegion = zone2?.querySelector('[data-scroll-region]');
      const tolHeader = Array.from(zone2?.querySelectorAll('th') ?? []).find((th) =>
        th.textContent?.includes('Tolerance'),
      );
      if (!zone1 || !zone2 || !zone3 || !scrollRegion || !tolHeader) {
        throw new Error('Missing expected review workspace landmarks at 1024x768');
      }
      const r1 = zone1.getBoundingClientRect();
      const r2 = zone2.getBoundingClientRect();
      const r3 = zone3.getBoundingClientRect();
      const sr = scrollRegion.getBoundingClientRect();
      const tr = tolHeader.getBoundingClientRect();
      return {
        zone2Width: Math.round(r2.width),
        zone3BelowZone2: r3.top >= r2.bottom - 1,
        zone3AlignedWithZone2: Math.abs(r3.left - r2.left) <= 2 && Math.abs(r3.width - r2.width) <= 2,
        zone1LeftOfZone2: r1.right <= r2.left + 1,
        toleranceVisibleUntruncated: tr.right <= sr.right + 1 && tolHeader.scrollWidth <= tolHeader.clientWidth + 1,
      };
    });
    expect(layout1024.zone2Width).toBeGreaterThanOrEqual(640);
    expect(layout1024.zone1LeftOfZone2).toBe(true);
    expect(layout1024.zone3BelowZone2).toBe(true);
    expect(layout1024.zone3AlignedWithZone2).toBe(true);
    expect(layout1024.toleranceVisibleUntruncated).toBe(true);

    await page.getByTestId('review-nav-factory_overlay').click();
    await expect(page.getByTestId('staff-factory-overlay-panel')).toBeVisible();
    const geom1024 = await inspectOverlayGeometry();
    expect(geom1024.hasHorizontalOverflow).toBe(false);
    expect(geom1024.rowAlignmentIssues).toEqual([]);
    expect(geom1024.labelCollisions).toEqual([]);
    for (const input of geom1024.inputMetrics) {
      expect(input.width, `1024px input width (${input.value})`).toBeGreaterThanOrEqual(160);
      expect(input.clipped, `1024px input clipped (${input.value})`).toBe(false);
    }

    // 2. 1280x800: 3-column side-by-side layout, Zone 2 >= 600px, Sewing in 2x2 grid, zero clipping/collisions
    await page.setViewportSize({ width: 1280, height: 800 });
    const layout1280 = await page.evaluate(() => {
      const ws = document.querySelector('[data-testid="staff-review-workspace"]');
      const zone1 = ws?.querySelector('aside[aria-label="Review navigation and downloads"]');
      const zone2 = ws?.querySelector('section.\\@container');
      const zone3 = ws?.querySelector('aside[aria-label="Review actions and history"]');
      if (!zone1 || !zone2 || !zone3) {
        throw new Error('Missing expected review workspace landmarks at 1280x800');
      }
      const r1 = zone1.getBoundingClientRect();
      const r2 = zone2.getBoundingClientRect();
      const r3 = zone3.getBoundingClientRect();
      return {
        zone2Width: Math.round(r2.width),
        allSideBySide: r1.right <= r2.left + 1 && r2.right <= r3.left + 1 && Math.abs(r2.top - r3.top) <= 2,
      };
    });
    expect(layout1280.zone2Width).toBeGreaterThanOrEqual(600);
    expect(layout1280.allSideBySide).toBe(true);

    const geom1280 = await inspectOverlayGeometry();
    expect(geom1280.hasHorizontalOverflow).toBe(false);
    expect(geom1280.sewingInputRows).toBe(2);
    expect(geom1280.sewingInputCols).toBe(2);
    expect(geom1280.rowAlignmentIssues).toEqual([]);
    expect(geom1280.labelCollisions).toEqual([]);
    for (const input of geom1280.inputMetrics) {
      expect(input.width, `1280px input width (${input.value})`).toBeGreaterThanOrEqual(160);
      expect(input.clipped, `1280px input clipped (${input.value})`).toBe(false);
    }

    // 3. 640x400 (200% zoom): stacks cleanly to 1 or 2 columns with no horizontal overflow
    await page.setViewportSize({ width: 640, height: 400 });
    await expect(page.getByTestId('staff-factory-overlay-panel')).toBeVisible();
    const geom640 = await inspectOverlayGeometry();
    expect(geom640.hasHorizontalOverflow).toBe(false);
    expect(geom640.sewingInputCols).toBeLessThanOrEqual(2);
    expect(geom640.rowAlignmentIssues).toEqual([]);
    expect(geom640.labelCollisions).toEqual([]);
    for (const input of geom640.inputMetrics) {
      expect(input.width, `640px input width (${input.value})`).toBeGreaterThanOrEqual(160);
      expect(input.clipped, `640px input clipped (${input.value})`).toBe(false);
    }
  });
});
