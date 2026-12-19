import { Camera, Crosshair, Trash2 } from 'lucide-react';
import { type MouseEvent, useEffect, useRef, useState } from 'react';
import type { PointOfMeasure, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import {
  getCategoryDiagramSpec,
  mapDiagramPointToArtboard,
  resolvePomCalloutLine,
} from '../../art/measurementDiagrams';
import { Button } from '../../components/Button';

export type MeasurementDiagramPanelProps = {
  project: TechPackProject;
  rows: PointOfMeasure[];
  activePom: PointOfMeasure | undefined;
  isReadOnly: boolean;
  onSelectPom(pomId: string): void;
  onChangeProjectDraft(next: TechPackProject): void;
};

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * Interactive visual measurement guide shown in BOTH Card and Table views.
 * - Highlights the active POM arrow in RUN Ink/Volt on the category's flat diagram.
 * - Clicking any arrow jumps directly to that measurement.
 * - Lets customers upload their own garment photo or flat sketch and click to pin measurements onto it.
 */
export function MeasurementDiagramPanel({
  project,
  rows,
  activePom,
  isReadOnly,
  onSelectPom,
  onChangeProjectDraft,
}: MeasurementDiagramPanelProps) {
  const spec = getCategoryDiagramSpec(project.style.categoryId);
  const frontDrawing = project.drawings.find((d) => d.viewType === 'front') ?? project.drawings[0];
  const customPhotoAssetId = frontDrawing?.backgroundAssetId;

  const activeLine = activePom
    ? resolvePomCalloutLine(
        project.style.categoryId,
        activePom,
        Math.max(
          0,
          rows.findIndex((r) => r.id === activePom.id),
        ),
      )
    : null;

  const [view, setView] = useState<'front' | 'back'>(activeLine?.view ?? 'front');
  const [mode, setMode] = useState<'diagram' | 'photo'>(customPhotoAssetId ? 'photo' : 'diagram');
  const [pinning, setPinning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeLineView = activeLine?.view;
  useEffect(() => {
    void activePom?.id;
    if (activeLineView && mode === 'diagram') {
      setView(activeLineView);
    }
  }, [activePom?.id, activeLineView, mode]);

  useEffect(() => {
    if (!customPhotoAssetId && mode === 'photo') {
      setMode('diagram');
    }
  }, [customPhotoAssetId, mode]);

  const handleUploadPhoto = async (file: File | undefined) => {
    if (!file || !frontDrawing) return;
    setUploading(true);
    setUploadError(null);
    try {
      const { asset } = await techPackApiClient.uploadProjectAsset(project.id, {
        fileName: file.name,
        mimeType: file.type || 'image/png',
        contentBase64OrUtf8: await fileToBase64(file),
        encoding: 'base64',
        assetCategory: 'technical_drawing',
        isSubmissionShared: true,
      });
      const nowIso = new Date().toISOString();
      onChangeProjectDraft({
        ...project,
        drawings: project.drawings.map((d) =>
          d.id === frontDrawing.id ? { ...d, backgroundAssetId: asset.id, updatedAt: nowIso } : d,
        ),
        updatedAt: nowIso,
      });
      setMode('photo');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not upload garment photo.');
    } finally {
      setUploading(false);
    }
  };

  const handleRemovePhoto = () => {
    if (!frontDrawing) return;
    const nowIso = new Date().toISOString();
    onChangeProjectDraft({
      ...project,
      drawings: project.drawings.map((d) =>
        d.id === frontDrawing.id ? { ...d, backgroundAssetId: undefined, updatedAt: nowIso } : d,
      ),
      updatedAt: nowIso,
    });
    setMode('diagram');
    setPinning(false);
  };

  const handlePhotoClick = (event: MouseEvent<SVGSVGElement>) => {
    if (!pinning || isReadOnly || !activePom || !frontDrawing) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(((event.clientX - rect.left) / rect.width) * spec.viewBoxWidth);
    const y = Math.round(((event.clientY - rect.top) / rect.height) * spec.viewBoxHeight);
    const mapped = mapDiagramPointToArtboard(x, y, frontDrawing.artboard.width, frontDrawing.artboard.height);
    const nowIso = new Date().toISOString();

    const existingAnn = frontDrawing.annotations.find((a) => a.linkedPomId === activePom.id);
    const nextAnnId = existingAnn?.id ?? `ann_pom_${activePom.id}`;
    const nextAnnotations = existingAnn
      ? frontDrawing.annotations.map((a) =>
          a.id === existingAnn.id
            ? { ...a, anchorX: mapped.x, anchorY: mapped.y, targetX: mapped.x + 80, targetY: mapped.y }
            : a,
        )
      : [
          ...frontDrawing.annotations,
          {
            id: nextAnnId,
            viewType: 'front' as const,
            label: `${activePom.pomCode}: ${activePom.name}`,
            annotationKind: 'callout_pom' as const,
            badgeNumber: frontDrawing.annotations.length + 1,
            leaderStyle: 'elbow_arrow' as const,
            anchorX: mapped.x,
            anchorY: mapped.y,
            targetX: Math.min(frontDrawing.artboard.width - 20, mapped.x + 80),
            targetY: mapped.y,
            linkedPomId: activePom.id,
            notes: activePom.measurementMethod,
          },
        ];

    onChangeProjectDraft({
      ...project,
      drawings: project.drawings.map((d) =>
        d.id === frontDrawing.id ? { ...d, annotations: nextAnnotations, updatedAt: nowIso } : d,
      ),
      pointsOfMeasure: project.pointsOfMeasure.map((p) =>
        p.id === activePom.id && !p.linkedDrawingAnnotationIds.includes(nextAnnId)
          ? { ...p, linkedDrawingAnnotationIds: [...p.linkedDrawingAnnotationIds, nextAnnId] }
          : p,
      ),
      updatedAt: nowIso,
    });
    setPinning(false);
  };

  const paths = view === 'back' ? spec.backPaths : spec.frontPaths;

  return (
    <aside
      aria-label="Visual measurement guide"
      data-testid="measurement-diagram-panel"
      className="flex flex-col gap-3 rounded-card bg-raised p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="m-0 text-[15px] font-bold text-text">Where to measure</p>
          <p className="m-0 text-[15px] text-muted">
            {activePom ? `${activePom.pomCode} · ${activePom.name}` : spec.title}
          </p>
        </div>

        <div className="inline-flex rounded-button bg-wash p-0.5 text-[15px]">
          {mode === 'diagram' && (
            <>
              <button
                type="button"
                aria-pressed={view === 'front'}
                onClick={() => setView('front')}
                className={`min-h-11 cursor-pointer rounded-button px-3 font-semibold ${
                  view === 'front' ? 'bg-raised text-text' : 'text-muted'
                }`}
              >
                Front
              </button>
              <button
                type="button"
                aria-pressed={view === 'back'}
                onClick={() => setView('back')}
                className={`min-h-11 cursor-pointer rounded-button px-3 font-semibold ${
                  view === 'back' ? 'bg-raised text-text' : 'text-muted'
                }`}
              >
                Back
              </button>
            </>
          )}
          {customPhotoAssetId && (
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'photo' ? 'diagram' : 'photo'))}
              className="min-h-11 cursor-pointer rounded-button px-3 font-semibold text-text"
            >
              {mode === 'photo' ? 'Built-in diagram' : 'Your photo'}
            </button>
          )}
        </div>
      </div>

      {/* Interactive SVG Guide */}
      <div className="relative overflow-hidden rounded-card bg-surface">
        <svg
          viewBox={`0 0 ${spec.viewBoxWidth} ${spec.viewBoxHeight}`}
          role="img"
          aria-label={`Measurement guide showing ${activePom ? activePom.name : spec.title}`}
          onClick={handlePhotoClick}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && pinning) setPinning(false);
          }}
          className={`mx-auto block h-auto w-full max-w-[340px] select-none ${pinning ? 'cursor-crosshair' : ''}`}
        >
          <defs>
            <marker
              id="pom-arrow-active"
              viewBox="0 0 10 10"
              refX="5"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="var(--color-accent)" />
            </marker>
            <marker
              id="pom-arrow-muted"
              viewBox="0 0 10 10"
              refX="5"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 2 L 10 5 L 0 8 z" fill="var(--color-muted)" />
            </marker>
          </defs>

          {mode === 'photo' && customPhotoAssetId ? (
            <image
              href={`/api/v1/assets/${encodeURIComponent(customPhotoAssetId)}/download`}
              x={0}
              y={0}
              width={spec.viewBoxWidth}
              height={spec.viewBoxHeight}
              preserveAspectRatio="xMidYMid meet"
            />
          ) : (
            <g>
              {paths.map((p) => (
                <path
                  key={`${p.kind}-${p.d}`}
                  d={p.d}
                  fill={p.kind === 'outline' ? 'var(--color-raised)' : 'none'}
                  stroke="var(--color-text)"
                  strokeWidth={p.kind === 'outline' ? 2.4 : p.kind === 'trim' ? 2.2 : 1.2}
                  strokeDasharray={p.kind === 'dashed' ? '4 4' : undefined}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={p.kind === 'outline' ? 1 : p.kind === 'trim' ? 0.85 : 0.45}
                />
              ))}
            </g>
          )}

          {/* Render POM measurement callouts */}
          {rows.map((pom, idx) => {
            const isActive = pom.id === activePom?.id;
            if (mode === 'photo' && frontDrawing) {
              const ann = frontDrawing.annotations.find((a) => a.linkedPomId === pom.id);
              const px = ann
                ? Math.round(((ann.anchorX - (frontDrawing.artboard.width - 600) / 2) / 600) * spec.viewBoxWidth)
                : 40 + (idx % 5) * 70;
              const py = ann
                ? Math.round(((ann.anchorY - (frontDrawing.artboard.height - 620) / 2) / 620) * spec.viewBoxHeight)
                : 60 + Math.floor(idx / 5) * 60;
              return (
                <a
                  key={pom.id}
                  href={`#pom-${pom.id}`}
                  aria-label={pom.name}
                  onClick={(e) => {
                    e.preventDefault();
                    if (pinning) return;
                    e.stopPropagation();
                    onSelectPom(pom.id);
                  }}
                  className="cursor-pointer"
                >
                  <circle
                    cx={Math.max(20, Math.min(spec.viewBoxWidth - 20, px))}
                    cy={Math.max(20, Math.min(spec.viewBoxHeight - 20, py))}
                    r={isActive ? 14 : 10}
                    fill={isActive ? 'var(--color-accent)' : 'var(--color-text)'}
                    stroke="var(--color-raised)"
                    strokeWidth={2}
                  />
                  <text
                    x={Math.max(20, Math.min(spec.viewBoxWidth - 20, px))}
                    y={Math.max(20, Math.min(spec.viewBoxHeight - 20, py)) + 4}
                    textAnchor="middle"
                    fontSize={13}
                    fontWeight="bold"
                    fill="var(--color-raised)"
                  >
                    {idx + 1}
                  </text>
                </a>
              );
            }

            const line = resolvePomCalloutLine(project.style.categoryId, pom, idx);
            if (line.view !== view) return null;
            const midX = (line.x1 + line.x2) / 2;
            const midY = (line.y1 + line.y2) / 2;

            return (
              <a
                key={pom.id}
                href={`#pom-${pom.id}`}
                aria-label={pom.name}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onSelectPom(pom.id);
                }}
                className="cursor-pointer"
                style={{ opacity: isActive ? 1 : 0.32 }}
              >
                <line
                  x1={line.x1}
                  y1={line.y1}
                  x2={line.x2}
                  y2={line.y2}
                  stroke={isActive ? 'var(--color-accent)' : 'var(--color-muted)'}
                  strokeWidth={isActive ? 3.5 : 1.8}
                  markerStart={isActive ? 'url(#pom-arrow-active)' : 'url(#pom-arrow-muted)'}
                  markerEnd={isActive ? 'url(#pom-arrow-active)' : 'url(#pom-arrow-muted)'}
                />
                {isActive && (
                  <g>
                    <rect
                      x={Math.max(8, Math.min(spec.viewBoxWidth - 88, midX - 40))}
                      y={Math.max(8, Math.min(spec.viewBoxHeight - 28, midY - 12))}
                      width={80}
                      height={22}
                      rx={11}
                      fill="var(--color-text)"
                    />
                    <text
                      x={Math.max(48, Math.min(spec.viewBoxWidth - 48, midX))}
                      y={Math.max(23, Math.min(spec.viewBoxHeight - 13, midY + 4))}
                      textAnchor="middle"
                      fontSize={13}
                      fontFamily="monospace"
                      fontWeight="bold"
                      fill="var(--color-bg)"
                    >
                      {pom.pomCode}
                    </text>
                  </g>
                )}
              </a>
            );
          })}
        </svg>
      </div>

      {/* Upload your own photo/sketch & pin controls */}
      {!isReadOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/svg+xml"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              void handleUploadPhoto(file);
            }}
          />
          <Button size="small" variant="quiet" isDisabled={uploading} onPress={() => fileInputRef.current?.click()}>
            <Camera aria-hidden className="size-4" />
            {uploading ? 'Uploading…' : customPhotoAssetId ? 'Replace photo' : 'Upload your photo'}
          </Button>
          {mode === 'photo' && customPhotoAssetId && activePom && (
            <Button size="small" variant={pinning ? 'primary' : 'quiet'} onPress={() => setPinning((v) => !v)}>
              <Crosshair aria-hidden className="size-4" />
              {pinning ? `Click photo to place ${activePom.pomCode}` : `Pin ${activePom.pomCode}`}
            </Button>
          )}
          {customPhotoAssetId && (
            <Button size="small" variant="quiet" className="text-danger" onPress={handleRemovePhoto}>
              <Trash2 aria-hidden className="size-4" />
              Remove photo
            </Button>
          )}
        </div>
      )}

      {uploadError && (
        <p role="alert" className="m-0 text-[15px] text-danger">
          {uploadError}
        </p>
      )}
      <p className="m-0 text-[15px] text-muted">
        Click any arrow on the garment to jump to that measurement. Illustrative guide — your numbers govern production.
      </p>
    </aside>
  );
}
