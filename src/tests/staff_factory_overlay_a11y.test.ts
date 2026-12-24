import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FactoryEngineeringOverlaySchema } from '../domain/factoryOverlaySchemas.ts';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine.ts';
import type { TechPackProject } from '../domain/schemas.ts';
import { StaffFactoryOverlayPanel } from '../ui/review/StaffFactoryOverlayPanel.tsx';

function buildMultiRowProject(): TechPackProject {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const baseMaterials = base.materials ?? [];
  const firstMaterial = baseMaterials[0];
  const firstBom = base.bomEntries[0];
  const firstSpec = base.constructionSpecs[0];
  assert.ok(
    firstMaterial && firstBom && firstSpec,
    'Expected demo jacket fixture to include material, BOM, and sewing rows',
  );

  const materials =
    baseMaterials.length >= 2
      ? baseMaterials
      : [
          firstMaterial,
          {
            ...firstMaterial,
            id: `${firstMaterial.id}_contrast`,
            materialCode: 'MAT-02',
            materialName: 'Contrast Ripstop Lining',
          },
        ];

  const bomEntries =
    base.bomEntries.length >= 2
      ? base.bomEntries
      : [
          firstBom,
          {
            ...firstBom,
            id: `${firstBom.id}_trim`,
            partCode: 'BOM-02',
            componentName: 'Storm Flap Lining',
          },
        ];

  const constructionSpecs =
    base.constructionSpecs.length >= 2
      ? base.constructionSpecs
      : [
          firstSpec,
          {
            ...firstSpec,
            id: `${firstSpec.id}_hem`,
            operationCode: 'OP-02',
            areaOrSeam: 'Bottom Hem Topstitch',
          },
        ];

  return {
    ...base,
    materials,
    bomEntries,
    constructionSpecs,
  };
}

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
};

function extractTextContent(html: string): string {
  let text = '';
  let inTag = false;
  for (const ch of html) {
    if (ch === '<') {
      inTag = true;
    } else if (ch === '>') {
      inTag = false;
    } else if (!inTag) {
      text += ch;
    }
  }
  return text
    .replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => HTML_ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

test('StaffFactoryOverlayPanel groups multi-row fabric, BOM, and sewing cards with semantic fieldsets, legends, and inner grid divs', () => {
  const project = buildMultiRowProject();
  const materials = project.materials ?? [];
  assert.ok(materials.length >= 2, 'Expected at least 2 fabric rows');
  assert.ok(project.bomEntries.length >= 2, 'Expected at least 2 BOM rows');
  assert.ok(project.constructionSpecs.length >= 2, 'Expected at least 2 sewing rows');

  const html = renderToStaticMarkup(
    React.createElement(StaffFactoryOverlayPanel, {
      project,
      initialOverlay: FactoryEngineeringOverlaySchema.parse({}),
    }),
  );

  // Extract each <fieldset>...</fieldset> block to verify structure per card.
  const fieldsets = Array.from(html.matchAll(/<fieldset([^>]*)>([\s\S]*?)<\/fieldset>/g));
  const expectedCardCount = materials.length + project.bomEntries.length + project.constructionSpecs.length;
  assert.equal(
    fieldsets.length,
    expectedCardCount,
    `Expected ${expectedCardCount} fieldsets (one per fabric, BOM, and sewing card, excluding Section 4)`,
  );

  // Every fieldset must have reset classes only (never grid or p-4 directly on fieldset),
  // a full-width legend with spacing, and an inner grid div wrapping the fields.
  for (const [index, match] of fieldsets.entries()) {
    const fieldsetAttrs = match[1] ?? '';
    const fieldsetInner = match[2] ?? '';

    assert.match(fieldsetAttrs, /class="m-0 min-w-0 border-0 p-0"/, `Fieldset #${index} must use reset classes`);
    assert.doesNotMatch(fieldsetAttrs, /\bgrid\b/, `Fieldset #${index} must not apply CSS Grid directly`);
    assert.doesNotMatch(fieldsetAttrs, /\bp-4\b/, `Fieldset #${index} must not apply p-4 directly`);

    const legendMatch = fieldsetInner.match(/^<legend([^>]*)>([\s\S]*?)<\/legend><div([^>]*)>([\s\S]*?)<\/div>$/);
    assert.ok(legendMatch, `Fieldset #${index} must contain a <legend> followed by an inner grid <div>`);

    const legendAttrs = legendMatch[1] ?? '';
    const innerDivAttrs = legendMatch[3] ?? '';
    const innerDivContent = legendMatch[4] ?? '';

    assert.match(
      legendAttrs,
      /class="mb-3 block w-full p-0 font-semibold"/,
      `Legend #${index} must preserve visual spacing and full-width wrapping`,
    );
    assert.match(
      innerDivAttrs,
      /class="grid min-w-0 grid-cols-1 items-end gap-3 @md:grid-cols-2 /,
      `Inner div #${index} must carry responsive grid classes`,
    );
    assert.match(innerDivContent, /<input\b/, `Inner div #${index} must wrap the card's input fields`);
  }

  // Verify outer card wrapper keeps rounded-card bg-raised p-4 around each fieldset.
  const outerCardFieldsets = html.match(/<div class="min-w-0 rounded-card bg-raised p-4"><fieldset\b/g) ?? [];
  assert.equal(
    outerCardFieldsets.length,
    expectedCardCount,
    'Every fieldset must sit inside an outer rounded-card bg-raised p-4 wrapper div',
  );

  // Verify exact legend texts and responsive grid classes per section.
  const legends = fieldsets.map((match) => {
    const legendInner = match[2]?.match(/<legend[^>]*>([\s\S]*?)<\/legend>/)?.[1] ?? '';
    return extractTextContent(legendInner);
  });

  let cursor = 0;
  for (const mat of materials) {
    assert.equal(legends[cursor], `${mat.materialCode} · ${mat.materialName}`);
    assert.match(
      fieldsets[cursor]?.[2] ?? '',
      /@xl:grid-cols-\[minmax\(10rem,1fr\)_minmax\(0,1\.4fr\)_minmax\(10rem,1\.05fr\)\]/,
    );
    cursor += 1;
  }

  for (const bom of project.bomEntries) {
    assert.equal(legends[cursor], `${bom.partCode} · ${bom.componentName} (${bom.consumptionUnit})`);
    assert.match(fieldsets[cursor]?.[2] ?? '', /@xl:grid-cols-3/);
    cursor += 1;
  }

  for (const spec of project.constructionSpecs) {
    assert.equal(legends[cursor], `${spec.operationCode} · ${spec.areaOrSeam}`);
    assert.match(fieldsets[cursor]?.[2] ?? '', /@4xl:grid-cols-4/);
    cursor += 1;
  }

  // Section 4 (Master Carton & Factory Notes) has unique labels and stays outside fieldset.
  assert.match(html, /Master carton dimensions/);
  assert.match(html, /Pieces per master carton/);
  assert.match(html, /RUN APPAREL engineering &amp; pattern notes/);
  for (const match of fieldsets) {
    assert.doesNotMatch(match[2] ?? '', /Master carton dimensions/);
  }
});
