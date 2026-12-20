import { expect, type Page, test } from '@playwright/test';
import { axeViolations, measureScreen } from './support/metrics.ts';
import { devHeaders, signInAs } from './support/studio.ts';

const HOME = '[data-testid="projects-home"]';

async function openHome(page: Page) {
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByRole('heading', { name: 'Your tech packs', level: 1 }).waitFor();
}

let seq = 0;
async function createPack(
  page: Page,
  name: string,
  options: { categoryId?: string; seasonOrCollection?: string; folder?: string } = {},
) {
  seq += 1;
  const code = `BRD-${Date.now().toString(36).toUpperCase()}-${seq}`;
  const fullName = `${name} ${code.slice(4)}`;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: code,
      styleName: fullName,
      categoryId: options.categoryId ?? 'hoodies_sweatshirts',
      seasonOrCollection: options.seasonOrCollection ?? '',
      folder: options.folder ?? 'General Development',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { project } = await res.json();
  return { id: project.id as string, code, name: fullName };
}

test.describe('Kanban board, managed folders, season/tag filters, and bulk actions', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop workspace home tests.');
  });

  test('Board view persists across reloads, moves styles between Draft and In progress, and rejects drops into review columns', async ({
    page,
  }) => {
    const pack = await createPack(page, 'Board fleece', { seasonOrCollection: 'AW26' });
    await openHome(page);

    // Switch to Board view and verify reload persistence
    await page.getByRole('radio', { name: 'Board' }).click();
    await expect(page.getByTestId('pack-board')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('pack-board')).toBeVisible();

    const draftCol = page.getByTestId('board-column-draft');
    const inProgressCol = page.getByTestId('board-column-in_progress');
    const submittedCol = page.getByTestId('board-column-submitted');

    await expect(draftCol.getByTestId(`board-card-${pack.id}`)).toBeVisible();

    // Drag card onto submission-governed column -> rejected with accessible status message
    await draftCol.getByTestId(`board-card-${pack.id}`).dragTo(submittedCol);
    await expect(page.getByTestId('board-status-message')).toContainText('cannot be dropped into Sent to RUN APPAREL');
    await expect(draftCol.getByTestId(`board-card-${pack.id}`)).toBeVisible();

    // Move via keyboard-accessible PackMenu from Draft -> In progress
    await page.getByRole('button', { name: `More for ${pack.name}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move to In progress' }).click();
    await expect(inProgressCol.getByTestId(`board-card-${pack.id}`)).toBeVisible();

    // Drag card from In progress back to Draft
    await inProgressCol.getByTestId(`board-card-${pack.id}`).dragTo(draftCol);
    await expect(draftCol.getByTestId(`board-card-${pack.id}`)).toBeVisible();

    // Check accessibility & layout rules on Board view
    const m = await measureScreen(page, HOME);
    expect.soft(m.controlsUnder44, 'controls under 44px').toBe(0);
    expect.soft(m.pctTextUnder12, 'text under 12px').toBe(0);
    expect.soft(m.nestedBorders, 'nested borders').toBe(0);
    expect.soft(m.sideways, 'sideways page overflow').toBe(false);
    expect(await axeViolations(page, [HOME])).toEqual([]);

    // Restore Cards view for subsequent tests
    await page.getByRole('radio', { name: 'Cards' }).click();
  });

  test('Manage folders creates & renames folders, bulk actions update styles, and Season/Tag filters work', async ({
    page,
  }) => {
    const uniqueSuffix = Date.now().toString(36).toUpperCase();
    const folderInitial = `Drop ${uniqueSuffix}`;
    const folderRenamed = `Capsule ${uniqueSuffix}`;
    const seasonTag = `AW26-${uniqueSuffix}`;
    const tagLabel = `Fleece-${uniqueSuffix}`;

    const p1 = await createPack(page, 'Bulk hoodie', { seasonOrCollection: 'SS26' });
    const p2 = await createPack(page, 'Bulk shell', { categoryId: 'jackets_outerwear', seasonOrCollection: 'SS26' });

    await openHome(page);

    // Create folder via Manage folders dialog
    await page.getByTestId('btn-manage-folders').click();
    const manageDialog = page.getByTestId('manage-folders-dialog');
    await expect(manageDialog).toBeVisible();
    await page.getByTestId('input-new-folder-name').fill(folderInitial);
    await page.getByTestId('btn-create-folder').click();
    await expect(manageDialog.getByText(folderInitial, { exact: true })).toBeVisible();
    await manageDialog.getByRole('button', { name: 'Done' }).click();

    // Select both styles and bulk move to folder
    await page.getByTestId(`select-project-${p1.id}`).check({ force: true });
    await page.getByTestId(`select-project-${p2.id}`).check({ force: true });
    await expect(page.getByTestId('bulk-selected-count')).toHaveText('2 styles selected');

    await page.getByTestId('btn-bulk-move-folder').click();
    const moveDialog = page.getByTestId('move-folder-dialog');
    await moveDialog.getByRole('button', { name: /Existing folder/ }).click();
    await page.getByRole('option', { name: folderInitial }).click();
    await page.getByTestId('btn-confirm-move-folder').click();
    await expect(moveDialog).toBeHidden();

    // Bulk edit season & tags
    await page.getByTestId('btn-bulk-season-tags').click();
    const metaDialog = page.getByTestId('bulk-season-tags-dialog');
    await page.getByTestId('checkbox-bulk-update-season').check({ force: true });
    await page.getByTestId('input-bulk-season').fill(seasonTag);
    await page.getByTestId('input-bulk-add-tags').fill(tagLabel);
    await page.getByTestId('btn-confirm-bulk-season-tags').click();
    await expect(metaDialog).toBeHidden();

    // Rename folder across both styles
    await page.getByTestId('btn-manage-folders').click();
    await page.getByTestId(`btn-rename-folder-${folderInitial}`).click();
    await page.getByTestId('input-rename-folder').fill(folderRenamed);
    await page.getByTestId('btn-save-folder-rename').click();
    await expect(page.getByTestId('manage-folders-dialog').getByText(folderRenamed, { exact: true })).toBeVisible();
    await page.getByTestId('manage-folders-dialog').getByRole('button', { name: 'Done' }).click();

    // Filter by Season and Tag in HomeFilters
    await page.getByRole('button', { name: /Filter and sort/ }).click();
    await page.getByRole('button', { name: /Season/ }).click();
    await page.getByRole('option', { name: seasonTag }).click();
    await page.getByRole('button', { name: /Tag/ }).click();
    await page.getByRole('option', { name: tagLabel }).click();

    const cards = page.locator(HOME).getByRole('article');
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText(folderRenamed);
    await expect(cards.first()).toContainText(tagLabel);

    // Bulk archive with confirmation
    await page.getByTestId('btn-bulk-archive').click();
    await expect(page.getByTestId('bulk-archive-dialog')).toBeVisible();
    await page.getByTestId('btn-confirm-bulk-archive').click();
    await expect(page.getByTestId('bulk-archive-dialog')).toBeHidden();
    await expect(cards).toHaveCount(0);
  });
});
