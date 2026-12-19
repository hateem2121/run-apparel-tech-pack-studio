import ExcelJS from 'exceljs';
import { PRODUCT_CATEGORY_CATALOG } from './categories';
import { TARGET_MARKET_LABELS } from './complianceSchemas';
import { mergeFactoryOverlayIntoProject } from './factoryOverlayEngine';
import type { FactoryEngineeringOverlay } from './factoryOverlaySchemas';
import { convertFabricWeight, formatImperialFraction, recalculateAllProjectPoms } from './measurementEngine';
import { summarizeOrderQuantities } from './orderQuantities';
import { GARMENT_LAYER_LABELS, type MaterialSpec, type TechPackProject, TRIM_SUBTYPE_LABELS } from './schemas';

export interface StructuredExportOptions {
  factoryOverlay?: FactoryEngineeringOverlay | null;
  showSupplierNames?: boolean;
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

function autoFitColumns(ws: ExcelJS.Worksheet, minWidth = 10, maxWidth = 42): void {
  ws.columns.forEach((col) => {
    let longest = minWidth;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const len = String(cell.value ?? '').length;
      if (len > longest) longest = len;
    });
    col.width = Math.min(maxWidth, Math.max(minWidth, longest + 3));
  });
}

/**
 * Generates a 6-sheet Paper & Ink factory Excel workbook (`.xlsx`) from a TechPackProject.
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
    ['Base measurement unit', unit === 'in' ? 'Inches (in)' : 'Centimetres (cm)'],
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
  const unitTag = unit === 'in' ? 'in' : 'cm';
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

  for (const pom of graded.pointsOfMeasure) {
    const baseSizeVal = pom.gradedValues[baseSizeCode]?.value ?? pom.baseSizeValue.value ?? null;
    const rowValues: Array<string | number> = [
      safeText(pom.pomCode),
      safeText(pom.name),
      safeText(pom.applicableComponent ?? pom.measurementLocation ?? ''),
      safeText(pom.measurementMethod ?? ''),
      pom.unit,
      pom.toleranceMinus.value !== null ? pom.toleranceMinus.value : '',
      pom.tolerancePlus.value !== null ? pom.tolerancePlus.value : '',
      ...activeSizes.map((s) => {
        const val =
          s.code === baseSizeCode
            ? (pom.gradedValues[s.code]?.value ?? pom.baseSizeValue.value)
            : pom.gradedValues[s.code]?.value;
        return typeof val === 'number' && Number.isFinite(val) ? val : '';
      }),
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
  styleHeaderRow(
    colorWs.addRow(['Colour code', 'Colourway', ...activeSizes.map((s) => safeText(s.code)), 'Total units']),
  );
  for (const cw of graded.colorways) {
    const rowMap = graded.orderQuantities?.byColorwaySize[cw.id] ?? {};
    colorWs.addRow([
      safeText(cw.code),
      safeText(cw.name),
      ...activeSizes.map((s) => rowMap[s.code] ?? 0),
      poSummary.byColorway[cw.id] ?? 0,
    ]);
  }
  const totalRow = colorWs.addRow([
    'TOTAL',
    `${graded.colorways.length} colourway(s)`,
    ...activeSizes.map((s) => poSummary.bySize[s.code] ?? 0),
    poSummary.grandTotal,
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
  styleSectionBanner(prodWs, 'Artwork & Decoration', 6);
  styleHeaderRow(prodWs.addRow(['Code', 'Name', 'Method', 'Placement', 'Dimensions', 'Colours & notes']));
  for (const dec of graded.decorationSpecs) {
    prodWs.addRow([
      safeText(dec.code),
      safeText(dec.name),
      safeText(dec.method.replace(/_/g, ' ')),
      safeText(dec.placement),
      safeText(dec.dimensionsSpec.value ?? ''),
      safeText([dec.colorwayNote, dec.productionNotes].filter(Boolean).join(' · ')),
    ]);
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
