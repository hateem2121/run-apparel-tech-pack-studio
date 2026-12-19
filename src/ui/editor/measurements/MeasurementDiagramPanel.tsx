import { Camera, Crosshair, Trash2 } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointOfMeasure, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { blobToBase64 } from '../../../services/browserUpload';
import {
  getCategoryDiagramSpec,
  mapDiagramPointToArtboard,
  type PomCalloutCoords,
  resolvePomCalloutLine,
} from '../../art/measurementDiagrams';
import { Button, ToggleButton } from '../../components/Button';
import { parseMeasureInput } from '../../components/measureInput';
import { TechnicalDetailsDisclosure } from '../../components/TechnicalDetailsDisclosure';
import { TextField } from '../../components/TextField';
import { resolveCanvasKeyAction, useSvgCanvasKeyboard } from '../useSvgCanvasKeyboard';

const PHOTO_SPOT_PRESETS: ReadonlyArray<{ key: string; label: string; xFrac: number; yFrac: number }> = [
  { key: 'neck', label: 'Neck', xFrac: 0.5, yFrac: 0.18 },
  { key: 'chest', label: 'Chest', xFrac: 0.5, yFrac: 0.38 },
  { key: 'waist', label: 'Waist', xFrac: 0.5, yFrac: 0.58 },
  { key: 'hem', label: 'Hem', xFrac: 0.5, yFrac: 0.82 },
  { key: 'left_sleeve', label: 'Left sleeve', xFrac: 0.2, yFrac: 0.45 },
  { key: 'right_sleeve', label: 'Right sleeve', xFrac: 0.8, yFrac: 0.45 },
  { key: 'centre', label: 'Centre', xFrac: 0.5, yFrac: 0.5 },
];

const CalloutArrowItem = memo(function CalloutArrowItem({
  pomId,
  pomCode,
  pomName,
  line,
  viewBoxWidth,
  viewBoxHeight,
  isActive,
  isFocused,
  onSelect,
  onFocusKey,
  onBlurKey,
}: {
  pomId: string;
  pomCode: string;
  pomName: string;
  line: PomCalloutCoords;
  viewBoxWidth: number;
  viewBoxHeight: number;
  isActive: boolean;
  isFocused: boolean;
  onSelect(pomId: string): void;
  onFocusKey(key: string): void;
  onBlurKey(key: string): void;
}) {
  const midX = (line.x1 + line.x2) / 2;
  const midY = (line.y1 + line.y2) / 2;
  const minX = Math.min(line.x1, line.x2);
  const minY = Math.min(line.y1, line.y2);
  const lineW = Math.abs(line.x2 - line.x1);
  const lineH = Math.abs(line.y2 - line.y1);
  const minHitSize = Math.max(72, Math.ceil((46 * viewBoxWidth) / 220));
  const hitW = Math.max(lineW, minHitSize);
  const hitH = Math.max(lineH, minHitSize);
  const hitX = Math.max(0, Math.min(viewBoxWidth - hitW, midX - hitW / 2));
  const hitY = Math.max(0, Math.min(viewBoxHeight - hitH, midY - hitH / 2));
  const calloutKey = `callout:${pomId}`;

  return (
    // biome-ignore lint/a11y/useSemanticElements: SVG <g> uses role="button" per SVG-AAM; <button> is invalid inside <svg>
    <g
      data-diagram-callout={pomId}
      role="button"
      tabIndex={0}
      aria-label={`${pomCode}: ${pomName}`}
      aria-pressed={isActive}
      className="cursor-pointer outline-hidden"
      opacity={isActive || isFocused ? 1 : 0.32}
      onFocus={() => onFocusKey(calloutKey)}
      onBlur={() => onBlurKey(calloutKey)}
      onKeyDown={(event: KeyboardEvent<SVGGElement>) => {
        const action = resolveCanvasKeyAction(event, { step: 20 });
        if (action?.type !== 'activate') return;
        event.preventDefault();
        event.stopPropagation();
        onSelect(pomId);
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(pomId);
      }}
    >
      {(lineW < minHitSize || lineH < minHitSize) && (
        <rect
          x={hitX}
          y={hitY}
          width={hitW}
          height={hitH}
          fill="transparent"
          pointerEvents="none"
        />
      )}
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
      {isFocused && (
        <rect
          data-focus-ring="callout"
          x={minX - 10}
          y={minY - 10}
          width={Math.max(20, lineW + 20)}
          height={Math.max(20, lineH + 20)}
          rx={8}
          fill="none"
          stroke="var(--color-focus)"
          strokeWidth={3.5}
          pointerEvents="none"
        />
      )}
      {isActive && (
        <g>
          <rect
            x={Math.max(8, Math.min(viewBoxWidth - 88, midX - 40))}
            y={Math.max(8, Math.min(viewBoxHeight - 28, midY - 12))}
            width={80}
            height={22}
            rx={11}
            fill="var(--color-text)"
          />
          <text
            x={Math.max(48, Math.min(viewBoxWidth - 48, midX))}
            y={Math.max(23, Math.min(viewBoxHeight - 13, midY + 4))}
            textAnchor="middle"
            fontSize={13}
            fontFamily="monospace"
            fontWeight="bold"
            fill="var(--color-bg)"
          >
            {pomCode}
          </text>
        </g>
      )}
    </g>
  );
});

export type MeasurementDiagramPanelProps = {
  project: TechPackProject;
  rows: PointOfMeasure[];
  activePom: PointOfMeasure | undefined;
  isReadOnly: boolean;
  onSelectPom(pomId: string): void;
  onChangeProjectDraft(next: TechPackProject): void;
};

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

  const resolvedLines = useMemo(
    () => rows.map((pom, idx) => resolvePomCalloutLine(project.style.categoryId, pom, idx)),
    [project.style.categoryId, rows],
  );
  const activeIdx = activePom ? rows.findIndex((r) => r.id === activePom.id) : -1;
  const activeLine = activeIdx >= 0 ? resolvedLines[activeIdx] : null;

  const [view, setView] = useState<'front' | 'back'>(activeLine?.view ?? 'front');
  const [mode, setMode] = useState<'diagram' | 'photo'>(customPhotoAssetId ? 'photo' : 'diagram');
  const [pinning, setPinning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pinXInput, setPinXInput] = useState(String(Math.round(spec.viewBoxWidth / 2)));
  const [pinYInput, setPinYInput] = useState(String(Math.round(spec.viewBoxHeight / 2)));
  const fileInputRef = useRef<HTMLInputElement>(null);
  const onSelectPomRef = useRef(onSelectPom);
  onSelectPomRef.current = onSelectPom;
  const handleSelectPom = useCallback((pomId: string) => {
    onSelectPomRef.current(pomId);
  }, []);
  const keyboard = useSvgCanvasKeyboard();

  const activeLineView = activeLine?.view;
  const activePomId = activePom?.id;

  useEffect(() => {
    void activePomId;
    if (activeLineView && mode === 'diagram') {
      setView(activeLineView);
    }
  }, [activePomId, activeLineView, mode]);

  useEffect(() => {
    if (!customPhotoAssetId && mode === 'photo') {
      setMode('diagram');
    }
  }, [customPhotoAssetId, mode]);

  useEffect(() => {
    if (mode !== 'photo' || !frontDrawing || !activePomId) return;
    const ann = frontDrawing.annotations.find((a) => a.linkedPomId === activePomId);
    if (ann) {
      const px = Math.round(((ann.anchorX - (frontDrawing.artboard.width - 600) / 2) / 600) * spec.viewBoxWidth);
      const py = Math.round(((ann.anchorY - (frontDrawing.artboard.height - 620) / 2) / 620) * spec.viewBoxHeight);
      setPinXInput(String(Math.max(0, Math.min(spec.viewBoxWidth, px))));
      setPinYInput(String(Math.max(0, Math.min(spec.viewBoxHeight, py))));
    } else {
      setPinXInput(String(Math.round(spec.viewBoxWidth / 2)));
      setPinYInput(String(Math.round(spec.viewBoxHeight / 2)));
    }
  }, [activePomId, frontDrawing, mode, spec.viewBoxHeight, spec.viewBoxWidth]);

  const handleUploadPhoto = async (file: File | undefined) => {
    if (!file || !frontDrawing) return;
    setUploading(true);
    setUploadError(null);
    try {
      const { asset } = await techPackApiClient.uploadProjectAsset(project.id, {
        fileName: file.name,
        mimeType: file.type || 'image/png',
        contentBase64OrUtf8: await blobToBase64(file),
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

  const placePhotoPinAt = (rawX: number, rawY: number) => {
    if (isReadOnly || !activePom || !frontDrawing) return;
    const x = Math.max(0, Math.min(spec.viewBoxWidth, Math.round(rawX)));
    const y = Math.max(0, Math.min(spec.viewBoxHeight, Math.round(rawY)));
    const mapped = mapDiagramPointToArtboard(x, y, frontDrawing.artboard.width, frontDrawing.artboard.height);
    const nowIso = new Date().toISOString();

    const existingAnn = frontDrawing.annotations.find((a) => a.linkedPomId === activePom.id);
    const nextAnnId = existingAnn?.id ?? `ann_pom_${activePom.id}`;
    const nextAnnotations = existingAnn
      ? frontDrawing.annotations.map((a) =>
          a.id === existingAnn.id
            ? {
                ...a,
                anchorX: mapped.x,
                anchorY: mapped.y,
                targetX: Math.min(frontDrawing.artboard.width - 20, mapped.x + 80),
                targetY: mapped.y,
              }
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
    setPinXInput(String(x));
    setPinYInput(String(y));
    setPinning(false);
  };

  const handlePhotoClick = (event: MouseEvent<SVGSVGElement>) => {
    if (!pinning || isReadOnly || !activePom || !frontDrawing) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(((event.clientX - rect.left) / rect.width) * spec.viewBoxWidth);
    const y = Math.round(((event.clientY - rect.top) / rect.height) * spec.viewBoxHeight);
    placePhotoPinAt(x, y);
  };

  const visibleDiagramCallouts = useMemo(() => {
    if (mode !== 'diagram') return [];
    const byKey = new Map<string, { pom: PointOfMeasure; line: PomCalloutCoords }>();
    for (let idx = 0; idx < rows.length; idx += 1) {
      const pom = rows[idx];
      const line = resolvedLines[idx];
      if (line.view !== view) continue;
      const coordKey = `${line.x1},${line.y1},${line.x2},${line.y2}`;
      if (pom.id === activePom?.id || !byKey.has(coordKey)) {
        byKey.set(coordKey, { pom, line });
      }
    }
    return [...byKey.values()];
  }, [activePom?.id, mode, resolvedLines, rows, view]);
  const paths = view === 'back' ? spec.backPaths : spec.frontPaths;
  const silhouetteGroup = useMemo(
    () => (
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
    ),
    [paths],
  );

  return (
    <aside
      aria-label="Visual measurement guide"
      data-testid="measurement-diagram-panel"
      className="flex flex-col gap-3 rounded-card bg-raised p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="m-0 text-label font-bold text-text">Where to measure</p>
          <p className="m-0 text-label text-muted">
            {activePom ? `${activePom.pomCode} · ${activePom.name}` : spec.title}
          </p>
        </div>

        <div className="inline-flex rounded-button bg-wash p-0.5 text-label">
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
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard pin placement is provided via the preset spots and coordinate inputs below */}
        {/* biome-ignore lint/a11y/useSemanticElements: SVG root uses role="group" per SVG-AAM; <fieldset> is invalid for SVG */}
        <svg
          viewBox={`0 0 ${spec.viewBoxWidth} ${spec.viewBoxHeight}`}
          role="group"
          aria-label={`Measurement guide showing ${activePom ? activePom.name : spec.title}`}
          onClick={handlePhotoClick}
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
            silhouetteGroup
          )}

          {/* Render POM measurement callouts */}
          {mode === 'photo' && frontDrawing
            ? rows.map((pom, idx) => {
                const isActive = pom.id === activePom?.id;
                const ann = frontDrawing.annotations.find((a) => a.linkedPomId === pom.id);
                const px = ann
                  ? Math.round(((ann.anchorX - (frontDrawing.artboard.width - 600) / 2) / 600) * spec.viewBoxWidth)
                  : 40 + (idx % 5) * 70;
                const py = ann
                  ? Math.round(((ann.anchorY - (frontDrawing.artboard.height - 620) / 2) / 620) * spec.viewBoxHeight)
                  : 60 + Math.floor(idx / 5) * 60;
                const cx = Math.max(20, Math.min(spec.viewBoxWidth - 20, px));
                const cy = Math.max(20, Math.min(spec.viewBoxHeight - 20, py));
                const pinKey = `photo-pin:${pom.id}`;
                const pinFocused = keyboard.isFocused(pinKey);
                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: keyboard.getInteractiveProps() spreads role="button", tabIndex={0}, and onKeyDown
                  <g
                    key={pom.id}
                    data-photo-pin={pom.id}
                    className="cursor-pointer outline-hidden"
                    {...keyboard.getInteractiveProps(pinKey, {
                      label: `Pin ${idx + 1}: ${pom.pomCode} ${pom.name}`,
                      pressed: isActive,
                      onActivate: () => onSelectPom(pom.id),
                    })}
                    onClick={(e) => {
                      if (pinning) return;
                      e.stopPropagation();
                      onSelectPom(pom.id);
                    }}
                  >
                    <circle cx={cx} cy={cy} r={48} fill="transparent" pointerEvents="none" />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={isActive ? 14 : 10}
                      fill={isActive ? 'var(--color-accent)' : 'var(--color-text)'}
                      stroke="var(--color-raised)"
                      strokeWidth={2}
                    />
                    {pinFocused && (
                      <circle
                        data-focus-ring="photo-pin"
                        cx={cx}
                        cy={cy}
                        r={isActive ? 19 : 15}
                        fill="none"
                        stroke="var(--color-focus)"
                        strokeWidth={3.5}
                        pointerEvents="none"
                      />
                    )}
                    <text
                      x={cx}
                      y={cy + 4}
                      textAnchor="middle"
                      fontSize={13}
                      fontWeight="bold"
                      fill="var(--color-raised)"
                      pointerEvents="none"
                    >
                      {idx + 1}
                    </text>
                  </g>
                );
              })
            : visibleDiagramCallouts.map(({ pom, line }) => {
                const isActive = pom.id === activePom?.id;
                const calloutKey = `callout:${pom.id}`;

                return (
                  <CalloutArrowItem
                    key={pom.id}
                    pomId={pom.id}
                    pomCode={pom.pomCode}
                    pomName={pom.name}
                    line={line}
                    viewBoxWidth={spec.viewBoxWidth}
                    viewBoxHeight={spec.viewBoxHeight}
                    isActive={isActive}
                    isFocused={keyboard.isFocused(calloutKey)}
                    onSelect={handleSelectPom}
                    onFocusKey={keyboard.setFocusedKey}
                    onBlurKey={keyboard.clearFocusedKey}
                  />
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
            <ToggleButton
              size="small"
              variant={pinning ? 'primary' : 'quiet'}
              isSelected={pinning}
              onChange={setPinning}
            >
              <Crosshair aria-hidden className="size-4" />
              {pinning ? `Click photo to place ${activePom.pomCode}` : `Pin ${activePom.pomCode}`}
            </ToggleButton>
          )}
          {customPhotoAssetId && (
            <Button size="small" variant="quiet" className="text-danger" onPress={handleRemovePhoto}>
              <Trash2 aria-hidden className="size-4" />
              Remove photo
            </Button>
          )}
        </div>
      )}

      {!isReadOnly && mode === 'photo' && customPhotoAssetId && activePom && (
        <TechnicalDetailsDisclosure
          key={pinning ? 'photo-pin-open' : 'photo-pin-closed'}
          defaultOpen={pinning}
          title={`Place ${activePom.pomCode} by spot or coordinates`}
        >
          <div className="flex flex-col gap-3">
            <fieldset className="flex flex-wrap gap-2" aria-label={`Preset spots for ${activePom.pomCode}`}>
              {PHOTO_SPOT_PRESETS.map((spot) => (
                <Button
                  key={spot.key}
                  size="small"
                  onPress={() =>
                    placePhotoPinAt(
                      Math.round(spec.viewBoxWidth * spot.xFrac),
                      Math.round(spec.viewBoxHeight * spot.yFrac),
                    )
                  }
                >
                  {spot.label}
                </Button>
              ))}
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              <TextField
                label={`Pin X (0–${spec.viewBoxWidth})`}
                inputMode="numeric"
                value={pinXInput}
                onChange={setPinXInput}
              />
              <TextField
                label={`Pin Y (0–${spec.viewBoxHeight})`}
                inputMode="numeric"
                value={pinYInput}
                onChange={setPinYInput}
              />
            </div>
            <div>
              <Button
                size="small"
                onPress={() => {
                  const px = parseMeasureInput(pinXInput, false);
                  const py = parseMeasureInput(pinYInput, false);
                  const x = !('error' in px) && px.value !== null ? px.value : Math.round(spec.viewBoxWidth / 2);
                  const y = !('error' in py) && py.value !== null ? py.value : Math.round(spec.viewBoxHeight / 2);
                  placePhotoPinAt(x, y);
                }}
              >
                Place {activePom.pomCode} at coordinates
              </Button>
            </div>
          </div>
        </TechnicalDetailsDisclosure>
      )}

      {uploadError && (
        <p role="alert" className="m-0 text-label text-danger">
          {uploadError}
        </p>
      )}
      <p className="m-0 text-label text-muted">
        Click any arrow on the garment to jump to that measurement. Illustrative guide — your numbers govern production.
      </p>
    </aside>
  );
}
