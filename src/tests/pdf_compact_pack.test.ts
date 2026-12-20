import assert from 'node:assert/strict';
import test from 'node:test';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import {
  captureConsistentExportSource,
  renderTechPackPdfDocument,
  verifyGeneratedPdfBuffer,
} from '../domain/pdfPublishingEngine';
import { createDefaultPdfConfigurationForPreset, PDF_SECTION_CATALOG } from '../domain/pdfPublishingSchemas';

async function pageTexts(pdfBytes: Uint8Array): Promise<string[]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const job = getDocument({ data: Uint8Array.from(pdfBytes) });
  try {
    const document = await job.promise;
    const pages: string[] = [];
    for (let index = 1; index <= document.numPages; index++) {
      const { items } = await (await document.getPage(index)).getTextContent();
      pages.push(items.map((item) => ('str' in item ? item.str : '')).join(' '));
    }
    return pages;
  } finally {
    await job.destroy();
  }
}

const squash = (text: string) => text.replace(/\s+/g, '');

test('compact sample-room pack lists missing sections once, keeps every entry and uses fewer pages', async () => {
  // A fictional jacket with measurements and drawings but no sewing, labels, quality or artwork yet.
  const full = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const project = {
    ...full,
    constructionSpecs: [],
    labelPackagingSpecs: [],
    qualityRequirements: [],
    decorationSpecs: [],
    customSections: [],
  };
  const snapshot = captureConsistentExportSource({ project, revisions: [], submissions: [] });

  const compact = await renderTechPackPdfDocument(
    snapshot,
    createDefaultPdfConfigurationForPreset('compact_sample_room'),
  );
  const complete = await renderTechPackPdfDocument(
    snapshot,
    createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack'),
  );

  const report = await verifyGeneratedPdfBuffer(compact.pdfBytes);
  assert.equal(report.isValidPdf, true, `Compact PDF must pass structural QA: ${report.errors.join('; ')}`);
  assert.equal(report.pageCount, compact.pageCount);

  assert.ok(
    compact.pageCount < complete.pageCount,
    `Compact pack should be shorter (compact ${compact.pageCount}, full ${complete.pageCount} pages)`,
  );

  // Every section left out of the compact pack is named in the cover's outstanding list,
  // and the full pack still prints it.
  const gaps = compact.layoutModel.sectionEvaluations.filter((item) => item.listedInGapSummary);
  assert.ok(gaps.length > 0, 'The fictional pack should have at least one empty required section');
  const cover = compact.layoutModel.sections.find((section) => section.sectionId === 'cover');
  const outstanding = cover?.blocks.find(
    (block) => block.kind === 'warning_box' && block.title === 'Outstanding instructions',
  );
  assert.ok(outstanding?.kind === 'warning_box', 'The compact cover must show Outstanding instructions');
  const compactSectionIds = compact.layoutModel.sections.map((section) => section.sectionId);
  const completeSectionIds = complete.layoutModel.sections.map((section) => section.sectionId);
  for (const gap of gaps) {
    const title = PDF_SECTION_CATALOG.find((meta) => meta.id === gap.sectionId)?.title ?? gap.sectionId;
    assert.ok(
      outstanding.items.some((item) => item.startsWith(`${title}:`)),
      `Outstanding list must name ${title}`,
    );
    assert.ok(!compactSectionIds.includes(gap.sectionId), `${title} should not get its own page in the compact pack`);
    assert.ok(completeSectionIds.includes(gap.sectionId), `${title} should still print in the full pack`);
  }
  assert.equal(new Set(outstanding.items).size, outstanding.items.length, 'Each outstanding item appears once');
  assert.ok(
    !outstanding.items.some((item) => item.startsWith('No Seam or Stitch Construction Specifications')),
    'Missing construction is named once, by the gap list',
  );

  // Every section with content is still printed, and no entered measurement code is lost.
  const printedInFull = completeSectionIds.filter((id) => !gaps.some((gap) => gap.sectionId === id));
  assert.deepEqual(compactSectionIds, printedInFull);
  const compactText = squash((await pageTexts(compact.pdfBytes)).join(' '));
  for (const pom of project.pointsOfMeasure) {
    assert.ok(compactText.includes(squash(pom.pomCode)), `Measurement ${pom.pomCode} must appear in the compact pack`);
  }

  // The full pack keeps its own readiness box and never shows the compact list.
  const completeCover = complete.layoutModel.sections.find((section) => section.sectionId === 'cover');
  assert.ok(
    !completeCover?.blocks.some((block) => block.kind === 'warning_box' && block.title === 'Outstanding instructions'),
  );
});
