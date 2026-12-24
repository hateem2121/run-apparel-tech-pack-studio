import { expect, test } from '@playwright/test';
import { openPack, STARTER_PACK_ID, signInAs } from './support/studio.ts';

// Plan 2, Task 2: the editor's first requests start while the app's code is
// still downloading, instead of one after another. Speed itself is measured
// on a production copy by `npm run check:speed`; this checks the order.

test('the pack is asked for without waiting for the account check', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Request order does not depend on width.');
  await signInAs(page, 'customer_alpha');
  await openPack(page);
  const timing = await page.evaluate((id) => {
    const find = (part: string) =>
      performance
        .getEntriesByType('resource')
        .filter((entry) => entry.name.includes(part)) as PerformanceResourceTiming[];
    return {
      status: find('/api/v1/system/status'),
      pack: find(`/api/v1/projects/${id}`).filter((entry) => !entry.name.includes('/assets')),
    };
  }, STARTER_PACK_ID);
  expect(timing.status.length, 'the account check is made once').toBe(1);
  expect(timing.pack.length, 'the pack is asked for once').toBe(1);
  expect(timing.pack[0].startTime, 'the pack request starts before the account check answers').toBeLessThan(
    timing.status[0].responseEnd,
  );
});

test('the editor opens without waiting behind a loading fallback', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Loading order does not depend on width.');
  // React reveals suspended content at most once every 300 ms (react.dev, <Suspense> caveats),
  // so the editor's code must not load inside a Suspense fallback.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __fallbacksSeen: string[] }).__fallbacksSeen = seen;
    new MutationObserver(() => {
      const text = document.body?.textContent ?? '';
      if (text.includes('Opening the studio…') && !seen.includes('studio')) seen.push('studio');
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await signInAs(page, 'customer_alpha');
  await openPack(page);
  const seen = await page.evaluate(() => (window as unknown as { __fallbacksSeen: string[] }).__fallbacksSeen);
  expect(seen).toEqual([]);
});

test('the Projects home asks for the account once', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Request order does not depend on width.');
  await signInAs(page, 'customer_alpha');
  await page.goto('/');
  await page.getByRole('button', { name: 'New tech pack' }).waitFor();
  const count = await page.evaluate(
    () =>
      performance.getEntriesByType('resource').filter((entry) => entry.name.includes('/api/v1/system/status')).length,
  );
  expect(count).toBe(1);
});

test('a clean editor open does not request Menu, validationEngine, or draftRecoveryService before interaction', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Chunk request gating does not depend on width.');
  const deferredRequests: string[] = [];
  const deferredPattern = /\/(Menu|validationEngine|draftRecoveryService)(\.tsx?|\.js|-[^/]+\.js)(\?|$)/;
  page.on('request', (request) => {
    const url = request.url();
    if (deferredPattern.test(url)) {
      deferredRequests.push(url);
    }
  });

  await signInAs(page, 'customer_alpha');
  await page.addInitScript(() => {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const key = window.localStorage.key(i);
      if (key?.startsWith('run_tp_draft_buffer_v1_') || key?.startsWith('run_tp_draft_base_v1_')) {
        window.localStorage.removeItem(key);
      }
    }
  });
  await openPack(page);
  // Wait past the old 300 ms idle warmup timeout to ensure no timer triggers deferred chunks.
  await page.waitForTimeout(500);

  expect(deferredRequests, 'deferred warmup chunks must stay unloaded before user interaction').toEqual([]);
});
