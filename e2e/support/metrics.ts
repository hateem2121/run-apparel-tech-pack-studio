import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

export type ScreenMetrics = {
  controls: number;
  controlsUnder44: number;
  controlsUnder24: number;
  controlsOnFirstScreen: number;
  pctTextUnder12: number;
  pctTextUnder14: number;
  sideways: boolean;
  /** Bordered boxes inside another bordered box; controls and table cells excepted. */
  nestedBorders: number;
  /** Different line colours drawn on the page. */
  borderColours: number;
  /** Different text sizes on the page. */
  fontSizes: number;
  /** Main-action buttons: `data-variant="primary"` or today's `.studio-primary`. */
  primaryButtons: number;
  /** Share of visible text in capitals, by CSS or as typed (4 or more letters). */
  pctUppercaseText: number;
};

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Waits until the page is quiet (network, web fonts, finite animations), then
 * counts what a person meets on it. The counting rules are the 30 Nov review
 * script's, with one change: the "Skip to main content" link is left out of
 * the control counts, because it is hidden until a keyboard user reaches it.
 * Text percentages count every visible text node, as the review did.
 */
export async function measureScreen(page: Page, root?: string): Promise<ScreenMetrics> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const settled = (async () => {
      await document.fonts.ready;
      const finite = document.getAnimations().filter((animation) => {
        const end = Number(animation.effect?.getComputedTiming().endTime);
        return Number.isFinite(end);
      });
      await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
    })();
    // Under reduced motion src/index.css shortens every transition to 0.01ms,
    // and with `transition-property: all` any style change starts one, even on
    // icon paths. Such a transition can sit at time 0 until a frame is
    // painted, so paint two frames, then give the rest a short cap.
    await nextFrame();
    await nextFrame();
    await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, 1500))]);
  });

  return page.evaluate((rootSelector) => {
    const scope = rootSelector ? document.querySelector(rootSelector) : document.body;
    if (!scope) throw new Error(`Nothing on the page matches ${rootSelector}`);
    const SKIP_LINK = 'a[href="#main-content"]';
    const CONTROLS =
      'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=link],[role=menuitem],[role=checkbox],[tabindex]:not([tabindex="-1"])';

    const visible = (el: Element | null): el is Element => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      // Content inside a closed <details> keeps its size in Chrome but is not
      // shown; checkVisibility() knows that (fixed 3 Dec 2026: before, five
      // tools hidden in the phone editor's "More pack tools" were counted).
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
    };
    const inView = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0;
    };
    const smallerThan = (el: Element, px: number) => {
      const r = el.getBoundingClientRect();
      return r.width < px || r.height < px;
    };

    // React Aria hides the real input of a tick box as a 1px element and makes
    // its whole label row the target, so the row is what gets measured.
    // (The input itself can keep its 13px size inside a 1px clipped wrapper.)
    const tiny = (el: Element | null) => {
      const r = el?.getBoundingClientRect();
      return !!r && r.width <= 1 && r.height <= 1;
    };
    const touchTarget = (el: Element): Element | null => {
      if (el.matches('input') && (tiny(el) || tiny(el.parentElement))) return el.closest('label');
      return el;
    };
    // React Aria's Select keeps a native <select tabindex="-1"> in a 1px clipped
    // wrapper only for form posts; nobody can see, tab to or tap it (4 Dec 2026).
    const formOnlyCopy = (el: Element) =>
      el.matches('[tabindex="-1"]') && (tiny(el.parentElement) || tiny(el.parentElement?.parentElement ?? null));
    // A tab panel or scrollable region takes focus only so keyboard users can reach or pan its content; nobody taps it.
    const controls = [
      ...new Set(
        [...scope.querySelectorAll(CONTROLS)]
          .filter(
            (el) =>
              !el.matches(SKIP_LINK) &&
              !el.matches('[role=tabpanel]') &&
              !el.matches('[data-scrollable-region]') &&
              !formOnlyCopy(el),
          )
          .map(touchTarget)
          .filter(visible),
      ),
    ];

    let chars = 0;
    let under12 = 0;
    let under14 = 0;
    let uppercase = 0;
    const sizes = new Set<string>();
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent?.trim() ?? '';
      if (!text) continue;
      const el = walker.currentNode.parentElement;
      if (!visible(el)) continue;
      const style = getComputedStyle(el);
      const size = parseFloat(style.fontSize);
      chars += text.length;
      sizes.add(style.fontSize);
      if (size < 12) under12 += text.length;
      if (size < 14) under14 += text.length;
      const letters = text.replace(/[^\p{L}]/gu, '');
      // Codes like POM-T01 are typed in capitals in monospace; the rules allow them.
      // The company name is a name, not shouting: marked data-brand in the header.
      const isCode = /mono/i.test(style.fontFamily) || el.closest('[data-brand]') !== null;
      const typedInCapitals =
        !isCode && letters.length >= 4 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
      if (style.textTransform === 'uppercase' || typedInCapitals) uppercase += text.length;
    }

    // A line counts when it has width, a drawn style and a colour you can see.
    const lineColours = (el: Element): string[] => {
      const cs = getComputedStyle(el);
      return (['Top', 'Right', 'Bottom', 'Left'] as const)
        .filter((side) => {
          const colour = cs.getPropertyValue(`border-${side.toLowerCase()}-color`);
          return (
            parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0 &&
            !['none', 'hidden'].includes(cs.getPropertyValue(`border-${side.toLowerCase()}-style`)) &&
            colour !== 'transparent' &&
            !/^rgba\(.*,\s*0\)$/.test(colour)
          );
        })
        .map((side) => cs.getPropertyValue(`border-${side.toLowerCase()}-color`));
    };
    const bordered = [...scope.querySelectorAll('*')].filter((el) => visible(el) && lineColours(el).length > 0);
    const colours = new Set(bordered.flatMap(lineColours));
    const EXEMPT = `${CONTROLS},td,th,tr,thead,tbody,tfoot`;
    const boxes = bordered.filter((el) => !el.matches(EXEMPT));
    const boxSet = new Set(boxes);
    const nested = boxes.filter((el) => {
      for (let up = el.parentElement; up; up = up.parentElement) if (boxSet.has(up)) return true;
      return false;
    });
    const primary = [...scope.querySelectorAll('[data-variant="primary"], .studio-primary')].filter(visible);

    // Interactive shapes and pins inside an interactive SVG canvas (<svg role="group">)
    // are drawing/diagram content rather than screen chrome, so they are still checked
    // for 44px target size (`controlsUnder44`) but excluded from the 15-control chrome budget.
    const isCanvasItem = (el: Element) => el.closest('svg[role="group"]') !== null;

    return {
      controls: controls.length,
      controlsUnder44: controls.filter((el) => smallerThan(el, 44)).length,
      controlsUnder24: controls.filter((el) => smallerThan(el, 24)).length,
      controlsOnFirstScreen: controls.filter((el) => !isCanvasItem(el) && inView(el)).length,
      pctTextUnder12: chars ? Math.round((100 * under12) / chars) : 0,
      pctTextUnder14: chars ? Math.round((100 * under14) / chars) : 0,
      sideways: document.documentElement.scrollWidth > innerWidth + 1,
      nestedBorders: nested.length,
      borderColours: colours.size,
      fontSizes: sizes.size,
      primaryButtons: primary.length,
      pctUppercaseText: chars ? Math.round((100 * uppercase) / chars) : 0,
    };
  }, root ?? null);
}

/** Runs axe with the WCAG 2.0–2.2 A and AA rules; one entry per rule broken. */
/**
 * Waits until no finite animation or transition has run for two frames. Under
 * reduced motion src/index.css turns every change into a 0.01ms transition, so a
 * check run at once can still see old colours (3 Dec 2026; the editor now opens
 * sooner, which made axe catch one mid-change on the measurements step).
 */
export async function waitForStillScreen(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    // Endless animations (a loading pulse) never finish, so only the ones that end count.
    const finite = () =>
      document
        .getAnimations()
        .filter((animation) => Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)));
    // At most 60 frames, 1.5s each.
    let quiet = 0;
    for (let i = 0; i < 60 && quiet < 2; i++) {
      await frame();
      const running = finite();
      await Promise.race([
        Promise.all(running.map((animation) => animation.finished.catch(() => undefined))),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
      quiet = running.length === 0 ? quiet + 1 : 0;
    }
  });
}

export async function axeViolations(page: Page, include: string[] = []): Promise<{ id: string; nodes: number }[]> {
  await waitForStillScreen(page);
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  for (const selector of include) builder = builder.include(selector);
  const results = await builder.analyze();
  return results.violations
    .map((violation) => ({ id: violation.id, nodes: violation.nodes.length }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
