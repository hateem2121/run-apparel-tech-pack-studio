import { FileText, Paperclip, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { ProjectAssetCategory, ProjectAssetRecord, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { DRAWINGS_STEP } from '../../copy/terms';
import {
  ACCEPTED_FILE_EXTENSIONS,
  describeFileKindLabel,
  describeFileSize,
  FILE_CATEGORY_NAMES,
  MAX_FILE_BYTES,
} from './drawingChanges';

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function resolveMimeType(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

export function FilesSection({
  projectId,
  assets,
  assetsLoading = false,
  assetsError = null,
  isReadOnly,
  onAssetsChange,
  onProjectUpdated,
  onRetryLoadAssets,
}: {
  projectId: string;
  assets: ProjectAssetRecord[];
  assetsLoading?: boolean;
  assetsError?: string | null;
  isReadOnly: boolean;
  onAssetsChange(next: ProjectAssetRecord[]): void;
  onProjectUpdated?(next: TechPackProject): void;
  onRetryLoadAssets?: () => void;
}) {
  const [category, setCategory] = useState<ProjectAssetCategory>('technical_drawing');
  const [sharedWithStaff, setSharedWithStaff] = useState(true);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDeleteAsset, setConfirmDeleteAsset] = useState<ProjectAssetRecord | null>(null);
  const [deletingAssetId, setDeletingAssetId] = useState<string | null>(null);

  const handleConfirmDelete = async () => {
    if (!confirmDeleteAsset || deletingAssetId || isReadOnly) return;
    const target = confirmDeleteAsset;
    setDeletingAssetId(target.id);
    setBanner(null);
    try {
      const res = await techPackApiClient.deleteProjectAsset(projectId, target.id);
      onAssetsChange(assets.filter(a => a.id !== target.id));
      if (res.project) {
        onProjectUpdated?.(res.project);
      }
      setBanner({ tone: 'ok', text: `Removed ${target.fileName}.` });
      setConfirmDeleteAsset(null);
    } catch (err) {
      setBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : `Could not remove ${target.fileName}. Try again.`,
      });
      setConfirmDeleteAsset(null);
    } finally {
      setDeletingAssetId(null);
    }
  };

  const handleUpload = async (file: File | undefined) => {
    if (!file || isReadOnly) return;
    if (file.size > MAX_FILE_BYTES) {
      setBanner({ tone: 'err', text: `${file.name} is larger than 5 MB. Pick a smaller file.` });
      return;
    }
    setBanner(null);
    setBusy(true);
    try {
      const mimeType = resolveMimeType(file);
      const isSvg = mimeType === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
      const contentBase64OrUtf8 = isSvg ? await file.text() : await fileToBase64(file);
      const res = await techPackApiClient.uploadProjectAsset(projectId, {
        fileName: file.name,
        mimeType,
        contentBase64OrUtf8,
        encoding: isSvg ? 'utf8' : 'base64',
        assetCategory: category,
        isSubmissionShared: sharedWithStaff,
      });
      onAssetsChange([res.asset, ...assets]);
      setBanner({
        tone: 'ok',
        text: `Added ${res.asset.fileName} (${describeFileSize(res.asset.sizeBytes)}).${
          res.asset.sanitizedSvgApplied ? ' Unsafe SVG scripts were removed.' : ''
        }`,
      });
    } catch (err) {
      setBanner({
        tone: 'err',
        text: err instanceof Error ? err.message : 'That file could not be uploaded.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="drawings-files-title" className="flex flex-col gap-4 rounded-card bg-surface p-5 sm:p-6">
      <div className="flex flex-col gap-1">
        <h3 id="drawings-files-title" className="text-body font-bold">
          {DRAWINGS_STEP.filesTitle} ({assets.length})
        </h3>
        <p className="text-[15px] text-muted">{DRAWINGS_STEP.filesHelp}</p>
      </div>

      <StatusMessage
        message={banner?.text ?? assetsError ?? null}
        tone={banner ? (banner.tone === 'err' ? 'error' : 'success') : 'error'}
        action={
          !banner && assetsError && onRetryLoadAssets ? (
            <Button size="small" isDisabled={assetsLoading} onPress={onRetryLoadAssets}>
              {assetsLoading ? 'Retrying…' : 'Retry'}
            </Button>
          ) : undefined
        }
        className={
          !banner && assetsError
            ? 'flex flex-wrap items-center justify-between gap-3 rounded-card bg-raised p-4 text-[15px] text-danger'
            : `rounded-card bg-raised p-3 text-[15px] ${banner?.tone === 'err' ? 'text-danger' : 'text-accent'}`
        }
      />

      {!isReadOnly && (
        <div className="flex flex-col gap-3 rounded-card bg-raised p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Kind of file"
              value={category}
              onChange={v => v && setCategory(String(v) as ProjectAssetCategory)}
            >
              {Object.entries(FILE_CATEGORY_NAMES).map(([id, label]) => (
                <SelectItem key={id} id={id}>
                  {label}
                </SelectItem>
              ))}
            </Select>
            <div className="flex items-end">
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-button border border-line-control bg-surface px-4 text-[15px] font-semibold text-text outline-hidden focus-within:outline-3 focus-within:outline-solid focus-within:outline-focus">
                <Paperclip aria-hidden className="size-4" />
                <span>{busy ? 'Uploading…' : DRAWINGS_STEP.uploadFile}</span>
                <input
                  type="file"
                  accept={ACCEPTED_FILE_EXTENSIONS}
                  disabled={busy}
                  className="sr-only"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    void handleUpload(file);
                  }}
                />
              </label>
            </div>
          </div>
          <CheckboxRow
            label="Include when sending to RUN APPAREL"
            isSelected={sharedWithStaff}
            onChange={setSharedWithStaff}
          />
        </div>
      )}

      {assets.length === 0 ? (
        assetsError ? null : (
          <p className="text-[15px] text-muted">{assetsLoading ? 'Loading files…' : DRAWINGS_STEP.noFiles}</p>
        )
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {assets.map(asset => {
            const isPreviewableImage =
              asset.mimeType.startsWith('image/') && !asset.mimeType.includes('photoshop') && !asset.mimeType.includes('tiff');
            const downloadUrl = `/api/v1/assets/${encodeURIComponent(asset.id)}/download`;
            return (
              <li
                key={asset.id}
                className="flex items-start justify-between gap-3 rounded-card bg-raised p-4"
              >
                <div className="flex min-w-0 items-start gap-3">
                  {isPreviewableImage ? (
                    <a
                      href={downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block size-16 shrink-0 overflow-hidden rounded-button border border-line bg-surface"
                    >
                      <img
                        src={downloadUrl}
                        alt={asset.fileName}
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    </a>
                  ) : (
                    <div className="flex size-16 shrink-0 items-center justify-center rounded-button border border-line bg-wash text-muted">
                      <FileText aria-hidden className="size-6" />
                    </div>
                  )}
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="font-semibold text-body [overflow-wrap:anywhere]">{asset.fileName}</p>
                    <p className="text-[14px] text-muted">
                      {describeFileKindLabel(asset.mimeType, asset.fileName)} · {describeFileSize(asset.sizeBytes)}
                    </p>
                    {asset.sanitizedSvgApplied && <StatusChip tone="warning">SVG cleaned</StatusChip>}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <a
                    href={downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-9 items-center rounded-button border border-line-control bg-surface px-3 text-[14px] font-semibold text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                  >
                    Download
                  </a>
                  {!isReadOnly && (
                    <Button
                      size="small"
                      variant="quiet"
                      className="text-danger"
                      aria-label={`Remove ${asset.fileName}`}
                      isDisabled={deletingAssetId === asset.id}
                      onPress={() => setConfirmDeleteAsset(asset)}
                    >
                      <Trash2 aria-hidden className="size-4" />
                      {deletingAssetId === asset.id ? 'Removing…' : 'Remove'}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        isOpen={confirmDeleteAsset !== null}
        title="Remove file permanently?"
        itemName={confirmDeleteAsset?.fileName ?? ''}
        warningText="This permanently deletes the file from this tech pack and removes any links to it. This cannot be undone."
        confirmLabel="Remove permanently"
        pendingLabel="Removing…"
        cancelLabel="Keep file"
        isPending={deletingAssetId !== null}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deletingAssetId) setConfirmDeleteAsset(null);
        }}
      />
    </section>
  );
}
