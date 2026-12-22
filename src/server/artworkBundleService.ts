import path from 'node:path';
import { type AsyncZipOptions, type AsyncZippable, strToU8, zip } from 'fflate';
import { collectReferencedAssetIds } from '../domain/assetReferences';
import type { PdfExportSourceType } from '../domain/pdfPublishingSchemas';
import type { ProjectAssetCategory } from '../domain/schemas';
import { identityAccessService } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import type { ProjectAssetStorageService } from './assetStorageService';
import type { IR2CompatibleObjectStorageDriver } from './cloudStorageAbstraction';
import type { SqliteTechPackStore } from './sqliteRepository';

const ASSET_FETCH_CONCURRENCY = 4;

const ALREADY_COMPRESSED_MIME_TYPES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const ALREADY_COMPRESSED_EXTENSIONS = new Set<string>(['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.xlsx']);

const ASSET_CATEGORY_FOLDER: Record<ProjectAssetCategory, string> = {
  artwork_graphic: 'artwork',
  color_swatch: 'fabrics-and-colours',
  technical_drawing: 'drawings',
  reference_image: 'reference-images',
  pattern_cad: 'patterns',
  specification_doc: 'specs',
  other_attachment: 'other',
};

function safeEntryFileName(raw: string): string {
  const base = path.basename(raw || 'file.bin').replace(/[^A-Za-z0-9._-]/g, '_');
  return base.replace(/^\.+/, '') || 'file.bin';
}

function zipEntryOptionsForAsset(mimeType: string, fileName: string): AsyncZipOptions {
  const normalizedMime = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  const ext = path.extname(fileName).toLowerCase();
  if (ALREADY_COMPRESSED_MIME_TYPES.has(normalizedMime) || ALREADY_COMPRESSED_EXTENSIONS.has(ext)) {
    return { level: 0 };
  }
  return { level: 6 };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  let nextIndex = 0;
  let failed = false;

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (!failed) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        if (currentIndex >= items.length) {
          return;
        }
        try {
          results[currentIndex] = await worker(items[currentIndex], currentIndex);
        } catch (err) {
          failed = true;
          throw err;
        }
      }
    }),
  );

  return results;
}

function zipAsync(files: AsyncZippable): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    zip(files, (err, data) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(data);
    });
  });
}

export interface ProjectAssetsZipBundle {
  zipBytes: Uint8Array;
  fileName: string;
  includedAssetCount: number;
}

/**
 * Packages every authorized project asset (artwork vectors, embroidery files, fabric
 * swatches, style photos, drawings, labels) into a deterministic ZIP archive with a
 * plain-English README.txt manifest. Enforces strict project/tenant authorization.
 */
export async function buildProjectAssetsZip(
  actor: ActorIdentity,
  projectId: string,
  store: SqliteTechPackStore,
  assetSvc: ProjectAssetStorageService,
  r2Driver: IR2CompatibleObjectStorageDriver,
  source?: {
    sourceType?: PdfExportSourceType;
    sourceReferenceId?: string;
  },
): Promise<ProjectAssetsZipBundle> {
  const scope = await store.resolveAuthorizedAssetsZipScope(actor, projectId, source);
  const { project, effectiveSourceType, submissionSequence, hasSubmittedSnapshot, frozenAssets } = scope;

  type BundleEntry = {
    fileName: string;
    sanitizedName: string;
    mimeType: string;
    sizeBytes: number;
    sha256Hex: string;
    r2ObjectKey: string;
    assetCategory: ProjectAssetCategory;
  };

  let assets: BundleEntry[];
  if (effectiveSourceType === 'submitted_snapshot') {
    if (frozenAssets.length > 0) {
      // Immutable frozen submission assets captured at submission time
      assets = frozenAssets;
    } else {
      // Legacy submission without submission_frozen_assets rows: restrict strictly to assets
      // referenced in the frozen submitted snapshot AND explicitly marked submission-shared.
      const referencedInSnapshot = new Set(collectReferencedAssetIds(project));
      const listed = await assetSvc.listProjectAssets(actor, projectId);
      assets = listed.filter(
        (asset) =>
          referencedInSnapshot.has(asset.id) &&
          asset.isSubmissionShared &&
          identityAccessService.canDownloadProjectAsset(actor, project, asset, hasSubmittedSnapshot),
      );
    }
  } else if (effectiveSourceType === 'revision_snapshot') {
    // Saved revision snapshot: scope strictly to assets referenced by that resolved revision.
    const referencedInRevision = new Set(collectReferencedAssetIds(project));
    const listed = await assetSvc.listProjectAssets(actor, projectId);
    assets = listed.filter(
      (asset) =>
        referencedInRevision.has(asset.id) &&
        identityAccessService.canDownloadProjectAsset(actor, project, asset, hasSubmittedSnapshot),
    );
  } else {
    const listed = await assetSvc.listProjectAssets(actor, projectId);
    assets = listed.filter((asset) =>
      identityAccessService.canDownloadProjectAsset(actor, project, asset, hasSubmittedSnapshot),
    );
  }

  const sourceLabel =
    effectiveSourceType === 'submitted_snapshot'
      ? submissionSequence !== null
        ? `Submission #${submissionSequence} (locked)`
        : 'Submitted snapshot (locked)'
      : effectiveSourceType === 'revision_snapshot'
        ? `Saved version (${project.revisionLabel}, Rev #${project.revisionNumber})`
        : 'Working draft';

  const zipFiles: AsyncZippable = {};
  const usedPaths = new Set<string>(['README.txt']);
  const manifestLines: string[] = [
    `RUN APPAREL Tech Pack Studio — Project Files & Artwork Bundle`,
    `Style: ${project.style.styleCode} — ${project.style.styleName}`,
    `Revision: ${project.revisionLabel} (Rev #${project.revisionNumber})`,
    `Source: ${sourceLabel}`,
    `Exported at: ${new Date().toISOString()}`,
    `Total files: ${assets.length}`,
    '',
    'Included files:',
  ];

  const fetchedObjects = await mapWithConcurrency(assets, ASSET_FETCH_CONCURRENCY, (asset) =>
    r2Driver.get(asset.r2ObjectKey),
  );

  let includedAssetCount = 0;

  for (let i = 0; i < assets.length; i += 1) {
    const asset = assets[i];
    const obj = fetchedObjects[i];
    if (!obj || obj.body.byteLength === 0) continue;

    const folder = ASSET_CATEGORY_FOLDER[asset.assetCategory] ?? 'other';
    const rawName = safeEntryFileName(asset.fileName || asset.sanitizedName);
    let entryPath = `${folder}/${rawName}`;
    let dup = 2;
    while (usedPaths.has(entryPath)) {
      const ext = path.extname(rawName);
      const stem = ext ? rawName.slice(0, -ext.length) : rawName;
      entryPath = `${folder}/${stem}_${dup}${ext}`;
      dup += 1;
    }
    usedPaths.add(entryPath);
    zipFiles[entryPath] = [obj.body, zipEntryOptionsForAsset(asset.mimeType, rawName)];
    includedAssetCount += 1;
    manifestLines.push(
      `- ${entryPath} (${asset.mimeType}, ${asset.sizeBytes} bytes, sha256=${asset.sha256Hex.slice(0, 16)})`,
    );
  }

  if (includedAssetCount === 0) {
    manifestLines.push('(No uploaded files are currently attached to this tech pack.)');
  }

  zipFiles['README.txt'] = [strToU8(`${manifestLines.join('\r\n')}\r\n`), { level: 6 }];
  const zipBytes = await zipAsync(zipFiles);

  const safeStyle = project.style.styleCode.replace(/[^A-Za-z0-9_-]/g, '_') || 'TechPack';
  const datePart = new Date().toISOString().slice(0, 10);
  const submissionSuffix =
    effectiveSourceType === 'submitted_snapshot' && submissionSequence !== null ? `_Sub${submissionSequence}` : '';
  const fileName = `${safeStyle}_Rev${project.revisionNumber}${submissionSuffix}_Artwork_Files_${datePart}.zip`;

  return {
    zipBytes,
    fileName,
    includedAssetCount,
  };
}
