import { expect, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { axeViolations } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, signInAs } from './support/studio.ts';

test.describe('Brand Materials Library workspace and drawer authoring', () => {
  test('Materials top-level route opens without an active pack, creates woven lining & snap trim, debounces search, and confirms archive', async ({
    page,
  }, testInfo) => {
    const suffix = `${Date.now().toString(36).toUpperCase()}-${testInfo.project.name === 'phone' ? 'P' : 'D'}`;
    const fabricCode = `LIB-LIN-${suffix}`;
    const trimCode = `LIB-SNP-${suffix}`;

    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    await page.getByRole('banner').waitFor();
    await page.waitForLoadState('networkidle');

    // Click Materials in AppHeader (via Menu on phone)
    if (testInfo.project.name === 'phone') {
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
    }
    await page.getByRole('banner').getByRole('link', { name: 'Materials', exact: true }).click();
    await expect(page).toHaveURL(/view=materials/);
    await expect(page).toHaveTitle('Materials - RUN APPAREL Tech Pack Studio');
    await expect(page.getByTestId('brand-materials-library-page')).toBeVisible();
    await expect(page.getByRole('banner').locator('[aria-current="page"]')).toHaveText('Materials');

    // Create a woven inner lining fabric
    await page.getByTestId('btn-new-workspace-library-item').click();
    await page.getByTestId('library-garment-layer-select').click();
    await page.getByRole('option', { name: 'Inner lining', exact: true }).click();
    await page.getByTestId('library-construction-select').click();
    await page.getByRole('option', { name: 'Woven', exact: true }).click();
    // Construction -> Woven auto-aligns Material type to Woven fabric
    await expect(page.getByTestId('library-material-type-select')).toContainText('Woven fabric');

    const detailPane = page.getByTestId('workspace-library-detail-pane');
    await detailPane.getByRole('textbox', { name: 'Material code' }).fill(fabricCode);
    await detailPane.getByRole('textbox', { name: 'Fabric name' }).fill('Ripstop Mesh Pocket & Lining');
    await detailPane.getByRole('textbox', { name: 'Composition' }).fill('100% Recycled Polyester');
    await detailPane.getByRole('textbox', { name: 'Weight (GSM)' }).fill('115');
    await detailPane.getByRole('textbox', { name: 'Supplier / mill' }).fill('Toray Mill');

    const createFabricResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/library/materials') && res.request().method() === 'POST',
    );
    await page.getByTestId('btn-save-workspace-library-form').click();
    const createFabricResponse = await createFabricResponsePromise;
    expect(createFabricResponse.status()).toBe(201);
    const createdFabricPayload = (await createFabricResponse.json()) as {
      material: {
        spec: { garmentLayer: string; knitOrWoven: string; materialType: string };
      };
    };
    expect(createdFabricPayload.material.spec.garmentLayer).toBe('lining');
    expect(createdFabricPayload.material.spec.knitOrWoven).toBe('woven');
    expect(createdFabricPayload.material.spec.materialType).toBe('woven_fabric');

    if (testInfo.project.name === 'phone') {
      await page.getByRole('button', { name: 'Back to list' }).click();
    }

    const fabricCard = page.getByTestId(`workspace-library-material-${fabricCode}`);
    await expect(fabricCard).toBeVisible();
    await expect(fabricCard).toContainText('Inner lining');

    // Debounced search: typing 6 characters triggers at most 1 API fetch and does not flash loading text
    let searchFetchCount = 0;
    const onRequest = (req: { url(): string; method(): string }) => {
      if (req.method() === 'GET' && req.url().includes('/api/v1/library/materials')) {
        searchFetchCount += 1;
      }
    };
    page.on('request', onRequest);

    const searchInput = page.getByTestId('materials-page-search-input');
    await searchInput.click();
    await searchInput.pressSequentially('TorayM', { delay: 25 });
    // Existing list should not flash "Loading brand library…" while typing
    await expect(page.getByText('Loading brand library…')).toHaveCount(0);
    await page.waitForTimeout(450);
    page.off('request', onRequest);
    expect(searchFetchCount).toBeLessThanOrEqual(1);

    await searchInput.fill('');
    await page.waitForTimeout(400);

    // Switch to Trims & hardware tab and create a Snap / press stud trim
    await page.getByTestId('materials-tab-trim').click();
    await page.getByTestId('btn-new-workspace-library-item').click();
    await page.getByTestId('library-trim-subtype-select').click();
    await page.getByRole('option', { name: 'Snap / press stud', exact: true }).click();

    await detailPane.getByRole('textbox', { name: 'Trim code' }).fill(trimCode);
    await detailPane.getByRole('textbox', { name: 'Trim name' }).fill('15mm Matte Brass Snap');
    await detailPane.getByRole('textbox', { name: 'Supplier / mill' }).fill('COBRAX');

    const createTrimResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/library/materials') && res.request().method() === 'POST',
    );
    await page.getByTestId('btn-save-workspace-library-form').click();
    const createTrimResponse = await createTrimResponsePromise;
    expect(createTrimResponse.status()).toBe(201);
    const createdTrimPayload = (await createTrimResponse.json()) as {
      material: { spec: { trimSpecs?: { subtype: string } } };
    };
    expect(createdTrimPayload.material.spec.trimSpecs?.subtype).toBe('snap_stud');

    if (testInfo.project.name === 'phone') {
      await page.getByRole('button', { name: 'Back to list' }).click();
    }
    const trimCard = page.getByTestId(`workspace-library-material-${trimCode}`);
    await expect(trimCard).toBeVisible();
    await expect(trimCard).toContainText('Snap / press stud');

    // ConfirmDialog gates archiving an active item; Cancel leaves it active
    if (testInfo.project.name === 'phone') {
      await trimCard.getByRole('button').click();
    }
    await page.getByTestId('btn-detail-archive-toggle').click();
    const confirmDialog = page.getByRole('dialog', { name: /Archive library trim/i });
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toContainText(trimCode);
    await expect(confirmDialog).toContainText(/Used in \d+ style/);
    await confirmDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(page.getByTestId('btn-detail-archive-toggle')).toContainText('Archive');

    // Accessibility check on the Materials workspace
    expect(await axeViolations(page, ['[data-testid="brand-materials-library-page"]'])).toEqual([]);
  });

  test('MaterialLibraryDrawer has unclipped search placeholder at 1280x800, propagates woven lining to BOM, and confirms archive', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop 1280x800 drawer layout check');
    await page.setViewportSize({ width: 1280, height: 800 });
    await signInAs(page, 'customer_alpha');

    const suffix = Date.now().toString(36).toUpperCase();
    const fabricCode = `DRW-LIN-${suffix}`;

    // Create a fresh draft pack via API
    const createPackRes = await page.request.post('/api/v1/projects', {
      headers: devHeaders('customer_alpha'),
      data: {
        styleCode: `MAT-LIB-${suffix}`,
        styleName: `Library Pick Jacket ${suffix}`,
        categoryId: 'jackets_outerwear',
      },
    });
    expect(createPackRes.status()).toBe(201);
    const pack = ((await createPackRes.json()) as { project: TechPackProject }).project;

    await openPack(page, pack.id);
    await goToStep(page, 'Materials (BOM) and colours');

    // Open Brand Fabric Library drawer
    await page.getByTestId('btn-pick-library-fabric').click();
    const drawer = page.getByTestId('material-library-drawer');
    await expect(drawer).toBeVisible();

    // Verify search input is wide enough that placeholder text fits without clipping
    const searchInput = drawer.getByTestId('library-search-input');
    await expect(searchInput).toBeVisible();
    const placeholderMetrics = await searchInput.evaluate((el) => {
      const input = el as HTMLInputElement;
      const cs = getComputedStyle(input);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      }
      const placeholderWidth = ctx ? ctx.measureText(input.placeholder).width : 0;
      const innerWidth =
        input.clientWidth - Number.parseFloat(cs.paddingLeft || '0') - Number.parseFloat(cs.paddingRight || '0');
      return { placeholder: input.placeholder, placeholderWidth, innerWidth };
    });
    expect(placeholderMetrics.placeholder).toContain('Search fabrics by code, name, or supplier');
    expect(placeholderMetrics.innerWidth).toBeGreaterThanOrEqual(placeholderMetrics.placeholderWidth);

    // Create a woven inner lining fabric inside the drawer
    await drawer.getByTestId('btn-new-library-item').click();
    await drawer.getByTestId('library-garment-layer-select').click();
    await page.getByRole('option', { name: 'Inner lining', exact: true }).click();
    await drawer.getByTestId('library-construction-select').click();
    await page.getByRole('option', { name: 'Woven', exact: true }).click();
    await drawer.getByRole('textbox', { name: 'Material code' }).fill(fabricCode);
    await drawer.getByRole('textbox', { name: 'Fabric name' }).fill('Drawer Woven Lining');
    await drawer.getByRole('textbox', { name: 'Composition' }).fill('100% Polyester');
    await drawer.getByRole('textbox', { name: 'Weight (GSM)' }).fill('110');
    await drawer.getByTestId('btn-save-library-form').click();

    const itemRow = drawer.getByTestId(`library-material-${fabricCode}`);
    await expect(itemRow).toBeVisible();
    await expect(itemRow).toContainText('Inner lining');

    // Clicking archive icon opens ConfirmDialog with code & usage count; cancelling keeps item active
    await itemRow.getByRole('button', { name: `Archive ${fabricCode}` }).click();
    const confirmDialog = page.getByRole('dialog', { name: /Archive library fabric/i });
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toContainText(fabricCode);
    await expect(confirmDialog).toContainText(/Used in 0 styles/);
    await confirmDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(itemRow).toBeVisible();

    // Link the fabric to the pack and save
    await drawer.getByTestId(`btn-link-library-${fabricCode}`).click();
    await expect(drawer).toBeHidden();

    const savePromise = page.waitForResponse(
      (res) => res.url().includes(`/api/v1/projects/${pack.id}`) && res.request().method() === 'PUT',
    );
    await page.keyboard.press('ControlOrMeta+s');
    expect((await savePromise).ok()).toBe(true);

    // Verify persisted BOM / material classification on the pack
    const refreshed = (
      (await (
        await page.request.get(`/api/v1/projects/${pack.id}`, { headers: devHeaders('customer_alpha') })
      ).json()) as { project: TechPackProject }
    ).project;
    const linkedMaterial = refreshed.materials?.find((m) => m.materialCode === fabricCode);
    expect(linkedMaterial).toBeDefined();
    expect(linkedMaterial?.garmentLayer).toBe('lining');
    expect(linkedMaterial?.knitOrWoven).toBe('woven');
    expect(linkedMaterial?.materialType).toBe('woven_fabric');
    expect(refreshed.bomEntries.some((entry) => entry.materialId === linkedMaterial?.id)).toBe(true);
  });
});
