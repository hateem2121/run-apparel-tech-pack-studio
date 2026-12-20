import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { collectReferencedAssetIds } from '../domain/assetReferences';
import type { ProjectAssetCategory } from '../domain/schemas';
import { identityAccessService } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import type { ProjectAssetStorageService } from './assetStorageService';
import type { IR2CompatibleObjectStorageDriver } from './cloudStorageAbstraction';
import type { SqliteTechPackStore } from './sqliteRepository';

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
): Promise<ProjectAssetsZipBundle> {
  const scope = await store.resolveAuthorizedAssetsZipScope(actor, projectId);
  const { project, canReadLiveWorkingDraft, hasSubmittedSnapshot, frozenAssets } = scope;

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
  if (!canReadLiveWorkingDraft && frozenAssets.length > 0) {
    // Immutable frozen submission assets captured at submission time
    assets = frozenAssets;
  } else if (!canReadLiveWorkingDraft) {
    // Legacy submission without submission_frozen_assets rows: restrict strictly to assets
    // referenced in the frozen submitted snapshot AND explicitly marked submission-shared.
    const referencedInSnapshot = new Set(collectReferencedAssetIds(project));
    const listed = await assetSvc.listProjectAssets(actor, projectId);
    assets = listed.filter(
      (asset) =>
        referencedInSnapshot.has(asset.id) &&
        identityAccessService.canDownloadProjectAsset(actor, project, asset, hasSubmittedSnapshot),
    );
  } else {
    const listed = await assetSvc.listProjectAssets(actor, projectId);
    assets = listed.filter((asset) =>
      identityAccessService.canDownloadProjectAsset(actor, project, asset, hasSubmittedSnapshot),
    );
  }

  const zipFiles: Record<string, Uint8Array> = {};
  const usedPaths = new Set<string>(['README.txt']);
  const manifestLines: string[] = [
    `RUN APPAREL Tech Pack Studio — Project Files & Artwork Bundle`,
    `Style: ${project.style.styleCode} — ${project.style.styleName}`,
    `Revision: ${project.revisionLabel} (Rev #${project.revisionNumber})`,
    `Exported at: ${new Date().toISOString()}`,
    `Total files: ${assets.length}`,
    '',
    'Included files:',
  ];

  let includedAssetCount = 0;

  for (const asset of assets) {
    const obj = await r2Driver.get(asset.r2ObjectKey);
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
    zipFiles[entryPath] = new Uint8Array(obj.body);
    includedAssetCount += 1;
    manifestLines.push(
      `- ${entryPath} (${asset.mimeType}, ${asset.sizeBytes} bytes, sha256=${asset.sha256Hex.slice(0, 16)})`,
    );
  }

  if (includedAssetCount === 0) {
    manifestLines.push('(No uploaded files are currently attached to this tech pack.)');
  }

  zipFiles['README.txt'] = strToU8(`${manifestLines.join('\r\n')}\r\n`);
  const zipBytes = zipSync(zipFiles, { level: 6 });

  const safeStyle = project.style.styleCode.replace(/[^A-Za-z0-9_-]/g, '_') || 'TechPack';
  const datePart = new Date().toISOString().slice(0, 10);
  const fileName = `${safeStyle}_Rev${project.revisionNumber}_Artwork_Files_${datePart}.zip`;

  return {
    zipBytes,
    fileName,
    includedAssetCount,
  };
}
