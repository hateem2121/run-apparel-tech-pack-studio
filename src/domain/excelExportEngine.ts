import ExcelJS from 'exceljs';
import {
  buildArtworkColorwayInkRows,
  formatApplicableColorwaysSummary,
  formatApplicableSizesSummary,
  formatColorwayInkBreakdownInline,
} from './artworkFormatting';
import { PRODUCT_CATEGORY_CATALOG } from './categories';
import { TARGET_MARKET_LABELS } from './complianceSchemas';
import { computeCosting, roundMoney } from './costingEngine';
import { type CostingAudience, type CostingSheet, type CostingSheetLike, toBrandCostingSheet } from './costingSchemas';
import { mergeFactoryOverlayIntoProject } from './factoryOverlayEngine';
import type { FactoryEngineeringOverlay } from './factoryOverlaySchemas';
import { convertFabricWeight, formatImperialFraction, recalculateAllProjectPoms } from './measurementEngine';
import { summarizeOrderQuantities } from './orderQuantities';
import {
  buildSampleProgressionMatrix,
  baseSizeCode as getBaseSizeCode,
  getSampleSizeMeasurement,
  roundSizeCodes,
} from './sampleEngine';
import { FIT_COMMENT_CATEGORY_LABELS, SAMPLE_DECISION_LABELS, SAMPLE_STAGE_LABELS } from './sampleSchemas';
import {
  GARMENT_LAYER_LABELS,
  type MaterialSpec,
  type MeasurementUnit,
  type TechPackProject,
  TRIM_SUBTYPE_LABELS,
} from './schemas';

export interface StructuredExportOptions {
  factoryOverlay?: FactoryEngineeringOverlay | null;
  showSupplierNames?: boolean;
  /** Optional costing sheet to append Costing Summary and Material Requirements (MRP) worksheets. */
  costingSheet?: CostingSheetLike | null;
  /** Audience controlling brand-safe redaction when costingSheet is included. */
  costingAudience?: CostingAudience;
}

export interface CollectionSummaryEntry {
  project: TechPackProject;
  factoryOverlay?: FactoryEngineeringOverlay | null;
  showSupplierNames: boolean;
}

function formatMeasurementUnitLabel(unit: MeasurementUnit): string {
  if (unit === 'in') return 'Inches (in)';
  if (unit === 'mm') return 'Millimetres (mm)';
  return 'Centimetres (cm)';
}

function colIndexToLetter(colIndex: number): string {
  let n = colIndex;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

const FORMULA_LEADING_RE = /^\s*[=+\-@]|^[\t\r\n]/;

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel DDE & formula cells)
 * on untrusted text values by prefixing a leading single quote (`'`).
 */
export function escapeCsvFormulaCell(value: string): string {
  if (!value) return '';
  return FORMULA_LEADING_RE.test(value) ? `'${value}` : value;
}

function safeText(value: string | null | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  return escapeCsvFormulaCell(trimmed);
}

function formatSupplier(raw: string | null | undefined, showSupplierNames: boolean): string {
  if (!showSupplierNames) return '';
  return safeText(raw);
}

function formatFibreMix(material: MaterialSpec): string {
  if (!material.compositionFibers?.length) return '';
  return material.compositionFibers.map((f) => `${f.percentage}% ${f.fiberName}`).join(' / ');
}

function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const safe = escapeCsvFormulaCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: 'FFFAF9F6' }, size: 10 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1D1F1A' },
  };
  row.alignment = { vertical: 'middle', wrapText: true };
  row.height = 24;
}

function styleSectionBanner(ws: ExcelJS.Worksheet, title: string, spanCols: number): void {
  const row = ws.addRow([safeText(title)]);
  row.font = { bold: true, color: { argb: 'FF1D1F1A' }, size: 11 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFCDF345' },
  };
  row.height = 22;
  if (spanCols > 1) {
    ws.mergeCells(row.number, 1, row.number, spanCols);
  }
}

function cellDisplayLength(value: ExcelJS.CellValue): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'object' && 'result' in value) {
    const res = (value as ExcelJS.CellFormulaValue).result;
    return String(res ?? '').length;
  }
  return String(value).length;
}

function autoFitColumns(ws: ExcelJS.Worksheet, minWidth = 10, maxWidth = 42): void {
  ws.columns.forEach((col) => {
    let longest = minWidth;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const len = cellDisplayLength(cell.value);
      if (len > longest) longest = len;
    });
    col.width = Math.min(maxWidth, Math.max(minWidth, longest + 3));
  });
}

/**
 * Generates a 7-sheet Paper & Ink factory Excel workbook (`.xlsx`) from a TechPackProject.
 * Non-destructively merges RUN APPAREL's Staff Factory-Engineering Overlay when provided.
 */
export async function buildTechPackExcelWorkbook(
  rawProject: TechPackProject,
  options: StructuredExportOptions = {},
): Promise<Uint8Array> {
  const showSupplierNames = options.showSupplierNames ?? true;
  const merged = mergeFactoryOverlayIntoProject(rawProject, options.factoryOverlay);
  const recalculatedPoms = recalculateAllProjectPoms(
    merged.pointsOfMeasure,
    merged.sizeSystem.sizes,
    'excel_export',
    merged.revisionNumber,
  ).poms;
  const graded: TechPackProject = { ...merged, pointsOfMeasure: recalculatedPoms };
  const activeSizes = graded.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const unit = graded.baseMeasurementUnit;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'RUN APPAREL Tech Pack Studio';
  wb.created = new Date();
  wb.subject = `${graded.style.styleCode} — ${graded.style.styleName}`;

  // =========================================================================
  // 1. OVERVIEW
  // =========================================================================
  const overviewWs = wb.addWorksheet('Overview', {
    properties: { tabColor: { argb: 'FF1D1F1A' } },
  });
  styleSectionBanner(overviewWs, `${graded.style.styleCode} — ${graded.style.styleName}`, 2);
  overviewWs.addRow(['Field', 'Value']);
  styleHeaderRow(overviewWs.getRow(2));

  const targetMarketNames = (graded.compliance?.targetMarkets ?? []).map((m) =>
    m === 'CUSTOM' && graded.compliance?.customMarketLabel
      ? graded.compliance.customMarketLabel
      : (TARGET_MARKET_LABELS[m] ?? m),
  );
  const allMarkets = targetMarketNames.join(', ');

  const baseSizeCode = graded.sizeSystem.sizes.find((s) => s.isBaseSize)?.code ?? activeSizes[0]?.code ?? '';
  const overviewRows: Array<[string, string | number]> = [
    ['Style code', safeText(graded.style.styleCode)],
    ['Style name', safeText(graded.style.styleName)],
    ['Category', safeText(PRODUCT_CATEGORY_CATALOG[graded.style.categoryId]?.label ?? graded.style.categoryId)],
    ['Revision', `${safeText(graded.revisionLabel)} (Rev #${graded.revisionNumber})`],
    ['Season / Collection', safeText(graded.style.seasonOrCollection)],
    ['Gender / Target fit', safeText(graded.style.targetGenderOrFit ?? '')],
    ['Product subcategory', safeText(graded.style.productSubcategory ?? '')],
    ['Base measurement unit', formatMeasurementUnitLabel(unit)],
    ['Base size', safeText(baseSizeCode)],
    ['Active size range', safeText(activeSizes.map((s) => s.code).join(', '))],
    ['Target markets', safeText(allMarkets) || 'Not set'],
    ["Children's garment (under 14)", graded.compliance?.childSafety?.isChildrensProduct ? 'Yes' : 'No'],
    ['Product summary', safeText(graded.style.productSummary)],
  ];
  if (options.factoryOverlay?.engineeringNotes?.trim()) {
    overviewRows.push(['RUN Factory Engineering Notes', safeText(options.factoryOverlay.engineeringNotes)]);
  }
  for (const [label, val] of overviewRows) {
    overviewWs.addRow([label, val]);
  }
  overviewWs.getColumn(1).font = { bold: true };
  overviewWs.views = [{ state: 'frozen', ySplit: 2 }];
  autoFitColumns(overviewWs, 18, 64);

  // =========================================================================
  // 2. MEASUREMENTS (GRADED)
  // =========================================================================
  const measWs = wb.addWorksheet('Measurements (Graded)', {
    properties: { tabColor: { argb: 'FFCDF345' } },
  });
  const unitTag = unit;
  const measHeaders = [
    'Code',
    'Measurement',
    'Group',
    'How to measure',
    `Unit (${unitTag})`,
    `Tol - (${unitTag})`,
    `Tol + (${unitTag})`,
    ...activeSizes.map((s) => safeText(`${s.code} (${unitTag})`)),
    ...(unit === 'in' ? [safeText(`Base (${baseSizeCode}) fraction`)] : []),
    'Notes',
  ];
  const measHeaderRow = measWs.addRow(measHeaders);
  styleHeaderRow(measHeaderRow);

  const orderedSizes = [...graded.sizeSystem.sizes].sort((a, b) => a.sortOrder - b.sortOrder);
  const orderedIndexByCode = new Map(orderedSizes.map((s, idx) => [s.code, idx]));
  const orderedBaseIdx = orderedSizes.findIndex((s) => s.code === baseSizeCode);
  const activeColByCode = new Map(activeSizes.map((s, idx) => [s.code, 8 + idx]));
  const baseColNum = activeColByCode.get(baseSizeCode);
  const baseColLetter = baseColNum ? colIndexToLetter(baseColNum) : null;

  for (const pom of graded.pointsOfMeasure) {
    const baseSizeVal = pom.gradedValues[baseSizeCode]?.value ?? pom.baseSizeValue.value ?? null;
    const rowNum = measWs.rowCount + 1;

    const sizeCells: Array<ExcelJS.CellValue> = activeSizes.map((s) => {
      const gradedEntry = pom.gradedValues[s.code];
      const val = s.code === baseSizeCode ? (gradedEntry?.value ?? pom.baseSizeValue.value) : gradedEntry?.value;
      if (typeof val !== 'number' || !Number.isFinite(val)) return '';

      if (
        s.code === baseSizeCode ||
        !baseColLetter ||
        typeof baseSizeVal !== 'number' ||
        !Number.isFinite(baseSizeVal) ||
        pom.manualSizeOverrides?.[s.code] ||
        gradedEntry?.origin !== 'calculated'
      ) {
        return val;
      }

      const orderedIdx = orderedIndexByCode.get(s.code);
      if (orderedIdx === undefined || orderedBaseIdx < 0) return val;

      if (pom.gradingMethod === 'incremental' && pom.stepIncrement !== null) {
        const stepIndex = orderedIdx - orderedBaseIdx;
        return {
          formula: `ROUND(${baseColLetter}${rowNum}+(${pom.stepIncrement}*${stepIndex}),4)`,
          result: val,
        };
      }

      if (pom.gradingMethod === 'asymmetric_per_size') {
        const direction = orderedIdx > orderedBaseIdx ? 1 : -1;
        const prevOrdered = orderedSizes[orderedIdx - direction];
        const prevColNum = prevOrdered ? activeColByCode.get(prevOrdered.code) : undefined;
        const customStep = pom.perSizeStepIncrements?.[s.code];
        const step = customStep ?? (pom.stepIncrement === null ? null : direction * pom.stepIncrement);
        if (prevColNum && step !== null && Number.isFinite(step)) {
          const prevColLetter = colIndexToLetter(prevColNum);
          return {
            formula: `ROUND(${prevColLetter}${rowNum}+(${step}),4)`,
            result: val,
          };
        }
        const cumDelta = Number((val - baseSizeVal).toFixed(4));
        return {
          formula: `ROUND(${baseColLetter}${rowNum}+(${cumDelta}),4)`,
          result: val,
        };
      }

      return val;
    });

    const rowValues: Array<ExcelJS.CellValue> = [
      safeText(pom.pomCode),
      safeText(pom.name),
      safeText(pom.applicableComponent ?? pom.measurementLocation ?? ''),
      safeText(pom.measurementMethod ?? ''),
      pom.unit,
      pom.toleranceMinus.value !== null ? pom.toleranceMinus.value : '',
      pom.tolerancePlus.value !== null ? pom.tolerancePlus.value : '',
      ...sizeCells,
      ...(unit === 'in' ? [typeof baseSizeVal === 'number' ? formatImperialFraction(baseSizeVal) : ''] : []),
      safeText(pom.notes),
    ];
    measWs.addRow(rowValues);
  }
  measWs.views = [{ state: 'frozen', ySplit: 1, xSplit: 2 }];
  autoFitColumns(measWs, 10, 40);

  // =========================================================================
  // 3. FABRICS & LAYERS
  // =========================================================================
  const fabricsWs = wb.addWorksheet('Fabrics & Layers');
  const fabricMaterials = (graded.materials ?? []).filter((m) => m.materialClass !== 'trim');
  const fabricHeaders = [
    'Code',
    'Layer role',
    'Fabric name',
    'Type',
    'Fibre mix',
    'Weight (GSM)',
    'Weight (oz/yd²)',
    'Cuttable width',
    'Shrinkage',
    'Finish / treatment',
    ...(showSupplierNames ? ['Supplier / mill', 'Supplier code'] : []),
    'Notes',
  ];
  styleHeaderRow(fabricsWs.addRow(fabricHeaders));

  for (const mat of fabricMaterials) {
    const rawWeight = mat.weightSpec?.value ?? null;
    const gsm =
      rawWeight === null
        ? null
        : mat.weightUnit === 'oz_yd2'
          ? convertFabricWeight(rawWeight, 'oz_yd2', 'gsm')
          : mat.weightUnit === 'gsm'
            ? rawWeight
            : null;
    const oz =
      rawWeight === null
        ? null
        : mat.weightUnit === 'oz_yd2'
          ? rawWeight
          : mat.weightUnit === 'gsm'
            ? convertFabricWeight(rawWeight, 'gsm', 'oz_yd2')
            : null;
    const widthVal = mat.usableWidth?.value ?? null;
    const widthDisplay = widthVal !== null ? `${widthVal} ${mat.widthUnit ?? 'cm'}` : '';
    const layerLabel =
      mat.garmentLayer === 'other_layer' && mat.customLayerLabel
        ? mat.customLayerLabel
        : mat.garmentLayer
          ? (GARMENT_LAYER_LABELS[mat.garmentLayer] ?? mat.garmentLayer)
          : 'Outer shell';
    fabricsWs.addRow([
      safeText(mat.materialCode),
      safeText(layerLabel),
      safeText(mat.materialName),
      safeText(mat.customMaterialTypeLabel || mat.materialType.replace(/_/g, ' ')),
      safeText(formatFibreMix(mat)),
      gsm !== null ? gsm : '',
      oz !== null ? oz : '',
      safeText(widthDisplay),
      safeText(mat.shrinkageRequirement?.value ?? ''),
      safeText(mat.finishTreatment),
      ...(showSupplierNames
        ? [formatSupplier(mat.supplierRef, showSupplierNames), safeText(mat.supplierMaterialCode)]
        : []),
      safeText(mat.notes),
    ]);
  }
  fabricsWs.views = [{ state: 'frozen', ySplit: 1 }];
  autoFitColumns(fabricsWs, 12, 38);

  // =========================================================================
  // 4. TRIMS & HARDWARE
  // =========================================================================
  const trimsWs = wb.addWorksheet('Trims & Hardware');
  const trimHeaders = [
    'Code',
    'Name',
    'Category / placement',
    'Size / gauge',
    'Finish / attachment',
    'Colour / shade',
    'Usage per unit',
    'Waste %',
    ...(showSupplierNames ? ['Supplier / ref'] : []),
    'Notes',
  ];
  styleHeaderRow(trimsWs.addRow(trimHeaders));

  const fabricCodes = new Set(fabricMaterials.map((m) => m.materialCode.trim().toUpperCase()));
  const trimMaterials = (graded.materials ?? []).filter((m) => m.materialClass === 'trim');
  const trimMaterialCodes = new Set(trimMaterials.map((m) => m.materialCode.trim().toUpperCase()));

  for (const trim of trimMaterials) {
    const linkedBom = graded.bomEntries.find(
      (b) => b.materialId === trim.id || b.partCode.trim().toUpperCase() === trim.materialCode.trim().toUpperCase(),
    );
    const subtypeLabel =
      trim.trimSpecs?.customSubtypeLabel ||
      (trim.trimSpecs?.subtype ? TRIM_SUBTYPE_LABELS[trim.trimSpecs.subtype] : '') ||
      trim.materialType.replace(/_/g, ' ');
    trimsWs.addRow([
      safeText(trim.materialCode),
      safeText(trim.materialName),
      safeText([subtypeLabel, linkedBom?.placement || trim.placementUsage].filter(Boolean).join(' · ')),
      safeText([trim.trimSpecs?.sizeOrGauge, trim.trimSpecs?.lengthSpec].filter(Boolean).join(' · ')),
      safeText(
        [trim.trimSpecs?.finishNote, trim.trimSpecs?.attachmentNote, trim.finishTreatment].filter(Boolean).join(' · '),
      ),
      safeText(trim.colorOrShadeNote),
      linkedBom?.consumptionPerUnit?.value !== null && linkedBom?.consumptionPerUnit?.value !== undefined
        ? `${linkedBom.consumptionPerUnit.value} ${linkedBom.consumptionUnit}`
        : '',
      linkedBom?.wasteAllowancePct?.value !== null && linkedBom?.wasteAllowancePct?.value !== undefined
        ? linkedBom.wasteAllowancePct.value
        : '',
      ...(showSupplierNames ? [formatSupplier(trim.supplierRef || linkedBom?.supplierRef, showSupplierNames)] : []),
      safeText(trim.notes || linkedBom?.notes || ''),
    ]);
  }

  for (const bom of graded.bomEntries) {
    const normCode = bom.partCode.trim().toUpperCase();
    if (fabricCodes.has(normCode) || trimMaterialCodes.has(normCode)) continue;
    trimsWs.addRow([
      safeText(bom.partCode),
      safeText(bom.componentName),
      safeText(
        [bom.customPartCategoryLabel || bom.componentCategory.replace(/_/g, ' '), bom.placement]
          .filter(Boolean)
          .join(' · '),
      ),
      safeText(bom.widthSpec.value ?? ''),
      safeText([bom.composition.value, bom.finishAndPerformance].filter(Boolean).join(' · ')),
      '',
      bom.consumptionPerUnit.value !== null ? `${bom.consumptionPerUnit.value} ${bom.consumptionUnit}` : '',
      bom.wasteAllowancePct?.value !== null && bom.wasteAllowancePct?.value !== undefined
        ? bom.wasteAllowancePct.value
        : '',
      ...(showSupplierNames ? [formatSupplier(bom.supplierRef, showSupplierNames)] : []),
      safeText(bom.notes),
    ]);
  }
  trimsWs.views = [{ state: 'frozen', ySplit: 1 }];
  autoFitColumns(trimsWs, 12, 38);

  // =========================================================================
  // 5. COLOURS & PO QUANTITIES
  // =========================================================================
  const colorWs = wb.addWorksheet('Colours & PO Quantities');
  styleSectionBanner(colorWs, 'Colourways', 5);
  styleHeaderRow(colorWs.addRow(['Code', 'Colour name', 'Pantone / colour ref', 'Hex preview', 'Status & notes']));
  for (const cw of graded.colorways) {
    colorWs.addRow([
      safeText(cw.code),
      safeText(cw.name),
      safeText(cw.pantoneOrColorRef.value ?? ''),
      safeText(cw.hexPreview ?? ''),
      safeText([cw.status, cw.notes].filter(Boolean).join(' · ')),
    ]);
  }

  colorWs.addRow([]);
  const poSummary = summarizeOrderQuantities(graded);
  const poColsCount = 2 + activeSizes.length + 1;
  styleSectionBanner(colorWs, 'Order Quantities (PO Size-Run Breakdown)', poColsCount);
  const poHeaderRow = colorWs.addRow([
    'Colour code',
    'Colourway',
    ...activeSizes.map((s) => safeText(s.code)),
    'Total units',
  ]);
  styleHeaderRow(poHeaderRow);

  const poFirstSizeCol = colIndexToLetter(3);
  const poLastSizeCol = colIndexToLetter(2 + activeSizes.length);
  const poTotalCol = colIndexToLetter(3 + activeSizes.length);
  const poFirstDataRow = poHeaderRow.number + 1;

  for (const cw of graded.colorways) {
    const rowMap = graded.orderQuantities?.byColorwaySize[cw.id] ?? {};
    const rowNum = colorWs.rowCount + 1;
    const rowTotal = poSummary.byColorway[cw.id] ?? 0;
    const rowTotalCell: ExcelJS.CellValue =
      activeSizes.length > 0
        ? {
            formula: `SUM(${poFirstSizeCol}${rowNum}:${poLastSizeCol}${rowNum})`,
            result: rowTotal,
          }
        : rowTotal;
    colorWs.addRow([
      safeText(cw.code),
      safeText(cw.name),
      ...activeSizes.map((s) => rowMap[s.code] ?? 0),
      rowTotalCell,
    ]);
  }
  const poLastDataRow = colorWs.rowCount;
  const hasPoRows = graded.colorways.length > 0 && poLastDataRow >= poFirstDataRow;
  const totalRow = colorWs.addRow([
    'TOTAL',
    `${graded.colorways.length} colourway(s)`,
    ...activeSizes.map((s, idx) => {
      const sizeColLetter = colIndexToLetter(3 + idx);
      const sizeSum = poSummary.bySize[s.code] ?? 0;
      return hasPoRows
        ? {
            formula: `SUM(${sizeColLetter}${poFirstDataRow}:${sizeColLetter}${poLastDataRow})`,
            result: sizeSum,
          }
        : sizeSum;
    }),
    hasPoRows
      ? {
          formula: `SUM(${poTotalCol}${poFirstDataRow}:${poTotalCol}${poLastDataRow})`,
          result: poSummary.grandTotal,
        }
      : poSummary.grandTotal,
  ]);
  totalRow.font = { bold: true };
  if (graded.orderQuantities?.notes?.trim()) {
    colorWs.addRow(['PO notes', safeText(graded.orderQuantities.notes)]);
  }
  colorWs.views = [{ state: 'frozen', ySplit: 2 }];
  autoFitColumns(colorWs, 10, 34);

  // =========================================================================
  // 6. ARTWORK, LABELS & SEWING
  // =========================================================================
  const prodWs = wb.addWorksheet('Artwork, Labels & Sewing');
  styleSectionBanner(prodWs, 'Artwork & Decoration', 9);
  styleHeaderRow(
    prodWs.addRow([
      'Code',
      'Name',
      'Method',
      'Placement',
      'Dimensions',
      'Ink Colours',
      'Applicable Colourways',
      'Applicable Sizes',
      'Colourway Breakdown & Notes',
    ]),
  );
  for (const dec of graded.decorationSpecs) {
    const inkBreakdown = formatColorwayInkBreakdownInline(dec, graded.colorways);
    prodWs.addRow([
      safeText(dec.code),
      safeText(dec.name),
      safeText(dec.method.replace(/_/g, ' ')),
      safeText(dec.placement),
      safeText(dec.dimensionsSpec.value ?? ''),
      safeText((dec.artworkColors ?? []).join(', ')),
      safeText(formatApplicableColorwaysSummary(dec, graded.colorways)),
      safeText(formatApplicableSizesSummary(dec) || 'All sizes'),
      safeText(
        [inkBreakdown ? `Per-colourway: ${inkBreakdown}` : '', dec.colorwayNote, dec.productionNotes]
          .filter(Boolean)
          .join(' · '),
      ),
    ]);
  }

  const colorwayInkRows = buildArtworkColorwayInkRows(graded.decorationSpecs, graded.colorways);
  if (colorwayInkRows.length > 0) {
    prodWs.addRow([]);
    styleSectionBanner(prodWs, 'Artwork Colourway Ink Breakdown', 5);
    styleHeaderRow(prodWs.addRow(['Art Code', 'Artwork', 'Garment Colourway', 'Ink / Thread Colours', 'Ink Notes']));
    for (const row of colorwayInkRows) {
      prodWs.addRow([
        safeText(row.artCode),
        safeText(row.artName),
        safeText(`${row.colorwayCode} · ${row.colorwayName}`),
        safeText(row.inkColors),
        safeText(row.note),
      ]);
    }
  }

  prodWs.addRow([]);
  styleSectionBanner(prodWs, 'Labels & Care', 6);
  styleHeaderRow(prodWs.addRow(['Type', 'Placement', 'Attachment', 'Dimensions', 'Care / Content / Origin', 'Notes']));
  for (const lbl of graded.labelPackagingSpecs) {
    prodWs.addRow([
      safeText(lbl.type.replace(/_/g, ' ')),
      safeText(lbl.placement),
      safeText(lbl.attachmentMethod ?? ''),
      safeText(lbl.dimensionsSpec.value ?? ''),
      safeText([lbl.careOrContentText, lbl.countryOfOriginText].filter(Boolean).join(' · ')),
      safeText(lbl.notes),
    ]);
  }

  prodWs.addRow([]);
  styleSectionBanner(prodWs, 'Sewing & Construction', 6);
  styleHeaderRow(
    prodWs.addRow([
      'Op code',
      'Area / seam',
      'ISO Stitch / Seam',
      'Seam allowance',
      'Stitch density',
      'Workmanship & QC',
    ]),
  );
  for (const op of graded.constructionSpecs) {
    prodWs.addRow([
      safeText(op.operationCode),
      safeText([op.areaOrSeam, op.description].filter(Boolean).join(' — ')),
      safeText([op.stitchTypeIsoCode, op.seamType].filter(Boolean).join(' / ')),
      safeText(op.seamAllowance.value ?? ''),
      safeText(op.stitchesPerInchOrCm.value ?? ''),
      safeText([op.workmanshipNote, op.qualityCheckpoints].filter(Boolean).join(' · ')),
    ]);
  }
  autoFitColumns(prodWs, 12, 42);

  // =========================================================================
  // 7. SAMPLE ROUNDS
  // =========================================================================
  const sampleWs = wb.addWorksheet('Sample Rounds', {
    properties: { tabColor: { argb: 'FF5A5E54' } },
  });
  const sampleRounds = [...(graded.sampleRounds ?? [])].sort((a, b) => a.roundNumber - b.roundNumber);
  const summaryHeaders = [
    'Round #',
    'Stage',
    'Label',
    'Size',
    'Cut from Rev',
    ...(showSupplierNames ? ['Factory'] : []),
    'Requested',
    'Due',
    'Received',
    'Reviewed',
    'Decision',
    'Open comments',
    'Decision notes',
  ];
  styleSectionBanner(sampleWs, 'Sample Rounds Summary', summaryHeaders.length);
  styleHeaderRow(sampleWs.addRow(summaryHeaders));

  if (sampleRounds.length === 0) {
    sampleWs.addRow(['No sample rounds recorded yet.']);
  } else {
    for (const round of sampleRounds) {
      const openCommentsCount = (round.comments ?? []).filter((c) => c.status === 'open').length;
      const revDisplay = round.cutFromRevisionLabel
        ? `${round.cutFromRevisionLabel} (Rev #${round.cutFromRevisionNumber})`
        : `Rev #${round.cutFromRevisionNumber}`;
      sampleWs.addRow([
        round.roundNumber,
        safeText(SAMPLE_STAGE_LABELS[round.stage] ?? round.stage),
        safeText(round.label),
        safeText(roundSizeCodes(round).join(', ')),
        safeText(revDisplay),
        ...(showSupplierNames ? [formatSupplier(round.factoryName, showSupplierNames)] : []),
        safeText(round.requestedOn ?? ''),
        safeText(round.dueOn ?? ''),
        safeText(round.receivedOn ?? ''),
        safeText(round.reviewedOn ?? ''),
        safeText(SAMPLE_DECISION_LABELS[round.decision] ?? round.decision),
        openCommentsCount,
        safeText(round.decisionNote),
      ]);
    }
  }

  const allSampleMeasurements = sampleRounds.flatMap((round) =>
    (round.measurements ?? []).flatMap((m) =>
      roundSizeCodes(round).map((sz) => ({
        round,
        m,
        sz,
        cell: getSampleSizeMeasurement(m, sz, round.sizeCode),
      })),
    ),
  );
  if (allSampleMeasurements.length > 0) {
    sampleWs.addRow([]);
    const smHeaders = [
      'Round #',
      'Stage',
      'Size',
      'POM Code',
      'Measurement',
      'Unit',
      'Target Spec',
      'Actual Measured',
      'Variance',
      'Tol -',
      'Tol +',
      'Requested Spec',
      'Notes',
    ];
    styleSectionBanner(sampleWs, 'Sample Measurements (Target vs Actual)', smHeaders.length);
    styleHeaderRow(sampleWs.addRow(smHeaders));

    for (const { round, m, sz, cell } of allSampleMeasurements) {
      const rowNum = sampleWs.rowCount + 1;
      const hasBoth =
        typeof cell.specValue === 'number' &&
        Number.isFinite(cell.specValue) &&
        typeof cell.measuredValue === 'number' &&
        Number.isFinite(cell.measuredValue);
      const varianceCell: ExcelJS.CellValue = hasBoth
        ? {
            formula: `ROUND(H${rowNum}-G${rowNum},4)`,
            result: Number(((cell.measuredValue as number) - (cell.specValue as number)).toFixed(4)),
          }
        : '';
      sampleWs.addRow([
        round.roundNumber,
        safeText(SAMPLE_STAGE_LABELS[round.stage] ?? round.stage),
        safeText(sz),
        safeText(m.pomCode),
        safeText(m.pomName),
        m.unit,
        cell.specValue !== null ? cell.specValue : '',
        cell.measuredValue !== null ? cell.measuredValue : '',
        varianceCell,
        m.toleranceMinus !== null ? m.toleranceMinus : '',
        m.tolerancePlus !== null ? m.tolerancePlus : '',
        cell.requestedSpecValue !== null ? cell.requestedSpecValue : '',
        safeText(m.note),
      ]);
    }
  }

  const openFitComments = sampleRounds.flatMap((round) =>
    (round.comments ?? []).filter((c) => c.status === 'open').map((c) => ({ round, c })),
  );
  if (openFitComments.length > 0) {
    sampleWs.addRow([]);
    const fcHeaders = ['Round #', 'Stage', 'Size', 'Priority', 'Category', 'Section', 'Issue', 'Requested Change'];
    styleSectionBanner(sampleWs, 'Open Fit Comments', fcHeaders.length);
    styleHeaderRow(sampleWs.addRow(fcHeaders));

    for (const { round, c } of openFitComments) {
      sampleWs.addRow([
        round.roundNumber,
        safeText(SAMPLE_STAGE_LABELS[round.stage] ?? round.stage),
        safeText(round.sizeCode),
        safeText(c.priority),
        safeText(FIT_COMMENT_CATEGORY_LABELS[c.category] ?? c.category),
        safeText(c.section),
        safeText(c.issue),
        safeText(c.requestedChange),
      ]);
    }
  }

  const photoCalloutRows: Array<{
    roundNumber: number;
    stage: string;
    source: string;
    photoNumber: number;
    calloutNumber: number;
    type: string;
    note: string;
  }> = [];
  for (const round of sampleRounds) {
    const stageLabel = SAMPLE_STAGE_LABELS[round.stage] ?? round.stage;
    const seenRoundAssets = new Set<string>();
    (round.photoAssetIds ?? []).forEach((assetId, idx) => {
      seenRoundAssets.add(assetId);
      const list = round.photoAnnotations?.[assetId] ?? [];
      for (const ann of [...list].sort((a, b) => a.number - b.number)) {
        photoCalloutRows.push({
          roundNumber: round.roundNumber,
          stage: stageLabel,
          source: 'Sample photo',
          photoNumber: idx + 1,
          calloutNumber: ann.number,
          type: ann.kind === 'arrow' ? 'Arrow' : 'Pin',
          note: ann.note,
        });
      }
    });
    if (round.photoAnnotations) {
      let extraIdx = (round.photoAssetIds ?? []).length;
      for (const [assetId, list] of Object.entries(round.photoAnnotations)) {
        if (seenRoundAssets.has(assetId)) continue;
        extraIdx += 1;
        for (const ann of [...list].sort((a, b) => a.number - b.number)) {
          photoCalloutRows.push({
            roundNumber: round.roundNumber,
            stage: stageLabel,
            source: 'Sample photo',
            photoNumber: extraIdx,
            calloutNumber: ann.number,
            type: ann.kind === 'arrow' ? 'Arrow' : 'Pin',
            note: ann.note,
          });
        }
      }
    }
    for (const c of round.comments ?? []) {
      const sourceLabel = `Fit comment (${c.section || 'General'})`;
      const seenCommentAssets = new Set<string>();
      (c.photoAssetIds ?? []).forEach((assetId, idx) => {
        seenCommentAssets.add(assetId);
        const list = c.photoAnnotations?.[assetId] ?? [];
        for (const ann of [...list].sort((a, b) => a.number - b.number)) {
          photoCalloutRows.push({
            roundNumber: round.roundNumber,
            stage: stageLabel,
            source: sourceLabel,
            photoNumber: idx + 1,
            calloutNumber: ann.number,
            type: ann.kind === 'arrow' ? 'Arrow' : 'Pin',
            note: ann.note,
          });
        }
      });
      if (c.photoAnnotations) {
        let extraIdx = (c.photoAssetIds ?? []).length;
        for (const [assetId, list] of Object.entries(c.photoAnnotations)) {
          if (seenCommentAssets.has(assetId)) continue;
          extraIdx += 1;
          for (const ann of [...list].sort((a, b) => a.number - b.number)) {
            photoCalloutRows.push({
              roundNumber: round.roundNumber,
              stage: stageLabel,
              source: sourceLabel,
              photoNumber: extraIdx,
              calloutNumber: ann.number,
              type: ann.kind === 'arrow' ? 'Arrow' : 'Pin',
              note: ann.note,
            });
          }
        }
      }
    }
  }
  if (photoCalloutRows.length > 0) {
    sampleWs.addRow([]);
    const pcHeaders = ['Round #', 'Stage', 'Source', 'Photo #', 'Callout #', 'Type', 'Note'];
    styleSectionBanner(sampleWs, 'Photo Callouts', pcHeaders.length);
    styleHeaderRow(sampleWs.addRow(pcHeaders));

    for (const row of photoCalloutRows) {
      sampleWs.addRow([
        row.roundNumber,
        safeText(row.stage),
        safeText(row.source),
        row.photoNumber,
        row.calloutNumber,
        safeText(row.type),
        safeText(row.note),
      ]);
    }
  }

  sampleWs.views = [{ state: 'frozen', ySplit: 2 }];
  autoFitColumns(sampleWs, 10, 42);

  // =========================================================================
  // 8. FIT PROGRESSION (pivoted POM x Round with live variance formulas)
  // =========================================================================
  const baseMatrix = buildSampleProgressionMatrix(graded);
  if (baseMatrix.rounds.length > 0 && baseMatrix.availableSizes.length > 0) {
    const progWs = wb.addWorksheet('Fit Progression', {
      properties: { tabColor: { argb: 'FF1D1F1A' } },
    });
    const baseCode = getBaseSizeCode(graded);

    baseMatrix.availableSizes.forEach((sz, sizeIdx) => {
      if (sizeIdx > 0) {
        progWs.addRow([]);
      }
      const sizeMatrix = sz === baseMatrix.sizeCode ? baseMatrix : buildSampleProgressionMatrix(graded, sz);
      const headers: string[] = ['POM Code', 'Measurement', 'Unit', 'Tol -', 'Tol +'];
      for (const { round } of sizeMatrix.rounds) {
        const stageLabel = round.label || SAMPLE_STAGE_LABELS[round.stage] || round.stage;
        const prefix = `R${round.roundNumber} ${stageLabel}`;
        headers.push(
          safeText(`${prefix} Spec`),
          safeText(`${prefix} Measured`),
          safeText(`${prefix} Variance`),
          safeText(`${prefix} Requested Spec`),
        );
      }

      const bannerTitle = `Fit Progression — Size ${sz}${sz === baseCode ? ' (Base Size)' : ''}`;
      styleSectionBanner(progWs, bannerTitle, headers.length);
      styleHeaderRow(progWs.addRow(headers));

      for (const progRow of sizeMatrix.rows) {
        const rowNum = progWs.rowCount + 1;
        const values: ExcelJS.CellValue[] = [
          safeText(progRow.pomCode),
          safeText(progRow.pomName),
          progRow.unit,
          progRow.toleranceMinus !== null ? progRow.toleranceMinus : '',
          progRow.tolerancePlus !== null ? progRow.tolerancePlus : '',
        ];

        const cellStatuses: Array<{ colIdx: number; status: string }> = [];
        progRow.cells.forEach((cell, roundIdx) => {
          const specColIdx = 6 + roundIdx * 4;
          const measColIdx = specColIdx + 1;
          const varColIdx = specColIdx + 2;
          const specColLetter = colIndexToLetter(specColIdx);
          const measColLetter = colIndexToLetter(measColIdx);

          if (!cell.sizeMeasuredInRound) {
            values.push('', '', '', '');
            return;
          }

          const hasBoth =
            typeof cell.specValue === 'number' &&
            Number.isFinite(cell.specValue) &&
            typeof cell.measuredValue === 'number' &&
            Number.isFinite(cell.measuredValue);
          const varianceCell: ExcelJS.CellValue = hasBoth
            ? {
                formula: `ROUND(${measColLetter}${rowNum}-${specColLetter}${rowNum},4)`,
                result:
                  cell.deviation ?? Number(((cell.measuredValue as number) - (cell.specValue as number)).toFixed(4)),
              }
            : '';

          values.push(
            cell.specValue !== null ? cell.specValue : '',
            cell.measuredValue !== null ? cell.measuredValue : '',
            varianceCell,
            cell.requestedSpecValue !== null ? cell.requestedSpecValue : '',
          );

          if (cell.status === 'over' || cell.status === 'under' || cell.status === 'within') {
            cellStatuses.push({ colIdx: varColIdx, status: cell.status });
          }
        });

        const addedRow = progWs.addRow(values);
        for (const { colIdx, status } of cellStatuses) {
          const targetCell = addedRow.getCell(colIdx);
          if (status === 'over' || status === 'under') {
            targetCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFDAD6' } };
            targetCell.font = { bold: true, color: { argb: 'FF93000A' } };
          } else if (status === 'within') {
            targetCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEBF5DF' } };
            targetCell.font = { color: { argb: 'FF2B4E30' } };
          }
        }
      }
    });

    progWs.views = [{ state: 'frozen', xSplit: 2, ySplit: 2 }];
    autoFitColumns(progWs, 10, 32);
  }

  if (options.costingSheet) {
    appendCostingAndMrpWorksheets(wb, graded, options.costingSheet, options.costingAudience ?? 'brand');
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer as ArrayBuffer);
}

function appendCostingAndMrpWorksheets(
  wb: ExcelJS.Workbook,
  project: TechPackProject,
  rawSheet: CostingSheetLike,
  mode: CostingAudience,
): void {
  const sheet: CostingSheetLike = mode === 'brand' ? toBrandCostingSheet(rawSheet) : rawSheet;
  const result = computeCosting(sheet, project);
  const isPoSynced = result.orderQuantitySource === 'po' && result.poGrandTotal > 0;
  const isStaff = mode === 'staff' && 'labourCmt' in sheet;

  // =========================================================================
  // COSTING SUMMARY & COLOURWAY BREAKDOWN
  // =========================================================================
  const costWs = wb.addWorksheet('Costing Summary', {
    properties: { tabColor: { argb: 'FF1D1F1A' } },
  });
  styleSectionBanner(
    costWs,
    `${isStaff ? 'Costing Summary (Staff Only)' : 'Target Costing Summary'} — ${project.style.styleCode}`,
    8,
  );
  costWs.addRow(['Style code', safeText(project.style.styleCode), 'Style name', safeText(project.style.styleName)]);
  costWs.addRow([
    'Cost currency',
    safeText(sheet.costCurrency),
    'Quote currency',
    safeText(sheet.quoteCurrency),
    'Exchange rate',
    sheet.exchangeRate ?? '',
    'Rate date',
    safeText(sheet.exchangeRateDate ?? ''),
  ]);
  costWs.addRow([
    'Order quantity source',
    isPoSynced ? 'PO size run' : 'Manual',
    'Order quantity (pcs)',
    result.effectiveOrderQuantity ?? '',
  ]);
  costWs.addRow([]);

  styleSectionBanner(costWs, 'Materials & Trims Cost Breakdown', 6);
  const matHeaderRow = costWs.addRow([
    'Component / line',
    isPoSynced ? 'Weighted avg consumption' : 'Consumption',
    'Unit',
    'Waste %',
    `Unit price (${sheet.costCurrency})`,
    `Line cost (${sheet.costCurrency})`,
  ]);
  styleHeaderRow(matHeaderRow);

  const matFirstRow = matHeaderRow.number + 1;
  for (let i = 0; i < sheet.materialLines.length; i += 1) {
    const line = sheet.materialLines[i];
    const lineResult = result.lines[i];
    const effCons = lineResult?.effectiveConsumption ?? line.consumption;
    const rowNum = costWs.rowCount + 1;
    const lineCostCell: ExcelJS.CellValue =
      effCons !== null && line.unitPrice !== null && lineResult?.cost !== null
        ? {
            formula: `B${rowNum}*(1+D${rowNum}/100)*E${rowNum}`,
            result: roundMoney(lineResult.cost),
          }
        : '';
    costWs.addRow([
      safeText(line.description),
      effCons !== null ? Math.round(effCons * 10_000) / 10_000 : '',
      safeText(line.unit),
      line.wastePct,
      line.unitPrice ?? '',
      lineCostCell,
    ]);
  }
  const matLastRow = costWs.rowCount;
  const hasMatRows = sheet.materialLines.length > 0 && matLastRow >= matFirstRow;
  const matTotalRow = costWs.addRow([
    'Materials total',
    '',
    '',
    '',
    '',
    hasMatRows
      ? { formula: `SUM(F${matFirstRow}:F${matLastRow})`, result: roundMoney(result.materials) }
      : roundMoney(result.materials),
  ]);
  matTotalRow.font = { bold: true };

  costWs.addRow([]);
  styleSectionBanner(costWs, 'Garment Cost & Pricing Rollup', 3);
  styleHeaderRow(costWs.addRow(['Metric', 'Value', 'Currency / Unit']));
  costWs.addRow(['Materials', roundMoney(result.materials), safeText(sheet.costCurrency)]);
  costWs.addRow(['Direct cost', roundMoney(result.direct), safeText(sheet.costCurrency)]);
  if (isStaff) {
    costWs.addRow(['Overhead', roundMoney(result.overhead), safeText(sheet.costCurrency)]);
    costWs.addRow(['Cost per garment', roundMoney(result.cost), safeText(sheet.costCurrency)]);
    costWs.addRow([`Target price (${sheet.costCurrency})`, roundMoney(result.price), safeText(sheet.costCurrency)]);
    if (result.quotePrice !== null) {
      costWs.addRow([
        `${isPoSynced ? 'Weighted FOB' : 'Target price'} (${sheet.quoteCurrency})`,
        roundMoney(result.quotePrice),
        safeText(sheet.quoteCurrency),
      ]);
    }
  } else {
    costWs.addRow([
      `${isPoSynced ? 'Weighted FOB' : 'Base unit FOB'} (${result.landedCurrency})`,
      roundMoney(result.baseUnitFob),
      safeText(result.landedCurrency),
    ]);
    costWs.addRow([
      `Base duty (${result.landedCurrency})`,
      roundMoney(result.baseDutyAmount),
      safeText(result.landedCurrency),
    ]);
    costWs.addRow([
      `Landed cost (${result.landedCurrency})`,
      roundMoney(result.baseLandedCost),
      safeText(result.landedCurrency),
    ]);
  }

  // Colourway Cost Summary section
  if (result.colorwaySummaries.length > 0) {
    costWs.addRow([]);
    const cwHeaders = [
      'Colourway',
      'Code',
      'Order qty (pcs)',
      `Unit materials (${sheet.costCurrency})`,
      `Unit FOB (${result.landedCurrency})`,
      `Unit landed (${result.landedCurrency})`,
      `Order FOB total (${result.landedCurrency})`,
      `Order landed total (${result.landedCurrency})`,
    ];
    styleSectionBanner(costWs, 'Colourway Cost Summary', cwHeaders.length);
    const cwHeaderRow = costWs.addRow(cwHeaders);
    styleHeaderRow(cwHeaderRow);

    const cwFirstRow = cwHeaderRow.number + 1;
    let totalOrderFob = 0;
    let totalOrderLanded = 0;
    let totalCwQty = 0;
    for (const cw of result.colorwaySummaries) {
      const rowNum = costWs.rowCount + 1;
      totalCwQty += cw.quantity;
      totalOrderFob += cw.orderFobTotal;
      totalOrderLanded += cw.orderLandedTotal;
      costWs.addRow([
        safeText(cw.name),
        safeText(cw.code),
        cw.quantity,
        roundMoney(cw.unitMaterials),
        roundMoney(cw.unitFob),
        roundMoney(cw.unitLandedCost),
        { formula: `C${rowNum}*E${rowNum}`, result: roundMoney(cw.orderFobTotal) },
        { formula: `C${rowNum}*F${rowNum}`, result: roundMoney(cw.orderLandedTotal) },
      ]);
    }
    const cwLastRow = costWs.rowCount;
    const cwTotalRow = costWs.addRow([
      'TOTAL',
      '',
      { formula: `SUM(C${cwFirstRow}:C${cwLastRow})`, result: totalCwQty },
      roundMoney(result.materials),
      roundMoney(result.baseUnitFob),
      roundMoney(result.baseLandedCost),
      { formula: `SUM(G${cwFirstRow}:G${cwLastRow})`, result: roundMoney(totalOrderFob) },
      { formula: `SUM(H${cwFirstRow}:H${cwLastRow})`, result: roundMoney(totalOrderLanded) },
    ]);
    cwTotalRow.font = { bold: true };
  }

  // MOQ Tiers section
  if (result.moqTiers.length > 0) {
    costWs.addRow([]);
    const moqHeaders = [
      'MOQ tier',
      'Min qty',
      `Unit FOB (${result.landedCurrency})`,
      `Duty (${result.landedCurrency})`,
      `Landed cost (${result.landedCurrency})`,
      `Order FOB total (${result.landedCurrency})`,
      `Order landed total (${result.landedCurrency})`,
    ];
    styleSectionBanner(costWs, 'MOQ Quantity Break Tiers', moqHeaders.length);
    styleHeaderRow(costWs.addRow(moqHeaders));
    for (const tier of result.moqTiers) {
      const rowNum = costWs.rowCount + 1;
      costWs.addRow([
        safeText(tier.label || `${tier.minQuantity} pcs`),
        tier.minQuantity,
        roundMoney(tier.unitFob),
        roundMoney(tier.dutyAmount),
        roundMoney(tier.landedCost),
        { formula: `B${rowNum}*C${rowNum}`, result: roundMoney(tier.totalOrderFob) },
        { formula: `B${rowNum}*E${rowNum}`, result: roundMoney(tier.totalOrderLanded) },
      ]);
    }
  }

  costWs.views = [{ state: 'frozen', ySplit: 1 }];
  autoFitColumns(costWs, 12, 38);

  // =========================================================================
  // MATERIAL REQUIREMENTS (MRP) PURCHASING SHEET
  // =========================================================================
  const mrpWs = wb.addWorksheet('Material Requirements (MRP)', {
    properties: { tabColor: { argb: 'FFCDF345' } },
  });
  const mrpHeaders = [
    'Component',
    'Colourway / shade',
    'Garment qty',
    'Unit',
    'Net qty',
    'Waste %',
    'Gross order qty',
    `Unit price (${sheet.costCurrency})`,
    `Estimated spend (${sheet.costCurrency})`,
  ];
  styleSectionBanner(
    mrpWs,
    `Material Requirements (MRP) — ${project.style.styleCode}${result.effectiveOrderQuantity ? ` (${result.effectiveOrderQuantity} pcs)` : ''}`,
    mrpHeaders.length,
  );
  const mrpHeaderRow = mrpWs.addRow(mrpHeaders);
  styleHeaderRow(mrpHeaderRow);

  const mrpFirstRow = mrpHeaderRow.number + 1;
  for (const mrp of result.mrpRows) {
    const rowNum = mrpWs.rowCount + 1;
    const shadeDisplay =
      mrp.shadeMapping && mrp.shadeMapping.toLowerCase() !== mrp.colorwayLabel.toLowerCase()
        ? `${mrp.colorwayLabel} · ${mrp.shadeMapping}`
        : mrp.colorwayLabel;
    const grossFormula: ExcelJS.CellFormulaValue = {
      formula: `E${rowNum}*(1+F${rowNum}/100)`,
      result: roundMoney(mrp.grossQuantity),
    };
    const spendCell: ExcelJS.CellValue =
      mrp.unitPrice !== null && mrp.estimatedSpend !== null
        ? {
            formula: `G${rowNum}*H${rowNum}`,
            result: roundMoney(mrp.estimatedSpend),
          }
        : '';
    mrpWs.addRow([
      safeText(mrp.componentName),
      safeText(shadeDisplay),
      mrp.garmentQuantity,
      safeText(mrp.unit),
      roundMoney(mrp.netQuantity),
      mrp.wastePct,
      grossFormula,
      mrp.unitPrice ?? '',
      spendCell,
    ]);
  }
  const mrpLastRow = mrpWs.rowCount;
  if (result.mrpRows.length > 0 && mrpLastRow >= mrpFirstRow) {
    const mrpTotalRow = mrpWs.addRow([
      'TOTAL MRP SPEND',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      {
        formula: `SUM(I${mrpFirstRow}:I${mrpLastRow})`,
        result: roundMoney(result.totalMrpSpend),
      },
    ]);
    mrpTotalRow.font = { bold: true };
  }

  mrpWs.views = [{ state: 'frozen', ySplit: 2 }];
  autoFitColumns(mrpWs, 12, 38);
}

/**
 * Generates a dedicated Costing & Material Requirements (MRP) Excel workbook (`.xlsx`)
 * with live Excel formulas for weighted unit costs, colourway summaries, and gross purchasing quantities.
 * Brand mode strictly redacts internal factory labour, overhead, margin, and staff notes.
 */
export async function buildCostingExcelWorkbook(
  project: TechPackProject,
  sheet: CostingSheetLike,
  mode: CostingAudience = 'staff',
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RUN APPAREL Tech Pack Studio';
  wb.created = new Date();
  wb.subject = `${project.style.styleCode} — ${mode === 'brand' ? 'Target Costing & MRP' : 'Costing & MRP'}`;

  appendCostingAndMrpWorksheets(wb, project, sheet, mode);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer as ArrayBuffer);
}

/**
 * Generates an RFC-4180 UTF-8 CSV Bill of Materials covering all fabrics, layers,
 * trims, and BOM entries, with formula-injection neutralization and supplier privacy.
 */
export function buildBomCsv(rawProject: TechPackProject, options: StructuredExportOptions = {}): string {
  const showSupplierNames = options.showSupplierNames ?? true;
  const project = mergeFactoryOverlayIntoProject(rawProject, options.factoryOverlay);

  const headers = [
    'Code',
    'Class',
    'Layer / Category',
    'Name',
    'Placement',
    'Fibre Mix / Spec',
    'Weight (GSM)',
    'Cuttable Width',
    'Consumption',
    'Unit',
    'Waste %',
    ...(showSupplierNames ? ['Supplier'] : []),
    'Notes',
  ];

  const rows: string[][] = [headers.map((h) => csvCell(h))];
  const coveredCodes = new Set<string>();

  for (const mat of project.materials ?? []) {
    const normCode = mat.materialCode.trim().toUpperCase();
    coveredCodes.add(normCode);
    const linkedBom = project.bomEntries.find(
      (b) => b.materialId === mat.id || b.partCode.trim().toUpperCase() === normCode,
    );
    const cls = mat.materialClass === 'trim' ? 'Trim / Hardware' : 'Fabric';
    const layer =
      mat.materialClass === 'trim'
        ? mat.materialType.replace(/_/g, ' ')
        : mat.garmentLayer
          ? (GARMENT_LAYER_LABELS[mat.garmentLayer] ?? mat.garmentLayer)
          : 'Outer shell';
    const trimDetailParts = [
      mat.trimSpecs?.customSubtypeLabel || (mat.trimSpecs?.subtype ? TRIM_SUBTYPE_LABELS[mat.trimSpecs.subtype] : ''),
      mat.trimSpecs?.sizeOrGauge,
      mat.trimSpecs?.lengthSpec,
      mat.trimSpecs?.finishNote,
      mat.colorOrShadeNote,
    ].filter(Boolean);
    const spec =
      mat.materialClass === 'trim'
        ? trimDetailParts.join(' · ') || mat.finishTreatment
        : formatFibreMix(mat) || mat.finishTreatment;
    const widthStr =
      mat.usableWidth?.value !== null && mat.usableWidth?.value !== undefined
        ? `${mat.usableWidth.value} ${mat.widthUnit ?? 'cm'}`
        : '';
    const weightGsmVal =
      mat.weightSpec?.value !== null && mat.weightSpec?.value !== undefined
        ? mat.weightUnit === 'oz_yd2'
          ? convertFabricWeight(mat.weightSpec.value, 'oz_yd2', 'gsm')
          : mat.weightSpec.value
        : '';

    rows.push([
      csvCell(mat.materialCode),
      csvCell(cls),
      csvCell(layer),
      csvCell(mat.materialName),
      csvCell(linkedBom?.placement || mat.placementUsage || ''),
      csvCell(spec),
      csvCell(weightGsmVal),
      csvCell(widthStr),
      csvCell(linkedBom?.consumptionPerUnit?.value ?? ''),
      csvCell(linkedBom?.consumptionUnit ?? ''),
      csvCell(linkedBom?.wasteAllowancePct?.value ?? ''),
      ...(showSupplierNames ? [csvCell(mat.supplierRef || linkedBom?.supplierRef || '')] : []),
      csvCell(mat.notes || linkedBom?.notes || ''),
    ]);
  }

  for (const bom of project.bomEntries) {
    const normCode = bom.partCode.trim().toUpperCase();
    if (coveredCodes.has(normCode)) continue;
    rows.push([
      csvCell(bom.partCode),
      csvCell('BOM Item'),
      csvCell(bom.customPartCategoryLabel || bom.componentCategory.replace(/_/g, ' ')),
      csvCell(bom.componentName),
      csvCell(bom.placement),
      csvCell([bom.composition.value, bom.finishAndPerformance].filter(Boolean).join(' · ')),
      csvCell(bom.weightSpec.value ?? ''),
      csvCell(bom.widthSpec.value ?? ''),
      csvCell(bom.consumptionPerUnit.value ?? ''),
      csvCell(bom.consumptionUnit),
      csvCell(bom.wasteAllowancePct?.value ?? ''),
      ...(showSupplierNames ? [csvCell(bom.supplierRef)] : []),
      csvCell(bom.notes),
    ]);
  }

  return `\uFEFF${rows.map((r) => r.join(',')).join('\r\n')}\r\n`;
}

/**
 * Generates an RFC-4180 UTF-8 CSV Points of Measure (POM) graded measurement table
 * covering all active sizes, tolerances, units, and notes, with formula-injection neutralization.
 */
export function buildPomCsv(rawProject: TechPackProject, options: StructuredExportOptions = {}): string {
  const merged = mergeFactoryOverlayIntoProject(rawProject, options.factoryOverlay);
  const recalculatedPoms = recalculateAllProjectPoms(
    merged.pointsOfMeasure,
    merged.sizeSystem.sizes,
    'pom_csv_export',
    merged.revisionNumber,
  ).poms;
  const graded: TechPackProject = { ...merged, pointsOfMeasure: recalculatedPoms };
  const activeSizes = graded.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const unit = graded.baseMeasurementUnit;
  const baseSizeCode = graded.sizeSystem.sizes.find((s) => s.isBaseSize)?.code ?? activeSizes[0]?.code ?? '';

  const headers = [
    'Code',
    'Measurement',
    'Group',
    'How to measure',
    `Unit (${unit})`,
    `Tol - (${unit})`,
    `Tol + (${unit})`,
    ...activeSizes.map((s) => `${s.code} (${unit})`),
    ...(unit === 'in' ? [`Base (${baseSizeCode}) fraction`] : []),
    'Notes',
  ];

  const rows: string[][] = [headers.map((h) => csvCell(h))];

  for (const pom of graded.pointsOfMeasure) {
    const baseSizeVal = pom.gradedValues[baseSizeCode]?.value ?? pom.baseSizeValue.value ?? null;
    rows.push([
      csvCell(pom.pomCode),
      csvCell(pom.name),
      csvCell(pom.applicableComponent ?? pom.measurementLocation ?? ''),
      csvCell(pom.measurementMethod ?? ''),
      csvCell(pom.unit),
      csvCell(pom.toleranceMinus.value !== null ? pom.toleranceMinus.value : ''),
      csvCell(pom.tolerancePlus.value !== null ? pom.tolerancePlus.value : ''),
      ...activeSizes.map((s) => {
        const val =
          s.code === baseSizeCode
            ? (pom.gradedValues[s.code]?.value ?? pom.baseSizeValue.value)
            : pom.gradedValues[s.code]?.value;
        return csvCell(typeof val === 'number' && Number.isFinite(val) ? val : '');
      }),
      ...(unit === 'in' ? [csvCell(typeof baseSizeVal === 'number' ? formatImperialFraction(baseSizeVal) : '')] : []),
      csvCell(pom.notes),
    ]);
  }

  return `\uFEFF${rows.map((r) => r.join(',')).join('\r\n')}\r\n`;
}

/**
 * Generates a multi-style Collection Summary Excel workbook (`.xlsx`) combining
 * style metadata, main fabric, colourways, size range, and PO unit rollups with live SUM formulas.
 */
export async function buildCollectionSummaryWorkbook(
  entries: CollectionSummaryEntry[],
  options: { title?: string } = {},
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'RUN APPAREL Tech Pack Studio';
  wb.created = new Date();
  const title = (options.title ?? '').trim() || 'Collection Overview';
  wb.subject = title;

  const anyShowSupplier = entries.some((e) => e.showSupplierNames);

  // =========================================================================
  // 1. COLLECTION OVERVIEW
  // =========================================================================
  const ws = wb.addWorksheet('Collection Overview', {
    properties: { tabColor: { argb: 'FF1D1F1A' } },
  });
  const headers = [
    'Style code',
    'Style name',
    'Category',
    'Season / Collection',
    'Folder',
    'Revision',
    'Status',
    'Unit',
    'Base size',
    'Size range',
    'Colourways',
    'Main fabric',
    ...(anyShowSupplier ? ['Main fabric supplier'] : []),
    'PO total units',
    'Last updated',
  ];
  styleSectionBanner(ws, `${title} (${entries.length} ${entries.length === 1 ? 'style' : 'styles'})`, headers.length);
  const headerRow = ws.addRow(headers);
  styleHeaderRow(headerRow);

  const firstDataRow = headerRow.number + 1;
  let grandPoTotal = 0;

  for (const entry of entries) {
    const merged = mergeFactoryOverlayIntoProject(entry.project, entry.factoryOverlay);
    const activeSizes = merged.sizeSystem.sizes.filter((s) => s.applicable !== false);
    const baseSizeCode = merged.sizeSystem.sizes.find((s) => s.isBaseSize)?.code ?? activeSizes[0]?.code ?? '';
    const mainFabric = (merged.materials ?? []).find((m) => m.materialClass !== 'trim');
    const fabricDesc = mainFabric
      ? [
          mainFabric.materialName,
          formatFibreMix(mainFabric),
          mainFabric.weightSpec?.value !== null && mainFabric.weightSpec?.value !== undefined
            ? `${mainFabric.weightSpec.value} ${mainFabric.weightUnit === 'oz_yd2' ? 'oz/yd²' : 'GSM'}`
            : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
    const poSummary = summarizeOrderQuantities(merged);
    grandPoTotal += poSummary.grandTotal;
    const categoryLabel =
      merged.style.categoryId === 'custom_category' && merged.style.customCategoryName
        ? merged.style.customCategoryName
        : (PRODUCT_CATEGORY_CATALOG[merged.style.categoryId]?.label ?? merged.style.categoryId);

    ws.addRow([
      safeText(merged.style.styleCode),
      safeText(merged.style.styleName),
      safeText(categoryLabel),
      safeText(merged.style.seasonOrCollection),
      safeText(merged.organization.folder),
      safeText(`${merged.revisionLabel} (Rev #${merged.revisionNumber})`),
      safeText(merged.lifecycleState.replace(/_/g, ' ')),
      formatMeasurementUnitLabel(merged.baseMeasurementUnit),
      safeText(baseSizeCode),
      safeText(activeSizes.map((s) => s.code).join(', ')),
      safeText(merged.colorways.map((c) => c.name || c.code).join(', ')),
      safeText(fabricDesc),
      ...(anyShowSupplier ? [formatSupplier(mainFabric?.supplierRef, entry.showSupplierNames)] : []),
      poSummary.grandTotal,
      safeText(merged.updatedAt.slice(0, 10)),
    ]);
  }

  const lastDataRow = ws.rowCount;
  const poColIdx = headers.indexOf('PO total units') + 1;
  const poColLetter = colIndexToLetter(poColIdx);
  if (entries.length > 0 && lastDataRow >= firstDataRow) {
    const totalRowValues: Array<ExcelJS.CellValue> = new Array(headers.length).fill('');
    totalRowValues[0] = 'TOTAL';
    totalRowValues[1] = `${entries.length} ${entries.length === 1 ? 'style' : 'styles'}`;
    totalRowValues[poColIdx - 1] = {
      formula: `SUM(${poColLetter}${firstDataRow}:${poColLetter}${lastDataRow})`,
      result: grandPoTotal,
    };
    const totalRow = ws.addRow(totalRowValues);
    totalRow.font = { bold: true };
  }
  ws.views = [{ state: 'frozen', ySplit: 2, xSplit: 2 }];
  autoFitColumns(ws, 12, 42);

  // =========================================================================
  // 2. PO ROLLUP BY COLOURWAY
  // =========================================================================
  const poWs = wb.addWorksheet('PO Rollup', {
    properties: { tabColor: { argb: 'FFCDF345' } },
  });
  const poHeaders = ['Style code', 'Style name', 'Colour code', 'Colourway', 'Units'];
  styleSectionBanner(poWs, 'Order Quantities Rollup by Style & Colourway', poHeaders.length);
  const poHeaderRow = poWs.addRow(poHeaders);
  styleHeaderRow(poHeaderRow);

  const poFirstRow = poHeaderRow.number + 1;
  let poRollupTotal = 0;

  for (const entry of entries) {
    const merged = mergeFactoryOverlayIntoProject(entry.project, entry.factoryOverlay);
    const poSummary = summarizeOrderQuantities(merged);
    if (merged.colorways.length === 0) {
      poWs.addRow([safeText(merged.style.styleCode), safeText(merged.style.styleName), '', '(No colourways)', 0]);
      continue;
    }
    for (const cw of merged.colorways) {
      const units = poSummary.byColorway[cw.id] ?? 0;
      poRollupTotal += units;
      poWs.addRow([
        safeText(merged.style.styleCode),
        safeText(merged.style.styleName),
        safeText(cw.code),
        safeText(cw.name),
        units,
      ]);
    }
  }

  const poLastRow = poWs.rowCount;
  if (poLastRow >= poFirstRow) {
    const totalRow = poWs.addRow([
      'TOTAL',
      '',
      '',
      '',
      {
        formula: `SUM(E${poFirstRow}:E${poLastRow})`,
        result: poRollupTotal,
      },
    ]);
    totalRow.font = { bold: true };
  }
  poWs.views = [{ state: 'frozen', ySplit: 2 }];
  autoFitColumns(poWs, 12, 38);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer as ArrayBuffer);
}

export interface RfqExportOptions {
  quoteDeadline?: string;
  targetIncoterm?: string;
  notes?: string;
}

/**
 * Generates a formatted Cost Sheet Excel workbook (.xlsx) with live SUM and PRODUCT
 * formulas mirroring `computeCosting`. Brand-mode exports strictly enforce
 * `BrandCostingSheetSchema` stripping so internal labour, overhead, margin, and staff
 * notes are never written to the workbook.
 */
export async function buildCostSheetExcelWorkbook(
  project: TechPackProject,
  rawSheet: CostingSheetLike,
  audience: CostingAudience = 'brand',
): Promise<Uint8Array> {
  const isStaff = audience === 'staff';
  const sheet: CostingSheetLike = isStaff ? rawSheet : toBrandCostingSheet(rawSheet);
  const staffSheet = isStaff ? (sheet as CostingSheet) : null;
  const result = computeCosting(sheet);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'RUN APPAREL Tech Pack Studio';
  wb.created = new Date();
  wb.title = `${project.style.styleCode} Cost Sheet`;

  const ws = wb.addWorksheet('Cost Sheet', {
    properties: { tabColor: { argb: 'FF1D1F1A' } },
  });

  // Header & Metadata
  styleSectionBanner(
    ws,
    `${isStaff ? 'Cost Sheet (Internal)' : 'Target Cost Sheet'} — ${project.style.styleCode} ${project.style.styleName}`.trim(),
    7,
  );
  ws.addRow(['Style code', safeText(project.style.styleCode), '', 'Cost currency', safeText(sheet.costCurrency)]);
  ws.addRow(['Style name', safeText(project.style.styleName), '', 'Quote currency', safeText(sheet.quoteCurrency)]);
  const fxRow = ws.addRow([
    'Season',
    safeText(project.style.seasonOrCollection),
    '',
    `Exchange rate (${sheet.costCurrency} / 1 ${sheet.quoteCurrency})`,
    sheet.exchangeRate ?? '',
  ]);
  ws.addRow([
    'Order quantity',
    sheet.orderQuantity ?? summarizeOrderQuantities(project).grandTotal,
    '',
    'Rate date',
    safeText(sheet.exchangeRateDate ?? ''),
  ]);
  ws.addRow([]);

  // Material Lines Table
  styleSectionBanner(ws, `Materials & Trims (${sheet.costCurrency})`, 7);
  const matHeader = ws.addRow([
    'Description',
    'Consumption',
    'Unit',
    'Waste %',
    `Unit price (${sheet.costCurrency})`,
    `Line cost (${sheet.costCurrency})`,
    'Supplier quote ref',
  ]);
  styleHeaderRow(matHeader);
  const matFirstRow = matHeader.number + 1;

  for (const [idx, line] of sheet.materialLines.entries()) {
    const rowNum = ws.rowCount + 1;
    const computedCost = result.lines[idx]?.cost;
    const lineCostCell: ExcelJS.CellValue =
      line.consumption !== null && line.unitPrice !== null && computedCost !== null && computedCost !== undefined
        ? {
            formula: `PRODUCT(B${rowNum},1+D${rowNum}/100,E${rowNum})`,
            result: roundMoney(computedCost),
          }
        : '';
    ws.addRow([
      safeText(line.description),
      line.consumption ?? '',
      safeText(line.unit),
      line.wastePct,
      line.unitPrice ?? '',
      lineCostCell,
      safeText(line.supplierQuoteRef),
    ]);
  }
  const matLastRow = ws.rowCount;
  const hasMatRows = sheet.materialLines.length > 0 && matLastRow >= matFirstRow;
  const matTotalRow = ws.addRow([
    'Materials Total',
    '',
    '',
    '',
    '',
    hasMatRows
      ? {
          formula: `SUM(F${matFirstRow}:F${matLastRow})`,
          result: roundMoney(result.materials),
        }
      : roundMoney(result.materials),
    '',
  ]);
  matTotalRow.font = { bold: true };
  ws.addRow([]);

  // Direct Costs & Summary
  styleSectionBanner(ws, `Costing Summary (${sheet.costCurrency})`, 7);
  const summaryHeader = ws.addRow(['Cost Component', 'Amount', 'Currency / Unit']);
  styleHeaderRow(summaryHeader);

  const directStartRow = ws.rowCount + 1;
  ws.addRow([
    'Materials total',
    { formula: `F${matTotalRow.number}`, result: roundMoney(result.materials) },
    safeText(sheet.costCurrency),
  ]);
  if (staffSheet) {
    ws.addRow(['Cut, make and trim (labour)', staffSheet.labourCmt ?? 0, safeText(sheet.costCurrency)]);
  }
  ws.addRow(['Washing and finishing', sheet.washingFinishing ?? 0, safeText(sheet.costCurrency)]);
  ws.addRow(['Print and embroidery', sheet.embellishment ?? 0, safeText(sheet.costCurrency)]);
  ws.addRow(['Packaging', sheet.packaging ?? 0, safeText(sheet.costCurrency)]);
  ws.addRow(['Testing', sheet.testing ?? 0, safeText(sheet.costCurrency)]);
  ws.addRow(['Other direct costs', sheet.otherDirect ?? 0, safeText(sheet.costCurrency)]);
  const directEndRow = ws.rowCount;

  const directTotalRow = ws.addRow([
    'Direct Cost Total',
    {
      formula: `SUM(B${directStartRow}:B${directEndRow})`,
      result: roundMoney(result.direct),
    },
    safeText(sheet.costCurrency),
  ]);
  directTotalRow.font = { bold: true };

  if (staffSheet) {
    const overheadPctRow = ws.addRow(['Overhead %', staffSheet.overheadPct, '%']);
    const overheadAmtRow = ws.addRow([
      'Overhead amount',
      {
        formula: `PRODUCT(B${directTotalRow.number},B${overheadPctRow.number}/100)`,
        result: roundMoney(result.overhead),
      },
      safeText(sheet.costCurrency),
    ]);
    const costPerGarmentRow = ws.addRow([
      'Cost per garment',
      {
        formula: `SUM(B${directTotalRow.number},B${overheadAmtRow.number})`,
        result: roundMoney(result.cost),
      },
      safeText(sheet.costCurrency),
    ]);
    costPerGarmentRow.font = { bold: true };

    const marginPctRow = ws.addRow(['Margin on price %', staffSheet.marginPct, '%']);
    const priceFormula =
      staffSheet.marginPct > 0
        ? `B${costPerGarmentRow.number}/(1-B${marginPctRow.number}/100)`
        : `B${costPerGarmentRow.number}`;
    const targetPriceRow = ws.addRow([
      `Target selling price (${sheet.costCurrency})`,
      { formula: priceFormula, result: roundMoney(result.price) },
      safeText(sheet.costCurrency),
    ]);
    targetPriceRow.font = { bold: true };

    if (sheet.exchangeRate && result.quotePrice !== null) {
      const quotePriceRow = ws.addRow([
        `Target selling price (${sheet.quoteCurrency})`,
        {
          formula: `B${targetPriceRow.number}/E${fxRow.number}`,
          result: roundMoney(result.quotePrice),
        },
        safeText(sheet.quoteCurrency),
      ]);
      quotePriceRow.font = { bold: true };
    }
  } else {
    const baseFobCell: ExcelJS.CellValue =
      sheet.exchangeRate && sheet.costCurrency !== sheet.quoteCurrency
        ? {
            formula: `B${directTotalRow.number}/E${fxRow.number}`,
            result: roundMoney(result.baseUnitFob),
          }
        : {
            formula: `B${directTotalRow.number}`,
            result: roundMoney(result.baseUnitFob),
          };
    const baseFobRow = ws.addRow([
      `Base unit FOB (${result.landedCurrency})`,
      baseFobCell,
      safeText(result.landedCurrency),
    ]);
    const freightRow = ws.addRow([
      'Freight per unit',
      sheet.landedCosts?.freightPerUnit ?? 0,
      safeText(result.landedCurrency),
    ]);
    const dutyPctRow = ws.addRow(['Import duty %', sheet.landedCosts?.dutyPct ?? 0, '%']);
    const dutyAmtRow = ws.addRow([
      'Duty per unit',
      {
        formula: `PRODUCT(B${baseFobRow.number},B${dutyPctRow.number}/100)`,
        result: roundMoney(result.baseDutyAmount),
      },
      safeText(result.landedCurrency),
    ]);
    const insuranceRow = ws.addRow([
      'Insurance per unit',
      sheet.landedCosts?.insurancePerUnit ?? 0,
      safeText(result.landedCurrency),
    ]);
    const landedRow = ws.addRow([
      `Base landed cost (${result.landedCurrency})`,
      {
        formula: `SUM(B${baseFobRow.number},B${freightRow.number},B${dutyAmtRow.number},B${insuranceRow.number})`,
        result: roundMoney(result.baseLandedCost),
      },
      safeText(result.landedCurrency),
    ]);
    landedRow.font = { bold: true };
  }

  // MOQ Tiers
  if (result.moqTiers.length > 0) {
    ws.addRow([]);
    styleSectionBanner(ws, `MOQ Volume Tiers (${result.landedCurrency})`, 7);
    styleHeaderRow(
      ws.addRow([
        'Tier',
        'Min Qty (pcs)',
        `Unit FOB (${result.landedCurrency})`,
        `Duty (${result.landedCurrency})`,
        `Landed Cost (${result.landedCurrency})`,
        `Order FOB Total (${result.landedCurrency})`,
        `Order Landed Total (${result.landedCurrency})`,
      ]),
    );
    for (const tier of result.moqTiers) {
      const rowNum = ws.rowCount + 1;
      ws.addRow([
        safeText(tier.label || `${tier.minQuantity} pcs`),
        tier.minQuantity,
        roundMoney(tier.unitFob),
        roundMoney(tier.dutyAmount),
        roundMoney(tier.landedCost),
        {
          formula: `PRODUCT(B${rowNum},C${rowNum})`,
          result: roundMoney(tier.totalOrderFob),
        },
        {
          formula: `PRODUCT(B${rowNum},E${rowNum})`,
          result: roundMoney(tier.totalOrderLanded),
        },
      ]);
    }
  }

  // Factory Quotes
  if (sheet.quotes.length > 0) {
    ws.addRow([]);
    styleSectionBanner(ws, `Factory Quotes (${sheet.quoteCurrency})`, 7);
    styleHeaderRow(
      ws.addRow([
        'Vendor / Factory',
        `Quoted Price (${sheet.quoteCurrency})`,
        'Incoterm',
        'MOQ (pcs)',
        'Lead Time (days)',
        'Valid Until',
        'Notes',
      ]),
    );
    for (const q of sheet.quotes) {
      const incoterm = q.incoterm === 'other' && q.customIncotermLabel ? q.customIncotermLabel : q.incoterm;
      ws.addRow([
        safeText(q.party),
        q.price ?? '',
        safeText(incoterm),
        q.moq ?? '',
        q.leadTimeDays ?? '',
        safeText(q.validUntil ?? ''),
        safeText(q.notes),
      ]);
    }
  }

  // Staff-only notes (strictly excluded in brand mode)
  if (staffSheet?.notes.trim()) {
    ws.addRow([]);
    styleSectionBanner(ws, 'Internal Costing Notes', 7);
    ws.addRow([safeText(staffSheet.notes)]);
  }

  ws.views = [{ state: 'frozen', ySplit: 1 }];
  autoFitColumns(ws, 12, 42);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer as ArrayBuffer);
}

/**
 * Generates a formatted RFQ Packet Excel workbook (.xlsx) for external factory quoting.
 * Always strips internal staff fields (`labourCmt`, `overheadPct`, `marginPct`, staff `notes`).
 * Includes active colourway-by-size order quantities with live SUM formulas, BOM material
 * lines with effective consumption PRODUCT formulas, MOQ tiers, delivery notes, and a blank
 * supplier quote response block.
 */
export async function buildRfqPacketExcelWorkbook(
  project: TechPackProject,
  rawSheet: CostingSheetLike,
  options: RfqExportOptions = {},
): Promise<Uint8Array> {
  const brandSheet = toBrandCostingSheet(rawSheet);
  const result = computeCosting(brandSheet);
  const activeSizes = project.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const poSummary = summarizeOrderQuantities(project);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'RUN APPAREL Tech Pack Studio';
  wb.created = new Date();
  wb.title = `${project.style.styleCode} RFQ Packet`;

  const ws = wb.addWorksheet('RFQ Packet', {
    properties: { tabColor: { argb: 'FFCDF345' } },
  });

  const maxSpan = Math.max(6, 2 + activeSizes.length + 1);
  styleSectionBanner(
    ws,
    `Request for Quotation (RFQ) — ${project.style.styleCode} ${project.style.styleName}`.trim(),
    maxSpan,
  );
  ws.addRow([
    'Style code',
    safeText(project.style.styleCode),
    '',
    'Quote currency',
    safeText(brandSheet.quoteCurrency),
  ]);
  ws.addRow([
    'Style name',
    safeText(project.style.styleName),
    '',
    'Target Incoterm',
    safeText(options.targetIncoterm || 'FOB'),
  ]);
  ws.addRow([
    'Season',
    safeText(project.style.seasonOrCollection),
    '',
    'Quote deadline',
    safeText(options.quoteDeadline || 'TBD'),
  ]);
  ws.addRow([
    'Revision',
    safeText(`${project.revisionLabel} (Rev #${project.revisionNumber})`),
    '',
    'Total units (size-run)',
    poSummary.grandTotal,
  ]);
  if (project.orderQuantities?.notes?.trim()) {
    ws.addRow(['Delivery notes', safeText(project.orderQuantities.notes)]);
  }
  if (options.notes?.trim()) {
    ws.addRow(['RFQ instructions', safeText(options.notes)]);
  }
  ws.addRow([]);

  // Colourway x Size Matrix
  const poColsCount = 2 + activeSizes.length + 1;
  styleSectionBanner(ws, 'Order Quantities by Colourway & Size', poColsCount);
  const poHeaderRow = ws.addRow([
    'Colour code',
    'Colourway',
    ...activeSizes.map((s) => safeText(s.code)),
    'Total units',
  ]);
  styleHeaderRow(poHeaderRow);

  const poFirstSizeCol = colIndexToLetter(3);
  const poLastSizeCol = colIndexToLetter(2 + activeSizes.length);
  const poTotalCol = colIndexToLetter(3 + activeSizes.length);
  const poFirstDataRow = poHeaderRow.number + 1;

  for (const cw of project.colorways) {
    const rowMap = project.orderQuantities?.byColorwaySize[cw.id] ?? {};
    const rowNum = ws.rowCount + 1;
    const rowTotal = poSummary.byColorway[cw.id] ?? 0;
    const rowTotalCell: ExcelJS.CellValue =
      activeSizes.length > 0
        ? {
            formula: `SUM(${poFirstSizeCol}${rowNum}:${poLastSizeCol}${rowNum})`,
            result: rowTotal,
          }
        : rowTotal;
    ws.addRow([safeText(cw.code), safeText(cw.name), ...activeSizes.map((s) => rowMap[s.code] ?? 0), rowTotalCell]);
  }
  const poLastDataRow = ws.rowCount;
  const hasPoRows = project.colorways.length > 0 && poLastDataRow >= poFirstDataRow;
  const poTotalRow = ws.addRow([
    'TOTAL',
    `${project.colorways.length} colourway(s)`,
    ...activeSizes.map((s, idx) => {
      const sizeColLetter = colIndexToLetter(3 + idx);
      const sizeSum = poSummary.bySize[s.code] ?? 0;
      return hasPoRows
        ? {
            formula: `SUM(${sizeColLetter}${poFirstDataRow}:${sizeColLetter}${poLastDataRow})`,
            result: sizeSum,
          }
        : sizeSum;
    }),
    hasPoRows
      ? {
          formula: `SUM(${poTotalCol}${poFirstDataRow}:${poTotalCol}${poLastDataRow})`,
          result: poSummary.grandTotal,
        }
      : poSummary.grandTotal,
  ]);
  poTotalRow.font = { bold: true };
  ws.addRow([]);

  // BOM Material Lines (consumption & waste)
  styleSectionBanner(ws, 'Bill of Materials (BOM) — Consumption & Waste', 5);
  styleHeaderRow(ws.addRow(['Material / Component', 'Consumption', 'Unit', 'Waste %', 'Effective Consumption']));
  if (brandSheet.materialLines.length > 0) {
    for (const line of brandSheet.materialLines) {
      const rowNum = ws.rowCount + 1;
      const effectiveCell: ExcelJS.CellValue =
        line.consumption !== null
          ? {
              formula: `PRODUCT(B${rowNum},1+D${rowNum}/100)`,
              result: roundMoney(line.consumption * (1 + line.wastePct / 100)),
            }
          : '';
      ws.addRow([
        safeText(line.description),
        line.consumption ?? '',
        safeText(line.unit),
        line.wastePct,
        effectiveCell,
      ]);
    }
  } else {
    for (const bom of project.bomEntries) {
      const rowNum = ws.rowCount + 1;
      const cons = bom.consumptionPerUnit.value ?? bom.quantityPerUnit?.value ?? null;
      const waste = bom.wasteAllowancePct?.value ?? 0;
      const effectiveCell: ExcelJS.CellValue =
        cons !== null
          ? {
              formula: `PRODUCT(B${rowNum},1+D${rowNum}/100)`,
              result: roundMoney(cons * (1 + waste / 100)),
            }
          : '';
      ws.addRow([
        safeText(`${bom.partCode} ${bom.componentName}`.trim()),
        cons ?? '',
        safeText(bom.consumptionUnit),
        waste,
        effectiveCell,
      ]);
    }
  }

  // MOQ Tiers
  if (result.moqTiers.length > 0) {
    ws.addRow([]);
    styleSectionBanner(ws, 'Requested MOQ Volume Tiers', 4);
    styleHeaderRow(
      ws.addRow(['Tier', 'Min Quantity (pcs)', `Target FOB (${result.landedCurrency})`, 'Supplier Quoted Price']),
    );
    for (const tier of result.moqTiers) {
      ws.addRow([safeText(tier.label || `${tier.minQuantity} pcs`), tier.minQuantity, roundMoney(tier.unitFob), '']);
    }
  }

  // Blank Supplier Quote Response Block
  ws.addRow([]);
  styleSectionBanner(ws, 'Supplier Quote Response (To Be Completed by Vendor)', 4);
  styleHeaderRow(ws.addRow(['Field', 'Supplier Response', 'Notes / Conditions', '']));
  const responseFields = [
    ['Supplier / Factory Name', '', ''],
    [`Quoted Unit Price (${brandSheet.quoteCurrency})`, '', ''],
    ['Quoted Incoterm', '', 'e.g. FOB / CIF / DDP'],
    ['Minimum Order Quantity (MOQ)', '', 'pieces per style / colourway'],
    ['Production Lead Time (days)', '', 'days from fabric/trim approval'],
    ['Quote Valid Until (YYYY-MM-DD)', '', ''],
    ['Payment Terms', '', 'e.g. 30% deposit / 70% before shipment'],
    ['Authorized Name & Signature', '', ''],
  ];
  for (const row of responseFields) {
    ws.addRow(row);
  }

  ws.views = [{ state: 'frozen', ySplit: 1 }];
  autoFitColumns(ws, 12, 42);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer as ArrayBuffer);
}
