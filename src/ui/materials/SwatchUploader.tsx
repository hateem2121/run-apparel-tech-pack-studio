import { ImagePlus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { isLibraryAssetId } from '../../domain/materialLibrarySchemas';
import { techPackApiClient } from '../../services/apiClient';
import { blobToBase64, resolveUploadMimeType } from '../../services/browserUpload';
import { Button } from '../components/Button';

export function resolveSwatchAssetUrl(assetId: string): string {
  if (isLibraryAssetId(assetId)) {
    return `/api/v1/library/assets/${encodeURIComponent(assetId)}`;
  }
  return `/api/v1/assets/${encodeURIComponent(assetId)}/download`;
}

export function getPrimarySwatchAssetId(assetIds: readonly string[] | undefined): string | null {
  if (!assetIds || assetIds.length === 0) return null;
  return assetIds.find((id) => isLibraryAssetId(id)) ?? assetIds[0] ?? null;
}

const ALLOWED_SWATCH_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_SWATCH_BYTES = 5 * 1024 * 1024;

export type SwatchUploaderProps = {
  assetIds: string[];
  onChange(nextAssetIds: string[]): void;
  isReadOnly?: boolean;
  label?: string;
  compact?: boolean;
};

export function SwatchUploader({
  assetIds,
  onChange,
  isReadOnly = false,
  label = 'Swatch image',
  compact = false,
}: SwatchUploaderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const primaryId = getPrimarySwatchAssetId(assetIds);

  const handleFileSelected = async (file: File | null | undefined) => {
    if (!file || isReadOnly) return;
    setError(null);
    const mimeType = resolveUploadMimeType(file);
    if (!ALLOWED_SWATCH_MIMES.has(mimeType)) {
      setError('Swatches must be PNG, JPEG, or WebP images.');
      return;
    }
    if (file.size > MAX_SWATCH_BYTES) {
      setError('Swatch image exceeds the 5 MB size limit.');
      return;
    }

    setUploading(true);
    try {
      const contentBase64OrUtf8 = await blobToBase64(file);
      const { asset } = await techPackApiClient.uploadLibraryAsset({
        fileName: file.name,
        mimeType,
        contentBase64OrUtf8,
        encoding: 'base64',
      });
      const remaining = assetIds.filter((id) => id !== primaryId);
      onChange([asset.id, ...remaining]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload swatch image.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col gap-2" data-testid="library-swatch-uploader">
      <div className="flex items-center justify-between gap-2">
        <span className="text-label font-semibold text-text">{label}</span>
        {!isReadOnly && (
          <div className="flex items-center gap-1.5">
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              data-testid="input-library-swatch-file"
              onChange={(event) => {
                void handleFileSelected(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <Button
              size="small"
              variant="secondary"
              isDisabled={uploading}
              data-testid="btn-upload-library-swatch"
              onPress={() => inputRef.current?.click()}
            >
              <ImagePlus aria-hidden className="size-4" />
              {uploading ? 'Uploading…' : primaryId ? 'Replace swatch' : 'Upload swatch'}
            </Button>
            {primaryId && (
              <Button
                size="small"
                variant="quiet"
                aria-label="Remove swatch image"
                data-testid="btn-remove-library-swatch"
                onPress={() => onChange(assetIds.filter((id) => id !== primaryId))}
              >
                <Trash2 aria-hidden className="size-4 text-danger" />
              </Button>
            )}
          </div>
        )}
      </div>

      {primaryId ? (
        <div
          className={`relative overflow-hidden rounded-card border border-line bg-wash ${compact ? 'h-28' : 'h-40'}`}
        >
          <img
            src={resolveSwatchAssetUrl(primaryId)}
            alt={label}
            className="size-full object-cover"
            data-testid="img-library-swatch-preview"
          />
        </div>
      ) : (
        <div
          className={`flex items-center justify-center rounded-card border border-dashed border-line-control bg-wash/60 px-3 text-center text-meta text-muted ${
            compact ? 'h-20' : 'h-28'
          }`}
        >
          No swatch uploaded yet. PNG, JPEG, or WebP up to 5 MB.
        </div>
      )}

      {error && (
        <p role="alert" className="m-0 text-meta text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
