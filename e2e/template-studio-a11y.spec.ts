import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { waitForStillScreen } from './support/metrics.ts';
import { setTheme, signInAs } from './support/studio.ts';

async function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}

test.describe('Template Library Studio WCAG 2.2 AA tokens, contrast, and toggle buttons', () => {
  test.beforeEach(({ baseURL: _baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop check verifies all themes and OS media queries.');
  });

  test('--color-on-accent and --color-on-done resolve cleanly across explicit themes and OS media queries', async ({
    page,
  }) => {
    await signInAs(page, 'run_admin');
    await page.goto('/?view=templates');
    await page.getByTestId('template-library-studio').waitFor();

    // Explicit light
    await setTheme(page, 'light');
    expect(await tokenColour(page, '--color-accent')).toBe('rgb(88, 108, 5)'); // #586c05
    expect(await tokenColour(page, '--color-on-accent')).toBe('rgb(255, 255, 255)'); // #ffffff
    expect(await tokenColour(page, '--color-done')).toBe('rgb(88, 108, 5)');
    expect(await tokenColour(page, '--color-on-done')).toBe('rgb(255, 255, 255)');

    // Explicit dark
    await setTheme(page, 'dark');
    expect(await tokenColour(page, '--color-accent')).toBe('rgb(205, 243, 69)'); // #cdf345
    expect(await tokenColour(page, '--color-on-accent')).toBe('rgb(29, 31, 26)'); // #1d1f1a
    expect(await tokenColour(page, '--color-done')).toBe('rgb(205, 243, 69)');
    expect(await tokenColour(page, '--color-on-done')).toBe('rgb(29, 31, 26)');

    // Explicit high-contrast
    await setTheme(page, 'high-contrast');
    expect(await tokenColour(page, '--color-accent')).toBe('rgb(60, 78, 0)'); // #3c4e00
    expect(await tokenColour(page, '--color-on-accent')).toBe('rgb(255, 255, 255)'); // #ffffff
    expect(await tokenColour(page, '--color-done')).toBe('rgb(60, 78, 0)');
    expect(await tokenColour(page, '--color-on-done')).toBe('rgb(255, 255, 255)');

    // OS-driven (data-theme unset)
    await page.evaluate(() => {
      delete document.documentElement.dataset.theme;
    });

    await page.emulateMedia({ colorScheme: 'dark', contrast: 'no-preference' });
    expect(await tokenColour(page, '--color-on-accent')).toBe('rgb(29, 31, 26)');
    expect(await tokenColour(page, '--color-on-done')).toBe('rgb(29, 31, 26)');

    await page.emulateMedia({ colorScheme: 'light', contrast: 'more' });
    expect(await tokenColour(page, '--color-on-accent')).toBe('rgb(255, 255, 255)');
    expect(await tokenColour(page, '--color-on-done')).toBe('rgb(255, 255, 255)');

    await page.emulateMedia({ colorScheme: 'dark', contrast: 'more' });
    expect(await tokenColour(page, '--color-accent')).toBe('rgb(205, 243, 69)');
    expect(await tokenColour(page, '--color-on-accent')).toBe('rgb(29, 31, 26)');
    expect(await tokenColour(page, '--color-done')).toBe('rgb(205, 243, 69)');
    expect(await tokenColour(page, '--color-on-done')).toBe('rgb(29, 31, 26)');
  });

  test('drawing view toggles expose aria-pressed, >= 44px target height, and zero color-contrast violations across all 3 themes', async ({
    page,
  }) => {
    await signInAs(page, 'run_admin');
    await page.goto('/?view=templates');
    await page.getByTestId('template-library-studio').waitFor();
    await page.locator('[data-testid^="template-card-"]').first().click();
    await page.getByTestId('template-governance-panel').waitFor();

    const toggleGroup = page.getByRole('group', { name: 'Drawing view' });
    const frontToggle = toggleGroup.getByRole('button', { name: /front view/i });
    const backToggle = toggleGroup.getByRole('button', { name: /back view/i });

    await expect(frontToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(backToggle).toHaveAttribute('aria-pressed', 'false');

    const frontBox = await frontToggle.boundingBox();
    const backBox = await backToggle.boundingBox();
    expect(frontBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(frontBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(backBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(backBox?.width ?? 0).toBeGreaterThanOrEqual(44);

    await backToggle.click();
    await expect(frontToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(backToggle).toHaveAttribute('aria-pressed', 'true');
    await frontToggle.click();
    await expect(frontToggle).toHaveAttribute('aria-pressed', 'true');

    // Branch a draft version so Save Draft, Submit for Admin Review, and Publish Version (Admin) are visible.
    const branchBtn = page.getByTestId('btn-branch-new-draft-version');
    if (await branchBtn.isVisible()) {
      const branchBox = await branchBtn.boundingBox();
      expect(branchBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await branchBtn.click();
    }

    const saveDraftBtn = page.getByTestId('btn-save-template-draft');
    const submitReviewBtn = page.getByTestId('btn-submit-template-review');
    const publishBtn = page.getByTestId('btn-admin-publish-template');

    await expect(saveDraftBtn).toBeVisible();
    await expect(submitReviewBtn).toBeVisible();
    await expect(publishBtn).toBeVisible();

    for (const btn of [saveDraftBtn, submitReviewBtn, publishBtn]) {
      const box = await btn.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      await waitForStillScreen(page);

      if (process.env.CAPTURE_SCREENSHOTS === '1') {
        await page.getByTestId('template-detail-inspector').screenshot({
          path: `/tmp/template-studio-${theme}.png`,
        });
      }

      const results = await new AxeBuilder({ page })
        .include('[aria-label="Drawing view"]')
        .include('[data-testid="template-governance-panel"]')
        .withRules(['color-contrast'])
        .analyze();

      expect(results.violations, `color-contrast violations in ${theme}`).toEqual([]);
    }
  });
});
