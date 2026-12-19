import { expect, test } from '@playwright/test';
import { goToStep, openPack, signInAs } from './support/studio.ts';

// Plan 1, Task 1A: today's small faults, found in the 3 December check-up
// (docs/reviews/HONEST_REVIEW_2026-12-03.html, items 5, 6, 9, 10, 11, 12).

// The new-pack window's three checks (no developer words, the same step count
// as the editor, no repeated category words) moved to e2e/new-pack.spec.ts
// with the new flow (Plan 2, Task 7).

test('each editor step shows its name in one heading', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  await openPack(page);
  await expect(page.getByTestId('editor-frame')).toHaveAttribute('data-view', 'simple');
  await expect(page.getByRole('heading', { name: 'Style and sizes', exact: true })).toHaveCount(1);

  await goToStep(page, 'Measurements (POM)');
  await expect(page.getByRole('heading', { name: 'Measurements (POM)', exact: true })).toHaveCount(1);
});

test('"Saved" is a status said once, and the button says what it does', async ({ page }) => {
  await signInAs(page, 'customer_alpha');
  await openPack(page);
  await expect(page.getByText('Saved', { exact: true }).filter({ visible: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Saved', exact: true })).toHaveCount(0);
});
