import { expect, type Page, test } from '@playwright/test';
import { ComplianceProfileSchema } from '../src/domain/complianceSchemas.ts';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  type TechPackProject,
} from '../src/domain/schemas.ts';
import { axeViolations, measureScreen, type ScreenMetrics } from './support/metrics.ts';
import { devHeaders, goToStep, openPack, setTheme, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 6: step 4, Sewing, artwork, labels and care, packing and quality.

const PANEL = '[data-testid="step-panel"]';
const FRAME = '[data-testid="editor-frame"]';
const WIDTHS = [320, 390, 640, 768, 1280, 1440];
const TABS = ['Sewing', 'Artwork', 'Labels and care', 'Packing', 'Quality'] as const;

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
async function makePack(page: Page) {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `SEW-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Sewing hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

const readPack = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') })).json()) as {
      project: TechPackProject;
    }
  ).project;

test('step 4 meets the rules at six widths across every tab', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'widths are set here');
  test.setTimeout(180_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, 'Sewing, artwork and labels');
    for (const tab of TABS) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      expectCalm(await measureScreen(page, PANEL), `${tab} at ${width}px`);
      if (width <= 390 && tab === 'Sewing') {
        const frame = await measureScreen(page, FRAME);
        expect
          .soft(frame.controlsOnFirstScreen, `${tab} at ${width}px: controls on a phone's first screen`)
          .toBeLessThanOrEqual(15);
      }
    }
  }
});

test('step 4 is clean under axe in three looks across every tab', async ({ page }) => {
  test.setTimeout(120_000);
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Sewing, artwork and labels');
  for (const tab of TABS) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      expect(await axeViolations(page, [PANEL]), `${tab} ${theme}`).toEqual([]);
    }
  }
});

test('stitch types show plain words first and label sheets print legal languages', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'saves a pack; once is enough');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);

  // Seed EU (DE, FR) and SA markets plus a 100% cotton shell material so market label sheets print legal languages.
  const putRes = await page.request.put(`/api/v1/projects/${pack.id}`, {
    headers: devHeaders('customer_alpha'),
    data: {
      expectedRevision: pack.revisionNumber,
      project: {
        ...pack,
        materials: [
          {
            id: 'mat_cotton_1',
            materialCode: 'MAT-01',
            materialName: 'Heavy Cotton Fleece',
            materialType: 'knit_fabric',
            knitOrWoven: 'knit',
            structureDescription: '',
            compositionFibers: [{ fiberName: 'Cotton', percentage: 100 }],
            compositionSummary: createUserTraceableString('100% Cotton', 'usr_cust_alpha_01'),
            weightSpec: createUserTraceableNumber(380, 'usr_cust_alpha_01'),
            weightUnit: 'gsm',
            fullWidth: createMissingTraceableNumber('usr_cust_alpha_01'),
            usableWidth: createMissingTraceableNumber('usr_cust_alpha_01'),
            widthUnit: 'cm',
            colorOrShadeNote: '',
            finishTreatment: '',
            coatingOrLamination: '',
            stretchProperties: '',
            shrinkageRequirement: createMissingTraceableString('usr_cust_alpha_01'),
            performanceProperties: '',
            placementUsage: '',
            supplierRef: '',
            supplierMaterialCode: '',
            approvedAlternatives: [],
            testingRequirements: '',
            supportingAssetIds: [],
            verificationStatus: 'unverified',
            notes: '',
          },
        ],
        compliance: ComplianceProfileSchema.parse({
          ...(pack.compliance ?? {}),
          targetMarkets: ['EU', 'SA'],
          euMemberStates: ['DE', 'FR'],
        }),
      },
    },
  });
  expect(putRes.status(), await putRes.text()).toBe(200);

  await openPack(page, pack.id);
  await setView(page, 'simple');
  await goToStep(page, 'Sewing, artwork and labels');

  // Sewing tab: add a step (auto-opens sheet), expand technical details, pick Overlock 4 threads (ISO 514)
  const opsBefore = pack.constructionSpecs.length;
  const opCode = `OP-${String(opsBefore + 1).padStart(2, '0')}`;
  await page.getByRole('button', { name: 'Add a sewing step' }).click();
  const sheet = page.getByRole('dialog', { name: new RegExp(opCode) });
  await sheet.waitFor();
  const stitchBtn = sheet.getByRole('button', { name: /Stitch type/ });
  if (!(await stitchBtn.isVisible())) {
    await sheet.locator('summary').first().click();
  }
  await stitchBtn.click();
  await page.getByRole('option', { name: 'Overlock, 4 threads (ISO 514)' }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('sewing-step')).toContainText('Overlock, 4 threads (ISO 514)');

  // Labels and care tab: EU (German/French) and Saudi (RTL Arabic) legal wording appear with lang attributes
  await page.getByRole('tab', { name: 'Labels and care', exact: true }).click();
  await expect(page.locator('[lang="fr"]').first()).toBeVisible();
  await expect(page.locator('[lang="de"]').first()).toBeVisible();
  await expect(page.locator('[lang="ar"][dir="rtl"]').first()).toBeVisible();

  // Save and verify the sewing step persisted
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(
      async () =>
        (await readPack(page, pack.id)).constructionSpecs.find((op) => op.operationCode === opCode)?.stitchTypeIsoCode,
    )
    .toBe('514');
});
