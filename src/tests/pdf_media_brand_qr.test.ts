import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, PDFName } from 'pdf-lib';
import QRCode from 'qrcode';
import { buildInitialCategoryStructures } from '../domain/categories';
import { FactoryEngineeringOverlaySchema } from '../domain/factoryOverlaySchemas';
import {
  captureConsistentExportSource,
  renderTechPackPdfDocument,
  verifyGeneratedPdfBuffer,
} from '../domain/pdfPublishingEngine';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas';
import { CURRENT_SCHEMA_VERSION, createUserTraceableString, TechPackProjectSchema } from '../domain/schemas';
import { must } from './testHelpers.ts';

const NOW = '2026-12-17T00:00:00.000Z';

async function makeTinyPng(text: string): Promise<Uint8Array> {
  const buf = await QRCode.toBuffer(text, { type: 'png', width: 64, margin: 1 });
  return new Uint8Array(buf);
}

test('Factory PDF embeds section raster images, Paper & Ink fonts, Staff Overlay specs, PO matrix, and Factory-Floor QR code', async () => {
  const s = buildInitialCategoryStructures('jackets_outerwear', 'usr_1', NOW, 'in');
  const cwId = 'cw_black';

  const project = TechPackProjectSchema.parse({
    id: 'prj_pdf_t14',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_1',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 2,
    revisionLabel: 'Rev 2.0',
    style: {
      styleCode: 'RUN-PDF-14',
      styleName: 'Alpine Shell Jacket',
      categoryId: 'jackets_outerwear',
      productSummary: '3-layer storm shell with insulated liner. الغسيل البارد',
      referenceImageAssetIds: ['ast_style_photo'],
    },
    organization: { folder: 'Outerwear' },
    baseMeasurementUnit: 'in',
    sizeSystem: s.sizeSystem,
    colorways: [
      {
        id: cwId,
        code: 'CW-01',
        name: 'Obsidian Black',
        pantoneOrColorRef: createUserTraceableString('19-4006 TCX', 'usr_1', NOW),
        hexPreview: '#1D1F1A',
        status: 'active',
        supportingAssetIds: ['ast_swatch_photo'],
        notes: '',
      },
    ],
    orderQuantities: {
      byColorwaySize: {
        [cwId]: { S: 40, M: 80, L: 60, XL: 20 },
      },
      targetTotalUnits: 200,
      notes: 'Pilot launch batch',
    },
    materials: s.materials.map((m, idx) =>
      idx === 0
        ? {
            ...m,
            compositionFibers: [{ fiberName: 'Recycled Nylon', percentage: 100 }],
            compositionMarkedComplete: true,
            supportingAssetIds: ['ast_fabric_photo'],
          }
        : m,
    ),
    pointsOfMeasure: s.pointsOfMeasure,
    bomEntries: s.bomEntries,
    constructionSpecs: s.constructionSpecs,
    decorationSpecs: [
      {
        id: 'dec_png',
        code: 'ART-01',
        name: 'Left Chest Reflective Mark',
        method: 'heat_transfer',
        placement: 'Left chest',
        dimensionsSpec: createUserTraceableString('3.5 x 1.5 in', 'usr_1', NOW),
        colorwayNote: 'Silver 3M',
        artworkAssetId: 'ast_art_png',
        supportingAssetIds: ['ast_art_png'],
        productionNotes: '',
      },
      {
        id: 'dec_ai',
        code: 'ART-02',
        name: 'Back Vector Crest',
        method: 'embroidery',
        placement: 'Centre back',
        dimensionsSpec: createUserTraceableString('8 x 8 in', 'usr_1', NOW),
        colorwayNote: 'Tonal black',
        artworkAssetId: 'ast_art_ai',
        supportingAssetIds: ['ast_art_ai'],
        productionNotes: '',
      },
    ],
    labelPackagingSpecs: [],
    drawings: s.drawings,
    customSections: [],
    createdAt: NOW,
    updatedAt: NOW,
    lastSavedByUserId: 'usr_1',
  });

  const snapshot = captureConsistentExportSource({
    project,
    revisions: [],
    submissions: [],
    sourceType: 'live_draft',
  });

  const config = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');

  const pngStyle = await makeTinyPng('STYLE_PHOTO');
  const pngFabric = await makeTinyPng('FABRIC_SWATCH');
  const pngArtwork = await makeTinyPng('ARTWORK_GRAPHIC');

  const overlay = FactoryEngineeringOverlaySchema.parse({
    materialOverrides: {
      [must(project.materials)[0].id]: { usableWidth: 152, widthUnit: 'cm' },
    },
    constructionOverrides: {
      [project.constructionSpecs[0].id]: { stitchTypeIsoCode: '514', seamAllowance: '1.0 cm' },
    },
    engineeringNotes: 'RUN JKT BLOCK V2 — seam tape 20mm',
  });

  const rendered = await renderTechPackPdfDocument(snapshot, config, 'Sora Takahashi (staff)', {
    embeddedAssets: {
      ast_style_photo: {
        assetId: 'ast_style_photo',
        fileName: 'front-ref.png',
        mimeType: 'image/png',
        bytes: pngStyle,
      },
      ast_fabric_photo: {
        assetId: 'ast_fabric_photo',
        fileName: 'ripstop-swatch.png',
        mimeType: 'image/png',
        bytes: pngFabric,
      },
      ast_art_png: { assetId: 'ast_art_png', fileName: 'chest-mark.png', mimeType: 'image/png', bytes: pngArtwork },
      ast_art_ai: {
        assetId: 'ast_art_ai',
        fileName: 'back-crest.ai',
        mimeType: 'application/postscript',
        bytes: new Uint8Array(Buffer.from('%!PS-Adobe-3.0')),
      },
    },
    factoryOverlay: overlay,
    verificationQrUrl: 'https://studio.wear-run.com/verify/prj_pdf_t14/rev/2',
  });

  const verify = await verifyGeneratedPdfBuffer(rendered.pdfBytes);
  assert.equal(verify.isValidPdf, true, `PDF verification failed: ${verify.errors.join('; ')}`);

  // Inspect parsed PDF Font / FontDescriptor and XObject Image entries (pdf-lib decompresses object streams)
  const loaded = await PDFDocument.load(rendered.pdfBytes);
  const embeddedFontNames: string[] = [];
  let imageXObjectCount = 0;
  for (const [, obj] of loaded.context.enumerateIndirectObjects()) {
    if ('dict' in obj && obj.dict && typeof (obj.dict as { get?: unknown }).get === 'function') {
      const dict = obj.dict as { get(k: PDFName): unknown };
      const subtype = dict.get(PDFName.of('Subtype'));
      if (subtype === PDFName.of('Image')) {
        imageXObjectCount += 1;
      }
      const baseFont = dict.get(PDFName.of('BaseFont'));
      if (baseFont) embeddedFontNames.push(String(baseFont));
      const fontName = dict.get(PDFName.of('FontName'));
      if (fontName) embeddedFontNames.push(String(fontName));
    } else if (typeof (obj as unknown as { get?: unknown }).get === 'function') {
      const dict = obj as unknown as { get(k: PDFName): unknown };
      const baseFont = dict.get(PDFName.of('BaseFont'));
      if (baseFont) embeddedFontNames.push(String(baseFont));
      const fontName = dict.get(PDFName.of('FontName'));
      if (fontName) embeddedFontNames.push(String(fontName));
    }
  }
  assert.ok(
    embeddedFontNames.some((n) => /Archivo/i.test(n)),
    `PDF must embed Paper & Ink Archivo font; found: ${embeddedFontNames.join(', ')}`,
  );
  assert.ok(
    embeddedFontNames.some((n) => /IBMPlexMono/i.test(n)),
    `PDF must embed Paper & Ink IBM Plex Mono font; found: ${embeddedFontNames.join(', ')}`,
  );
  assert.ok(
    embeddedFontNames.some((n) => /InstrumentSerif/i.test(n)),
    `PDF must embed Paper & Ink Instrument Serif font; found: ${embeddedFontNames.join(', ')}`,
  );
  assert.ok(
    imageXObjectCount >= 3,
    `Expected at least 3 embedded raster images (style, fabric swatch, artwork), found ${imageXObjectCount}`,
  );

  // Extract rendered PDF text to verify Staff Overlay, PO Matrix, and non-raster .ai callout
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdfJsDoc = await getDocument({ data: new Uint8Array(rendered.pdfBytes) }).promise;
  let allText = '';
  for (let p = 1; p <= pdfJsDoc.numPages; p += 1) {
    const page = await pdfJsDoc.getPage(p);
    const tc = await page.getTextContent();
    allText += `${tc.items.map((i) => ('str' in i ? i.str : '')).join(' ')}\n`;
  }
  assert.match(allText, /152/, 'Merged Staff Overlay cuttable width (152) must appear in Factory PDF');
  assert.match(allText, /RUN JKT BLOCK V2/, 'Merged Staff Overlay engineering note must appear in Factory PDF');
  assert.match(allText, /200/, 'PO Size-Run grand total (200) must appear in Factory PDF');
  assert.match(allText, /back-crest\.ai/, 'Non-raster .ai artwork must render a clean attachment callout');
  assert.match(allText, /SCAN TO VERIFY|LIVE REVISION/i, 'Factory-Floor QR verification stamp must appear on cover');
});
