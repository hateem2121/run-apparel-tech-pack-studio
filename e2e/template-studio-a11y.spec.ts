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
  test.beforeEach(({ page }, testInfo) => {
    void page;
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

  test('drawing view tabs expose aria-selected, >= 44px target height, and zero color-contrast violations across all 3 themes', async ({
    page,
  }) => {
    await signInAs(page, 'run_admin');
    await page.goto('/?view=templates');
    await page.getByTestId('template-library-studio').waitFor();
    await page.locator('[data-testid^="template-card-"]').first().click();
    await page.getByTestId('template-governance-panel').waitFor();

    const tabList = page.getByRole('tablist', { name: 'Drawing view' });
    const frontTab = tabList.getByRole('tab', { name: /^front$/i });
    const backTab = tabList.getByRole('tab', { name: /^back$/i });

    await expect(frontTab).toHaveAttribute('aria-selected', 'true');
    await expect(backTab).toHaveAttribute('aria-selected', 'false');

    const frontBox = await frontTab.boundingBox();
    const backBox = await backTab.boundingBox();
    expect(frontBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(frontBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(backBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(backBox?.width ?? 0).toBeGreaterThanOrEqual(44);

    await backTab.click();
    await expect(frontTab).toHaveAttribute('aria-selected', 'false');
    await expect(backTab).toHaveAttribute('aria-selected', 'true');
    await frontTab.click();
    await expect(frontTab).toHaveAttribute('aria-selected', 'true');

    // Branch a draft version so Save Draft, Submit for Admin Review, and Publish Version (Admin) are visible,
    // then republish in finally so shared built-in template catalog state stays published for customer specs.
    const branchBtn = page.getByTestId('btn-branch-new-draft-version');
    const branched = await branchBtn.isVisible();
    if (branched) {
      const branchBox = await branchBtn.boundingBox();
      expect(branchBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await branchBtn.click();
    }

    const saveDraftBtn = page.getByTestId('btn-save-template-draft');
    const submitReviewBtn = page.getByTestId('btn-submit-template-review');
    const publishBtn = page.getByTestId('btn-admin-publish-template');

    try {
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
    } finally {
      if (branched && (await publishBtn.isVisible())) {
        await publishBtn.click();
        await expect(branchBtn).toBeVisible();
      }
    }
  });

  test('renders semantic borders across themes, uses viewport-relative catalog height, and aligns governance inputs', async ({
    page,
  }) => {
    await signInAs(page, 'run_admin');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/?view=templates');
    await page.getByTestId('template-detail-inspector').waitFor();
    await page.getByTestId('template-governance-panel').waitFor();

    // Check semantic border-line across light, dark, and high-contrast themes.
    for (const theme of ['light', 'dark', 'high-contrast'] as const) {
      await setTheme(page, theme);
      await waitForStillScreen(page);

      const borderMetrics = await page.evaluate(() => {
        const inspector = document.querySelector('[data-testid="template-detail-inspector"]');
        const cards = [...document.querySelectorAll('section[aria-label="Template results"] article')];
        const unselectedCard = cards.find((card) => !card.querySelector('button[aria-pressed="true"]'));
        const selectedCard = cards.find((card) => card.querySelector('button[aria-pressed="true"]'));
        const getBorder = (el: Element | null | undefined) => {
          if (!el) return null;
          const cs = getComputedStyle(el);
          return { width: Number.parseFloat(cs.borderTopWidth), color: cs.borderTopColor };
        };
        return {
          inspector: getBorder(inspector),
          unselectedCard: getBorder(unselectedCard),
          selectedCard: getBorder(selectedCard),
        };
      });

      expect(borderMetrics.inspector?.width, `inspector border width (${theme})`).toBeGreaterThanOrEqual(1);
      expect(borderMetrics.inspector?.color, `inspector border color (${theme})`).not.toBe('rgba(0, 0, 0, 0)');
      expect(borderMetrics.unselectedCard?.width, `unselected card border width (${theme})`).toBeGreaterThanOrEqual(1);
      expect(borderMetrics.unselectedCard?.color, `unselected card border color (${theme})`).not.toBe(
        'rgba(0, 0, 0, 0)',
      );
      expect(borderMetrics.selectedCard?.width, `selected card border width (${theme})`).toBeGreaterThanOrEqual(1);
    }

    // Check viewport-relative catalog list max-height (not fixed 860px) and that the last card is clickable.
    const catalogMetrics = await page.evaluate(() => {
      const list = document.querySelector('section[aria-label="Template results"]');
      if (!list) return null;
      const cs = getComputedStyle(list);
      return {
        maxHeight: Number.parseFloat(cs.maxHeight),
        paddingBottom: Number.parseFloat(cs.paddingBottom),
      };
    });
    expect(catalogMetrics).not.toBeNull();
    expect(catalogMetrics?.maxHeight).toBeLessThan(860);
    expect(catalogMetrics?.paddingBottom).toBeGreaterThanOrEqual(32);

    const lastCardButton = page.locator('section[aria-label="Template results"] article button').last();
    await lastCardButton.scrollIntoViewIfNeeded();
    await lastCardButton.click();
    await expect(lastCardButton).toHaveAttribute('aria-pressed', 'true');

    // Check governance 3-column inputs align along one horizontal baseline at 640px and 1024px.
    for (const width of [640, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await waitForStillScreen(page);

      // On compact (<1024px) ensure the detail inspector is open
      const inspectorVisible = await page.getByTestId('template-detail-inspector').isVisible();
      if (!inspectorVisible) {
        await page.locator('[data-testid^="template-card-"]').first().click();
        await page.getByTestId('template-detail-inspector').waitFor();
      }

      const govInputs = page.locator('[data-testid="template-governance-panel"] input');
      await expect(govInputs).toHaveCount(3);
      const boxes = await Promise.all([0, 1, 2].map((idx) => govInputs.nth(idx).boundingBox()));
      for (const box of boxes) {
        expect(box, `governance input bounding box at ${width}px`).not.toBeNull();
      }
      const ys = boxes.map((b) => b?.y ?? 0);
      expect(
        Math.max(...ys) - Math.min(...ys),
        `governance input vertical misalignment at ${width}px`,
      ).toBeLessThanOrEqual(2);
    }
  });

  test('template card buttons meet >= 24px target size, inspector peer headings are level 3, and part checkboxes sit in a named group', async ({
    page,
  }) => {
    await signInAs(page, 'run_admin');
    await page.goto('/?view=templates');
    await page.getByTestId('template-library-studio').waitFor();

    const cards = page.locator('[data-testid^="template-card-"]');
    await cards.first().waitFor();
    const cardCount = await cards.count();
    expect(cardCount).toBeGreaterThan(0);

    for (let i = 0; i < cardCount; i++) {
      const card = cards.nth(i);
      const box = await card.boundingBox();
      expect(box?.width ?? 0, `template card #${i} width`).toBeGreaterThanOrEqual(24);
      expect(box?.height ?? 0, `template card #${i} height`).toBeGreaterThanOrEqual(24);
    }

    await cards.first().click();
    const inspector = page.getByTestId('template-detail-inspector');
    await inspector.waitFor();

    await expect(inspector.getByRole('heading', { level: 3, name: /^Measurements \(\d+\)$/ })).toBeVisible();
    await expect(inspector.getByRole('heading', { level: 3, name: /^Materials \(\d+\)$/ })).toBeVisible();
    await expect(inspector.getByRole('heading', { level: 3, name: 'Included steps' })).toBeVisible();
    await expect(inspector.getByRole('heading', { level: 3, name: 'What you fill in next' })).toBeVisible();

    const composer = page.getByTestId('component-block-composer');
    const partsGroup = composer.getByRole('group', { name: /^Template parts \(\d+ selected\)$/ });
    await expect(partsGroup).toBeVisible();
    expect(await partsGroup.getByRole('checkbox').count()).toBeGreaterThan(0);

    if (process.env.CAPTURE_SCREENSHOTS === '1') {
      await page.screenshot({ path: '/tmp/template-studio-catalog-a11y.png' });
    }
  });
});
