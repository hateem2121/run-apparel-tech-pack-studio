import { expect, type Page, test } from '@playwright/test';
import type { TechPackProject } from '../src/domain/schemas.ts';
import { devHeaders, goToStep, must, openPack, signInAs } from './support/studio.ts';

interface ExitMotionCapture {
  sawOverlayExiting: boolean;
  sawModalExiting: boolean;
  titlePresentDuringExit: boolean;
  animations: Array<{ name: string; duration: number | null }>;
  detachMs: number;
}

let counter = 0;

async function makePack(page: Page): Promise<TechPackProject> {
  counter += 1;
  const res = await page.request.post('/api/v1/projects', {
    headers: devHeaders('customer_alpha'),
    data: {
      styleCode: `MOT-${Date.now().toString(36).toUpperCase()}-${counter}`,
      styleName: `Motion test hoodie ${counter}`,
      categoryId: 'hoodies_sweatshirts',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { project: TechPackProject }).project;
}

/**
 * Observes the currently open React Aria ModalOverlay + Modal while a close
 * action runs, capturing `data-exiting` transitions, CSS exit animations
 * (`sheet-out` / `dialog-out` / `backdrop-out`), whether the title stayed
 * mounted during exit, and total detach time.
 */
async function captureOverlayExit(
  page: Page,
  expectedTitleText: string,
  triggerClose: () => Promise<void>,
): Promise<ExitMotionCapture> {
  await page.evaluate((titleNeedle: string) => {
    const dialogEl = document.querySelector('[role="dialog"]');
    const modalEl = dialogEl?.parentElement ?? null;
    const overlayEl = modalEl?.parentElement ?? null;

    const record = {
      sawOverlayExiting: false,
      sawModalExiting: false,
      titlePresentDuringExit: false,
      animations: [] as Array<{ name: string; duration: number | null }>,
      startTime: performance.now(),
      detachMs: 0,
      done: false,
    };

    const seenAnimations = new Set<string>();
    const sampleAnimations = () => {
      for (const el of [overlayEl, modalEl]) {
        if (!el) continue;
        for (const anim of el.getAnimations()) {
          if (anim instanceof CSSAnimation) {
            const key = `${anim.animationName}`;
            if (!seenAnimations.has(key)) {
              seenAnimations.add(key);
              const timing = anim.effect?.getComputedTiming();
              const duration = typeof timing?.duration === 'number' ? timing.duration : null;
              record.animations.push({ name: anim.animationName, duration });
            }
          }
        }
      }
    };

    const checkExitingState = () => {
      if (overlayEl?.hasAttribute('data-exiting')) {
        record.sawOverlayExiting = true;
      }
      if (modalEl?.hasAttribute('data-exiting')) {
        record.sawModalExiting = true;
        const headingText = dialogEl?.textContent ?? '';
        if (headingText.includes(titleNeedle)) {
          record.titlePresentDuringExit = true;
        }
      }
      sampleAnimations();
    };

    const observer = new MutationObserver(() => {
      checkExitingState();
      if (dialogEl && !dialogEl.isConnected && !record.done) {
        record.done = true;
        record.detachMs = Math.round((performance.now() - record.startTime) * 10) / 10;
        observer.disconnect();
      }
    });

    if (overlayEl) {
      observer.observe(overlayEl, { attributes: true, attributeFilter: ['data-exiting'], subtree: true });
    }
    observer.observe(document.body, { childList: true, subtree: true });

    (window as unknown as Record<string, unknown>).__overlayExitCapture = {
      record,
      cleanup: () => observer.disconnect(),
    };
  }, expectedTitleText);

  await triggerClose();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  return page.evaluate(() => {
    const holder = (window as unknown as Record<string, unknown>).__overlayExitCapture as {
      record: ExitMotionCapture & { done: boolean; startTime: number };
      cleanup: () => void;
    };
    holder.cleanup();
    const { sawOverlayExiting, sawModalExiting, titlePresentDuringExit, animations, detachMs, done, startTime } =
      holder.record;
    return {
      sawOverlayExiting,
      sawModalExiting,
      titlePresentDuringExit,
      animations,
      detachMs: done ? detachMs : Math.round((performance.now() - startTime) * 10) / 10,
    };
  });
}

test.describe('overlay exit motion (motion-safe)', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('entity-backed Sheet plays 160ms sheet-out and backdrop-out exit animations and restores focus', async ({
    page,
  }, testInfo) => {
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page);
    await openPack(page, pack.id);
    await goToStep(page, 'Materials (BOM) and colours');

    const trigger = page.getByTestId('btn-add-fabric');
    await trigger.focus();
    await trigger.click();

    const matCode = `MAT-${String((pack.materials?.length ?? 0) + 1).padStart(2, '0')}`;
    const sheet = page.getByRole('dialog', { name: new RegExp(matCode) });
    await expect(sheet).toBeVisible();

    if (testInfo.project.name === 'desktop' && process.env.CAPTURE_OVERLAY_SCREENSHOTS === '1') {
      await page.screenshot({ path: '/tmp/material-sheet-open.png' });
    }

    const capture = await captureOverlayExit(page, matCode, async () => {
      await page.keyboard.press('Escape');
    });

    expect(capture.sawOverlayExiting, 'ModalOverlay should enter data-exiting').toBe(true);
    expect(capture.sawModalExiting, 'Modal should enter data-exiting').toBe(true);
    expect(capture.titlePresentDuringExit, 'Closing entity title should stay rendered during exit').toBe(true);

    const sheetOut = capture.animations.find((a) => a.name === 'sheet-out');
    const backdropOut = capture.animations.find((a) => a.name === 'backdrop-out');
    expect(sheetOut, `Expected sheet-out animation, saw: ${JSON.stringify(capture.animations)}`).toBeTruthy();
    expect(backdropOut, `Expected backdrop-out animation, saw: ${JSON.stringify(capture.animations)}`).toBeTruthy();
    expect(sheetOut?.duration).toBe(160);
    expect(backdropOut?.duration).toBe(160);
    expect(capture.detachMs).toBeGreaterThanOrEqual(140);

    await expect(trigger).toBeFocused();
  });

  test('entity-backed Dialog plays 160ms dialog-out and backdrop-out exit animations and restores focus', async ({
    page,
  }, testInfo) => {
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page);
    const sizes = [...pack.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder);
    const base = must(
      sizes.find((size) => size.isBaseSize),
      'base size',
    );
    const next = must(
      sizes.find((size) => size.sortOrder > base.sortOrder),
      'next size',
    );

    await openPack(page, pack.id);
    const group = page.getByRole('radiogroup', { name: /^Starting size/ });
    await group.getByText(next.code, { exact: true }).click();

    const expectedTitle = `Use ${next.code} as the starting size?`;
    const dialog = page.getByRole('dialog', { name: expectedTitle });
    await expect(dialog).toBeVisible();

    if (testInfo.project.name === 'desktop' && process.env.CAPTURE_OVERLAY_SCREENSHOTS === '1') {
      await page.screenshot({ path: '/tmp/base-size-dialog-open.png' });
    }

    const capture = await captureOverlayExit(page, expectedTitle, async () => {
      await page.keyboard.press('Escape');
    });

    expect(capture.sawOverlayExiting, 'ModalOverlay should enter data-exiting').toBe(true);
    expect(capture.sawModalExiting, 'Modal should enter data-exiting').toBe(true);
    expect(capture.titlePresentDuringExit, 'Closing dialog title should stay rendered during exit').toBe(true);

    const dialogOut = capture.animations.find((a) => a.name === 'dialog-out');
    const backdropOut = capture.animations.find((a) => a.name === 'backdrop-out');
    expect(dialogOut, `Expected dialog-out animation, saw: ${JSON.stringify(capture.animations)}`).toBeTruthy();
    expect(backdropOut, `Expected backdrop-out animation, saw: ${JSON.stringify(capture.animations)}`).toBeTruthy();
    expect(dialogOut?.duration).toBe(160);
    expect(backdropOut?.duration).toBe(160);
    expect(capture.detachMs).toBeGreaterThanOrEqual(140);

    await expect(group.locator(':focus')).toHaveCount(1);
  });
});

test.describe('overlay exit motion (reduced motion)', () => {
  test.use({ reducedMotion: 'reduce' });

  test('entity-backed Sheet closes cleanly with no exit animations when reduced motion is enabled', async ({
    page,
  }) => {
    await signInAs(page, 'customer_alpha');
    const pack = await makePack(page);
    await openPack(page, pack.id);
    await goToStep(page, 'Materials (BOM) and colours');

    const trigger = page.getByTestId('btn-add-fabric');
    await trigger.focus();
    await trigger.click();

    const matCode = `MAT-${String((pack.materials?.length ?? 0) + 1).padStart(2, '0')}`;
    const sheet = page.getByRole('dialog', { name: new RegExp(matCode) });
    await expect(sheet).toBeVisible();

    const capture = await captureOverlayExit(page, matCode, async () => {
      await page.keyboard.press('Escape');
    });

    const exitAnims = capture.animations.filter(
      (a) => a.name === 'sheet-out' || a.name === 'dialog-out' || a.name === 'backdrop-out',
    );
    expect(exitAnims, 'Reduced motion should not run exit keyframe animations').toEqual([]);
    await expect(trigger).toBeFocused();
  });
});
