import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('DrawingPreviewSurface accepts svg or src and preserves light-paper and forced-colors styling', () => {
  const source = fs.readFileSync(path.resolve('src/ui/components/DrawingPreviewSurface.tsx'), 'utf8');

  assert.match(source, /\{\s*svg:\s*string;\s*src\?:\s*never\s*\}/);
  assert.match(source, /\{\s*src:\s*string;\s*svg\?:\s*never\s*\}/);
  assert.match(source, /bg-\[#FAF9F6\]/);
  assert.match(source, /forced-color-adjust-none/);
  assert.match(source, /forced-colors:border-\[CanvasText\]/);
});

test('all four HTM sketch preview sites use DrawingPreviewSurface and keep the Ruler fallback on bg-raised', () => {
  const drawer = fs.readFileSync(path.resolve('src/ui/editor/measurements/PomLibraryDrawer.tsx'), 'utf8');
  const settingsSheet = fs.readFileSync(
    path.resolve('src/ui/editor/measurements/MeasurementSettingsSheet.tsx'),
    'utf8',
  );
  const diagramPanel = fs.readFileSync(path.resolve('src/ui/editor/measurements/MeasurementDiagramPanel.tsx'), 'utf8');

  // PomLibraryDrawer: edit form preview + list card preview
  assert.match(
    drawer,
    /import\s+\{\s*DrawingPreviewSurface\s*\}\s+from\s+['"]\.\.\/\.\.\/components\/DrawingPreviewSurface['"]/,
  );
  assert.match(
    drawer,
    /<DrawingPreviewSurface[\s\S]*?src=\{techPackApiClient\.getLibraryAssetDownloadUrl\(draft\.htmLibraryAssetId\)\}[\s\S]*?data-testid="pom-library-editor-htm-preview"/,
  );
  assert.match(
    drawer,
    /<DrawingPreviewSurface[\s\S]*?src=\{techPackApiClient\.getLibraryAssetDownloadUrl\(item\.htmLibraryAssetId\)\}[\s\S]*?data-testid=\{`pom-library-card-htm-preview-\$\{item\.pomCode\}`\}/,
  );
  // Fallback <Ruler> tile stays on bg-raised when no HTM sketch is attached
  assert.match(drawer, /bg-raised[\s\S]*?<Ruler\b/);

  // MeasurementSettingsSheet: attached HTM sketch thumbnail
  assert.match(
    settingsSheet,
    /import\s+\{\s*DrawingPreviewSurface\s*\}\s+from\s+['"]\.\.\/\.\.\/components\/DrawingPreviewSurface['"]/,
  );
  assert.match(
    settingsSheet,
    /<DrawingPreviewSurface[\s\S]*?src=\{techPackApiClient\.getLibraryAssetDownloadUrl\(pom\.htmLibraryAssetId\)\}[\s\S]*?data-testid="settings-htm-sketch-preview"/,
  );

  // MeasurementDiagramPanel: HTM sketch mode panel
  assert.match(
    diagramPanel,
    /import\s+\{\s*DrawingPreviewSurface\s*\}\s+from\s+['"]\.\.\/\.\.\/components\/DrawingPreviewSurface['"]/,
  );
  assert.match(
    diagramPanel,
    /<DrawingPreviewSurface[\s\S]*?src=\{techPackApiClient\.getLibraryAssetDownloadUrl\(activeHtmAssetId\)\}[\s\S]*?data-testid="measurement-htm-sketch-preview"/,
  );
});

test('PomLibraryDrawer stays mounted when closed for Sheet exit transitions and MeasurementStep exposes mobile trigger', () => {
  const drawer = fs.readFileSync(path.resolve('src/ui/editor/measurements/PomLibraryDrawer.tsx'), 'utf8');
  const step = fs.readFileSync(path.resolve('src/ui/editor/measurements/MeasurementStep.tsx'), 'utf8');

  // PomLibraryDrawer must not return null when !isOpen (breaks Sheet data-exiting transitions)
  assert.doesNotMatch(drawer, /if\s*\(\s*!isOpen\s*\)\s*return\s+null\s*;/);
  // Effect must still guard loadLibrary() while closed
  assert.match(drawer, /useEffect\(\(\)\s*=>\s*\{\s*if\s*\(\s*!isOpen\s*\)\s*\{[\s\S]*?return;/);

  // MeasurementStep must not gate PomLibraryDrawer behind libraryDrawerOpen &&
  assert.doesNotMatch(step, /libraryDrawerOpen\s*&&\s*\(\s*<PomLibraryDrawer/);
  // btn-open-pom-library-step must not be hidden inside a hidden ... sm:flex wrapper
  assert.doesNotMatch(step, /hidden[^"]*sm:flex[\s\S]*?btn-open-pom-library-step/);
});
