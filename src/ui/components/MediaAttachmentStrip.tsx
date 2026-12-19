import { FileText, ImagePlus, Trash2, ZoomIn } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import type { ProjectAssetCategory } from '../../domain/schemas';
import { techPackApiClient } from '../../services/apiClient';
import { Button } from './Button';
import { Dialog } from './Dialog';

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
  'image/png,image/jpeg,image/webp,image/svg+xml,application/pdf,.ai,.eps,.dst,.emb,.pes,.psd,.tiff,.tif';

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function guessMimeType(file: File): string {
  if (file.type) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.ai') || lower.endsWith('.eps')) return 'application/postscript';
  if (lower.endsWith('.psd')) return 'image/vnd.adobe.photoshop';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image/tiff';
  return 'application/octet-stream';
}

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
        if (file.size > 5 * 1024 * 1024) {
          failures.push(`"${file.name}" exceeds the 5 MB limit.`);
          continue;
        }
        try {
          const mimeType = guessMimeType(file);
          const isSvg = mimeType === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');
          const content = isSvg ? await file.text() : await fileToBase64(file);
          const { asset } = await techPackApiClient.uploadProjectAsset(projectId, {
            fileName: file.name,
            mimeType,
            contentBase64OrUtf8: content,
            encoding: isSvg ? 'utf8' : 'base64',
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

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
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
          <p className="m-0 text-[15px] font-semibold text-text">{label}</p>
          {helpText && <p className="m-0 text-[15px] text-muted">{helpText}</p>}
        </div>
        {!isReadOnly && assetIds.length < maxFiles && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept={accept}
              multiple={maxFiles > 1}
              className="hidden"
              onChange={event => {
                void uploadFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <Button
              size="small"
              isDisabled={uploading}
              onPress={() => inputRef.current?.click()}
            >
              <ImagePlus aria-hidden className="size-4" />
              {uploading ? 'Uploading…' : 'Upload image or file'}
            </Button>
          </>
        )}
      </div>

      {!isReadOnly && assetIds.length === 0 && (
        <div
          onDragOver={e => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          className={`flex min-h-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-card border border-dashed px-4 py-3 text-center text-[15px] text-muted transition-colors ${
            dragOver ? 'border-accent bg-wash' : 'border-line-control bg-raised/50 hover:bg-wash/50'
          }`}
        >
          <span>Drag and drop images or files here, or click to browse</span>
          <span className="text-[15px]">PNG, JPG, WebP, SVG, PDF, AI, EPS, DST, EMB, PSD (up to 5 MB)</span>
        </div>
      )}

      {assetIds.length > 0 && (
        <ul className="flex flex-wrap gap-3">
          {assetIds.map((assetId, idx) => {
            const url = `/api/v1/assets/${encodeURIComponent(assetId)}/download`;
            const isNonImage = Boolean(nonImageIds[assetId]);
            return (
              <li
                key={assetId}
                className="flex flex-col items-center gap-1.5 rounded-card bg-raised p-2"
              >
                {isNonImage ? (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex size-24 flex-col items-center justify-center gap-1 rounded-button bg-wash p-2 text-center text-[12px] font-semibold text-text underline"
                  >
                    <FileText aria-hidden className="size-6 text-muted" />
                    <span>File {idx + 1}</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setLightboxAssetId(assetId)}
                    className="group relative block size-24 cursor-pointer overflow-hidden rounded-button bg-wash"
                    aria-label={`Preview attachment ${idx + 1}`}
                  >
                    <img
                      src={url}
                      alt={`${label} ${idx + 1}`}
                      loading="lazy"
                      onError={() => setNonImageIds(prev => ({ ...prev, [assetId]: true }))}
                      className="size-full object-cover"
                    />
                    <span className="absolute right-1 bottom-1 rounded-full bg-text/80 p-1 text-bg opacity-0 transition-opacity group-hover:opacity-100">
                      <ZoomIn aria-hidden className="size-3.5" />
                    </span>
                  </button>
                )}
                {!isReadOnly && (
                  <button
                    type="button"
                    aria-label={`Remove ${label} ${idx + 1}`}
                    onClick={() => {
                      onChange(assetIds.filter(id => id !== assetId));
                    }}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-button px-2 text-[12px] font-semibold text-danger hover:underline"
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
        <p role="alert" className="m-0 text-[14px] text-danger">
          {error}
        </p>
      )}

      <Dialog
        title={label}
        isOpen={lightboxAssetId !== null}
        isDismissable
        onOpenChange={open => {
          if (!open) setLightboxAssetId(null);
        }}
      >
        {close => (
          <div className="flex flex-col gap-4">
            {lightboxAssetId && (
              <img
                src={`/api/v1/assets/${encodeURIComponent(lightboxAssetId)}/download`}
                alt={label}
                className="max-h-[70vh] w-full rounded-card bg-wash object-contain"
              />
            )}
            <div className="flex justify-between gap-2">
              {lightboxAssetId && (
                <a
                  href={`/api/v1/assets/${encodeURIComponent(lightboxAssetId)}/download`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-11 items-center rounded-button border border-line-control bg-raised px-4 text-[15px] font-semibold text-text"
                >
                  Download original
                </a>
              )}
              <Button variant="primary" onPress={close}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
