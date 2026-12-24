import { FileText, ImagePlus, Trash2, ZoomIn } from 'lucide-react';
import { type DragEvent, lazy, Suspense, useRef, useState } from 'react';
import { isLibraryAssetId } from '../../domain/projectHelpers';
import type { ProjectAssetCategory } from '../../domain/schemas';
import { techPackApiClient } from '../../services/apiClient';
import { MAX_FILE_BYTES, resolveUploadMimeType } from '../../services/browserUpload';
import { Button } from './Button';
import { SkeletonModalOverlay } from './Skeleton';
import { useLastNonNull } from './useLastNonNull';

const LazyDialog = lazy(() => import('./Dialog').then((module) => ({ default: module.Dialog })));

export type MediaAttachmentStripProps = {
  projectId: string;
  assetIds: string[];
  category: ProjectAssetCategory;
  label: string;
  helpText?: string;
  accept?: string;
  maxFiles?: number;
  isReadOnly?: boolean;
  onChange(nextAssetIds: string[]): void;
};

const DEFAULT_ACCEPT =
  'image/png,image/jpeg,image/webp,image/svg+xml,application/pdf,.ai,.eps,.dst,.emb,.pes,.psd,.tiff,.tif,.dxf,.rul';

/**
 * Reusable inline media strip (drag-drop / click upload, live thumbnails, lightbox zoom, safe remove).
 * Used across Style, Fabrics, Trims, Colours, Artwork, Labels, Packing, Sewing, and Quality.
 */
export function MediaAttachmentStrip({
  projectId,
  assetIds,
  category,
  label,
  helpText,
  accept = DEFAULT_ACCEPT,
  maxFiles = 8,
  isReadOnly = false,
  onChange,
}: MediaAttachmentStripProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lightboxAssetId, setLightboxAssetId] = useState<string | null>(null);
  const [openedDialogs, setOpenedDialogs] = useState({ lightbox: false });
  const activeLightboxAssetId = useLastNonNull(lightboxAssetId);
  const [nonImageIds, setNonImageIds] = useState<Record<string, boolean>>({});

  const uploadFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || isReadOnly) return;
    const list = Array.from(files).slice(0, Math.max(1, maxFiles - assetIds.length));
    if (list.length === 0) return;

    setUploading(true);
    setError(null);
    const added: string[] = [];
    const failures: string[] = [];
    try {
      for (const file of list) {
        if (file.size > MAX_FILE_BYTES) {
          failures.push(`"${file.name}" exceeds the 25 MB limit.`);
          continue;
        }
        try {
          const mimeType = resolveUploadMimeType(file);
          const { asset } = await techPackApiClient.uploadProjectAsset(projectId, {
            file,
            fileName: file.name,
            mimeType,
            assetCategory: category,
            isSubmissionShared: true,
          });
          added.push(asset.id);
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Upload failed. Please try another file.';
          failures.push(`"${file.name}": ${reason}`);
        }
      }
    } finally {
      if (added.length > 0) {
        onChange([...assetIds, ...added]);
      }
      if (failures.length > 0) {
        setError(failures.join(' '));
      }
      setUploading(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (!isReadOnly) {
      void uploadFiles(event.dataTransfer.files);
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-card bg-wash p-4" data-testid="media-attachment-strip">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <p className="m-0 text-label font-semibold text-text">{label}</p>
          {helpText && <p className="m-0 text-label text-muted">{helpText}</p>}
        </div>
        {!isReadOnly && assetIds.length < maxFiles && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept={accept}
              multiple={maxFiles > 1}
              className="hidden"
              onChange={(event) => {
                void uploadFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <Button size="small" isDisabled={uploading} onPress={() => inputRef.current?.click()}>
              <ImagePlus aria-hidden className="size-4" />
              {uploading ? 'Uploading…' : 'Upload image or file'}
            </Button>
          </>
        )}
      </div>

      {!isReadOnly && assetIds.length === 0 && (
        <button
          type="button"
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          className={`flex min-h-20 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-card border border-dashed px-4 py-3 text-center text-label text-muted outline-hidden transition-colors duration-(--ui) ease-ui focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
            dragOver ? 'border-accent bg-wash' : 'border-line-control bg-raised/50 hover:bg-wash/50'
          }`}
        >
          <span>Drag and drop images or files here, or click to browse</span>
          <span className="text-label">PNG, JPG, WebP, SVG, PDF, AI, EPS, DST, EMB, PSD, DXF, RUL (up to 25 MB)</span>
        </button>
      )}

      {assetIds.length > 0 && (
        <ul className="flex flex-wrap gap-3">
          {assetIds.map((assetId, idx) => {
            const url = isLibraryAssetId(assetId)
              ? `/api/v1/library/assets/${encodeURIComponent(assetId)}`
              : `/api/v1/assets/${encodeURIComponent(assetId)}/download`;
            const isNonImage = Boolean(nonImageIds[assetId]);
            return (
              <li key={assetId} className="flex flex-col items-center gap-1.5 rounded-card bg-raised p-2">
                {isNonImage ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex size-24 flex-col items-center justify-center gap-1 rounded-button bg-wash p-2 text-center text-micro font-semibold text-text underline"
                  >
                    <FileText aria-hidden className="size-6 text-muted" />
                    <span>File {idx + 1}</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenedDialogs((prev) => (prev.lightbox ? prev : { ...prev, lightbox: true }));
                      setLightboxAssetId(assetId);
                    }}
                    className="group relative block size-24 cursor-pointer overflow-hidden rounded-button bg-wash"
                    aria-label={`Preview attachment ${idx + 1}`}
                  >
                    <img
                      src={url}
                      alt={`${label} ${idx + 1}`}
                      loading="lazy"
                      onError={() => setNonImageIds((prev) => ({ ...prev, [assetId]: true }))}
                      className="size-full object-cover"
                    />
                    <span className="absolute right-1 bottom-1 rounded-full bg-text/80 p-1 text-bg opacity-0 transition-opacity duration-(--ui) ease-ui group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
                      <ZoomIn aria-hidden className="size-3.5" />
                    </span>
                  </button>
                )}
                {!isReadOnly && (
                  <button
                    type="button"
                    aria-label={`Remove ${label} ${idx + 1}`}
                    onClick={() => {
                      onChange(assetIds.filter((id) => id !== assetId));
                    }}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-button px-2 text-micro font-semibold text-danger hover:underline"
                  >
                    <Trash2 aria-hidden className="size-3.5" />
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <p role="alert" className="m-0 text-compact text-danger">
          {error}
        </p>
      )}

      {openedDialogs.lightbox && (
        <Suspense fallback={<SkeletonModalOverlay label="Opening image preview…" />}>
          <LazyDialog
            title={label}
            isOpen={lightboxAssetId !== null}
            isDismissable
            onOpenChange={(open) => {
              if (!open) setLightboxAssetId(null);
            }}
          >
            {(close) => {
              if (!activeLightboxAssetId) return null;
              const lightboxUrl = isLibraryAssetId(activeLightboxAssetId)
                ? `/api/v1/library/assets/${encodeURIComponent(activeLightboxAssetId)}`
                : `/api/v1/assets/${encodeURIComponent(activeLightboxAssetId)}/download`;
              return (
                <div className="flex flex-col gap-4">
                  <img
                    src={lightboxUrl}
                    alt={label}
                    className="max-h-[70dvh] w-full rounded-card bg-wash object-contain"
                  />
                  <div className="flex justify-between gap-2">
                    <a
                      href={lightboxUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center rounded-button border border-line-control bg-raised px-4 text-label font-semibold text-text"
                    >
                      Download original
                    </a>
                    <Button variant="primary" onPress={close}>
                      Close
                    </Button>
                  </div>
                </div>
              );
            }}
          </LazyDialog>
        </Suspense>
      )}
    </div>
  );
}
