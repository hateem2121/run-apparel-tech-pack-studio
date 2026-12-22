import { expect, type Page, test } from '@playwright/test';
import { axeViolations, measureScreen } from './support/metrics.ts';
import { type DevFixture, devHeaders, setTheme, signInAs } from './support/studio.ts';

// Plan 2, Task 6: the Projects home says what to do next. Plain statuses
// (with "Changes requested" from Task 5), one next action per pack, every old
// action behind "More", search always shown, the rest under "Filter and sort".
// Hateem, 4 Dec 2026: on the home, the home owns "New tech pack" (the header's
// copy is hidden there only).

const HOME = '[data-testid="projects-home"]';
const WIDTHS = [320, 390, 640, 768, 1280, 1440];

async function openHome(page: Page, fixture: DevFixture = 'customer_alpha') {
  await signInAs(page, fixture);
  await page.goto('/');
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
}

let packCounter = 0;
async function makePack(page: Page, name: string, categoryId = 'hoodies_sweatshirts') {
  packCounter += 1;
  const code = `HOME-${Date.now().toString(36).toUpperCase()}-${packCounter}`;
  // Every run shares one studio, so each pack's name is made unique.
  const fullName = `${name} ${code.slice(5)}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: { styleCode: code, styleName: fullName, categoryId },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { project } = await res.json();
  return { id: project.id as string, code, name: fullName, revision: project.revisionNumber as number };
}

/** Alpha sends the pack; RUN staff open it and ask for changes. */
async function requestChanges(page: Page, pack: { id: string; revision: number }) {
  const sent = await page.request.post(`/api/v1/projects/${pack.id}/submissions`, {
    headers: devHeaders('customer_alpha'),
    data: {
      includeSubmissionPdf: false,
      expectedRevision: pack.revision,
      confirmedByUser: true,
      idempotencyKey: `home-${pack.id}`,
    },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
  const submissionId = (await sent.json()).submission.id as string;
  const started = await page.request.post(`/api/v1/submissions/${submissionId}/start-review`, {
    headers: devHeaders('run_staff'),
    data: {},
  });
  expect(started.ok(), await started.text()).toBe(true);
  const decided = await page.request.post(`/api/v1/submissions/${submissionId}/decisions`, {
    headers: devHeaders('run_staff'),
    data: { decision: 'revision_requested', rationale: 'Please check the chest width.', associatedFeedbackIds: [] },
  });
  expect(decided.ok(), await decided.text()).toBe(true);
}

function card(page: Page, name: string) {
  return page
    .locator(HOME)
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
}

async function chooseFromMore(page: Page, packName: string, item: string) {
  await page.getByRole('button', { name: `More for ${packName}`, exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('the first screen has 15 controls or fewer on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone width only.');
  await openHome(page);
  const metrics = await measureScreen(page);
  expect(metrics.controlsOnFirstScreen).toBeLessThanOrEqual(15);
});

test('the home owns "New tech pack": one main button, the header copy only elsewhere', async ({ page }) => {
  await openHome(page);
  await expect(page.getByRole('button', { name: 'New tech pack' })).toHaveCount(1);
  await expect(page.locator(HOME).getByRole('button', { name: 'New tech pack' })).toBeVisible();
  expect((await measureScreen(page)).primaryButtons).toBe(1);
  await page.goto('/?view=templates');
  await expect(page.getByTestId('app-header').getByRole('button', { name: 'New tech pack' })).toBeVisible();
});

test('the next action opens the pack', async ({ page }) => {
  const pack = await makePack(page, 'Next action hoodie');
  await openHome(page);
  await card(page, pack.name)
    .getByRole('button', { name: /^Continue/ })
    .click();
  await page.getByTestId('editor-frame').waitFor();
});

test('a pack with changes requested says so and offers "See what to change"', async ({ page }) => {
  const pack = await makePack(page, 'Sent back hoodie');
  await requestChanges(page, pack);
  await openHome(page);
  const sentBack = card(page, pack.name);
  await expect(sentBack.getByText('Changes requested', { exact: true })).toBeVisible();
  await sentBack.getByRole('button', { name: /^See what to change/ }).click();
  await page.getByTestId('editor-frame').waitFor();
  await expect(page.getByText('Please check the chest width.').first()).toBeVisible();
});

test('"Changes requested" can be found with the status filter', async ({ page }) => {
  const pack = await makePack(page, 'Filter me back');
  await requestChanges(page, pack);
  await openHome(page);
  await page.getByRole('button', { name: /Filter and sort/ }).click();
  await page.getByRole('button', { name: /Status/ }).click();
  await page.getByRole('option', { name: 'Changes requested' }).click();
  const cards = page.locator(HOME).getByRole('article');
  await expect(card(page, pack.name)).toBeVisible();
  await expect(cards.filter({ hasNot: page.getByText('Changes requested', { exact: true }) })).toHaveCount(0);
});

test('every old action still works through "More"', async ({ page }) => {
  const { name } = await makePack(page, 'More menu trail tee', 'tshirts_polos');
  await openHome(page);

  await chooseFromMore(page, name, 'Add to favourites');
  await expect(card(page, name).getByText('Favourite', { exact: true })).toBeVisible();
  await chooseFromMore(page, name, 'Remove from favourites');
  await expect(card(page, name).getByText('Favourite', { exact: true })).toBeHidden();

  const download = page.waitForEvent('download');
  await chooseFromMore(page, name, 'Download a copy');
  expect((await download).suggestedFilename()).toMatch(/\.runpack\.json$/);

  await chooseFromMore(page, name, 'Duplicate');
  await expect(card(page, `${name} (Copy)`).first()).toBeVisible();

  await chooseFromMore(page, name, 'Rename');
  const renameDialog = page.getByRole('dialog', { name: `Rename ${name}` });
  await expect(renameDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(renameDialog).toBeHidden();

  await chooseFromMore(page, name, 'Archive');
  const confirm = page.getByRole('dialog', { name: `Archive ${name}?` });
  await confirm.getByRole('button', { name: 'Archive' }).click();
  await expect(card(page, name)).toBeHidden();

  await page.getByRole('button', { name: /Filter and sort/ }).click();
  await page.getByRole('button', { name: /Status/ }).click();
  await page.getByRole('option', { name: 'Archived' }).click();
  await chooseFromMore(page, name, 'Restore');
  await page.getByRole('button', { name: /Status/ }).click();
  await page.getByRole('option', { name: 'Active' }).click();
  await expect(card(page, name)).toBeVisible();
});

test('search is always shown and filters are found and applied', async ({ page }) => {
  const jacket = await makePack(page, 'Search target jacket', 'jackets_outerwear');
  await openHome(page);
  await page.getByRole('searchbox', { name: 'Search your tech packs' }).fill(jacket.code);
  await expect(card(page, jacket.name)).toBeVisible();
  await expect(page.locator(HOME).getByRole('article')).toHaveCount(1);
  await page.getByRole('button', { name: 'Clear search' }).click();

  await page.getByRole('button', { name: /Filter and sort/ }).click();
  await page.getByRole('button', { name: /Kind of product/ }).click();
  await page.getByRole('option', { name: 'Jackets' }).click();
  const cards = page.locator(HOME).getByRole('article');
  await expect(card(page, jacket.name)).toBeVisible();
  await expect(cards.filter({ hasNot: page.getByText('Jackets', { exact: true }) })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByRole('button', { name: /Kind of product/ })).toContainText('All kinds');
});

test('the table view has the same actions and is remembered', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The table view is a desktop choice, as before.');
  const shorts = await makePack(page, 'Table view shorts', 'shorts_trousers_leggings');
  await openHome(page);
  await page.getByRole('radio', { name: 'Table' }).click();
  const row = page.locator(HOME).getByRole('row').filter({ hasText: shorts.name });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: `More for ${shorts.name}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator(HOME).getByRole('table')).toBeVisible();
  await page.getByRole('radio', { name: 'Cards' }).click();
});

test('a staff account sees "New tech pack"', async ({ page }) => {
  await openHome(page, 'run_staff');
  await expect(page.getByRole('button', { name: 'New tech pack' })).toBeVisible();
});

test('an empty studio shows the empty state with the three steps', async ({ page }) => {
  await openHome(page, 'customer_beta');
  const empty = page.getByTestId('home-empty');
  await expect(empty.getByRole('heading', { name: 'You have no tech packs yet.' })).toBeVisible();
  await expect(empty.getByRole('listitem')).toHaveCount(3);
  await expect(empty.getByRole('button', { name: 'Start your first tech pack' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New tech pack' })).toHaveCount(0);
  expect((await measureScreen(page)).primaryButtons).toBe(1);
});

test.describe('responsive bulk-export bar', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Viewports are explicitly set per test.');
  });

  for (const vp of [
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ]) {
    test(`mobile ${vp.width}x${vp.height} renders a compact <=64px sticky single-row bar with Export menu`, async ({
      page,
    }) => {
      const pack = await makePack(page, `Mobile bulk ${vp.width}`);
      await page.setViewportSize(vp);
      await openHome(page);

      await page.getByTestId(`select-project-${pack.id}`).check();

      const bar = page.getByTestId('bulk-export-bar');
      await expect(bar).toBeVisible();
      await expect(page.getByTestId('bulk-selected-count')).toHaveText('1 style selected');

      const barMetrics = await bar.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return {
          height: rect.height,
          position: getComputedStyle(el).position,
          sideways: document.documentElement.scrollWidth > window.innerWidth + 1,
        };
      });
      expect(barMetrics.height).toBeLessThanOrEqual(64);
      expect(barMetrics.position).toBe('sticky');
      expect(barMetrics.sideways).toBe(false);

      const clearBtn = page.getByTestId('btn-clear-selection');
      await expect(clearBtn).toHaveAttribute('aria-label', 'Clear selection');
      const clearBox = await clearBtn.boundingBox();
      expect(clearBox?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(clearBox?.height ?? 0).toBeGreaterThanOrEqual(44);

      await expect(page.getByTestId('btn-open-line-sheet')).toHaveCount(0);
      await expect(page.getByTestId('btn-export-collection-excel')).toHaveCount(0);
      await expect(page.getByTestId('btn-open-batch-zip')).toHaveCount(0);

      const exportTrigger = page.getByTestId('btn-bulk-export-menu');
      await expect(exportTrigger).toBeVisible();
      await exportTrigger.click();

      await expect(page.getByRole('menuitem', { name: 'Line sheet PDF' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Collection Excel' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Batch ZIP export' })).toBeVisible();

      await page.getByRole('menuitem', { name: 'Line sheet PDF' }).click();
      const lineSheetDialog = page.getByRole('dialog', { name: 'Download visual line sheet PDF' });
      await expect(lineSheetDialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(lineSheetDialog).toBeHidden();

      await exportTrigger.click();
      await page.getByRole('menuitem', { name: 'Batch ZIP export' }).click();
      const zipDialog = page.getByRole('dialog', { name: 'Batch export ZIP archive' });
      await expect(zipDialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(zipDialog).toBeHidden();

      await clearBtn.click();
      await expect(bar).toBeHidden();
    });
  }

  test('desktop keeps all three inline export buttons and stays sticky', async ({ page }) => {
    const pack = await makePack(page, 'Desktop bulk pack');
    await page.setViewportSize({ width: 1280, height: 800 });
    await openHome(page);

    await page.getByTestId(`select-project-${pack.id}`).check();

    const bar = page.getByTestId('bulk-export-bar');
    await expect(bar).toBeVisible();
    await expect(page.getByTestId('bulk-selected-count')).toHaveText('1 style selected');
    await expect(page.getByTestId('btn-clear-selection')).toBeVisible();
    await expect(page.getByTestId('btn-open-line-sheet')).toBeVisible();
    await expect(page.getByTestId('btn-export-collection-excel')).toBeVisible();
    await expect(page.getByTestId('btn-open-batch-zip')).toBeVisible();
    await expect(page.getByTestId('btn-bulk-export-menu')).toHaveCount(0);

    const position = await bar.evaluate((el) => getComputedStyle(el).position);
    expect(position).toBe('sticky');
  });

  test('short landscape viewport (844x390) disables sticky pinning on the bulk-export bar', async ({ page }) => {
    const pack = await makePack(page, 'Landscape bulk pack');
    await page.setViewportSize({ width: 844, height: 390 });
    await openHome(page);

    await page.getByTestId(`select-project-${pack.id}`).check();

    const bar = page.getByTestId('bulk-export-bar');
    await expect(bar).toBeVisible();
    const position = await bar.evaluate((el) => getComputedStyle(el).position);
    expect(position).not.toBe('sticky');
  });
});

test.describe('the rules at six widths and in three looks', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set here.');
  });

  for (const width of WIDTHS) {
    test(`the home meets the rules at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openHome(page);
      const m = await measureScreen(page, HOME);
      expect.soft(m.controlsUnder44, 'controls under 44px').toBe(0);
      expect.soft(m.pctTextUnder12, 'text under 12px').toBe(0);
      expect.soft(m.nestedBorders, 'boxes inside boxes').toBe(0);
      expect.soft(m.borderColours, 'line colours').toBeLessThanOrEqual(3);
      expect.soft(m.fontSizes, 'text sizes').toBeLessThanOrEqual(5);
      expect.soft(m.pctUppercaseText, 'text in capitals').toBeLessThanOrEqual(10);
      expect.soft(m.sideways, 'sideways scrolling').toBe(false);
      expect.soft((await measureScreen(page)).primaryButtons, 'main buttons on the page').toBeLessThanOrEqual(1);
    });
  }

  for (const theme of ['light', 'dark', 'high-contrast'] as const) {
    test(`axe finds nothing on the home in ${theme}`, async ({ page }) => {
      await openHome(page);
      await setTheme(page, theme);
      expect(await axeViolations(page, [HOME, '[data-testid="app-header"]'])).toEqual([]);
      await page.getByRole('button', { name: /Filter and sort/ }).click();
      expect(await axeViolations(page, [HOME]), 'filters open').toEqual([]);
    });
  }
});
