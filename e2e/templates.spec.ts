import { expect, test } from '@playwright/test';
import { axeViolations } from './support/metrics.ts';
import { devHeaders, setTheme, signInAs } from './support/studio.ts';

test('desktop auto-selects the first template with plain copy and zero legacy jargon', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop split-view check.');
  await signInAs(page, 'customer_alpha');
  await page.goto('/?view=templates');

  const studio = page.getByTestId('template-library-studio');
  await studio.waitFor();
  const inspector = page.getByTestId('template-detail-inspector');
  await expect(inspector).toBeVisible();
  await expect(page.getByTestId('template-svg-preview')).toBeVisible();

  // No redundant "Start from scratch" button and no legacy instantiation modal.
  await expect(page.getByTestId('btn-start-custom-blank-product')).toHaveCount(0);
  await expect(page.getByTestId('modal-instantiate-template')).toHaveCount(0);

  // Switch flat drawing view between Front and Back.
  const viewGroup = inspector.getByRole('group', { name: 'Drawing view' });
  await viewGroup.getByRole('button', { name: /back view/i }).click();
  await expect(viewGroup.getByRole('button', { name: /back view/i })).toHaveAttribute('aria-pressed', 'true');
  await viewGroup.getByRole('button', { name: /front view/i }).click();
  await expect(viewGroup.getByRole('button', { name: /front view/i })).toHaveAttribute('aria-pressed', 'true');

  // Technical details disclosure is collapsed by default.
  const disclosure = inspector.getByTestId('technical-details-disclosure');
  await expect(disclosure).toBeVisible();
  await expect(disclosure).not.toHaveAttribute('open', '');

  // Zero raw schema jargon in visible customer view.
  const visibleText = await studio.innerText();
  for (const banned of [
    /\bPOM\b/,
    /\bBOM\b/,
    /Asset Provenance/i,
    /NOT_APPLICABLE/,
    /value:\s*missing/i,
    /After Instantiation/i,
    /Component Composition Conflict Detected/i,
  ]) {
    expect(visibleText, `Unexpected jargon matched ${banned}`).not.toMatch(banned);
  }
});

test('filtering updates desktop selection and shows EmptyState when nothing matches', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop filter behavior check.');
  await signInAs(page, 'customer_alpha');
  await page.goto('/?view=templates');

  const inspector = page.getByTestId('template-detail-inspector');
  await inspector.waitFor();

  const search = page.getByTestId('template-search-input');
  await search.fill('Compression Base Shorts');
  await expect(inspector).toBeVisible();
  await expect(inspector.getByRole('heading', { level: 2 })).toContainText(/compression/i);

  await search.fill('zzzz-no-such-garment-999');
  await expect(page.getByTestId('templates-empty-state')).toBeVisible();
  await page.getByTestId('templates-empty-state').getByRole('button', { name: 'Clear filters' }).click();
  await expect(inspector).toBeVisible();
});

test('clicking Use this template opens NewPackFlow at Name it and creates the pack', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop NewPackFlow handoff check.');
  await signInAs(page, 'customer_alpha');
  await page.goto('/?view=templates');

  const inspector = page.getByTestId('template-detail-inspector');
  await inspector.waitFor();
  const chosenTemplateName = (await inspector.getByRole('heading', { level: 2 }).innerText()).trim();

  await page.getByTestId('btn-instantiate-from-template').click();
  await expect(page.getByTestId('modal-instantiate-template')).toHaveCount(0);

  const flow = page.getByRole('dialog', { name: 'New tech pack' });
  await flow.waitFor();

  // Step 1 ("What are you making?") is skipped; opens directly at "Name it".
  await expect(flow.getByRole('heading', { name: 'Name it' })).toBeVisible();
  await expect(flow.getByText('What are you making?')).toHaveCount(0);
  await expect(flow.getByTestId('new-pack-template-banner')).toContainText(chosenTemplateName);

  const styleCode = `TPL-HANDOFF-${Date.now().toString().slice(-4)}`;
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Marathon Singlet Test');
  await flow.getByRole('textbox', { name: 'Style code' }).fill(styleCode);
  await flow.getByRole('button', { name: 'Next' }).click();

  // Step 3 ("Ready to start") shows template summary.
  await expect(flow.getByTestId('new-pack-summary')).toContainText(chosenTemplateName);
  await expect(flow.getByTestId('new-pack-summary')).toContainText(styleCode);

  await flow.getByRole('button', { name: 'Create tech pack' }).click();
  await page.getByTestId('editor-frame').waitFor();

  const res = await page.request.get(`/api/v1/projects?view=summary&q=${styleCode}`, {
    headers: devHeaders('customer_alpha'),
  });
  const [created] = (await res.json()).projects;
  expect(created.style).toMatchObject({ styleCode, styleName: 'Marathon Singlet Test' });
});

test('mobile compact view shows list first and navigates back from detail', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Mobile compact layout check.');
  await signInAs(page, 'customer_alpha');
  await page.goto('/?view=templates');

  await page.getByTestId('template-library-studio').waitFor();
  await expect(page.getByTestId('template-detail-inspector')).toBeHidden();

  const firstCard = page.locator('[data-testid^="template-card-"]').first();
  await firstCard.click();
  await expect(page.getByTestId('template-detail-inspector')).toBeVisible();

  await page.getByRole('button', { name: 'Back to templates' }).click();
  await expect(page.getByTestId('template-detail-inspector')).toBeHidden();
});

test('staff and admin keep lifecycle filter and governance controls', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop governance check.');
  await signInAs(page, 'run_admin');
  await page.goto('/?view=templates');

  await page.getByTestId('template-detail-inspector').waitFor();
  await expect(page.getByTestId('template-five-pillars-panel')).toBeVisible();
  await expect(page.getByTestId('template-governance-panel')).toBeVisible();
  await expect(page.getByTestId('btn-open-create-template-draft')).toBeVisible();

  await page.getByRole('button', { name: /More filters/i }).click();
  await expect(page.getByTestId('template-lifecycle-filter')).toBeVisible();
});

for (const theme of ['light', 'dark', 'high-contrast'] as const) {
  test(`zero axe violations on Templates in ${theme} theme`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop theme axe check.');
    await signInAs(page, 'customer_alpha');
    await page.goto('/?view=templates');
    await page.getByTestId('template-detail-inspector').waitFor();
    await setTheme(page, theme);
    expect(await axeViolations(page, ['[data-testid="template-library-studio"]']), `Templates (${theme})`).toEqual([]);
  });
}
