import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import type { LibraryImportRowError, LibraryMaterialRecord, LibraryMaterialSpec } from './materialLibrarySchemas';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  GARMENT_LAYER_LABELS,
  type GarmentLayer,
  type MaterialClass,
  TRIM_SUBTYPE_LABELS,
  type TrimSubtype,
} from './schemas';

const MATERIAL_SPREADSHEET_COLUMNS = [
  'material_code',
  'material_name',
  'material_class',
  'garment_layer',
  'trim_subtype',
  'composition',
  'weight_gsm',
  'weight_unit',
  'usable_width',
  'width_unit',
  'supplier_ref',
  'supplier_material_code',
  'default_unit_cost',
  'currency',
  'moq',
  'lead_time_days',
  'finish_treatment',
  'shrinkage',
  'placement_usage',
  'notes',
] as const;

type MaterialSpreadsheetField = (typeof MATERIAL_SPREADSHEET_COLUMNS)[number];

const HEADER_ALIASES: Record<MaterialSpreadsheetField, string[]> = {
  material_code: ['material_code', 'material code', 'code', 'sku', 'item code', 'ref code', 'fabric code', 'trim code'],
  material_name: ['material_name', 'material name', 'name', 'title', 'description', 'fabric name', 'trim name'],
  material_class: ['material_class', 'material class', 'class', 'category', 'type', 'kind'],
  garment_layer: ['garment_layer', 'garment layer', 'layer'],
  trim_subtype: ['trim_subtype', 'trim subtype', 'subtype', 'trim type'],
  composition: ['composition', 'fiber', 'fibre', 'content', 'fiber content', 'fibre content', 'composition summary'],
  weight_gsm: ['weight_gsm', 'weight', 'gsm', 'weight (gsm)', 'fabric weight'],
  weight_unit: ['weight_unit', 'weight unit'],
  usable_width: ['usable_width', 'usable width', 'width', 'cuttable width'],
  width_unit: ['width_unit', 'width unit'],
  supplier_ref: ['supplier_ref', 'supplier', 'mill', 'vendor', 'supplier / mill', 'supplier name'],
  supplier_material_code: [
    'supplier_material_code',
    'supplier code',
    'mill code',
    'vendor code',
    'article',
    'article no',
  ],
  default_unit_cost: ['default_unit_cost', 'unit cost', 'cost', 'price', 'unit price', 'fob price'],
  currency: ['currency', 'curr', 'ccy'],
  moq: ['moq', 'minimum order', 'min order', 'min qty'],
  lead_time_days: ['lead_time_days', 'lead time', 'lead time (days)', 'lead days', 'production days'],
  finish_treatment: ['finish_treatment', 'finish', 'treatment', 'finish / treatment'],
  shrinkage: ['shrinkage', 'shrinkage note', 'shrinkage requirement'],
  placement_usage: ['placement_usage', 'placement', 'usage'],
  notes: ['notes', 'remarks', 'comments'],
};

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s\-/]+/g, ' ')
    .replace(/[^a-z0-9_ ()]/g, '')
    .trim();
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) => part.text ?? '')
        .join('')
        .trim();
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('result' in value && value.result !== undefined && value.result !== null) {
      return String(value.result).trim();
    }
  }
  return '';
}

function parseNumeric(raw: string): number | null {
  const cleaned = raw.replace(/[$,€£¥\s]/g, '').replace(/,/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : Number.NaN;
}

function detectColumnMapping(headers: string[], customMapping?: Record<string, string>): Record<string, string> {
  const detected: Record<string, string> = {};
  const normalizedHeaders = headers.map((h) => ({ raw: h, norm: normalizeHeader(h) }));

  for (const field of MATERIAL_SPREADSHEET_COLUMNS) {
    const customHeader = customMapping?.[field];
    if (customHeader && headers.includes(customHeader)) {
      detected[field] = customHeader;
      continue;
    }
    const aliases = HEADER_ALIASES[field];
    const match = normalizedHeaders.find(
      (h) => h.norm === field || aliases.includes(h.norm) || aliases.includes(h.norm.replace(/_/g, ' ')),
    );
    if (match) {
      detected[field] = match.raw;
    }
  }
  return detected;
}

interface ParsedMaterialImportRow {
  rowNumber: number;
  spec: LibraryMaterialSpec;
}

export interface ParsedMaterialSpreadsheetResult {
  headers: string[];
  detectedMapping: Record<string, string>;
  totalRows: number;
  validRows: ParsedMaterialImportRow[];
  errors: LibraryImportRowError[];
}

export async function parseMaterialSpreadsheet(input: {
  fileName: string;
  buffer: Buffer;
  actorId: string;
  columnMapping?: Record<string, string>;
  nowIso?: string;
}): Promise<ParsedMaterialSpreadsheetResult> {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const ext = input.fileName.trim().toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';

  const workbook = new ExcelJS.Workbook();
  let worksheet: ExcelJS.Worksheet | undefined;

  if (ext === 'csv') {
    const stream = Readable.from([input.buffer.toString('utf8')]);
    worksheet = await workbook.csv.read(stream);
  } else {
    // biome-ignore lint/suspicious/noExplicitAny: ExcelJS types expect legacy Buffer signature across Node versions
    await workbook.xlsx.load(input.buffer as any);
    worksheet = workbook.worksheets[0];
  }

  if (!worksheet || worksheet.rowCount === 0) {
    return {
      headers: [],
      detectedMapping: {},
      totalRows: 0,
      validRows: [],
      errors: [{ rowNumber: 1, message: 'Spreadsheet is empty or contains no readable rows.' }],
    };
  }

  const headerRow = worksheet.getRow(1);
  const headers: string[] = [];
  const colIndexByHeader = new Map<string, number>();

  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const label = cellToString(cell.value);
    if (label && !colIndexByHeader.has(label)) {
      headers.push(label);
      colIndexByHeader.set(label, colNumber);
    }
  });

  const detectedMapping = detectColumnMapping(headers, input.columnMapping);
  const validRows: ParsedMaterialImportRow[] = [];
  const errors: LibraryImportRowError[] = [];
  const seenCodesInFile = new Map<string, number>();

  let totalRows = 0;

  for (let rowNum = 2; rowNum <= worksheet.rowCount; rowNum += 1) {
    const row = worksheet.getRow(rowNum);
    const getField = (field: MaterialSpreadsheetField): string => {
      const header = detectedMapping[field];
      if (!header) return '';
      const colIdx = colIndexByHeader.get(header);
      if (!colIdx) return '';
      return cellToString(row.getCell(colIdx).value);
    };

    // Skip completely empty rows
    const allValues = MATERIAL_SPREADSHEET_COLUMNS.map(getField);
    if (allValues.every((v) => v === '')) continue;

    totalRows += 1;
    const materialCode = getField('material_code');
    const materialName = getField('material_name');

    if (!materialCode) {
      errors.push({
        rowNumber: rowNum,
        field: 'material_code',
        message: 'Missing required material_code.',
      });
      continue;
    }
    if (materialCode.length > 48) {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'material_code',
        message: 'material_code must be 48 characters or fewer.',
      });
      continue;
    }
    if (!materialName) {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'material_name',
        message: 'Missing required material_name.',
      });
      continue;
    }
    if (materialName.length > 140) {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'material_name',
        message: 'material_name must be 140 characters or fewer.',
      });
      continue;
    }

    const normalizedCode = materialCode.toUpperCase();
    const priorRow = seenCodesInFile.get(normalizedCode);
    if (priorRow !== undefined) {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'material_code',
        message: `Duplicate material_code "${materialCode}" in file (already seen on row ${priorRow}).`,
      });
      continue;
    }
    seenCodesInFile.set(normalizedCode, rowNum);

    const rawClass = getField('material_class').toLowerCase();
    let materialClass: MaterialClass = 'fabric';
    if (rawClass === '' || rawClass === 'fabric' || rawClass === 'fabrics') {
      materialClass = 'fabric';
    } else if (rawClass === 'trim' || rawClass === 'trims' || rawClass === 'hardware') {
      materialClass = 'trim';
    } else {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'material_class',
        message: `Invalid material_class "${rawClass}". Expected "fabric" or "trim".`,
      });
      continue;
    }

    const rawWeight = getField('weight_gsm');
    const parsedWeight = parseNumeric(rawWeight);
    if (parsedWeight !== null && (Number.isNaN(parsedWeight) || parsedWeight < 0)) {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'weight_gsm',
        message: `Invalid weight_gsm "${rawWeight}". Must be a non-negative number.`,
      });
      continue;
    }

    const rawWidth = getField('usable_width');
    const parsedWidth = parseNumeric(rawWidth);
    if (parsedWidth !== null && (Number.isNaN(parsedWidth) || parsedWidth < 0)) {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'usable_width',
        message: `Invalid usable_width "${rawWidth}". Must be a non-negative number.`,
      });
      continue;
    }

    const rawCost = getField('default_unit_cost');
    const parsedCost = parseNumeric(rawCost);
    if (parsedCost !== null && (Number.isNaN(parsedCost) || parsedCost < 0)) {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'default_unit_cost',
        message: `Invalid default_unit_cost "${rawCost}". Must be a non-negative number.`,
      });
      continue;
    }

    const rawLead = getField('lead_time_days');
    const parsedLead = parseNumeric(rawLead);
    if (parsedLead !== null && (Number.isNaN(parsedLead) || parsedLead < 0 || !Number.isInteger(parsedLead))) {
      errors.push({
        rowNumber: rowNum,
        materialCode,
        field: 'lead_time_days',
        message: `Invalid lead_time_days "${rawLead}". Must be a non-negative whole number.`,
      });
      continue;
    }

    const rawLayer = getField('garment_layer').toLowerCase().replace(/\s+/g, '_');
    const garmentLayer: GarmentLayer | undefined =
      materialClass === 'fabric'
        ? Object.hasOwn(GARMENT_LAYER_LABELS, rawLayer)
          ? (rawLayer as GarmentLayer)
          : 'outer_shell'
        : undefined;

    const rawTrimSub = getField('trim_subtype').toLowerCase().replace(/\s+/g, '_');
    const trimSubtype: TrimSubtype | undefined =
      materialClass === 'trim'
        ? Object.hasOwn(TRIM_SUBTYPE_LABELS, rawTrimSub)
          ? (rawTrimSub as TrimSubtype)
          : 'hardware_other'
        : undefined;

    const rawWeightUnit = getField('weight_unit').toLowerCase();
    const weightUnit: LibraryMaterialSpec['weightUnit'] =
      rawWeightUnit === 'gsm' ||
      rawWeightUnit === 'oz_yd2' ||
      rawWeightUnit === 'g_m' ||
      rawWeightUnit === 'not_applicable'
        ? rawWeightUnit
        : materialClass === 'trim'
          ? 'not_applicable'
          : 'gsm';

    const rawWidthUnit = getField('width_unit').toLowerCase();
    const widthUnit: LibraryMaterialSpec['widthUnit'] =
      rawWidthUnit === 'cm' || rawWidthUnit === 'in' || rawWidthUnit === 'mm' || rawWidthUnit === 'not_applicable'
        ? rawWidthUnit
        : materialClass === 'trim'
          ? 'not_applicable'
          : 'cm';

    const composition = getField('composition');
    const shrinkage = getField('shrinkage');
    const currency = getField('currency').toUpperCase();
    const moq = getField('moq');

    const spec: LibraryMaterialSpec = {
      materialCode,
      materialName,
      materialClass,
      garmentLayer,
      trimSpecs: trimSubtype ? { subtype: trimSubtype } : undefined,
      materialType: materialClass === 'trim' ? 'hardware_metal_plastic' : 'knit_fabric',
      knitOrWoven: materialClass === 'trim' ? 'not_applicable' : 'knit',
      structureDescription: '',
      compositionFibers: [],
      compositionSummary: composition
        ? createUserTraceableString(composition, input.actorId, nowIso)
        : createMissingTraceableString(input.actorId, nowIso),
      weightSpec:
        parsedWeight !== null
          ? createUserTraceableNumber(parsedWeight, input.actorId, nowIso)
          : createMissingTraceableNumber(input.actorId, nowIso),
      weightUnit,
      fullWidth: createMissingTraceableNumber(input.actorId, nowIso),
      usableWidth:
        parsedWidth !== null
          ? createUserTraceableNumber(parsedWidth, input.actorId, nowIso)
          : createMissingTraceableNumber(input.actorId, nowIso),
      widthUnit,
      colorOrShadeNote: '',
      finishTreatment: getField('finish_treatment'),
      coatingOrLamination: '',
      stretchProperties: '',
      shrinkageRequirement: shrinkage
        ? createUserTraceableString(shrinkage, input.actorId, nowIso)
        : createMissingTraceableString(input.actorId, nowIso),
      performanceProperties: '',
      placementUsage: getField('placement_usage'),
      supplierRef: getField('supplier_ref'),
      supplierMaterialCode: getField('supplier_material_code'),
      ...(parsedCost !== null ? { defaultUnitCost: parsedCost } : {}),
      ...(currency ? { currency } : {}),
      ...(moq ? { moq } : {}),
      ...(parsedLead !== null ? { leadTimeDays: parsedLead } : {}),
      approvedAlternatives: [],
      testingRequirements: '',
      supportingAssetIds: [],
      verificationStatus: 'unverified',
      notes: getField('notes'),
    };

    validRows.push({ rowNumber: rowNum, spec });
  }

  return {
    headers,
    detectedMapping,
    totalRows,
    validRows,
    errors,
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function materialRecordToRow(record: LibraryMaterialRecord): Record<MaterialSpreadsheetField, string | number> {
  const composition =
    record.spec.compositionFibers.length > 0
      ? record.spec.compositionFibers.map((f) => `${f.percentage}% ${f.fiberName}`).join(', ')
      : (record.spec.compositionSummary.value ?? '');

  return {
    material_code: record.materialCode,
    material_name: record.materialName,
    material_class: record.materialClass,
    garment_layer: record.spec.garmentLayer ?? '',
    trim_subtype: record.spec.trimSpecs?.subtype ?? '',
    composition,
    weight_gsm: record.spec.weightSpec.value ?? '',
    weight_unit: record.spec.weightUnit,
    usable_width: record.spec.usableWidth.value ?? '',
    width_unit: record.spec.widthUnit,
    supplier_ref: record.spec.supplierRef ?? '',
    supplier_material_code: record.spec.supplierMaterialCode ?? '',
    default_unit_cost: record.spec.defaultUnitCost ?? '',
    currency: record.spec.currency ?? '',
    moq: record.spec.moq ?? '',
    lead_time_days: record.spec.leadTimeDays ?? '',
    finish_treatment: record.spec.finishTreatment ?? '',
    shrinkage: record.spec.shrinkageRequirement.value ?? '',
    placement_usage: record.spec.placementUsage ?? '',
    notes: record.spec.notes ?? '',
  };
}

const TEMPLATE_SAMPLE_ROWS: Array<Record<MaterialSpreadsheetField, string | number>> = [
  {
    material_code: 'LIB-FAB-01',
    material_name: 'Heavyweight Organic French Terry',
    material_class: 'fabric',
    garment_layer: 'outer_shell',
    trim_subtype: '',
    composition: '100% Organic Cotton',
    weight_gsm: 320,
    weight_unit: 'gsm',
    usable_width: 175,
    width_unit: 'cm',
    supplier_ref: 'Kuroki Mill',
    supplier_material_code: 'KM-FT-320',
    default_unit_cost: 6.4,
    currency: 'USD',
    moq: '300m',
    lead_time_days: 18,
    finish_treatment: 'Enzyme wash',
    shrinkage: '±3% warp/weft',
    placement_usage: 'Body & sleeves',
    notes: 'Core seasonal hoodie shell',
  },
  {
    material_code: 'LIB-TRM-01',
    material_name: 'YKK #5 Matte Coil Zipper',
    material_class: 'trim',
    garment_layer: '',
    trim_subtype: 'zipper',
    composition: 'Recycled nylon tape + alloy slider',
    weight_gsm: '',
    weight_unit: 'not_applicable',
    usable_width: '',
    width_unit: 'not_applicable',
    supplier_ref: 'YKK Japan',
    supplier_material_code: 'YKK-5C-BLK',
    default_unit_cost: 1.85,
    currency: 'USD',
    moq: '500 pcs',
    lead_time_days: 14,
    finish_treatment: 'Matte black PU',
    shrinkage: '',
    placement_usage: 'Centre front opening',
    notes: 'Open-end 68 cm',
  },
];

async function rowsToSpreadsheetBuffer(
  rows: Array<Record<MaterialSpreadsheetField, string | number>>,
  format: 'xlsx' | 'csv',
  sheetName: string,
): Promise<{ buffer: Buffer; mimeType: string; extension: 'xlsx' | 'csv' }> {
  if (format === 'csv') {
    const lines: string[] = [MATERIAL_SPREADSHEET_COLUMNS.join(',')];
    for (const row of rows) {
      lines.push(MATERIAL_SPREADSHEET_COLUMNS.map((col) => escapeCsvCell(String(row[col] ?? ''))).join(','));
    }
    return {
      buffer: Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8'),
      mimeType: 'text/csv; charset=utf-8',
      extension: 'csv',
    };
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'RUN APPAREL Tech Pack Studio';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(sheetName);

  sheet.columns = MATERIAL_SPREADSHEET_COLUMNS.map((col) => ({
    header: col,
    key: col,
    width: col === 'material_name' || col === 'composition' || col === 'notes' ? 28 : 18,
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  headerRow.commit();

  for (const row of rows) {
    sheet.addRow(row);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: 'xlsx',
  };
}

export async function exportMaterialsToSpreadsheet(
  records: LibraryMaterialRecord[],
  format: 'xlsx' | 'csv',
): Promise<{ buffer: Buffer; mimeType: string; extension: 'xlsx' | 'csv' }> {
  return rowsToSpreadsheetBuffer(records.map(materialRecordToRow), format, 'Material Library');
}

export async function generateMaterialImportTemplate(
  format: 'xlsx' | 'csv',
): Promise<{ buffer: Buffer; mimeType: string; extension: 'xlsx' | 'csv' }> {
  return rowsToSpreadsheetBuffer(TEMPLATE_SAMPLE_ROWS, format, 'Material Import Template');
}
