import { expect, type Page, test } from '@playwright/test';
import { recalculateAllProjectPoms } from '../src/domain/measurementEngine.ts';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  MaterialSpecSchema,
  type PointOfMeasure,
  type SizeEntry,
  type TechPackProject,
} from '../src/domain/schemas.ts';
import { devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

async function createPackWithProjectMutation(
  page: Page,
  styleCode: string,
  styleName: string,
  mutate: (project: TechPackProject, nowIso: string) => TechPackProject,
): Promise<TechPackProject> {
  const headers = devHeaders('customer_alpha');
  const created = await page.request.post('/api/v1/projects', {
    headers,
    data: { styleCode, styleName, categoryId: 'hoodies_sweatshirts' },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { project } = (await created.json()) as { project: TechPackProject };
  const nowIso = new Date().toISOString();
  const nextProject = mutate(project, nowIso);
  const updated = await page.request.put(`/api/v1/projects/${encodeURIComponent(project.id)}`, {
    headers,
    data: {
      project: nextProject,
      expectedRevision: project.revisionNumber,
      expectedUpdatedAt: project.updatedAt,
    },
  });
  expect(updated.ok(), await updated.text()).toBe(true);
  return ((await updated.json()) as { project: TechPackProject }).project;
}

async function expandAllFindings(page: Page): Promise<void> {
  await expect(page.getByTestId('customer-submission-studio')).toBeVisible({ timeout: 10_000 });
  const showAll = page.getByRole('button', { name: /^Show all \d+ items$/ });
  if (await showAll.isVisible().catch(() => false)) {
    await showAll.click();
  }
}

function buildSizes(): SizeEntry[] {
  return ['XS', 'S', 'M', 'L', 'XL'].map((code, idx) => ({
    id: `sz_focus_${idx}`,
    code,
    label: `Size ${code}`,
    sortOrder: idx,
    isBaseSize: code === 'M',
    applicable: true,
  }));
}

function buildPoms(count: number, actorId: string, nowIso: string): PointOfMeasure[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `pom_focus_${idx + 1}`,
    pomCode: `POM_${String(idx + 1).padStart(3, '0')}`,
    name: `Measurement point ${idx + 1}`,
    measurementMethod: 'Standard flat table inspection measurement',
    dimensionType: 'finished_garment',
    unit: 'cm',
    precisionDecimals: 2,
    allowNegativeValues: false,
    sortOrder: idx,
    toleranceMinus: createUserTraceableNumber(-0.5, actorId, nowIso),
    tolerancePlus: createUserTraceableNumber(0.5, actorId, nowIso),
    gradingMethod: 'incremental',
    stepIncrement: 1.5,
    perSizeStepIncrements: {},
    baseSizeValue: createUserTraceableNumber(45 + (idx % 20), actorId, nowIso),
    gradedValues: {},
    linkedDrawingAnnotationIds: [],
    notes: '',
  }));
}

test('Validation findings jump directly to offending measurement cards, table pages/cells/sheets, style fields, and materials/sewing sub-tabs', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop E2E focus verification');
  test.setTimeout(120_000);

  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await signInAs(page, 'customer_alpha');

  // 1. Cards view + Style + Materials + Sewing pack
  const cardPack = await createPackWithProjectMutation(
    page,
    `FOC-CARD-${Date.now().toString(36).toUpperCase()}`,
    'Focus Target Cards Hoodie',
    (project, nowIso) => {
      const sizes = buildSizes();
      const rawPoms = buildPoms(12, project.ownerUserId, nowIso);
      // 10th POM (index 9): missing base size (VAL-POM-002) and missing method (VAL-POM-001)
      rawPoms[9].baseSizeValue = createMissingTraceableNumber(project.ownerUserId, nowIso);
      rawPoms[9].measurementMethod = '';
      const gradedPoms = recalculateAllProjectPoms(
        rawPoms,
        sizes,
        project.ownerUserId,
        project.revisionNumber,
        nowIso,
      ).poms;

      const fabric = MaterialSpecSchema.parse({
        id: 'mat_focus_fab',
        materialCode: 'FAB-01',
        materialName: 'Main Brushed Fleece',
        materialType: 'knit_fabric',
        materialClass: 'fabric',
        compositionSummary: createMissingTraceableString(project.ownerUserId, nowIso),
        weightSpec: createMissingTraceableNumber(project.ownerUserId, nowIso),
        fullWidth: createMissingTraceableNumber(project.ownerUserId, nowIso),
        usableWidth: createMissingTraceableNumber(project.ownerUserId, nowIso),
        shrinkageRequirement: createMissingTraceableString(project.ownerUserId, nowIso),
      });

      const badTrim = MaterialSpecSchema.parse({
        id: 'mat_focus_trim',
        materialCode: 'TRM-99',
        materialName: 'Center Front Zipper',
        materialType: 'hardware_metal_plastic',
        materialClass: 'trim',
        compositionFibers: [
          { fiberName: 'Zinc', percentage: 65 },
          { fiberName: 'Polyester', percentage: 55 },
        ],
        compositionSummary: createMissingTraceableString(project.ownerUserId, nowIso),
        weightSpec: createMissingTraceableNumber(project.ownerUserId, nowIso),
        fullWidth: createMissingTraceableNumber(project.ownerUserId, nowIso),
        usableWidth: createMissingTraceableNumber(project.ownerUserId, nowIso),
        shrinkageRequirement: createMissingTraceableString(project.ownerUserId, nowIso),
      });

      return {
        ...project,
        style: {
          ...project.style,
          productSummary: '',
        },
        sizeSystem: { ...project.sizeSystem, sizes },
        pointsOfMeasure: gradedPoms,
        materials: [fabric, badTrim],
        decorationSpecs: [
          {
            id: 'art_focus_1',
            code: 'ART-01',
            name: 'Chest Crest Embroidery',
            method: 'embroidery',
            placement: 'Left chest',
            dimensionsSpec: createMissingTraceableString(project.ownerUserId, nowIso),
            colorwayNote: '',
            productionNotes: '',
            isPositionManufacturingApproved: false,
            supportingAssetIds: [],
          },
        ],
      };
    },
  );

  await openPack(page, cardPack.id);
  await goToStep(page, 'Measurements');
  await setView(page, 'simple');

  // Jump to Style product summary (VAL-ID-001)
  await goToStep(page, 'Check and send');
  await expandAllFindings(page);
  await page
    .getByTestId('check-finding-button')
    .filter({ hasText: /Missing Product Technical Summary/i })
    .first()
    .click();
  await expect(page.locator('#style-product-summary')).toBeFocused({ timeout: 5000 });

  // Jump to 10th POM base size value in Cards view (VAL-POM-002)
  await goToStep(page, 'Check and send');
  await expandAllFindings(page);
  await page
    .getByTestId('check-finding-button')
    .filter({ hasText: /Missing Base-Size Measurement for POM_010/i })
    .first()
    .click();
  await expect(page.locator('#start-pom_focus_10')).toBeFocused({ timeout: 5000 });
  await expect(page.getByText('10 of 12')).toBeVisible();
  await page.screenshot({ path: '/tmp/validation-focus-cards.png' });

  // Jump to 10th POM measurement method in Cards view (VAL-POM-001) -> opens editingMeta
  await goToStep(page, 'Check and send');
  await expandAllFindings(page);
  await page
    .getByTestId('check-finding-button')
    .filter({ hasText: /Missing Measurement Method on POM_010/i })
    .first()
    .click();
  await expect(page.locator('#method-pom_focus_10')).toBeFocused({ timeout: 5000 });

  // Jump to Trim material (VAL-MAT-001) -> activates Trims tab and highlights/focuses card
  await goToStep(page, 'Check and send');
  await expandAllFindings(page);
  await page
    .getByTestId('check-finding-button')
    .filter({ hasText: /TRM-99/i })
    .first()
    .click();
  const trimCard = page.locator('[data-entity-id="mat_focus_trim"]');
  await expect(trimCard).toBeVisible({ timeout: 5000 });
  await expect(trimCard).toBeFocused({ timeout: 5000 });
  await page.screenshot({ path: '/tmp/validation-focus-materials.png' });

  // Jump to Artwork spec (VAL-ART-001) -> activates Artwork tab in SewingStep and highlights/focuses card
  await goToStep(page, 'Check and send');
  await expandAllFindings(page);
  await page
    .getByTestId('check-finding-button')
    .filter({ hasText: /ART-01/i })
    .first()
    .click();
  const artCard = page.locator('[data-entity-id="art_focus_1"]');
  await expect(artCard).toBeVisible({ timeout: 5000 });
  await expect(artCard).toBeFocused({ timeout: 5000 });
  await page.screenshot({ path: '/tmp/validation-focus-sewing.png' });

  // 2. Table view pagination + search clearing + formula settings sheet
  const tablePack = await createPackWithProjectMutation(
    page,
    `FOC-TBL-${Date.now().toString(36).toUpperCase()}`,
    'Focus Target Table Hoodie',
    (project, nowIso) => {
      const sizes = buildSizes();
      const rawPoms = buildPoms(55, project.ownerUserId, nowIso);
      // Page 2 (index 52 -> POM_053): missing base size
      rawPoms[52].baseSizeValue = createMissingTraceableNumber(project.ownerUserId, nowIso);
      // Page 2 (index 53 -> POM_054): invalid grading formula
      rawPoms[53].gradingMethod = 'formula';
      rawPoms[53].gradingFormula = 'BASE + UNKNOWN_TOKEN';
      const gradedPoms = recalculateAllProjectPoms(
        rawPoms,
        sizes,
        project.ownerUserId,
        project.revisionNumber,
        nowIso,
      ).poms;
      return {
        ...project,
        sizeSystem: { ...project.sizeSystem, sizes },
        pointsOfMeasure: gradedPoms,
      };
    },
  );

  await openPack(page, tablePack.id);
  await goToStep(page, 'Measurements');
  await setView(page, 'expert');
  await expect(page.getByTestId('measurement-table')).toBeVisible();

  // Filter table so page-2 POMs are hidden
  const searchBox = page.getByRole('searchbox', { name: /Search measurements/i });
  await searchBox.fill('POM_001');
  await expect(page.locator('[data-testid="measurement-table"] tbody tr')).toHaveCount(1);

  // Jump to page-2 missing base size (POM_053 -> row 3 on page 2, column index 3 => aria-colindex=4)
  await goToStep(page, 'Check and send');
  await expandAllFindings(page);
  await page
    .getByTestId('check-finding-button')
    .filter({ hasText: /POM_053/i })
    .first()
    .click();
  await expect(page.getByTestId('measurement-table')).toBeVisible({ timeout: 5000 });
  await expect(page.getByRole('searchbox', { name: /Search measurements/i })).toHaveValue('');
  await expect(page.getByText('Page 2 of 2')).toBeVisible();
  const pom53Row = page.locator('[data-testid="measurement-table"] tbody tr').filter({ hasText: 'POM_053' });
  const targetCell = pom53Row.locator('[aria-colindex="4"]');
  await expect(targetCell).toBeFocused({ timeout: 5000 });
  await page.screenshot({ path: '/tmp/validation-focus-table.png' });

  // Jump to page-2 invalid formula (POM_054) -> opens MeasurementSettingsSheet on formula input
  await goToStep(page, 'Check and send');
  await expandAllFindings(page);
  await page
    .getByTestId('check-finding-button')
    .filter({ hasText: /POM_054/i })
    .first()
    .click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible({ timeout: 5000 });
  await expect(sheet.getByRole('textbox', { name: /Formula/i })).toBeFocused({ timeout: 5000 });

  expect(consoleErrors, `Unexpected console/page errors: ${consoleErrors.join('\n')}`).toEqual([]);
});
