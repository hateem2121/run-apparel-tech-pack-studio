import { expect, test, type Page } from '@playwright/test';
import { axeViolations, measureScreen, waitForStillScreen } from './support/metrics.ts';
import { setTheme } from './support/studio.ts';

// Plan 1, Task 4: the building blocks on React Aria Components, checked on a
// gallery page that exists only in development (`/?view=ui-kit`).

async function openKit(page: Page) {
  await page.goto('/?view=ui-kit');
  await page.getByRole('heading', { name: 'Building blocks', level: 1 }).waitFor();
}

test('ui kit: big enough to touch, big enough to read, and calm', async ({ page }) => {
  await openKit(page);
  const metrics = await measureScreen(page);
  expect(metrics.controlsUnder44, 'controls under 44px').toBe(0);
  expect(metrics.pctTextUnder12, 'text under 12px').toBe(0);
  expect(metrics.sideways, 'sideways scrolling').toBe(false);
  // The programme's rules (docs/REDESIGN_PROGRAMME_2026-12-03.md).
  expect(metrics.nestedBorders, 'boxes inside boxes').toBe(0);
  expect(metrics.borderColours, 'line colours').toBeLessThanOrEqual(3);
  expect(metrics.fontSizes, 'text sizes').toBeLessThanOrEqual(5);
  expect(metrics.primaryButtons, 'main buttons').toBeLessThanOrEqual(1);
  // The count above relies on Button marking its variant on the page.
  await expect(page.locator('[data-variant="primary"]')).toHaveCount(1);
  expect(metrics.pctUppercaseText, 'text in capitals').toBeLessThanOrEqual(10);
});

for (const theme of ['light', 'dark', 'high-contrast'] as const) {
  test(`ui kit: axe finds nothing in ${theme}`, async ({ page }) => {
    await openKit(page);
    await setTheme(page, theme);
    expect(await axeViolations(page)).toEqual([]);
  });
}

test('MeasureField turns 52,5 into 52.5 cm', async ({ page }) => {
  await openKit(page);
  const box = page.getByRole('textbox', { name: 'Chest width' });
  await box.fill('52,5');
  await box.press('Tab');
  await expect(box).toHaveValue('52.5');
  await expect(page.getByTestId('chest-width-unit')).toHaveText('cm');
  await expect(page.getByTestId('chest-width-value')).toHaveText('52.5');
  const size = await box.boundingBox();
  expect(size!.width).toBeGreaterThanOrEqual(72);
  expect(size!.height).toBeGreaterThanOrEqual(56);
});

// Plan 1 designed the number at 22px; an old phone rule made it 16px (found 4 Dec 2026).
test('MeasureField shows its number at 22px on every screen', async ({ page }) => {
  await openKit(page);
  const box = page.getByRole('textbox', { name: 'Chest width' });
  expect(await box.evaluate(el => getComputedStyle(el).fontSize)).toBe('22px');
});

test('MeasureField asks instead of guessing', async ({ page }) => {
  await openKit(page);
  const box = page.getByRole('textbox', { name: 'Chest width' });
  await box.fill('1,250');
  await box.press('Tab');
  await expect(page.getByText(/whole number or a decimal/)).toBeVisible();
  await expect(box).toHaveAttribute('aria-invalid', 'true');
});

test('a dialog has a title, closes with Escape and gives focus back', async ({ page }) => {
  await openKit(page);
  const opener = page.getByRole('button', { name: 'Open a dialog' });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Remove this measurement?' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

// Found 4 Dec 2026: in Tailwind 4 `outline-none` sets --tw-outline-style to
// none, so `outline-none data-focus-visible:outline-3` drew no ring at all.
for (const address of ['/?view=ui-kit', '/?view=ui-kit&part=2']) {
  test(`keyboard focus draws a ring on every control: ${address}`, async ({ page }) => {
    await page.goto(address);
    await page.getByRole('heading', { level: 1 }).waitFor();
    const seen: string[] = [];
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab');
      const ring = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        // Back at a control already checked: the whole page has been visited.
        if (el.dataset.ringChecked) return { again: true, name: '', style: '', width: 0 };
        el.dataset.ringChecked = 'yes';
        // A tick box or radio is hidden; its row or card draws the ring.
        const drawn = el.matches('input[type=radio], input[type=checkbox]') ? (el.closest('label') ?? el) : el;
        const cs = getComputedStyle(drawn);
        return {
          again: false,
          name: el.getAttribute('aria-label') || drawn.textContent?.trim().slice(0, 30) || el.tagName,
          style: cs.outlineStyle,
          width: parseFloat(cs.outlineWidth),
        };
      });
      if (!ring || ring.again) break;
      seen.push(ring.name);
      expect(ring.style, `ring style on "${ring.name}"`).not.toBe('none');
      expect(ring.width, `ring width on "${ring.name}"`).toBeGreaterThanOrEqual(2);
    }
    expect(seen.length).toBeGreaterThan(3);
  });
}

// Plan 2, Task 3: more building blocks, on a second gallery page so each page
// keeps one main button (the empty state brings its own).

async function openKit2(page: Page) {
  await page.goto('/?view=ui-kit&part=2');
  await page.getByRole('heading', { name: 'More building blocks', level: 1 }).waitFor();
}

async function expectCalm(page: Page, root?: string) {
  const metrics = await measureScreen(page, root);
  expect(metrics.controlsUnder44, 'controls under 44px').toBe(0);
  expect(metrics.pctTextUnder12, 'text under 12px').toBe(0);
  expect(metrics.sideways, 'sideways scrolling').toBe(false);
  expect(metrics.nestedBorders, 'boxes inside boxes').toBe(0);
  expect(metrics.borderColours, 'line colours').toBeLessThanOrEqual(3);
  expect(metrics.fontSizes, 'text sizes').toBeLessThanOrEqual(5);
  expect(metrics.primaryButtons, 'main buttons').toBeLessThanOrEqual(1);
  expect(metrics.pctUppercaseText, 'text in capitals').toBeLessThanOrEqual(10);
}

test('ui kit part 2: big enough to touch, big enough to read, and calm', async ({ page }) => {
  await openKit2(page);
  await expectCalm(page);
  await expect(page.locator('[data-variant="primary"]')).toHaveCount(1);
});

for (const theme of ['light', 'dark', 'high-contrast'] as const) {
  test(`ui kit part 2: axe finds nothing in ${theme}, with each pop-up open`, async ({ page }) => {
    await openKit2(page);
    await setTheme(page, theme);
    expect(await axeViolations(page), 'page').toEqual([]);

    await page.getByRole('button', { name: 'More for Trail hoodie' }).click();
    await page.getByRole('menu').waitFor();
    expect(await axeViolations(page), 'menu open').toEqual([]);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /Sort by/ }).click();
    await page.getByRole('listbox').waitFor();
    expect(await axeViolations(page), 'list open').toEqual([]);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Open alerts' }).click();
    await page.getByRole('dialog', { name: 'Alerts' }).waitFor();
    expect(await axeViolations(page), 'drawer open').toEqual([]);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Open the step flow' }).click();
    await page.getByRole('dialog', { name: 'New sample pack' }).waitFor();
    expect(await axeViolations(page), 'step flow open').toEqual([]);
  });
}

test('Menu: items are at least 44px tall and run their action', async ({ page }) => {
  await openKit2(page);
  await page.getByRole('button', { name: 'More for Trail hoodie' }).click();
  const items = page.getByRole('menuitem');
  await expect(items).toHaveCount(4);
  for (const item of await items.all()) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(page.getByTestId('menu-choice')).toHaveText('Rename');
  await expect(page.getByRole('button', { name: 'More for Trail hoodie' })).toBeFocused();
});

test('SearchField: 44px tall, 17px text, and the clear button empties it', async ({ page }) => {
  await openKit2(page);
  const box = page.getByRole('searchbox', { name: 'Search your tech packs' });
  expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await box.evaluate(el => getComputedStyle(el).fontSize)).toBe('17px');
  await box.fill('hoodie');
  await expect(page.getByTestId('search-text')).toHaveText('hoodie');
  const clear = page.getByRole('button', { name: 'Clear search' });
  const size = (await clear.boundingBox())!;
  expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
  await clear.click();
  await expect(box).toHaveValue('');
  await expect(page.getByTestId('search-text')).toHaveText('nothing');
});

test('Select: options are at least 44px tall and the choice is kept', async ({ page }) => {
  await openKit2(page);
  await page.getByRole('button', { name: /Sort by/ }).click();
  const options = page.getByRole('option');
  await expect(options).toHaveCount(3);
  for (const option of await options.all()) expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('option', { name: 'Style code' }).click();
  await expect(page.getByRole('button', { name: /Sort by/ })).toContainText('Style code');
});

test('ChoiceCards: arrow keys move between cards and the whole card is the target', async ({ page }) => {
  await openKit2(page);
  const group = page.getByRole('radiogroup', { name: 'What are you making?' });
  const tee = group.getByRole('radio', { name: 'T-shirt' });
  const hoodie = group.getByRole('radio', { name: 'Hoodie' });
  // Clicking the help line, not the name, still chooses the card.
  await page.getByText('Pullover with a hood.').click();
  await expect(hoodie).toBeChecked();
  await expect(page.getByTestId('choice-value')).toHaveText('hoodie');
  await hoodie.focus();
  await page.keyboard.press('ArrowUp');
  await expect(tee).toBeFocused();
  await expect(tee).toBeChecked();
  // The help line describes the card; it is not part of its name.
  await expect(tee).toHaveAccessibleDescription('Short sleeves, round neck.');
  // The chosen card is shown by an outline, not by colour alone (found 4 Dec 2026).
  // Focus moves away first, so the focus ring is not what is measured.
  await page.getByRole('heading', { name: 'More building blocks', level: 1 }).click();
  await expect(tee).not.toBeFocused();
  const outline = await tee.locator('xpath=ancestor::label[1]').evaluate(el => getComputedStyle(el).outlineStyle);
  expect(outline).not.toBe('none');
});

for (const theme of ['light', 'dark', 'high-contrast'] as const) {
  test(`contrast & focus outlines: MenuItem, SelectItem, and ChoiceCards meet WCAG 2.2 in ${theme}`, async ({ page }) => {
    await openKit2(page);
    await setTheme(page, theme);

    const contrastHelpers = () => {
      const parseRgba = (css: string): [number, number, number, number] => {
        const match = css.match(/rgba?\(([^)]+)\)/);
        if (!match) throw new Error(`Unexpected color: ${css}`);
        const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
        return [parts[0], parts[1], parts[2], parts[3] ?? 1];
      };
      const composite = (fg: [number, number, number, number], bg: [number, number, number, number]): [number, number, number] => {
        const a = fg[3];
        return [
          fg[0] * a + bg[0] * (1 - a),
          fg[1] * a + bg[1] * (1 - a),
          fg[2] * a + bg[2] * (1 - a),
        ];
      };
      const luminance = ([r, g, b]: [number, number, number]) => {
        const channel = (v: number) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      const ratio = (c1: [number, number, number], c2: [number, number, number]) => {
        const l1 = luminance(c1);
        const l2 = luminance(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const resolveToken = (token: string) => {
        const probe = document.createElement('div');
        probe.style.color = `var(${token})`;
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return parseRgba(color);
      };
      return { parseRgba, composite, ratio, resolveToken };
    };

    // 1. MenuItem keyboard focus outline
    const menuTrigger = page.getByRole('button', { name: 'More for Trail hoodie' });
    await menuTrigger.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menu').waitFor();
    await page.keyboard.press('ArrowDown');
    await waitForStillScreen(page);
    const menuResult = await page.evaluate(fnSrc => {
      const { parseRgba, composite, ratio, resolveToken } = (0, eval)(`(${fnSrc})`)();
      const active = document.activeElement as HTMLElement | null;
      if (!active || active.getAttribute('role') !== 'menuitem') return null;
      const cs = getComputedStyle(active);
      const raised = resolveToken('--color-raised');
      const outlineColor = composite(parseRgba(cs.outlineColor), raised);
      return {
        outlineStyle: cs.outlineStyle,
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineOffset: cs.outlineOffset,
        contrastOnRaised: ratio(outlineColor, [raised[0], raised[1], raised[2]]),
      };
    }, contrastHelpers.toString());
    expect(menuResult, 'focused menuitem').not.toBeNull();
    expect(menuResult!.outlineStyle).toBe('solid');
    expect(menuResult!.outlineWidth).toBeGreaterThanOrEqual(2);
    expect(menuResult!.outlineOffset).toBe('-2px');
    expect(menuResult!.contrastOnRaised).toBeGreaterThanOrEqual(3);
    await page.keyboard.press('Escape');

    // 2. SelectItem keyboard focus outline
    const selectTrigger = page.getByRole('button', { name: /Sort by/ });
    await selectTrigger.focus();
    await page.keyboard.press('ArrowDown');
    await page.getByRole('listbox').waitFor();
    await page.keyboard.press('ArrowDown');
    await waitForStillScreen(page);
    const selectResult = await page.evaluate(fnSrc => {
      const { parseRgba, composite, ratio, resolveToken } = (0, eval)(`(${fnSrc})`)();
      const active = document.activeElement as HTMLElement | null;
      if (!active || active.getAttribute('role') !== 'option') return null;
      const cs = getComputedStyle(active);
      const raised = resolveToken('--color-raised');
      const outlineColor = composite(parseRgba(cs.outlineColor), raised);
      return {
        outlineStyle: cs.outlineStyle,
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineOffset: cs.outlineOffset,
        contrastOnRaised: ratio(outlineColor, [raised[0], raised[1], raised[2]]),
      };
    }, contrastHelpers.toString());
    expect(selectResult, 'focused select option').not.toBeNull();
    expect(selectResult!.outlineStyle).toBe('solid');
    expect(selectResult!.outlineWidth).toBeGreaterThanOrEqual(2);
    expect(selectResult!.outlineOffset).toBe('-2px');
    expect(selectResult!.contrastOnRaised).toBeGreaterThanOrEqual(3);
    await page.keyboard.press('Escape');

    // 3. ChoiceCards unselected border contrast against both bg-raised and bg-surface
    const group = page.getByRole('radiogroup', { name: 'What are you making?' });
    const cardLabel = group.locator('label').first();
    const cardResult = await cardLabel.evaluate((el, fnSrc) => {
      const { parseRgba, composite, ratio, resolveToken } = (0, eval)(`(${fnSrc})`)();
      const cs = getComputedStyle(el);
      const raised = resolveToken('--color-raised');
      const surface = resolveToken('--color-surface');
      const borderRaw = parseRgba(cs.borderTopColor);
      return {
        borderStyle: cs.borderTopStyle,
        borderWidth: parseFloat(cs.borderTopWidth),
        contrastOnRaised: ratio(composite(borderRaw, raised), [raised[0], raised[1], raised[2]]),
        contrastOnSurface: ratio(composite(borderRaw, surface), [surface[0], surface[1], surface[2]]),
      };
    }, contrastHelpers.toString());
    expect(cardResult.borderStyle).toBe('solid');
    expect(cardResult.borderWidth).toBeGreaterThanOrEqual(1);
    expect(cardResult.contrastOnRaised).toBeGreaterThanOrEqual(3);
    expect(cardResult.contrastOnSurface).toBeGreaterThanOrEqual(3);
  });
}

test('Sheet: has a title, Escape closes it and focus goes back', async ({ page }, testInfo) => {
  await openKit2(page);
  const opener = page.getByRole('button', { name: 'Open alerts' });
  await opener.click();
  const sheet = page.getByRole('dialog', { name: 'Alerts' });
  await expect(sheet).toBeVisible();
  const box = (await sheet.boundingBox())!;
  const viewport = page.viewportSize()!;
  if (testInfo.project.name === 'phone') expect(box.width).toBe(viewport.width);
  else expect(box.width).toBeLessThan(viewport.width / 2);
  await expectCalm(page, '[role=dialog]');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(opener).toBeFocused();
});

test('garment drawings: all 11 shown at 96px, each with its own name', async ({ page }) => {
  await openKit2(page);
  const pictures = page.getByTestId('garment-gallery').getByRole('img');
  await expect(pictures).toHaveCount(11);
  const names = new Set<string>();
  for (const picture of await pictures.all()) {
    names.add((await picture.getAttribute('aria-label')) ?? '');
    const box = (await picture.boundingBox())!;
    expect(Math.round(box.width)).toBe(96);
  }
  expect(names.size).toBe(11);
});

test('EmptyState: a picture, one sentence and one main button', async ({ page }) => {
  await openKit2(page);
  const empty = page.getByTestId('empty-state');
  await expect(empty.getByRole('img')).toHaveCount(1);
  await expect(empty.getByRole('heading', { name: 'You have no tech packs yet.' })).toBeVisible();
  await expect(empty.getByRole('button')).toHaveCount(1);
  await expect(empty.locator('[data-variant="primary"]')).toHaveText('Start your first tech pack');
});

test('StepFlow: Next waits until the step is complete and says why', async ({ page }, testInfo) => {
  await openKit2(page);
  await page.getByRole('button', { name: 'Open the step flow' }).click();
  const flow = page.getByRole('dialog', { name: 'New sample pack' });
  const next = flow.getByRole('button', { name: 'Next' });
  await expect(next).toBeDisabled();
  await expect(flow.getByText('Type a product name to go on.')).toBeVisible();
  if (testInfo.project.name === 'phone') {
    await expect(flow.getByText('Step 1 of 3')).toBeVisible();
    await expect(flow.getByRole('tablist')).toBeHidden();
  } else {
    await expect(flow.getByRole('tablist', { name: 'New sample pack' })).toBeVisible();
  }
  await expectCalm(page, '[role=dialog]');
  await flow.getByRole('textbox', { name: 'Product name' }).fill('Trail hoodie');
  await expect(next).toBeEnabled();
  await expect(flow.getByText('Type a product name to go on.')).toBeHidden();
  await next.click();
  await expect(flow.getByRole('heading', { name: 'Pick a unit' })).toBeFocused();
  if (testInfo.project.name === 'phone') await expect(flow.getByText('Step 2 of 3')).toBeVisible();
  await flow.getByRole('button', { name: 'Back' }).click();
  await expect(flow.getByRole('textbox', { name: 'Product name' })).toHaveValue('Trail hoodie');
  await next.click();
  await flow.getByRole('button', { name: 'Next' }).click();
  await expect(flow.getByText('Trail hoodie')).toBeVisible();
  await flow.getByRole('button', { name: 'Create sample pack' }).click();
  await expect(flow).toBeHidden();
  await expect(page.getByTestId('flow-result')).toHaveText('Trail hoodie, cm');
});

test('scrim token, color-scheme, dark high-contrast tokens, and forced-colors fallbacks', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Token and media-query checks are width-independent.');
  await openKit(page);

  // Meta tag is present in <head>.
  await expect(page.locator('head meta[name="color-scheme"]')).toHaveAttribute('content', 'light dark');

  // Light theme: color-scheme is light, Dialog backdrop uses light scrim.
  await setTheme(page, 'light');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light');
  await page.getByRole('button', { name: 'Open a dialog' }).click();
  await page.getByRole('dialog', { name: 'Remove this measurement?' }).waitFor();
  expect(await page.locator('.bg-scrim').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(29, 31, 26, 0.45)');
  await page.keyboard.press('Escape');

  // Explicit dark theme: color-scheme is dark, Dialog backdrop uses dark scrim.
  await setTheme(page, 'dark');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark');
  await page.getByRole('button', { name: 'Open a dialog' }).click();
  await page.getByRole('dialog', { name: 'Remove this measurement?' }).waitFor();
  expect(await page.locator('.bg-scrim').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(10, 12, 8, 0.72)');
  await page.keyboard.press('Escape');

  // High-contrast light theme: color-scheme is light, scrim is high-contrast light.
  await setTheme(page, 'high-contrast');
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light');
  await page.getByRole('button', { name: 'Open a dialog' }).click();
  await page.getByRole('dialog', { name: 'Remove this measurement?' }).waitFor();
  expect(await page.locator('.bg-scrim').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(29, 31, 26, 0.65)');
  await page.keyboard.press('Escape');

  // System dark mode (no data-theme) + Sheet backdrop + dark high-contrast status tokens.
  await openKit2(page);
  await page.evaluate(() => delete document.documentElement.dataset.theme);
  await page.emulateMedia({ colorScheme: 'dark', contrast: 'no-preference' });
  await waitForStillScreen(page);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark');
  await page.getByRole('button', { name: 'Open alerts' }).click();
  await page.getByRole('dialog', { name: 'Alerts' }).waitFor();
  expect(await page.locator('.bg-scrim').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(10, 12, 8, 0.72)');

  // Dark + prefers-contrast: more restores --color-done and --color-warning and dark HC scrim.
  await page.emulateMedia({ colorScheme: 'dark', contrast: 'more' });
  await waitForStillScreen(page);
  const darkHcTokens = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      matches: window.matchMedia('(prefers-contrast: more) and (prefers-color-scheme: dark)').matches,
      done: cs.getPropertyValue('--color-done').trim().toLowerCase(),
      warning: cs.getPropertyValue('--color-warning').trim().toLowerCase(),
      scrimVar: cs.getPropertyValue('--color-scrim').trim(),
      scrimBg: getComputedStyle(document.querySelector('.bg-scrim')!).backgroundColor,
    };
  });
  expect(darkHcTokens.matches).toBe(true);
  expect(darkHcTokens.done).toBe('#cdf345');
  expect(darkHcTokens.warning).toBe('#f6c465');
  expect(darkHcTokens.scrimBg).toBe('rgba(0, 0, 0, 0.8)');

  // Forced colors mode: [role="dialog"] renders a visible 1px solid border.
  await page.emulateMedia({ forcedColors: 'active' });
  await waitForStillScreen(page);
  const dialogBorder = await page.getByRole('dialog', { name: 'Alerts' }).evaluate(el => {
    const cs = getComputedStyle(el);
    return { width: cs.borderTopWidth, style: cs.borderTopStyle };
  });
  expect(dialogBorder.width).toBe('1px');
  expect(dialogBorder.style).toBe('solid');
});

