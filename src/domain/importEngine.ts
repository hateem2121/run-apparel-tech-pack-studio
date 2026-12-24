import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import { sanitizeSvgContent, validateAndSanitizeFileName } from '../server/assetStorageService';
import { readPrintedText } from '../server/scanRecognition';
import { backupRestoreService } from '../services/backupService';
import type { ActorIdentity } from '../services/contracts';
import {
  normalizeDecimalDigits,
  normalizeMeasurementNumberText,
  readMeasurementNumber,
  removeDirectionMarks,
} from './importMeasurementNumber';
import {
  readSupplierMeasurementUnit,
  splitSupplierHeadingUnit,
  splitSupplierValueUnit,
} from './importMeasurementUnits';
import {
  type BatchImportCommitRequest,
  type BatchImportPreviewPlan,
  BatchImportPreviewPlanSchema,
  type BatchSheetPreviewPlan,
  type ColumnMappingRule,
  type ColumnMappingTargetField,
  canApplyImportRow,
  type ExtractedCell,
  type ExtractedPdfPage,
  type ExtractedSvgSummary,
  type ExtractedTableRow,
  type ExtractedTableSheet,
  IMPORT_FORMAT_CAPABILITY_MATRIX,
  type ImportCommitRequest,
  type ImportFileFormat,
  type ImportMappingConfiguration,
  type ImportNumberStyle,
  type ImportPreviewPlan,
  ImportPreviewPlanSchema,
  type ImportRowActionDecision,
  type ImportTargetDomain,
  MAX_IMPORT_FILE_BYTES,
  type OcrExtractionResult,
  OcrExtractionResultSchema,
  type OcrRecognitionLine,
  type OnboardingImportInspection,
  OnboardingImportInspectionSchema,
  type ParsedImportDocument,
  ParsedImportDocumentSchema,
  type ReconciledFieldDiff,
  type ReconciledImportRecord,
  type SuggestedWorkbookSheetMapping,
  SuggestedWorkbookSheetMappingSchema,
} from './importSchemas';
import { formatMaterialFiberComposition, validateMaterialFiberComposition } from './manufacturingEngine';
import { normalizeMaterialCode } from './materialReferences';
import { isInvalidDimension } from './measurementBounds';
import { groupMeasurementCodes, measurementCodeKey } from './measurementCodes';
import {
  convertDimensionUnit,
  extractReferencedPomTokens,
  fromScaledInt,
  isSizeMeasurementOverride,
  MAX_DIMENSION_MAGNITUDE,
  normalizePomFormulaToken,
  recalculateAllProjectPoms,
  toScaledInt,
} from './measurementEngine';
import {
  type PdfImportTable,
  type PdfTableReadContext,
  readPositionedPdfTables,
  readTaggedPdfTables,
} from './pdfImportTables';
import { collectPdfMarkedText, normalizePdfCjkGlyphs } from './pdfMarkedText';
import {
  BOM_COMPONENT_CATEGORY_LABELS,
  BomComponentCategorySchema,
  BomConsumptionUnitSchema,
  type BomEntry,
  CONSTRUCTION_OPERATION_CODE_LIMIT,
  CONSTRUCTION_TEXT_LIMITS,
  ColorwayStatusSchema,
  type ColorwayVariant,
  type ConstructionSpec,
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableString,
  type DecorationMethod,
  DecorationMethodSchema,
  type DecorationSpec,
  type DrawingAnnotation,
  type DrawingVectorObject,
  type FiberComponent,
  IMPORTED_EXTRA_FIELDS_SECTION_ID,
  type ImportFieldProvenance,
  type LabelPackagingSpec,
  LabelPackagingSpecSchema,
  type MaterialSpec,
  MaterialTypeSchema,
  type MeasurementUnit,
  type PointOfMeasure,
  type PortableProjectArchive,
  type ProductCategoryId,
  type QualityRequirementCategory,
  QualityRequirementCategorySchema,
  type QualityTestRequirement,
  StyleIdentificationSchema,
  type TechnicalDrawingDoc,
  type TechPackProject,
  type TraceableNumber,
  type TraceableString,
  updateColorwayReference,
  updateTraceableNumberWithInvalidation,
  updateTraceableStringWithInvalidation,
} from './schemas';

const IMPORT_PARSER_VERSION = '1.3.0-m7';
export const IMPORT_PREVIEW_ID_PREFIX = 'prv_v7_';
export const IMPORT_BATCH_PREVIEW_ID_PREFIX = 'bprv_v7_';
const MAX_XLSX_UNCOMPRESSED_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_XLSX_ZIP_ENTRIES = 250;
const MAX_XLSX_SHEET_ID = 10_000;
const MAX_XLSX_ROW_NUMBER = 50_000;
const MAX_XLSX_DRAWING_COL = 500;
const MAX_XLSX_FORMULA_LENGTH = 4_096;
const MAX_XLSX_XML_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MB per XML part
const MAX_RASTER_DIMENSION_PX = 12000;

// ============================================================================
// 1. FORMULA INJECTION & MAGIC-BYTE SECURITY GATES (Prompt 07 §§4, 19)
// ============================================================================

/**
 * Detects whether a cell value starts with a dangerous spreadsheet formula trigger
 * (`=`, `+`, `-`, `@`, `\t`, `\r`) that could trigger DDE/command execution in spreadsheet tools.
 * Note: Signed numbers like `-1.5` or `+0.5` are valid tolerances and are NOT flagged as formula injection.
 */
export function hasSpreadsheetFormulaDangerPrefix(raw: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trimStart();
  if (!trimmed) return false;
  const first = trimmed[0];
  if (first === '=' || first === '@') {
    return true;
  }
  if (first === '\t' || first === '\r') {
    return true;
  }
  if (first === '+' || first === '-') {
    // Allow plain signed numbers like "-0.5", "+1.25", "-10", "+2.5cm"
    if (/^[+-]?\d+(\.\d+)?(\s*(cm|mm|in|g|gsm|%))?$/i.test(trimmed)) {
      return false;
    }
    // Flag formula-like constructs such as "+cmd|...", "-2+3", "+SUM(A1:A2)"
    if (/^[+-]\s*[a-zA-Z_(@|!]/.test(trimmed) || /^[+-]\d+[\s]*[+\-*/=<>|&]/.test(trimmed)) {
      return true;
    }
  }
  return false;
}

/**
 * Neutralizes spreadsheet formula injection prefixes when exporting untrusted string values to CSV.
 */
export function neutralizeFormulaInjectionForExport(raw: string): string {
  if (hasSpreadsheetFormulaDangerPrefix(raw)) {
    return `'${raw}`;
  }
  return raw;
}

const ZIP_LOCAL_HEADER_SIG = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
const VBA_PROJECT_BYTES = new TextEncoder().encode('vbaProject.bin');

function findByteSequence(haystack: Uint8Array, needle: Uint8Array, fromIndex = 0): number {
  if (!(haystack instanceof Uint8Array)) {
    throw new TypeError('ZIP inspection requires a binary byte buffer.');
  }
  const haystackLen = Math.min(haystack.byteLength, MAX_IMPORT_FILE_BYTES);
  const needleLen = needle.byteLength;
  if (needleLen === 0 || fromIndex < 0 || fromIndex + needleLen > haystackLen) {
    return -1;
  }
  const lastStart = haystackLen - needleLen;
  const firstByte = needle[0];
  for (let i = fromIndex; i <= lastStart; i += 1) {
    if (haystack[i] !== firstByte) continue;
    let matched = true;
    for (let j = 1; j < needleLen; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function hasProhibitedPrototypeKey(xmlText: string): boolean {
  const lower = xmlText.toLowerCase();
  if (lower.includes('__proto__')) {
    return true;
  }
  for (const key of ['constructor', 'prototype']) {
    let idx = lower.indexOf(key);
    while (idx !== -1) {
      const prev = idx === 0 ? '' : lower[idx - 1];
      const validBoundary =
        idx === 0 ||
        prev === '"' ||
        prev === "'" ||
        prev === '{' ||
        prev === ',' ||
        prev === ' ' ||
        prev === '\t' ||
        prev === '\n' ||
        prev === '\r';
      if (validBoundary) {
        let pos = idx + key.length;
        while (
          pos < lower.length &&
          (lower[pos] === ' ' || lower[pos] === '\t' || lower[pos] === '\n' || lower[pos] === '\r')
        ) {
          pos += 1;
        }
        if (pos < lower.length && (lower[pos] === '"' || lower[pos] === "'")) {
          pos += 1;
          while (
            pos < lower.length &&
            (lower[pos] === ' ' || lower[pos] === '\t' || lower[pos] === '\n' || lower[pos] === '\r')
          ) {
            pos += 1;
          }
        }
        if (pos < lower.length && lower[pos] === ':') {
          return true;
        }
      }
      idx = lower.indexOf(key, idx + key.length);
    }
  }
  return false;
}

/**
 * Inspects a ZIP buffer (.xlsx) for decompression bomb limits and prohibited macro payloads (`vbaProject.bin`).
 */
function inspectZipArchiveSafety(buffer: Buffer): {
  entryCount: number;
  totalUncompressedBytes: number;
  entryNames: string[];
} {
  if (buffer.byteLength < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    throw new Error('Invalid .xlsx workbook: file does not begin with a valid ZIP/OOXML signature (PK\\x03\\x04).');
  }

  let offset = 0;
  let entryCount = 0;
  let totalUncompressedBytes = 0;
  const entryNames: string[] = [];

  while (offset + 30 <= buffer.byteLength) {
    const sig = buffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) {
      break;
    }
    entryCount += 1;
    if (entryCount > MAX_XLSX_ZIP_ENTRIES) {
      throw new Error(
        `Security rejection: .xlsx archive contains more than ${MAX_XLSX_ZIP_ENTRIES} internal ZIP entries.`,
      );
    }

    const compressedSize = buffer.readUInt32LE(offset + 18);
    const uncompressedSize = buffer.readUInt32LE(offset + 22);
    const fileNameLen = buffer.readUInt16LE(offset + 26);
    const extraLen = buffer.readUInt16LE(offset + 28);

    const nameStart = offset + 30;
    const nameEnd = Math.min(buffer.byteLength, nameStart + fileNameLen);
    const entryName = buffer.subarray(nameStart, nameEnd).toString('utf8');
    entryNames.push(entryName);

    if (entryName.toLowerCase().includes('vbaproject.bin') || entryName.toLowerCase().endsWith('.bin')) {
      throw new Error(
        'Security rejection: Excel workbooks containing embedded VBA macros (vbaProject.bin / .xlsm) are prohibited.',
      );
    }

    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new Error(
        `Security rejection: .xlsx uncompressed size (${totalUncompressedBytes} bytes) exceeds decompression safety limit (${MAX_XLSX_UNCOMPRESSED_BYTES} bytes).`,
      );
    }

    if (compressedSize > 0 && uncompressedSize / compressedSize > 120) {
      throw new Error(
        'Security rejection: abnormal ZIP compression ratio detected (> 120:1 decompression bomb threshold).',
      );
    }

    if (compressedSize === 0 && uncompressedSize === 0) {
      // Data descriptor stream mode; scan ahead for next local header or central directory
      const nextHeader = findByteSequence(buffer, ZIP_LOCAL_HEADER_SIG, nameEnd + extraLen);
      if (nextHeader === -1) break;
      offset = nextHeader;
    } else {
      offset = nameEnd + extraLen + compressedSize;
    }
  }

  // Also scan raw buffer for vbaProject.bin in central directory just in case streaming descriptors were used
  if (findByteSequence(buffer, VBA_PROJECT_BYTES) !== -1) {
    throw new Error(
      'Security rejection: Excel workbooks containing embedded VBA macros (vbaProject.bin) are prohibited.',
    );
  }

  return { entryCount, totalUncompressedBytes, entryNames };
}

/**
 * Reads OOXML parts from the ZIP Central Directory (handling both standard and
 * streaming data-descriptor ZIPs) and enforces strict XML bounds BEFORE ExcelJS
 * parses the workbook, mitigating CVE-2026-128342/128343/128344/128345 and
 * CVE-2026-78207 without adding third-party dependencies.
 */
export function inspectXlsxXmlBounds(buffer: Buffer): void {
  const minEocdOffset = Math.max(0, buffer.byteLength - 65_557);
  let eocdOffset = -1;
  for (let i = buffer.byteLength - 22; i >= minEocdOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Security rejection: .xlsx archive is missing a valid ZIP central directory.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_XLSX_ZIP_ENTRIES) {
    throw new Error(
      `Security rejection: .xlsx archive contains more than ${MAX_XLSX_ZIP_ENTRIES} central directory entries.`,
    );
  }
  if (cdOffset + cdSize > buffer.byteLength) {
    throw new Error('Security rejection: .xlsx ZIP central directory bounds exceed file size.');
  }

  let pos = cdOffset;
  let totalUncompressed = 0;
  const cdEnd = cdOffset + cdSize;

  for (let idx = 0; idx < totalEntries && pos + 46 <= cdEnd; idx += 1) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Security rejection: malformed .xlsx ZIP central directory header.');
    }
    const method = buffer.readUInt16LE(pos + 10);
    const compressedSize = buffer.readUInt32LE(pos + 20);
    const uncompressedSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);

    const entryName = buffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    const lowerName = entryName.replace(/\\/g, '/').toLowerCase();
    pos += 46 + nameLen + extraLen + commentLen;

    if (lowerName.includes('vbaproject.bin') || lowerName.endsWith('.bin')) {
      throw new Error(
        'Security rejection: Excel workbooks containing embedded VBA macros (vbaProject.bin / .xlsm) are prohibited.',
      );
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new Error(
        `Security rejection: .xlsx uncompressed size (${totalUncompressed} bytes) exceeds decompression safety limit (${MAX_XLSX_UNCOMPRESSED_BYTES} bytes).`,
      );
    }

    const isWorkbookXml = lowerName === 'xl/workbook.xml';
    const isWorksheetXml = lowerName.startsWith('xl/worksheets/') && lowerName.endsWith('.xml');
    const isDrawingXml = lowerName.startsWith('xl/drawings/') && lowerName.endsWith('.xml');
    const isCommentsXml =
      (lowerName.startsWith('xl/comments') || lowerName.startsWith('xl/threadedcomments/')) &&
      lowerName.endsWith('.xml');

    if (!isWorkbookXml && !isWorksheetXml && !isDrawingXml && !isCommentsXml) {
      continue;
    }

    if (localHeaderOffset + 30 > buffer.byteLength || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Security rejection: invalid local ZIP header for "${entryName}".`);
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > buffer.byteLength) {
      throw new Error(`Security rejection: truncated ZIP payload for "${entryName}".`);
    }
    const payload = buffer.subarray(dataStart, dataStart + compressedSize);

    let xmlText: string;
    if (method === 0) {
      if (payload.byteLength > MAX_XLSX_XML_ENTRY_BYTES) {
        throw new Error(`Security rejection: .xlsx XML entry "${entryName}" exceeds safe uncompressed size limit.`);
      }
      xmlText = payload.toString('utf8');
    } else if (method === 8) {
      try {
        xmlText = zlib.inflateRawSync(payload, { maxOutputLength: MAX_XLSX_XML_ENTRY_BYTES }).toString('utf8');
      } catch {
        throw new Error(
          `Security rejection: .xlsx XML entry "${entryName}" failed safe decompression or exceeded size limit.`,
        );
      }
    } else {
      throw new Error(`Security rejection: unsupported ZIP compression method (${method}) for "${entryName}".`);
    }

    if (isWorkbookXml) {
      for (const match of xmlText.matchAll(/\bsheetId\s*=\s*["']([^"']+)["']/gi)) {
        const num = Number(match[1]);
        if (!Number.isInteger(num) || num < 1 || num > MAX_XLSX_SHEET_ID) {
          throw new Error(
            `Security rejection: .xlsx worksheet sheetId (${match[1]}) exceeds safe limit (${MAX_XLSX_SHEET_ID}).`,
          );
        }
      }
    }

    if (isWorksheetXml) {
      for (const match of xmlText.matchAll(/<row\b[^>]*\br\s*=\s*["'](\d+)["']/gi)) {
        const rowNum = Number(match[1]);
        if (!Number.isInteger(rowNum) || rowNum < 1 || rowNum > MAX_XLSX_ROW_NUMBER) {
          throw new Error(
            `Security rejection: .xlsx row number (${match[1]}) exceeds safe limit (${MAX_XLSX_ROW_NUMBER}).`,
          );
        }
      }
      for (const match of xmlText.matchAll(/<f\b[^>]*>([\s\S]*?)<\/f>/gi)) {
        if (match[1].length > MAX_XLSX_FORMULA_LENGTH) {
          throw new Error(
            `Security rejection: .xlsx formula length (${match[1].length}) exceeds safe limit (${MAX_XLSX_FORMULA_LENGTH}).`,
          );
        }
      }
    }

    if (isDrawingXml) {
      for (const match of xmlText.matchAll(/<(?:[a-z0-9_-]+:)?col>\s*(-?\d+)\s*<\/(?:[a-z0-9_-]+:)?col>/gi)) {
        const colNum = Number(match[1]);
        if (!Number.isInteger(colNum) || colNum < 0 || colNum > MAX_XLSX_DRAWING_COL) {
          throw new Error(
            `Security rejection: .xlsx drawing anchor column (${match[1]}) exceeds safe limit (${MAX_XLSX_DRAWING_COL}).`,
          );
        }
      }
    }

    if (isCommentsXml) {
      if (hasProhibitedPrototypeKey(xmlText)) {
        throw new Error('Security rejection: .xlsx comment XML contains prohibited prototype-pollution key.');
      }
    }
  }
}

type ValidatedImportFormat = {
  sanitizedFileName: string;
  extension: string;
  normalizedMimeType: string;
  imageMetadata?: { widthPx?: number; heightPx?: number; format: string };
} & ({ detectedFormat: 'csv'; csvText: string } | { detectedFormat: Exclude<ImportFileFormat, 'csv'> });

/** Validates the file name, extension, MIME type and contents before import. */
export function detectAndValidateImportFormat(input: {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): ValidatedImportFormat {
  const { sanitizedName, extension } = validateAndSanitizeFileName(input.fileName);
  const rawMime = (input.mimeType || 'application/octet-stream').trim().toLowerCase();
  const buffer = input.buffer;

  if (!buffer || buffer.byteLength === 0) {
    throw new Error('Cannot import an empty (0-byte) file.');
  }
  if (buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new Error(
      `File size (${buffer.byteLength} bytes) exceeds maximum limit of ${MAX_IMPORT_FILE_BYTES} bytes (25 MB).`,
    );
  }

  // Explicitly block macro and legacy binary spreadsheet extensions
  const blockedImportExtensions = new Set(['.xlsm', '.xlsb', '.xls', '.doc', '.docm', '.pptm']);
  if (blockedImportExtensions.has(extension)) {
    throw new Error(
      `Unsupported or unsafe spreadsheet/document extension "${extension}". Please save as standard macro-free .xlsx or .csv.`,
    );
  }

  // 1. Check .xlsx
  if (extension === '.xlsx' || rawMime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    inspectZipArchiveSafety(buffer);
    return {
      detectedFormat: 'xlsx',
      sanitizedFileName: sanitizedName,
      extension: '.xlsx',
      normalizedMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // 2. Check .pdf
  if (extension === '.pdf' || rawMime === 'application/pdf') {
    const headerStr = buffer.subarray(0, 8).toString('ascii');
    if (!headerStr.startsWith('%PDF-')) {
      throw new Error(
        'Security rejection: file has .pdf extension or MIME type but does not begin with a valid "%PDF-" header.',
      );
    }
    const rawLatin1 = buffer.toString('latin1');
    if (/\/Encrypt\b/.test(rawLatin1)) {
      throw new Error(
        'Encrypted or password-protected PDF documents cannot be parsed. Please upload an unencrypted PDF.',
      );
    }
    return {
      detectedFormat: 'pdf_searchable', // Refined after page inspection
      sanitizedFileName: sanitizedName,
      extension: '.pdf',
      normalizedMimeType: 'application/pdf',
    };
  }

  // 3. Check .svg
  if (extension === '.svg' || rawMime === 'image/svg+xml') {
    const text = buffer.toString('utf8');
    if (!text.includes('<svg')) {
      throw new Error('Invalid SVG file: missing <svg> root element.');
    }
    // Validate security rules immediately
    sanitizeSvgContent(text);
    return {
      detectedFormat: 'svg',
      sanitizedFileName: sanitizedName,
      extension: '.svg',
      normalizedMimeType: 'image/svg+xml',
    };
  }

  // 4. Check Raster Images (.png, .jpg, .jpeg, .webp)
  if (
    extension === '.png' ||
    extension === '.jpg' ||
    extension === '.jpeg' ||
    extension === '.webp' ||
    rawMime === 'image/png' ||
    rawMime === 'image/jpeg' ||
    rawMime === 'image/webp'
  ) {
    // Check PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
    if (extension === '.png' || rawMime === 'image/png') {
      if (
        buffer.byteLength < 24 ||
        buffer[0] !== 0x89 ||
        buffer[1] !== 0x50 ||
        buffer[2] !== 0x4e ||
        buffer[3] !== 0x47
      ) {
        throw new Error('Security rejection: file claims to be PNG but lacks a valid PNG magic signature.');
      }
      const widthPx = buffer.readUInt32BE(16);
      const heightPx = buffer.readUInt32BE(20);
      if (widthPx > MAX_RASTER_DIMENSION_PX || heightPx > MAX_RASTER_DIMENSION_PX) {
        throw new Error(
          `Security rejection: PNG dimensions (${widthPx}x${heightPx}px) exceed maximum allowed pixel flood threshold (${MAX_RASTER_DIMENSION_PX}px).`,
        );
      }
      return {
        detectedFormat: 'raster_image',
        sanitizedFileName: sanitizedName,
        extension: '.png',
        normalizedMimeType: 'image/png',
        imageMetadata: { widthPx, heightPx, format: 'png' },
      };
    }

    // Check JPEG magic bytes: FF D8 FF
    if (extension === '.jpg' || extension === '.jpeg' || rawMime === 'image/jpeg') {
      if (buffer.byteLength < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
        throw new Error('Security rejection: file claims to be JPEG but lacks a valid JPEG SOI (FF D8 FF) signature.');
      }
      return {
        detectedFormat: 'raster_image',
        sanitizedFileName: sanitizedName,
        extension: extension === '.jpeg' ? '.jpeg' : '.jpg',
        normalizedMimeType: 'image/jpeg',
        imageMetadata: { format: 'jpeg' },
      };
    }

    // Check WebP magic bytes: RIFF....WEBP
    if (extension === '.webp' || rawMime === 'image/webp') {
      if (
        buffer.byteLength < 12 ||
        buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
        buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
      ) {
        throw new Error('Security rejection: file claims to be WebP but lacks a valid RIFF/WEBP header.');
      }
      return {
        detectedFormat: 'raster_image',
        sanitizedFileName: sanitizedName,
        extension: '.webp',
        normalizedMimeType: 'image/webp',
        imageMetadata: { format: 'webp' },
      };
    }
  }

  // 5. Check Native Project Archive (.runpack.json or .json)
  if (
    input.fileName.toLowerCase().endsWith('.runpack.json') ||
    extension === '.json' ||
    rawMime === 'application/json'
  ) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('Invalid JSON file: content could not be parsed as valid JSON.');
    }
    if (
      parsed &&
      typeof parsed === 'object' &&
      (parsed as Record<string, unknown>).archiveFormat === 'run-apparel-techpack-archive-v1'
    ) {
      return {
        detectedFormat: 'runpack_archive',
        sanitizedFileName: sanitizedName,
        extension: '.json',
        normalizedMimeType: 'application/json',
      };
    }
    throw new Error(
      'Unsupported JSON document: only verified RUN APPAREL project archives (.runpack.json with archiveFormat "run-apparel-techpack-archive-v1") are accepted for JSON import.',
    );
  }

  // 6. Check CAD Reference Attachment (.dxf, .rul)
  if (extension === '.dxf' || extension === '.rul') {
    return {
      detectedFormat: 'cad_reference_only',
      sanitizedFileName: sanitizedName,
      extension,
      normalizedMimeType: 'text/plain',
    };
  }

  // 7. Check delimited spreadsheets
  const textFormats = IMPORT_FORMAT_CAPABILITY_MATRIX.csv;
  const hasTextExtension = textFormats.extensions.includes(extension);
  if (hasTextExtension || textFormats.mimeTypes.includes(rawMime)) {
    return {
      detectedFormat: 'csv',
      sanitizedFileName: sanitizedName,
      extension: hasTextExtension ? extension : '.csv',
      normalizedMimeType: 'text/csv',
      csvText: decodeSpreadsheetText(buffer),
    };
  }

  throw new Error(
    `Unsupported import file format (${extension || rawMime}). Supported formats: .csv, .tsv, .txt, .xlsx, .pdf, .svg, .png, .jpg, .webp, .runpack.json.`,
  );
}

// ============================================================================
// 2. CANDIDATE TABLE CLASSIFICATION & COLUMN ADDRESSING HELPERS
// ============================================================================

function columnIndexToExcelAlpha(colIndex: number): string {
  let n = colIndex + 1;
  let str = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    str = String.fromCharCode(65 + rem) + str;
    n = Math.floor((n - 1) / 26);
  }
  return str || 'A';
}

function classifyCandidateTableSheet(
  headers: string[],
  _sheetName?: string,
): {
  candidateTableType: ExtractedTableSheet['candidateTableType'];
  candidateConfidenceReason: string;
} {
  const lower = headers.map((header) => headingKey(headerWithoutUnit(header)));
  const joined = lower.join(' | ');

  const hasPomKeywords =
    lower.some((h) => /\b(pom|point of measure|how to measure|tolerance|tol\b)/i.test(h)) ||
    lower.some((heading) => MEASUREMENT_IDENTITY_HEADINGS.has(heading)) ||
    (lower.some((h) => /\b(code|id)\b/.test(h)) && lower.some((h) => /^(xs|s|m|l|xl|xxl|2xl|base)$/i.test(h)));

  const sizeColumnsCount = lower.filter((header) =>
    STANDARD_SIZE_CODES.has(normalizeDecimalDigits(sizeHeading(header))),
  ).length;

  if (hasPomKeywords && sizeColumnsCount >= 2) {
    return {
      candidateTableType: 'pom_wide_matrix',
      candidateConfidenceReason: `Detected POM specification headers and ${sizeColumnsCount} size columns (${joined.slice(0, 80)}).`,
    };
  }
  if (hasPomKeywords) {
    return {
      candidateTableType: 'pom_long_table',
      candidateConfidenceReason:
        'Detected Point of Measure / tolerance headers suitable for POM specification mapping.',
    };
  }
  if (
    lower.some((h) =>
      /\b(style code|style name|product summary|customer reference|target gender|fit description)\b/i.test(h),
    )
  ) {
    return {
      candidateTableType: 'project_metadata_table',
      candidateConfidenceReason: 'Detected Style & Product Metadata headers (style code, style name, season, summary).',
    };
  }
  if (
    lower.some((h) => /\b(artwork|decoration|print method|embroidery|graphic|artwork code|print placement)\b/i.test(h))
  ) {
    return {
      candidateTableType: 'artwork_table',
      candidateConfidenceReason: 'Detected Artwork & Decoration headers (artwork code, method, placement, dimensions).',
    };
  }
  if (
    lower.some((h) =>
      /\b(label type|care text|care label|care instructions|hangtag|polybag|attachment method|label material|country of origin|packaging)\b/i.test(
        h,
      ),
    )
  ) {
    return {
      candidateTableType: 'labels_packaging_table',
      candidateConfidenceReason: 'Detected Labels & Packaging headers (label type, placement, care text, attachment).',
    };
  }
  if (
    lower.some((h) =>
      /\b(test method|acceptance criteria|qc code|quality requirement|planned test|actual result|lab test|colorfastness|shrinkage|test standard)\b/i.test(
        h,
      ),
    )
  ) {
    return {
      candidateTableType: 'quality_table',
      candidateConfidenceReason:
        'Detected Quality & Test Requirement headers (test method, acceptance criteria, spec).',
    };
  }
  if (lower.some((h) => /\b(bom|consumption|wastage|trim|component|placement|part code)\b/i.test(h))) {
    return {
      candidateTableType: 'bom_table',
      candidateConfidenceReason: 'Detected Bill of Materials headers (component, placement, consumption, wastage).',
    };
  }
  if (lower.some((h) => /\b(gsm|fiber|composition|cuttable width|fabric|material code)\b/i.test(h))) {
    return {
      candidateTableType: 'materials_table',
      candidateConfidenceReason: 'Detected Material / Textile specification headers (composition, GSM, width).',
    };
  }
  if (lower.some((h) => /\b(spi|spc|stitch(?:es)?|seam allowance|iso 4915|iso 4916|operation|seam class)\b/i.test(h))) {
    return {
      candidateTableType: 'construction_table',
      candidateConfidenceReason: 'Detected Garment Construction & Seam headers (stitch ISO, seam allowance, SPI).',
    };
  }
  if (lower.some((h) => /\b(pantone|colorway|hex|lab dip|tcx)\b/i.test(h))) {
    return {
      candidateTableType: 'colorways_table',
      candidateConfidenceReason: 'Detected Colorway / Pantone specification headers.',
    };
  }

  return {
    candidateTableType: 'generic_unclassified',
    candidateConfidenceReason:
      'Generic tabular layout; user can select any target specification domain and map columns.',
  };
}

// ============================================================================
// 3. DETERMINISTIC RFC 4180 CSV PARSER (Prompt 07 §§4, 5)
// ============================================================================

type CsvDelimiter = ',' | ';' | '\t';
const CSV_DELIMITERS = [',', ';', '\t'] as const;

export function decodeSpreadsheetText(buffer: Buffer): string {
  const signature = buffer.subarray(0, 5).toString('latin1');
  if (signature.startsWith('PK\x03\x04') || signature.startsWith('%PDF-') || signature.startsWith('MZ')) {
    throw new Error('Security rejection: the file contains binary data instead of a text spreadsheet.');
  }

  // A byte order mark specifies UTF-16. Unmarked files must be valid UTF-8.
  const littleEndian = buffer[0] === 0xff && buffer[1] === 0xfe;
  const bigEndian = buffer[0] === 0xfe && buffer[1] === 0xff;
  const encoding = littleEndian ? 'utf-16le' : bigEndian ? 'utf-16be' : 'utf-8';
  const decodeError =
    'The studio could not read the text in this file. Save the original spreadsheet as Excel (.xlsx) or CSV UTF-8 and upload it again.';
  let text: string;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(buffer);
  } catch {
    throw new Error(decodeError);
  }
  if (hasControlCharacter(text)) throw new Error(decodeError);
  return text;
}

function isDisallowedControlCode(code: number): boolean {
  return (
    (code >= 0x00 && code <= 0x08) || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f) || code === 0x7f
  );
}

function hasControlCharacter(value: string, includeReplacementChar = false): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (isDisallowedControlCode(code) || (includeReplacementChar && code === 0xfffd)) return true;
  }
  return false;
}

function replaceControlCharacters(value: string, replacement: string): string {
  if (!hasControlCharacter(value)) return value;
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out += isDisallowedControlCode(code) ? replacement : value[i];
  }
  return out;
}

function detectCsvDelimiter(sampleText: string): CsvDelimiter {
  const text = sampleText.replace(/^\uFEFF/, '');
  let winner: CsvDelimiter = ',';
  let bestScore = 0;
  let bestRecognisesHeader = false;
  for (const delimiter of CSV_DELIMITERS) {
    const widths = new Map<number, number>();
    const rows = readCsvRecords(text, delimiter, 60);
    const recognisesHeader = rows.some((row) => row.length > 1 && isKnownSheetHeader(row));
    for (const row of rows) {
      if (row.length <= 1 || row.filter((cell) => cell.trim()).length <= 1) continue;
      widths.set(row.length, (widths.get(row.length) ?? 0) + 1);
    }
    const score = Math.max(0, ...Array.from(widths, ([width, count]) => count * (width - 1)));
    if (
      (recognisesHeader && !bestRecognisesHeader) ||
      (recognisesHeader === bestRecognisesHeader && score > bestScore)
    ) {
      winner = delimiter;
      bestScore = score;
      bestRecognisesHeader = recognisesHeader;
    }
  }
  return winner;
}

/**
 * Parses an RFC 4180 CSV string into a 2D array of raw string cells,
 * handling UTF-8 BOM, quoted commas, quoted multiline strings, and escaped quotes `""`.
 */
function parseRfc4180CsvGrid(rawText: string, delimiter?: CsvDelimiter): string[][] {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  const directive = /^(?:sep=([^\r\n])|"sep=([^\r\n])")[ \t]*(?:\r\n|[\r\n]|$)/iu.exec(cleaned);
  if (directive) {
    const selected = delimiter ?? CSV_DELIMITERS.find((option) => option === (directive[1] ?? directive[2]));
    if (!selected) {
      throw new Error(
        'This file uses a separator the studio cannot read. Save it as Excel (.xlsx) or as a text spreadsheet with commas, semicolons or tabs.',
      );
    }
    // Count the separator line when reporting the original row numbers.
    return [[''], ...readCsvRecords(cleaned.slice(directive[0].length), selected, undefined, true)];
  }
  return readCsvRecords(cleaned, delimiter ?? detectCsvDelimiter(cleaned), undefined, true);
}

function readCsvRecords(
  cleaned: string,
  delimiter: CsvDelimiter,
  limit = Infinity,
  requireClosedQuotes = false,
): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const nextCh = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (nextCh === '"') {
          currentCell += '"';
          i += 1; // Skip escaped quote
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"' && currentCell.length === 0) {
      inQuotes = true;
      continue;
    }

    if (ch === delimiter) {
      currentRow.push(currentCell);
      currentCell = '';
      continue;
    }

    if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell);
      rows.push(currentRow);
      if (rows.length >= limit) return rows;
      currentRow = [];
      currentCell = '';
      if (ch === '\r' && nextCh === '\n') i += 1;
      continue;
    }

    currentCell += ch;
  }

  if (inQuotes && requireClosedQuotes)
    throw new Error('A quoted cell in this CSV is unfinished. Save the original sheet again and retry.');
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows;
}

function buildExtractedSheetFromGrid(params: {
  sheetId: string;
  sheetName: string;
  grid: string[][];
  headerRowIndex?: number;
  isHiddenSheet?: boolean;
  hiddenRowIndices?: Set<number>;
  mergedCellRanges?: string[];
  mergedCells?: Set<string>;
  formulaMap?: Map<string, string>; // key: `${rowIndex}:${colIndex}` -> formulaExpression
  nativeNumberCells?: Set<string>;
}): { sheet: ExtractedTableSheet; warnings: string[] } {
  const warnings: string[] = [];
  const grid = params.grid;
  if (grid.length === 0) {
    return {
      sheet: {
        sheetId: params.sheetId,
        sheetName: params.sheetName,
        isHiddenSheet: params.isHiddenSheet ?? false,
        detectedHeaderRowIndex: 0,
        sourceRowCount: 0,
        headers: [],
        rows: [],
        totalRowCount: 0,
        mergedCellRanges: params.mergedCellRanges ?? [],
        formulaCellCount: 0,
        candidateTableType: 'generic_unclassified',
        candidateConfidenceReason: 'Empty sheet (0 rows).',
      },
      warnings: [`Sheet "${params.sheetName}" contains no non-empty rows.`],
    };
  }

  const chosenHeader =
    params.headerRowIndex === undefined
      ? findSheetHeader(grid, params.hiddenRowIndices)
      : Math.max(0, Math.min(grid.length - 1, Math.trunc(params.headerRowIndex)));
  const grouped = params.mergedCellRanges?.length
    ? (readGroupedMeasurementHeader(grid, chosenHeader - 1, params.mergedCellRanges, params.hiddenRowIndices) ??
      (params.headerRowIndex === undefined
        ? readGroupedMeasurementHeader(grid, chosenHeader, params.mergedCellRanges, params.hiddenRowIndices)
        : undefined))
    : undefined;
  const headerRowIdx = grouped ? grouped.firstRow + 1 : chosenHeader;

  const maxCols = grid.reduce((max, r) => Math.max(max, r.length), 0);
  const rawHeaders = grouped?.headers ?? grid[headerRowIdx] ?? [];
  const headers: string[] = [];
  const originalHeaders: string[] = [];
  const seenHeaders = new Set<string>();
  const reservedHeaders = new Set(rawHeaders.map((header) => header.trim().toLowerCase()));
  if (grouped)
    warnings.push(
      `Read the column names in “${params.sheetName}” from rows ${grouped.firstRow + 1} and ${headerRowIdx + 1}.`,
    );

  for (let c = 0; c < maxCols; c++) {
    const rawH = (rawHeaders[c] ?? '').trim();
    const baseHeader = rawH || `Column_${columnIndexToExcelAlpha(c)}`;
    let header = baseHeader;
    if (seenHeaders.has(header.toLowerCase()) || (!rawH && reservedHeaders.has(header.toLowerCase()))) {
      let suffix = 2;
      do {
        header = `${baseHeader}_${suffix++}`;
      } while (seenHeaders.has(header.toLowerCase()) || reservedHeaders.has(header.toLowerCase()));
      warnings.push(
        `Duplicate column header “${baseHeader}” at column ${columnIndexToExcelAlpha(c)} was renamed “${header}” for this import.`,
      );
    }
    headers.push(header);
    originalHeaders.push(rawH || header);
    seenHeaders.add(header.toLowerCase());
  }

  let formulaCellCount = 0;
  let formulaDangerCount = 0;
  const rows: ExtractedTableRow[] = [];

  for (let r = headerRowIdx + 1; r < grid.length; r++) {
    const rawRow = grid[r];
    if (!rawRow || rawRow.every((c) => c.trim().length === 0)) {
      continue;
    }
    if (rawRow.length !== rawHeaders.length) {
      warnings.push(`Row ${r + 1} has ${rawRow.length} cells while the header row has ${rawHeaders.length} columns.`);
    }

    const cells: ExtractedCell[] = [];
    for (let c = 0; c < maxCols; c++) {
      const val = rawRow[c] ?? '';
      const trimmed = val.trim();
      const formulaExpr = params.formulaMap?.get(`${r}:${c}`);
      const hasDanger = hasSpreadsheetFormulaDangerPrefix(val);
      if (hasDanger) {
        formulaDangerCount += 1;
      }
      if (formulaExpr) {
        formulaCellCount += 1;
      }

      let dataType: ExtractedCell['dataType'] = 'string';
      if (trimmed.length === 0 && !formulaExpr) {
        dataType = 'empty';
      } else if (formulaExpr) {
        dataType = 'formula';
      } else if (
        /^[+-]?\d+(\.\d+)?$/.test(trimmed) &&
        // Preserve leading zeros like "0012" as string!
        !/^0\d+$/.test(trimmed)
      ) {
        dataType = 'number';
      } else if (/^(true|false)$/i.test(trimmed)) {
        dataType = 'boolean';
      }

      cells.push({
        colIndex: c,
        colHeader: headers[c],
        cellAddress: `${columnIndexToExcelAlpha(c)}${r + 1}`,
        rawValue: val,
        dataType,
        numberStoredAsValue: params.nativeNumberCells?.has(`${r}:${c}`) || undefined,
        formulaExpression: formulaExpr,
        hasFormulaDangerPrefix: hasDanger,
        isMergedCell: params.mergedCells?.has(`${r}:${c}`) ?? false,
      });
    }

    rows.push({
      rowIndex: r,
      isHiddenRow: params.hiddenRowIndices?.has(r) ?? false,
      cells,
    });
  }

  if (formulaDangerCount > 0) {
    warnings.push(
      `Security alert: ${formulaDangerCount} cell(s) in "${params.sheetName}" begin with a formula trigger prefix (=, +, -, @). RUN APPAREL never executes imported formulas; values are treated as inert text.`,
    );
  }

  const classification = classifyCandidateTableSheet(headers, params.sheetName);

  return {
    sheet: {
      sheetId: params.sheetId,
      sheetName: params.sheetName,
      isHiddenSheet: params.isHiddenSheet ?? false,
      detectedHeaderRowIndex: headerRowIdx,
      firstHeaderRowIndex: grouped?.firstRow,
      sourceRowCount: grid.length,
      headers,
      originalHeaders: originalHeaders.some((header, index) => header !== headers[index]) ? originalHeaders : undefined,
      headingUnitConflictColumns: grouped?.conflicts.length ? grouped.conflicts : undefined,
      rows,
      totalRowCount: rows.length,
      mergedCellRanges: params.mergedCellRanges ?? [],
      formulaCellCount,
      candidateTableType: classification.candidateTableType,
      candidateConfidenceReason: classification.candidateConfidenceReason,
    },
    warnings,
  };
}

export function parseCsvBuffer(
  buffer: Buffer,
  options: { headerRowIndex?: number; delimiter?: CsvDelimiter } = {},
): { sheets: ExtractedTableSheet[]; warnings: string[] } {
  return parseSpreadsheetText(decodeSpreadsheetText(buffer), options);
}

function parseSpreadsheetText(text: string, options: { headerRowIndex?: number; delimiter?: CsvDelimiter }) {
  const grid = parseRfc4180CsvGrid(text, options.delimiter);
  const { sheet, warnings } = buildExtractedSheetFromGrid({
    sheetId: 'csv_sheet_1',
    sheetName: 'Text spreadsheet',
    grid,
    headerRowIndex: options.headerRowIndex,
  });
  return {
    sheets: [sheet],
    warnings,
  };
}

// ============================================================================
// 4. EXCEL (.XLSX) WORKBOOK PARSER (Prompt 07 §§4, 5)
// ============================================================================

export async function parseXlsxBuffer(
  buffer: Buffer,
  options: { headerRowIndex?: number; headerRowsBySheet?: ReadonlyMap<string, number> } = {},
): Promise<{ sheets: ExtractedTableSheet[]; warnings: string[] }> {
  inspectZipArchiveSafety(buffer);
  inspectXlsxXmlBounds(buffer);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);

  const sheets: ExtractedTableSheet[] = [];
  const allWarnings: string[] = [];

  workbook.eachSheet((worksheet, sheetIdNum) => {
    const isHiddenSheet = worksheet.state !== 'visible';
    if (isHiddenSheet) {
      allWarnings.push(
        `Worksheet "${worksheet.name}" is marked as hidden (${worksheet.state}) in the source workbook.`,
      );
    }

    const mergedCellRanges: string[] = Array.isArray(worksheet.model?.merges) ? [...worksheet.model.merges] : [];
    if (mergedCellRanges.length > 0) {
      allWarnings.push(
        `Worksheet "${worksheet.name}" contains ${mergedCellRanges.length} merged cell range(s) (${mergedCellRanges.slice(0, 4).join(', ')}).`,
      );
    }

    const grid: string[][] = [];
    const hiddenRowIndices = new Set<number>();
    const formulaMap = new Map<string, string>();
    const nativeNumberCells = new Set<string>();
    const mergedCells = new Set<string>();
    let maxColCount = Math.min(worksheet.columnCount || 20, 80);
    const maxRowCount = Math.min(worksheet.rowCount || 0, 2000);
    if (worksheet.rowCount > 2000 || worksheet.columnCount > 80) {
      allWarnings.push(
        `Only the first 2,000 rows and 80 columns of “${worksheet.name}” were read. Split that sheet into smaller files if you need the rest.`,
      );
    }

    for (let r = 1; r <= maxRowCount; r++) {
      const row = worksheet.getRow(r);
      if (row.hidden) {
        hiddenRowIndices.add(r - 1);
      }
      const rowCells: string[] = [];
      const rowCellCount = Math.max(maxColCount, Math.min(row.cellCount, 80));
      maxColCount = Math.max(maxColCount, rowCellCount);

      for (let c = 1; c <= rowCellCount; c++) {
        const cell = row.getCell(c);
        if (cell.isMerged && cell.master.address !== cell.address) {
          mergedCells.add(`${r - 1}:${c - 1}`);
          rowCells.push('');
          continue;
        }
        const val = cell.value;
        let strVal = '';

        if (val === null || val === undefined) {
          strVal = '';
        } else if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
          strVal = String(val);
          if (typeof val === 'number') nativeNumberCells.add(`${r - 1}:${c - 1}`);
        } else if (val instanceof Date) {
          strVal = val.toISOString().slice(0, 10);
        } else if (typeof val === 'object') {
          if ('formula' in val || 'sharedFormula' in val) {
            const formulaStr =
              ('formula' in val && typeof val.formula === 'string'
                ? val.formula
                : 'sharedFormula' in val && typeof val.sharedFormula === 'string'
                  ? val.sharedFormula
                  : 'FORMULA') || 'FORMULA';
            formulaMap.set(`${r - 1}:${c - 1}`, formulaStr);
            if ('result' in val && val.result !== undefined && val.result !== null) {
              if (typeof val.result === 'object' && 'error' in val.result) {
                strVal = String(val.result.error);
              } else {
                strVal = String(val.result);
                if (typeof val.result === 'number') nativeNumberCells.add(`${r - 1}:${c - 1}`);
              }
            } else {
              strVal = `=${formulaStr}`;
              allWarnings.push(
                `Cell ${columnIndexToExcelAlpha(c - 1)}${r} in "${worksheet.name}" contains formula "=${formulaStr}" without a cached result value.`,
              );
            }
          } else if ('richText' in val && Array.isArray(val.richText)) {
            strVal = val.richText.map((rt) => rt.text ?? '').join('');
          } else if ('text' in val && typeof val.text === 'string') {
            strVal = val.text;
          } else {
            strVal = cell.text ?? '';
          }
        }

        rowCells.push(strVal);
      }
      grid.push(rowCells);
    }

    if (hiddenRowIndices.size > 0) {
      allWarnings.push(`Worksheet "${worksheet.name}" contains ${hiddenRowIndices.size} hidden row(s).`);
    }

    const sheetId = `xlsx_sheet_${sheetIdNum}`;
    const { sheet, warnings } = buildExtractedSheetFromGrid({
      sheetId,
      sheetName: worksheet.name || `Sheet ${sheetIdNum}`,
      grid,
      headerRowIndex: options.headerRowsBySheet?.get(sheetId) ?? options.headerRowIndex,
      isHiddenSheet,
      hiddenRowIndices,
      mergedCellRanges,
      mergedCells,
      formulaMap,
      nativeNumberCells,
    });

    sheets.push(sheet);
    allWarnings.push(...warnings);
  });

  return { sheets, warnings: allWarnings };
}

// ============================================================================
// 5. SEARCHABLE & SCANNED PDF PARSER (Prompt 07 §§4, 5)
// ============================================================================

/**
 * Tokenizes a line of extracted PDF or OCR text into tabular cells if it resembles a specification row.
 */
function tokenizeTextLineIntoCells(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  // 1. Pipe-delimited table line: "POM-A01 | Chest Width | 1.0 | 52.0 | 54.0"
  if (trimmed.includes('|')) {
    return trimmed
      .split('|')
      .map((c) => c.trim())
      .filter((c, idx, arr) => !(c === '' && (idx === 0 || idx === arr.length - 1)));
  }

  // 2. Tab-delimited table line
  if (line.includes('\t')) {
    return line.split('\t').map((c) => c.trim());
  }

  // 3. Multi-space delimited table line (2 or more spaces)
  const multiSpaceParts = trimmed.split(/\s{2,}/).map((c) => c.trim());
  if (multiSpaceParts.length >= 3) {
    return multiSpaceParts;
  }

  // 4. Structured POM / BOM code line with single spaces: e.g. "POM-A01 Chest_Width 50.0 52.0 54.0"
  const pomPattern = trimmed.match(
    /^([A-Z]{2,5}[-_]?[A-Z0-9]{1,5})\s+([A-Za-z][A-Za-z0-9\s/()_-]+?)\s+([+-]?\d+(?:\.\d+)?(?:\s+[+-]?\d+(?:\.\d+)?)+)$/,
  );
  if (pomPattern) {
    const [, code, name, nums] = pomPattern;
    return [code.trim(), name.trim(), ...nums.trim().split(/\s+/)];
  }

  // 5. Key: Value pair line: e.g. "Style Code: RUN-2026-01"
  const kvMatch = trimmed.match(/^([A-Za-z][A-Za-z0-9\s/()_-]{1,40})\s*:\s*(.+)$/);
  if (kvMatch) {
    return [kvMatch[1].trim(), kvMatch[2].trim()];
  }

  return [trimmed];
}

function readTextTables(lines: string[], requireKnownHeader = false) {
  const source = lines
    .map((text) => ({ text, cells: tokenizeTextLineIntoCells(text) }))
    .filter((line) => line.cells.length >= 2);
  if (!source.length) return { tables: [], ambiguousRows: 0 };
  const headerIndices = source.flatMap((line, index) => (isKnownSheetHeader(line.cells) ? [index] : []));
  if (!headerIndices.length && !requireKnownHeader)
    headerIndices.push(findSheetHeader(source.map((line) => line.cells)));
  const tables: string[][][] = [];
  let ambiguousRows = 0;
  for (const [index, start] of headerIndices.entries()) {
    const headings = source[start].cells;
    const rows = [headings];
    for (const line of source.slice(start + 1, headerIndices[index + 1])) {
      if (line.cells.length === headings.length) {
        rows.push(line.cells);
        continue;
      }
      // Pipes between cells can explicitly mark a blank first or last cell.
      // Leave out short rows whose empty cell cannot be located.
      const explicitCells = line.text.includes('|') ? line.text.split('|').map((cell) => cell.trim()) : [];
      if (explicitCells.length === headings.length) rows.push(explicitCells);
      else ambiguousRows++;
    }
    if (rows.length > 1) tables.push(rows);
  }
  return { tables, ambiguousRows };
}

export async function parsePdfBuffer(buffer: Buffer): Promise<{
  detectedFormat: 'pdf_searchable' | 'pdf_scanned_or_mixed';
  pdfPages: ExtractedPdfPage[];
  sheets: ExtractedTableSheet[];
  warnings: string[];
}> {
  const { getDocument, PasswordException, InvalidPDFException, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const packagePath = import.meta.resolve('pdfjs-dist/package.json');
  const task = getDocument({
    data: new Uint8Array(buffer),
    cMapUrl: fileURLToPath(new URL('cmaps/', packagePath)),
    standardFontDataUrl: fileURLToPath(new URL('standard_fonts/', packagePath)),
    wasmUrl: fileURLToPath(new URL('wasm/', packagePath)),
    stopAtErrors: true,
  });
  const pdfPages: ExtractedPdfPage[] = [];
  const sheets: ExtractedTableSheet[] = [];
  const warnings: string[] = [];

  try {
    const document = await task.promise;
    const taggedHeaders: PdfTableReadContext = new Map();
    const tablesByPage: Array<{ pageNumber: number; tables: PdfImportTable[] }> = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      try {
        const { width: widthPt, height: heightPt } = page.getViewport({ scale: 1 });
        const [{ items }, tree] = await Promise.all([
          page.getTextContent({ includeMarkedContent: true }),
          page.getStructTree().catch(() => null),
        ]);
        const textLines: string[] = [];
        let line = '';
        let characterHeight = 0;
        for (const item of items) {
          if (!('str' in item)) continue;
          if (item.height > 0) characterHeight = item.height;
          // PDF.js represents spacing between positioned cells as a wide space.
          // Keep visible column breaks without adding or changing cell values.
          line += item.str === ' ' && item.width >= Math.max(10, characterHeight * 1.1) ? '\t' : item.str;
          if (item.hasEOL) {
            if (line.trim()) textLines.push(line.trim());
            line = '';
            characterHeight = 0;
          }
        }
        if (line.trim()) textLines.push(line.trim());

        // Some embedded fonts return control codes in place of visible characters.
        // Keep the page for inspection and require corrected text before using its rows.
        const needsCorrection = textLines.some((line) => hasControlCharacter(line, true));
        const displayLines = textLines.map((line) => replaceControlCharacters(normalizePdfCjkGlyphs(line), '\uFFFD'));
        const hasDigitalTextLayer = displayLines.length > 0;
        let tables: PdfImportTable[] = [];
        let ambiguousRows = 0;
        if (!needsCorrection && hasDigitalTextLayer) {
          const tagged = readTaggedPdfTables(tree, collectPdfMarkedText(items), taggedHeaders);
          if (tagged.tables.length || tagged.handledTaggedRows) {
            ({ tables, ambiguousRows } = tagged);
          } else {
            const textItems = items.filter((item): item is TextItem => 'str' in item && Boolean(item.str.trim()));
            const positioned =
              textItems.length >= 4
                ? readPositionedPdfTables(
                    textItems,
                    await page.getOperatorList().catch(() => ({ fnArray: [], argsArray: [] })),
                    OPS,
                    isKnownSheetHeader,
                  )
                : { tables: [], ambiguousRows: 0 };
            const hasPositionedRows = positioned.tables.length > 0 || positioned.ambiguousRows > 0;
            const textual = readTextTables(
              displayLines.filter((line) => line.includes('|') || (!hasPositionedRows && !tree && line.includes('\t'))),
              Boolean(tree),
            );
            tables = [...positioned.tables, ...textual.tables.map((rows) => ({ rows }))];
            ambiguousRows = positioned.ambiguousRows + textual.ambiguousRows;
            if (!tables.length && tagged.hasTaggedTables) ambiguousRows = Math.max(ambiguousRows, tagged.ambiguousRows);
          }
        }
        if (needsCorrection) {
          warnings.push(
            `Some characters on page ${pageNumber} couldn’t be read. Paste the correct chart text for that page before matching its rows.`,
          );
        }
        if (ambiguousRows) {
          warnings.push(
            `Some rows on page ${pageNumber} were left out because their columns couldn’t be matched. Compare the result with the original or paste corrected chart text.`,
          );
        }
        pdfPages.push({
          pageNumber,
          hasDigitalTextLayer,
          extractedText: displayLines.join('\n'),
          textLines: displayLines,
          candidateTableRows: tables[0]?.rows ?? [],
          requiresOcrForText: !hasDigitalTextLayer || needsCorrection,
          needsTableReview: ambiguousRows > 0,
          widthPt,
          heightPt,
        });

        if (tables.length) tablesByPage.push({ pageNumber, tables });
      } finally {
        page.cleanup();
      }
    }
    for (const { pageNumber, tables } of tablesByPage) {
      for (const [tableIndex, table] of tables.entries()) {
        const built = buildExtractedSheetFromGrid({
          sheetId: `pdf_page_${pageNumber}${tableIndex ? `_table_${tableIndex + 1}` : ''}`,
          sheetName: `PDF page ${pageNumber}${table.title ? ` · ${table.title}` : tables.length > 1 ? ` · Chart ${tableIndex + 1}` : ''}`,
          grid: table.rows,
          headerRowIndex: 0,
        });
        sheets.push(built.sheet);
        warnings.push(...built.warnings);
      }
    }
  } catch (error) {
    if (error instanceof PasswordException) {
      throw new Error('This PDF is password-protected. Save a copy without a password and try again.');
    }
    if (error instanceof InvalidPDFException || pdfPages.length === 0) {
      throw new Error('Couldn’t read this PDF. Open it and save a fresh copy, then choose that file.');
    }
    throw new Error(
      'Couldn’t read every page in this PDF. Save a fresh copy or export the chart as Excel or CSV, then try again.',
    );
  } finally {
    await task.destroy();
  }

  const scannedPageCount = pdfPages.filter((page) => !page.hasDigitalTextLayer).length;
  if (scannedPageCount) {
    warnings.push(
      `${scannedPageCount} of ${pdfPages.length} pages have no selectable text. Read the scan or paste the chart text for those pages.`,
    );
  }
  return {
    detectedFormat: pdfPages.some((page) => page.requiresOcrForText) ? 'pdf_scanned_or_mixed' : 'pdf_searchable',
    pdfPages,
    sheets,
    warnings,
  };
}

// ============================================================================
// 6. SCALABLE VECTOR GRAPHICS (.SVG) IMPORTER (Prompt 07 §8)
// ============================================================================

function extractAttr(tag: string, attrName: string): string | undefined {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = tag.match(regex);
  return m ? (m[1] ?? m[2]) : undefined;
}

export function parseSvgForImport(rawSvg: string): {
  svgSummary: ExtractedSvgSummary;
  extractedObjects: DrawingVectorObject[];
  extractedAnnotations: DrawingAnnotation[];
  warnings: string[];
} {
  const audit = sanitizeSvgContent(rawSvg);
  const clean = audit.sanitizedSvg;
  const warnings: string[] = [];

  if (audit.strippedThreats.length > 0) {
    warnings.push(`SVG security sanitizer stripped unsafe construct(s): ${audit.strippedThreats.join(', ')}.`);
  }

  const svgTagMatch = clean.match(/<svg\b[^>]*>/i);
  const svgTag = svgTagMatch ? svgTagMatch[0] : '<svg viewBox="0 0 1000 620">';
  const viewBox = extractAttr(svgTag, 'viewBox') ?? '0 0 1000 620';
  const vbParts = viewBox
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const widthAttr = parseFloat(extractAttr(svgTag, 'width') ?? '');
  const heightAttr = parseFloat(extractAttr(svgTag, 'height') ?? '');
  const width = Number.isFinite(widthAttr) && widthAttr > 0 ? widthAttr : vbParts[2] || 1000;
  const height = Number.isFinite(heightAttr) && heightAttr > 0 ? heightAttr : vbParts[3] || 620;

  // Detect unsupported constructs that require reference-layer fallback
  const unsupportedConstructs: string[] = [];
  const checkUnsupported = [
    { tag: 'filter', label: '<filter> SVG filter effects' },
    { tag: 'mask', label: '<mask> alpha/luminance masking' },
    { tag: 'pattern', label: '<pattern> fill patterns' },
    { tag: 'clipPath', label: '<clipPath> clipping paths' },
    { tag: 'linearGradient', label: '<linearGradient> gradient fills' },
    { tag: 'radialGradient', label: '<radialGradient> gradient fills' },
  ];
  for (const item of checkUnsupported) {
    if (new RegExp(`<${item.tag}\\b`, 'i').test(clean)) {
      unsupportedConstructs.push(item.label);
    }
  }
  if (unsupportedConstructs.length > 0) {
    warnings.push(
      `SVG contains complex vector construct(s) (${unsupportedConstructs.join(', ')}) which are preserved in the visual reference layer.`,
    );
  }

  const extractedObjects: DrawingVectorObject[] = [];
  const extractedAnnotations: DrawingAnnotation[] = [];

  // Extract <path>, <rect>, <circle>, <ellipse>, <line>, <polygon>
  const shapeRegex = /<(path|rect|circle|ellipse|line|polygon)\b[^>]*\/?>/gi;
  let idx = 1;
  for (const shapeMatch of clean.matchAll(shapeRegex)) {
    const tagType = shapeMatch[1].toLowerCase();
    const tagStr = shapeMatch[0];
    const idAttr = extractAttr(tagStr, 'id') || `svg_imp_shape_${idx}`;
    const stroke = extractAttr(tagStr, 'stroke') || '#1C1917';
    const strokeWidth = parseFloat(extractAttr(tagStr, 'stroke-width') ?? '2') || 2;
    const fill = extractAttr(tagStr, 'fill') || 'none';

    if (tagType === 'path') {
      const d = extractAttr(tagStr, 'd') ?? '';
      if (d) {
        extractedObjects.push({
          id: `obj_${idAttr}_${idx}`,
          layerId: 'lyr_silhouette',
          name: `Imported Path ${idx}`,
          kind: 'path',
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          flipX: false,
          flipY: false,
          radius: 0,
          sides: 6,
          points: [],
          closed: /z\s*$/i.test(d),
          svgPathD: d,
          strokeColor: stroke,
          strokeWidth,
          seamStyle: 'solid_contour',
          fillColor: fill,
          opacity: 1,
          visible: true,
          locked: false,
          childIds: [],
        });
      }
    } else if (tagType === 'rect') {
      const x = parseFloat(extractAttr(tagStr, 'x') ?? '0') || 0;
      const y = parseFloat(extractAttr(tagStr, 'y') ?? '0') || 0;
      const w = parseFloat(extractAttr(tagStr, 'width') ?? '80') || 80;
      const h = parseFloat(extractAttr(tagStr, 'height') ?? '80') || 80;
      extractedObjects.push({
        id: `obj_${idAttr}_${idx}`,
        layerId: 'lyr_silhouette',
        name: `Imported Rect ${idx}`,
        kind: 'rect',
        x,
        y,
        width: w,
        height: h,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: parseFloat(extractAttr(tagStr, 'rx') ?? '0') || 0,
        sides: 4,
        points: [],
        closed: true,
        strokeColor: stroke,
        strokeWidth,
        seamStyle: 'solid_contour',
        fillColor: fill,
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      });
    } else if (tagType === 'circle' || tagType === 'ellipse') {
      const cx = parseFloat(extractAttr(tagStr, 'cx') ?? '50') || 50;
      const cy = parseFloat(extractAttr(tagStr, 'cy') ?? '50') || 50;
      const r = parseFloat(extractAttr(tagStr, 'r') ?? '25') || 25;
      const rx = parseFloat(extractAttr(tagStr, 'rx') ?? String(r)) || r;
      const ry = parseFloat(extractAttr(tagStr, 'ry') ?? String(r)) || r;
      extractedObjects.push({
        id: `obj_${idAttr}_${idx}`,
        layerId: 'lyr_silhouette',
        name: `Imported ${tagType === 'circle' ? 'Circle' : 'Ellipse'} ${idx}`,
        kind: 'ellipse',
        x: cx - rx,
        y: cy - ry,
        width: rx * 2,
        height: ry * 2,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: r,
        sides: 6,
        points: [],
        closed: true,
        strokeColor: stroke,
        strokeWidth,
        seamStyle: 'solid_contour',
        fillColor: fill,
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      });
    } else if (tagType === 'line') {
      const x1 = parseFloat(extractAttr(tagStr, 'x1') ?? '0') || 0;
      const y1 = parseFloat(extractAttr(tagStr, 'y1') ?? '0') || 0;
      const x2 = parseFloat(extractAttr(tagStr, 'x2') ?? '100') || 100;
      const y2 = parseFloat(extractAttr(tagStr, 'y2') ?? '100') || 100;
      extractedObjects.push({
        id: `obj_${idAttr}_${idx}`,
        layerId: 'lyr_seams',
        name: `Imported Line ${idx}`,
        kind: 'line',
        x: x1,
        y: y1,
        x2,
        y2,
        width: Math.abs(x2 - x1) || 1,
        height: Math.abs(y2 - y1) || 1,
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        flipX: false,
        flipY: false,
        radius: 0,
        sides: 2,
        points: [],
        closed: false,
        strokeColor: stroke,
        strokeWidth,
        seamStyle: 'solid_contour',
        fillColor: 'none',
        opacity: 1,
        visible: true,
        locked: false,
        childIds: [],
      });
    }
    idx += 1;
  }

  // Extract <text> elements into editable text objects & candidate callout annotations
  const textRegex = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let textIdx = 1;
  for (const textMatch of clean.matchAll(textRegex)) {
    const attrs = textMatch[1];
    const innerText = textMatch[2]
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!innerText) continue;

    const x = Math.max(0, Math.min(2000, parseFloat(extractAttr(attrs, 'x') ?? '100') || 100));
    const y = Math.max(0, Math.min(2000, parseFloat(extractAttr(attrs, 'y') ?? '100') || 100));
    const fontSize = parseFloat(extractAttr(attrs, 'font-size') ?? '14') || 14;

    extractedObjects.push({
      id: `obj_svg_text_${textIdx}`,
      layerId: 'lyr_callouts',
      name: `Imported Text: ${innerText.slice(0, 32)}`,
      kind: 'text',
      x,
      y,
      width: Math.max(40, innerText.length * 8),
      height: 24,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      flipX: false,
      flipY: false,
      radius: 0,
      sides: 4,
      points: [],
      closed: false,
      strokeColor: '#1C1917',
      strokeWidth: 1,
      seamStyle: 'solid_contour',
      fillColor: '#1C1917',
      opacity: 1,
      visible: true,
      locked: false,
      childIds: [],
      textValue: innerText.slice(0, 400),
      fontSize: Math.max(6, Math.min(120, fontSize)),
    });

    extractedAnnotations.push({
      id: `ann_svg_${textIdx}`,
      viewType: 'front',
      label: innerText.slice(0, 120),
      annotationKind: /^POM[-_]/i.test(innerText) ? 'callout_pom' : 'text_note',
      leaderStyle: 'pin_badge',
      anchorX: x,
      anchorY: y,
      targetX: Math.min(2000, x + 20),
      targetY: Math.min(2000, y + 10),
      notes: 'Extracted from imported SVG <text> node',
    });

    textIdx += 1;
  }

  return {
    svgSummary: {
      viewBox,
      width,
      height,
      editableShapesCount: extractedObjects.filter((o) => o.kind !== 'text').length,
      editableTextCount: extractedAnnotations.length,
      unsupportedConstructs,
      strippedSecurityThreats: audit.strippedThreats,
      sanitizedSvg: clean,
    },
    extractedObjects,
    extractedAnnotations,
    warnings,
  };
}

// ============================================================================
// 7. TEXT RECOGNITION (OCR) ENGINE (Prompt 07 §7)
// ============================================================================

export async function executeNonAiOcr(params: {
  buffer: Buffer;
  mimeType: string;
  sourcePageOrRegion?: string;
  pageNumber?: number;
  manualOverrideText?: string;
  onProgress?: (progressPct: number, statusMessage: string) => void;
  signal?: AbortSignal;
}): Promise<{
  ocrResult: OcrExtractionResult;
  extractedSheet?: ExtractedTableSheet;
}> {
  if (params.signal?.aborted) throw new Error('Scan reading was cancelled.');
  const manualText = params.manualOverrideText;
  const manual = manualText !== undefined;
  if (manualText !== undefined && manualText.length > 60_000) {
    throw new Error('Paste at most 60,000 characters at a time.');
  }
  const page = params.pageNumber ?? 1;
  params.onProgress?.(10, manual ? 'Reading pasted text…' : 'Reading printed text…');
  let lines: OcrRecognitionLine[];
  if (manualText !== undefined) {
    lines = manualText
      .split(/\r?\n/)
      .filter((text) => text.trim())
      .map((text, lineIndex) => ({ text, lineIndex, confidencePct: null }));
  } else {
    try {
      lines = await readPrintedText(params.buffer, params.mimeType, page, params.signal);
    } catch (error) {
      if (params.signal?.aborted) throw new Error('Scan reading was cancelled.');
      if (error instanceof Error && error.message.startsWith('Scan reading is unavailable')) throw error;
      throw new Error('This page could not be read. Try a clear scan or paste the chart text.');
    }
  }

  const warnings: string[] = [];
  if (!lines.length) {
    warnings.push('No printed text was recognized. Attach the scan for reference or paste the chart text manually.');
  }
  if (lines.some((line) => line.confidencePct !== null && line.confidencePct < 75)) {
    warnings.push('Some lines have low scan confidence. Check them against the original before importing.');
  }
  const overallConfidencePct =
    manual || !lines.length
      ? null
      : Number((lines.reduce((sum, line) => sum + (line.confidencePct ?? 0), 0) / lines.length).toFixed(1));
  params.onProgress?.(100, 'Text ready to review.');

  const recognizedText = lines.map((l) => l.text).join('\n');
  const { tables, ambiguousRows } = readTextTables(lines.map((line) => line.text));
  const candidateRows = tables[0] ?? [];
  if (ambiguousRows) {
    warnings.push(
      'Some rows were left out because their columns couldn’t be matched. Use a | between every pair of cells, including blank cells.',
    );
  }
  if (tables.length > 1) {
    warnings.push('The first chart is ready to match. Paste one chart at a time to review the others.');
  }

  const ocrResult = OcrExtractionResultSchema.parse({
    engineName: manual ? 'Manually entered text' : 'Tesseract',
    executedAt: new Date().toISOString(),
    sourcePageOrRegion:
      params.sourcePageOrRegion ?? (params.mimeType === 'application/pdf' ? `Page ${page}` : 'Full image'),
    overallConfidencePct,
    recognizedText,
    userCorrectedText: params.manualOverrideText,
    lines,
    candidateRows,
    warnings,
  });

  let extractedSheet: ExtractedTableSheet | undefined;
  if (candidateRows.length >= 2) {
    const built = buildExtractedSheetFromGrid({
      sheetId: params.mimeType === 'application/pdf' ? `ocr_extracted_page_${page}` : 'ocr_extracted_sheet_1',
      sheetName: `Text from scan · ${ocrResult.sourcePageOrRegion}`,
      grid: candidateRows,
      headerRowIndex: 0,
    });
    extractedSheet = built.sheet;
  }

  return { ocrResult, extractedSheet };
}

// ============================================================================
// 8. UNIFIED DOCUMENT PARSER ENTRY POINT (`parseUploadedDocumentBuffer`)
// ============================================================================

export async function parseUploadedDocumentBuffer(input: {
  importSessionId: string;
  projectId: string;
  sourceAssetId: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  headerRowIndex?: number;
  headerRowsBySheet?: ReadonlyMap<string, number>;
}): Promise<ParsedImportDocument> {
  const formatCheck = detectAndValidateImportFormat({
    fileName: input.fileName,
    mimeType: input.mimeType,
    buffer: input.buffer,
  });

  const sha256Hex = crypto.createHash('sha256').update(input.buffer).digest('hex');
  const nowIso = new Date().toISOString();

  let detectedFormat = formatCheck.detectedFormat;
  let sheets: ExtractedTableSheet[] = [];
  let pdfPages: ExtractedPdfPage[] = [];
  let svgSummary: ExtractedSvgSummary | undefined;
  let ocrResult: OcrExtractionResult | undefined;
  const warnings: string[] = [];
  const errors: string[] = [];

  if (formatCheck.detectedFormat === 'csv') {
    const res = parseSpreadsheetText(formatCheck.csvText, {
      headerRowIndex: input.headerRowsBySheet?.get('csv_sheet_1') ?? input.headerRowIndex,
    });
    sheets = res.sheets;
    warnings.push(...res.warnings);
  } else if (detectedFormat === 'xlsx') {
    const res = await parseXlsxBuffer(input.buffer, {
      headerRowIndex: input.headerRowIndex,
      headerRowsBySheet: input.headerRowsBySheet,
    });
    sheets = res.sheets;
    warnings.push(...res.warnings);
  } else if (detectedFormat === 'pdf_searchable' || detectedFormat === 'pdf_scanned_or_mixed') {
    const res = await parsePdfBuffer(input.buffer);
    detectedFormat = res.detectedFormat;
    pdfPages = res.pdfPages;
    sheets = res.sheets;
    warnings.push(...res.warnings);
  } else if (detectedFormat === 'svg') {
    const res = parseSvgForImport(input.buffer.toString('utf8'));
    svgSummary = res.svgSummary;
    warnings.push(...res.warnings);
  } else if (detectedFormat === 'raster_image') {
    warnings.push('Use this image as a reference, or read the printed chart text before mapping.');
  } else if (detectedFormat === 'runpack_archive') {
    const archive = backupRestoreService.parseAndVerifyArchive(input.buffer.toString('utf8'));
    warnings.push(
      `Verified RUN APPAREL project archive "${archive.project.style.styleCode} — ${archive.project.style.styleName}" (checksum ${archive.checksumSha256Hex}). Ready to import as a new cloned project without overwriting existing projects.`,
    );
  } else if (detectedFormat === 'cad_reference_only') {
    warnings.push(
      'Pattern CAD file (.dxf/.rul) verified for attachment & provenance archiving. Full ASTM/AAMA cutting-pattern geometry conversion is outside Version 1.',
    );
  }

  return ParsedImportDocumentSchema.parse({
    importSessionId: input.importSessionId,
    projectId: input.projectId,
    sourceAssetId: input.sourceAssetId,
    fileName: formatCheck.sanitizedFileName,
    mimeType: formatCheck.normalizedMimeType,
    sizeBytes: input.buffer.byteLength,
    sha256Hex,
    detectedFormat,
    parserVersion: IMPORT_PARSER_VERSION,
    parsedAt: nowIso,
    sheets,
    pdfPages,
    svgSummary,
    ocrResult,
    imageMetadata: formatCheck.imageMetadata,
    warnings,
    errors,
  });
}

// ============================================================================
// 9. RULE-BASED HEADER & ALIAS FIELD MAPPER (Prompt 07 §§10, 12)
// ============================================================================

interface HeaderAliasRule {
  targetField: ColumnMappingTargetField;
  exactMatches: string[];
  aliasPatterns: RegExp[];
}

function headingKey(value: string) {
  return removeDirectionMarks(value)
    .normalize('NFKC')
    .replace(/[\u0640\u064b-\u0652\u0670]/gu, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, ' ');
}

const supplierMeasurementCodes = [
  'code mesure',
  'code de mesure',
  'código de medida',
  'código de medición',
  '测量代码',
  'رمز القياس',
  'پیمائش کا کوڈ',
];
const supplierMeasurementNames = [
  'point de mesure',
  'nom de la mesure',
  'punto de medida',
  'punto de medición',
  '测量部位',
  '测量项目',
  'موضع القياس',
  'نقطة القياس',
  'پیمائش کی جگہ',
  'پیمائش کا نام',
];
const MEASUREMENT_IDENTITY_HEADINGS = new Set([...supplierMeasurementCodes, ...supplierMeasurementNames]);

const DOMAIN_HEADER_RULES: Record<ImportTargetDomain, HeaderAliasRule[]> = {
  measurements_pom: [
    {
      targetField: 'pom_code',
      exactMatches: ['pom code', 'pom_code', 'pom id', 'code', 'pom #', 'ref code', ...supplierMeasurementCodes],
      aliasPatterns: [/^pom\s*(code|id|no|#)$/i, /^point\s*id$/i],
    },
    {
      targetField: 'pom_name',
      exactMatches: [
        'pom name',
        'point of measure',
        'measurement point',
        'measurement name',
        'description',
        'pom description',
        ...supplierMeasurementNames,
      ],
      aliasPatterns: [/point\s*of\s*measure/i, /^pom\s*(name|desc)/i, /^measurement\s*point$/i],
    },
    {
      targetField: 'pom_measurement_method',
      exactMatches: [
        'how to measure',
        'measurement method',
        'method',
        'measuring instruction',
        'méthode de mesure',
        'método de medición',
        '测量方法',
        'طريقة القياس',
        'پیمائش کا طریقہ',
      ],
      aliasPatterns: [/how\s*to\s*measure/i, /measure\s*method/i],
    },
    {
      targetField: 'pom_tolerance_minus',
      exactMatches: ['tol -', 'tol-', 'tolerance -', 'minus tol', 'tol minus', '- tol', '-tol', '下偏差'],
      aliasPatterns: [
        /tol(erance)?\s*[-−]/i,
        /minus\s*tol/i,
        /^(?:tolérance|tolerancia|التفاوت|السماحية|قابل قبول فرق)\s*\(?\s*[-−]\s*\)?$/iu,
      ],
    },
    {
      targetField: 'pom_tolerance_plus',
      exactMatches: ['tol +', 'tol+', 'tolerance +', 'plus tol', 'tol plus', '+ tol', '+tol', '上偏差'],
      aliasPatterns: [
        /tol(erance)?\s*\+/i,
        /plus\s*tol/i,
        /^(?:tolérance|tolerancia|التفاوت|السماحية|قابل قبول فرق)\s*\(?\s*\+\s*\)?$/iu,
      ],
    },
    {
      targetField: 'pom_tolerance_symmetric',
      exactMatches: [
        'tol',
        'tolerance',
        'tol +/-',
        'tol ±',
        '+/-',
        '±',
        'tolérance',
        'tolerancia',
        '公差',
        '尺寸公差',
        'التفاوت',
        'السماحية',
        'قابل قبول فرق',
      ],
      aliasPatterns: [/^tol(erance)?(\s*(\+\/-|±))?$/i],
    },
    {
      targetField: 'pom_unit',
      exactMatches: [
        'unit',
        'uom',
        'units',
        'measure unit',
        'unité',
        'unité de mesure',
        'unidad',
        'unidad de medida',
        '单位',
        '计量单位',
        'وحدة القياس',
        'پیمائش کی اکائی',
        'اکائی',
      ],
      aliasPatterns: [/^(unit|uom)s?$/i],
    },
    {
      targetField: 'pom_base_size_value',
      exactMatches: ['base', 'base size', 'sample size', 'base value'],
      aliasPatterns: [/^base(\s*size|\s*val)?$/i],
    },
    {
      targetField: 'pom_step_increment',
      exactMatches: ['step', 'grade step', 'increment', 'grading step'],
      aliasPatterns: [/grade\s*step/i, /^increment$/i],
    },
    {
      targetField: 'pom_dimension_type',
      exactMatches: ['dimension type', 'measure type'],
      aliasPatterns: [/dimension\s*type/i],
    },
    {
      targetField: 'pom_notes',
      exactMatches: [
        'notes',
        'remarks',
        'comments',
        'pom notes',
        'remarques',
        'observaciones',
        '备注',
        'ملاحظات',
        'نوٹس',
      ],
      aliasPatterns: [/^(notes|remarks|comments)$/i],
    },
  ],
  materials: [
    {
      targetField: 'material_code',
      exactMatches: ['material code', 'mat code', 'fabric code', 'code', 'quality code'],
      aliasPatterns: [/^(mat(erial)?|fabric)\s*code$/i],
    },
    {
      targetField: 'material_name',
      exactMatches: ['material name', 'fabric name', 'material', 'fabric', 'name', 'quality'],
      aliasPatterns: [/^(mat(erial)?|fabric)\s*name$/i],
    },
    {
      targetField: 'material_type',
      exactMatches: ['material type', 'type', 'fabric type', 'construction type'],
      aliasPatterns: [/^(mat(erial)?|fabric)\s*type$/i],
    },
    {
      targetField: 'material_fiber_composition',
      exactMatches: ['composition', 'fiber composition', 'fiber content', 'content'],
      aliasPatterns: [/fiber|composition|content/i],
    },
    {
      targetField: 'material_weight_gsm',
      exactMatches: ['weight', 'gsm', 'weight gsm', 'weight (gsm)', 'g/m2'],
      aliasPatterns: [/\b(gsm|weight)\b|g\s*\/\s*m(?:\^?2|²)|oz\s*\/\s*yd(?:\^?2|²)/i],
    },
    {
      targetField: 'material_width_cm',
      exactMatches: ['width', 'width cm', 'cuttable width', 'width (cm)'],
      aliasPatterns: [/width/i],
    },
    {
      targetField: 'material_supplier',
      exactMatches: ['supplier', 'mill', 'vendor', 'fabric mill'],
      aliasPatterns: [/^(supplier|mill|vendor)$/i],
    },
  ],
  bom: [
    {
      targetField: 'bom_part_code',
      exactMatches: ['part code', 'bom code', 'item code', 'code', 'trim code', 'ref'],
      aliasPatterns: [/^(part|bom|item|trim)\s*(code|no|id)$/i],
    },
    {
      targetField: 'bom_component_name',
      exactMatches: ['component', 'component name', 'item', 'item name', 'description', 'trim'],
      aliasPatterns: [/^(component|item|trim)(\s*name|\s*desc)?$/i],
    },
    {
      targetField: 'bom_category',
      exactMatches: ['category', 'bom category', 'type', 'item type'],
      aliasPatterns: [/^(bom\s*)?(category|type)$/i],
    },
    {
      targetField: 'bom_placement',
      exactMatches: ['placement', 'location', 'position', 'where used'],
      aliasPatterns: [/^(placement|location|position|where\s*used)$/i],
    },
    {
      targetField: 'bom_material_ref',
      exactMatches: ['material', 'material ref', 'fabric ref', 'material code', 'linked material code'],
      aliasPatterns: [/material\s*(ref|code|id)?/i],
    },
    {
      targetField: 'bom_consumption_per_unit',
      exactMatches: ['consumption', 'qty', 'quantity', 'usage', 'yield', 'consumption per unit'],
      aliasPatterns: [/^(consumption|qty|quantity|usage|yield)/i],
    },
    {
      targetField: 'bom_unit',
      exactMatches: ['unit', 'uom', 'units'],
      aliasPatterns: [/^(unit|uom)s?$/i],
    },
    {
      targetField: 'bom_wastage_pct',
      exactMatches: ['wastage', 'wastage %', 'waste %', 'allowance %', 'wastage pct'],
      aliasPatterns: [/wast(e|age)/i],
    },
    {
      targetField: 'bom_supplier',
      exactMatches: ['supplier', 'vendor', 'source'],
      aliasPatterns: [/^(supplier|vendor|source)$/i],
    },
    {
      targetField: 'bom_notes',
      exactMatches: ['notes', 'remarks', 'comments'],
      aliasPatterns: [/^(notes|remarks|comments)$/i],
    },
  ],
  construction: [
    {
      targetField: 'construction_op_code',
      exactMatches: ['op code', 'operation code', 'seam code', 'code'],
      aliasPatterns: [/^(op(eration)?|seam)\s*code$/i],
    },
    {
      targetField: 'construction_category',
      exactMatches: ['category', 'operation category'],
      aliasPatterns: [/category/i],
    },
    {
      targetField: 'construction_area_seam',
      exactMatches: ['area', 'seam', 'seam area', 'operation', 'location', 'area / seam'],
      aliasPatterns: [/^(area|seam|operation|location)/i],
    },
    {
      targetField: 'construction_stitch_iso',
      exactMatches: ['stitch', 'stitch type', 'iso stitch', 'iso 4915', 'stitch code'],
      aliasPatterns: [/\bstitch\s+(?:class|type|code)\b|\b4915\b/i],
    },
    {
      targetField: 'construction_seam_iso',
      exactMatches: ['seam type', 'seam class', 'iso seam', 'iso 4916'],
      aliasPatterns: [/seam\s*(type|class|iso)|4916/i],
    },
    {
      targetField: 'construction_seam_allowance_mm',
      exactMatches: ['seam allowance', 'allowance', 'sa (mm)', 'seam allowance (mm)', 'sa mm'],
      aliasPatterns: [/seam\s*allowance|\bsa\b/i],
    },
    {
      targetField: 'construction_spi',
      exactMatches: ['spi', 'spc', 'stitches per inch', 'stitch density'],
      aliasPatterns: [/\b(?:spi|spc|stitch\s*density)\b|\bstitches\s*(?:per\s+|\/)/i],
    },
    {
      targetField: 'construction_description',
      exactMatches: ['description', 'specification', 'instruction', 'method'],
      aliasPatterns: [/^(description|specification|instruction|method)$/i],
    },
    {
      targetField: 'construction_qc_checkpoint',
      exactMatches: ['qc', 'qc checkpoint', 'inspection', 'quality check'],
      aliasPatterns: [/\b(qc|checkpoint|inspection)\b/i],
    },
  ],
  colorways: [
    {
      targetField: 'colorway_code',
      exactMatches: ['colorway code', 'color code', 'cw code', 'code'],
      aliasPatterns: [/^(color(way)?|cw)\s*code$/i],
    },
    {
      targetField: 'colorway_name',
      exactMatches: ['colorway', 'colorway name', 'color name', 'color', 'shade', 'name'],
      aliasPatterns: [/^(color(way)?|shade)(\s*name)?$/i],
    },
    {
      targetField: 'colorway_pantone_ref',
      exactMatches: ['pantone', 'pantone ref', 'tcx', 'pms', 'color standard'],
      aliasPatterns: [/pantone|tcx|pms/i],
    },
    {
      targetField: 'colorway_hex',
      exactMatches: ['hex', 'hex code', 'rgb', 'srgb hex'],
      aliasPatterns: [/\bhex\b/i],
    },
    {
      targetField: 'colorway_status',
      exactMatches: ['status', 'colorway status', 'colourway status', 'color status', 'colour status', 'state'],
      aliasPatterns: [/^(colou?r(?:way)?|planning)\s+status$/i],
    },
  ],
  artwork_decoration: [
    {
      targetField: 'artwork_code',
      exactMatches: ['artwork code', 'art code', 'decoration code', 'graphic code', 'print code', 'code'],
      aliasPatterns: [/^(art(work)?|decoration|graphic|print)\s*code$/i],
    },
    {
      targetField: 'artwork_name',
      exactMatches: ['artwork name', 'artwork', 'decoration', 'graphic', 'graphic name', 'print name', 'logo', 'name'],
      aliasPatterns: [/^(art(work)?|decoration|graphic|print|logo)(\s*name)?$/i],
    },
    {
      targetField: 'artwork_method',
      exactMatches: ['method', 'print method', 'decoration method', 'technique', 'application', 'type'],
      aliasPatterns: [/(print|decoration|art(work)?)\s*(method|technique|type)|^method$|^technique$/i],
    },
    {
      targetField: 'artwork_placement',
      exactMatches: ['placement', 'print placement', 'location', 'position', 'artwork placement'],
      aliasPatterns: [/placement|location|position/i],
    },
    {
      targetField: 'artwork_dimensions',
      exactMatches: ['dimensions', 'size', 'artwork size', 'print size', 'width x height', 'dimensions spec'],
      aliasPatterns: [/dimension|size|width.*height/i],
    },
    {
      targetField: 'artwork_colors',
      exactMatches: [
        'colors',
        'colours',
        'artwork colors',
        'artwork colours',
        'ink colors',
        'pantone',
        'colorway note',
      ],
      aliasPatterns: [/colou?rs?|ink|pantone/i],
    },
    {
      targetField: 'artwork_notes',
      exactMatches: ['notes', 'production notes', 'remarks', 'comments', 'instructions'],
      aliasPatterns: [/^(production\s*)?(notes|remarks|comments|instructions)$/i],
    },
  ],
  labels_packaging: [
    {
      targetField: 'label_type',
      exactMatches: ['label type', 'type', 'label', 'packaging type', 'item type', 'label name'],
      aliasPatterns: [/^(label|packaging|packing)(\s*type|\s*name)?$|^type$/i],
    },
    {
      targetField: 'label_material',
      exactMatches: ['label material', 'material', 'substrate', 'fabric'],
      aliasPatterns: [/^(label\s*)?(material|substrate)$/i],
    },
    {
      targetField: 'label_placement',
      exactMatches: ['placement', 'label placement', 'location', 'position'],
      aliasPatterns: [/placement|location|position/i],
    },
    {
      targetField: 'label_attachment_method',
      exactMatches: ['attachment', 'attachment method', 'sewing method', 'application', 'how attached'],
      aliasPatterns: [/attach(ment)?|sewing\s*method|application/i],
    },
    {
      targetField: 'label_care_content_text',
      exactMatches: [
        'care text',
        'care instructions',
        'care or content text',
        'content text',
        'care label text',
        'wording',
        'text',
      ],
      aliasPatterns: [/care|content\s*text|wording/i],
    },
    {
      targetField: 'label_country_of_origin',
      exactMatches: ['country of origin', 'origin', 'coo', 'made in'],
      aliasPatterns: [/country\s*of\s*origin|\bcoo\b|made\s*in/i],
    },
    {
      targetField: 'label_dimensions',
      exactMatches: ['dimensions', 'size', 'label size', 'dimensions spec'],
      aliasPatterns: [/dimension|size/i],
    },
    {
      targetField: 'label_notes',
      exactMatches: ['notes', 'remarks', 'comments', 'packing notes'],
      aliasPatterns: [/^(packing\s*)?(notes|remarks|comments)$/i],
    },
  ],
  quality: [
    {
      targetField: 'quality_code',
      exactMatches: ['qc code', 'quality code', 'test code', 'check code', 'code'],
      aliasPatterns: [/^(qc|quality|test|check)\s*code$/i],
    },
    {
      targetField: 'quality_category',
      exactMatches: ['category', 'test category', 'quality category', 'check type', 'type'],
      aliasPatterns: [/^(quality|test|check)?\s*category$/i],
    },
    {
      targetField: 'quality_required_spec',
      exactMatches: [
        'required specification',
        'requirement',
        'specification',
        'quality requirement',
        'check',
        'parameter',
        'name',
      ],
      aliasPatterns: [/required\s*spec|requirement|parameter|quality\s*check/i],
    },
    {
      targetField: 'quality_planned_test',
      exactMatches: ['planned test', 'test', 'test name', 'lab test', 'inspection'],
      aliasPatterns: [/planned\s*test|lab\s*test|^test(\s*name)?$/i],
    },
    {
      targetField: 'quality_test_method',
      exactMatches: ['test method', 'standard', 'test standard', 'iso standard', 'method', 'astm'],
      aliasPatterns: [/test\s*(method|standard)|^standard$|\biso\b|\bastm\b/i],
    },
    {
      targetField: 'quality_acceptance_criteria',
      exactMatches: ['acceptance criteria', 'pass criteria', 'criteria', 'target', 'tolerance', 'standard limit'],
      aliasPatterns: [/acceptance|pass\s*criteria|criteria|limit/i],
    },
    {
      targetField: 'quality_actual_result',
      exactMatches: ['actual result', 'result', 'test result', 'observed result'],
      aliasPatterns: [/actual\s*result|test\s*result|^result$/i],
    },
    {
      targetField: 'quality_notes',
      exactMatches: ['notes', 'remarks', 'comments'],
      aliasPatterns: [/^(notes|remarks|comments)$/i],
    },
  ],
  project_metadata: [
    {
      targetField: 'style_code',
      exactMatches: ['style code', 'style #', 'style no', 'style number', 'sku', 'code'],
      aliasPatterns: [/^style\s*(code|#|no\.?|number)$|^sku$/i],
    },
    {
      targetField: 'style_name',
      exactMatches: ['style name', 'product name', 'style', 'garment name', 'title', 'name'],
      aliasPatterns: [/^(style|product|garment)\s*name$/i],
    },
    {
      targetField: 'style_season',
      exactMatches: ['season', 'collection', 'season or collection', 'drop'],
      aliasPatterns: [/season|collection/i],
    },
    {
      targetField: 'style_customer_reference',
      exactMatches: ['customer reference', 'customer ref', 'reference', 'buyer ref', 'po ref'],
      aliasPatterns: [/(customer|buyer|client)\s*ref(erence)?|^reference$/i],
    },
    {
      targetField: 'style_subcategory',
      exactMatches: ['subcategory', 'product subcategory', 'product type', 'garment type'],
      aliasPatterns: [/sub\s*category|(product|garment)\s*type/i],
    },
    {
      targetField: 'style_summary',
      exactMatches: ['product summary', 'summary', 'description', 'style description'],
      aliasPatterns: [/^(product\s*)?summary$|^(style\s*)?description$/i],
    },
    {
      targetField: 'style_intended_use',
      exactMatches: ['intended use', 'end use', 'use case', 'sport', 'activity'],
      aliasPatterns: [/intended\s*use|end\s*use/i],
    },
    {
      targetField: 'style_fit_description',
      exactMatches: ['fit', 'fit description', 'block', 'silhouette'],
      aliasPatterns: [/^fit(\s*description)?$|silhouette/i],
    },
    {
      targetField: 'style_target_gender',
      exactMatches: ['gender', 'target gender', 'target gender or fit', 'department', 'size group'],
      aliasPatterns: [/gender|department/i],
    },
    {
      targetField: 'style_country_of_origin',
      exactMatches: ['country of origin', 'made in', 'origin', 'coo'],
      aliasPatterns: [/country\s*of\s*origin|made\s*in|\bcoo\b/i],
    },
    {
      targetField: 'style_technical_notes',
      exactMatches: ['technical notes', 'notes', 'remarks', 'comments'],
      aliasPatterns: [/^(technical\s*)?(notes|remarks|comments)$/i],
    },
  ],
  drawing_svg_or_reference: [],
};

const STANDARD_SIZE_CODES = new Set([
  'XXS',
  'XS',
  'S',
  'M',
  'L',
  'XL',
  'XXL',
  '2XL',
  '3XL',
  '4XL',
  '5XL',
  'OS',
  'ONE SIZE',
  '26',
  '28',
  '30',
  '32',
  '34',
  '36',
  '38',
  '40',
  '42',
  '44',
  '46',
  '48',
  '50',
]);

function measurementHeadingUnit(header: string): MeasurementUnit | undefined {
  return splitSupplierHeadingUnit(header).unit;
}

function headerWithoutUnit(header: string) {
  return splitSupplierHeadingUnit(header).heading;
}

function sizeHeading(header: string) {
  return headingKey(headerWithoutUnit(header))
    .replace(/^(?:(?:size|taille|talla|المقاس|مقاس|سائز)\s+|(?:尺码|尺碼)\s*)/iu, '')
    .toUpperCase();
}

function readGroupedMeasurementHeader(
  grid: string[][],
  firstRow: number,
  mergedRanges: string[],
  hiddenRows?: ReadonlySet<number>,
) {
  const upper = grid[firstRow];
  const lower = grid[firstRow + 1];
  if (!upper || !lower || hiddenRows?.has(firstRow) || hiddenRows?.has(firstRow + 1)) return;

  const names = DOMAIN_HEADER_RULES.measurements_pom.filter(
    (rule) => rule.targetField === 'pom_code' || rule.targetField === 'pom_name',
  );
  const identityColumns = upper.flatMap((cell, index) => {
    const heading = headingKey(cell);
    return names.some(
      (rule) => rule.exactMatches.includes(heading) || rule.aliasPatterns.some((pattern) => pattern.test(heading)),
    )
      ? [index]
      : [];
  });
  if (
    !identityColumns.length ||
    identityColumns.some((index) => {
      const value = headingKey(lower[index] ?? '');
      return value && value !== headingKey(upper[index]);
    })
  )
    return;

  const columnIndex = (letters: string) =>
    [...letters].reduce((index, letter) => 26 * index + letter.charCodeAt(0) - 64, 0) - 1;
  const width = Math.max(upper.length, lower.length);
  const headings = Array.from({ length: width }, (_, index) => {
    const top = upper[index]?.trim();
    const bottom = lower[index]?.trim();
    return top && bottom && top.toLowerCase() !== bottom.toLowerCase() ? `${top} / ${bottom}` : top || bottom || '';
  });
  const sizes: number[] = [];
  const conflicts: number[] = [];
  for (const range of mergedRanges) {
    const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);
    if (!match || match[2] !== match[4] || Number(match[2]) !== firstRow + 1) continue;
    const start = columnIndex(match[1]);
    const end = Math.min(columnIndex(match[3]), width - 1);
    const group = upper[start]?.trim();
    if (!group || end <= start) continue;

    const groupName = headingKey(headerWithoutUnit(group));
    const unitOnly = readSupplierMeasurementUnit(group);
    const unit = unitOnly ?? measurementHeadingUnit(group);
    const sizeGroup =
      unitOnly ||
      /^(?:(?:finished garment|garment) )?(?:sizes?|size range|size measurements?|measurements?|dimensions?)(?: values)?$/.test(
        groupName,
      ) ||
      /^(?:tailles?|tallas?|尺码|尺碼|成衣尺寸|المقاسات|المقاس|سائز)$/u.test(groupName);
    const toleranceGroup =
      /^(?:tol|tolerances?|tolérances?|tolerancias?|(?:尺寸)?公差|التفاوت|السماحية|قابل قبول فرق)(?:\s*(?:\+\/-|±))?$/u.test(
        groupName,
      );
    for (let column = start; column <= end; column++) {
      const leaf = lower[column]?.trim();
      if (!leaf) continue;
      const size = normalizeDecimalDigits(sizeHeading(leaf));
      const leafUnit = measurementHeadingUnit(leaf);
      const tolerance = headingKey(headerWithoutUnit(leaf));
      let name: string | undefined;
      if (sizeGroup && (STANDARD_SIZE_CODES.has(size) || /^\d{1,3}(?:\/\d{1,3})?$/.test(size))) {
        name = headerWithoutUnit(leaf);
        sizes.push(column);
      } else if (toleranceGroup && /^(?:-|−|minus|tol\s*-|moins|inferior|下偏差|下限|ناقص|کم)$/u.test(tolerance)) {
        name = 'Tolerance -';
      } else if (toleranceGroup && /^(?:\+|plus|tol\s*\+|superior|上偏差|上限|زائد|زیادہ)$/u.test(tolerance)) {
        name = 'Tolerance +';
      }
      if (!name || (unit && leafUnit && unit !== leafUnit)) {
        headings[column] = `${group} / ${leaf}`;
        if (name) conflicts.push(column);
        continue;
      }
      const declared = leafUnit ?? unit;
      headings[column] = declared ? `${name} (${declared})` : name;
    }
  }
  if (
    sizes.length < 2 ||
    !grid.slice(firstRow + 2).some(
      (row, index) =>
        !hiddenRows?.has(firstRow + 2 + index) &&
        identityColumns.some((column) => row[column]?.trim()) &&
        sizes.some((column) => {
          const number = parseNumericMeasurementToken(row[column] ?? '');
          return number.numericValue !== null || number.needsNumberStyle;
        }),
    )
  )
    return;
  return { firstRow, headers: headings, conflicts };
}

function findSheetHeader(grid: string[][], hiddenRows?: ReadonlySet<number>) {
  let firstWithColumns = -1;
  let firstWithText = -1;
  for (let index = 0; index < Math.min(grid.length, 60); index++) {
    if (hiddenRows?.has(index)) continue;
    const headers = new Set(grid[index].map((value) => value.trim().toLowerCase()).filter(Boolean));
    if (headers.size && firstWithText < 0) firstWithText = index;
    if (headers.size < 2) continue;
    if (firstWithColumns < 0) firstWithColumns = index;
    if (isKnownSheetHeader(grid[index])) return index;
  }
  return firstWithColumns >= 0 ? firstWithColumns : Math.max(0, firstWithText);
}

function isKnownSheetHeader(cells: string[]) {
  const headings = new Set(cells.map((value) => headingKey(headerWithoutUnit(value))).filter(Boolean));
  return Object.entries(DOMAIN_HEADER_RULES).some(([domain, rules]) => {
    const namedFields = rules.filter((rule) => rule.exactMatches.some((name) => headings.has(name))).length;
    return (
      namedFields >= 2 ||
      (domain === 'measurements_pom' &&
        namedFields === 1 &&
        [...headings].some((header) => STANDARD_SIZE_CODES.has(normalizeDecimalDigits(sizeHeading(header)))))
    );
  });
}

/**
 * Proposes deterministic, rule-based column mappings for an extracted table sheet.
 * Never guesses; unmatched columns default to `unmapped_ignore`.
 */
function inferDomainFromCandidateTableType(
  candidateTableType: ExtractedTableSheet['candidateTableType'],
): ImportTargetDomain {
  switch (candidateTableType) {
    case 'bom_table':
      return 'bom';
    case 'materials_table':
      return 'materials';
    case 'construction_table':
      return 'construction';
    case 'colorways_table':
      return 'colorways';
    case 'artwork_table':
      return 'artwork_decoration';
    case 'labels_packaging_table':
      return 'labels_packaging';
    case 'quality_table':
      return 'quality';
    case 'project_metadata_table':
      return 'project_metadata';
    default:
      return 'measurements_pom';
  }
}

export function proposeColumnMappings(params: {
  sheet: ExtractedTableSheet;
  targetDomain?: ImportTargetDomain;
  project?: TechPackProject;
  defaultMeasurementUnit?: MeasurementUnit | null;
}): ImportMappingConfiguration {
  const inferredDomain: ImportTargetDomain =
    params.targetDomain ?? inferDomainFromCandidateTableType(params.sheet.candidateTableType);

  const rulesForDomain = DOMAIN_HEADER_RULES[inferredDomain] ?? [];
  const projectSizeCodes = new Map<string, Set<string>>();
  const projectDigitCodes = new Map<string, Set<string>>();
  const projectSizeLabels = new Map<string, Set<string>>();
  const indexSize = (lookup: Map<string, Set<string>>, key: string, code: string) => {
    if (!key) return;
    const matches = lookup.get(key) ?? new Set<string>();
    matches.add(code);
    lookup.set(key, matches);
  };
  if (params.project) {
    for (const sz of params.project.sizeSystem.sizes) {
      const code = headingKey(sz.code).toUpperCase();
      indexSize(projectSizeCodes, code, sz.code);
      indexSize(projectDigitCodes, normalizeDecimalDigits(code), sz.code);
      indexSize(projectSizeLabels, normalizeDecimalDigits(sizeHeading(sz.label)), sz.code);
    }
  }

  const usedTargetFields = new Set<ColumnMappingTargetField>();
  const usedSizeCodes = new Set<string>();
  const columnRules: ColumnMappingRule[] = params.sheet.headers.map((header, colIdx) => {
    if (params.sheet.headingUnitConflictColumns?.includes(colIdx)) {
      return {
        sourceColIndex: colIdx,
        sourceHeader: header,
        targetField: 'needs_review_hold',
        matchedByRule: 'unmatched',
      };
    }
    const original = params.sheet.originalHeaders?.[colIdx] ?? header;
    const cleanHeader = inferredDomain === 'measurements_pom' ? headerWithoutUnit(original) : original.trim();
    const lowerHeader = headingKey(cleanHeader);
    const upperHeader = sizeHeading(cleanHeader);

    // 1. In POM domain, check if header matches a project size code or standard size code
    if (inferredDomain === 'measurements_pom') {
      const digits = normalizeDecimalDigits(upperHeader);
      const matches =
        projectSizeCodes.get(upperHeader) ?? projectDigitCodes.get(digits) ?? projectSizeLabels.get(digits);
      if (matches && matches.size > 1) {
        return {
          sourceColIndex: colIdx,
          sourceHeader: header,
          targetField: 'needs_review_hold',
          matchedByRule: 'unmatched',
        };
      }
      const matchedProjectSize = matches?.values().next().value;
      const sizeCode =
        matchedProjectSize ?? (STANDARD_SIZE_CODES.has(digits) ? (digits === 'ONE SIZE' ? 'OS' : digits) : undefined);
      if (sizeCode) {
        const repeated = usedSizeCodes.has(sizeCode);
        usedSizeCodes.add(sizeCode);
        return {
          sourceColIndex: colIdx,
          sourceHeader: header,
          targetField: repeated ? 'needs_review_hold' : 'pom_size_column',
          targetSizeCode: repeated ? undefined : sizeCode,
          matchedByRule: repeated ? 'unmatched' : matchedProjectSize ? 'exact_header' : 'alias_heuristic',
        };
      }
    }

    // 2. Exact header match
    for (const rule of rulesForDomain) {
      if (rule.exactMatches.includes(lowerHeader)) {
        const repeated = usedTargetFields.has(rule.targetField);
        usedTargetFields.add(rule.targetField);
        return {
          sourceColIndex: colIdx,
          sourceHeader: header,
          targetField: repeated ? 'needs_review_hold' : rule.targetField,
          matchedByRule: repeated ? 'unmatched' : 'exact_header',
        };
      }
    }

    // 3. Alias heuristic pattern match
    for (const rule of rulesForDomain) {
      if (usedTargetFields.has(rule.targetField)) continue;
      if (rule.aliasPatterns.some((rx) => rx.test(lowerHeader))) {
        usedTargetFields.add(rule.targetField);
        return {
          sourceColIndex: colIdx,
          sourceHeader: header,
          targetField: rule.targetField,
          matchedByRule: 'alias_heuristic',
        };
      }
    }

    return {
      sourceColIndex: colIdx,
      sourceHeader: header,
      targetField: 'unmapped_ignore',
      matchedByRule: 'unmatched',
    };
  });

  return {
    targetDomain: inferredDomain,
    sheetId: params.sheet.sheetId,
    headerRowIndex: params.sheet.detectedHeaderRowIndex,
    sourceMeasurementUnit:
      inferredDomain === 'measurements_pom' && params.defaultMeasurementUnit ? params.defaultMeasurementUnit : null,
    convertToProjectBaseUnit: true,
    defaultDimensionType: 'finished_garment',
    preserveImportedGradedValuesAsManual: true,
    columnRules,
  };
}

function normalizeDecorationMethod(raw: string): { method: DecorationMethod; customMethodLabel?: string } {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, '_');
  const direct = DecorationMethodSchema.safeParse(cleaned);
  if (direct.success) return { method: direct.data };
  if (/screen|silk/.test(cleaned)) return { method: 'screen_print' };
  if (/heat|vinyl|htv/.test(cleaned)) return { method: 'heat_transfer' };
  if (/sublim/.test(cleaned)) return { method: 'sublimation' };
  if (/embroider/.test(cleaned)) return { method: 'embroidery' };
  if (/\bdtg\b|direct_to_garment/.test(cleaned)) return { method: 'other', customMethodLabel: 'DTG' };
  if (/\bdtf\b|direct_to_film/.test(cleaned)) return { method: 'heat_transfer', customMethodLabel: 'DTF' };
  if (/silicon|silicone|puff|hd_print/.test(cleaned)) return { method: 'silicon_print' };
  if (/woven_patch/.test(cleaned)) return { method: 'woven_patch' };
  if (/patch|badge/.test(cleaned)) return { method: 'patch' };
  if (/applique/.test(cleaned)) return { method: 'applique' };
  if (/reflect/.test(cleaned)) return { method: 'reflective_transfer' };
  if (/deboss|emboss/.test(cleaned)) return { method: 'deboss_emboss' };
  return { method: 'other', customMethodLabel: raw.trim().slice(0, 120) || undefined };
}

type LabelPackagingType = LabelPackagingSpec['type'];

function normalizeLabelPackagingType(raw: string): { type: LabelPackagingType; customLabelTypeLabel?: string } {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, '_');
  const direct = LabelPackagingSpecSchema.shape.type.safeParse(cleaned);
  if (direct.success) return { type: direct.data };
  if (/main|brand|neck/.test(cleaned)) return { type: 'main_brand_label' };
  if (/size/.test(cleaned)) return { type: 'size_label' };
  if (/care/.test(cleaned)) return { type: 'care_content_label' };
  if (/compos|fiber|fibre|content/.test(cleaned)) return { type: 'composition_label' };
  if (/origin|coo|made_in/.test(cleaned)) return { type: 'country_of_origin_label' };
  if (/hang_?tag|swing_?tag/.test(cleaned)) return { type: 'hangtag' };
  if (/poly_?bag|bag/.test(cleaned)) return { type: 'polybag' };
  if (/carton|box|pack/.test(cleaned)) return { type: 'carton_packing' };
  if (/compliance|legal|regulat/.test(cleaned)) return { type: 'regional_compliance' };
  return { type: 'custom_label', customLabelTypeLabel: raw.trim().slice(0, 120) || undefined };
}

function normalizeQualityCategory(raw: string): QualityRequirementCategory {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, '_');
  const direct = QualityRequirementCategorySchema.safeParse(cleaned);
  if (direct.success) return direct.data;
  if (/dimens|measur/.test(cleaned)) return 'dimensional_inspection';
  if (/toleran/.test(cleaned)) return 'tolerance_checks';
  if (/seam|tensile|strength/.test(cleaned)) return 'seam_strength';
  if (/stitch/.test(cleaned)) return 'stitch_quality';
  if (/fabric|pilling|abrasion|gsm/.test(cleaned)) return 'fabric_performance';
  if (/colou?rfast|crock|rub|wash_fast/.test(cleaned)) return 'colorfastness';
  if (/shrink|stability|skew|torque/.test(cleaned)) return 'shrinkage';
  if (/print|wash_durab|cracking/.test(cleaned)) return 'print_durability';
  if (/art|logo|placement/.test(cleaned)) return 'artwork_placement';
  if (/label|care/.test(cleaned)) return 'label_accuracy';
  if (/attach|pull|button|zip|trim/.test(cleaned)) return 'component_attachment';
  if (/pack|carton|polybag/.test(cleaned)) return 'packaging_inspection';
  return 'visual_workmanship';
}

function normalizeTargetGender(raw: string): TechPackProject['style']['targetGenderOrFit'] | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[\s/-]+/g, '_');
  const direct = StyleIdentificationSchema.shape.targetGenderOrFit.safeParse(cleaned);
  if (direct.success) return direct.data;
  if (/unisex|all/.test(cleaned)) return 'unisex';
  if (/men|male/.test(cleaned)) return 'mens';
  if (/women|female|ladies/.test(cleaned)) return 'womens';
  if (/youth|kid|child|junior/.test(cleaned)) return 'youth';
  if (/one_size|accessory|os/.test(cleaned)) return 'accessory_one_size';
  if (/n_a|not_applicable|none/.test(cleaned)) return 'not_applicable';
  return null;
}

/**
 * Proposes per-sheet mappings for an entire parsed workbook.
 * Unrecognized (`generic_unclassified`), hidden, or empty sheets are marked skipped (`included: false`) by default.
 */
export function proposeWorkbookSheetMappings(params: {
  parsedDoc: ParsedImportDocument;
  project?: TechPackProject;
  defaultMeasurementUnit?: MeasurementUnit | null;
}): SuggestedWorkbookSheetMapping[] {
  return params.parsedDoc.sheets.map((sheet) => {
    const mappingConfig = proposeColumnMappings({
      sheet,
      project: params.project,
      defaultMeasurementUnit: params.defaultMeasurementUnit,
    });
    const recognized = sheet.candidateTableType !== 'generic_unclassified';
    const included = !sheet.isHiddenSheet && sheet.totalRowCount > 0 && recognized;
    return SuggestedWorkbookSheetMappingSchema.parse({
      sheetId: sheet.sheetId,
      sheetName: sheet.sheetName,
      included,
      isHiddenSheet: sheet.isHiddenSheet,
      totalRowCount: sheet.totalRowCount,
      candidateTableType: sheet.candidateTableType,
      candidateConfidenceReason: sheet.candidateConfidenceReason,
      mappingConfig,
    });
  });
}

function inferCategoryFromText(text: string): ProductCategoryId | null {
  const lower = text.toLowerCase();
  if (/hoodie|sweatshirt|fleece|pullover/.test(lower)) return 'hoodies_sweatshirts';
  if (/jacket|shell|coat|puffer|windbreaker|outerwear|parka/.test(lower)) return 'jackets_outerwear';
  if (/jersey|uniform|kit/.test(lower)) return 'jerseys_uniforms';
  if (/short|trouser|pant|legging|jogger|tight/.test(lower)) return 'shorts_trousers_leggings';
  if (/active|compression|bra|base\s*layer/.test(lower)) return 'activewear_compression';
  if (/train|warm\s*up|track/.test(lower)) return 'training_apparel';
  if (/cap|hat|visor|beanie|headband/.test(lower)) return 'caps_headwear';
  if (/bag|pack|duffel|tote/.test(lower)) return 'bags_packs';
  if (/sock|glove|sleeve|scarf|accessor/.test(lower)) return 'sewn_accessories';
  if (/tee|t-?shirt|polo|crew/.test(lower)) return 'tshirts_polos';
  return null;
}

/**
 * Extracts minimal pack identity defaults from an uploaded document for onboarding
 * without requiring a pre-existing project.
 */
export function inspectOnboardingImportDocument(parsedDoc: ParsedImportDocument): OnboardingImportInspection {
  const baseName = parsedDoc.fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let suggestedStyleName = baseName
    ? baseName.replace(/\b\w/g, (ch) => ch.toUpperCase()).slice(0, 120)
    : 'Imported Tech Pack';
  let suggestedStyleCode =
    baseName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'IMP-STYLE-01';
  let suggestedSeason = '';
  let suggestedCategoryId: ProductCategoryId | null = inferCategoryFromText(baseName);
  let suggestedUnit: MeasurementUnit | null = null;

  const metaSheet = parsedDoc.sheets.find(
    (sheet) => !sheet.isHiddenSheet && sheet.totalRowCount > 0 && sheet.candidateTableType === 'project_metadata_table',
  );
  if (metaSheet) {
    const mapping = proposeColumnMappings({ sheet: metaSheet, targetDomain: 'project_metadata' });
    const firstRow = metaSheet.rows[0];
    if (firstRow) {
      const getVal = (field: ColumnMappingTargetField) => {
        const rule = mapping.columnRules.find((r) => r.targetField === field);
        if (!rule) return '';
        return firstRow.cells.find((c) => c.colIndex === rule.sourceColIndex)?.rawValue.trim() ?? '';
      };
      const code = getVal('style_code');
      const name = getVal('style_name');
      const season = getVal('style_season');
      const subcat = getVal('style_subcategory');
      const summary = getVal('style_summary');
      if (code) suggestedStyleCode = code.slice(0, 48);
      if (name) suggestedStyleName = name.slice(0, 140);
      if (season) suggestedSeason = season.slice(0, 64);
      suggestedCategoryId = inferCategoryFromText(`${name} ${subcat} ${summary}`) ?? suggestedCategoryId;
    }
  }

  for (const sheet of parsedDoc.sheets) {
    if (sheet.candidateTableType === 'pom_wide_matrix' || sheet.candidateTableType === 'pom_long_table') {
      for (const h of sheet.originalHeaders ?? sheet.headers) {
        const u = measurementHeadingUnit(h);
        if (u) {
          suggestedUnit = u;
          break;
        }
      }
      if (suggestedUnit) break;
    }
  }

  return OnboardingImportInspectionSchema.parse({
    fileName: parsedDoc.fileName,
    detectedFormat: parsedDoc.detectedFormat,
    suggestedStyleName,
    suggestedStyleCode,
    suggestedCategoryId,
    suggestedSeason,
    suggestedUnit,
    sheetCount: parsedDoc.sheets.length,
    sheets: parsedDoc.sheets.map((sheet) => ({
      sheetId: sheet.sheetId,
      sheetName: sheet.sheetName,
      rowCount: sheet.totalRowCount,
      suggestedDomain: inferDomainFromCandidateTableType(sheet.candidateTableType),
      recognized: sheet.candidateTableType !== 'generic_unclassified',
    })),
    warnings: parsedDoc.warnings,
  });
}

// ============================================================================
// 10. DRY-RUN RECONCILIATION PREVIEW & UNIT VERIFICATION ENGINE (Prompt 07 §§11, 14–16)
// ============================================================================

function parseImportNumber(token: string, raw: string, numberStyle: ImportNumberStyle = 'auto', native = false) {
  const value = native && token ? Number(token) : readMeasurementNumber(token, numberStyle);
  if (value === 'ambiguous')
    return {
      numericValue: null,
      needsNumberStyle: true,
      error: `“${raw}” has two possible meanings. Choose the number format in Match fields, or rewrite the number in the file.`,
    };
  if (value === null || !Number.isFinite(value))
    return {
      numericValue: null,
      error: `“${raw}” is not a valid number for the chosen format.`,
    };
  return { numericValue: value };
}

function readImportedFibers(
  raw: string,
  numberStyle?: ImportNumberStyle,
): { fibers: FiberComponent[] } | { error: string } {
  const hasPercent = /[%％٪]/u;
  if (!hasPercent.test(raw)) return { fibers: [] };

  const fibers: FiberComponent[] = [];
  // A comma between digits belongs to the percentage, not the list of fibers.
  for (const entry of raw.split(/[;/；／؛\r\n]+|(?<!\p{Nd})[,，،]|[,，،](?!\p{Nd})/u)) {
    const part = entry.trim();
    if (!part) continue;
    const numberFirst = /^([+−-]?[\p{Nd}.,．，٫٬]+)\s*[%％٪]\s*(\p{L}[^%％٪]*)$/u.exec(part);
    const nameFirst = /^(\p{L}[^%％٪]*?)\s+([+−-]?[\p{Nd}.,．，٫٬]+)\s*[%％٪]$/u.exec(part);
    const percentageText = numberFirst?.[1] ?? nameFirst?.[2];
    const fiberName = (numberFirst?.[2] ?? nameFirst?.[1])?.trim();
    if (!percentageText || !fiberName || fiberName.length > 80) {
      return { error: `Could not read “${part}”. Give each fiber a percentage, such as 95% Cotton / 5% Elastane.` };
    }
    const parsed = parseImportNumber(normalizeMeasurementNumberText(percentageText), percentageText, numberStyle);
    if (parsed.numericValue === null) return { error: parsed.error };
    if (parsed.numericValue <= 0 || parsed.numericValue > 100) {
      return { error: `The percentage for ${fiberName} must be greater than 0% and at most 100%.` };
    }
    fibers.push({ percentage: parsed.numericValue, fiberName });
  }
  return { fibers };
}

function fabricBlendMatches(material: MaterialSpec, fibers: FiberComponent[], description: string) {
  const normalizeName = (text: string) => text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
  if (material.compositionFibers.length !== fibers.length) return false;
  if (fibers.length === 0) return normalizeName(material.compositionSummary.value ?? '') === normalizeName(description);
  const fiberKeys = (components: FiberComponent[]) =>
    components.map((fiber) => JSON.stringify([normalizeName(fiber.fiberName), fiber.percentage])).sort();
  const saved = fiberKeys(material.compositionFibers);
  return fiberKeys(fibers).every((fiber, index) => fiber === saved[index]);
}

function parseNumberWithUnitText(cell: ExtractedCell, numberStyle?: ImportNumberStyle) {
  const text = normalizeMeasurementNumberText(cell.rawValue);
  const unitStart = cell.numberStoredAsValue ? -1 : text.search(/\p{L}/u);
  const number = unitStart < 0 ? text : text.slice(0, unitStart).trimEnd();
  const suffix = unitStart < 0 ? '' : text.slice(unitStart);
  return { ...parseImportNumber(number, cell.rawValue, numberStyle, cell.numberStoredAsValue), suffix };
}

function parseNumericMeasurementToken(
  raw: string,
  numberStyle: ImportNumberStyle = 'auto',
  native = false,
): {
  numericValue: number | null;
  inlineUnit?: MeasurementUnit;
  error?: string;
  needsNumberStyle?: boolean;
} {
  const trimmed = normalizeMeasurementNumberText(raw);
  if (!trimmed || trimmed === '-' || trimmed === '—' || /^n\/?a$/i.test(trimmed)) {
    return { numericValue: null };
  }

  // Strip trailing unit if present: e.g. "52.5 cm", "20.5in", "12mm", "±1.0"
  const cleaned = trimmed.replace(/^±\s*/, '');
  const { number, unit: inlineUnit } = splitSupplierValueUnit(cleaned);
  return { ...parseImportNumber(number, raw, numberStyle, native), inlineUnit };
}

function hasImportedNumber(cell: ExtractedCell | undefined): cell is ExtractedCell {
  return Boolean(cell && !/^(?:|[-−–—]|missing(?:\s*\([-−–—]\))?|n\/?a)$/i.test(cell.rawValue.trim()));
}

function parseImportedLength(
  cell: ExtractedCell,
  targetUnit: MeasurementUnit,
  fallback: MeasurementUnit | null,
  options: { allowZero?: boolean; numberStyle?: ImportNumberStyle } = {},
) {
  const parsed = parseNumericMeasurementToken(cell.rawValue, options.numberStyle, cell.numberStoredAsValue);
  if (parsed.error) return { error: parsed.error };
  const heading = measurementHeadingUnit(cell.colHeader);
  const sourceUnit = parsed.inlineUnit ?? heading ?? fallback;
  if (parsed.inlineUnit && heading && parsed.inlineUnit !== heading) {
    return { error: 'The stated units disagree. Check the value and column name in the original file.' };
  }
  if (!sourceUnit) return { error: 'No length unit is given. Add one to the file or choose a unit for blanks.' };
  const value = parsed.numericValue;
  if (value === null || value < 0 || (!options.allowZero && value === 0) || value > MAX_DIMENSION_MAGNITUDE) {
    return { error: 'Enter a valid length within the supported range.' };
  }
  const converted = convertDimensionUnit(value, sourceUnit, targetUnit);
  if (converted > MAX_DIMENSION_MAGNITUDE) return { error: 'The converted length is too large.' };
  return {
    value: converted,
    sourceUnit,
    conversionNote: sourceUnit !== targetUnit ? `${value} ${sourceUnit} → ${converted} ${targetUnit}` : undefined,
  };
}

const gsmPerOuncePerSquareYard = 28.349523125 / 0.9144 ** 2;

function parseImportedFabricWeight(
  cell: ExtractedCell,
  targetUnit: MaterialSpec['weightUnit'],
  numberStyle?: ImportNumberStyle,
) {
  const { numericValue, suffix, error } = parseNumberWithUnitText(cell, numberStyle);
  const suffixToken = suffix
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s^]+/g, '');
  const inline = suffixToken === 'oz/yd2' ? 'oz_yd2' : ['gsm', 'g/m2'].includes(suffixToken) ? 'gsm' : undefined;
  const headingText = cell.colHeader.normalize('NFKC');
  const namesGsm = /\b(?:gsm|g\s*\/\s*m\s*\^?2)\b/i.test(headingText);
  const namesOunces = /\boz\s*\/\s*yd\s*\^?2\b/i.test(headingText);
  if (namesGsm && namesOunces) return { error: 'Choose a column with a single fabric weight unit.' };
  const heading = namesGsm ? 'gsm' : namesOunces ? 'oz_yd2' : undefined;
  if (inline && heading && inline !== heading) {
    return { error: 'The stated weight units disagree. Check the value and column name in the original file.' };
  }
  const sourceUnit = inline ?? heading;
  if ((suffix && !inline) || !sourceUnit || (targetUnit !== 'gsm' && targetUnit !== 'oz_yd2')) {
    return { error: 'Use a fabric weight in g/m² (GSM) or oz/yd². Check the unit in the file and the pack.' };
  }
  const value = numericValue;
  if (value === null || value <= 0 || value > MAX_DIMENSION_MAGNITUDE) {
    return { error: error ?? 'Enter a fabric weight greater than zero within the supported range.' };
  }
  const converted =
    sourceUnit === targetUnit
      ? value
      : sourceUnit === 'gsm'
        ? value / gsmPerOuncePerSquareYard
        : value * gsmPerOuncePerSquareYard;
  if (converted > MAX_DIMENSION_MAGNITUDE) return { error: 'The converted fabric weight is too large.' };
  return { value: fromScaledInt(toScaledInt(converted), 4), sourceUnit };
}

function parseBomUnit(raw: string) {
  const unit = normalizeMeasurementNumberText(raw).toLowerCase().replace(/\.$/, '');
  const aliases: Record<string, string> = {
    pc: 'pcs',
    piece: 'pcs',
    pieces: 'pcs',
    pair: 'pairs',
    meter: 'm',
    meters: 'm',
    metre: 'm',
    metres: 'm',
    yard: 'yd',
    yards: 'yd',
    yds: 'yd',
    inch: 'in',
    inches: 'in',
    cone: 'cones',
    set: 'sets',
  };
  const parsed = BomConsumptionUnitSchema.safeParse(aliases[unit] ?? unit);
  return parsed.success ? parsed.data : undefined;
}

function parseBomCategory(raw: string) {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/[ _/-]+/g, ' ')
      .trim();
  const name = normalize(raw);
  if (name === 'rib trim') return 'rib_trim_fabric';
  if (name === 'hardware') return 'hardware_trim';
  if (name === 'label pack') return 'label_packaging';
  return BomComponentCategorySchema.options.find(
    (category) => normalize(category) === name || normalize(BOM_COMPONENT_CATEGORY_LABELS[category]) === name,
  );
}

const STITCH_DENSITY_UNITS = [
  { unit: 'SPI', pattern: /\b(?:spi|stitches?\s*(?:per\s+|\/\s*)(?:in|inch(?:es)?))\b/i },
  { unit: 'stitches/cm', pattern: /\b(?:spc|stitches?\s*(?:per\s+|\/\s*)(?:cm|centimet(?:er|re)s?))\b/i },
  { unit: 'stitches/3 cm', pattern: /\bstitches?\s*(?:per\s+|\/\s*)3\s*(?:cm|centimet(?:er|re)s?)\b/i },
] as const;

function parseStitchDensity(cell: ExtractedCell, numberStyle?: ImportNumberStyle) {
  const { numericValue: value, suffix, error } = parseNumberWithUnitText(cell, numberStyle);
  const inline = STITCH_DENSITY_UNITS.find(({ pattern }) => {
    const match = pattern.exec(suffix);
    return match?.[0] === suffix;
  })?.unit;
  const headingUnits = STITCH_DENSITY_UNITS.filter(({ pattern }) => pattern.test(cell.colHeader));
  const heading = headingUnits[0]?.unit;
  if (headingUnits.length > 1 || (heading && inline && heading !== inline)) {
    return { error: 'The stated stitch units disagree. Check the value and column name in the original file.' };
  }
  const unit = inline ?? heading;
  if (!unit || (suffix && !inline)) {
    return {
      error: 'Enter a positive stitch count and state whether it is per inch, per centimetre, or per 3 centimetres.',
    };
  }
  if (value === null || value <= 0 || value > MAX_DIMENSION_MAGNITUDE) {
    return { error: error ?? 'Enter a positive stitch count within the supported range.' };
  }
  return { value: [value, unit].join(' '), unit };
}

function indexFormulaDependents(poms: PointOfMeasure[]) {
  const dependents = new Map<string, Set<string>>();
  for (const pom of poms) {
    if (pom.gradingMethod !== 'formula' || !pom.gradingFormula) continue;
    for (const token of extractReferencedPomTokens(pom.gradingFormula)) {
      const codes = dependents.get(token) ?? new Set<string>();
      codes.add(pom.pomCode);
      dependents.set(token, codes);
    }
  }
  return dependents;
}

function findLinkedFormulaCodes(roots: string[], dependents: ReturnType<typeof indexFormulaDependents>) {
  const queue = roots.map(normalizePomFormulaToken);
  const visited = new Set(queue);
  const linked = new Set<string>();
  for (const token of queue) {
    for (const code of dependents.get(token) ?? []) {
      const normalized = normalizePomFormulaToken(code);
      if (visited.has(normalized)) continue;
      visited.add(normalized);
      linked.add(code);
      queue.push(normalized);
    }
  }
  return [...linked];
}

function isMeasurementNumberDiff(diff: ReconciledFieldDiff) {
  return diff.fieldKey === 'baseSizeValue' || diff.fieldKey.startsWith('size:');
}

function makeImportRowMatcher<T>(
  items: T[],
  codeOf: (item: T) => string,
  nameOf: (item: T) => string,
  prefix: string,
  suppliedCodes: ReadonlySet<string>,
  codeKey = (code: string) => code.trim().toUpperCase(),
  generatedKey = codeKey,
) {
  const codes = new Map<string, T[]>();
  const names = new Map<string, T[]>();
  const occupied = new Set<string>();
  for (const item of items) {
    const code = codeKey(codeOf(item));
    const name = nameOf(item).trim().toLowerCase();
    codes.set(code, [...(codes.get(code) ?? []), item]);
    names.set(name, [...(names.get(name) ?? []), item]);
    occupied.add(generatedKey(codeOf(item)));
  }
  let nextCode = 1;
  const match = (rawCode: string, rawName: string, errors: string[]) => {
    const matches = (rawCode ? codes.get(codeKey(rawCode)) : names.get(rawName.toLowerCase())) ?? [];
    if (matches.length > 1) {
      errors.push(
        rawCode
          ? `More than one item in this pack uses code “${rawCode}”. Give those items different codes before importing.`
          : `More than one item in this pack is named “${rawName}”. Add the code to this row to choose the right one.`,
      );
    }
    const existing = matches.length === 1 ? matches[0] : undefined;
    let entityKeyCode = (existing !== undefined ? codeOf(existing) : rawCode).trim();
    if (!entityKeyCode) {
      do {
        entityKeyCode = `${prefix}-IMP-${String(nextCode++).padStart(2, '0')}`;
      } while (occupied.has(generatedKey(entityKeyCode)) || suppliedCodes.has(generatedKey(entityKeyCode)));
    }
    return {
      existing,
      entityKeyCode,
      entityDisplayName: rawName || (existing !== undefined ? nameOf(existing) : entityKeyCode),
    };
  };
  return { match, codes };
}

function supplierMeasurementCodeKey(code: string) {
  return code.trim().toUpperCase().replace(/-/g, '_');
}

function holdRepeatedImportRows(
  records: ReconciledImportRecord[],
  keyOf: (record: ReconciledImportRecord) => string | undefined,
  message: (record: ReconciledImportRecord, otherRow: number) => string,
) {
  const grouped = new Map<string, ReconciledImportRecord[]>();
  for (const record of records) {
    const key = keyOf(record);
    if (!key) continue;
    const group = grouped.get(key);
    if (group) group.push(record);
    else grouped.set(key, [record]);
  }
  for (const group of grouped.values()) {
    if (group.length < 2) continue;
    const [first, second] = group;
    for (const record of group) {
      record.validationErrors.push(message(record, (record === first ? second : first).sourceRowIndex + 1));
      record.recommendedAction = 'reject_invalid';
      record.userSelectedAction = 'reject_invalid';
    }
  }
}

function normalizedImportIdentifier(value: string) {
  return value.trim().normalize('NFKC').toLowerCase();
}

export function buildImportPreviewPlan(params: {
  actor: ActorIdentity;
  project: TechPackProject;
  parsedDoc: ParsedImportDocument;
  mappingConfig: ImportMappingConfiguration;
  previouslyImportedSameFileCount?: number;
}): ImportPreviewPlan {
  const { actor, project, parsedDoc, mappingConfig } = params;
  const nowIso = new Date().toISOString();
  const previewPlanId = `${IMPORT_PREVIEW_ID_PREFIX}${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const targetProjectUnit = project.baseMeasurementUnit;
  const parseMeasurementCell = (cell: ExtractedCell) =>
    parseNumericMeasurementToken(cell.rawValue, mappingConfig.numberStyle, cell.numberStoredAsValue);

  const blockingErrors: string[] = [];
  const warnings: string[] = [...parsedDoc.warnings];

  if (mappingConfig.targetDomain === 'drawing_svg_or_reference' && parsedDoc.detectedFormat !== 'svg') {
    throw new Error('Choose an SVG file to add an editable drawing.');
  }

  if ((params.previouslyImportedSameFileCount ?? 0) > 0) {
    warnings.push(
      `Duplicate file notice: a file with identical SHA-256 checksum (${parsedDoc.sha256Hex.slice(0, 12)}…) was previously imported into this project (${params.previouslyImportedSameFileCount} time(s)). Review row diffs carefully to avoid unintended duplicate edits.`,
    );
  }

  // Handle SVG drawing import preview
  if (mappingConfig.targetDomain === 'drawing_svg_or_reference' || parsedDoc.detectedFormat === 'svg') {
    const svgRec: ReconciledImportRecord = {
      recordIndex: 0,
      sourceRowIndex: 0,
      sourceLocationLabel: `SVG Vector Document "${parsedDoc.fileName}"`,
      entityKeyCode: `DRW-IMP-${parsedDoc.fileName
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 8)
        .toUpperCase()}`,
      entityDisplayName: `Imported Technical Flat (${parsedDoc.fileName})`,
      targetDomain: 'drawing_svg_or_reference',
      existingEntityId: null,
      recommendedAction: 'add_new',
      userSelectedAction: 'add_new',
      hasConflict: false,
      invalidatesVerifiedData: false,
      affectedDrawingAnnotationIds: [],
      affectedFormulaPomCodes: [],
      fieldDiffs: [
        {
          fieldKey: 'svgShapes',
          fieldLabel: 'Editable Vector Shapes & Callouts',
          existingValue: null,
          incomingRawValue: `${parsedDoc.svgSummary?.editableShapesCount ?? 0} vector shapes, ${parsedDoc.svgSummary?.editableTextCount ?? 0} text nodes`,
          incomingNormalizedValue: `${parsedDoc.svgSummary?.editableShapesCount ?? 0} shapes`,
          hasConflictWithExisting: false,
          invalidatesPriorVerification: false,
          provenance: {
            sourceAssetId: parsedDoc.sourceAssetId,
            fileName: parsedDoc.fileName,
            mimeFormat: parsedDoc.mimeType,
            fileSha256Hex: parsedDoc.sha256Hex,
            importedBy: actor.userId,
            importedAt: nowIso,
            importOperationId: previewPlanId,
            originalExtractedValue: parsedDoc.svgSummary?.viewBox ?? '0 0 1000 620',
            normalizedValue: parsedDoc.svgSummary?.viewBox ?? '0 0 1000 620',
            userVerificationDecision: 'user_confirmed_mapping',
          },
        },
      ],
      unmappedCells: [],
      validationErrors: [],
      validationWarnings: [],
    };

    return ImportPreviewPlanSchema.parse({
      previewPlanId,
      importSessionId: parsedDoc.importSessionId,
      projectId: project.id,
      basedOnProjectRevision: project.revisionNumber,
      basedOnProjectUpdatedAt: project.updatedAt,
      sourceAssetId: parsedDoc.sourceAssetId,
      fileName: parsedDoc.fileName,
      fileSha256Hex: parsedDoc.sha256Hex,
      targetDomain: 'drawing_svg_or_reference',
      generatedAt: nowIso,
      unitConfirmed: true,
      sourceMeasurementUnit: mappingConfig.sourceMeasurementUnit ?? targetProjectUnit,
      targetProjectUnit,
      previouslyImportedSameFileCount: params.previouslyImportedSameFileCount ?? 0,
      summaryCounts: {
        totalCandidateRows: 1,
        newEntitiesCount: 1,
        updatedEntitiesCount: 0,
        unchangedOrSkippedCount: 0,
        conflictingEntitiesCount: 0,
        verificationInvalidationsCount: 0,
        rejectedRowsCount: 0,
        unmappedColumnsCount: 0,
      },
      blockingErrors,
      warnings,
      records: [svgRec],
    });
  }

  const sheet = parsedDoc.sheets.find((s) => s.sheetId === mappingConfig.sheetId);
  if (!sheet) {
    blockingErrors.push(
      parsedDoc.sheets.length
        ? 'Choose a sheet or table from the current file before importing.'
        : 'No rows are ready to match. For a scan or picture, read the printed text or paste the chart first.',
    );
    return ImportPreviewPlanSchema.parse({
      previewPlanId,
      importSessionId: parsedDoc.importSessionId,
      projectId: project.id,
      basedOnProjectRevision: project.revisionNumber,
      basedOnProjectUpdatedAt: project.updatedAt,
      sourceAssetId: parsedDoc.sourceAssetId,
      fileName: parsedDoc.fileName,
      fileSha256Hex: parsedDoc.sha256Hex,
      targetDomain: mappingConfig.targetDomain,
      generatedAt: nowIso,
      unitConfirmed: Boolean(mappingConfig.sourceMeasurementUnit),
      sourceMeasurementUnit: mappingConfig.sourceMeasurementUnit,
      targetProjectUnit,
      previouslyImportedSameFileCount: params.previouslyImportedSameFileCount ?? 0,
      summaryCounts: {
        totalCandidateRows: 0,
        newEntitiesCount: 0,
        updatedEntitiesCount: 0,
        unchangedOrSkippedCount: 0,
        conflictingEntitiesCount: 0,
        verificationInvalidationsCount: 0,
        rejectedRowsCount: 0,
        unmappedColumnsCount: 0,
      },
      blockingErrors,
      warnings,
      records: [],
    });
  }

  const ruleByCol = new Map<number, ColumnMappingRule>();
  const mappedDestinations = new Map<string, string>();
  const extraFieldLabels = new Map<number, string>();
  const unitInHeading = new Map<number, MeasurementUnit>();
  const measurementColumns = new Set<number>();
  const toleranceColumns = new Set<number>();
  for (const r of mappingConfig.columnRules) {
    ruleByCol.set(r.sourceColIndex, r);
    const target = r.targetField;
    if (target === 'unmapped_ignore' || target === 'needs_review_hold') continue;
    const header = sheet.headers[r.sourceColIndex];
    if (header === undefined || header !== r.sourceHeader) {
      blockingErrors.push('A matched column has changed in this sheet. Match the columns again.');
      continue;
    }
    if (target !== 'custom_field' && sheet.headingUnitConflictColumns?.includes(r.sourceColIndex)) {
      blockingErrors.push(
        `The two heading rows disagree about units in “${header}”. Correct the file or ignore this column.`,
      );
      continue;
    }
    if (target === 'pom_size_column' && !r.targetSizeCode?.trim()) {
      blockingErrors.push(`Choose a size for “${header}”.`);
      continue;
    }
    const extraLabel = target === 'custom_field' ? (r.customFieldLabel ?? header).trim() : '';
    if (target === 'custom_field' && (!extraLabel || extraLabel.length > 90)) {
      blockingErrors.push(`Give the extra field for “${header}” a name with 1 to 90 characters.`);
      continue;
    }
    const destination =
      target === 'custom_field'
        ? `extra:${normalizedImportIdentifier(extraLabel)}`
        : target === 'pom_size_column'
          ? `Size ${r.targetSizeCode ?? ''}`
          : target;
    const previousHeader = mappedDestinations.get(destination);
    if (previousHeader) {
      blockingErrors.push(
        `“${previousHeader}” and “${header}” are matched to the same field. Choose which column to use.`,
      );
    }
    mappedDestinations.set(destination, header);
    if (extraLabel) extraFieldLabels.set(r.sourceColIndex, extraLabel);
    if (
      target === 'pom_size_column' ||
      target === 'pom_base_size_value' ||
      target === 'pom_step_increment' ||
      target.startsWith('pom_tolerance_')
    ) {
      measurementColumns.add(r.sourceColIndex);
      if (target.startsWith('pom_tolerance_')) toleranceColumns.add(r.sourceColIndex);
      const unit = measurementHeadingUnit(sheet.originalHeaders?.[r.sourceColIndex] ?? header);
      if (unit) unitInHeading.set(r.sourceColIndex, unit);
    }
  }
  if (mappingConfig.headerRowIndex !== sheet.detectedHeaderRowIndex) {
    blockingErrors.push('The row with column names changed. Match the columns again before applying changes.');
  }

  const unmappedColumnsCount = mappingConfig.columnRules.filter(
    (r) => r.targetField === 'unmapped_ignore' || r.targetField === 'needs_review_hold',
  ).length;

  const needsReviewCols = mappingConfig.columnRules.filter((r) => r.targetField === 'needs_review_hold');
  if (needsReviewCols.length > 0) {
    blockingErrors.push(
      `${needsReviewCols.length} column(s) are marked "Needs Review Hold" (${needsReviewCols.map((c) => c.sourceHeader).join(', ')}). Resolve their target mapping or set them to Ignore before committing.`,
    );
  }

  const selectedSet = mappingConfig.selectedRowIndices ? new Set(mappingConfig.selectedRowIndices) : null;

  const codeFields: Partial<Record<ImportTargetDomain, ColumnMappingTargetField>> = {
    measurements_pom: 'pom_code',
    materials: 'material_code',
    bom: 'bom_part_code',
    construction: 'construction_op_code',
    colorways: 'colorway_code',
    artwork_decoration: 'artwork_code',
    labels_packaging: 'label_type',
    quality: 'quality_code',
    project_metadata: 'style_code',
  };
  const codeColumn = mappingConfig.columnRules.find(
    (rule) => rule.targetField === codeFields[mappingConfig.targetDomain],
  )?.sourceColIndex;
  const hasStructuredFields = [...mappedDestinations.keys()].some(
    (destination) =>
      !destination.startsWith('extra:') &&
      (mappingConfig.targetDomain === 'project_metadata' ||
        mappingConfig.targetDomain === 'labels_packaging' ||
        destination !== codeFields[mappingConfig.targetDomain]),
  );
  const extraFieldsOnly =
    !codeFields[mappingConfig.targetDomain] || (extraFieldLabels.size > 0 && !hasStructuredFields);
  if (extraFieldsOnly && !extraFieldLabels.size) {
    blockingErrors.push('Match at least one column to an extra field.');
  }
  const measurementImport = mappingConfig.targetDomain === 'measurements_pom' && !extraFieldsOnly;
  const formulaDependents = indexFormulaDependents(measurementImport ? project.pointsOfMeasure : []);
  const hasUnitColMapped = mappingConfig.columnRules.some((rule) => rule.targetField === 'pom_unit');
  const unitConfirmed =
    !measurementImport ||
    mappingConfig.sourceMeasurementUnit !== null ||
    hasUnitColMapped ||
    unitInHeading.size > 0 ||
    sheet.rows.some((row) =>
      row.cells.some(
        (cell) => measurementColumns.has(cell.colIndex) && parseNumericMeasurementToken(cell.rawValue).inlineUnit,
      ),
    );
  if (!unitConfirmed) {
    blockingErrors.push(
      'Unit confirmation required: please explicitly confirm the source measurement unit (cm, mm, or in) before importing Points of Measure.',
    );
  }
  const rowCellsByCol: Map<number, ExtractedCell>[] = sheet.rows.map((row) => {
    const cellsByCol = new Map<number, ExtractedCell>();
    for (const cell of row.cells) {
      if (!cellsByCol.has(cell.colIndex)) {
        cellsByCol.set(cell.colIndex, cell);
      }
    }
    return cellsByCol;
  });
  const codesBySourceRow = new Map<number, string>();
  if (codeColumn !== undefined) {
    for (let i = 0; i < sheet.rows.length; i += 1) {
      const row = sheet.rows[i];
      const code = rowCellsByCol[i].get(codeColumn)?.rawValue.trim();
      if (code) {
        codesBySourceRow.set(row.rowIndex, measurementImport ? measurementCodeKey(code) : code.toUpperCase());
      }
    }
  }
  const explicitCodes = new Set(codesBySourceRow.values());
  const measurementRows = measurementImport ? project.pointsOfMeasure : [];
  const measurementCodeGroups = groupMeasurementCodes(measurementRows);
  const measurementIdentity = makeImportRowMatcher(
    measurementRows,
    (row) => row.pomCode,
    (row) => row.name,
    'POM',
    explicitCodes,
    supplierMeasurementCodeKey,
    measurementCodeKey,
  );
  const materialIdentity = makeImportRowMatcher(
    mappingConfig.targetDomain === 'materials' ? (project.materials ?? []) : [],
    (row) => row.materialCode,
    (row) => row.materialName,
    'MAT',
    explicitCodes,
  );
  const bomIdentity = makeImportRowMatcher(
    mappingConfig.targetDomain === 'bom' ? project.bomEntries : [],
    (row) => row.partCode,
    (row) => row.componentName,
    'BOM',
    explicitCodes,
  );
  const constructionIdentity = makeImportRowMatcher(
    mappingConfig.targetDomain === 'construction' ? project.constructionSpecs : [],
    (row) => row.operationCode,
    (row) => row.areaOrSeam,
    'OP',
    explicitCodes,
  );
  const colorIdentity = makeImportRowMatcher(
    mappingConfig.targetDomain === 'colorways' ? project.colorways : [],
    (row) => row.code,
    (row) => row.name,
    'CW',
    explicitCodes,
  );
  const artworkIdentity = makeImportRowMatcher(
    mappingConfig.targetDomain === 'artwork_decoration' ? (project.decorationSpecs ?? []) : [],
    (row) => row.code,
    (row) => row.name,
    'ART',
    explicitCodes,
  );
  const qualityIdentity = makeImportRowMatcher(
    mappingConfig.targetDomain === 'quality' ? (project.qualityRequirements ?? []) : [],
    (row) => row.code,
    (row) => row.requiredSpecification,
    'QC',
    explicitCodes,
  );

  const records: ReconciledImportRecord[] = [];
  const existingExtraFields = new Map(
    project.customSections
      .find((section) => section.id === IMPORTED_EXTRA_FIELDS_SECTION_ID)
      ?.fields.map((field) => [field.id, field]),
  );

  const baseSizeCode =
    project.sizeSystem.sizes.find((s) => s.isBaseSize)?.code ?? project.sizeSystem.sizes[0]?.code ?? 'M';
  const pomSizeColumnRules = mappingConfig.columnRules.filter(
    (rule): rule is ColumnMappingRule & { targetSizeCode: string } =>
      rule.targetField === 'pom_size_column' && Boolean(rule.targetSizeCode),
  );

  const materialsByNormalizedCode = new Map<string, MaterialSpec[]>();
  const materialsById = new Map<string, MaterialSpec>();
  if (mappingConfig.targetDomain === 'bom') {
    for (const material of project.materials ?? []) {
      if (!materialsById.has(material.id)) {
        materialsById.set(material.id, material);
      }
      const normalizedCode = normalizeMaterialCode(material.materialCode);
      const group = materialsByNormalizedCode.get(normalizedCode);
      if (group) {
        group.push(material);
      } else {
        materialsByNormalizedCode.set(normalizedCode, [material]);
      }
    }
  }

  const labelsByBaseKey = new Map<string, LabelPackagingSpec>();
  const labelsByBaseKeyAndPlacement = new Map<string, Map<string, LabelPackagingSpec>>();
  if (mappingConfig.targetDomain === 'labels_packaging') {
    for (const item of project.labelPackagingSpecs ?? []) {
      const baseKey =
        item.type === 'custom_label' ? `custom_label:${(item.customLabelTypeLabel ?? '').toLowerCase()}` : item.type;
      if (!labelsByBaseKey.has(baseKey)) {
        labelsByBaseKey.set(baseKey, item);
      }
      const placementLower = item.placement.toLowerCase();
      let byPlacement = labelsByBaseKeyAndPlacement.get(baseKey);
      if (!byPlacement) {
        byPlacement = new Map();
        labelsByBaseKeyAndPlacement.set(baseKey, byPlacement);
      }
      if (!byPlacement.has(placementLower)) {
        byPlacement.set(placementLower, item);
      }
    }
  }

  for (let rowIdx = 0; rowIdx < sheet.rows.length; rowIdx += 1) {
    const row = sheet.rows[rowIdx];
    if (selectedSet && !selectedSet.has(row.rowIndex)) {
      continue;
    }

    const cellsByCol = rowCellsByCol[rowIdx];
    const rowValidationErrors: string[] = [];
    const rowValidationWarnings: string[] = [];
    const fieldDiffs: ReconciledFieldDiff[] = [];
    const unmappedCells: ReconciledImportRecord['unmappedCells'] = [];

    if (row.isHiddenRow) {
      rowValidationWarnings.push(`Source row ${row.rowIndex + 1} was hidden in the original spreadsheet.`);
    }

    const mappedCellByTarget = new Map<ColumnMappingTargetField, ExtractedCell>();
    for (const cell of row.cells) {
      const rule = ruleByCol.get(cell.colIndex);
      if (rule && !mappedCellByTarget.has(rule.targetField)) {
        mappedCellByTarget.set(rule.targetField, cell);
      }
      if (!rule || rule.targetField === 'unmapped_ignore') {
        if (cell.rawValue.trim().length > 0) {
          unmappedCells.push({
            header: cell.colHeader,
            rawValue: cell.rawValue,
            cellAddress: cell.cellAddress,
          });
        }
      }
      if (cell.hasFormulaDangerPrefix) {
        rowValidationWarnings.push(
          `Cell ${cell.cellAddress} ("${cell.rawValue}") starts with a spreadsheet formula trigger prefix and is treated as inert literal text.`,
        );
      }
    }

    const getMappedCell = (targetField: ColumnMappingTargetField): ExtractedCell | undefined =>
      mappedCellByTarget.get(targetField);

    const makeProvenance = (
      cell: ExtractedCell | undefined,
      normalizedValue: string | number | null,
      unitInfo?: { originalUnit?: string; targetUnit?: string; transformationRule?: string },
    ): ImportFieldProvenance => ({
      sourceAssetId: parsedDoc.sourceAssetId,
      fileName: parsedDoc.fileName,
      mimeFormat: parsedDoc.mimeType,
      fileSha256Hex: parsedDoc.sha256Hex,
      importedBy: actor.userId,
      importedAt: nowIso,
      importOperationId: previewPlanId,
      sourceWorksheet: sheet.sheetName,
      sourceCellOrRange: cell?.cellAddress ?? `Row ${row.rowIndex + 1}`,
      pdfPageNumber: sheet.sheetId.startsWith('pdf_page_')
        ? Number(sheet.sheetId.replace('pdf_page_', '')) || undefined
        : undefined,
      ocrConfidence: parsedDoc.ocrResult?.overallConfidencePct ?? undefined,
      originalExtractedValue: cell?.rawValue ?? null,
      normalizedValue,
      originalUnit: unitInfo?.originalUnit,
      targetUnit: unitInfo?.targetUnit,
      transformationRule: unitInfo?.transformationRule,
      userVerificationDecision: 'user_confirmed_mapping',
    });

    const appendRecord = (record: ReconciledImportRecord) => {
      if (!extraFieldLabels.size) {
        records.push(record);
        return;
      }
      const rawCode = codesBySourceRow.get(row.rowIndex);
      const heading = rawCode
        ? record.entityKeyCode
        : record.extraFieldsOnly
          ? `Row ${row.rowIndex + 1}`
          : record.entityDisplayName;
      const identity = rawCode
        ? ['code', normalizedImportIdentifier(record.entityKeyCode)]
        : record.extraFieldsOnly
          ? ['source row', parsedDoc.sha256Hex, sheet.sheetId, row.rowIndex]
          : ['name', normalizedImportIdentifier(record.entityDisplayName)];
      let changedExtraField = false;
      let checkedExtraField = false;
      for (const cell of row.cells) {
        const label = extraFieldLabels.get(cell.colIndex);
        const value = cell.rawValue.trim();
        if (!label || !value) continue;
        const fieldId = `imp_extra_${crypto
          .createHash('sha256')
          .update(JSON.stringify([record.targetDomain, identity, normalizedImportIdentifier(label)]))
          .digest('hex')
          .slice(0, 40)}`;
        const fullLabel = `${heading.slice(0, 97 - label.length)} — ${label}`;
        // Earlier measurement imports used a sanitized code and label as their key.
        const oldId = `cf_${record.entityKeyCode.replace(/[^A-Za-z0-9]/g, '_')}_${label.replace(/[^A-Za-z0-9]/g, '_')}`;
        const oldField = record.targetDomain === 'measurements_pom' ? existingExtraFields.get(oldId) : undefined;
        const saved =
          existingExtraFields.get(fieldId) ??
          (oldField?.label === `${record.entityKeyCode} — ${label}` ? oldField : undefined);
        if (saved && saved.fieldType !== 'text' && saved.fieldType !== 'notes') {
          record.validationErrors.push(
            `Extra field (${cell.cellAddress}). Give “${label}” a new name, because the saved field uses a different type.`,
          );
          continue;
        }
        const existingValue = saved?.value.value ?? null;
        const changed = existingValue !== value;
        const invalidatesCheck = Boolean(changed && saved && saved.value.verificationStatus !== 'unverified');
        changedExtraField ||= changed;
        checkedExtraField ||= invalidatesCheck;
        record.hasConflict ||= existingValue !== null && changed;
        record.fieldDiffs.push({
          fieldKey: `custom:${saved?.id ?? fieldId}`,
          fieldLabel: label,
          customField: { id: saved?.id ?? fieldId, label: saved?.label ?? fullLabel },
          existingValue,
          incomingRawValue: cell.rawValue,
          incomingNormalizedValue: value,
          hasConflictWithExisting: existingValue !== null && changed,
          invalidatesPriorVerification: invalidatesCheck,
          priorVerificationStatus: saved?.value.verificationStatus,
          provenance: makeProvenance(cell, value),
        });
      }
      record.invalidatesVerifiedData ||= checkedExtraField;
      if (record.validationErrors.length) {
        record.recommendedAction = 'reject_invalid';
      } else if (checkedExtraField) {
        record.recommendedAction = 'keep_existing_skip';
      } else if (record.extraFieldsOnly) {
        record.recommendedAction = changedExtraField ? 'create_custom_field' : 'keep_existing_skip';
      } else if (
        changedExtraField &&
        record.existingEntityId &&
        record.recommendedAction === 'keep_existing_skip' &&
        !record.invalidatesVerifiedData
      ) {
        record.recommendedAction = 'create_custom_field';
      }
      record.userSelectedAction = record.recommendedAction;
      records.push(record);
    };

    if (extraFieldsOnly) {
      const label = codesBySourceRow.get(row.rowIndex) ?? `Row ${row.rowIndex + 1}`;
      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode: label,
        entityDisplayName: label,
        targetDomain: mappingConfig.targetDomain,
        existingEntityId: null,
        extraFieldsOnly: true,
        recommendedAction: 'keep_existing_skip',
        userSelectedAction: 'keep_existing_skip',
        hasConflict: false,
        invalidatesVerifiedData: false,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
      continue;
    }

    if (mappingConfig.targetDomain === 'measurements_pom') {
      const codeCell = getMappedCell('pom_code');
      const nameCell = getMappedCell('pom_name');
      const methodCell = getMappedCell('pom_measurement_method');
      const tolMinusCell = getMappedCell('pom_tolerance_minus');
      const tolPlusCell = getMappedCell('pom_tolerance_plus');
      const tolSymCell = getMappedCell('pom_tolerance_symmetric');
      const unitCell = getMappedCell('pom_unit');
      const baseCell = getMappedCell('pom_base_size_value');
      const notesCell = getMappedCell('pom_notes');

      // Preserve leading zeros in POM codes
      const rawCode = (codeCell?.rawValue ?? '').trim();
      const rawName = (nameCell?.rawValue ?? '').trim();
      if (!rawCode && !rawName) {
        rowValidationErrors.push('Enter a measurement code or name for this row.');
      }
      const {
        existing: matchedPom,
        entityKeyCode,
        entityDisplayName,
      } = measurementIdentity.match(rawCode, rawName, rowValidationErrors);
      const existingPom = matchedPom ?? null;
      const codeGroup = rawCode ? (measurementCodeGroups.get(measurementCodeKey(rawCode)) ?? []) : [];
      if (codeGroup.length > 1 && !rowValidationErrors.length) {
        rowValidationErrors.push(
          `More than one measurement uses code “${rawCode}” in formulas. Give those measurements different codes before importing.`,
        );
      } else if (!existingPom && codeGroup.length === 1) {
        rowValidationErrors.push(
          `File code “${rawCode}” would use the same formula code as “${codeGroup[0].pomCode}”. Check which code this row should use before importing.`,
        );
      }
      if (existingPom && rawCode && rawCode.toUpperCase() !== entityKeyCode.toUpperCase()) {
        rowValidationWarnings.push(
          `File code “${rawCode}” matches saved measurement “${entityKeyCode}”. The saved code will stay the same.`,
        );
      }

      // Determine row source unit
      let rowSourceUnit: MeasurementUnit | null = null;
      if (unitCell?.rawValue.trim()) {
        rowSourceUnit = readSupplierMeasurementUnit(unitCell.rawValue) ?? null;
        if (!rowSourceUnit) {
          rowValidationErrors.push(
            `Invalid measurement unit "${unitCell.rawValue}" at ${unitCell.cellAddress}. Expected cm, mm, or in.`,
          );
        }
      }

      const unitsShownInRow = new Set(
        row.cells.flatMap((cell) => {
          if (!measurementColumns.has(cell.colIndex) || toleranceColumns.has(cell.colIndex) || !cell.rawValue.trim())
            return [];
          const unit =
            unitInHeading.get(cell.colIndex) ??
            (!mappingConfig.convertToProjectBaseUnit ? parseMeasurementCell(cell).inlineUnit : null);
          return unit ? [unit] : [];
        }),
      );
      const commonUnit = unitsShownInRow.size === 1 ? [...unitsShownInRow][0] : null;
      const unconvertedUnit = rowSourceUnit ?? commonUnit ?? mappingConfig.sourceMeasurementUnit;
      const keepNewRowUnit = !existingPom && !mappingConfig.convertToProjectBaseUnit;
      const effectiveTargetUnit: MeasurementUnit =
        existingPom?.unit ?? (keepNewRowUnit ? (unconvertedUnit ?? targetProjectUnit) : targetProjectUnit);

      const convertNumCell = (
        cell: ExtractedCell | undefined,
        fieldLabel: string,
        opts: { isTolerance?: boolean } = {},
      ): {
        raw: string | null;
        normalized: number | null;
        conversionNote?: string;
        provenance: ImportFieldProvenance;
      } => {
        if (!hasImportedNumber(cell)) {
          return {
            raw: null,
            normalized: null,
            provenance: makeProvenance(cell, null),
          };
        }
        const parsed = parseMeasurementCell(cell);
        if (parsed.error || parsed.numericValue === null) {
          rowValidationErrors.push(`${fieldLabel} (${cell.cellAddress}): ${parsed.error ?? 'invalid number'}`);
          return {
            raw: cell.rawValue,
            normalized: null,
            provenance: makeProvenance(cell, null),
          };
        }
        const headingUnit = unitInHeading.get(cell.colIndex);
        const srcU = parsed.inlineUnit ?? headingUnit ?? rowSourceUnit ?? mappingConfig.sourceMeasurementUnit;
        // A tolerance may declare its own unit. The row unit still governs the sizes.
        const sizeUnitConflict =
          !opts.isTolerance &&
          rowSourceUnit &&
          ((headingUnit && headingUnit !== rowSourceUnit) ||
            (parsed.inlineUnit && parsed.inlineUnit !== rowSourceUnit));
        const inconsistency =
          (headingUnit && parsed.inlineUnit && headingUnit !== parsed.inlineUnit) || sizeUnitConflict;
        if (
          !srcU ||
          inconsistency ||
          (!opts.isTolerance && keepNewRowUnit && (!unconvertedUnit || srcU !== unconvertedUnit))
        ) {
          let message = 'No unit is given for this number. Choose a unit for cells without one.';
          if (inconsistency) message = 'The stated units disagree. Check the measurement against the original.';
          else if (srcU) message = 'This row needs one unit. Turn on conversion to combine different units.';
          rowValidationErrors.push(`${fieldLabel} (${cell.cellAddress}). ${message}`);
          return { raw: cell.rawValue, normalized: null, provenance: makeProvenance(cell, null) };
        }
        const val = opts.isTolerance ? Math.abs(parsed.numericValue) : parsed.numericValue;
        if (Math.abs(val) > MAX_DIMENSION_MAGNITUDE) {
          rowValidationErrors.push(
            `${fieldLabel} (${cell.cellAddress}). This number is too large. Check the number and its unit.`,
          );
          return { raw: cell.rawValue, normalized: null, provenance: makeProvenance(cell, null) };
        }
        const converted =
          srcU !== effectiveTargetUnit
            ? convertDimensionUnit(val, srcU, effectiveTargetUnit)
            : fromScaledInt(toScaledInt(val), 4);
        if (
          Math.abs(converted) > MAX_DIMENSION_MAGNITUDE ||
          (!opts.isTolerance && isInvalidDimension(existingPom ?? {}, converted))
        ) {
          const explanation =
            Math.abs(converted) > MAX_DIMENSION_MAGNITUDE
              ? 'This number is too large after conversion. Check the unit.'
              : 'Enter a measurement greater than zero.';
          rowValidationErrors.push(`${fieldLabel} (${cell.cellAddress}). ${explanation}`);
          return { raw: cell.rawValue, normalized: null, provenance: makeProvenance(cell, null) };
        }
        const conversionNote =
          srcU !== effectiveTargetUnit
            ? `${val} ${srcU} → ${converted} ${effectiveTargetUnit} (exact fixed-point)`
            : undefined;
        return {
          raw: cell.rawValue,
          normalized: converted,
          conversionNote,
          provenance: makeProvenance(cell, converted, {
            originalUnit: srcU,
            targetUnit: effectiveTargetUnit,
            transformationRule: conversionNote ?? 'fixed_point_scale_10000',
          }),
        };
      };

      let invalidatesVerifiedData = false;
      let hasConflict = false;

      // Name diff
      if (rawName) {
        const nameConflict = Boolean(existingPom && existingPom.name !== rawName);
        if (nameConflict) hasConflict = true;
        fieldDiffs.push({
          fieldKey: 'name',
          fieldLabel: 'POM Name',
          existingValue: existingPom?.name ?? null,
          incomingRawValue: rawName,
          incomingNormalizedValue: rawName,
          hasConflictWithExisting: nameConflict,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(nameCell, rawName),
        });
      }

      // Method diff
      if (methodCell?.rawValue.trim()) {
        const mVal = methodCell.rawValue.trim();
        const mConflict = Boolean(existingPom?.measurementMethod && existingPom.measurementMethod !== mVal);
        if (mConflict) hasConflict = true;
        fieldDiffs.push({
          fieldKey: 'measurementMethod',
          fieldLabel: 'How to Measure',
          existingValue: existingPom?.measurementMethod ?? null,
          incomingRawValue: mVal,
          incomingNormalizedValue: mVal,
          hasConflictWithExisting: mConflict,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(methodCell, mVal),
        });
      }

      // Tolerance Minus & Plus
      const effectiveTolMinusCell = tolMinusCell ?? tolSymCell;
      const effectiveTolPlusCell = tolPlusCell ?? tolSymCell;
      if (effectiveTolMinusCell?.rawValue.trim()) {
        const conv = convertNumCell(effectiveTolMinusCell, 'Tolerance (-)', { isTolerance: true });
        if (conv.normalized !== null) {
          const exVal = existingPom?.toleranceMinus.value ?? null;
          const isDiff = exVal !== null && exVal !== conv.normalized;
          const wasVerified = existingPom !== null && existingPom.toleranceMinus.verificationStatus !== 'unverified';
          if (isDiff) hasConflict = true;
          if (isDiff && wasVerified) invalidatesVerifiedData = true;
          fieldDiffs.push({
            fieldKey: 'toleranceMinus',
            fieldLabel: `Tolerance (-) [${effectiveTargetUnit}]`,
            existingValue: exVal,
            incomingRawValue: conv.raw,
            incomingNormalizedValue: conv.normalized,
            unitConversionApplied: conv.conversionNote,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: isDiff && wasVerified,
            priorVerificationStatus: existingPom?.toleranceMinus.verificationStatus,
            provenance: conv.provenance,
          });
        }
      }
      if (effectiveTolPlusCell?.rawValue.trim()) {
        const conv = convertNumCell(effectiveTolPlusCell, 'Tolerance (+)', { isTolerance: true });
        if (conv.normalized !== null) {
          const exVal = existingPom?.tolerancePlus.value ?? null;
          const isDiff = exVal !== null && exVal !== conv.normalized;
          const wasVerified = existingPom !== null && existingPom.tolerancePlus.verificationStatus !== 'unverified';
          if (isDiff) hasConflict = true;
          if (isDiff && wasVerified) invalidatesVerifiedData = true;
          fieldDiffs.push({
            fieldKey: 'tolerancePlus',
            fieldLabel: `Tolerance (+) [${effectiveTargetUnit}]`,
            existingValue: exVal,
            incomingRawValue: conv.raw,
            incomingNormalizedValue: conv.normalized,
            unitConversionApplied: conv.conversionNote,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: isDiff && wasVerified,
            priorVerificationStatus: existingPom?.tolerancePlus.verificationStatus,
            provenance: conv.provenance,
          });
        }
      }

      // Size columns & Base Size Value
      const addBaseSizeDiff = (conv: ReturnType<typeof convertNumCell>) => {
        if (conv.normalized === null) return;
        const exBaseVal = existingPom?.baseSizeValue.value ?? null;
        const isBaseDiff = exBaseVal !== null && exBaseVal !== conv.normalized;
        const wasBaseVerified = existingPom !== null && existingPom.baseSizeValue.verificationStatus !== 'unverified';
        if (isBaseDiff) hasConflict = true;
        if (isBaseDiff && wasBaseVerified) invalidatesVerifiedData = true;

        fieldDiffs.push({
          fieldKey: 'baseSizeValue',
          fieldLabel: `Base Size (${baseSizeCode}) [${effectiveTargetUnit}]`,
          existingValue: exBaseVal,
          incomingRawValue: conv.raw,
          incomingNormalizedValue: conv.normalized,
          unitConversionApplied: conv.conversionNote,
          hasConflictWithExisting: isBaseDiff,
          invalidatesPriorVerification: isBaseDiff && wasBaseVerified,
          priorVerificationStatus: existingPom?.baseSizeValue.verificationStatus,
          provenance: conv.provenance,
        });
      };

      let baseSizeHandled = false;
      for (const rule of pomSizeColumnRules) {
        const szCell = cellsByCol.get(rule.sourceColIndex);
        if (!szCell?.rawValue.trim()) continue;
        const szCode = rule.targetSizeCode;
        const conv = convertNumCell(szCell, `Size ${szCode}`);
        if (conv.normalized === null) continue;

        const exTraceable = szCode === baseSizeCode ? existingPom?.baseSizeValue : existingPom?.gradedValues[szCode];
        const exVal = exTraceable?.value ?? null;
        const isDiff = exVal !== null && exVal !== conv.normalized;
        const wasVerified = exTraceable !== undefined && exTraceable.verificationStatus !== 'unverified';
        if (isDiff) hasConflict = true;
        if (isDiff && wasVerified) invalidatesVerifiedData = true;

        fieldDiffs.push({
          fieldKey: `size:${szCode}`,
          fieldLabel: `Size ${szCode} [${effectiveTargetUnit}]`,
          existingValue: exVal,
          incomingRawValue: conv.raw,
          incomingNormalizedValue: conv.normalized,
          unitConversionApplied: conv.conversionNote,
          hasConflictWithExisting: isDiff,
          invalidatesPriorVerification: isDiff && wasVerified,
          priorVerificationStatus: exTraceable?.verificationStatus,
          provenance: conv.provenance,
        });

        if (szCode === baseSizeCode) {
          baseSizeHandled = true;
          addBaseSizeDiff(conv);
        }
      }

      if (!baseSizeHandled && baseCell && baseCell.rawValue.trim()) {
        addBaseSizeDiff(convertNumCell(baseCell, `Base Size (${baseSizeCode})`));
      }

      if (notesCell?.rawValue.trim()) {
        const nVal = notesCell.rawValue.trim();
        fieldDiffs.push({
          fieldKey: 'notes',
          fieldLabel: 'Notes',
          existingValue: existingPom?.notes || null,
          incomingRawValue: nVal,
          incomingNormalizedValue: nVal,
          hasConflictWithExisting: false,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(notesCell, nVal),
        });
      }

      const numberDiffs = fieldDiffs.filter(
        (diff) => isMeasurementNumberDiff(diff) && diff.existingValue !== diff.incomingNormalizedValue,
      );
      const affectedFormulaPomCodes = numberDiffs.length
        ? findLinkedFormulaCodes([entityKeyCode], formulaDependents)
        : [];
      const affectedDrawingAnnotationIds = existingPom?.linkedDrawingAnnotationIds ?? [];
      const suppliedSizes = fieldDiffs
        .filter((diff) => diff.fieldKey.startsWith('size:') && diff.fieldKey !== `size:${baseSizeCode}`)
        .map((diff) => diff.fieldKey.slice('size:'.length));
      const calculatedRow =
        existingPom && ['incremental', 'asymmetric_per_size', 'formula'].includes(existingPom.gradingMethod);
      if (calculatedRow && suppliedSizes.length) {
        rowValidationWarnings.push(`Imported values stay as supplied for sizes ${suppliedSizes.join(', ')}.`);
      }
      if (affectedFormulaPomCodes.length) {
        rowValidationWarnings.push(
          `Applying this row will also update calculations for ${affectedFormulaPomCodes.join(', ')}.`,
        );
      }
      const rowsToCheck = affectedFormulaPomCodes.flatMap(
        (code) => measurementIdentity.codes.get(supplierMeasurementCodeKey(code)) ?? [],
      );
      if (calculatedRow && numberDiffs.length) rowsToCheck.push(existingPom);
      const mayChangeCheckedGrades = rowsToCheck.some((pom) =>
        Object.entries(pom.gradedValues).some(
          ([size, cell]) =>
            size !== baseSizeCode && cell.verificationStatus !== 'unverified' && !isSizeMeasurementOverride(pom, size),
        ),
      );
      if (mayChangeCheckedGrades) {
        rowValidationWarnings.push('A linked calculation may change a size that was already checked.');
      }
      if (affectedDrawingAnnotationIds.length > 0 && hasConflict) {
        rowValidationWarnings.push(
          `POM "${entityKeyCode}" is linked to ${affectedDrawingAnnotationIds.length} technical drawing callout(s).`,
        );
      }

      let recommendedAction: ImportRowActionDecision = 'add_new';
      if (rowValidationErrors.length > 0) {
        recommendedAction = 'reject_invalid';
      } else if (existingPom) {
        if (!fieldDiffs.some((diff) => diff.incomingNormalizedValue !== diff.existingValue)) {
          recommendedAction = 'keep_existing_skip';
        } else if (invalidatesVerifiedData) {
          // Protect verified data by default unless user explicitly chooses update_existing
          recommendedAction = 'keep_existing_skip';
          rowValidationWarnings.push(
            `Existing POM "${entityKeyCode}" has verified measurements. Default action is "Keep Existing" unless you explicitly select "Update Existing" and confirm verification invalidation.`,
          );
        } else {
          recommendedAction = 'update_existing';
        }
      }

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode,
        entityDisplayName,
        targetDomain: 'measurements_pom',
        existingEntityId: existingPom?.id ?? null,
        measurementUnit: effectiveTargetUnit,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict,
        invalidatesVerifiedData,
        affectedDrawingAnnotationIds,
        affectedFormulaPomCodes,
        mayChangeCheckedGrades,
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
      continue;
    }

    // Domain: MATERIALS
    if (mappingConfig.targetDomain === 'materials') {
      const codeCell = getMappedCell('material_code');
      const nameCell = getMappedCell('material_name');
      const typeCell = getMappedCell('material_type');
      const compCell = getMappedCell('material_fiber_composition');
      const gsmCell = getMappedCell('material_weight_gsm');
      const widthCell = getMappedCell('material_width_cm');
      const suppCell = getMappedCell('material_supplier');

      const rawCode = (codeCell?.rawValue ?? '').trim();
      const rawName = (nameCell?.rawValue ?? '').trim();
      if (!rawCode && !rawName) {
        rowValidationErrors.push('Material row requires at least a Material Code or Material Name.');
      }
      const {
        existing: existingMat,
        entityKeyCode,
        entityDisplayName,
      } = materialIdentity.match(rawCode, rawName, rowValidationErrors);

      let hasConflict = false;
      let invalidatesVerifiedData = false;

      if (rawName) {
        const diff = Boolean(existingMat && existingMat.materialName !== rawName);
        if (diff) hasConflict = true;
        fieldDiffs.push({
          fieldKey: 'name',
          fieldLabel: 'Material Name',
          existingValue: existingMat?.materialName ?? null,
          incomingRawValue: rawName,
          incomingNormalizedValue: rawName,
          hasConflictWithExisting: diff,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(nameCell, rawName),
        });
      }
      if (typeCell?.rawValue.trim()) {
        const tVal = typeCell.rawValue.trim();
        const type = MaterialTypeSchema.safeParse(tVal.toLowerCase().replace(/[\s/-]+/g, '_'));
        if (type.success) {
          fieldDiffs.push({
            fieldKey: 'materialType',
            fieldLabel: 'Material Type',
            existingValue: existingMat?.materialType ?? null,
            incomingRawValue: tVal,
            incomingNormalizedValue: type.data,
            hasConflictWithExisting: Boolean(existingMat && existingMat.materialType !== type.data),
            invalidatesPriorVerification: false,
            provenance: makeProvenance(typeCell, type.data),
          });
        } else {
          rowValidationWarnings.push(
            `Material type at ${typeCell.cellAddress} is not recognized. Choose a type in the pack if you know it.`,
          );
        }
      }
      if (compCell?.rawValue.trim()) {
        const parsed = readImportedFibers(compCell.rawValue.trim(), mappingConfig.numberStyle);
        if ('error' in parsed) {
          rowValidationErrors.push(`Fabric blend (${compCell.cellAddress}). ${parsed.error}`);
        } else {
          const original = compCell.rawValue.trim();
          const incoming = formatMaterialFiberComposition(parsed.fibers) || original;
          const audit = validateMaterialFiberComposition({
            materialCode: entityKeyCode,
            materialType: existingMat?.materialType ?? 'other',
            compositionFibers: parsed.fibers,
          });
          if (audit.status === 'invalid_exceeds_100') {
            rowValidationErrors.push(
              `Fabric blend (${compCell.cellAddress}) adds up to ${audit.totalPercentage}%. Check the percentages before importing.`,
            );
          } else if (audit.status === 'incomplete_partial_draft') {
            rowValidationWarnings.push(
              `Fabric blend (${compCell.cellAddress}) adds up to ${audit.totalPercentage}%. It will be saved as an incomplete blend.`,
            );
          }
          const existing = existingMat
            ? formatMaterialFiberComposition(existingMat.compositionFibers) || existingMat.compositionSummary.value
            : null;
          const priorStatus =
            existingMat && existingMat.compositionSummary.verificationStatus !== 'unverified'
              ? existingMat.compositionSummary.verificationStatus
              : existingMat?.verificationStatus;
          const changed = Boolean(existingMat && !fabricBlendMatches(existingMat, parsed.fibers, incoming));
          const replacesCheck = Boolean(changed && priorStatus && priorStatus !== 'unverified');
          hasConflict ||= changed && Boolean(existing);
          invalidatesVerifiedData ||= replacesCheck;
          fieldDiffs.push({
            fieldKey: 'fiberComposition',
            fieldLabel: 'Fiber Composition',
            existingValue: existing,
            incomingRawValue: compCell.rawValue,
            incomingNormalizedValue: incoming,
            compositionFibers: parsed.fibers,
            hasConflictWithExisting: changed,
            invalidatesPriorVerification: replacesCheck,
            priorVerificationStatus: priorStatus,
            provenance: makeProvenance(compCell, incoming),
          });
        }
      }
      if (hasImportedNumber(gsmCell)) {
        const unit = existingMat?.weightUnit ?? 'gsm';
        const parsed = parseImportedFabricWeight(gsmCell, unit, mappingConfig.numberStyle);
        if (parsed.value !== undefined) {
          const exGsm = existingMat?.weightSpec.value ?? null;
          const isDiff = exGsm !== null && exGsm !== parsed.value;
          const wasVerified = Boolean(existingMat && existingMat.weightSpec.verificationStatus !== 'unverified');
          if (isDiff) hasConflict = true;
          if (isDiff && wasVerified) invalidatesVerifiedData = true;
          fieldDiffs.push({
            fieldKey: 'weightGsm',
            fieldLabel: unit === 'gsm' ? 'Weight (GSM)' : 'Weight (oz/yd²)',
            existingValue: exGsm,
            incomingRawValue: gsmCell.rawValue,
            incomingNormalizedValue: parsed.value,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: isDiff && wasVerified,
            priorVerificationStatus: existingMat?.weightSpec.verificationStatus,
            provenance: makeProvenance(gsmCell, parsed.value, {
              originalUnit: parsed.sourceUnit,
              targetUnit: unit,
            }),
          });
        } else {
          rowValidationErrors.push(`Fabric weight (${gsmCell.cellAddress}). ${parsed.error}`);
        }
      }
      if (hasImportedNumber(widthCell)) {
        const unit = existingMat?.widthUnit ?? 'cm';
        const parsed =
          unit === 'not_applicable'
            ? { error: 'Set the material’s width unit in the pack before importing a width.' }
            : parseImportedLength(widthCell, unit, mappingConfig.sourceMeasurementUnit, {
                numberStyle: mappingConfig.numberStyle,
              });
        if (parsed.value !== undefined) {
          const exW = existingMat?.usableWidth.value ?? null;
          const isDiff = exW !== null && exW !== parsed.value;
          const wasVerified = Boolean(existingMat && existingMat.usableWidth.verificationStatus !== 'unverified');
          if (isDiff) hasConflict = true;
          if (isDiff && wasVerified) invalidatesVerifiedData = true;
          fieldDiffs.push({
            fieldKey: 'cuttableWidthCm',
            fieldLabel: `Cuttable Width (${unit})`,
            existingValue: exW,
            incomingRawValue: widthCell.rawValue,
            incomingNormalizedValue: parsed.value,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: isDiff && wasVerified,
            priorVerificationStatus: existingMat?.usableWidth.verificationStatus,
            provenance: makeProvenance(widthCell, parsed.value, {
              originalUnit: parsed.sourceUnit,
              targetUnit: unit,
              transformationRule: parsed.conversionNote,
            }),
          });
        } else {
          rowValidationErrors.push(`Fabric width (${widthCell.cellAddress}). ${parsed.error}`);
        }
      }
      if (suppCell?.rawValue.trim()) {
        const sVal = suppCell.rawValue.trim();
        fieldDiffs.push({
          fieldKey: 'supplierName',
          fieldLabel: 'Supplier / Mill',
          existingValue: existingMat?.supplierRef || null,
          incomingRawValue: sVal,
          incomingNormalizedValue: sVal,
          hasConflictWithExisting: false,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(suppCell, sVal),
        });
      }

      const recommendedAction: ImportRowActionDecision =
        rowValidationErrors.length > 0
          ? 'reject_invalid'
          : existingMat
            ? invalidatesVerifiedData
              ? 'keep_existing_skip'
              : 'update_existing'
            : 'add_new';

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode,
        entityDisplayName,
        targetDomain: 'materials',
        existingEntityId: existingMat?.id ?? null,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict,
        invalidatesVerifiedData,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
      continue;
    }

    // Domain: BOM
    if (mappingConfig.targetDomain === 'bom') {
      const codeCell = getMappedCell('bom_part_code');
      const nameCell = getMappedCell('bom_component_name');
      const catCell = getMappedCell('bom_category');
      const placeCell = getMappedCell('bom_placement');
      const materialCell = getMappedCell('bom_material_ref');
      const qtyCell = getMappedCell('bom_consumption_per_unit');
      const unitCell = getMappedCell('bom_unit');
      const wasteCell = getMappedCell('bom_wastage_pct');
      const suppCell = getMappedCell('bom_supplier');
      const notesCell = getMappedCell('bom_notes');

      const rawCode = (codeCell?.rawValue ?? '').trim();
      const rawName = (nameCell?.rawValue ?? '').trim();
      if (!rawCode && !rawName) {
        rowValidationErrors.push('BOM row requires at least a Part Code or Component Name.');
      }
      const {
        existing: existingBom,
        entityKeyCode,
        entityDisplayName,
      } = bomIdentity.match(rawCode, rawName, rowValidationErrors);

      let hasConflict = false;
      let invalidatesVerifiedData = false;
      const partWasChecked = Boolean(
        existingBom?.verificationStatus && existingBom.verificationStatus !== 'unverified',
      );

      if (rawName) {
        const isDiff = Boolean(existingBom && existingBom.componentName !== rawName);
        if (isDiff) hasConflict = true;
        fieldDiffs.push({
          fieldKey: 'componentName',
          fieldLabel: 'Component Name',
          existingValue: existingBom?.componentName ?? null,
          incomingRawValue: rawName,
          incomingNormalizedValue: rawName,
          hasConflictWithExisting: isDiff,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(nameCell, rawName),
        });
      }
      if (catCell?.rawValue.trim()) {
        const rawCategory = catCell.rawValue.trim();
        const category = parseBomCategory(rawCategory);
        if (category) {
          const isDiff = Boolean(existingBom && existingBom.componentCategory !== category);
          if (isDiff) hasConflict = true;
          if (isDiff && partWasChecked) invalidatesVerifiedData = true;
          fieldDiffs.push({
            fieldKey: 'componentCategory',
            fieldLabel: 'Part category',
            existingValue: existingBom?.componentCategory ?? null,
            incomingRawValue: rawCategory,
            incomingNormalizedValue: category,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: isDiff && partWasChecked,
            priorVerificationStatus: existingBom?.verificationStatus,
            provenance: makeProvenance(catCell, category),
          });
        } else {
          rowValidationErrors.push(
            `Part category (${catCell.cellAddress}). The studio does not recognize “${rawCategory}”. Check the category in the parts list.`,
          );
        }
      }
      if (materialCell?.rawValue.trim()) {
        const materialCode = materialCell.rawValue.trim();
        const matches = materialsByNormalizedCode.get(normalizeMaterialCode(materialCode)) ?? [];
        if (matches.length === 1) {
          const material = matches[0];
          const existingCode =
            (existingBom?.materialId !== undefined
              ? materialsById.get(existingBom.materialId)?.materialCode
              : undefined) ?? existingBom?.materialCode;
          const isDiff = Boolean(existingBom && existingBom.materialId !== material.id);
          if (isDiff) hasConflict = true;
          if (isDiff && partWasChecked) invalidatesVerifiedData = true;
          fieldDiffs.push({
            fieldKey: 'materialCode',
            fieldLabel: 'Linked material code',
            existingValue: existingCode || null,
            incomingRawValue: materialCode,
            incomingNormalizedValue: material.materialCode,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: isDiff && partWasChecked,
            priorVerificationStatus: existingBom?.verificationStatus,
            provenance: makeProvenance(materialCell, material.materialCode),
          });
        } else {
          const problem =
            matches.length > 0 ? 'More than one material uses this code.' : 'Add this material to the pack first.';
          rowValidationErrors.push(`Linked material (${materialCell.cellAddress}). ${problem}`);
        }
      }
      if (placeCell?.rawValue.trim()) {
        const pVal = placeCell.rawValue.trim();
        const isDiff = Boolean(existingBom && existingBom.placement !== pVal);
        if (isDiff) hasConflict = true;
        fieldDiffs.push({
          fieldKey: 'placement',
          fieldLabel: 'Placement',
          existingValue: existingBom?.placement ?? null,
          incomingRawValue: pVal,
          incomingNormalizedValue: pVal,
          hasConflictWithExisting: isDiff,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(placeCell, pVal),
        });
      }
      const unitText = unitCell?.rawValue.trim() || '';
      const declaredUnit = parseBomUnit(unitText);
      const quantityParts = hasImportedNumber(qtyCell)
        ? parseNumberWithUnitText(qtyCell, mappingConfig.numberStyle)
        : null;
      const quantitySuffix = quantityParts?.suffix ?? '';
      const inlineUnit = parseBomUnit(quantitySuffix);
      const headerUnit = parseBomUnit(qtyCell?.colHeader.match(/\(([^()]*)\)\s*$/)?.[1] ?? '');
      const units = new Set([declaredUnit, inlineUnit, headerUnit].filter((unit) => unit !== undefined));
      const hasInvalidQuantityUnit = Boolean((unitText && !declaredUnit) || (quantitySuffix && !inlineUnit));
      const invalidQuantityUnit = hasInvalidQuantityUnit || units.size > 1;
      const suppliedUnit = invalidQuantityUnit ? undefined : [...units][0];
      const changedUnit = Boolean(existingBom && suppliedUnit && existingBom.consumptionUnit !== suppliedUnit);
      if (hasInvalidQuantityUnit) {
        rowValidationErrors.push('The material list has a quantity unit the studio does not recognize.');
      }
      if (units.size > 1) rowValidationErrors.push('The stated quantity units disagree. Check the original file.');
      if (
        changedUnit &&
        existingBom &&
        ((quantityParts?.numericValue == null && existingBom.consumptionPerUnit.value !== null) ||
          existingBom.quantityPerUnit?.value != null ||
          Object.values(existingBom.sizeVariants ?? {}).some((variant) => variant.quantityOverride != null))
      ) {
        rowValidationErrors.push(
          'Changing this unit would relabel saved quantities. Check those quantities before changing the unit.',
        );
      }
      if (hasImportedNumber(qtyCell)) {
        const quantity = quantityParts?.numericValue;
        if (suppliedUnit && quantity != null && quantity > 0 && quantity <= MAX_DIMENSION_MAGNITUDE) {
          const previous =
            existingBom?.consumptionPerUnit.value == null
              ? existingBom?.quantityPerUnit
              : existingBom.consumptionPerUnit;
          const exVal = previous?.value ?? null;
          const changed = Boolean(existingBom && (exVal !== quantity || changedUnit));
          const isDiff = exVal !== null && changed;
          const priorStatus =
            previous?.verificationStatus === 'unverified' || !previous
              ? existingBom?.verificationStatus
              : previous.verificationStatus;
          const replacesCheck = Boolean(changed && priorStatus && priorStatus !== 'unverified');
          hasConflict ||= isDiff;
          invalidatesVerifiedData ||= replacesCheck;
          fieldDiffs.push({
            fieldKey: 'consumptionPerUnit',
            fieldLabel: `Consumption per Unit (${suppliedUnit})`,
            existingValue: exVal,
            incomingRawValue: qtyCell.rawValue,
            incomingNormalizedValue: quantity,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: replacesCheck,
            priorVerificationStatus: priorStatus,
            provenance: makeProvenance(qtyCell, quantity, { originalUnit: suppliedUnit, targetUnit: suppliedUnit }),
          });
        } else if (!invalidQuantityUnit) {
          rowValidationErrors.push(
            `Consumption (${qtyCell.cellAddress}). ${quantityParts?.error ?? 'Enter a number greater than zero and its unit.'}`,
          );
        }
      }
      if (suppliedUnit) {
        const replacesCheck = changedUnit && partWasChecked;
        hasConflict ||= changedUnit;
        invalidatesVerifiedData ||= replacesCheck;
        fieldDiffs.push({
          fieldKey: 'unit',
          fieldLabel: 'Unit (UOM)',
          existingValue: existingBom?.consumptionUnit ?? null,
          incomingRawValue: unitText || suppliedUnit,
          incomingNormalizedValue: suppliedUnit,
          hasConflictWithExisting: changedUnit,
          invalidatesPriorVerification: replacesCheck,
          priorVerificationStatus: existingBom?.verificationStatus,
          provenance: makeProvenance(unitText ? unitCell : qtyCell, suppliedUnit),
        });
      }
      if (hasImportedNumber(wasteCell)) {
        const cleanedW = normalizeMeasurementNumberText(wasteCell.rawValue).replace(/[%٪]$/u, '').trimEnd();
        const parsedW = parseImportNumber(
          cleanedW,
          wasteCell.rawValue,
          mappingConfig.numberStyle,
          wasteCell.numberStoredAsValue,
        );
        if (parsedW.numericValue !== null && parsedW.numericValue >= 0 && parsedW.numericValue <= 100) {
          const previous = existingBom?.wasteAllowancePct;
          const changed = Boolean(existingBom && (previous?.value ?? null) !== parsedW.numericValue);
          const isDiff = previous?.value != null && changed;
          const priorStatus =
            previous?.verificationStatus === 'unverified' || !previous
              ? existingBom?.verificationStatus
              : previous.verificationStatus;
          const replacesCheck = Boolean(changed && priorStatus && priorStatus !== 'unverified');
          hasConflict ||= isDiff;
          invalidatesVerifiedData ||= replacesCheck;
          fieldDiffs.push({
            fieldKey: 'wastagePct',
            fieldLabel: 'Wastage (%)',
            existingValue: existingBom?.wasteAllowancePct?.value ?? null,
            incomingRawValue: wasteCell.rawValue,
            incomingNormalizedValue: parsedW.numericValue,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: replacesCheck,
            priorVerificationStatus: priorStatus,
            provenance: makeProvenance(wasteCell, parsedW.numericValue),
          });
        } else {
          rowValidationErrors.push(
            `Wastage (${wasteCell.cellAddress}). ${parsedW.error ?? 'Enter a percentage from 0 to 100.'}`,
          );
        }
      }
      if (suppCell?.rawValue.trim()) {
        fieldDiffs.push({
          fieldKey: 'supplier',
          fieldLabel: 'Supplier',
          existingValue: existingBom?.supplierRef || null,
          incomingRawValue: suppCell.rawValue.trim(),
          incomingNormalizedValue: suppCell.rawValue.trim(),
          hasConflictWithExisting: false,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(suppCell, suppCell.rawValue.trim()),
        });
      }
      if (notesCell?.rawValue.trim()) {
        fieldDiffs.push({
          fieldKey: 'notes',
          fieldLabel: 'Notes',
          existingValue: existingBom?.notes || null,
          incomingRawValue: notesCell.rawValue.trim(),
          incomingNormalizedValue: notesCell.rawValue.trim(),
          hasConflictWithExisting: false,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(notesCell, notesCell.rawValue.trim()),
        });
      }

      const recommendedAction: ImportRowActionDecision =
        rowValidationErrors.length > 0
          ? 'reject_invalid'
          : existingBom
            ? invalidatesVerifiedData
              ? 'keep_existing_skip'
              : 'update_existing'
            : 'add_new';

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode,
        entityDisplayName,
        targetDomain: 'bom',
        existingEntityId: existingBom?.id ?? null,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict,
        invalidatesVerifiedData,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
      continue;
    }

    // Domain: CONSTRUCTION
    if (mappingConfig.targetDomain === 'construction') {
      const codeCell = getMappedCell('construction_op_code');
      const areaCell = getMappedCell('construction_area_seam');
      const saCell = getMappedCell('construction_seam_allowance_mm');
      const densityCell = getMappedCell('construction_spi');

      const rawCode = (codeCell?.rawValue ?? '').trim();
      const rawArea = (areaCell?.rawValue ?? '').trim();
      if (!rawCode && !rawArea) {
        rowValidationErrors.push('Construction row requires at least an Op Code or Seam/Area.');
      }
      const {
        existing: existingOp,
        entityKeyCode,
        entityDisplayName,
      } = constructionIdentity.match(rawCode, rawArea, rowValidationErrors);
      if (entityKeyCode.length > CONSTRUCTION_OPERATION_CODE_LIMIT) {
        rowValidationErrors.push(
          `Operation code (${codeCell?.cellAddress}). Use ${CONSTRUCTION_OPERATION_CODE_LIMIT} characters or fewer.`,
        );
      }

      let hasConflict = false;
      let invalidatesVerifiedData = false;
      const operationWasChecked = Boolean(
        existingOp?.verificationStatus && existingOp.verificationStatus !== 'unverified',
      );
      const textFields = [
        ['areaOrSeam', 'Garment area or seam', areaCell],
        ['operationCategory', 'Operation category', getMappedCell('construction_category')],
        ['stitchTypeIsoCode', 'Stitch class', getMappedCell('construction_stitch_iso')],
        ['seamType', 'Seam class', getMappedCell('construction_seam_iso')],
        ['description', 'Sewing instructions', getMappedCell('construction_description')],
        ['qualityCheckpoints', 'What to check', getMappedCell('construction_qc_checkpoint')],
      ] as const;
      for (const [fieldKey, fieldLabel, cell] of textFields) {
        const value = cell?.rawValue.trim();
        if (!cell || !value) continue;
        const limit = CONSTRUCTION_TEXT_LIMITS[fieldKey];
        if (value.length > limit) {
          rowValidationErrors.push(`${fieldLabel} (${cell.cellAddress}). Use ${limit} characters or fewer.`);
          continue;
        }
        const existingValue = existingOp?.[fieldKey] || null;
        const changed = Boolean(existingOp && existingValue !== value);
        const standardWasChecked =
          (fieldKey === 'stitchTypeIsoCode' && existingOp?.iso4915Verified) ||
          (fieldKey === 'seamType' && existingOp?.iso4916Verified);
        const invalidatesCheck = changed && Boolean(operationWasChecked || standardWasChecked);
        if (changed) hasConflict = true;
        if (invalidatesCheck) invalidatesVerifiedData = true;
        fieldDiffs.push({
          fieldKey,
          fieldLabel,
          existingValue,
          incomingRawValue: cell.rawValue,
          incomingNormalizedValue: value,
          hasConflictWithExisting: changed,
          invalidatesPriorVerification: invalidatesCheck,
          priorVerificationStatus: standardWasChecked ? 'verified' : existingOp?.verificationStatus,
          provenance: makeProvenance(cell, value),
        });
      }
      if (hasImportedNumber(saCell)) {
        const parsed = parseImportedLength(saCell, 'mm', mappingConfig.sourceMeasurementUnit, {
          allowZero: true,
          numberStyle: mappingConfig.numberStyle,
        });
        if (parsed.value !== undefined) {
          const previous = existingOp?.seamAllowance;
          const isDiff = Boolean(previous && previous.value !== `${parsed.value} mm`);
          const wasVerified = operationWasChecked || Boolean(previous && previous.verificationStatus !== 'unverified');
          if (isDiff) hasConflict = true;
          if (isDiff && wasVerified) invalidatesVerifiedData = true;
          fieldDiffs.push({
            fieldKey: 'seamAllowanceMm',
            fieldLabel: 'Seam Allowance (mm)',
            existingValue: existingOp?.seamAllowance.value ?? null,
            incomingRawValue: saCell.rawValue,
            incomingNormalizedValue: parsed.value,
            hasConflictWithExisting: isDiff,
            invalidatesPriorVerification: isDiff && wasVerified,
            priorVerificationStatus: operationWasChecked
              ? existingOp?.verificationStatus
              : previous?.verificationStatus,
            provenance: makeProvenance(saCell, parsed.value, {
              originalUnit: parsed.sourceUnit,
              targetUnit: 'mm',
              transformationRule: parsed.conversionNote,
            }),
          });
        } else {
          rowValidationErrors.push(`Seam allowance (${saCell.cellAddress}). ${parsed.error}`);
        }
      }
      if (hasImportedNumber(densityCell)) {
        const parsed = parseStitchDensity(densityCell, mappingConfig.numberStyle);
        if (parsed.value !== undefined) {
          const previous = existingOp?.stitchesPerInchOrCm;
          const changed = Boolean(previous && previous.value !== parsed.value);
          const wasChecked = operationWasChecked || Boolean(previous && previous.verificationStatus !== 'unverified');
          if (changed) hasConflict = true;
          if (changed && wasChecked) invalidatesVerifiedData = true;
          fieldDiffs.push({
            fieldKey: 'stitchDensity',
            fieldLabel: 'Stitch density',
            existingValue: previous?.value ?? null,
            incomingRawValue: densityCell.rawValue,
            incomingNormalizedValue: parsed.value,
            hasConflictWithExisting: changed,
            invalidatesPriorVerification: changed && wasChecked,
            priorVerificationStatus: operationWasChecked
              ? existingOp?.verificationStatus
              : previous?.verificationStatus,
            provenance: makeProvenance(densityCell, parsed.value, {
              originalUnit: parsed.unit,
              targetUnit: parsed.unit,
            }),
          });
        } else {
          rowValidationErrors.push(`Stitch density (${densityCell.cellAddress}). ${parsed.error}`);
        }
      }

      const recommendedAction: ImportRowActionDecision =
        rowValidationErrors.length > 0
          ? 'reject_invalid'
          : existingOp
            ? invalidatesVerifiedData
              ? 'keep_existing_skip'
              : 'update_existing'
            : 'add_new';

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode,
        entityDisplayName,
        targetDomain: 'construction',
        existingEntityId: existingOp?.id ?? null,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict,
        invalidatesVerifiedData,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
      continue;
    }

    // Domain: COLORWAYS
    if (mappingConfig.targetDomain === 'colorways') {
      const codeCell = getMappedCell('colorway_code');
      const nameCell = getMappedCell('colorway_name');
      const pantoneCell = getMappedCell('colorway_pantone_ref');
      const hexCell = getMappedCell('colorway_hex');
      const statusCell = getMappedCell('colorway_status');

      const rawCode = (codeCell?.rawValue ?? '').trim();
      const rawName = (nameCell?.rawValue ?? '').trim();
      if (!rawCode && !rawName) {
        rowValidationErrors.push('Colorway row requires at least a Colorway Code or Name.');
      }
      const {
        existing: existingCw,
        entityKeyCode,
        entityDisplayName,
      } = colorIdentity.match(rawCode, rawName, rowValidationErrors);
      let invalidatesVerifiedData = false;

      if (rawName) {
        fieldDiffs.push({
          fieldKey: 'name',
          fieldLabel: 'Colorway Name',
          existingValue: existingCw?.name ?? null,
          incomingRawValue: rawName,
          incomingNormalizedValue: rawName,
          hasConflictWithExisting: Boolean(existingCw && existingCw.name !== rawName),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(nameCell, rawName),
        });
      }
      if (pantoneCell?.rawValue.trim()) {
        const reference = pantoneCell.rawValue.trim();
        const changesReference = Boolean(existingCw && existingCw.pantoneOrColorRef.value !== reference);
        invalidatesVerifiedData =
          changesReference &&
          Boolean(
            existingCw &&
              (existingCw.physicalSwatchApproved ||
                existingCw.pantoneOrColorRef.verificationStatus !== 'unverified' ||
                (existingCw.verificationStatus && existingCw.verificationStatus !== 'unverified')),
          );
        fieldDiffs.push({
          fieldKey: 'pantoneRef',
          fieldLabel: 'Colour reference',
          existingValue: existingCw?.pantoneOrColorRef.value ?? null,
          incomingRawValue: reference,
          incomingNormalizedValue: reference,
          hasConflictWithExisting: changesReference,
          invalidatesPriorVerification: invalidatesVerifiedData,
          priorVerificationStatus: existingCw?.pantoneOrColorRef.verificationStatus,
          provenance: makeProvenance(pantoneCell, reference),
        });
      }
      if (hexCell?.rawValue.trim()) {
        const rawHex = hexCell.rawValue.trim();
        const normalizedHex = (rawHex.startsWith('#') ? rawHex : `#${rawHex}`).toUpperCase();
        if (!/^#[0-9A-Fa-f]{6}$/.test(normalizedHex)) {
          rowValidationErrors.push(
            `Screen colour (${hexCell.cellAddress}). Use a six-character colour code such as #1122AA.`,
          );
        } else {
          fieldDiffs.push({
            fieldKey: 'hexApproximation',
            fieldLabel: 'Screen colour',
            existingValue: existingCw?.hexPreview ?? null,
            incomingRawValue: rawHex,
            incomingNormalizedValue: normalizedHex,
            hasConflictWithExisting: Boolean(existingCw && existingCw.hexPreview?.toUpperCase() !== normalizedHex),
            invalidatesPriorVerification: false,
            provenance: makeProvenance(hexCell, normalizedHex),
          });
        }
      }
      const rawStatus = statusCell?.rawValue.trim() ?? '';
      if (rawStatus || !existingCw) {
        const status = ColorwayStatusSchema.safeParse(rawStatus ? rawStatus.toLowerCase() : 'planned');
        if (!status.success) {
          rowValidationErrors.push(`Colour status (${statusCell?.cellAddress}). Enter Active, Planned or Dropped.`);
        } else {
          fieldDiffs.push({
            fieldKey: 'colorwayStatus',
            fieldLabel: 'Colour status',
            existingValue: existingCw?.status ?? null,
            incomingRawValue: rawStatus || null,
            incomingNormalizedValue: status.data,
            hasConflictWithExisting: Boolean(existingCw && existingCw.status !== status.data),
            invalidatesPriorVerification: false,
            provenance: makeProvenance(
              statusCell,
              status.data,
              rawStatus ? undefined : { transformationRule: 'new_colour_defaults_to_planned' },
            ),
          });
        }
      }

      const recommendedAction: ImportRowActionDecision =
        rowValidationErrors.length > 0
          ? 'reject_invalid'
          : existingCw
            ? invalidatesVerifiedData
              ? 'keep_existing_skip'
              : 'update_existing'
            : 'add_new';

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode,
        entityDisplayName,
        targetDomain: 'colorways',
        existingEntityId: existingCw?.id ?? null,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict: fieldDiffs.some((diff) => diff.hasConflictWithExisting),
        invalidatesVerifiedData,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
    }

    // Domain: ARTWORK & DECORATION
    if (mappingConfig.targetDomain === 'artwork_decoration') {
      const codeCell = getMappedCell('artwork_code');
      const nameCell = getMappedCell('artwork_name');
      const methodCell = getMappedCell('artwork_method');
      const placementCell = getMappedCell('artwork_placement');
      const dimensionsCell = getMappedCell('artwork_dimensions');
      const colorsCell = getMappedCell('artwork_colors');
      const notesCell = getMappedCell('artwork_notes');

      const rawCode = (codeCell?.rawValue ?? '').trim();
      const rawName = (nameCell?.rawValue ?? '').trim();
      if (!rawCode && !rawName) {
        rowValidationErrors.push('Artwork row requires at least an Artwork Code or Artwork Name.');
      }
      const {
        existing: existingArt,
        entityKeyCode,
        entityDisplayName,
      } = artworkIdentity.match(rawCode, rawName, rowValidationErrors);

      let invalidatesVerifiedData = false;
      const existingArtVerified = Boolean(
        existingArt &&
          ((existingArt.verificationStatus && existingArt.verificationStatus !== 'unverified') ||
            existingArt.dimensionsSpec.verificationStatus !== 'unverified'),
      );

      if (rawName) {
        fieldDiffs.push({
          fieldKey: 'name',
          fieldLabel: 'Artwork name',
          existingValue: existingArt?.name ?? null,
          incomingRawValue: rawName,
          incomingNormalizedValue: rawName.slice(0, 120),
          hasConflictWithExisting: Boolean(existingArt && existingArt.name !== rawName.slice(0, 120)),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(nameCell, rawName.slice(0, 120)),
        });
      }
      const rawMethod = (methodCell?.rawValue ?? '').trim();
      if (rawMethod || !existingArt) {
        const normalized = rawMethod
          ? normalizeDecorationMethod(rawMethod)
          : { method: 'screen_print' as DecorationMethod };
        const changed = Boolean(existingArt && existingArt.method !== normalized.method);
        if (changed && existingArtVerified) invalidatesVerifiedData = true;
        fieldDiffs.push({
          fieldKey: 'method',
          fieldLabel: 'Print or decoration method',
          existingValue: existingArt?.method ?? null,
          incomingRawValue: rawMethod || null,
          incomingNormalizedValue: normalized.method,
          hasConflictWithExisting: changed,
          invalidatesPriorVerification: changed && existingArtVerified,
          provenance: makeProvenance(methodCell, normalized.method),
        });
        if (normalized.customMethodLabel) {
          fieldDiffs.push({
            fieldKey: 'customMethodLabel',
            fieldLabel: 'Custom method label',
            existingValue: existingArt?.customMethodLabel ?? null,
            incomingRawValue: rawMethod,
            incomingNormalizedValue: normalized.customMethodLabel,
            hasConflictWithExisting: Boolean(
              existingArt && existingArt.customMethodLabel !== normalized.customMethodLabel,
            ),
            invalidatesPriorVerification: false,
            provenance: makeProvenance(methodCell, normalized.customMethodLabel),
          });
        }
      }
      if (placementCell?.rawValue.trim()) {
        const val = placementCell.rawValue.trim().slice(0, 160);
        const changed = Boolean(existingArt && existingArt.placement !== val);
        if (changed && existingArtVerified) invalidatesVerifiedData = true;
        fieldDiffs.push({
          fieldKey: 'placement',
          fieldLabel: 'Placement',
          existingValue: existingArt?.placement ?? null,
          incomingRawValue: placementCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: changed,
          invalidatesPriorVerification: changed && existingArtVerified,
          provenance: makeProvenance(placementCell, val),
        });
      }
      if (dimensionsCell?.rawValue.trim()) {
        const val = dimensionsCell.rawValue.trim();
        const changed = Boolean(existingArt && existingArt.dimensionsSpec.value !== val);
        const invalidatesDim =
          changed && Boolean(existingArt && existingArt.dimensionsSpec.verificationStatus !== 'unverified');
        if (invalidatesDim) invalidatesVerifiedData = true;
        fieldDiffs.push({
          fieldKey: 'dimensionsSpec',
          fieldLabel: 'Dimensions',
          existingValue: existingArt?.dimensionsSpec.value ?? null,
          incomingRawValue: val,
          incomingNormalizedValue: val,
          hasConflictWithExisting: changed,
          invalidatesPriorVerification: invalidatesDim,
          priorVerificationStatus: existingArt?.dimensionsSpec.verificationStatus,
          provenance: makeProvenance(dimensionsCell, val),
        });
      }
      if (colorsCell?.rawValue.trim()) {
        const val = colorsCell.rawValue.trim().slice(0, 240);
        fieldDiffs.push({
          fieldKey: 'colorwayNote',
          fieldLabel: 'Artwork colours',
          existingValue: existingArt?.colorwayNote ?? null,
          incomingRawValue: colorsCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingArt && existingArt.colorwayNote !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(colorsCell, val),
        });
      }
      if (notesCell?.rawValue.trim()) {
        const val = notesCell.rawValue.trim().slice(0, 400);
        fieldDiffs.push({
          fieldKey: 'productionNotes',
          fieldLabel: 'Production notes',
          existingValue: existingArt?.productionNotes ?? null,
          incomingRawValue: notesCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingArt && existingArt.productionNotes !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(notesCell, val),
        });
      }

      const recommendedAction: ImportRowActionDecision =
        rowValidationErrors.length > 0
          ? 'reject_invalid'
          : existingArt
            ? invalidatesVerifiedData
              ? 'keep_existing_skip'
              : 'update_existing'
            : 'add_new';

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode,
        entityDisplayName,
        targetDomain: 'artwork_decoration',
        existingEntityId: existingArt?.id ?? null,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict: fieldDiffs.some((diff) => diff.hasConflictWithExisting),
        invalidatesVerifiedData,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
    }

    // Domain: LABELS & PACKAGING
    if (mappingConfig.targetDomain === 'labels_packaging') {
      const typeCell = getMappedCell('label_type');
      const materialCell = getMappedCell('label_material');
      const placementCell = getMappedCell('label_placement');
      const attachmentCell = getMappedCell('label_attachment_method');
      const careCell = getMappedCell('label_care_content_text');
      const originCell = getMappedCell('label_country_of_origin');
      const dimensionsCell = getMappedCell('label_dimensions');
      const notesCell = getMappedCell('label_notes');

      const rawType = (typeCell?.rawValue ?? '').trim();
      const rawPlacement = (placementCell?.rawValue ?? '').trim();
      const rawCare = (careCell?.rawValue ?? '').trim();
      if (!rawType && !rawPlacement && !rawCare) {
        rowValidationErrors.push('Label row requires at least a Label Type, Placement, or Care text.');
      }

      const normalizedType = rawType
        ? normalizeLabelPackagingType(rawType)
        : {
            type: 'custom_label' as LabelPackagingType,
            customLabelTypeLabel: rawPlacement || `Label ${row.rowIndex + 1}`,
          };
      const labelBaseKey =
        normalizedType.type === 'custom_label'
          ? `custom_label:${(normalizedType.customLabelTypeLabel ?? '').toLowerCase()}`
          : normalizedType.type;
      const existingLabel = rawPlacement
        ? labelsByBaseKeyAndPlacement.get(labelBaseKey)?.get(rawPlacement.toLowerCase())
        : labelsByBaseKey.get(labelBaseKey);

      let invalidatesVerifiedData = false;
      const existingLabelVerified = Boolean(
        existingLabel &&
          ((existingLabel.verificationStatus && existingLabel.verificationStatus !== 'unverified') ||
            existingLabel.dimensionsSpec.verificationStatus !== 'unverified'),
      );

      fieldDiffs.push({
        fieldKey: 'type',
        fieldLabel: 'Label type',
        existingValue: existingLabel?.type ?? null,
        incomingRawValue: rawType || null,
        incomingNormalizedValue: normalizedType.type,
        hasConflictWithExisting: Boolean(existingLabel && existingLabel.type !== normalizedType.type),
        invalidatesPriorVerification: false,
        provenance: makeProvenance(typeCell, normalizedType.type),
      });
      if (normalizedType.customLabelTypeLabel) {
        fieldDiffs.push({
          fieldKey: 'customLabelTypeLabel',
          fieldLabel: 'Custom label name',
          existingValue: existingLabel?.customLabelTypeLabel ?? null,
          incomingRawValue: rawType || normalizedType.customLabelTypeLabel,
          incomingNormalizedValue: normalizedType.customLabelTypeLabel,
          hasConflictWithExisting: Boolean(
            existingLabel && existingLabel.customLabelTypeLabel !== normalizedType.customLabelTypeLabel,
          ),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(typeCell, normalizedType.customLabelTypeLabel),
        });
      }
      if (materialCell?.rawValue.trim()) {
        const val = materialCell.rawValue.trim().slice(0, 160);
        fieldDiffs.push({
          fieldKey: 'labelMaterial',
          fieldLabel: 'Label material',
          existingValue: existingLabel?.labelMaterial ?? null,
          incomingRawValue: materialCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingLabel && existingLabel.labelMaterial !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(materialCell, val),
        });
      }
      if (rawPlacement) {
        const val = rawPlacement.slice(0, 160);
        fieldDiffs.push({
          fieldKey: 'placement',
          fieldLabel: 'Placement',
          existingValue: existingLabel?.placement ?? null,
          incomingRawValue: rawPlacement,
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingLabel && existingLabel.placement !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(placementCell, val),
        });
      }
      if (attachmentCell?.rawValue.trim()) {
        const val = attachmentCell.rawValue.trim().slice(0, 160);
        fieldDiffs.push({
          fieldKey: 'attachmentMethod',
          fieldLabel: 'Attachment method',
          existingValue: existingLabel?.attachmentMethod ?? null,
          incomingRawValue: attachmentCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingLabel && existingLabel.attachmentMethod !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(attachmentCell, val),
        });
      }
      if (rawCare) {
        const val = rawCare.slice(0, 500);
        const changed = Boolean(existingLabel && existingLabel.careOrContentText !== val);
        if (changed && existingLabelVerified) invalidatesVerifiedData = true;
        fieldDiffs.push({
          fieldKey: 'careOrContentText',
          fieldLabel: 'Care or content text',
          existingValue: existingLabel?.careOrContentText ?? null,
          incomingRawValue: rawCare,
          incomingNormalizedValue: val,
          hasConflictWithExisting: changed,
          invalidatesPriorVerification: changed && existingLabelVerified,
          provenance: makeProvenance(careCell, val),
        });
      }
      if (originCell?.rawValue.trim()) {
        const val = originCell.rawValue.trim().slice(0, 100);
        fieldDiffs.push({
          fieldKey: 'countryOfOriginText',
          fieldLabel: 'Country of origin',
          existingValue: existingLabel?.countryOfOriginText ?? null,
          incomingRawValue: originCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingLabel && existingLabel.countryOfOriginText !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(originCell, val),
        });
      }
      if (dimensionsCell?.rawValue.trim()) {
        const val = dimensionsCell.rawValue.trim();
        const changed = Boolean(existingLabel && existingLabel.dimensionsSpec.value !== val);
        const invalidatesDim =
          changed && Boolean(existingLabel && existingLabel.dimensionsSpec.verificationStatus !== 'unverified');
        if (invalidatesDim) invalidatesVerifiedData = true;
        fieldDiffs.push({
          fieldKey: 'dimensionsSpec',
          fieldLabel: 'Dimensions',
          existingValue: existingLabel?.dimensionsSpec.value ?? null,
          incomingRawValue: val,
          incomingNormalizedValue: val,
          hasConflictWithExisting: changed,
          invalidatesPriorVerification: invalidatesDim,
          priorVerificationStatus: existingLabel?.dimensionsSpec.verificationStatus,
          provenance: makeProvenance(dimensionsCell, val),
        });
      }
      if (notesCell?.rawValue.trim()) {
        const val = notesCell.rawValue.trim().slice(0, 400);
        fieldDiffs.push({
          fieldKey: 'notes',
          fieldLabel: 'Notes',
          existingValue: existingLabel?.notes ?? null,
          incomingRawValue: notesCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingLabel && existingLabel.notes !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(notesCell, val),
        });
      }

      const entityKeyCode = `LBL-${String(row.rowIndex + 1).padStart(2, '0')}`;
      const entityDisplayName = rawType || normalizedType.customLabelTypeLabel || normalizedType.type;
      const recommendedAction: ImportRowActionDecision =
        rowValidationErrors.length > 0
          ? 'reject_invalid'
          : existingLabel
            ? invalidatesVerifiedData
              ? 'keep_existing_skip'
              : 'update_existing'
            : 'add_new';

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode,
        entityDisplayName,
        targetDomain: 'labels_packaging',
        existingEntityId: existingLabel?.id ?? null,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict: fieldDiffs.some((diff) => diff.hasConflictWithExisting),
        invalidatesVerifiedData,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
    }

    // Domain: QUALITY & TEST REQUIREMENTS
    if (mappingConfig.targetDomain === 'quality') {
      const codeCell = getMappedCell('quality_code');
      const categoryCell = getMappedCell('quality_category');
      const specCell = getMappedCell('quality_required_spec');
      const testCell = getMappedCell('quality_planned_test');
      const methodCell = getMappedCell('quality_test_method');
      const criteriaCell = getMappedCell('quality_acceptance_criteria');
      const resultCell = getMappedCell('quality_actual_result');
      const notesCell = getMappedCell('quality_notes');

      const rawCode = (codeCell?.rawValue ?? '').trim();
      const rawSpec = (specCell?.rawValue ?? '').trim();
      const rawTest = (testCell?.rawValue ?? '').trim();
      if (!rawCode && !rawSpec && !rawTest) {
        rowValidationErrors.push('Quality row requires at least a QC Code, Required Specification, or Planned Test.');
      }
      const {
        existing: existingQc,
        entityKeyCode,
        entityDisplayName,
      } = qualityIdentity.match(rawCode, rawSpec || rawTest, rowValidationErrors);

      let invalidatesVerifiedData = false;
      const existingQcVerified = Boolean(
        existingQc &&
          (existingQc.reviewDecision === 'accepted_verified' ||
            existingQc.acceptanceCriteria.verificationStatus !== 'unverified'),
      );

      const rawCategory = (categoryCell?.rawValue ?? '').trim();
      if (rawCategory || !existingQc) {
        const category = rawCategory
          ? normalizeQualityCategory(rawCategory)
          : normalizeQualityCategory(`${rawSpec} ${rawTest}`);
        fieldDiffs.push({
          fieldKey: 'category',
          fieldLabel: 'Quality category',
          existingValue: existingQc?.category ?? null,
          incomingRawValue: rawCategory || null,
          incomingNormalizedValue: category,
          hasConflictWithExisting: Boolean(existingQc && existingQc.category !== category),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(categoryCell, category),
        });
      }
      if (rawSpec) {
        const val = rawSpec.slice(0, 300);
        fieldDiffs.push({
          fieldKey: 'requiredSpecification',
          fieldLabel: 'Required specification',
          existingValue: existingQc?.requiredSpecification ?? null,
          incomingRawValue: rawSpec,
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingQc && existingQc.requiredSpecification !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(specCell, val),
        });
      }
      if (rawTest) {
        const val = rawTest.slice(0, 240);
        fieldDiffs.push({
          fieldKey: 'plannedTest',
          fieldLabel: 'Planned test',
          existingValue: existingQc?.plannedTest ?? null,
          incomingRawValue: rawTest,
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingQc && existingQc.plannedTest !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(testCell, val),
        });
      }
      if (methodCell?.rawValue.trim()) {
        const val = methodCell.rawValue.trim().slice(0, 160);
        fieldDiffs.push({
          fieldKey: 'testMethodStandard',
          fieldLabel: 'Test method standard',
          existingValue: existingQc?.testMethodStandard ?? null,
          incomingRawValue: methodCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingQc && existingQc.testMethodStandard !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(methodCell, val),
        });
      }
      if (criteriaCell?.rawValue.trim()) {
        const val = criteriaCell.rawValue.trim();
        const changed = Boolean(existingQc && existingQc.acceptanceCriteria.value !== val);
        const invalidates = changed && existingQcVerified;
        if (invalidates) invalidatesVerifiedData = true;
        fieldDiffs.push({
          fieldKey: 'acceptanceCriteria',
          fieldLabel: 'Acceptance criteria',
          existingValue: existingQc?.acceptanceCriteria.value ?? null,
          incomingRawValue: val,
          incomingNormalizedValue: val,
          hasConflictWithExisting: changed,
          invalidatesPriorVerification: invalidates,
          priorVerificationStatus: existingQc?.acceptanceCriteria.verificationStatus,
          provenance: makeProvenance(criteriaCell, val),
        });
      }
      if (resultCell?.rawValue.trim()) {
        const val = resultCell.rawValue.trim();
        const changed = Boolean(existingQc && existingQc.actualResult.value !== val);
        fieldDiffs.push({
          fieldKey: 'actualResult',
          fieldLabel: 'Actual result',
          existingValue: existingQc?.actualResult.value ?? null,
          incomingRawValue: val,
          incomingNormalizedValue: val,
          hasConflictWithExisting: changed,
          invalidatesPriorVerification: false,
          provenance: makeProvenance(resultCell, val),
        });
      }
      if (notesCell?.rawValue.trim()) {
        const val = notesCell.rawValue.trim().slice(0, 400);
        fieldDiffs.push({
          fieldKey: 'notes',
          fieldLabel: 'Notes',
          existingValue: existingQc?.notes ?? null,
          incomingRawValue: notesCell.rawValue.trim(),
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(existingQc && existingQc.notes !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(notesCell, val),
        });
      }

      const recommendedAction: ImportRowActionDecision =
        rowValidationErrors.length > 0
          ? 'reject_invalid'
          : existingQc
            ? invalidatesVerifiedData
              ? 'keep_existing_skip'
              : 'update_existing'
            : 'add_new';

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode,
        entityDisplayName,
        targetDomain: 'quality',
        existingEntityId: existingQc?.id ?? null,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict: fieldDiffs.some((diff) => diff.hasConflictWithExisting),
        invalidatesVerifiedData,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
    }

    // Domain: PROJECT / STYLE METADATA
    if (mappingConfig.targetDomain === 'project_metadata') {
      const stylePairs: Array<{
        target: ColumnMappingTargetField;
        fieldKey: string;
        fieldLabel: string;
        existingValue: string | null;
        maxLen: number;
      }> = [
        {
          target: 'style_code',
          fieldKey: 'styleCode',
          fieldLabel: 'Style code',
          existingValue: project.style.styleCode,
          maxLen: 48,
        },
        {
          target: 'style_name',
          fieldKey: 'styleName',
          fieldLabel: 'Style name',
          existingValue: project.style.styleName,
          maxLen: 140,
        },
        {
          target: 'style_season',
          fieldKey: 'seasonOrCollection',
          fieldLabel: 'Season or collection',
          existingValue: project.style.seasonOrCollection || null,
          maxLen: 64,
        },
        {
          target: 'style_customer_reference',
          fieldKey: 'customerReference',
          fieldLabel: 'Customer reference',
          existingValue: project.style.customerReference || null,
          maxLen: 80,
        },
        {
          target: 'style_subcategory',
          fieldKey: 'productSubcategory',
          fieldLabel: 'Subcategory',
          existingValue: project.style.productSubcategory ?? null,
          maxLen: 100,
        },
        {
          target: 'style_summary',
          fieldKey: 'productSummary',
          fieldLabel: 'Product summary',
          existingValue: project.style.productSummary || null,
          maxLen: 1000,
        },
        {
          target: 'style_intended_use',
          fieldKey: 'intendedUse',
          fieldLabel: 'Intended use',
          existingValue: project.style.intendedUse ?? null,
          maxLen: 400,
        },
        {
          target: 'style_fit_description',
          fieldKey: 'fitDescription',
          fieldLabel: 'Fit description',
          existingValue: project.style.fitDescription ?? null,
          maxLen: 400,
        },
        {
          target: 'style_country_of_origin',
          fieldKey: 'countryOfOriginTarget',
          fieldLabel: 'Country of origin',
          existingValue: project.style.countryOfOriginTarget || null,
          maxLen: 64,
        },
        {
          target: 'style_technical_notes',
          fieldKey: 'technicalNotes',
          fieldLabel: 'Technical notes',
          existingValue: project.style.technicalNotes ?? null,
          maxLen: 1000,
        },
      ];

      for (const pair of stylePairs) {
        const cell = getMappedCell(pair.target);
        const raw = cell?.rawValue.trim() ?? '';
        if (!raw) continue;
        const val = raw.slice(0, pair.maxLen);
        fieldDiffs.push({
          fieldKey: pair.fieldKey,
          fieldLabel: pair.fieldLabel,
          existingValue: pair.existingValue,
          incomingRawValue: raw,
          incomingNormalizedValue: val,
          hasConflictWithExisting: Boolean(pair.existingValue && pair.existingValue !== val),
          invalidatesPriorVerification: false,
          provenance: makeProvenance(cell, val),
        });
      }

      const genderCell = getMappedCell('style_target_gender');
      const rawGender = genderCell?.rawValue.trim() ?? '';
      if (rawGender) {
        const normalizedGender = normalizeTargetGender(rawGender);
        if (!normalizedGender) {
          rowValidationErrors.push(
            `Target gender (${genderCell?.cellAddress}). Use Unisex, Mens, Womens, Youth, or One Size.`,
          );
        } else {
          fieldDiffs.push({
            fieldKey: 'targetGenderOrFit',
            fieldLabel: 'Target gender or fit',
            existingValue: project.style.targetGenderOrFit,
            incomingRawValue: rawGender,
            incomingNormalizedValue: normalizedGender,
            hasConflictWithExisting: project.style.targetGenderOrFit !== normalizedGender,
            invalidatesPriorVerification: false,
            provenance: makeProvenance(genderCell, normalizedGender),
          });
        }
      }

      if (fieldDiffs.length === 0 && rowValidationErrors.length === 0) {
        rowValidationErrors.push('Style details row has no mapped values to update.');
      }

      const incomingCode = getMappedCell('style_code')?.rawValue.trim() || project.style.styleCode;
      const incomingName = getMappedCell('style_name')?.rawValue.trim() || project.style.styleName;
      const recommendedAction: ImportRowActionDecision =
        rowValidationErrors.length > 0 ? 'reject_invalid' : 'update_existing';

      appendRecord({
        recordIndex: records.length,
        sourceRowIndex: row.rowIndex,
        sourceLocationLabel: `${sheet.sheetName} · Row ${row.rowIndex + 1}`,
        entityKeyCode: incomingCode,
        entityDisplayName: incomingName,
        targetDomain: 'project_metadata',
        existingEntityId: project.id,
        recommendedAction,
        userSelectedAction: recommendedAction,
        hasConflict: fieldDiffs.some((diff) => diff.hasConflictWithExisting),
        invalidatesVerifiedData: false,
        affectedDrawingAnnotationIds: [],
        affectedFormulaPomCodes: [],
        fieldDiffs,
        unmappedCells,
        validationErrors: rowValidationErrors,
        validationWarnings: rowValidationWarnings,
      });
    }
  }

  holdRepeatedImportRows(
    records,
    (record) => (measurementImport ? measurementCodeKey(record.entityKeyCode) : record.entityKeyCode.toUpperCase()),
    (record, row) =>
      `Code “${record.entityKeyCode}” is also used on row ${row}. Check the codes in the file before importing.`,
  );
  holdRepeatedImportRows(
    records,
    (record) =>
      record.existingEntityId || codesBySourceRow.has(record.sourceRowIndex)
        ? undefined
        : record.entityDisplayName.trim().toLowerCase(),
    (record, row) =>
      `“${record.entityDisplayName}” also appears without a code on row ${row}. Give each item its own code.`,
  );

  const summaryCounts = {
    totalCandidateRows: records.length,
    newEntitiesCount: records.filter((r) => r.userSelectedAction === 'add_new').length,
    updatedEntitiesCount: records.filter((r) => r.userSelectedAction === 'update_existing').length,
    unchangedOrSkippedCount: records.filter((r) => r.userSelectedAction === 'keep_existing_skip').length,
    conflictingEntitiesCount: records.filter((r) => r.hasConflict).length,
    verificationInvalidationsCount: records.filter((r) => r.invalidatesVerifiedData).length,
    rejectedRowsCount: records.filter((r) => r.userSelectedAction === 'reject_invalid').length,
    unmappedColumnsCount,
  };

  return ImportPreviewPlanSchema.parse({
    previewPlanId,
    importSessionId: parsedDoc.importSessionId,
    projectId: project.id,
    basedOnProjectRevision: project.revisionNumber,
    basedOnProjectUpdatedAt: project.updatedAt,
    sourceAssetId: parsedDoc.sourceAssetId,
    fileName: parsedDoc.fileName,
    fileSha256Hex: parsedDoc.sha256Hex,
    targetDomain: mappingConfig.targetDomain,
    generatedAt: nowIso,
    unitConfirmed,
    sourceMeasurementUnit: mappingConfig.sourceMeasurementUnit,
    targetProjectUnit,
    previouslyImportedSameFileCount: params.previouslyImportedSameFileCount ?? 0,
    summaryCounts,
    blockingErrors,
    warnings,
    records,
  });
}

// ============================================================================
// 11. TRANSACTIONAL COMMIT APPLIER (`applyImportPlanToProject`) (Prompt 07 §15)
// ============================================================================

function makeImportedTraceableNumber(
  value: number | null,
  actorId: string,
  nowIso: string,
  provenance: ImportFieldProvenance,
): TraceableNumber {
  return {
    value,
    origin: value === null ? 'missing' : 'reference_derived',
    verificationStatus: 'unverified',
    sourceNote: `Imported from "${provenance.fileName}" (${provenance.sourceCellOrRange ?? 'source'}) [Unverified Source-Derived]`,
    importProvenance: provenance,
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

function makeImportedTraceableString(
  value: string | null,
  actorId: string,
  nowIso: string,
  provenance: ImportFieldProvenance,
): TraceableString {
  return {
    value,
    origin: value === null ? 'missing' : 'reference_derived',
    verificationStatus: 'unverified',
    sourceNote: `Imported from "${provenance.fileName}" (${provenance.sourceCellOrRange ?? 'source'}) [Unverified Source-Derived]`,
    importProvenance: provenance,
    updatedAt: nowIso,
    updatedBy: actorId,
  };
}

function indexByFirstKey<T>(items: readonly T[] | undefined, getKey: (item: T) => string): Map<string, T> {
  const map = new Map<string, T>();
  if (!items) return map;
  for (const item of items) {
    const key = getKey(item);
    if (!map.has(key)) {
      map.set(key, item);
    }
  }
  return map;
}

export function applyImportPlanToProject(params: {
  actor: ActorIdentity;
  project: TechPackProject;
  parsedDoc: ParsedImportDocument;
  previewPlan: ImportPreviewPlan;
  commitRequest: ImportCommitRequest;
}): {
  updatedProject: TechPackProject;
  acceptedRecordsCount: number;
  rejectedRecordsCount: number;
  appliedChangesSummary: string[];
} {
  const { actor, project, parsedDoc, previewPlan, commitRequest } = params;

  if (!commitRequest.userConfirmedCommit) {
    throw new Error('Explicit user confirmation is required before committing an import plan.');
  }
  if (previewPlan.blockingErrors.length > 0) {
    throw new Error(`Cannot commit import plan with blocking errors: ${previewPlan.blockingErrors.join(' ')}`);
  }
  if (!previewPlan.unitConfirmed && previewPlan.targetDomain === 'measurements_pom') {
    throw new Error('Cannot commit measurement import without explicit source unit confirmation (cm, mm, or in).');
  }

  const cloned: TechPackProject = JSON.parse(JSON.stringify(project));
  return applyImportPlanToClonedProject({
    actor,
    cloned,
    parsedDoc,
    previewPlan,
    commitRequest,
  });
}

function applyImportPlanToClonedProject(params: {
  actor: ActorIdentity;
  cloned: TechPackProject;
  parsedDoc: ParsedImportDocument;
  previewPlan: ImportPreviewPlan;
  commitRequest: ImportCommitRequest;
}): {
  updatedProject: TechPackProject;
  acceptedRecordsCount: number;
  rejectedRecordsCount: number;
  appliedChangesSummary: string[];
} {
  const { actor, cloned, parsedDoc, previewPlan, commitRequest } = params;

  if (!commitRequest.userConfirmedCommit) {
    throw new Error('Explicit user confirmation is required before committing an import plan.');
  }
  if (previewPlan.blockingErrors.length > 0) {
    throw new Error(`Cannot commit import plan with blocking errors: ${previewPlan.blockingErrors.join(' ')}`);
  }
  if (!previewPlan.unitConfirmed && previewPlan.targetDomain === 'measurements_pom') {
    throw new Error('Cannot commit measurement import without explicit source unit confirmation (cm, mm, or in).');
  }

  const nowIso = new Date().toISOString();
  const appliedChangesSummary: string[] = [];
  let acceptedRecordsCount = 0;
  let rejectedRecordsCount = 0;
  const changedMeasurementCodes = new Set<string>();
  let extraSection = cloned.customSections.find((item) => item.id === IMPORTED_EXTRA_FIELDS_SECTION_ID);
  const savedExtraFields = new Map(extraSection?.fields.map((field) => [field.id, field]));

  // Handle SVG technical drawing import
  if (
    previewPlan.targetDomain === 'drawing_svg_or_reference' &&
    parsedDoc.detectedFormat === 'svg' &&
    parsedDoc.svgSummary
  ) {
    const parsedSvg = parseSvgForImport(parsedDoc.svgSummary.sanitizedSvg);
    const newDrawing: TechnicalDrawingDoc = {
      id: `drw_imp_${Date.now()}`,
      title: `Imported Flat — ${parsedDoc.fileName}`,
      viewType: 'front',
      engineAdapter: 'svg_native_v1',
      engineVersion: 'run-cad-2.0.0+vc-0.23.0',
      artboard: {
        width: Math.max(200, Math.min(4000, Math.round(parsedDoc.svgSummary.width || 1000))),
        height: Math.max(200, Math.min(4000, Math.round(parsedDoc.svgSummary.height || 620))),
        units: 'px',
        gridSize: 20,
        showGrid: true,
        snapToGrid: true,
        showCenterGuide: true,
        illustrativeDisclaimer:
          'Illustrative 2D Technical Flat — Visual canvas coordinates are not graded production patterns.',
      },
      layers: [
        {
          id: 'lyr_silhouette',
          name: 'Imported Vector Contours',
          role: 'silhouette_contour',
          visible: true,
          locked: false,
          opacity: 1,
          order: 0,
        },
        {
          id: 'lyr_seams',
          name: 'Imported Seams & Lines',
          role: 'seams_stitching',
          visible: true,
          locked: false,
          opacity: 1,
          order: 1,
        },
        {
          id: 'lyr_callouts',
          name: 'Imported Callouts & Text',
          role: 'callouts_dimensions',
          visible: true,
          locked: false,
          opacity: 1,
          order: 2,
        },
      ],
      vectorObjects: parsedSvg.extractedObjects,
      svgPayload: parsedDoc.svgSummary.sanitizedSvg,
      layersCount: 3,
      annotations: parsedSvg.extractedAnnotations,
      updatedAt: nowIso,
    };

    cloned.drawings.push(newDrawing);
    acceptedRecordsCount = 1;
    appliedChangesSummary.push(
      `Imported SVG technical drawing "${parsedDoc.fileName}" with ${parsedSvg.extractedObjects.length} editable vector objects and ${parsedSvg.extractedAnnotations.length} callout notes.`,
    );

    return {
      updatedProject: cloned,
      acceptedRecordsCount,
      rejectedRecordsCount: 0,
      appliedChangesSummary,
    };
  }

  const baseSizeCode =
    cloned.sizeSystem.sizes.find((s) => s.isBaseSize)?.code ?? cloned.sizeSystem.sizes[0]?.code ?? 'M';
  const priorSizeCodes = new Set(cloned.sizeSystem.sizes.map((size) => size.code));
  const sizeCodesSet = new Set(priorSizeCodes);
  const measurementCodes = groupMeasurementCodes(
    previewPlan.targetDomain === 'measurements_pom' ? cloned.pointsOfMeasure : [],
  );
  const addedMeasurementCodes = new Set<string>();

  const pomsById =
    previewPlan.targetDomain === 'measurements_pom'
      ? indexByFirstKey(cloned.pointsOfMeasure, (p) => p.id)
      : new Map<string, PointOfMeasure>();
  const materialsById =
    previewPlan.targetDomain === 'materials'
      ? indexByFirstKey(cloned.materials, (m) => m.id)
      : new Map<string, MaterialSpec>();
  const materialsByCode =
    previewPlan.targetDomain === 'bom'
      ? indexByFirstKey(cloned.materials, (m) => m.materialCode)
      : new Map<string, MaterialSpec>();
  const bomEntriesById =
    previewPlan.targetDomain === 'bom' ? indexByFirstKey(cloned.bomEntries, (b) => b.id) : new Map<string, BomEntry>();
  const constructionById =
    previewPlan.targetDomain === 'construction'
      ? indexByFirstKey(cloned.constructionSpecs, (op) => op.id)
      : new Map<string, ConstructionSpec>();
  const colorwaysById =
    previewPlan.targetDomain === 'colorways'
      ? indexByFirstKey(cloned.colorways, (c) => c.id)
      : new Map<string, ColorwayVariant>();
  const decorationsById =
    previewPlan.targetDomain === 'artwork_decoration'
      ? indexByFirstKey(cloned.decorationSpecs, (d) => d.id)
      : new Map<string, DecorationSpec>();
  const labelsById =
    previewPlan.targetDomain === 'labels_packaging'
      ? indexByFirstKey(cloned.labelPackagingSpecs, (l) => l.id)
      : new Map<string, LabelPackagingSpec>();
  const qualityById =
    previewPlan.targetDomain === 'quality'
      ? indexByFirstKey(cloned.qualityRequirements, (q) => q.id)
      : new Map<string, QualityTestRequirement>();

  for (const record of previewPlan.records) {
    const effectiveAction = commitRequest.rowActionOverrides[String(record.recordIndex)] ?? record.userSelectedAction;

    if (effectiveAction === 'keep_existing_skip') {
      continue;
    }
    if (effectiveAction === 'reject_invalid' || record.validationErrors.length > 0) {
      rejectedRecordsCount += 1;
      continue;
    }

    if (!canApplyImportRow(record, effectiveAction)) {
      throw new Error(`Choose an available action for row ${record.sourceRowIndex + 1}.`);
    }
    if (record.targetDomain === 'measurements_pom') {
      const key = measurementCodeKey(record.entityKeyCode);
      const matches = measurementCodes.get(key) ?? [];
      if (effectiveAction === 'add_new') {
        if (matches.length || addedMeasurementCodes.has(key)) {
          throw new Error(
            `Measurement code “${record.entityKeyCode}” is already in use. Review a new preview before importing.`,
          );
        }
        addedMeasurementCodes.add(key);
      } else if (effectiveAction === 'update_existing' && matches.length > 1) {
        throw new Error(
          `More than one measurement uses code “${record.entityKeyCode}”. Give those measurements different codes and review a new preview.`,
        );
      }
    }

    const extraDiffs = record.fieldDiffs.filter(
      (diff) => diff.customField && diff.incomingNormalizedValue !== diff.existingValue,
    );
    const isExtraOnly = effectiveAction === 'create_custom_field';
    const replacesCheckedValues = isExtraOnly
      ? extraDiffs.some((diff) => diff.invalidatesPriorVerification)
      : record.invalidatesVerifiedData;
    if (replacesCheckedValues && !commitRequest.userConfirmedVerificationInvalidation) {
      throw new Error(
        `Record "${record.entityKeyCode}" overwrites previously verified manufacturing data. You must explicitly confirm verification invalidation before committing.`,
      );
    }

    if (extraDiffs.length > 0) {
      if (!extraSection) {
        extraSection = {
          id: IMPORTED_EXTRA_FIELDS_SECTION_ID,
          title: 'Imported supplier notes',
          sortOrder: cloned.customSections.length,
          fields: [],
        };
        cloned.customSections.push(extraSection);
      }

      for (const diff of extraDiffs) {
        const field = diff.customField;
        if (!field || typeof diff.incomingNormalizedValue !== 'string') continue;
        const importedValue = makeImportedTraceableString(
          diff.incomingNormalizedValue,
          actor.userId,
          nowIso,
          diff.provenance,
        );
        const existing = savedExtraFields.get(field.id);
        if (existing) {
          const invalidated = updateTraceableStringWithInvalidation(
            existing.value,
            diff.incomingNormalizedValue,
            actor.userId,
            nowIso,
          );
          existing.value = { ...invalidated, ...importedValue };
        } else {
          const added = {
            id: field.id,
            key: field.id,
            label: field.label,
            groupName: parsedDoc.fileName.slice(0, 80),
            fieldType: 'text' as const,
            value: importedValue,
            required: false,
          };
          extraSection.fields.push(added);
          savedExtraFields.set(added.id, added);
        }
      }
      appliedChangesSummary.push(`Saved extra fields for ${record.entityKeyCode}.`);
    }
    if (isExtraOnly) {
      acceptedRecordsCount += 1;
      continue;
    }

    const diffByKey = indexByFirstKey(record.fieldDiffs, (diff) => diff.fieldKey);
    const getDiff = (key: string) => diffByKey.get(key);

    if (previewPlan.targetDomain === 'measurements_pom') {
      const nameDiff = getDiff('name');
      const methodDiff = getDiff('measurementMethod');
      const tolMinusDiff = getDiff('toleranceMinus');
      const tolPlusDiff = getDiff('tolerancePlus');
      const baseDiff = getDiff('baseSizeValue');
      const notesDiff = getDiff('notes');
      const sizeDiffs = record.fieldDiffs.filter((d) => d.fieldKey.startsWith('size:'));

      // Ensure any new size codes from the imported sheet exist in cloned.sizeSystem.sizes
      for (const sd of sizeDiffs) {
        const szCode = sd.fieldKey.replace(/^size:/, '');
        if (!sizeCodesSet.has(szCode)) {
          cloned.sizeSystem.sizes.push({
            id: `sz_imp_${szCode.toLowerCase()}`,
            code: szCode,
            label: szCode,
            sortOrder: cloned.sizeSystem.sizes.length,
            isBaseSize: cloned.sizeSystem.sizes.length === 0,
            applicable: true,
          });
          sizeCodesSet.add(szCode);
        }
      }

      const existingPom = record.existingEntityId ? pomsById.get(record.existingEntityId) : undefined;
      const measurementUnit = record.measurementUnit ?? previewPlan.targetProjectUnit;
      if (
        (existingPom && effectiveAction === 'update_existing' && existingPom.unit !== measurementUnit) ||
        record.fieldDiffs.some((diff) => diff.provenance.targetUnit && diff.provenance.targetUnit !== measurementUnit)
      ) {
        throw new Error(
          'The measurement units changed since this preview. Review a new preview before applying these rows.',
        );
      }

      if (existingPom && effectiveAction === 'update_existing') {
        if (nameDiff && typeof nameDiff.incomingNormalizedValue === 'string') {
          existingPom.name = nameDiff.incomingNormalizedValue;
        }
        if (methodDiff && typeof methodDiff.incomingNormalizedValue === 'string') {
          existingPom.measurementMethod = methodDiff.incomingNormalizedValue;
        }
        if (notesDiff && typeof notesDiff.incomingNormalizedValue === 'string') {
          existingPom.notes = notesDiff.incomingNormalizedValue;
        }
        if (tolMinusDiff && typeof tolMinusDiff.incomingNormalizedValue === 'number') {
          const invalidated = updateTraceableNumberWithInvalidation(
            existingPom.toleranceMinus,
            tolMinusDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
          );
          existingPom.toleranceMinus = {
            ...invalidated,
            origin: 'reference_derived',
            importProvenance: tolMinusDiff.provenance,
          };
        }
        if (tolPlusDiff && typeof tolPlusDiff.incomingNormalizedValue === 'number') {
          const invalidated = updateTraceableNumberWithInvalidation(
            existingPom.tolerancePlus,
            tolPlusDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
          );
          existingPom.tolerancePlus = {
            ...invalidated,
            origin: 'reference_derived',
            importProvenance: tolPlusDiff.provenance,
          };
        }
        if (baseDiff && typeof baseDiff.incomingNormalizedValue === 'number') {
          const invalidated = updateTraceableNumberWithInvalidation(
            existingPom.baseSizeValue,
            baseDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
          );
          existingPom.baseSizeValue = {
            ...invalidated,
            origin: 'reference_derived',
            importProvenance: baseDiff.provenance,
          };
        }
        for (const sd of sizeDiffs) {
          const szCode = sd.fieldKey.replace(/^size:/, '');
          if (typeof sd.incomingNormalizedValue === 'number') {
            const exCell = existingPom.gradedValues[szCode];
            if (exCell) {
              const invalidated = updateTraceableNumberWithInvalidation(
                exCell,
                sd.incomingNormalizedValue,
                actor.userId,
                nowIso,
              );
              existingPom.gradedValues[szCode] = {
                ...invalidated,
                origin: 'reference_derived',
                importProvenance: sd.provenance,
              };
            } else {
              existingPom.gradedValues[szCode] = makeImportedTraceableNumber(
                sd.incomingNormalizedValue,
                actor.userId,
                nowIso,
                sd.provenance,
              );
            }
            if (
              szCode !== baseSizeCode &&
              existingPom.gradingMethod !== 'manual' &&
              existingPom.gradingMethod !== 'not_applicable'
            ) {
              existingPom.manualSizeOverrides = { ...existingPom.manualSizeOverrides, [szCode]: true };
            }
          }
        }
        if (
          record.fieldDiffs.some(
            (diff) =>
              isMeasurementNumberDiff(diff) &&
              typeof diff.incomingNormalizedValue === 'number' &&
              diff.incomingNormalizedValue !== diff.existingValue,
          )
        ) {
          changedMeasurementCodes.add(existingPom.pomCode);
        }
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Updated POM "${existingPom.pomCode} — ${existingPom.name}"`);
      } else {
        // Add new POM
        const defaultProv: ImportFieldProvenance = record.fieldDiffs[0]?.provenance ?? {
          sourceAssetId: parsedDoc.sourceAssetId,
          fileName: parsedDoc.fileName,
          mimeFormat: parsedDoc.mimeType,
          fileSha256Hex: parsedDoc.sha256Hex,
          importedBy: actor.userId,
          importedAt: nowIso,
          importOperationId: previewPlan.previewPlanId,
          originalExtractedValue: record.entityKeyCode,
          normalizedValue: record.entityKeyCode,
          userVerificationDecision: 'user_confirmed_mapping',
        };

        const gradedValues: Record<string, TraceableNumber> = {};
        for (const sz of cloned.sizeSystem.sizes) {
          gradedValues[sz.code] = createMissingTraceableNumber(actor.userId, nowIso);
        }

        for (const sd of sizeDiffs) {
          const szCode = sd.fieldKey.replace(/^size:/, '');
          if (typeof sd.incomingNormalizedValue === 'number') {
            gradedValues[szCode] = makeImportedTraceableNumber(
              sd.incomingNormalizedValue,
              actor.userId,
              nowIso,
              sd.provenance,
            );
          }
        }

        const baseValNum =
          typeof baseDiff?.incomingNormalizedValue === 'number'
            ? baseDiff.incomingNormalizedValue
            : (gradedValues[baseSizeCode]?.value ?? null);

        const baseTraceable =
          baseValNum !== null
            ? makeImportedTraceableNumber(baseValNum, actor.userId, nowIso, baseDiff?.provenance ?? defaultProv)
            : createMissingTraceableNumber(actor.userId, nowIso);

        if (gradedValues[baseSizeCode]?.value === null && baseValNum !== null) {
          gradedValues[baseSizeCode] = baseTraceable;
        }

        const newPom: PointOfMeasure = {
          id: `pom_imp_${Date.now()}_${record.recordIndex}`,
          pomCode: record.entityKeyCode,
          name: record.entityDisplayName,
          measurementMethod:
            typeof methodDiff?.incomingNormalizedValue === 'string' ? methodDiff.incomingNormalizedValue : '',
          dimensionType: 'finished_garment',
          unit: measurementUnit,
          toleranceMinus:
            typeof tolMinusDiff?.incomingNormalizedValue === 'number'
              ? makeImportedTraceableNumber(
                  tolMinusDiff.incomingNormalizedValue,
                  actor.userId,
                  nowIso,
                  tolMinusDiff.provenance,
                )
              : createMissingTraceableNumber(actor.userId, nowIso),
          tolerancePlus:
            typeof tolPlusDiff?.incomingNormalizedValue === 'number'
              ? makeImportedTraceableNumber(
                  tolPlusDiff.incomingNormalizedValue,
                  actor.userId,
                  nowIso,
                  tolPlusDiff.provenance,
                )
              : createMissingTraceableNumber(actor.userId, nowIso),
          gradingMethod: 'manual',
          stepIncrement: null,
          baseSizeValue: baseTraceable,
          gradedValues,
          linkedDrawingAnnotationIds: [],
          notes:
            typeof notesDiff?.incomingNormalizedValue === 'string'
              ? notesDiff.incomingNormalizedValue
              : `Imported from ${parsedDoc.fileName} (${record.sourceLocationLabel})`,
        };

        cloned.pointsOfMeasure.push(newPom);
        if (!pomsById.has(newPom.id)) pomsById.set(newPom.id, newPom);
        changedMeasurementCodes.add(newPom.pomCode);
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Added POM "${newPom.pomCode} — ${newPom.name}"`);
      }
      continue;
    }

    if (previewPlan.targetDomain === 'materials') {
      cloned.materials = cloned.materials ?? [];
      const gsmDiff = getDiff('weightGsm');
      const widthDiff = getDiff('cuttableWidthCm');
      const compDiff = getDiff('fiberComposition');
      if (compDiff && !compDiff.compositionFibers) {
        throw new Error(
          'This fabric blend was previewed with an older reader. Generate a new import preview before saving.',
        );
      }
      const suppDiff = getDiff('supplierName');
      const type = MaterialTypeSchema.safeParse(getDiff('materialType')?.incomingNormalizedValue);
      const materialType = type.success ? type.data : 'other';
      const knitOrWoven =
        materialType === 'knit_fabric'
          ? 'knit'
          : materialType === 'woven_fabric'
            ? 'woven'
            : materialType === 'nonwoven_interlining'
              ? 'nonwoven'
              : 'not_applicable';

      const existingMat = record.existingEntityId ? materialsById.get(record.existingEntityId) : undefined;

      if (existingMat && effectiveAction === 'update_existing') {
        existingMat.materialName = record.entityDisplayName;
        if (type.success) {
          existingMat.materialType = materialType;
          existingMat.knitOrWoven = knitOrWoven;
        }
        if (
          gsmDiff &&
          typeof gsmDiff.incomingNormalizedValue === 'number' &&
          (gsmDiff.hasConflictWithExisting || existingMat.weightSpec.verificationStatus === 'unverified')
        ) {
          existingMat.weightSpec = makeImportedTraceableNumber(
            gsmDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            gsmDiff.provenance,
          );
        }
        if (
          widthDiff &&
          typeof widthDiff.incomingNormalizedValue === 'number' &&
          (widthDiff.hasConflictWithExisting || existingMat.usableWidth.verificationStatus === 'unverified')
        ) {
          existingMat.usableWidth = makeImportedTraceableNumber(
            widthDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            widthDiff.provenance,
          );
        }
        if (
          compDiff?.compositionFibers &&
          typeof compDiff.incomingNormalizedValue === 'string' &&
          compDiff.hasConflictWithExisting
        ) {
          existingMat.compositionFibers = compDiff.compositionFibers;
          existingMat.compositionMarkedComplete = false;
          existingMat.verificationStatus = 'unverified';
          existingMat.compositionSummary = makeImportedTraceableString(
            compDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            compDiff.provenance,
          );
        }
        if (suppDiff && typeof suppDiff.incomingNormalizedValue === 'string') {
          existingMat.supplierRef = suppDiff.incomingNormalizedValue;
        }
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Updated Material "${existingMat.materialCode} — ${existingMat.materialName}"`);
      } else {
        const newMat: MaterialSpec = {
          id: `mat_imp_${Date.now()}_${record.recordIndex}`,
          materialCode: record.entityKeyCode,
          materialName: record.entityDisplayName,
          materialType,
          knitOrWoven,
          structureDescription: '',
          compositionFibers: compDiff?.compositionFibers ?? [],
          compositionSummary:
            compDiff && typeof compDiff.incomingNormalizedValue === 'string'
              ? makeImportedTraceableString(compDiff.incomingNormalizedValue, actor.userId, nowIso, compDiff.provenance)
              : createUserTraceableString(null, actor.userId, nowIso),
          weightSpec:
            gsmDiff && typeof gsmDiff.incomingNormalizedValue === 'number'
              ? makeImportedTraceableNumber(gsmDiff.incomingNormalizedValue, actor.userId, nowIso, gsmDiff.provenance)
              : createMissingTraceableNumber(actor.userId, nowIso),
          weightUnit: 'gsm',
          fullWidth: createMissingTraceableNumber(actor.userId, nowIso),
          usableWidth:
            widthDiff && typeof widthDiff.incomingNormalizedValue === 'number'
              ? makeImportedTraceableNumber(
                  widthDiff.incomingNormalizedValue,
                  actor.userId,
                  nowIso,
                  widthDiff.provenance,
                )
              : createMissingTraceableNumber(actor.userId, nowIso),
          widthUnit: 'cm',
          colorOrShadeNote: '',
          finishTreatment: '',
          coatingOrLamination: '',
          stretchProperties: '',
          shrinkageRequirement: createUserTraceableString(null, actor.userId, nowIso),
          performanceProperties: '',
          placementUsage: '',
          supplierRef:
            suppDiff && typeof suppDiff.incomingNormalizedValue === 'string' ? suppDiff.incomingNormalizedValue : '',
          supplierMaterialCode: '',
          approvedAlternatives: [],
          testingRequirements: '',
          supportingAssetIds: [],
          verificationStatus: 'unverified',
          notes: `Imported from ${parsedDoc.fileName} (${record.sourceLocationLabel})`,
        };
        cloned.materials.push(newMat);
        if (!materialsById.has(newMat.id)) materialsById.set(newMat.id, newMat);
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Added Material "${newMat.materialCode} — ${newMat.materialName}"`);
      }
      continue;
    }

    if (previewPlan.targetDomain === 'bom') {
      const placeDiff = getDiff('placement');
      const category = BomComponentCategorySchema.safeParse(getDiff('componentCategory')?.incomingNormalizedValue);
      const incomingMaterialCode = getDiff('materialCode')?.incomingNormalizedValue;
      const material = typeof incomingMaterialCode === 'string' ? materialsByCode.get(incomingMaterialCode) : undefined;
      const qtyDiff = getDiff('consumptionPerUnit');
      const wasteDiff = getDiff('wastagePct');
      const suppDiff = getDiff('supplier');
      const notesDiff = getDiff('notes');
      const unit = BomConsumptionUnitSchema.safeParse(getDiff('unit')?.incomingNormalizedValue);

      const existingBom = record.existingEntityId ? bomEntriesById.get(record.existingEntityId) : undefined;

      if (existingBom && effectiveAction === 'update_existing') {
        existingBom.componentName = record.entityDisplayName;
        if (
          [getDiff('componentCategory'), getDiff('materialCode'), qtyDiff, getDiff('unit'), wasteDiff].some(
            (diff) => diff?.invalidatesPriorVerification,
          )
        ) {
          existingBom.verificationStatus = 'unverified';
        }
        if (category.success) existingBom.componentCategory = category.data;
        if (material) {
          existingBom.materialId = material.id;
          existingBom.materialCode = material.materialCode;
        }
        if (placeDiff && typeof placeDiff.incomingNormalizedValue === 'string') {
          existingBom.placement = placeDiff.incomingNormalizedValue;
        }
        if (
          qtyDiff &&
          typeof qtyDiff.incomingNormalizedValue === 'number' &&
          (qtyDiff.hasConflictWithExisting || existingBom.consumptionPerUnit.verificationStatus === 'unverified')
        ) {
          existingBom.consumptionPerUnit = makeImportedTraceableNumber(
            qtyDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            qtyDiff.provenance,
          );
        }
        if (unit.success) existingBom.consumptionUnit = unit.data;
        if (
          wasteDiff &&
          typeof wasteDiff.incomingNormalizedValue === 'number' &&
          (wasteDiff.hasConflictWithExisting ||
            !existingBom.wasteAllowancePct ||
            existingBom.wasteAllowancePct.verificationStatus === 'unverified')
        ) {
          existingBom.wasteAllowancePct = makeImportedTraceableNumber(
            wasteDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            wasteDiff.provenance,
          );
        }
        if (notesDiff && typeof notesDiff.incomingNormalizedValue === 'string') {
          existingBom.notes = notesDiff.incomingNormalizedValue;
        }
        if (suppDiff && typeof suppDiff.incomingNormalizedValue === 'string') {
          existingBom.supplierRef = suppDiff.incomingNormalizedValue;
        }
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Updated BOM item "${existingBom.componentName}"`);
      } else {
        const newBom: BomEntry = {
          id: `bom_imp_${Date.now()}_${record.recordIndex}`,
          partCode: record.entityKeyCode,
          componentCategory: category.success ? category.data : 'custom_component',
          componentName: record.entityDisplayName,
          placement:
            placeDiff && typeof placeDiff.incomingNormalizedValue === 'string'
              ? placeDiff.incomingNormalizedValue
              : 'See Tech Pack Placement',
          composition: createUserTraceableString(null, actor.userId, nowIso),
          constructionType: '',
          weightSpec: createUserTraceableString(null, actor.userId, nowIso),
          widthSpec: createUserTraceableString(null, actor.userId, nowIso),
          finishAndPerformance: '',
          supplierRef:
            suppDiff && typeof suppDiff.incomingNormalizedValue === 'string' ? suppDiff.incomingNormalizedValue : '',
          materialId: material?.id,
          materialCode: material?.materialCode ?? '',
          consumptionPerUnit:
            qtyDiff && typeof qtyDiff.incomingNormalizedValue === 'number'
              ? makeImportedTraceableNumber(qtyDiff.incomingNormalizedValue, actor.userId, nowIso, qtyDiff.provenance)
              : createMissingTraceableNumber(actor.userId, nowIso),
          wasteAllowancePct:
            wasteDiff && typeof wasteDiff.incomingNormalizedValue === 'number'
              ? makeImportedTraceableNumber(
                  wasteDiff.incomingNormalizedValue,
                  actor.userId,
                  nowIso,
                  wasteDiff.provenance,
                )
              : createMissingTraceableNumber(actor.userId, nowIso),
          consumptionUnit: unit.success ? unit.data : 'pcs',
          colorwayMappings: {},
          notes:
            notesDiff && typeof notesDiff.incomingNormalizedValue === 'string'
              ? notesDiff.incomingNormalizedValue
              : `Imported from ${parsedDoc.fileName}`,
        };
        cloned.bomEntries.push(newBom);
        if (!bomEntriesById.has(newBom.id)) bomEntriesById.set(newBom.id, newBom);
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Added BOM item "${newBom.partCode} — ${newBom.componentName}"`);
      }
      continue;
    }

    if (previewPlan.targetDomain === 'construction') {
      const existingOp =
        effectiveAction === 'update_existing' && record.existingEntityId
          ? constructionById.get(record.existingEntityId)
          : undefined;
      const operation: ConstructionSpec = existingOp ?? {
        id: `con_imp_${Date.now()}_${record.recordIndex}`,
        operationCode: record.entityKeyCode,
        areaOrSeam: record.entityDisplayName,
        stitchTypeIsoCode: '',
        seamType: '',
        seamAllowance: createMissingTraceableString(actor.userId, nowIso),
        stitchesPerInchOrCm: createMissingTraceableString(actor.userId, nowIso),
        edgeFinish: '',
        reinforcementDetail: '',
        workmanshipNote: '',
        standardReferenceNote: '',
      };

      for (const field of Object.keys(CONSTRUCTION_TEXT_LIMITS) as (keyof typeof CONSTRUCTION_TEXT_LIMITS)[]) {
        const value = getDiff(field)?.incomingNormalizedValue;
        if (typeof value !== 'string' || operation[field] === value) continue;
        operation[field] = value;
        if (field === 'stitchTypeIsoCode' && existingOp) operation.iso4915Verified = false;
        if (field === 'seamType' && existingOp) operation.iso4916Verified = false;
      }
      const allowance = getDiff('seamAllowanceMm');
      if (
        typeof allowance?.incomingNormalizedValue === 'number' &&
        (allowance.hasConflictWithExisting || operation.seamAllowance.verificationStatus === 'unverified')
      ) {
        operation.seamAllowance = makeImportedTraceableString(
          `${allowance.incomingNormalizedValue} mm`,
          actor.userId,
          nowIso,
          allowance.provenance,
        );
      }
      const density = getDiff('stitchDensity');
      if (
        typeof density?.incomingNormalizedValue === 'string' &&
        (density.hasConflictWithExisting || operation.stitchesPerInchOrCm.verificationStatus === 'unverified')
      ) {
        operation.stitchesPerInchOrCm = makeImportedTraceableString(
          density.incomingNormalizedValue,
          actor.userId,
          nowIso,
          density.provenance,
        );
      }
      if (existingOp && record.invalidatesVerifiedData) operation.verificationStatus = 'unverified';
      if (!existingOp) {
        cloned.constructionSpecs.push(operation);
        if (!constructionById.has(operation.id)) constructionById.set(operation.id, operation);
      }
      acceptedRecordsCount += 1;
      appliedChangesSummary.push(
        `${existingOp ? 'Updated' : 'Added'} sewing operation "${operation.operationCode} — ${operation.areaOrSeam}"`,
      );
      continue;
    }

    if (previewPlan.targetDomain === 'colorways') {
      const pantoneDiff = getDiff('pantoneRef');
      const hexDiff = getDiff('hexApproximation');
      const pickedStatus = ColorwayStatusSchema.safeParse(getDiff('colorwayStatus')?.incomingNormalizedValue);

      const existingCw = record.existingEntityId ? colorwaysById.get(record.existingEntityId) : undefined;

      if (existingCw && effectiveAction === 'update_existing') {
        existingCw.name = record.entityDisplayName;
        if (pantoneDiff && typeof pantoneDiff.incomingNormalizedValue === 'string') {
          const reference = makeImportedTraceableString(
            pantoneDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            pantoneDiff.provenance,
          );
          Object.assign(existingCw, updateColorwayReference(existingCw, reference));
        }
        if (hexDiff && typeof hexDiff.incomingNormalizedValue === 'string') {
          existingCw.hexPreview = hexDiff.incomingNormalizedValue;
        }
        if (pickedStatus.success) existingCw.status = pickedStatus.data;
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Updated Colorway "${existingCw.code} — ${existingCw.name}"`);
      } else {
        const newCw: ColorwayVariant = {
          id: `cw_imp_${Date.now()}_${record.recordIndex}`,
          code: record.entityKeyCode,
          name: record.entityDisplayName,
          pantoneOrColorRef: createMissingTraceableString(actor.userId, nowIso),
          hexPreview:
            hexDiff && typeof hexDiff.incomingNormalizedValue === 'string' ? hexDiff.incomingNormalizedValue : null,
          status: pickedStatus.success ? pickedStatus.data : 'planned',
          notes: `Imported from ${parsedDoc.fileName}`,
        };
        const reference =
          pantoneDiff && typeof pantoneDiff.incomingNormalizedValue === 'string'
            ? makeImportedTraceableString(
                pantoneDiff.incomingNormalizedValue,
                actor.userId,
                nowIso,
                pantoneDiff.provenance,
              )
            : newCw.pantoneOrColorRef;
        const createdCw = updateColorwayReference(newCw, reference);
        cloned.colorways.push(createdCw);
        if (!colorwaysById.has(createdCw.id)) colorwaysById.set(createdCw.id, createdCw);
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Added Colorway "${newCw.code} — ${newCw.name}"`);
      }
      continue;
    }

    if (previewPlan.targetDomain === 'artwork_decoration') {
      const methodDiff = getDiff('method');
      const customMethodDiff = getDiff('customMethodLabel');
      const placementDiff = getDiff('placement');
      const dimensionsDiff = getDiff('dimensionsSpec');
      const colorsDiff = getDiff('colorwayNote');
      const notesDiff = getDiff('productionNotes');

      const existingArt = record.existingEntityId ? decorationsById.get(record.existingEntityId) : undefined;

      const parsedMethod = DecorationMethodSchema.safeParse(methodDiff?.incomingNormalizedValue);
      const nextColorsStr =
        typeof colorsDiff?.incomingNormalizedValue === 'string' ? colorsDiff.incomingNormalizedValue : undefined;
      const splitColors = nextColorsStr
        ? nextColorsStr
            .split(/[,;/]+/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 12)
        : undefined;

      if (existingArt && effectiveAction === 'update_existing') {
        existingArt.name = record.entityDisplayName.slice(0, 120);
        if (parsedMethod.success) existingArt.method = parsedMethod.data;
        if (typeof customMethodDiff?.incomingNormalizedValue === 'string') {
          existingArt.customMethodLabel = customMethodDiff.incomingNormalizedValue;
        }
        if (typeof placementDiff?.incomingNormalizedValue === 'string') {
          existingArt.placement = placementDiff.incomingNormalizedValue;
        }
        if (dimensionsDiff && typeof dimensionsDiff.incomingNormalizedValue === 'string') {
          existingArt.dimensionsSpec = makeImportedTraceableString(
            dimensionsDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            dimensionsDiff.provenance,
          );
        }
        if (nextColorsStr !== undefined) {
          existingArt.colorwayNote = nextColorsStr;
          if (splitColors?.length) existingArt.artworkColors = splitColors;
        }
        if (typeof notesDiff?.incomingNormalizedValue === 'string') {
          existingArt.productionNotes = notesDiff.incomingNormalizedValue;
        }
        existingArt.verificationStatus = 'unverified';
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Updated Artwork "${existingArt.code} — ${existingArt.name}"`);
      } else {
        const newArt: DecorationSpec = {
          id: `art_imp_${Date.now()}_${record.recordIndex}`,
          code: record.entityKeyCode.slice(0, 32),
          name: record.entityDisplayName.slice(0, 120),
          method: parsedMethod.success ? parsedMethod.data : 'screen_print',
          customMethodLabel:
            typeof customMethodDiff?.incomingNormalizedValue === 'string'
              ? customMethodDiff.incomingNormalizedValue
              : undefined,
          placement:
            typeof placementDiff?.incomingNormalizedValue === 'string' ? placementDiff.incomingNormalizedValue : '',
          dimensionsSpec:
            dimensionsDiff && typeof dimensionsDiff.incomingNormalizedValue === 'string'
              ? makeImportedTraceableString(
                  dimensionsDiff.incomingNormalizedValue,
                  actor.userId,
                  nowIso,
                  dimensionsDiff.provenance,
                )
              : createMissingTraceableString(actor.userId, nowIso),
          artworkColors: splitColors?.length ? splitColors : undefined,
          colorwayNote: nextColorsStr ?? '',
          productionNotes:
            typeof notesDiff?.incomingNormalizedValue === 'string'
              ? notesDiff.incomingNormalizedValue
              : `Imported from ${parsedDoc.fileName}`,
          verificationStatus: 'unverified',
        };
        cloned.decorationSpecs.push(newArt);
        if (!decorationsById.has(newArt.id)) decorationsById.set(newArt.id, newArt);
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Added Artwork "${newArt.code} — ${newArt.name}"`);
      }
      continue;
    }

    if (previewPlan.targetDomain === 'labels_packaging') {
      const typeDiff = getDiff('type');
      const customTypeDiff = getDiff('customLabelTypeLabel');
      const materialDiff = getDiff('labelMaterial');
      const placementDiff = getDiff('placement');
      const attachmentDiff = getDiff('attachmentMethod');
      const careDiff = getDiff('careOrContentText');
      const originDiff = getDiff('countryOfOriginText');
      const dimensionsDiff = getDiff('dimensionsSpec');
      const notesDiff = getDiff('notes');

      const existingLabel = record.existingEntityId ? labelsById.get(record.existingEntityId) : undefined;
      const parsedType = LabelPackagingSpecSchema.shape.type.safeParse(typeDiff?.incomingNormalizedValue);

      if (existingLabel && effectiveAction === 'update_existing') {
        if (parsedType.success) existingLabel.type = parsedType.data;
        if (typeof customTypeDiff?.incomingNormalizedValue === 'string') {
          existingLabel.customLabelTypeLabel = customTypeDiff.incomingNormalizedValue;
        }
        if (typeof materialDiff?.incomingNormalizedValue === 'string') {
          existingLabel.labelMaterial = materialDiff.incomingNormalizedValue;
        }
        if (typeof placementDiff?.incomingNormalizedValue === 'string') {
          existingLabel.placement = placementDiff.incomingNormalizedValue;
        }
        if (typeof attachmentDiff?.incomingNormalizedValue === 'string') {
          existingLabel.attachmentMethod = attachmentDiff.incomingNormalizedValue;
        }
        if (typeof careDiff?.incomingNormalizedValue === 'string') {
          existingLabel.careOrContentText = careDiff.incomingNormalizedValue;
        }
        if (typeof originDiff?.incomingNormalizedValue === 'string') {
          existingLabel.countryOfOriginText = originDiff.incomingNormalizedValue;
        }
        if (dimensionsDiff && typeof dimensionsDiff.incomingNormalizedValue === 'string') {
          existingLabel.dimensionsSpec = makeImportedTraceableString(
            dimensionsDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            dimensionsDiff.provenance,
          );
        }
        if (typeof notesDiff?.incomingNormalizedValue === 'string') {
          existingLabel.notes = notesDiff.incomingNormalizedValue;
        }
        existingLabel.verificationStatus = 'unverified';
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Updated Label/Packaging "${existingLabel.type}"`);
      } else {
        const newLabel: LabelPackagingSpec = {
          id: `lbl_imp_${Date.now()}_${record.recordIndex}`,
          type: parsedType.success ? parsedType.data : 'custom_label',
          customLabelTypeLabel:
            typeof customTypeDiff?.incomingNormalizedValue === 'string'
              ? customTypeDiff.incomingNormalizedValue
              : undefined,
          labelMaterial:
            typeof materialDiff?.incomingNormalizedValue === 'string'
              ? materialDiff.incomingNormalizedValue
              : undefined,
          placement:
            typeof placementDiff?.incomingNormalizedValue === 'string' ? placementDiff.incomingNormalizedValue : '',
          attachmentMethod:
            typeof attachmentDiff?.incomingNormalizedValue === 'string' ? attachmentDiff.incomingNormalizedValue : '',
          careOrContentText:
            typeof careDiff?.incomingNormalizedValue === 'string' ? careDiff.incomingNormalizedValue : '',
          countryOfOriginText:
            typeof originDiff?.incomingNormalizedValue === 'string' ? originDiff.incomingNormalizedValue : undefined,
          dimensionsSpec:
            dimensionsDiff && typeof dimensionsDiff.incomingNormalizedValue === 'string'
              ? makeImportedTraceableString(
                  dimensionsDiff.incomingNormalizedValue,
                  actor.userId,
                  nowIso,
                  dimensionsDiff.provenance,
                )
              : createMissingTraceableString(actor.userId, nowIso),
          verificationStatus: 'unverified',
          notes:
            typeof notesDiff?.incomingNormalizedValue === 'string'
              ? notesDiff.incomingNormalizedValue
              : `Imported from ${parsedDoc.fileName}`,
        };
        cloned.labelPackagingSpecs.push(newLabel);
        if (!labelsById.has(newLabel.id)) labelsById.set(newLabel.id, newLabel);
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Added Label/Packaging "${newLabel.type}"`);
      }
      continue;
    }

    if (previewPlan.targetDomain === 'quality') {
      const categoryDiff = getDiff('category');
      const specDiff = getDiff('requiredSpecification');
      const testDiff = getDiff('plannedTest');
      const methodDiff = getDiff('testMethodStandard');
      const criteriaDiff = getDiff('acceptanceCriteria');
      const resultDiff = getDiff('actualResult');
      const notesDiff = getDiff('notes');

      if (!cloned.qualityRequirements) {
        cloned.qualityRequirements = [];
      }
      const existingQc = record.existingEntityId ? qualityById.get(record.existingEntityId) : undefined;
      const parsedCategory = QualityRequirementCategorySchema.safeParse(categoryDiff?.incomingNormalizedValue);

      if (existingQc && effectiveAction === 'update_existing') {
        if (parsedCategory.success) existingQc.category = parsedCategory.data;
        if (typeof specDiff?.incomingNormalizedValue === 'string') {
          existingQc.requiredSpecification = specDiff.incomingNormalizedValue;
        }
        if (typeof testDiff?.incomingNormalizedValue === 'string') {
          existingQc.plannedTest = testDiff.incomingNormalizedValue;
        }
        if (typeof methodDiff?.incomingNormalizedValue === 'string') {
          existingQc.testMethodStandard = methodDiff.incomingNormalizedValue;
        }
        if (criteriaDiff && typeof criteriaDiff.incomingNormalizedValue === 'string') {
          existingQc.acceptanceCriteria = makeImportedTraceableString(
            criteriaDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            criteriaDiff.provenance,
          );
        }
        if (resultDiff && typeof resultDiff.incomingNormalizedValue === 'string') {
          existingQc.actualResult = makeImportedTraceableString(
            resultDiff.incomingNormalizedValue,
            actor.userId,
            nowIso,
            resultDiff.provenance,
          );
        }
        if (typeof notesDiff?.incomingNormalizedValue === 'string') {
          existingQc.notes = notesDiff.incomingNormalizedValue;
        }
        existingQc.reviewDecision = 'pending';
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Updated Quality check "${existingQc.code}"`);
      } else {
        const newQc: QualityTestRequirement = {
          id: `qc_imp_${Date.now()}_${record.recordIndex}`,
          code: record.entityKeyCode.slice(0, 32),
          category: parsedCategory.success ? parsedCategory.data : 'visual_workmanship',
          requiredSpecification:
            typeof specDiff?.incomingNormalizedValue === 'string'
              ? specDiff.incomingNormalizedValue
              : record.entityDisplayName.slice(0, 300),
          plannedTest: typeof testDiff?.incomingNormalizedValue === 'string' ? testDiff.incomingNormalizedValue : '',
          testMethodStandard:
            typeof methodDiff?.incomingNormalizedValue === 'string' ? methodDiff.incomingNormalizedValue : '',
          standardApplicabilityJustification: '',
          acceptanceCriteria:
            criteriaDiff && typeof criteriaDiff.incomingNormalizedValue === 'string'
              ? makeImportedTraceableString(
                  criteriaDiff.incomingNormalizedValue,
                  actor.userId,
                  nowIso,
                  criteriaDiff.provenance,
                )
              : createMissingTraceableString(actor.userId, nowIso),
          actualResult:
            resultDiff && typeof resultDiff.incomingNormalizedValue === 'string'
              ? makeImportedTraceableString(
                  resultDiff.incomingNormalizedValue,
                  actor.userId,
                  nowIso,
                  resultDiff.provenance,
                )
              : createMissingTraceableString(actor.userId, nowIso),
          supportingEvidenceNote: '',
          supportingEvidenceAssetIds: [],
          reviewDecision: 'pending',
          linkedEntitySection: 'none',
          notes:
            typeof notesDiff?.incomingNormalizedValue === 'string'
              ? notesDiff.incomingNormalizedValue
              : `Imported from ${parsedDoc.fileName}`,
        };
        cloned.qualityRequirements.push(newQc);
        if (!qualityById.has(newQc.id)) qualityById.set(newQc.id, newQc);
        acceptedRecordsCount += 1;
        appliedChangesSummary.push(`Added Quality check "${newQc.code}"`);
      }
      continue;
    }

    if (previewPlan.targetDomain === 'project_metadata') {
      const getStr = (key: string) => {
        const val = getDiff(key)?.incomingNormalizedValue;
        return typeof val === 'string' ? val.trim() : '';
      };
      const nextCode = getStr('styleCode');
      const nextName = getStr('styleName');
      const nextSeason = getStr('seasonOrCollection');
      const nextRef = getStr('customerReference');
      const nextSubcat = getStr('productSubcategory');
      const nextSummary = getStr('productSummary');
      const nextUse = getStr('intendedUse');
      const nextFit = getStr('fitDescription');
      const nextGender = getStr('targetGenderOrFit');
      const nextOrigin = getStr('countryOfOriginTarget');
      const nextNotes = getStr('technicalNotes');

      if (nextCode) cloned.style.styleCode = nextCode.slice(0, 48);
      if (nextName) cloned.style.styleName = nextName.slice(0, 140);
      if (nextSeason) cloned.style.seasonOrCollection = nextSeason.slice(0, 64);
      if (nextRef) cloned.style.customerReference = nextRef.slice(0, 80);
      if (nextSubcat) cloned.style.productSubcategory = nextSubcat.slice(0, 100);
      if (nextSummary) cloned.style.productSummary = nextSummary.slice(0, 1000);
      if (nextUse) cloned.style.intendedUse = nextUse.slice(0, 400);
      if (nextFit) cloned.style.fitDescription = nextFit.slice(0, 400);
      const parsedGender = StyleIdentificationSchema.shape.targetGenderOrFit.safeParse(nextGender);
      if (parsedGender.success) cloned.style.targetGenderOrFit = parsedGender.data;
      if (nextOrigin) cloned.style.countryOfOriginTarget = nextOrigin.slice(0, 64);
      if (nextNotes) cloned.style.technicalNotes = nextNotes.slice(0, 1000);

      acceptedRecordsCount += 1;
      appliedChangesSummary.push(`Updated Style details "${cloned.style.styleCode} — ${cloned.style.styleName}"`);
    }
  }

  if (changedMeasurementCodes.size) {
    const linkedCodes = new Set(
      findLinkedFormulaCodes([...changedMeasurementCodes], indexFormulaDependents(cloned.pointsOfMeasure)),
    );
    const addedSizes = cloned.sizeSystem.sizes.filter((size) => !priorSizeCodes.has(size.code));
    const { poms: recalculated } = recalculateAllProjectPoms(
      cloned.pointsOfMeasure,
      cloned.sizeSystem.sizes,
      actor.userId,
      cloned.revisionNumber + 1,
      nowIso,
    );
    const changedLinkedCodes = new Set<string>();
    cloned.pointsOfMeasure = cloned.pointsOfMeasure.map((oldRow, index) => {
      const fresh = recalculated[index];
      if (!changedMeasurementCodes.has(oldRow.pomCode) && !linkedCodes.has(oldRow.pomCode)) {
        const newCells = addedSizes.flatMap((size) => {
          const cell = fresh.gradedValues[size.code];
          return cell ? [[size.code, cell] as const] : [];
        });
        return newCells.length
          ? { ...oldRow, gradedValues: { ...oldRow.gradedValues, ...Object.fromEntries(newCells) } }
          : oldRow;
      }
      for (const size of cloned.sizeSystem.sizes) {
        if (size.isBaseSize || size.applicable === false) continue;
        const before = oldRow.gradedValues[size.code];
        const after = fresh.gradedValues[size.code];
        if ((before?.value ?? null) === (after?.value ?? null)) continue;
        if (
          before &&
          before.verificationStatus !== 'unverified' &&
          !commitRequest.userConfirmedVerificationInvalidation
        ) {
          throw new Error(
            `Importing these rows will change the checked measurement ${oldRow.pomCode}, size ${size.code}. Review a fresh preview and confirm the change to checked values.`,
          );
        }
        if (linkedCodes.has(oldRow.pomCode)) changedLinkedCodes.add(oldRow.pomCode);
      }
      return fresh;
    });
    if (changedLinkedCodes.size) {
      appliedChangesSummary.push(`Recalculated linked measurements ${[...changedLinkedCodes].sort().join(', ')}.`);
    }
  }

  return {
    updatedProject: cloned,
    acceptedRecordsCount,
    rejectedRecordsCount,
    appliedChangesSummary,
  };
}

/**
 * Generates a grouped dry-run preview plan across multiple sheets of a workbook.
 */
export function buildBatchImportPreviewPlan(params: {
  actor: ActorIdentity;
  project: TechPackProject;
  parsedDoc: ParsedImportDocument;
  sheetMappings: ImportMappingConfiguration[];
  previouslyImportedSheetNames?: string[];
}): BatchImportPreviewPlan {
  const { actor, project, parsedDoc, sheetMappings } = params;
  const nowIso = new Date().toISOString();
  const batchPreviewPlanId = `${IMPORT_BATCH_PREVIEW_ID_PREFIX}${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const prevSheetSet = new Set((params.previouslyImportedSheetNames ?? []).map((s) => s.toLowerCase()));

  const blockingErrors: string[] = [];
  const warnings: string[] = [...parsedDoc.warnings];
  const sheetPlans: BatchSheetPreviewPlan[] = [];
  const seenSheetIds = new Set<string>();

  if (sheetMappings.length === 0) {
    blockingErrors.push('Select at least one sheet to import.');
  }

  for (const mappingConfig of sheetMappings) {
    if (seenSheetIds.has(mappingConfig.sheetId)) {
      blockingErrors.push(`Sheet "${mappingConfig.sheetId}" was included more than once.`);
      continue;
    }
    seenSheetIds.add(mappingConfig.sheetId);

    const sheet = parsedDoc.sheets.find((s) => s.sheetId === mappingConfig.sheetId);
    const sheetName = sheet?.sheetName ?? mappingConfig.sheetId;
    const sheetPreviouslyImported = prevSheetSet.has(sheetName.toLowerCase()) ? 1 : 0;

    const previewPlan = buildImportPreviewPlan({
      actor,
      project,
      parsedDoc,
      mappingConfig,
      previouslyImportedSameFileCount: sheetPreviouslyImported,
    });

    if (sheetPreviouslyImported > 0) {
      warnings.push(
        `Sheet "${sheetName}" from this file was previously imported into this project. Review its row diffs carefully.`,
      );
    }
    for (const err of previewPlan.blockingErrors) {
      blockingErrors.push(`[${sheetName}] ${err}`);
    }

    sheetPlans.push({
      sheetId: mappingConfig.sheetId,
      sheetName,
      targetDomain: mappingConfig.targetDomain,
      previewPlan,
    });
  }

  const summaryCounts = {
    includedSheetsCount: sheetPlans.length,
    totalCandidateRows: sheetPlans.reduce((sum, sp) => sum + sp.previewPlan.summaryCounts.totalCandidateRows, 0),
    newEntitiesCount: sheetPlans.reduce((sum, sp) => sum + sp.previewPlan.summaryCounts.newEntitiesCount, 0),
    updatedEntitiesCount: sheetPlans.reduce((sum, sp) => sum + sp.previewPlan.summaryCounts.updatedEntitiesCount, 0),
    unchangedOrSkippedCount: sheetPlans.reduce(
      (sum, sp) => sum + sp.previewPlan.summaryCounts.unchangedOrSkippedCount,
      0,
    ),
    conflictingEntitiesCount: sheetPlans.reduce(
      (sum, sp) => sum + sp.previewPlan.summaryCounts.conflictingEntitiesCount,
      0,
    ),
    verificationInvalidationsCount: sheetPlans.reduce(
      (sum, sp) => sum + sp.previewPlan.summaryCounts.verificationInvalidationsCount,
      0,
    ),
    rejectedRowsCount: sheetPlans.reduce((sum, sp) => sum + sp.previewPlan.summaryCounts.rejectedRowsCount, 0),
  };

  return BatchImportPreviewPlanSchema.parse({
    batchPreviewPlanId,
    importSessionId: parsedDoc.importSessionId,
    projectId: project.id,
    basedOnProjectRevision: project.revisionNumber,
    basedOnProjectUpdatedAt: project.updatedAt,
    sourceAssetId: parsedDoc.sourceAssetId,
    fileName: parsedDoc.fileName,
    fileSha256Hex: parsedDoc.sha256Hex,
    generatedAt: nowIso,
    previouslyImportedSheetNames: params.previouslyImportedSheetNames ?? [],
    sheetPlans,
    summaryCounts,
    blockingErrors,
    warnings: Array.from(new Set(warnings)),
  });
}

/**
 * Applies all approved sheets in a batch preview plan onto a single cloned project.
 * Throws before returning if any sheet has blocking errors, missing unit confirmation,
 * or unconfirmed verification invalidation (all-or-nothing).
 */
export function applyBatchImportPlanToProject(params: {
  actor: ActorIdentity;
  project: TechPackProject;
  parsedDoc: ParsedImportDocument;
  batchPreviewPlan: BatchImportPreviewPlan;
  commitRequest: BatchImportCommitRequest;
}): {
  updatedProject: TechPackProject;
  acceptedRecordsCount: number;
  rejectedRecordsCount: number;
  appliedChangesSummary: string[];
  committedSheetNames: string[];
} {
  const { actor, project, parsedDoc, batchPreviewPlan, commitRequest } = params;

  if (!commitRequest.userConfirmedCommit) {
    throw new Error('Explicit user confirmation is required before committing a batch import plan.');
  }
  if (batchPreviewPlan.blockingErrors.length > 0) {
    throw new Error(
      `Cannot commit batch import plan with blocking errors: ${batchPreviewPlan.blockingErrors.join(' ')}`,
    );
  }
  for (const sheetPlan of batchPreviewPlan.sheetPlans) {
    if (sheetPlan.targetDomain === 'measurements_pom' && !sheetPlan.previewPlan.unitConfirmed) {
      throw new Error(
        `Cannot commit measurement sheet "${sheetPlan.sheetName}" without explicit source unit confirmation (cm, mm, or in).`,
      );
    }
  }

  let currentProject: TechPackProject = JSON.parse(JSON.stringify(project));
  let totalAccepted = 0;
  let totalRejected = 0;
  const appliedChangesSummary: string[] = [];
  const committedSheetNames: string[] = [];

  for (const sheetPlan of batchPreviewPlan.sheetPlans) {
    const overrides = commitRequest.rowActionOverridesBySheet[sheetPlan.sheetId] ?? {};
    const sheetResult = applyImportPlanToClonedProject({
      actor,
      cloned: currentProject,
      parsedDoc,
      previewPlan: sheetPlan.previewPlan,
      commitRequest: {
        previewPlanId: sheetPlan.previewPlan.previewPlanId,
        expectedProjectRevision: commitRequest.expectedProjectRevision,
        idempotencyKey: `${commitRequest.idempotencyKey}_${sheetPlan.sheetId}`,
        userConfirmedCommit: commitRequest.userConfirmedCommit,
        userConfirmedVerificationInvalidation: commitRequest.userConfirmedVerificationInvalidation,
        rowActionOverrides: overrides,
      },
    });
    currentProject = sheetResult.updatedProject;
    totalAccepted += sheetResult.acceptedRecordsCount;
    totalRejected += sheetResult.rejectedRecordsCount;
    if (sheetResult.acceptedRecordsCount > 0) {
      committedSheetNames.push(sheetPlan.sheetName);
      appliedChangesSummary.push(`[${sheetPlan.sheetName}] ${sheetResult.appliedChangesSummary.join('; ')}`);
    }
  }

  return {
    updatedProject: currentProject,
    acceptedRecordsCount: totalAccepted,
    rejectedRecordsCount: totalRejected,
    appliedChangesSummary,
    committedSheetNames,
  };
}

// ============================================================================
// 12. PORTABLE ARCHIVE (.RUNPACK.JSON) NON-OVERWRITING CLONER (Prompt 07 §6)
// ============================================================================

/**
 * Verifies a `.runpack.json` archive checksum and prepares a safe, non-overwriting cloned project
 * with remapped entity IDs, cross-references, and tenant ownership assigned to the importing actor.
 */
export function preparePortableArchiveClone(params: {
  actor: ActorIdentity;
  rawArchiveJson: string;
  customStyleCode?: string;
  customStyleName?: string;
}): {
  clonedProject: TechPackProject;
  originalArchive: PortableProjectArchive;
  remappedEntitiesSummary: {
    originalProjectId: string;
    newProjectId: string;
    remappedPomsCount: number;
    remappedMaterialsCount: number;
    remappedBomCount: number;
    remappedDrawingsCount: number;
    externalBinaryAssetsDisclosedCount: number;
  };
} {
  const archive = backupRestoreService.parseAndVerifyArchive(params.rawArchiveJson);
  const src = archive.project;
  const nowIso = new Date().toISOString();
  const suffix = crypto.randomBytes(3).toString('hex');

  const newProjectId = `prj_imp_${Date.now()}_${suffix}`;
  const pomIdMap = new Map<string, string>();
  const matIdMap = new Map<string, string>();
  const bomIdMap = new Map<string, string>();
  const conIdMap = new Map<string, string>();
  const cwIdMap = new Map<string, string>();
  const annIdMap = new Map<string, string>();

  const cloned: TechPackProject = JSON.parse(JSON.stringify(src));
  cloned.id = newProjectId;
  cloned.organizationId = params.actor.organizationId;
  cloned.ownerUserId = params.actor.userId;
  cloned.lifecycleState = 'draft';
  cloned.revisionNumber = 1;
  cloned.createdAt = nowIso;
  cloned.updatedAt = nowIso;

  cloned.style.styleCode =
    params.customStyleCode?.trim() || `${src.style.styleCode}-IMP-${suffix.slice(0, 4).toUpperCase()}`;
  cloned.style.styleName = params.customStyleName?.trim() || `${src.style.styleName} (Imported Archive)`;

  for (const mat of cloned.materials ?? []) {
    const newId = `mat_${suffix}_${mat.id}`;
    matIdMap.set(mat.id, newId);
    mat.id = newId;
  }

  for (const cw of cloned.colorways) {
    const newId = `cw_${suffix}_${cw.id}`;
    cwIdMap.set(cw.id, newId);
    cw.id = newId;
  }

  for (const bom of cloned.bomEntries) {
    const newId = `bom_${suffix}_${bom.id}`;
    bomIdMap.set(bom.id, newId);
    bom.id = newId;
    if (bom.materialId && matIdMap.has(bom.materialId)) {
      bom.materialId = matIdMap.get(bom.materialId);
    }
  }

  for (const op of cloned.constructionSpecs) {
    const newId = `con_${suffix}_${op.id}`;
    conIdMap.set(op.id, newId);
    op.id = newId;
    op.componentRefs = op.componentRefs?.map((ref) => bomIdMap.get(ref) ?? ref);
  }

  for (const pom of cloned.pointsOfMeasure) {
    const newId = `pom_${suffix}_${pom.id}`;
    pomIdMap.set(pom.id, newId);
    pom.id = newId;
  }

  for (const drw of cloned.drawings) {
    drw.id = `drw_${suffix}_${drw.id}`;
    for (const obj of drw.vectorObjects) {
      obj.id = `obj_${suffix}_${obj.id}`;
      if (obj.linkedPomId && pomIdMap.has(obj.linkedPomId)) {
        obj.linkedPomId = pomIdMap.get(obj.linkedPomId);
      }
      if (obj.linkedBomId && bomIdMap.has(obj.linkedBomId)) {
        obj.linkedBomId = bomIdMap.get(obj.linkedBomId);
      }
      if (obj.linkedConstructionId && conIdMap.has(obj.linkedConstructionId)) {
        obj.linkedConstructionId = conIdMap.get(obj.linkedConstructionId);
      }
    }
    for (const ann of drw.annotations) {
      const newAnnId = `ann_${suffix}_${ann.id}`;
      annIdMap.set(ann.id, newAnnId);
      ann.id = newAnnId;
      if (ann.linkedPomId && pomIdMap.has(ann.linkedPomId)) {
        ann.linkedPomId = pomIdMap.get(ann.linkedPomId);
      }
      if (ann.linkedBomId && bomIdMap.has(ann.linkedBomId)) {
        ann.linkedBomId = bomIdMap.get(ann.linkedBomId);
      }
      if (ann.linkedConstructionId && conIdMap.has(ann.linkedConstructionId)) {
        ann.linkedConstructionId = conIdMap.get(ann.linkedConstructionId);
      }
    }
  }

  for (const pom of cloned.pointsOfMeasure) {
    pom.linkedDrawingAnnotationIds = pom.linkedDrawingAnnotationIds.map((id) => annIdMap.get(id) ?? id);
  }

  return {
    clonedProject: cloned,
    originalArchive: archive,
    remappedEntitiesSummary: {
      originalProjectId: src.id,
      newProjectId,
      remappedPomsCount: pomIdMap.size,
      remappedMaterialsCount: matIdMap.size,
      remappedBomCount: bomIdMap.size,
      remappedDrawingsCount: cloned.drawings.length,
      externalBinaryAssetsDisclosedCount: archive.attachedAssetsManifest?.length ?? 0,
    },
  };
}
