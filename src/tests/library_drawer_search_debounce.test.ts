import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { techPackApiClient } from '../services/apiClient.ts';
import { isAbortError } from '../ui/editor/library/useLibraryListLoader.ts';
import {
  isTypingMaterialSearchOnly,
  MATERIAL_LIBRARY_SEARCH_DEBOUNCE_MS,
  type MaterialLibraryListFilter,
} from '../ui/editor/materials/MaterialLibraryDrawer.tsx';
import {
  isTypingPomSearchOnly,
  POM_LIBRARY_SEARCH_DEBOUNCE_MS,
  type PomLibraryListFilter,
} from '../ui/editor/measurements/PomLibraryDrawer.tsx';

async function withMockFetch<T>(mockFetch: typeof fetch, fn: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('library list API methods forward AbortSignal and abort in-flight requests without retrying', async () => {
  const cases: Array<{
    name: string;
    expectedPath: string;
    invoke: (signal: AbortSignal) => Promise<unknown>;
  }> = [
    {
      name: 'listLibraryMaterials',
      expectedPath: '/api/v1/library/materials?materialClass=fabric&search=terry&includeArchived=true',
      invoke: (signal) =>
        techPackApiClient.listLibraryMaterials(
          { materialClass: 'fabric', search: 'terry', includeArchived: true },
          signal,
        ),
    },
    {
      name: 'listLibraryColorways',
      expectedPath: '/api/v1/library/colorways?search=black',
      invoke: (signal) => techPackApiClient.listLibraryColorways({ search: 'black' }, signal),
    },
    {
      name: 'listLibraryPoms',
      expectedPath: '/api/v1/library/poms?search=chest',
      invoke: (signal) => techPackApiClient.listLibraryPoms({ search: 'chest' }, signal),
    },
  ];

  for (const tc of cases) {
    // Pre-aborted signal must reject immediately before calling fetch.
    const preAborted = new AbortController();
    preAborted.abort();
    let preAbortedFetchCalls = 0;
    await assert.rejects(
      () =>
        withMockFetch(
          (() => {
            preAbortedFetchCalls += 1;
            return Promise.resolve(new Response('{}', { status: 200 }));
          }) as typeof fetch,
          () => tc.invoke(preAborted.signal),
        ),
      (err: unknown) => isAbortError(err),
      `${tc.name} should reject with AbortError when signal is already aborted`,
    );
    assert.equal(preAbortedFetchCalls, 0, `${tc.name} must not call fetch for a pre-aborted signal`);

    // In-flight abort must cancel fetch and must not retry.
    const controller = new AbortController();
    let fetchCalls = 0;
    let capturedUrl = '';
    await assert.rejects(
      () =>
        withMockFetch(
          ((input: RequestInfo | URL, init?: RequestInit) => {
            fetchCalls += 1;
            capturedUrl = String(input);
            return new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () => {
                const err = new Error('The operation was aborted.');
                err.name = 'AbortError';
                reject(err);
              });
              setTimeout(() => controller.abort(), 10);
            });
          }) as typeof fetch,
          () => tc.invoke(controller.signal),
        ),
      (err: unknown) => isAbortError(err),
      `${tc.name} should reject with AbortError when aborted in flight`,
    );
    assert.equal(fetchCalls, 1, `${tc.name} must not retry aborted requests`);
    assert.equal(capturedUrl, tc.expectedPath, `${tc.name} should request expected URL`);
  }
});

test('isTypingPomSearchOnly debounces non-empty typing and fetches immediately on open, clear, or archive toggle', () => {
  assert.equal(POM_LIBRARY_SEARCH_DEBOUNCE_MS, 250);

  const openFilter: PomLibraryListFilter = { search: '', showArchived: false };
  assert.equal(isTypingPomSearchOnly(null, openFilter), false, 'Initial open fetches immediately');
  assert.equal(
    isTypingPomSearchOnly(openFilter, { search: 'c', showArchived: false }),
    true,
    'Typing first search character debounces',
  );
  assert.equal(
    isTypingPomSearchOnly({ search: 'c', showArchived: false }, { search: 'ch', showArchived: false }),
    true,
    'Continuing to type search debounces',
  );
  assert.equal(
    isTypingPomSearchOnly({ search: 'ch', showArchived: false }, { search: '', showArchived: false }),
    false,
    'Clearing search fetches immediately',
  );
  assert.equal(
    isTypingPomSearchOnly({ search: 'ch', showArchived: false }, { search: 'ch', showArchived: true }),
    false,
    'Toggling showArchived fetches immediately',
  );
  assert.equal(
    isTypingPomSearchOnly({ search: 'ch', showArchived: false }, { search: 'che', showArchived: true }),
    false,
    'Changing both search and showArchived fetches immediately',
  );
});

test('isTypingMaterialSearchOnly debounces non-empty typing and fetches immediately on open, clear, kind, or archive change', () => {
  assert.equal(MATERIAL_LIBRARY_SEARCH_DEBOUNCE_MS, 250);

  const openFilter: MaterialLibraryListFilter = { kind: 'fabric', search: '', showArchived: false };
  assert.equal(isTypingMaterialSearchOnly(null, openFilter), false, 'Initial open fetches immediately');
  assert.equal(
    isTypingMaterialSearchOnly(openFilter, { kind: 'fabric', search: 't', showArchived: false }),
    true,
    'Typing search debounces',
  );
  assert.equal(
    isTypingMaterialSearchOnly(
      { kind: 'fabric', search: 'terry', showArchived: false },
      { kind: 'fabric', search: '', showArchived: false },
    ),
    false,
    'Clearing search fetches immediately',
  );
  assert.equal(
    isTypingMaterialSearchOnly(
      { kind: 'fabric', search: 'terry', showArchived: false },
      { kind: 'trim', search: 'terry', showArchived: false },
    ),
    false,
    'Switching kind fetches immediately',
  );
  assert.equal(
    isTypingMaterialSearchOnly(
      { kind: 'fabric', search: 'terry', showArchived: false },
      { kind: 'fabric', search: 'terry', showArchived: true },
    ),
    false,
    'Toggling showArchived fetches immediately',
  );
});

test('250 ms debounce collapses a 10-character rapid search query from 10 requests to 1', async () => {
  let requestsSent = 0;
  let lastQuery = '';
  let lastRequested: PomLibraryListFilter | null = { search: '', showArchived: false };
  let timer: ReturnType<typeof setTimeout> | null = null;

  const schedule = (next: PomLibraryListFilter) => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (isTypingPomSearchOnly(lastRequested, next)) {
      timer = setTimeout(() => {
        timer = null;
        lastRequested = next;
        requestsSent += 1;
        lastQuery = next.search;
      }, POM_LIBRARY_SEARCH_DEBOUNCE_MS);
    } else {
      lastRequested = next;
      requestsSent += 1;
      lastQuery = next.search;
    }
  };

  const query = 'chestwidth';
  assert.equal(query.length, 10);
  for (let i = 1; i <= query.length; i += 1) {
    schedule({ search: query.slice(0, i), showArchived: false });
    await new Promise((resolve) => setTimeout(resolve, 15));
  }

  assert.equal(requestsSent, 0, 'No request should fire before the 250 ms debounce window settles');
  await new Promise((resolve) => setTimeout(resolve, POM_LIBRARY_SEARCH_DEBOUNCE_MS + 40));
  assert.equal(requestsSent, 1, '10-character rapid query should collapse to exactly 1 request');
  assert.equal(lastQuery, query);

  // Clearing the search input must fire immediately without waiting 250 ms.
  schedule({ search: '', showArchived: false });
  assert.equal(requestsSent, 2, 'Clearing search should fire immediately');
  assert.equal(lastQuery, '');
});

test('isAbortError identifies AbortError instances and ignores regular errors', () => {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  assert.equal(isAbortError(err), true);
  assert.equal(isAbortError(new DOMException('Aborted', 'AbortError')), true);
  assert.equal(isAbortError(new Error('Network failure')), false);
  assert.equal(isAbortError(null), false);
  assert.equal(isAbortError('AbortError'), false);
});

test('PomLibraryDrawer, MaterialLibraryDrawer, and shared library hooks enforce abort, sequence guards, split form reset, and parallel propagation refresh', () => {
  const pomSource = fs.readFileSync(path.resolve('src/ui/editor/measurements/PomLibraryDrawer.tsx'), 'utf8');
  const materialSource = fs.readFileSync(path.resolve('src/ui/editor/materials/MaterialLibraryDrawer.tsx'), 'utf8');
  const loaderSource = fs.readFileSync(path.resolve('src/ui/editor/library/useLibraryListLoader.ts'), 'utf8');
  const propagationSource = fs.readFileSync(path.resolve('src/ui/editor/library/useLibraryPropagation.ts'), 'utf8');

  assert.match(
    loaderSource,
    /activeRequestRef = useRef<AbortController \| null>\(null\)/,
    'useLibraryListLoader tracks active AbortController',
  );
  assert.match(
    loaderSource,
    /activeRequestRef\.current\?\.abort\(\)/,
    'useLibraryListLoader aborts prior/in-flight requests',
  );
  assert.match(loaderSource, /loadRequestSeqRef = useRef\(0\)/, 'useLibraryListLoader tracks request sequence');
  assert.match(
    loaderSource,
    /if \(seq !== loadRequestSeqRef\.current \|\| controller\.signal\.aborted\) return;/,
    'useLibraryListLoader discards stale or aborted responses',
  );
  assert.match(
    loaderSource,
    /if \(seq !== loadRequestSeqRef\.current \|\| controller\.signal\.aborted \|\| isAbortError\(err\)\) return;/,
    'useLibraryListLoader suppresses AbortError banners',
  );
  assert.match(
    propagationSource,
    /await Promise\.all\(\[/,
    'useLibraryPropagation parallelizes post-propagation reads',
  );

  for (const [label, source] of [
    ['PomLibraryDrawer', pomSource],
    ['MaterialLibraryDrawer', materialSource],
  ] as const) {
    assert.match(source, /useLibraryListLoader\b/, `${label} uses shared abort-aware useLibraryListLoader`);
    assert.match(source, /useLibraryPropagation\b/, `${label} uses shared parallel useLibraryPropagation`);
    assert.match(source, /scheduleLoad\(/, `${label} debounces typing-only search changes`);
  }

  // Verify form reset effects do not depend on search or showArchived.
  assert.match(
    pomSource,
    /useEffect\(\(\) => \{\s*if \(!isOpen\) \{\s*setPendingConfirm\(null\);\s*setSearch\(''\);\s*return;\s*\}\s*setIsCreating\(false\);\s*setEditingPom\(null\);\s*setReturnFocusKey\(null\);\s*setWhereUsed\(\[\]\);\s*setFieldErrors\(\{\}\);\s*setStatusMessage\(null\);\s*setError\(null\);\s*setPendingConfirm\(null\);\s*\}, \[isOpen\]\);/,
    'PomLibraryDrawer resets form state only when isOpen changes',
  );
  assert.match(
    materialSource,
    /useEffect\(\(\) => \{\s*if \(!isOpen\) return;\s*lastKindRef\.current = kind;\s*setIsCreating\(false\);\s*setEditingMaterial\(null\);\s*setEditingColorway\(null\);\s*setReturnFocusKey\(null\);\s*setWhereUsed\(\[\]\);\s*setStatusMessage\(null\);\s*\}, \[isOpen, kind\]\);/,
    'MaterialLibraryDrawer resets form state only when isOpen or kind changes',
  );
});
