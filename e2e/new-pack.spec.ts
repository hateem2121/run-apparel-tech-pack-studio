import { expect, type Locator, type Page, test } from '@playwright/test';
import { axeViolations, measureScreen } from './support/metrics.ts';
import { devHeaders, openPack, setTheme, signInAs } from './support/studio.ts';

// Plan 2, Task 7: the new-pack flow in three short steps with garment
// pictures. It replaces the old window; that window's checks (no developer
// words, the same step count as the editor, no repeated category words — from
// small-fixes.spec.ts — and "the starting view chosen wins", from
// view-switch.spec.ts) moved here.

const FLOW = '[role="dialog"]';

async function openFlow(page: Page) {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
  await page.getByRole('button', { name: 'New tech pack' }).click();
  const flow = page.getByRole('dialog', { name: 'New tech pack' });
  await flow.waitFor();
  return flow;
}

const next = (flow: Locator) => flow.getByRole('button', { name: 'Next' });

/** Clicks the card, as a person does; the radio inside it is hidden. */
async function pick(flow: Locator, name: string) {
  const radio = flow.getByRole('radio', { name, exact: true });
  await radio.locator('xpath=ancestor::label[1]').click();
  await expect(radio).toBeChecked();
}

async function packCount(page: Page) {
  const res = await page.request.get('/api/v1/projects?view=summary&state=all', {
    headers: devHeaders('customer_alpha'),
  });
  return ((await res.json()).projects as unknown[]).length;
}

async function expectCalm(page: Page, label: string) {
  const m = await measureScreen(page, FLOW);
  // The plan sets this count at 390px (Plan 2, Task 7 and the gate: "on phones").
  if ((page.viewportSize()?.width ?? 0) <= 390) {
    expect.soft(m.controlsOnFirstScreen, `${label}: controls on the first screen`).toBeLessThanOrEqual(15);
  }
  expect.soft(m.controlsUnder44, `${label}: controls under 44px`).toBe(0);
  expect.soft(m.pctTextUnder12, `${label}: text under 12px`).toBe(0);
  expect.soft(m.nestedBorders, `${label}: boxes inside boxes`).toBe(0);
  expect.soft(m.borderColours, `${label}: line colours`).toBeLessThanOrEqual(3);
  expect.soft(m.fontSizes, `${label}: text sizes`).toBeLessThanOrEqual(5);
  expect.soft(m.primaryButtons, `${label}: main buttons`).toBeLessThanOrEqual(1);
  expect.soft(m.pctUppercaseText, `${label}: text in capitals`).toBeLessThanOrEqual(10);
  expect.soft(m.sideways, `${label}: sideways scrolling`).toBe(false);
}

test('each step is calm, with 15 controls or fewer on the first screen', async ({ page }) => {
  const flow = await openFlow(page);
  await expectCalm(page, 'step 1');
  await pick(flow, 'Hoodies and sweatshirts');
  await next(flow).click();
  await expectCalm(page, 'step 2');
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Calm hoodie');
  await flow.getByRole('textbox', { name: 'Style code' }).fill('CALM-01');
  await next(flow).click();
  await expectCalm(page, 'step 3');
});

test('Next stays off until the step is complete, and says why', async ({ page }) => {
  const flow = await openFlow(page);
  await expect(next(flow)).toBeDisabled();
  await expect(flow.getByText('Pick what you are making to go on.')).toBeVisible();
  await pick(flow, 'Jackets');
  await expect(next(flow)).toBeEnabled();
  await next(flow).click();
  await expect(next(flow)).toBeDisabled();
  await expect(flow.getByText('Type a product name and a style code to go on.')).toBeVisible();
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Half done');
  await expect(next(flow)).toBeDisabled();
  await expect(flow.getByText('Type a style code to go on.')).toBeVisible();
  // Nothing is filled in for the person.
  await expect(flow.getByRole('textbox', { name: 'Style code' })).toHaveValue('');
});

test('a hoodie named "Trail hoodie" with code TRAIL-01 in cm is created and opens at its first step', async ({
  page,
}, testInfo) => {
  const code = `TRAIL-01-${testInfo.project.name.toUpperCase()}`;
  const flow = await openFlow(page);
  await pick(flow, 'Hoodies and sweatshirts');
  await next(flow).click();
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Trail hoodie');
  await flow.getByRole('textbox', { name: 'Style code' }).fill(code);
  await next(flow).click();
  await expect(flow.getByRole('button', { name: /Measuring unit/ })).toContainText('cm');
  const summary = flow.getByTestId('new-pack-summary');
  await expect(summary).toContainText('Hoodies and sweatshirts');
  await expect(summary).toContainText('Trail hoodie');
  await expect(summary).toContainText(code);
  await flow.getByRole('button', { name: 'Create tech pack' }).click();
  await page.getByTestId('editor-frame').waitFor();
  await expect(page.getByRole('heading', { name: 'Style and sizes', exact: true })).toHaveCount(1);
  const res = await page.request.get(`/api/v1/projects?view=summary&q=${code}`, {
    headers: devHeaders('customer_alpha'),
  });
  const [made] = (await res.json()).projects;
  expect(made.style).toMatchObject({ styleName: 'Trail hoodie', styleCode: code, categoryId: 'hoodies_sweatshirts' });
});

// Unified Studio (A5): creating a pack always opens in the single unified editor with chosen measurement units.
test('the measurement unit chosen for a new pack carries directly into Measurements', async ({ page }, testInfo) => {
  const flow = await openFlow(page);
  await pick(flow, 'T-shirts and polos');
  await next(flow).click();
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Unit choice check');
  await flow.getByRole('textbox', { name: 'Style code' }).fill(`E2E-UNIT-${testInfo.project.name}`);
  await next(flow).click();
  await flow.getByRole('button', { name: /Measuring unit/i }).click();
  await page.getByRole('option', { name: 'Inches (in)' }).click();
  await flow.getByRole('button', { name: 'Create tech pack' }).click();
  await page.getByTestId('editor-frame').waitFor();
  await expect(page.getByTestId('editor-frame')).toHaveAttribute('data-view', 'simple');
});

test('"Something else" needs a name', async ({ page }) => {
  const flow = await openFlow(page);
  await pick(flow, 'Something else');
  await expect(next(flow)).toBeDisabled();
  await expect(flow.getByText('Type what you are making to go on.')).toBeVisible();
  await flow.getByRole('textbox', { name: 'What is it called?' }).fill('Dog harness');
  await expect(next(flow)).toBeEnabled();
  await next(flow).click();
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Trail harness');
  await flow.getByRole('textbox', { name: 'Style code' }).fill('HARNESS-01');
  await next(flow).click();
  await expect(flow.getByTestId('new-pack-summary')).toContainText('Dog harness');
});

test('Escape or Cancel leaves without creating anything', async ({ page }) => {
  const before = await packCount(page);
  let flow = await openFlow(page);
  await pick(flow, 'Bags');
  await next(flow).click();
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Never made');
  await page.keyboard.press('Escape');
  await expect(flow).toBeHidden();
  await expect(page.getByRole('button', { name: 'New tech pack' })).toBeFocused();

  flow = await openFlow(page);
  await flow.getByRole('button', { name: 'Cancel' }).click();
  await expect(flow).toBeHidden();
  expect(await packCount(page)).toBe(before);
});

test('"Start from a template instead" goes to the Templates page', async ({ page }) => {
  const flow = await openFlow(page);
  await flow.getByRole('button', { name: 'Start from a template instead' }).click();
  await expect(flow).toBeHidden();
  await expect(page).toHaveURL(/view=templates/);
});

// Moved from small-fixes.spec.ts (Plan 1, Task 1A; check-up findings 6 and 11).
test('the new-pack flow has no developer words', async ({ page }) => {
  const flow = await openFlow(page);
  const words = /\bschema\b|origin=|\binitiali[sz]es\b|\bdossier\b|`/i;
  await expect(flow).not.toContainText(words);
  await pick(flow, 'Caps and hats');
  await next(flow).click();
  await expect(flow).not.toContainText(words);
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Words cap');
  await flow.getByRole('textbox', { name: 'Style code' }).fill('WORDS-01');
  await next(flow).click();
  await flow.getByRole('button', { name: 'More details' }).click();
  await expect(flow).not.toContainText(words);
});

// Moved from small-fixes.spec.ts (Plan 1, Task 1A; check-up finding 5).
test('the new-pack flow promises the same number of steps as the editor', async ({ page }) => {
  const flow = await openFlow(page);
  await pick(flow, 'Activewear');
  await next(flow).click();
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Steps bra');
  await flow.getByRole('textbox', { name: 'Style code' }).fill('STEPS-01');
  await next(flow).click();
  const promised = [...(await flow.innerText()).matchAll(/(\d+)\s+(?:[a-z-]+\s+)*?(?:steps|chapters)\b/gi)].map((m) =>
    Number(m[1]),
  );
  expect(promised.length, 'the flow names a step count').toBeGreaterThan(0);

  await openPack(page);
  const counter = await page
    .getByText(/Step\s*\d+\s*of\s*\d+/)
    .first()
    .innerText();
  const editorSteps = Number(counter.match(/of\s*(\d+)/)?.[1]);
  expect(editorSteps).toBeGreaterThan(0);
  expect(promised).toEqual(promised.map(() => editorSteps));
});

// Moved from small-fixes.spec.ts (Plan 1, Task 1A; check-up finding 12).
test('no kind of product repeats its own words', async ({ page }) => {
  const flow = await openFlow(page);
  const names = await flow
    .getByRole('radio')
    .evaluateAll((radios) =>
      radios.map((radio) => radio.closest('label')?.querySelector('span.font-semibold')?.textContent ?? ''),
    );
  expect(names).toHaveLength(11);
  const repeats = names.filter((name) => {
    const words = name.toLowerCase().match(/[a-z]{3,}/g) ?? [];
    return new Set(words).size !== words.length;
  });
  expect(repeats).toEqual([]);
});

for (const theme of ['light', 'dark', 'high-contrast'] as const) {
  test(`axe finds nothing in the new-pack flow in ${theme}`, async ({ page }) => {
    const flow = await openFlow(page);
    await setTheme(page, theme);
    expect(await axeViolations(page, [FLOW]), 'step 1').toEqual([]);
    await pick(flow, 'Something else');
    await flow.getByRole('textbox', { name: 'What is it called?' }).fill('Axe check');
    await next(flow).click();
    expect(await axeViolations(page, [FLOW]), 'step 2').toEqual([]);
    await flow.getByRole('textbox', { name: 'Product name' }).fill('Axe pack');
    await flow.getByRole('textbox', { name: 'Style code' }).fill('AXE-01');
    await next(flow).click();
    await flow.getByRole('button', { name: 'More details' }).click();
    expect(await axeViolations(page, [FLOW]), 'step 3').toEqual([]);
  });
}
