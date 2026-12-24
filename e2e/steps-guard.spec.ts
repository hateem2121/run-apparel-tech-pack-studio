import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { type DevFixture, devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 1: what the editor's other steps do today, proved through the
// saved pack (GET /api/v1/projects/:id), not through words on screen. Nothing
// covered these steps before Plan 3. They pass on the old screens by design and
// must still pass after each step is rebuilt: later tasks may change how a
// check finds a control, never what it checks. Desktop only: the behaviour,
// not the layout, is what is guarded here.

test.skip(({ viewport }) => (viewport?.width ?? 0) < 1000, 'behaviour checks run once, on desktop');

let counter = 0;
async function makePack(page: Page, fixture: DevFixture = 'customer_alpha') {
  counter += 1;
  const code = `GUARD-${Date.now().toString(36).toUpperCase()}-${counter}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders(fixture),
    data: { styleCode: code, styleName: `Guard hoodie ${counter}`, categoryId: 'hoodies_sweatshirts' },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

async function readPack(page: Page, id: string, fixture: DevFixture = 'customer_alpha'): Promise<TechPackProject> {
  const res = await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders(fixture) });
  expect(res.ok(), await res.text()).toBe(true);
  return ((await res.json()) as { project: TechPackProject }).project;
}

/** Opens a pack in the Simple view (the view is this browser's own choice). */
async function openSimple(page: Page, id: string) {
  await openPack(page, id);
  await setView(page, 'simple');
}

/** Saves the pack and waits until the server has the change. */
async function saveAndRead(
  page: Page,
  id: string,
  until: (pack: TechPackProject) => boolean,
  fixture: DevFixture = 'customer_alpha',
) {
  await page.keyboard.press('ControlOrMeta+s');
  let pack: TechPackProject | undefined;
  await expect
    .poll(
      async () => {
        const current = await readPack(page, id, fixture);
        pack = current;
        return until(current);
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  if (!pack) throw new Error('Expected saved pack');
  return pack;
}

test('step 1: name, add a size, change the starting size, remove a size', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const sizes = [...pack.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder);
  const base = sizes.find((size) => size.isBaseSize);
  if (!base) throw new Error('Expected starting size');
  const nextBase = sizes.find((size) => !size.isBaseSize && size.sortOrder > base.sortOrder);
  const removed = sizes.find((size) => !size.isBaseSize && size.id !== nextBase?.id);
  expect(nextBase && removed, 'the hoodie pack has sizes on both sides of its starting size').toBeTruthy();
  if (!nextBase || !removed) throw new Error('Expected next base and removed sizes');

  await openSimple(page, pack.id);
  await goToStep(page, 'Style and sizes');
  // Plan 3 Task 4: sizes are added and removed in the "Sizes" dialog; the starting size is a radio with a preview.
  await page.getByRole('textbox', { name: 'Product name' }).fill('Guarded trail hoodie');
  await page.getByRole('button', { name: 'Add or remove sizes' }).click();
  const sizesDialog = page.getByRole('dialog', { name: 'Sizes' });
  await sizesDialog.getByRole('textbox', { name: 'New size' }).fill('5XL');
  await sizesDialog.getByRole('button', { name: 'Add size' }).click();
  await sizesDialog.getByRole('button', { name: `Remove ${removed.code}` }).click();
  await sizesDialog.getByRole('button', { name: 'Done' }).click();
  await page
    .getByRole('radiogroup', { name: /^Starting size/ })
    .getByText(nextBase.code, { exact: true })
    .click();
  await page.getByRole('button', { name: `Use ${nextBase.code}`, exact: true }).click();

  const saved = await saveAndRead(page, pack.id, (p) => p.style.styleName === 'Guarded trail hoodie');
  const codes = saved.sizeSystem.sizes.map((size) => size.code);
  expect(codes).toContain('5XL');
  expect(codes).not.toContain(removed.code);
  expect(saved.sizeSystem.sizes.find((size) => size.isBaseSize)?.code).toBe(nextBase.code);
});

test('step 3: a fabric, a trim, synced factory BOM, a colour with lab dip, and removing a fabric', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openSimple(page, pack.id);
  await goToStep(page, 'Materials (BOM) and colours');

  const materialsBefore = (pack.materials ?? []).length;
  const matCode = `MAT-${String(materialsBefore + 1).padStart(2, '0')}`;
  await page.getByTestId('btn-add-fabric').click();
  const matSheet = page.getByRole('dialog', { name: new RegExp(matCode) });
  await matSheet.waitFor();
  await matSheet.getByRole('textbox', { name: 'Material name' }).fill('Guard fleece');
  await matSheet.getByRole('button', { name: 'Done' }).click();

  // Add and immediately delete a second fabric to verify safe deletion
  const goneCode = `MAT-${String(materialsBefore + 2).padStart(2, '0')}`;
  await page.getByTestId('btn-add-fabric').click();
  const goneSheet = page.getByRole('dialog', { name: new RegExp(goneCode) });
  await goneSheet.waitFor();
  await goneSheet.getByTestId('btn-delete-material').click();
  await expect(goneSheet).toBeHidden();

  // Add a trim on Trims & Hardware tab
  await page.getByTestId('step3-tab-trims').click();
  await page.getByTestId('btn-add-trim').click();
  const trimDialog = page.getByRole('dialog');
  await trimDialog.waitFor();
  await trimDialog.getByRole('textbox', { name: /Trim or hardware name/i }).fill('YKK #5 Coil Zip');
  await trimDialog.getByRole('button', { name: 'Done' }).click();

  // Add a colour + lab dip on Colours & Orders tab
  await page.getByTestId('step3-tab-colours').click();
  const coloursBefore = pack.colorways.length;
  const colourCode = `CW-${String(coloursBefore + 1).padStart(2, '0')}`;
  await page.getByTestId('btn-add-colour').click();
  const colourSheet = page.getByRole('dialog', { name: new RegExp(colourCode) });
  await colourSheet.waitFor();
  await colourSheet.getByRole('combobox', { name: 'Pantone or lab-dip reference' }).fill('19-4006 TCX');
  const labDipBtn = colourSheet.getByRole('button', { name: 'New lab-dip round' });
  if (!(await labDipBtn.isVisible())) {
    await colourSheet.locator('summary').first().click();
  }
  await labDipBtn.click();
  await colourSheet.getByRole('button', { name: 'Done' }).click();

  const saved = await saveAndRead(page, pack.id, (p) => p.colorways.length === coloursBefore + 1);
  const fleece = saved.materials?.find((m) => m.materialName === 'Guard fleece');
  expect(fleece, 'the new fabric is saved').toBeTruthy();
  if (!fleece) throw new Error('Expected Guard fleece material');
  expect(saved.materials?.some((m) => m.materialCode === goneCode)).toBe(false);
  expect(saved.materials?.some((m) => m.materialName === 'YKK #5 Coil Zip')).toBe(true);
  expect(saved.bomEntries.some((b) => b.materialId === fleece.id)).toBe(true);
  const colour = saved.colorways[coloursBefore];
  expect(colour.pantoneOrColorRef.value).toBe('19-4006 TCX');
  expect(colour.labDips?.length).toBe(1);
});

test('step 4: a sewing step, a care label and the carton count', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openSimple(page, pack.id);
  await goToStep(page, 'Sewing, artwork and labels');

  const opsBefore = pack.constructionSpecs.length;
  const opCode = `OP-${String(opsBefore + 1).padStart(2, '0')}`;
  await page.getByRole('button', { name: 'Add a sewing step' }).click();
  const opSheet = page.getByRole('dialog', { name: new RegExp(opCode) });
  await opSheet.waitFor();
  const isoInput = opSheet.getByRole('textbox', { name: 'ISO stitch code' });
  if (!(await isoInput.isVisible())) {
    await opSheet.locator('summary').first().click();
  }
  await isoInput.fill('514');
  await opSheet.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('tab', { name: 'Labels and care', exact: true }).click();
  const labelsBefore = pack.labelPackagingSpecs.length;
  await page.getByRole('button', { name: 'Add a label' }).click();
  const lblSheet = page.getByRole('dialog', { name: new RegExp(`Label ${labelsBefore + 1}`) });
  await lblSheet.waitFor();
  await lblSheet.getByRole('textbox', { name: 'Care, fibre or ISO 3758 text' }).fill('Wash at 30 degrees');
  await lblSheet.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('tab', { name: 'Packing', exact: true }).click();
  const cartonBox = page.getByRole('textbox', { name: 'Pieces per master carton' });
  if (!(await cartonBox.isVisible())) {
    await page.getByTestId('sewing-step').locator('summary').first().click();
  }
  await cartonBox.fill('24');

  const saved = await saveAndRead(page, pack.id, (p) => p.constructionSpecs.length === opsBefore + 1);
  expect(saved.constructionSpecs.find((op) => op.operationCode === opCode)?.stitchTypeIsoCode).toBe('514');
  expect(saved.labelPackagingSpecs[labelsBefore]?.careOrContentText).toBe('Wash at 30 degrees');
  expect(saved.packagingConfig?.unitsPerCarton.value).toBe(24);
});

test('step 5: a pin linked to a measurement, and an extra details section with a field', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  expect(pack.drawings.length, 'the hoodie pack starts with a drawing').toBeGreaterThan(0);
  expect(pack.pointsOfMeasure.length, 'the hoodie pack starts with measurements').toBeGreaterThan(0);
  const pom = pack.pointsOfMeasure[0];
  const pinsBefore = pack.drawings.reduce((sum, drawing) => sum + drawing.annotations.length, 0);

  await openSimple(page, pack.id);
  await goToStep(page, 'Drawings');
  await page.getByRole('button', { name: 'Add a pin' }).click();
  const pinSheet = page.getByRole('dialog', { name: 'Add a pin' });
  await pinSheet.getByRole('textbox', { name: 'Pin label' }).fill('Guard chest pin');
  await pinSheet.getByRole('button', { name: /Link to/ }).click();
  await page.getByRole('option', { name: new RegExp(pom.pomCode) }).click();
  await pinSheet.getByRole('button', { name: 'Place pin' }).click();

  await page.getByRole('textbox', { name: 'New section title' }).fill('Guard extras');
  await page.getByRole('button', { name: 'Add section' }).click();
  await page.getByRole('heading', { name: 'Guard extras' }).waitFor();

  const saved = await saveAndRead(page, pack.id, (p) =>
    p.customSections.some((section) => section.title === 'Guard extras'),
  );
  const pins = saved.drawings.flatMap((drawing) => drawing.annotations);
  expect(pins.length).toBe(pinsBefore + 1);
  expect(pins.find((pin) => pin.label === 'Guard chest pin')?.linkedPomId).toBe(pom.id);
  expect(saved.customSections.find((section) => section.title === 'Guard extras')?.fields.length).toBeGreaterThan(0);
});

test('step 6: a market and a garment weight', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const base = pack.sizeSystem.sizes.find((size) => size.isBaseSize);
  if (!base) throw new Error('Expected base size');
  await openSimple(page, pack.id);
  await goToStep(page, 'Markets and rules');
  await page.getByRole('checkbox', { name: 'European Union' }).check();
  await page.getByText(/Detailed market & compliance records/i).click();
  await page.getByRole('textbox', { name: `Size ${base.code}`, exact: true }).fill('420');

  const saved = await saveAndRead(page, pack.id, (p) => (p.compliance?.targetMarkets ?? []).includes('EU'));
  expect(saved.compliance?.garmentWeightsGrams?.[base.code]).toBe(420);
});

test('step 7: a sample round with a measured value, a factory comment file and a 3D file', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const raw = await makePack(page);
  const sub = await page.request.post(`/api/v1/projects/${raw.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: { customerNotes: 'Unlock samples for step 7 guard', confirmedByUser: true, includeSubmissionPdf: false },
  });
  expect(sub.status(), await sub.text()).toBe(201);
  const pack = await readPack(page, raw.id);
  await openSimple(page, pack.id);
  await goToStep(page, 'Samples and fit');

  await page.getByRole('button', { name: /Start round/ }).click();
  await page
    .getByLabel(/^Measured /)
    .first()
    .fill('55');

  const file = {
    format: 'run-apparel-factory-comments-v1',
    styleCode: pack.style.styleCode,
    author: 'Guard factory reader',
    comments: [{ about: 'General', text: 'Guard comment: please confirm the rib height.' }],
  };
  await page
    .getByTestId('factory-comments-panel')
    .locator('input[type=file]')
    .setInputFiles({
      name: 'comments.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(file)),
    });
  await page.getByRole('button', { name: 'Add to this pack' }).click();

  await page.getByRole('button', { name: /Add 3D file/ }).click();
  await page.getByLabel('File name').last().fill('GUARD_v1.zprj');

  const saved = await saveAndRead(page, pack.id, (p) => (p.sampleRounds ?? []).length === 1);
  const firstRound = saved.sampleRounds?.[0];
  if (!firstRound) throw new Error('Expected first sample round');
  const measured = firstRound.measurements.filter((m) => m.measuredValue !== null && m.measuredValue !== undefined);
  expect(measured.map((m) => m.measuredValue)).toContain(55);
  expect(saved.factoryComments?.map((c) => c.text)).toContain('Guard comment: please confirm the rib height.');
  expect(saved.threeDLinks?.map((link) => link.fileName)).toContain('GUARD_v1.zprj');
});

test('bring in a file: a measurement sheet updates a measurement', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  const base = pack.sizeSystem.sizes.find((size) => size.isBaseSize);
  if (!base) throw new Error('Expected base size');
  const pom = pack.pointsOfMeasure[0];
  const csv = [`POM Code,Point of Measure,Unit,${base.code}`, `${pom.pomCode},${pom.name},${pom.unit},71.5`].join('\n');

  await openSimple(page, pack.id);
  await page.getByTestId('editor-bar').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Bring in a file' }).click();
  const dialog = page.getByRole('dialog', { name: 'Bring in a file' });
  await dialog
    .getByTestId('import-file-input')
    .setInputFiles({ name: 'guard.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(dialog.getByText('guard.csv', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Check the changes' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog.getByRole('checkbox', { name: /^I reviewed these rows/ }).check();
  await dialog.getByRole('button', { name: 'Bring them in', exact: true }).click();

  await expect
    .poll(
      async () => (await readPack(page, pack.id)).pointsOfMeasure.find((p) => p.id === pom.id)?.baseSizeValue.value,
      { timeout: 10_000 },
    )
    .toBe(71.5);
});

test('costing (staff, own pack): a cost line is saved, and what a customer is told is recorded', async ({ page }) => {
  await signInAs(page, 'run_staff');
  const pack = await makePack(page, 'run_staff');
  await openPack(page, pack.id);
  await goToStep(page, 'Costing (staff only)');
  await page.getByTestId('costing-panel').getByRole('button', { name: 'Add line' }).click();
  await page.getByLabel('Line 1 description').fill('Guard fleece');
  await page.getByTestId('editor-bar').getByRole('button', { name: 'Save', exact: true }).click();

  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/api/v1/projects/${pack.id}/costing`, { headers: devHeaders('run_staff') });
        const { costing } = await res.json();
        return costing?.sheet?.materialLines?.map((line: { description: string }) => line.description) ?? [];
      },
      { timeout: 10_000 },
    )
    .toContain('Guard fleece');

  // A customer gets a brand-filtered target costing payload on its own pack (never staff-only fields) and 403 on other orgs.
  const customerPack = await makePack(page);
  const asCustomer = await page.request.get(`/api/v1/projects/${customerPack.id}/costing`, {
    headers: devHeaders('customer_alpha'),
  });
  expect(asCustomer.status()).toBe(200);
  const customerBody = await asCustomer.text();
  expect(customerBody).not.toContain('labourCmt');
  expect(customerBody).not.toContain('overheadPct');
  expect(customerBody).not.toContain('marginPct');
  const asCustomerOnStaff = await page.request.get(`/api/v1/projects/${pack.id}/costing`, {
    headers: devHeaders('customer_alpha'),
  });
  expect(asCustomerOnStaff.status()).toBe(403);
});
