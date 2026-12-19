import { expect, type Page, test } from '@playwright/test';
import { measureScreen } from './support/metrics.ts';
import { signInAs } from './support/studio.ts';

// Plan 1, Task 2: the Paper & Ink tokens, the CSS layer fix, and the
// programme's new screen counts.

/** The colour a token resolves to, as the browser paints it (rgb). */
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

async function setTheme(page: Page, theme: 'light' | 'dark' | 'high-contrast' | null) {
  await page.evaluate((value) => {
    if (value) document.documentElement.dataset.theme = value;
    else delete document.documentElement.dataset.theme;
  }, theme);
}

// Task 6 (3 Dec) moved the switch to 1024px: at 768px the staff links need
// about 920px, so a tablet held upright gets the Menu button instead.
test('Menu button shows at 768px', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Widths are set here.');
  await page.setViewportSize({ width: 768, height: 1024 });
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
});

for (const width of [1024, 1440]) {
  test(`Menu button is hidden at ${width}px`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Widths are set here; once is enough.');
    await page.setViewportSize({ width, height: 900 });
    await signInAs(page, 'customer_alpha');
    await page.goto('/');
    // Role queries skip hidden elements unless asked, and this one should be hidden.
    const menu = page.getByRole('button', { name: 'Menu', exact: true, includeHidden: true });
    await expect(menu).toBeAttached();
    await expect(menu).toBeHidden();
  });
}

test('Menu button shows on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone width only.');
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
});

test('tokens resolve per theme', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Colours do not depend on width.');
  await signInAs(page, 'customer_alpha');
  await page.goto('/');

  await setTheme(page, null);
  expect(await tokenColour(page, '--color-bg')).toBe('rgb(241, 239, 234)'); // #f1efea
  expect(await tokenColour(page, '--color-muted')).toBe('rgb(98, 101, 90)'); // #62655a

  await setTheme(page, 'dark');
  expect(await tokenColour(page, '--color-bg')).toBe('rgb(28, 31, 24)'); // #1c1f18
  expect(await tokenColour(page, '--color-text')).toBe('rgb(236, 235, 228)'); // #ecebe4

  await setTheme(page, 'high-contrast');
  expect(await tokenColour(page, '--color-muted')).toBe('rgb(71, 73, 63)'); // #47493f
  expect(await tokenColour(page, '--color-danger')).toBe('rgb(149, 0, 0)'); // #950000

  // With no setting, the system decides.
  await setTheme(page, null);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await tokenColour(page, '--color-bg')).toBe('rgb(28, 31, 24)');
  await page.emulateMedia({ colorScheme: 'light', contrast: 'more' });
  expect(await tokenColour(page, '--color-muted')).toBe('rgb(71, 73, 63)');
});

test('with no saved theme, the studio follows the device colour scheme and contrast (Final Gate)', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Colours do not depend on width.');
  await page.emulateMedia({ colorScheme: 'dark', contrast: 'more' });
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
  expect(await tokenColour(page, '--color-bg')).toBe('rgb(28, 31, 24)');
  expect(await tokenColour(page, '--color-muted')).toBe('rgb(207, 210, 194)');
  await page.emulateMedia({ colorScheme: 'light', contrast: 'no-preference' });
  expect(await tokenColour(page, '--color-bg')).toBe('rgb(241, 239, 234)');
});

test('the new screen counts are counted as defined', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'A fixed page; once is enough.');
  await page.setContent(`
    <main style="font: 16px/1.5 sans-serif">
      <section style="border: 1px solid rgb(0, 0, 0); padding: 16px">
        <div style="border: 1px solid rgb(255, 0, 0); padding: 8px">A box in a box</div>
        <input aria-label="Width" style="border: 1px solid rgb(0, 0, 255)">
        <p style="font-size: 20px">Twenty</p>
        <p style="text-transform: uppercase">shouting</p>
        <button data-variant="primary">Send</button>
        <button>Back</button>
      </section>
    </main>`);
  const metrics = await measureScreen(page);
  expect(metrics.nestedBorders).toBe(1);
  // black, red and blue lines, plus the browser's own button edge.
  expect(metrics.borderColours).toBeGreaterThanOrEqual(3);
  expect(metrics.fontSizes).toBeGreaterThanOrEqual(2);
  expect(metrics.primaryButtons).toBe(1);
  // "shouting" is 8 of the 36 visible characters: "A box in a box" 14, "Twenty" 6, "shouting" 8, "Send" 4, "Back" 4.
  expect(metrics.pctUppercaseText).toBe(Math.round((100 * 8) / 36));
});
