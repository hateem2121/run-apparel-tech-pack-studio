import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { build } from 'vite';
import * as categories from '../domain/categories';
import { hasMixedPomUnits, IMPORTED_EXTRA_FIELDS_SECTION_ID } from '../domain/projectHelpers';
import * as schemas from '../domain/schemas';
import * as draftRecovery from '../services/draftRecoveryService';
import {
  clampPanelWidth,
  DEFAULT_WORKSPACE_PREFERENCES,
  loadWorkspacePreferences,
  saveWorkspacePreferences,
} from '../services/workspacePreferences';

test('projectHelpers stays free of runtime domain/zod imports and matches schemas/categories re-exports', () => {
  const source = fs.readFileSync(path.resolve('src/domain/projectHelpers.ts'), 'utf8');
  assert.doesNotMatch(source, /\bfrom\s+['"]zod['"]/);
  assert.doesNotMatch(source, /^\s*import\s+(?!type\b)/m);

  assert.equal(schemas.IMPORTED_EXTRA_FIELDS_SECTION_ID, IMPORTED_EXTRA_FIELDS_SECTION_ID);
  assert.equal(categories.hasMixedPomUnits, hasMixedPomUnits);
  assert.equal(
    hasMixedPomUnits({
      baseMeasurementUnit: 'cm',
      pointsOfMeasure: [{ unit: 'cm' } as schemas.PointOfMeasure],
    }),
    false,
  );
  assert.equal(
    hasMixedPomUnits({
      baseMeasurementUnit: 'cm',
      pointsOfMeasure: [{ unit: 'in' } as schemas.PointOfMeasure],
    }),
    true,
  );
});

test('workspacePreferences stays free of zod/schema imports and matches draftRecoveryService re-exports', () => {
  const source = fs.readFileSync(path.resolve('src/services/workspacePreferences.ts'), 'utf8');
  assert.doesNotMatch(source, /\bfrom\s+['"]zod['"]/);
  assert.doesNotMatch(source, /domain\/schemas/);

  assert.equal(draftRecovery.clampPanelWidth, clampPanelWidth);
  assert.equal(draftRecovery.DEFAULT_WORKSPACE_PREFERENCES, DEFAULT_WORKSPACE_PREFERENCES);
  assert.equal(draftRecovery.loadWorkspacePreferences, loadWorkspacePreferences);
  assert.equal(draftRecovery.saveWorkspacePreferences, saveWorkspacePreferences);
  assert.equal(draftRecovery.draftRecoveryService.loadWorkspacePreferences, loadWorkspacePreferences);
  assert.equal(draftRecovery.draftRecoveryService.saveWorkspacePreferences, saveWorkspacePreferences);

  assert.equal(clampPanelWidth(100, 180, 340), 180);
  assert.equal(clampPanelWidth(500, 180, 340), 340);
  assert.equal(clampPanelWidth(249.6, 180, 340), 250);
  assert.equal(clampPanelWidth(Number.NaN, 260, 440), 260);
});

test('zodJitless configures Zod v4 jitless mode without statically importing zod', async () => {
  const source = fs.readFileSync(path.resolve('src/ui/zodJitless.ts'), 'utf8');
  assert.doesNotMatch(source, /\bfrom\s+['"]zod['"]/);

  await import('../ui/zodJitless');
  const { z } = await import('zod');
  assert.equal(z.config().jitless, true);
});

test('handleOpenProject in App.tsx and DeferredMenu.tsx do not schedule eager requestIdleCallback warmups on mount', () => {
  const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const deferredMenuSource = fs.readFileSync(path.resolve('src/ui/components/DeferredMenu.tsx'), 'utf8');
  const openProjectMatch = appSource.match(
    /const handleOpenProject = useCallback\([\s\S]*?\n {4}\[setActiveNav, setActiveProject\],\n {2}\);/,
  );
  assert.ok(openProjectMatch, 'Expected handleOpenProject in src/App.tsx');

  assert.doesNotMatch(openProjectMatch[0], /\brequestIdleCallback\b/);
  assert.doesNotMatch(deferredMenuSource, /\brequestIdleCallback\b/);
});

test('production entry chunk stays below 500 kB and excludes lazy-loaded domain engines and zod', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-studio-bundle-check-'));
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const result = await build({
      mode: 'production',
      logLevel: 'silent',
      build: { outDir, emptyOutDir: true },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((bundle) =>
      'output' in bundle ? bundle.output : [],
    );
    const chunks = outputs.filter((item) => item.type === 'chunk');
    const entry = chunks.find((chunk) => chunk.isEntry);
    assert.ok(entry, 'Expected a production entry chunk');

    const entryBytes = Buffer.byteLength(entry.code, 'utf8');
    assert.ok(
      entryBytes < 500 * 1024,
      `Expected entry chunk ${entry.fileName} to stay below 500 kB, got ${(entryBytes / 1024).toFixed(2)} kB`,
    );

    const entryModules = Object.keys(entry.modules);
    const expectedAsyncModules = [
      'node_modules/zod',
      'src/domain/validationEngine.ts',
      'src/domain/mergeProjectDraft.ts',
      'src/services/drawingAdapter.ts',
      'src/domain/euFibreNames.ts',
      'src/services/backupService.ts',
      'src/services/draftRecoveryService.ts',
    ];

    for (const moduleSubpath of expectedAsyncModules) {
      assert.equal(
        entryModules.some((id) => id.includes(moduleSubpath)),
        false,
        `Expected ${moduleSubpath} to be excluded from entry chunk ${entry.fileName}`,
      );
      assert.equal(
        chunks.some((chunk) => !chunk.isEntry && Object.keys(chunk.modules).some((id) => id.includes(moduleSubpath))),
        true,
        `Expected ${moduleSubpath} to live in an async chunk`,
      );
    }

    const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
    const collectStaticGraph = (roots: string[]): Set<string> => {
      const visited = new Set<string>();
      const queue = [...roots];
      while (queue.length > 0) {
        const file = queue.shift();
        if (!file || visited.has(file)) continue;
        visited.add(file);
        const chunk = byFile.get(file);
        if (!chunk) continue;
        for (const imported of chunk.imports) {
          if (!visited.has(imported)) queue.push(imported);
        }
      }
      return visited;
    };

    const isProjectWorkspace = (id: string | null | undefined) =>
      typeof id === 'string' && /[\\/]src[\\/]components[\\/]ProjectWorkspace\.tsx$/.test(id);
    const editor = chunks.find(
      (chunk) =>
        isProjectWorkspace(chunk.facadeModuleId) || Object.keys(chunk.modules).some((id) => isProjectWorkspace(id)),
    );
    assert.ok(editor, 'Expected a ProjectWorkspace chunk');

    const entryStaticGraph = collectStaticGraph(chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
    const editorStaticGraph = collectStaticGraph([editor.fileName]);
    const expectedEditorPreloads = [...editorStaticGraph]
      .filter((file) => !entryStaticGraph.has(file))
      .map((file) => `/${file}`);

    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    const editorCodeMatch = html.match(/var editorCode = (\[.*?\]);/);
    assert.ok(editorCodeMatch, 'Expected var editorCode = [...] in built index.html');
    const actualEditorPreloads = JSON.parse(editorCodeMatch[1]) as string[];
    const actualPreloadSet = new Set(actualEditorPreloads);
    const expectedPreloadSet = new Set(expectedEditorPreloads);

    const missingPreloads = expectedEditorPreloads.filter((file) => !actualPreloadSet.has(file));
    assert.deepEqual(
      missingPreloads,
      [],
      `Expected index.html editorCode to preload all transitive static chunks of ProjectWorkspace.tsx; missing: ${missingPreloads.join(', ')}`,
    );

    const unexpectedPreloads = actualEditorPreloads.filter((file) => !expectedPreloadSet.has(file));
    assert.deepEqual(
      unexpectedPreloads,
      [],
      `Expected index.html editorCode to preload only static chunks of ProjectWorkspace.tsx; unexpected: ${unexpectedPreloads.join(', ')}`,
    );

    assert.ok(
      actualEditorPreloads.length >= 1 && actualEditorPreloads.length <= 3,
      `Expected index.html editorCode to contain 1–3 consolidated chunks, got ${actualEditorPreloads.length}: ${actualEditorPreloads.join(', ')}`,
    );

    const forbiddenPreloadNames = ['Dialog', 'Modal', 'Select', 'Popover', 'useCollection', 'useListState'];
    for (const preloadFile of actualEditorPreloads) {
      const chunk = byFile.get(preloadFile.replace(/^\//, ''));
      assert.ok(chunk, `Expected preloaded chunk ${preloadFile} to exist in build output`);
      const rawBytes = Buffer.byteLength(chunk.code, 'utf8');
      assert.ok(
        rawBytes >= 1024,
        `Expected no micro-chunks (< 1 kB) in index.html editorCode; ${preloadFile} is ${rawBytes} bytes`,
      );
      for (const forbidden of forbiddenPreloadNames) {
        assert.equal(
          preloadFile.includes(forbidden),
          false,
          `Expected ${forbidden} chunk not to appear in index.html editorCode, got ${preloadFile}`,
        );
      }
    }

    const editorStaticModules = [...editorStaticGraph].flatMap((file) => Object.keys(byFile.get(file)?.modules ?? {}));
    const forbiddenEditorStaticModules = [
      'node_modules/zod',
      'src/domain/schemas.ts',
      'src/domain/categories.ts',
      'src/services/drawingAdapter.ts',
      'src/domain/measurementEngine.ts',
      'src/ui/components/Dialog.tsx',
      'src/ui/components/Select.tsx',
      'src/ui/components/SelectWithCustom.tsx',
      'src/ui/components/Popover.tsx',
      'react-aria-components/dist/private/Dialog.mjs',
      'react-aria-components/dist/private/Modal.mjs',
      'react-aria-components/dist/private/Select.mjs',
      'react-aria-components/dist/private/Popover.mjs',
    ];
    for (const moduleSubpath of forbiddenEditorStaticModules) {
      assert.equal(
        editorStaticModules.some((id) => id.includes(moduleSubpath)),
        false,
        `Expected ${moduleSubpath} to stay out of the initial ProjectWorkspace.tsx static chunk graph`,
      );
    }
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
