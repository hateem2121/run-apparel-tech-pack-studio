import { PDFDocument, type PDFFont, type PDFImage, type PDFPage, rgb } from 'pdf-lib';
import { PRODUCT_CATEGORY_CATALOG } from './categories';
import { mergeFactoryOverlayIntoProject } from './factoryOverlayEngine';
import type { FactoryEngineeringOverlay } from './factoryOverlaySchemas';
import { summarizeOrderQuantities } from './orderQuantities';
import { drawPdfText, embedPdfBodyFont, installPdfLanguageFonts, measurePdfText, preparePdfText } from './pdfText';
import type { TechnicalDrawingDoc, TechPackProject } from './schemas';

export type LineSheetLayout = 'grid' | 'list';

export interface LineSheetThumbnailAsset {
  bytes: Uint8Array;
  mimeType: string;
}

export interface LineSheetStyleItem {
  project: TechPackProject;
  factoryOverlay?: FactoryEngineeringOverlay | null;
  showSupplierNames: boolean;
  thumbnail?: LineSheetThumbnailAsset | null;
}

export interface LineSheetPdfOptions {
  layout?: LineSheetLayout;
  title?: string;
}

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN_X = 32;
const MARGIN_TOP = 32;
const MARGIN_BOTTOM = 36;

// Paper & Ink palette
const COL_PAPER = rgb(0.98, 0.976, 0.965); // #FAF9F6
const COL_SURFACE = rgb(0.953, 0.945, 0.925); // #F3F1EC
const COL_INK = rgb(0.114, 0.122, 0.102); // #1D1F1A
const COL_MUTED = rgb(0.353, 0.369, 0.329); // #5A5E54
const COL_LINE = rgb(0.867, 0.859, 0.827); // #DDDBD3
const COL_LIME = rgb(0.804, 0.953, 0.271); // #CDF345
const COL_WHITE = rgb(1, 1, 1);

const LIFECYCLE_LABELS: Record<string, string> = {
  draft: 'Draft',
  in_progress: 'In progress',
  submitted: 'Submitted',
  reviewed: 'Reviewed',
  archived: 'Archived',
};

function parseHexColor(hex: string | null | undefined): { r: number; g: number; b: number } | null {
  if (!hex) return null;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return { r, g, b };
}

function truncateToWidth(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const clean = preparePdfText(text);
  if (!clean) return '';
  if (measurePdfText(font, clean, size) <= maxWidth) return clean;
  const ellipsis = '...';
  let lo = 0;
  let hi = clean.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = clean.slice(0, mid).trimEnd() + ellipsis;
    if (measurePdfText(font, candidate, size) <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? clean.slice(0, lo).trimEnd() + ellipsis : ellipsis;
}

function wrapTextLines(text: string, font: PDFFont, size: number, maxWidth: number, maxLines: number): string[] {
  const clean = preparePdfText(text);
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (measurePdfText(font, next, size) <= maxWidth) {
      current = next;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(truncateToWidth(current, font, size, maxWidth));
  } else if (lines.length === maxLines && words.length > 0) {
    lines[maxLines - 1] = truncateToWidth(lines[maxLines - 1], font, size, maxWidth);
  }
  return lines;
}

function summarizeStyle(item: LineSheetStyleItem) {
  const project = mergeFactoryOverlayIntoProject(item.project, item.factoryOverlay);
  const activeSizes = project.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const baseSizeCode = project.sizeSystem.sizes.find((s) => s.isBaseSize)?.code ?? activeSizes[0]?.code ?? '';
  const sizeRange =
    activeSizes.length === 0
      ? 'Not set'
      : activeSizes.length === 1
        ? activeSizes[0].code
        : `${activeSizes[0].code} - ${activeSizes[activeSizes.length - 1].code} (${activeSizes.length} sizes${baseSizeCode ? `, Base ${baseSizeCode}` : ''})`;

  const categoryLabel =
    project.style.categoryId === 'custom_category' && project.style.customCategoryName
      ? project.style.customCategoryName
      : (PRODUCT_CATEGORY_CATALOG[project.style.categoryId]?.label ?? project.style.categoryId);

  const mainFabric = (project.materials ?? []).find((m) => m.materialClass !== 'trim');
  const fibreMix = (mainFabric?.compositionFibers ?? []).map((f) => `${f.percentage}% ${f.fiberName}`).join(' / ');
  const fabricWeight =
    mainFabric?.weightSpec?.value !== null && mainFabric?.weightSpec?.value !== undefined
      ? `${mainFabric.weightSpec.value} ${mainFabric.weightUnit === 'oz_yd2' ? 'oz/yd2' : 'GSM'}`
      : '';
  const mainFabricParts = mainFabric
    ? [
        mainFabric.materialName,
        fibreMix,
        fabricWeight,
        item.showSupplierNames && mainFabric.supplierRef ? mainFabric.supplierRef : '',
      ].filter(Boolean)
    : [];
  const mainFabricText = mainFabricParts.length > 0 ? mainFabricParts.join(' · ') : 'Not specified';

  const statusLabel = LIFECYCLE_LABELS[project.lifecycleState] ?? project.lifecycleState.replace(/_/g, ' ');
  const poSummary = summarizeOrderQuantities(project);
  const primaryDrawing: TechnicalDrawingDoc | undefined =
    project.drawings.find((d) => d.viewType === 'front') ?? project.drawings[0];

  return {
    project,
    categoryLabel,
    season: project.style.seasonOrCollection || project.organization.folder || 'General',
    sizeRange,
    mainFabricText,
    statusLabel,
    poTotal: poSummary.grandTotal,
    primaryDrawing,
  };
}

async function embedThumbnailImage(
  pdfDoc: PDFDocument,
  thumbnail: LineSheetThumbnailAsset | null | undefined,
): Promise<PDFImage | null> {
  if (!thumbnail || thumbnail.bytes.byteLength === 0) return null;
  const mime = thumbnail.mimeType.toLowerCase();
  try {
    if (mime.includes('png')) {
      return await pdfDoc.embedPng(thumbnail.bytes);
    }
    if (mime.includes('jpeg') || mime.includes('jpg')) {
      return await pdfDoc.embedJpg(thumbnail.bytes);
    }
  } catch {
    return null;
  }
  return null;
}

function drawVectorThumbnail(
  page: PDFPage,
  drawing: TechnicalDrawingDoc,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): boolean {
  const objects = (drawing.vectorObjects ?? []).filter((o) => o.visible !== false);
  if (objects.length === 0) return false;
  const cw = Math.max(1, drawing.artboard?.width || 1000);
  const ch = Math.max(1, drawing.artboard?.height || 620);
  const pad = 8;
  const availW = Math.max(10, boxW - pad * 2);
  const availH = Math.max(10, boxH - pad * 2);
  const scale = Math.min(availW / cw, availH / ch);
  const drawW = cw * scale;
  const drawH = ch * scale;
  const originX = boxX + (boxW - drawW) / 2;
  const originBottomY = boxY + (boxH - drawH) / 2;
  const originTopY = originBottomY + drawH;

  const mapX = (x: number) => originX + x * scale;
  const mapY = (y: number) => originTopY - y * scale;

  let drawn = 0;
  for (const obj of objects) {
    const strokeRgb = parseHexColor(obj.strokeColor) ?? { r: 0.114, g: 0.122, b: 0.102 };
    const fillRgb =
      obj.fillColor && obj.fillColor !== 'none' && obj.fillColor !== 'transparent'
        ? parseHexColor(obj.fillColor)
        : null;
    const strokeW = Math.max(0.5, Math.min(1.6, (obj.strokeWidth ?? 1.5) * scale * 1.4));

    if (obj.svgPathD) {
      try {
        page.drawSvgPath(obj.svgPathD, {
          x: originX,
          y: originTopY,
          scale,
          borderColor: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
          borderWidth: strokeW,
          color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
        });
        drawn += 1;
      } catch {
        // Ignore unsupported SVG commands
      }
    } else if (obj.kind === 'line' && obj.x2 !== undefined && obj.y2 !== undefined) {
      page.drawLine({
        start: { x: mapX(obj.x), y: mapY(obj.y) },
        end: { x: mapX(obj.x2), y: mapY(obj.y2) },
        color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
        thickness: strokeW,
      });
      drawn += 1;
    } else if (obj.kind === 'rect' && obj.width && obj.height) {
      page.drawRectangle({
        x: mapX(obj.x),
        y: mapY(obj.y + obj.height),
        width: obj.width * scale,
        height: obj.height * scale,
        borderColor: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
        borderWidth: strokeW,
        color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
      });
      drawn += 1;
    } else if (obj.points && obj.points.length >= 2) {
      for (let i = 1; i < obj.points.length; i++) {
        page.drawLine({
          start: { x: mapX(obj.points[i - 1].x), y: mapY(obj.points[i - 1].y) },
          end: { x: mapX(obj.points[i].x), y: mapY(obj.points[i].y) },
          color: rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b),
          thickness: strokeW,
        });
      }
      drawn += 1;
    }
  }
  return drawn > 0;
}

function drawThumbnailFrame(
  page: PDFPage,
  embeddedImage: PDFImage | null,
  drawing: TechnicalDrawingDoc | undefined,
  categoryLabel: string,
  styleCode: string,
  fonts: { regular: PDFFont; bold: PDFFont; mono: PDFFont },
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): void {
  page.drawRectangle({
    x: boxX,
    y: boxY,
    width: boxW,
    height: boxH,
    color: COL_PAPER,
    borderColor: COL_LINE,
    borderWidth: 0.75,
  });

  if (embeddedImage) {
    const pad = 6;
    const availW = Math.max(8, boxW - pad * 2);
    const availH = Math.max(8, boxH - pad * 2);
    const scale = Math.min(availW / embeddedImage.width, availH / embeddedImage.height);
    const w = embeddedImage.width * scale;
    const h = embeddedImage.height * scale;
    page.drawImage(embeddedImage, {
      x: boxX + (boxW - w) / 2,
      y: boxY + (boxH - h) / 2,
      width: w,
      height: h,
    });
    return;
  }

  if (drawing && drawVectorThumbnail(page, drawing, boxX, boxY, boxW, boxH)) {
    return;
  }

  // Clean fallback placeholder
  const codeText = truncateToWidth(styleCode, fonts.mono, 9, boxW - 16);
  const catText = truncateToWidth(categoryLabel, fonts.regular, 8, boxW - 16);
  const codeW = measurePdfText(fonts.mono, codeText, 9);
  const catW = measurePdfText(fonts.regular, catText, 8);
  drawPdfText(page, codeText, {
    x: boxX + (boxW - codeW) / 2,
    y: boxY + boxH / 2 + 2,
    size: 9,
    font: fonts.mono,
    color: COL_INK,
  });
  drawPdfText(page, catText, {
    x: boxX + (boxW - catW) / 2,
    y: boxY + boxH / 2 - 11,
    size: 8,
    font: fonts.regular,
    color: COL_MUTED,
  });
}

function drawColourwaySwatches(
  page: PDFPage,
  colorways: TechPackProject['colorways'],
  font: PDFFont,
  x: number,
  y: number,
  maxWidth: number,
): void {
  if (colorways.length === 0) {
    drawPdfText(page, 'No colourways', { x, y, size: 7.5, font, color: COL_MUTED });
    return;
  }
  let cursorX = x;
  const maxShown = 4;
  const shown = colorways.slice(0, maxShown);
  for (const cw of shown) {
    const label = truncateToWidth(cw.name || cw.code, font, 7.5, 62);
    const labelW = measurePdfText(font, label, 7.5);
    const itemW = 10 + labelW + 8;
    if (cursorX + itemW > x + maxWidth && cursorX > x) break;

    const swatchRgb = parseHexColor(cw.hexPreview) ?? { r: 0.72, g: 0.72, b: 0.7 };
    page.drawCircle({
      x: cursorX + 3.5,
      y: y + 2.5,
      size: 3.5,
      color: rgb(swatchRgb.r, swatchRgb.g, swatchRgb.b),
      borderColor: COL_INK,
      borderWidth: 0.4,
    });
    drawPdfText(page, label, {
      x: cursorX + 10,
      y,
      size: 7.5,
      font,
      color: COL_INK,
    });
    cursorX += itemW;
  }
  if (colorways.length > maxShown) {
    const more = `+${colorways.length - maxShown}`;
    if (cursorX + 20 <= x + maxWidth) {
      drawPdfText(page, more, { x: cursorX, y, size: 7.5, font, color: COL_MUTED });
    }
  }
}

function drawPageHeaderAndFooter(
  page: PDFPage,
  title: string,
  layout: LineSheetLayout,
  styleCount: number,
  dateStr: string,
  pageNumber: number,
  totalPages: number,
  fonts: { regular: PDFFont; bold: PDFFont; mono: PDFFont },
): number {
  // Paper background
  page.drawRectangle({
    x: 0,
    y: 0,
    width: A4_WIDTH,
    height: A4_HEIGHT,
    color: COL_PAPER,
  });

  // Top header bar
  const headerH = 44;
  const headerY = A4_HEIGHT - MARGIN_TOP - headerH;
  page.drawRectangle({
    x: MARGIN_X,
    y: headerY,
    width: A4_WIDTH - MARGIN_X * 2,
    height: headerH,
    color: COL_INK,
  });
  // Lime accent strip
  page.drawRectangle({
    x: MARGIN_X,
    y: headerY,
    width: 5,
    height: headerH,
    color: COL_LIME,
  });

  drawPdfText(page, truncateToWidth(title, fonts.bold, 14, A4_WIDTH - MARGIN_X * 2 - 190), {
    x: MARGIN_X + 14,
    y: headerY + 22,
    size: 14,
    font: fonts.bold,
    color: COL_PAPER,
  });
  drawPdfText(page, `RUN APPAREL LINE SHEET · ${layout === 'grid' ? 'COMPACT GRID' : 'DETAILED LIST'}`, {
    x: MARGIN_X + 14,
    y: headerY + 9,
    size: 7.5,
    font: fonts.mono,
    color: COL_LIME,
  });

  const metaRight = `${styleCount} ${styleCount === 1 ? 'style' : 'styles'} · ${dateStr}`;
  const metaW = measurePdfText(fonts.mono, metaRight, 8);
  drawPdfText(page, metaRight, {
    x: A4_WIDTH - MARGIN_X - 12 - metaW,
    y: headerY + 18,
    size: 8,
    font: fonts.mono,
    color: COL_PAPER,
  });

  // Footer
  page.drawLine({
    start: { x: MARGIN_X, y: MARGIN_BOTTOM - 8 },
    end: { x: A4_WIDTH - MARGIN_X, y: MARGIN_BOTTOM - 8 },
    color: COL_LINE,
    thickness: 0.75,
  });
  drawPdfText(page, 'RUN APPAREL Tech Pack Studio — Visual Line Sheet', {
    x: MARGIN_X,
    y: MARGIN_BOTTOM - 20,
    size: 7.5,
    font: fonts.regular,
    color: COL_MUTED,
  });
  const pageLabel = `Page ${pageNumber} of ${totalPages}`;
  const pageLabelW = measurePdfText(fonts.mono, pageLabel, 7.5);
  drawPdfText(page, pageLabel, {
    x: A4_WIDTH - MARGIN_X - pageLabelW,
    y: MARGIN_BOTTOM - 20,
    size: 7.5,
    font: fonts.mono,
    color: COL_MUTED,
  });

  return headerY - 14;
}

/**
 * Generates a formatted multi-style visual Line Sheet PDF using `pdf-lib`.
 * Supports `grid` (2x3 cards/page) and `list` (4 detailed rows/page) layouts.
 */
export async function buildLineSheetPdf(
  items: LineSheetStyleItem[],
  options: LineSheetPdfOptions = {},
): Promise<Uint8Array> {
  const layout: LineSheetLayout = options.layout === 'list' ? 'list' : 'grid';
  const title = (options.title ?? '').trim() || 'Seasonal Line Sheet';
  const dateStr = new Date().toISOString().slice(0, 10);

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(title);
  pdfDoc.setAuthor('RUN APPAREL Tech Pack Studio');
  pdfDoc.setProducer('RUN APPAREL Tech Pack Studio (pdf-lib)');
  pdfDoc.setCreationDate(new Date());

  const fontRegular = await embedPdfBodyFont(pdfDoc, 'Archivo-Regular');
  const fontBold = await embedPdfBodyFont(pdfDoc, 'Archivo-Bold');
  const fontMono = await embedPdfBodyFont(pdfDoc, 'IBMPlexMono-Regular');
  const fonts = { regular: fontRegular, bold: fontBold, mono: fontMono };

  const summaries = items.map((item) => ({
    item,
    summary: summarizeStyle(item),
  }));

  await installPdfLanguageFonts(
    pdfDoc,
    [fontRegular, fontBold, fontMono],
    [
      title,
      ...summaries.map((s) => ({
        code: s.summary.project.style.styleCode,
        name: s.summary.project.style.styleName,
        cat: s.summary.categoryLabel,
        season: s.summary.season,
        fabric: s.summary.mainFabricText,
        colors: s.summary.project.colorways.map((c) => c.name || c.code),
        sizes: s.summary.sizeRange,
        status: s.summary.statusLabel,
        summary: s.summary.project.style.productSummary,
      })),
    ],
  );

  const embeddedThumbnails = await Promise.all(summaries.map((s) => embedThumbnailImage(pdfDoc, s.item.thumbnail)));

  const itemsPerPage = layout === 'grid' ? 6 : 4;
  const totalPages = Math.max(1, Math.ceil(summaries.length / itemsPerPage));
  const contentW = A4_WIDTH - MARGIN_X * 2;

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const page = pdfDoc.addPage([A4_WIDTH, A4_HEIGHT]);
    const contentTopY = drawPageHeaderAndFooter(
      page,
      title,
      layout,
      summaries.length,
      dateStr,
      pageIdx + 1,
      totalPages,
      fonts,
    );
    const contentBottomY = MARGIN_BOTTOM + 4;
    const availH = contentTopY - contentBottomY;
    const pageSlice = summaries.slice(pageIdx * itemsPerPage, (pageIdx + 1) * itemsPerPage);

    if (layout === 'grid') {
      const cols = 2;
      const rows = 3;
      const gapX = 14;
      const gapY = 12;
      const cardW = (contentW - gapX) / cols;
      const cardH = (availH - gapY * (rows - 1)) / rows;

      pageSlice.forEach((entry, idx) => {
        const globalIdx = pageIdx * itemsPerPage + idx;
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = MARGIN_X + col * (cardW + gapX);
        const y = contentTopY - (row + 1) * cardH - row * gapY;

        // Card container
        page.drawRectangle({
          x,
          y,
          width: cardW,
          height: cardH,
          color: COL_WHITE,
          borderColor: COL_LINE,
          borderWidth: 0.75,
        });

        const pad = 10;
        const thumbH = Math.round(cardH * 0.48);
        const thumbY = y + cardH - pad - thumbH;
        drawThumbnailFrame(
          page,
          embeddedThumbnails[globalIdx],
          entry.summary.primaryDrawing,
          entry.summary.categoryLabel,
          entry.summary.project.style.styleCode,
          fonts,
          x + pad,
          thumbY,
          cardW - pad * 2,
          thumbH,
        );

        // Status pill top-right inside thumbnail
        const statusW = measurePdfText(fonts.mono, entry.summary.statusLabel, 6.5) + 10;
        page.drawRectangle({
          x: x + cardW - pad - statusW - 4,
          y: thumbY + thumbH - 16,
          width: statusW,
          height: 12,
          color: COL_SURFACE,
          borderColor: COL_LINE,
          borderWidth: 0.5,
        });
        drawPdfText(page, entry.summary.statusLabel, {
          x: x + cardW - pad - statusW + 1,
          y: thumbY + thumbH - 12.5,
          size: 6.5,
          font: fonts.mono,
          color: COL_INK,
        });

        // Metadata block
        const innerW = cardW - pad * 2;
        let textY = thumbY - 13;
        drawPdfText(page, truncateToWidth(entry.summary.project.style.styleCode, fonts.mono, 8, innerW * 0.55), {
          x: x + pad,
          y: textY,
          size: 8,
          font: fonts.mono,
          color: COL_MUTED,
        });
        const seasonStr = truncateToWidth(entry.summary.season, fonts.regular, 7.5, innerW * 0.42);
        const seasonW = measurePdfText(fonts.regular, seasonStr, 7.5);
        drawPdfText(page, seasonStr, {
          x: x + cardW - pad - seasonW,
          y: textY,
          size: 7.5,
          font: fonts.regular,
          color: COL_MUTED,
        });

        textY -= 13;
        drawPdfText(page, truncateToWidth(entry.summary.project.style.styleName, fonts.bold, 10, innerW), {
          x: x + pad,
          y: textY,
          size: 10,
          font: fonts.bold,
          color: COL_INK,
        });

        textY -= 11;
        drawPdfText(page, truncateToWidth(entry.summary.categoryLabel, fonts.regular, 8, innerW), {
          x: x + pad,
          y: textY,
          size: 8,
          font: fonts.regular,
          color: COL_MUTED,
        });

        textY -= 13;
        drawColourwaySwatches(page, entry.summary.project.colorways, fonts.regular, x + pad, textY, innerW);

        textY -= 12;
        drawPdfText(page, truncateToWidth(`Sizes: ${entry.summary.sizeRange}`, fonts.regular, 7.5, innerW), {
          x: x + pad,
          y: textY,
          size: 7.5,
          font: fonts.regular,
          color: COL_INK,
        });

        textY -= 11;
        drawPdfText(page, truncateToWidth(`Fabric: ${entry.summary.mainFabricText}`, fonts.regular, 7.5, innerW), {
          x: x + pad,
          y: textY,
          size: 7.5,
          font: fonts.regular,
          color: COL_MUTED,
        });
      });
    } else {
      // Detailed list layout: 4 horizontal rows per page
      const rows = 4;
      const gapY = 12;
      const rowH = (availH - gapY * (rows - 1)) / rows;

      pageSlice.forEach((entry, idx) => {
        const globalIdx = pageIdx * itemsPerPage + idx;
        const x = MARGIN_X;
        const y = contentTopY - (idx + 1) * rowH - idx * gapY;

        page.drawRectangle({
          x,
          y,
          width: contentW,
          height: rowH,
          color: COL_WHITE,
          borderColor: COL_LINE,
          borderWidth: 0.75,
        });

        const pad = 10;
        const thumbW = 118;
        const thumbH = rowH - pad * 2;
        drawThumbnailFrame(
          page,
          embeddedThumbnails[globalIdx],
          entry.summary.primaryDrawing,
          entry.summary.categoryLabel,
          entry.summary.project.style.styleCode,
          fonts,
          x + pad,
          y + pad,
          thumbW,
          thumbH,
        );

        const infoX = x + pad + thumbW + 14;
        const infoW = contentW - pad * 2 - thumbW - 14;
        let textY = y + rowH - pad - 12;

        // Top row: style code + season + status badge
        drawPdfText(
          page,
          truncateToWidth(
            `${entry.summary.project.style.styleCode} · ${entry.summary.project.revisionLabel}`,
            fonts.mono,
            8.5,
            infoW - 100,
          ),
          { x: infoX, y: textY, size: 8.5, font: fonts.mono, color: COL_MUTED },
        );
        const statusW = measurePdfText(fonts.mono, entry.summary.statusLabel, 7.5) + 12;
        page.drawRectangle({
          x: infoX + infoW - statusW,
          y: textY - 3,
          width: statusW,
          height: 14,
          color: COL_SURFACE,
          borderColor: COL_LINE,
          borderWidth: 0.5,
        });
        drawPdfText(page, entry.summary.statusLabel, {
          x: infoX + infoW - statusW + 6,
          y: textY,
          size: 7.5,
          font: fonts.mono,
          color: COL_INK,
        });

        textY -= 16;
        drawPdfText(page, truncateToWidth(entry.summary.project.style.styleName, fonts.bold, 12, infoW), {
          x: infoX,
          y: textY,
          size: 12,
          font: fonts.bold,
          color: COL_INK,
        });

        textY -= 13;
        drawPdfText(
          page,
          truncateToWidth(
            `${entry.summary.categoryLabel} · ${entry.summary.season}${entry.summary.poTotal > 0 ? ` · PO ${entry.summary.poTotal} units` : ''}`,
            fonts.regular,
            8.5,
            infoW,
          ),
          { x: infoX, y: textY, size: 8.5, font: fonts.regular, color: COL_MUTED },
        );

        textY -= 16;
        drawColourwaySwatches(page, entry.summary.project.colorways, fonts.regular, infoX, textY, infoW);

        textY -= 14;
        drawPdfText(page, truncateToWidth(`Size range: ${entry.summary.sizeRange}`, fonts.regular, 8, infoW), {
          x: infoX,
          y: textY,
          size: 8,
          font: fonts.regular,
          color: COL_INK,
        });

        textY -= 13;
        drawPdfText(page, truncateToWidth(`Main fabric: ${entry.summary.mainFabricText}`, fonts.regular, 8, infoW), {
          x: infoX,
          y: textY,
          size: 8,
          font: fonts.regular,
          color: COL_INK,
        });

        if (entry.summary.project.style.productSummary?.trim()) {
          textY -= 13;
          const descLines = wrapTextLines(entry.summary.project.style.productSummary, fonts.regular, 7.5, infoW, 2);
          for (const line of descLines) {
            if (textY < y + pad + 2) break;
            drawPdfText(page, line, { x: infoX, y: textY, size: 7.5, font: fonts.regular, color: COL_MUTED });
            textY -= 10;
          }
        }
      });
    }
  }

  return pdfDoc.save();
}
