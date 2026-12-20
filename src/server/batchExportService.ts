import { strToU8, zipSync } from 'fflate';
import {
  buildCollectionSummaryWorkbook,
  buildTechPackExcelWorkbook,
  type CollectionSummaryEntry,
} from '../domain/excelExportEngine';
import {
  buildLineSheetPdf,
  type LineSheetLayout,
  type LineSheetStyleItem,
  type LineSheetThumbnailAsset,
} from '../domain/lineSheetPdfEngine';
import { createDefaultPdfConfigurationForPreset, PdfPublishRequestSchema } from '../domain/pdfPublishingSchemas';
import { identityAccessService } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import type { ProjectAssetStorageService } from './assetStorageService';
import type { IR2CompatibleObjectStorageDriver } from './cloudStorageAbstraction';
import type { SqliteTechPackStore } from './sqliteRepository';

const MAX_BATCH_EXPORT_STYLES = 25;

class BatchExportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BatchExportValidationError';
  }
}

function normalizeBatchProjectIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new BatchExportValidationError('Select at least one style to export.');
  }
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    ids.push(trimmed);
  }
  if (ids.length === 0) {
    throw new BatchExportValidationError('Select at least one style to export.');
  }
  if (ids.length > MAX_BATCH_EXPORT_STYLES) {
    throw new BatchExportValidationError(
      `Batch export is limited to ${MAX_BATCH_EXPORT_STYLES} styles per request (received ${ids.length}). Select ${MAX_BATCH_EXPORT_STYLES} or fewer styles and try again.`,
    );
  }
  return ids;
}

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

async function resolveAuthorizedBatchEntries(
  actor: ActorIdentity,
  rawProjectIds: unknown,
  store: SqliteTechPackStore,
): Promise<CollectionSummaryEntry[]> {
  const projectIds = normalizeBatchProjectIds(rawProjectIds);
  const resolved: CollectionSummaryEntry[] = [];
  for (let i = 0; i < projectIds.length; i++) {
    const entry = await store.resolveAuthorizedStructuredExport(actor, projectIds[i], {
      skipRateLimit: i > 0,
    });
    resolved.push(entry);
  }
  return resolved;
}

async function loadPrimaryThumbnailForProject(
  actor: ActorIdentity,
  project: CollectionSummaryEntry['project'],
  assetSvc: ProjectAssetStorageService,
  r2Driver: IR2CompatibleObjectStorageDriver,
): Promise<LineSheetThumbnailAsset | null> {
  // Factory accounts cannot download raw project assets directly
  if (actor.role === 'factory') return null;

  let listed: Awaited<ReturnType<ProjectAssetStorageService['listProjectAssets']>>;
  try {
    listed = await assetSvc.listProjectAssets(actor, project.id);
  } catch {
    return null;
  }
  if (!listed.length) return null;

  const canReadLive = identityAccessService.canReadWorkingDraft(actor, project);
  const imageAssets = listed.filter((asset) => {
    const mime = asset.mimeType.toLowerCase();
    if (!mime.includes('png') && !mime.includes('jpeg') && !mime.includes('jpg')) return false;
    return identityAccessService.canDownloadProjectAsset(actor, project, asset, !canReadLive);
  });
  if (!imageAssets.length) return null;

  // Prefer primary drawing backgroundAssetId, then reference_image, then technical_drawing
  const primaryDrawing = project.drawings.find((d) => d.viewType === 'front') ?? project.drawings[0];
  const preferred =
    (primaryDrawing?.backgroundAssetId
      ? imageAssets.find((a) => a.id === primaryDrawing.backgroundAssetId)
      : undefined) ??
    imageAssets.find((a) => a.assetCategory === 'reference_image') ??
    imageAssets.find((a) => a.assetCategory === 'technical_drawing') ??
    imageAssets[0];

  if (!preferred) return null;
  const obj = await r2Driver.get(preferred.r2ObjectKey);
  if (!obj || obj.body.byteLength === 0) return null;
  return {
    bytes: new Uint8Array(obj.body),
    mimeType: preferred.mimeType,
  };
}

export async function buildBatchLineSheetPdf(
  actor: ActorIdentity,
  rawProjectIds: unknown,
  options: { layout?: LineSheetLayout; title?: string },
  store: SqliteTechPackStore,
  assetSvc: ProjectAssetStorageService,
  r2Driver: IR2CompatibleObjectStorageDriver,
): Promise<{ pdfBytes: Uint8Array; fileName: string; styleCount: number }> {
  const entries = await resolveAuthorizedBatchEntries(actor, rawProjectIds, store);
  const layout: LineSheetLayout = options.layout === 'list' ? 'list' : 'grid';
  const title = (options.title ?? '').trim() || 'Seasonal Line Sheet';

  const styleItems: LineSheetStyleItem[] = [];
  for (const entry of entries) {
    const thumbnail = await loadPrimaryThumbnailForProject(actor, entry.project, assetSvc, r2Driver);
    styleItems.push({
      project: entry.project,
      factoryOverlay: entry.factoryOverlay,
      showSupplierNames: entry.showSupplierNames,
      thumbnail,
    });
  }

  const pdfBytes = await buildLineSheetPdf(styleItems, { layout, title });
  const datePart = new Date().toISOString().slice(0, 10);
  const safeTitle = sanitizeSegment(title, 'Line_Sheet');
  const fileName = `${safeTitle}_${layout}_${entries.length}styles_${datePart}.pdf`;

  return {
    pdfBytes,
    fileName,
    styleCount: entries.length,
  };
}

export async function buildBatchCollectionSummaryExcel(
  actor: ActorIdentity,
  rawProjectIds: unknown,
  options: { title?: string },
  store: SqliteTechPackStore,
): Promise<{ xlsxBytes: Uint8Array; fileName: string; styleCount: number }> {
  const entries = await resolveAuthorizedBatchEntries(actor, rawProjectIds, store);
  const title = (options.title ?? '').trim() || 'Collection Overview';
  const xlsxBytes = await buildCollectionSummaryWorkbook(entries, { title });
  const datePart = new Date().toISOString().slice(0, 10);
  const safeTitle = sanitizeSegment(title, 'Collection_Summary');
  const fileName = `${safeTitle}_${entries.length}styles_${datePart}.xlsx`;

  return {
    xlsxBytes,
    fileName,
    styleCount: entries.length,
  };
}

export async function buildBatchExportZip(
  actor: ActorIdentity,
  rawProjectIds: unknown,
  options: { includeFactoryPdfs?: boolean; title?: string },
  store: SqliteTechPackStore,
  r2Driver: IR2CompatibleObjectStorageDriver,
): Promise<{ zipBytes: Uint8Array; fileName: string; styleCount: number }> {
  const entries = await resolveAuthorizedBatchEntries(actor, rawProjectIds, store);
  const includeFactoryPdfs = options.includeFactoryPdfs ?? false;
  const title = (options.title ?? '').trim() || 'Collection Export';
  const datePart = new Date().toISOString().slice(0, 10);

  const zipFiles: Record<string, Uint8Array> = {};
  const usedFolders = new Set<string>();

  // 1. Top-level collection summary workbook
  const summaryBytes = await buildCollectionSummaryWorkbook(entries, { title });
  const summaryFileName = `Collection_Summary_${datePart}.xlsx`;
  zipFiles[summaryFileName] = summaryBytes;

  const manifestLines: string[] = [
    'RUN APPAREL Tech Pack Studio — Batch Collection Export',
    `Title: ${title}`,
    `Styles included: ${entries.length}`,
    `Includes factory PDFs: ${includeFactoryPdfs ? 'Yes' : 'No'}`,
    `Exported at: ${new Date().toISOString()}`,
    '',
    'Archive contents:',
    `- ${summaryFileName}`,
  ];

  // 2. Per-style sanitized folders
  for (const entry of entries) {
    const { project, factoryOverlay, showSupplierNames } = entry;
    const safeCode = sanitizeSegment(project.style.styleCode, 'Style');
    const safeName = sanitizeSegment(project.style.styleName, 'TechPack');
    let folderName = `${safeCode}_${safeName}`;
    let dup = 2;
    while (usedFolders.has(folderName)) {
      folderName = `${safeCode}_${safeName}_${dup}`;
      dup += 1;
    }
    usedFolders.add(folderName);

    const xlsxBytes = await buildTechPackExcelWorkbook(project, {
      factoryOverlay,
      showSupplierNames,
    });
    const xlsxPath = `${folderName}/${safeCode}_TechPack_Rev${project.revisionNumber}.xlsx`;
    zipFiles[xlsxPath] = xlsxBytes;
    manifestLines.push(`- ${xlsxPath}`);

    if (includeFactoryPdfs) {
      const canReadLive = identityAccessService.canReadWorkingDraft(actor, project);
      const savedConfig = await store
        .getProjectPdfConfiguration(actor, project.id)
        .catch(() => createDefaultPdfConfigurationForPreset('compact_sample_room'));
      const publishReq = PdfPublishRequestSchema.parse({
        sourceType: canReadLive ? 'live_draft' : 'submitted_snapshot',
        configuration: {
          ...savedConfig,
          showSupplierNames,
        },
        recordAuditEvent: false,
      });
      const { rendered } = await store.publishProjectTechPackPdf(
        actor,
        project.id,
        publishReq,
        async (r2Key) => {
          const obj = await r2Driver.get(r2Key);
          return obj ? obj.body : null;
        },
        { skipRateLimit: true },
      );
      const pdfPath = `${folderName}/${safeCode}_TechPack_Rev${project.revisionNumber}.pdf`;
      zipFiles[pdfPath] = new Uint8Array(rendered.pdfBytes);
      manifestLines.push(`- ${pdfPath}`);
    }
  }

  zipFiles['README.txt'] = strToU8(`${manifestLines.join('\r\n')}\r\n`);
  const zipBytes = zipSync(zipFiles, { level: 6 });

  const safeTitle = sanitizeSegment(title, 'Batch_Export');
  const fileName = `${safeTitle}_${entries.length}styles_${datePart}.zip`;

  return {
    zipBytes,
    fileName,
    styleCount: entries.length,
  };
}
