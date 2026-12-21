import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { must } from './testHelpers.ts';

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  assert.match(clean, /^[0-9a-fA-F]{6}$/, `Expected 6-digit hex color, got "${hex}"`);
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractToken(block: string, tokenName: string): string | null {
  const re = new RegExp(`${tokenName}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`);
  const match = block.match(re);
  return match ? match[1].toLowerCase() : null;
}

test('tokens.css defines --color-on-accent and --color-on-done with WCAG AA (>= 4.5:1) contrast in every theme block', () => {
  const css = fs.readFileSync(path.resolve('src/ui/tokens.css'), 'utf8');

  const themeStaticStart = css.indexOf('@theme static {');
  const darkThemeMatch = css.match(/\n:root\[data-theme=['"]dark['"]\] \{/);
  assert.ok(darkThemeMatch?.index !== undefined, 'Expected dark theme block');
  const darkThemeStart = darkThemeMatch.index;
  const mediaDarkStart = css.indexOf('\n@media (prefers-color-scheme: dark) {', darkThemeStart);
  const highContrastMatch = css.slice(mediaDarkStart).match(/\n:root\[data-theme=['"]high-contrast['"]\] \{/);
  assert.ok(highContrastMatch?.index !== undefined, 'Expected high-contrast theme block');
  const highContrastStart = mediaDarkStart + highContrastMatch.index;
  const mediaContrastStart = css.indexOf('\n@media (prefers-contrast: more) {', highContrastStart);
  const mediaContrastDarkStart = css.indexOf(
    '\n@media (prefers-contrast: more) and (prefers-color-scheme: dark) {',
    mediaContrastStart,
  );

  const themeStatic = css.slice(themeStaticStart, darkThemeStart);
  const darkTheme = css.slice(darkThemeStart, mediaDarkStart);
  const mediaDark = css.slice(mediaDarkStart, highContrastStart);
  const highContrast = css.slice(highContrastStart, mediaContrastStart);
  const mediaContrast = css.slice(mediaContrastStart, mediaContrastDarkStart);
  const mediaContrastDark = css.slice(mediaContrastDarkStart);

  const blocks = [
    { name: '@theme static (light)', block: themeStatic, expectedBg: '#586c05', expectedFg: '#ffffff' },
    { name: ":root[data-theme='dark']", block: darkTheme, expectedBg: '#cdf345', expectedFg: '#1d1f1a' },
    { name: '@media (prefers-color-scheme: dark)', block: mediaDark, expectedBg: '#cdf345', expectedFg: '#1d1f1a' },
    { name: ":root[data-theme='high-contrast']", block: highContrast, expectedBg: '#3c4e00', expectedFg: '#ffffff' },
    { name: '@media (prefers-contrast: more)', block: mediaContrast, expectedBg: '#3c4e00', expectedFg: '#ffffff' },
    {
      name: '@media (prefers-contrast: more) and (prefers-color-scheme: dark)',
      block: mediaContrastDark,
      expectedBg: '#cdf345',
      expectedFg: '#1d1f1a',
    },
  ];

  for (const { name, block, expectedBg, expectedFg } of blocks) {
    const accent = extractToken(block, '--color-accent');
    const onAccent = extractToken(block, '--color-on-accent');
    const done = extractToken(block, '--color-done');
    const onDone = extractToken(block, '--color-on-done');

    assert.equal(accent, expectedBg, `${name}: expected --color-accent to be ${expectedBg}`);
    assert.equal(onAccent, expectedFg, `${name}: expected --color-on-accent to be ${expectedFg}`);
    assert.equal(done, expectedBg, `${name}: expected --color-done to be ${expectedBg}`);
    assert.equal(onDone, expectedFg, `${name}: expected --color-on-done to be ${expectedFg}`);

    const accentRatio = contrastRatio(
      must(accent, `${name} --color-accent`),
      must(onAccent, `${name} --color-on-accent`),
    );
    const doneRatio = contrastRatio(must(done, `${name} --color-done`), must(onDone, `${name} --color-on-done`));
    assert.ok(
      accentRatio >= 4.5,
      `${name}: --color-accent / --color-on-accent contrast ${accentRatio.toFixed(2)}:1 < 4.5:1`,
    );
    assert.ok(doneRatio >= 4.5, `${name}: --color-done / --color-on-done contrast ${doneRatio.toFixed(2)}:1 < 4.5:1`);
  }
});

test('TemplateLibraryStudio uses accessible Tabs for drawing views and shared Button for governance actions', () => {
  const source = fs.readFileSync(path.resolve('src/components/TemplateLibraryStudio.tsx'), 'utf8');

  assert.match(
    source,
    /import\s+\{\s*Tab,\s*TabList,\s*TabPanel,\s*Tabs\s*\}\s+from\s+['"]\.\.\/ui\/components\/Tabs['"]/,
  );
  assert.match(source, /import\s+\{\s*Button\s*\}\s+from\s+['"]\.\.\/ui\/components\/Button['"]/);

  // Drawing view switcher uses shared Paper & Ink Tabs with accessible labels and panels.
  assert.match(
    source,
    /<Tabs[\s\S]*?selectedKey=\{activeDrawingView\}[\s\S]*?<TabList aria-label=\{TEMPLATE_LIBRARY\.drawingViewLabel\}>[\s\S]*?<Tab id="front">[\s\S]*?<Tab id="back">/,
  );

  // Governance and admin publish buttons use shared Button and no longer use bg-done + text-white.
  assert.doesNotMatch(source, /bg-done[^"]*text-white/);
  assert.match(source, /<Button[\s\S]*?variant="secondary"[\s\S]*?data-testid="btn-branch-new-draft-version"/);
  assert.match(source, /<Button[\s\S]*?variant="secondary"[\s\S]*?data-testid="btn-save-template-draft"/);
  assert.match(source, /<Button[\s\S]*?variant="secondary"[\s\S]*?data-testid="btn-submit-template-review"/);
  assert.match(source, /<Button[\s\S]*?variant="secondary"[\s\S]*?data-testid="btn-admin-publish-template"/);
});

test('forced-colors tokens map --color-muted to CanvasText and reserve GrayText for disabled states', () => {
  const css = fs.readFileSync(path.resolve('src/ui/tokens.css'), 'utf8');
  const forcedColorsStart = css.indexOf('@media (forced-colors: active) {');
  assert.ok(forcedColorsStart !== -1, 'Expected @media (forced-colors: active) block in tokens.css');
  const forcedColorsBlock = css.slice(forcedColorsStart);

  assert.match(forcedColorsBlock, /--color-muted:\s*CanvasText;/);
  assert.doesNotMatch(forcedColorsBlock, /--color-muted:\s*GrayText;/);
  assert.match(forcedColorsBlock, /:is\(:disabled,\s*\[data-disabled\]\)[\s\S]*?color:\s*GrayText;/);
});

test('TemplateLibraryStudio and CompareVersionsPanel share DrawingPreviewSurface for SVG previews', () => {
  const surface = fs.readFileSync(path.resolve('src/ui/components/DrawingPreviewSurface.tsx'), 'utf8');
  const templateStudio = fs.readFileSync(path.resolve('src/components/TemplateLibraryStudio.tsx'), 'utf8');
  const comparePanel = fs.readFileSync(path.resolve('src/ui/editor/check/CompareVersionsPanel.tsx'), 'utf8');

  assert.match(surface, /forced-color-adjust-none/);
  assert.match(surface, /bg-\[#FAF9F6\]/);
  assert.match(surface, /forced-colors:border-\[CanvasText\]/);

  assert.match(
    templateStudio,
    /import\s+\{\s*DrawingPreviewSurface\s*\}\s+from\s+['"]\.\.\/ui\/components\/DrawingPreviewSurface['"]/,
  );
  assert.match(templateStudio, /<DrawingPreviewSurface[\s\S]*?data-testid="template-svg-preview"/);

  assert.match(
    comparePanel,
    /import\s+\{\s*DrawingPreviewSurface\s*\}\s+from\s+['"]\.\.\/\.\.\/components\/DrawingPreviewSurface['"]/,
  );
  assert.match(comparePanel, /<DrawingPreviewSurface[\s\S]*?data-testid="compare-svg-preview"/);
});
