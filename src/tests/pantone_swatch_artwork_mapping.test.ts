import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {
  buildArtworkColorwayInkRows,
  formatApplicableColorwaysSummary,
  formatColorwayInkBreakdownInline,
  resolveInksForColorway,
} from '../domain/artworkFormatting';
import { buildInitialCategoryStructures } from '../domain/categories';
import { buildTechPackExcelWorkbook } from '../domain/excelExportEngine';
import { inspectColorwayDependencies, removeColorwayWithSafeguard } from '../domain/manufacturingEngine';
import {
  findPantoneSwatchByRef,
  hexToRgbLabel,
  inferColorStandardSystem,
  loadPantoneCatalog,
  searchPantoneSwatches,
  validateColorReferenceSyntax,
} from '../domain/pantoneCatalog';
import { buildTypedDocumentLayoutModel, captureConsistentExportSource } from '../domain/pdfPublishingEngine';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas';
import {
  CURRENT_SCHEMA_VERSION,
  createUserTraceableString,
  type TechPackProject,
  TechPackProjectSchema,
  updateColorwayReference,
} from '../domain/schemas';
import { applyColourSwatchSelection, updateColorwayComponentShade } from '../ui/editor/materials/materialChanges';
import { must } from './testHelpers.ts';

const NOW = '2026-12-20T09:00:00.000Z';

function buildTestProject(): TechPackProject {
  const s = buildInitialCategoryStructures('jackets_outerwear', 'usr_1', NOW, 'cm');
  return TechPackProjectSchema.parse({
    id: 'prj_pantone_art_1',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_1',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 1,
    style: {
      styleCode: 'AW26-JKT-09',
      styleName: 'Obsidian Tech Jacket',
      categoryId: 'jackets_outerwear',
      productSummary: 'Testing Pantone swatch picker, colorway matrix, and artwork colorway ink mapping.',
    },
    organization: { folder: 'Outerwear' },
    baseMeasurementUnit: 'cm',
    sizeSystem: s.sizeSystem,
    colorways: [
      {
        id: 'cw_obsidian',
        code: 'CW-01',
        name: 'Obsidian Black',
        pantoneOrColorRef: createUserTraceableString('19-4006 TCX', 'usr_1', NOW),
        colorStandardSystem: 'pantone_tcx',
        hexPreview: '#1E1D1B',
        physicalSwatchApproved: true,
        verificationStatus: 'verified',
        status: 'active',
        notes: '',
      },
      {
        id: 'cw_stone',
        code: 'CW-02',
        name: 'Warm Stone',
        pantoneOrColorRef: createUserTraceableString('13-1006 TCX', 'usr_1', NOW),
        colorStandardSystem: 'pantone_tcx',
        hexPreview: '#C7BFB3',
        status: 'active',
        notes: '',
      },
    ],
    materials: s.materials,
    pointsOfMeasure: s.pointsOfMeasure,
    bomEntries: s.bomEntries,
    constructionSpecs: s.constructionSpecs,
    decorationSpecs: [
      {
        id: 'dec_logo',
        code: 'ART-01',
        name: 'Left Chest Logo',
        method: 'screen_print',
        placement: 'Left chest, 18 cm below HPS',
        dimensionsSpec: createUserTraceableString('8 x 3 cm', 'usr_1', NOW),
        isPositionManufacturingApproved: true,
        artworkColors: ['11-0601 TCX Bright White'],
        applicableColorwayIds: ['cw_obsidian', 'cw_stone'],
        applicableSizeCodes: ['S', 'M', 'L'],
        colorwayInkMappings: [
          {
            colorwayId: 'cw_obsidian',
            inkColors: ['11-0601 TCX Bright White'],
            note: 'High-density matte white with 2x underbase',
          },
          {
            colorwayId: 'cw_stone',
            inkColors: ['19-4006 TCX Caviar'],
            note: 'Matte black water-based ink',
          },
        ],
        colorwayNote: 'Match matte finish across colourways',
        productionNotes: 'Cure at 160C for 90s',
      },
    ],
    drawings: s.drawings,
    createdAt: NOW,
    updatedAt: NOW,
    lastSavedByUserId: 'usr_1',
  });
}

test('offline Pantone catalog loads TCX, TPX, and C swatches and supports code/name search and ref matching', async () => {
  const catalog = await loadPantoneCatalog();
  assert.ok(catalog.length >= 100, `Expected curated catalog of >= 100 swatches, got ${catalog.length}`);

  assert.ok(catalog.some((s) => s.system === 'pantone_tcx'));
  assert.ok(catalog.some((s) => s.system === 'pantone_tpx'));
  assert.ok(catalog.some((s) => s.system === 'pantone_c'));

  const caviarMatches = searchPantoneSwatches(catalog, '19-4006');
  assert.ok(caviarMatches.some((s) => s.code === '19-4006 TCX' && s.name === 'Caviar' && s.hex === '#1E1D1B'));
  assert.ok(caviarMatches.some((s) => s.code === '19-4006 TPX'));

  const byName = searchPantoneSwatches(catalog, 'Bright White');
  assert.ok(byName.some((s) => s.code === '11-0601 TCX' && s.hex === '#F4F5F0'));

  const coated = searchPantoneSwatches(catalog, '289 C', { system: 'pantone_c' });
  assert.equal(coated[0]?.code, '289 C');

  assert.equal(findPantoneSwatchByRef(catalog, 'DTM — 19-4006 TCX')?.hex, '#1E1D1B');
  assert.equal(findPantoneSwatchByRef(catalog, '13-1006 TCX Warm Sand')?.hex, '#C7BFB3');
  assert.equal(findPantoneSwatchByRef(catalog, 'Cool Gray 11 C')?.code, 'Cool Gray 11 C');
  assert.equal(hexToRgbLabel('#1E1D1B'), '#1E1D1B · RGB(30,29,27)');
});

test('validateColorReferenceSyntax shows non-blocking hints for malformed Pantone/RAL and allows custom lab-dip codes', () => {
  assert.equal(validateColorReferenceSyntax('19-4006 TCX').valid, true);
  assert.equal(validateColorReferenceSyntax('19-4006 TPX').valid, true);
  assert.equal(validateColorReferenceSyntax('289 C').valid, true);
  assert.equal(validateColorReferenceSyntax('RAL 9005').valid, true);
  assert.equal(validateColorReferenceSyntax('Supplier Lab-Dip #LD-884').valid, true);
  assert.equal(validateColorReferenceSyntax('Archroma 4210-B', 'archroma').valid, true);
  assert.equal(validateColorReferenceSyntax('CSI 00412', 'csi').valid, true);
  assert.equal(validateColorReferenceSyntax('Customer Swatch #7', 'customer_physical_swatch').valid, true);

  const malformedTcx = validateColorReferenceSyntax('19-400 TCX');
  assert.equal(malformedTcx.valid, false);
  assert.match(malformedTcx.hint ?? '', /19-4006 TCX/);

  const malformedNoSuffix = validateColorReferenceSyntax('19-4006');
  assert.equal(malformedNoSuffix.valid, false);
  assert.match(malformedNoSuffix.hint ?? '', /19-4006 TCX/);

  const malformedRal = validateColorReferenceSyntax('RAL 90');
  assert.equal(malformedRal.valid, false);
  assert.match(malformedRal.hint ?? '', /RAL 9005/);

  assert.equal(inferColorStandardSystem('19-4006 TCX'), 'pantone_tcx');
  assert.equal(inferColorStandardSystem('19-4006 TPX'), 'pantone_tpx');
  assert.equal(inferColorStandardSystem('289 C'), 'pantone_c');
  assert.equal(inferColorStandardSystem('RAL 9005'), 'ral');
});

test('applyColourSwatchSelection sets pantoneOrColorRef, colorStandardSystem, and hexPreview atomically while resetting lab-dip approval', () => {
  const project = buildTestProject();
  const updated = applyColourSwatchSelection(
    project,
    'cw_obsidian',
    {
      reference: '18-0422 TCX',
      colorStandardSystem: 'pantone_tcx',
      hexPreview: '#3D4A35',
    },
    'usr_1',
    NOW,
  );
  const cw = must(updated.colorways.find((c) => c.id === 'cw_obsidian'));
  assert.equal(cw.pantoneOrColorRef.value, '18-0422 TCX');
  assert.equal(cw.colorStandardSystem, 'pantone_tcx');
  assert.equal(cw.hexPreview, '#3D4A35');
  assert.equal(cw.physicalSwatchApproved, false, 'Reference change must reset physicalSwatchApproved');
  assert.equal(cw.verificationStatus, 'unverified', 'Reference change must reset verificationStatus');

  // Legacy 2-argument call to updateColorwayReference still detects Pantone C
  const coatedCw = updateColorwayReference(cw, createUserTraceableString('289 C', 'usr_1', NOW));
  assert.equal(coatedCw.colorStandardSystem, 'pantone_c');
  assert.equal(coatedCw.physicalSwatchApproved, false);
});

test('ColorwayMatrix shade updates synchronize materialColorMappings, trimColorMappings, and bomEntry.colorwayMappings', () => {
  let project = buildTestProject();
  const shell = must(project.materials?.[0]);
  project = updateColorwayComponentShade(project, 'cw_obsidian', shell.id, '19-4006 TCX Caviar', 'usr_1', NOW);

  const cw = must(project.colorways.find((c) => c.id === 'cw_obsidian'));
  assert.equal(cw.materialColorMappings?.[shell.materialCode], '19-4006 TCX Caviar');
  const syncedBom = must(
    project.bomEntries.find((b) => b.materialId === shell.id || b.partCode === shell.materialCode),
  );
  assert.equal(syncedBom.colorwayMappings.cw_obsidian, '19-4006 TCX Caviar');
});

test('artwork colorway ink overrides resolve per colorway and prune cleanly when a colorway is deleted', () => {
  const project = buildTestProject();
  const art = must(project.decorationSpecs[0]);

  const obsidianInks = resolveInksForColorway(art, 'cw_obsidian');
  assert.deepEqual(obsidianInks.inkColors, ['11-0601 TCX Bright White']);
  assert.equal(obsidianInks.isOverride, true);

  const stoneInks = resolveInksForColorway(art, 'cw_stone');
  assert.deepEqual(stoneInks.inkColors, ['19-4006 TCX Caviar']);

  assert.equal(formatApplicableColorwaysSummary(art, project.colorways), 'CW-01 (Obsidian Black), CW-02 (Warm Stone)');
  assert.match(
    formatColorwayInkBreakdownInline(art, project.colorways),
    /CW-01 \(Obsidian Black\): 11-0601 TCX Bright White/,
  );
  assert.equal(buildArtworkColorwayInkRows(project.decorationSpecs, project.colorways).length, 2);

  const deps = inspectColorwayDependencies(project, 'cw_stone');
  assert.ok(deps.dependentDecorationIds.includes('dec_logo'));

  const removed = removeColorwayWithSafeguard(project, 'cw_stone', {
    explicitResolution: 'detach_dependent_references',
    nowIso: NOW,
  });
  assert.equal(removed.ok, true);
  if (removed.ok) {
    const nextArt = must(removed.project.decorationSpecs[0]);
    assert.deepEqual(nextArt.applicableColorwayIds, ['cw_obsidian']);
    assert.equal(
      nextArt.colorwayInkMappings?.some((m) => m.colorwayId === 'cw_stone'),
      false,
    );
  }
});

test('PDF and Excel factory exports include artwork ink colors, applicable colorways/sizes, and colorway ink breakdown', async () => {
  const project = buildTestProject();

  // Excel verification
  const xlsxBytes = await buildTechPackExcelWorkbook(project);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(xlsxBytes) as unknown as ArrayBuffer);
  const ws = must(wb.getWorksheet('Artwork, Labels & Sewing'));

  const sheetText: string[] = [];
  ws.eachRow((row) => {
    sheetText.push(row.values ? Object.values(row.values).map(String).join(' | ') : '');
  });
  const joined = sheetText.join('\n');

  assert.match(joined, /11-0601 TCX Bright White/, 'Excel artwork sheet should include ink colors');
  assert.match(
    joined,
    /CW-01 \(Obsidian Black\), CW-02 \(Warm Stone\)/,
    'Excel artwork sheet should include applicable colorways',
  );
  assert.match(joined, /S, M, L/, 'Excel artwork sheet should include applicable sizes');
  assert.match(joined, /Artwork Colourway Ink Breakdown/, 'Excel artwork sheet should include breakdown table');
  assert.match(joined, /19-4006 TCX Caviar/, 'Excel breakdown table should include per-colorway override ink');

  // PDF layout model verification
  const snapshot = captureConsistentExportSource({
    project,
    revisions: [],
    submissions: [],
    sourceType: 'live_draft',
  });
  const config = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
  const layout = buildTypedDocumentLayoutModel(snapshot, config, 'Designer');
  const artworkSection = must(layout.sections.find((sec) => sec.sectionId === 'artwork'));
  const serializedBlocks = JSON.stringify(artworkSection.blocks);

  assert.match(serializedBlocks, /11-0601 TCX Bright White/, 'PDF artwork section should include ink colors');
  assert.match(
    serializedBlocks,
    /CW-01 \(Obsidian Black\), CW-02 \(Warm Stone\)/,
    'PDF artwork section should include applicable colorways',
  );
  assert.match(serializedBlocks, /Sizes: S, M, L/, 'PDF artwork section should include applicable sizes');
  assert.match(
    serializedBlocks,
    /Artwork Colourway Ink Breakdown/,
    'PDF artwork section should include colorway ink breakdown table',
  );
  assert.match(serializedBlocks, /19-4006 TCX Caviar/, 'PDF breakdown table should include per-colorway override ink');
});
