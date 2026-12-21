import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, goToStep, openPack, setView, signInAs } from './support/studio.ts';

// Plan 3, Task 3: Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z in every step, one undo list
// for the pack (Hateem, 4 Dec 2026). Each check proves the result through the
// saved pack. Desktop only for the keys; the buttons are checked on a phone.

let counter = 0;
async function makePack(page: Page) {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `UNDO-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Undo hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const created = ((await res.json()) as { project: TechPackProject }).project;
  // Submit once so Step 7 (Samples and fit) is visible for testing undo across all 7 steps.
  const sub = await page.request.post(`/api/v1/projects/${created.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: { customerNotes: 'Unlock samples for undo test', confirmedByUser: true, includeSubmissionPdf: false },
  });
  expect(sub.status(), await sub.text()).toBe(201);
  return readPack(page, created.id);
}

async function readPack(page: Page, id: string) {
  const res = await page.request.get(`/api/v1/projects/${id}`, { headers: devHeaders('customer_alpha') });
  return ((await res.json()) as { project: TechPackProject }).project;
}

async function save(page: Page) {
  await page
    .getByTestId('editor-bar')
    .getByRole('button', { name: /^Save$|^Try saving again$/ })
    .click();
  await expect(page.getByTestId('editor-bar').getByText('Saved', { exact: true })).toBeVisible();
}

type StepCase = { step: string; change(page: Page): Promise<void>; value(pack: TechPackProject): unknown };

const CASES: StepCase[] = [
  {
    step: 'Style and sizes',
    change: (page) => page.getByRole('textbox', { name: 'Product name' }).fill('Undo me'),
    value: (p) => p.style.styleName,
  },
  {
    step: 'Measurements (POM)',
    change: async (page) => {
      const box = page.getByRole('textbox', { name: /^Starting size/ });
      await box.fill('61.5');
      await box.press('Tab');
    },
    value: (p) => [...p.pointsOfMeasure].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))[0].baseSizeValue.value,
  },
  {
    step: 'Materials (BOM) and colours',
    change: async (page) => {
      await page.getByTestId('btn-add-fabric').click();
      await page.keyboard.press('Escape');
    },
    value: (p) => (p.materials ?? []).length,
  },
  {
    step: 'Sewing, artwork and labels',
    change: async (page) => {
      await page.getByRole('button', { name: 'Add a sewing step' }).click();
      await page.keyboard.press('Escape');
    },
    value: (p) => p.constructionSpecs.length,
  },
  {
    step: 'Drawings',
    change: async (page) => {
      await page.getByRole('textbox', { name: 'New section title' }).fill('Undo extras');
      await page.getByRole('button', { name: 'Add section' }).click();
    },
    value: (p) => p.customSections.length,
  },
  {
    step: 'Markets and rules',
    change: (page) => page.getByRole('checkbox', { name: 'European Union' }).check(),
    value: (p) => (p.compliance?.targetMarkets ?? []).join(','),
  },
  {
    step: 'Samples and fit',
    change: (page) => page.getByRole('button', { name: /Add 3D file/ }).click(),
    value: (p) => (p.threeDLinks ?? []).length,
  },
];

for (const { step, change, value } of CASES) {
  test(`${step}: Cmd/Ctrl+Z undoes a change and Shift+Cmd/Ctrl+Z does it again`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'keys are checked on desktop');
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page);
    const before = value(pack);
    await openPack(page, pack.id);
    await setView(page, 'simple');
    await goToStep(page, step);
    await change(page);
    // Leave the step and come back: the box that was typed in is gone, so the
    // browser's own text undo cannot do this (it passed the text steps by
    // itself before the editor had an undo, 4 Dec 2026).
    await goToStep(page, step === 'Drawings' ? 'Markets and rules' : 'Drawings');
    await goToStep(page, step);
    await page.getByRole('heading', { level: 2 }).first().click();
    await page.keyboard.press('ControlOrMeta+z');
    await save(page);
    expect(value(await readPack(page, pack.id)), 'undone, then saved').toEqual(before);

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await save(page);
    expect(value(await readPack(page, pack.id)), 'done again, then saved').not.toEqual(before);
  });
}

test('undoing a change made in another step goes back there and says so', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keys are checked on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  await page.getByRole('textbox', { name: 'Product name' }).fill('Changed in step 1');
  await goToStep(page, 'Markets and rules');
  await page.getByRole('heading', { level: 2 }).first().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('heading', { level: 2, name: 'Style and sizes', exact: true })).toBeVisible();
  await expect(page.getByTestId('undo-status')).toContainText('Style and sizes');
  await expect(page.getByRole('textbox', { name: 'Product name' })).toHaveValue(pack.style.styleName);
});

test('typing a word is one change, and several changes come back one by one', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keys are checked on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  const name = page.getByRole('textbox', { name: 'Product name' });
  await name.fill('');
  await name.pressSequentially('Burst', { delay: 30 });
  await page.getByRole('heading', { level: 2 }).first().click();
  for (const code of ['UNDO-A', 'UNDO-B', 'UNDO-C']) {
    await page.getByRole('textbox', { name: 'Style code' }).fill(code);
    await page.getByRole('heading', { level: 2 }).first().click();
    await page.waitForTimeout(1100);
  }
  for (const expected of ['UNDO-B', 'UNDO-A', pack.style.styleCode]) {
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByRole('textbox', { name: 'Style code' })).toHaveValue(expected);
  }
  await expect(name).toHaveValue('Burst');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(name).toHaveValue(pack.style.styleName);
});

test('on a phone, Undo is a button in the bar and Redo is under More', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the buttons are checked on a phone');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);
  const bar = page.getByTestId('editor-bar');
  await expect(bar.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Product name' }).fill('Phone undo');
  await bar.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Product name' })).toHaveValue(pack.style.styleName);
  // At 320px the bar has no room for a sixth button, so phones keep Redo under More.
  await bar.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Redo', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Product name' })).toHaveValue('Phone undo');
});

test('Cmd/Ctrl+Z inside text inputs, revision notes, and costing does not roll back pack history', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'keys are checked on desktop');
  await signInAs(page, 'customer_alpha');
  const pack = await makePack(page);
  await openPack(page, pack.id);

  // Make a pack edit in Step 1 and leave/return so its input has no browser text-undo stack,
  // while pack history still holds the snapshot.
  const productName = page.getByRole('textbox', { name: 'Product name' });
  await productName.fill('Kept style name');
  await goToStep(page, 'Drawings');
  await goToStep(page, 'Style and sizes');

  // Type into Style code and press Cmd/Ctrl+Z: native text undo applies to Style code
  // without triggering pack-level undo or reverting Product name.
  const styleCode = page.getByRole('textbox', { name: 'Style code' });
  await styleCode.click();
  await styleCode.pressSequentially('-TYPO');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(styleCode).toHaveValue(pack.style.styleCode);
  await expect(productName).toHaveValue('Kept style name');
  await expect(page.getByTestId('undo-status')).toBeHidden();

  // Go to Check & Send, type in local-state Revision snapshot notes, and press Cmd/Ctrl+Z:
  // native text undo applies locally; must stay on Check & Send and leave Step 1 intact.
  await goToStep(page, /Check and send/);
  const revisionNotes = page.getByRole('textbox', { name: 'Revision snapshot notes' });
  await revisionNotes.click();
  await revisionNotes.pressSequentially('Proto 1');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(revisionNotes).toBeVisible();
  await expect(revisionNotes).toHaveValue('');
  await expect(page.getByTestId('undo-status')).toBeHidden();

  // Go to Costing, click non-editable page background, and press Cmd/Ctrl+Z:
  // must stay on Costing and not roll back the Step 1 edit.
  await goToStep(page, /Target costing|Costing/);
  await expect(page.getByTestId('costing-panel')).toBeVisible();
  await page.getByRole('heading', { level: 2 }).first().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('costing-panel')).toBeVisible();
  await expect(page.getByTestId('undo-status')).toBeHidden();

  // Verify the Step 1 pack edit is still intact.
  await goToStep(page, 'Style and sizes');
  await expect(productName).toHaveValue('Kept style name');
});
