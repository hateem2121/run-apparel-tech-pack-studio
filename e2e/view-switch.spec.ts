import { expect, test } from '@playwright/test';
import { goToStep, openPack, setView, signInAs } from './support/studio.ts';

// Unified Studio (A5): the global Simple / Expert split was retired so every user
// gets one calm interface. Step 2 (Measurements) keeps a local Cards | Table toggle
// that never dirties the pack.

test('unified studio removes the global Simple/Expert toggle and local Cards/Table toggle keeps the pack saved', async ({
  page,
}) => {
  await signInAs(page, 'customer_alpha');
  await openPack(page);
  await expect(page.getByRole('group', { name: 'View' })).toHaveCount(0);

  await goToStep(page, 'Measurements (POM)');
  await setView(page, 'expert');
  await expect(page.getByTestId('measurement-table')).toBeVisible();
  await expect(page.getByText('Not saved yet')).toHaveCount(0);
  await expect(page.getByText('Saved', { exact: true }).filter({ visible: true })).toHaveCount(1);

  await setView(page, 'simple');
  await expect(page.getByTestId('measurement-step')).toBeVisible();
  await expect(page.getByText('Not saved yet')).toHaveCount(0);
});

test('a real edit after toggling Cards/Table still marks the pack unsaved', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  await openPack(page);
  await goToStep(page, 'Measurements (POM)');
  await setView(page, 'expert');
  await setView(page, 'simple');
  await goToStep(page, 'Style and sizes');

  const name = page.getByRole('textbox', { name: 'Product name' });
  await name.fill(`${await name.inputValue()} edit`);
  await expect(page.getByText('Not saved yet').filter({ visible: true }).first()).toBeVisible();
});
