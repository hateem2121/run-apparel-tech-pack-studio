import { Camera, Crosshair, Trash2 } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { PointOfMeasure, TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { resolveUploadMimeType } from '../../../services/browserUpload';
import {
  getCategoryDiagramSpec,
  mapDiagramPointToArtboard,
  resolvePomCalloutLine,
} from '../../art/measurementDiagrams';
import { Button } from '../../components/Button';
import { DrawingPreviewSurface } from '../../components/DrawingPreviewSurface';
import {
  clampArtboardPoint,
  cycleRovingFocusKey,
  getNudgeDelta,
  resolveRovingFocusKey,
} from '../drawings/canvasKeyboard';

export type MeasurementDiagramPanelProps = {
  project: TechPackProject;
  rows: PointOfMeasure[];
  activePom: PointOfMeasure | undefined;
  isReadOnly: boolean;
  /** When rendered inside a Sheet that already provides the "Where to measure" title and surface padding. */
  inSheet?: boolean;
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
  inSheet = false,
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

  const activeHtmAssetId = activePom?.htmLibraryAssetId;

  const [view, setView] = useState<'front' | 'back'>(activeLine?.view ?? 'front');
  const [mode, setMode] = useState<'htm' | 'diagram' | 'photo'>(
    activeHtmAssetId ? 'htm' : customPhotoAssetId ? 'photo' : 'diagram',
  );
  const [pinning, setPinning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [rovingPomId, setRovingPomId] = useState<string | null>(activePom?.id ?? null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [reticle, setReticle] = useState<{ x: number; y: number }>(() => ({
    x: Math.round(spec.viewBoxWidth / 2),
    y: Math.round(spec.viewBoxHeight / 2),
  }));
  const [liveMessage, setLiveMessage] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef(new Map<string, SVGGElement>());
  const reticleRef = useRef<SVGGElement | null>(null);

  const diagramCallouts = useMemo(() => {
    if (mode !== 'diagram') return [];
    const list: Array<{ pom: PointOfMeasure; idx: number; line: ReturnType<typeof resolvePomCalloutLine> }> = [];
    for (let idx = 0; idx < rows.length; idx += 1) {
      const pom = rows[idx];
      const line = resolvePomCalloutLine(project.style.categoryId, pom, idx);
      if (line.view === view) {
        list.push({ pom, idx, line });
      }
    }
    return list;
  }, [mode, rows, project.style.categoryId, view]);

  const visiblePomIds = useMemo(() => {
    if (mode === 'photo' && frontDrawing) {
      return rows.map((p) => p.id);
    }
    return diagramCallouts.map((item) => item.pom.id);
  }, [mode, frontDrawing, rows, diagramCallouts]);

  const activeFocusPomId = resolveRovingFocusKey(visiblePomIds, rovingPomId, activePom?.id ?? null);
  const activePomId = activePom?.id;
  const activeLineView = activeLine?.view;
  const latestActivePomRef = useRef(activePom);
  latestActivePomRef.current = activePom;
  const latestFrontDrawingRef = useRef(frontDrawing);
  latestFrontDrawingRef.current = frontDrawing;
  const latestReticleRef = useRef(reticle);
  latestReticleRef.current = reticle;

  useEffect(() => {
    void activePomId;
    if (activeLineView && mode === 'diagram') {
      setView(activeLineView);
    }
  }, [activePomId, activeLineView, mode]);

  const prevActivePomIdRef = useRef<string | undefined>(activePomId);
  useEffect(() => {
    if (prevActivePomIdRef.current !== activePomId) {
      prevActivePomIdRef.current = activePomId;
      if (activeHtmAssetId) {
        setMode('htm');
      } else if (mode === 'htm') {
        setMode(customPhotoAssetId ? 'photo' : 'diagram');
      }
    } else if (!activeHtmAssetId && mode === 'htm') {
      setMode(customPhotoAssetId ? 'photo' : 'diagram');
    }
  }, [activePomId, activeHtmAssetId, customPhotoAssetId, mode]);

  useEffect(() => {
    if (!customPhotoAssetId && mode === 'photo') {
      setMode(activeHtmAssetId ? 'htm' : 'diagram');
    }
  }, [customPhotoAssetId, activeHtmAssetId, mode]);

  useEffect(() => {
    const currentPom = latestActivePomRef.current;
    const currentDrawing = latestFrontDrawingRef.current;
    const currentReticle = latestReticleRef.current;
    if (pinning && mode === 'photo' && currentPom && activePomId && !isReadOnly) {
      const mapped = currentDrawing
        ? mapDiagramPointToArtboard(
            currentReticle.x,
            currentReticle.y,
            currentDrawing.artboard.width,
            currentDrawing.artboard.height,
          )
        : currentReticle;
      setLiveMessage(
        `Pinning mode active for ${currentPom.pomCode} at ${mapped.x}, ${mapped.y}. Use arrow keys to move, Enter to place, Escape to cancel.`,
      );
      requestAnimationFrame(() => reticleRef.current?.focus());
    }
  }, [pinning, mode, activePomId, isReadOnly]);

  const handleUploadPhoto = async (file: File | undefined) => {
    if (!file || !frontDrawing) return;
    setUploading(true);
    setUploadError(null);
    try {
      const { asset } = await techPackApiClient.uploadProjectAsset(project.id, {
        file,
        fileName: file.name,
        mimeType: resolveUploadMimeType(file),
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

  const commitPinAtDiagramPoint = (x: number, y: number) => {
    if (!pinning || isReadOnly || !activePom || !frontDrawing) return;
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
    setLiveMessage(`Pinned ${activePom.pomCode} at ${mapped.x}, ${mapped.y}.`);
    setPinning(false);
  };

  const handlePhotoClick = (event: MouseEvent<SVGSVGElement>) => {
    if (!pinning || isReadOnly || !activePom || !frontDrawing) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(((event.clientX - rect.left) / rect.width) * spec.viewBoxWidth);
    const y = Math.round(((event.clientY - rect.top) / rect.height) * spec.viewBoxHeight);
    commitPinAtDiagramPoint(x, y);
  };

  const focusPomItem = (pomId: string | null) => {
    if (!pomId) return;
    setRovingPomId(pomId);
    itemRefs.current.get(pomId)?.focus();
    const target = rows.find((r) => r.id === pomId);
    if (target) {
      setLiveMessage(`Focused ${target.pomCode}: ${target.name}.`);
    }
  };

  const handlePomKeyDown = (event: KeyboardEvent<SVGGElement>, pom: PointOfMeasure) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      if (pinning) return;
      onSelectPom(pom.id);
      setLiveMessage(`Selected measurement ${pom.pomCode}: ${pom.name}.`);
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'PageDown') {
      event.preventDefault();
      focusPomItem(cycleRovingFocusKey(visiblePomIds, pom.id, 1));
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'PageUp') {
      event.preventDefault();
      focusPomItem(cycleRovingFocusKey(visiblePomIds, pom.id, -1));
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusPomItem(visiblePomIds[0] ?? null);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusPomItem(visiblePomIds[visiblePomIds.length - 1] ?? null);
    }
  };

  const handleReticleKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setPinning(false);
      setLiveMessage('Pin placement cancelled.');
      return;
    }
    const delta = getNudgeDelta(event.key, 10, event.shiftKey, 2);
    if (delta) {
      event.preventDefault();
      const nextPt = clampArtboardPoint(
        { x: reticle.x + delta.dx, y: reticle.y + delta.dy },
        spec.viewBoxWidth,
        spec.viewBoxHeight,
      );
      setReticle(nextPt);
      const mapped = frontDrawing
        ? mapDiagramPointToArtboard(nextPt.x, nextPt.y, frontDrawing.artboard.width, frontDrawing.artboard.height)
        : nextPt;
      setLiveMessage(`Pin reticle at ${mapped.x}, ${mapped.y}.`);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      commitPinAtDiagramPoint(reticle.x, reticle.y);
    }
  };

  const paths = view === 'back' ? spec.backPaths : spec.frontPaths;

  return (
    <aside
      aria-label="Visual measurement guide"
      data-testid="measurement-diagram-panel"
      className={inSheet ? 'flex flex-col gap-3' : 'flex flex-col gap-3 rounded-card bg-raised p-4'}
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="measurement-diagram-live-region"
        className="sr-only text-label"
      >
        {liveMessage}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {!inSheet && <p className="m-0 text-label font-bold text-text">Where to measure</p>}
          <p className="m-0 text-label text-muted">
            {activePom ? `${activePom.pomCode} · ${activePom.name}` : spec.title}
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded-button bg-wash p-0.5 text-label">
          {activeHtmAssetId && (
            <button
              type="button"
              aria-pressed={mode === 'htm'}
              data-testid="diagram-tab-htm"
              onClick={() => {
                setMode('htm');
                setPinning(false);
              }}
              className={`min-h-11 cursor-pointer rounded-button px-3 font-semibold ${
                mode === 'htm' ? 'bg-raised text-text' : 'text-muted'
              }`}
            >
              HTM sketch
            </button>
          )}
          {(activeHtmAssetId || customPhotoAssetId) && (
            <button
              type="button"
              aria-pressed={mode === 'diagram'}
              data-testid="diagram-tab-garment"
              onClick={() => {
                setMode('diagram');
                setPinning(false);
              }}
              className={`min-h-11 cursor-pointer rounded-button px-3 font-semibold ${
                mode === 'diagram' ? 'bg-raised text-text' : 'text-muted'
              }`}
            >
              Garment diagram
            </button>
          )}
          {customPhotoAssetId && (
            <button
              type="button"
              aria-pressed={mode === 'photo'}
              data-testid="diagram-tab-photo"
              onClick={() => setMode('photo')}
              className={`min-h-11 cursor-pointer rounded-button px-3 font-semibold ${
                mode === 'photo' ? 'bg-raised text-text' : 'text-muted'
              }`}
            >
              Custom photo
            </button>
          )}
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
        </div>
      </div>

      {/* HTM Sketch View or Interactive SVG Guide */}
      {mode === 'htm' && activeHtmAssetId && activePom ? (
        <div
          className="relative flex flex-col items-center justify-center gap-3 overflow-hidden rounded-card bg-surface p-4"
          data-testid="measurement-htm-sketch-view"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="rounded-chip bg-wash px-2 py-0.5 font-mono text-meta text-muted">
              HTM SKETCH · {activePom.pomCode}
            </span>
            {activePom.libraryItemId && (
              <span className="font-mono text-meta text-muted">
                {activePom.syncMode === 'detached' ? 'Detached copy' : `Library v${activePom.libraryVersion ?? 1}`}
              </span>
            )}
          </div>
          <DrawingPreviewSurface
            src={techPackApiClient.getLibraryAssetDownloadUrl(activeHtmAssetId)}
            alt={`How-to-Measure sketch for ${activePom.pomCode} ${activePom.name}`}
            data-testid="measurement-htm-sketch-preview"
            className="mx-auto w-full max-w-[340px] rounded-button border border-line p-2"
            imgClassName="max-h-[320px] w-full object-contain"
          />
          {activePom.measurementMethod.trim() && (
            <p className="m-0 text-center text-label text-muted">{activePom.measurementMethod}</p>
          )}
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-card bg-surface">
          {/* biome-ignore lint/a11y/useSemanticElements: interactive SVG diagram groups pins/callouts */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: pointer click-to-pin; keyboard pinning uses the focusable reticle */}
          <svg
            viewBox={`0 0 ${spec.viewBoxWidth} ${spec.viewBoxHeight}`}
            role="group"
            aria-label={`Measurement guide for ${activePom ? activePom.name : spec.title}`}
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
              >
                <title>{`Measurement guide showing ${activePom ? activePom.name : spec.title}`}</title>
              </image>
            ) : (
              <g>
                <title>{`Measurement guide showing ${activePom ? activePom.name : spec.title}`}</title>
                {(() => {
                  const counts = new Map<string, number>();
                  return paths.map((p) => {
                    const base = `${p.kind}-${p.d}`;
                    const seen = (counts.get(base) ?? 0) + 1;
                    counts.set(base, seen);
                    return (
                      <path
                        key={seen > 1 ? `${base}#${seen}` : base}
                        d={p.d}
                        fill={p.kind === 'outline' ? 'var(--color-raised)' : 'none'}
                        stroke="var(--color-text)"
                        strokeWidth={p.kind === 'outline' ? 2.4 : p.kind === 'trim' ? 2.2 : 1.2}
                        strokeDasharray={p.kind === 'dashed' ? '4 4' : undefined}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity={p.kind === 'outline' ? 1 : p.kind === 'trim' ? 0.85 : 0.45}
                      />
                    );
                  });
                })()}
              </g>
            )}

            {/* Render POM measurement callouts */}
            {mode === 'photo' && frontDrawing
              ? rows.map((pom, idx) => {
                  const isActive = pom.id === activePom?.id;
                  const isFocused = focusedKey === pom.id;
                  const tabIdx = pinning ? -1 : activeFocusPomId === pom.id ? 0 : -1;
                  const ann = frontDrawing.annotations.find((a) => a.linkedPomId === pom.id);
                  const px = ann
                    ? Math.round(((ann.anchorX - (frontDrawing.artboard.width - 600) / 2) / 600) * spec.viewBoxWidth)
                    : 40 + (idx % 5) * 70;
                  const py = ann
                    ? Math.round(((ann.anchorY - (frontDrawing.artboard.height - 620) / 2) / 620) * spec.viewBoxHeight)
                    : 60 + Math.floor(idx / 5) * 60;
                  const cx = Math.max(20, Math.min(spec.viewBoxWidth - 20, px));
                  const cy = Math.max(20, Math.min(spec.viewBoxHeight - 20, py));
                  return (
                    // biome-ignore lint/a11y/useSemanticElements: SVG photo pin button cannot be replaced with HTML <button>
                    <g
                      key={pom.id}
                      ref={(el) => {
                        if (el) itemRefs.current.set(pom.id, el);
                        else itemRefs.current.delete(pom.id);
                      }}
                      data-measurement-photo-pin={pom.pomCode}
                      role="button"
                      tabIndex={tabIdx}
                      aria-pressed={isActive}
                      aria-label={`Measurement pin ${idx + 1}: ${pom.pomCode} ${pom.name}${isActive ? ', active' : ''}`}
                      onFocus={() => {
                        setRovingPomId(pom.id);
                        setFocusedKey(pom.id);
                      }}
                      onBlur={() => setFocusedKey((prev) => (prev === pom.id ? null : prev))}
                      onKeyDown={(e) => handlePomKeyDown(e, pom)}
                      onClick={(e) => {
                        if (pinning) return;
                        e.stopPropagation();
                        onSelectPom(pom.id);
                      }}
                      className="cursor-pointer outline-none"
                    >
                      <circle cx={cx} cy={cy} r={36} fill="transparent" />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isActive ? 14 : 10}
                        fill={isActive ? 'var(--color-accent)' : 'var(--color-text)'}
                        stroke="var(--color-raised)"
                        strokeWidth={2}
                      />
                      {isFocused && (
                        <circle
                          data-focus-ring="photo-pin"
                          cx={cx}
                          cy={cy}
                          r={isActive ? 19 : 15}
                          fill="none"
                          stroke="var(--color-focus)"
                          strokeWidth={3}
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
              : diagramCallouts.map(({ pom, line }) => {
                  const isActive = pom.id === activePom?.id;
                  const isFocused = focusedKey === pom.id;
                  const tabIdx = pinning ? -1 : activeFocusPomId === pom.id ? 0 : -1;
                  const midX = (line.x1 + line.x2) / 2;
                  const midY = (line.y1 + line.y2) / 2;
                  const minX = Math.min(line.x1, line.x2);
                  const minY = Math.min(line.y1, line.y2);

                  return (
                    // biome-ignore lint/a11y/useSemanticElements: SVG callout button cannot be replaced with HTML <button>
                    <g
                      key={pom.id}
                      ref={(el) => {
                        if (el) itemRefs.current.set(pom.id, el);
                        else itemRefs.current.delete(pom.id);
                      }}
                      data-measurement-callout={pom.pomCode}
                      role="button"
                      tabIndex={tabIdx}
                      aria-pressed={isActive}
                      aria-label={`Select measurement ${pom.pomCode}: ${pom.name}${isActive ? ', active' : ''}`}
                      onFocus={() => {
                        setRovingPomId(pom.id);
                        setFocusedKey(pom.id);
                      }}
                      onBlur={() => setFocusedKey((prev) => (prev === pom.id ? null : prev))}
                      onKeyDown={(e) => handlePomKeyDown(e, pom)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPom(pom.id);
                      }}
                      className="cursor-pointer outline-none"
                      opacity={isActive || isFocused ? 1 : 0.32}
                    >
                      <rect
                        x={Math.max(0, minX - 42)}
                        y={Math.max(0, minY - 42)}
                        width={Math.max(84, Math.abs(line.x2 - line.x1) + 84)}
                        height={Math.max(84, Math.abs(line.y2 - line.y1) + 84)}
                        fill="transparent"
                      />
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
                          x={Math.max(4, minX - 10)}
                          y={Math.max(4, minY - 10)}
                          width={Math.max(24, Math.abs(line.x2 - line.x1) + 20)}
                          height={Math.max(24, Math.abs(line.y2 - line.y1) + 20)}
                          rx={6}
                          fill="none"
                          stroke="var(--color-focus)"
                          strokeWidth={3}
                          pointerEvents="none"
                        />
                      )}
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
                    </g>
                  );
                })}

            {/* Keyboard placement reticle when photo pinning is active */}
            {pinning && mode === 'photo' && !isReadOnly && activePom && (
              // biome-ignore lint/a11y/useSemanticElements: SVG placement reticle requires <g transform>
              <g
                ref={reticleRef}
                data-testid="measurement-pin-reticle"
                data-reticle-x={reticle.x}
                data-reticle-y={reticle.y}
                role="button"
                tabIndex={0}
                aria-label={`Pin placement reticle for ${activePom.pomCode} at ${reticle.x}, ${reticle.y}. Use arrow keys to move, Enter to place, Escape to cancel.`}
                transform={`translate(${reticle.x}, ${reticle.y})`}
                className="cursor-crosshair outline-none"
                onFocus={() => setFocusedKey('reticle')}
                onBlur={() => setFocusedKey((prev) => (prev === 'reticle' ? null : prev))}
                onKeyDown={handleReticleKeyDown}
              >
                <circle r={32} fill="transparent" pointerEvents="none" />
                <circle
                  r={focusedKey === 'reticle' ? 18 : 14}
                  fill="none"
                  stroke="var(--color-focus)"
                  strokeWidth={3}
                  strokeDasharray="5,3"
                  pointerEvents="none"
                />
                <line
                  x1={-22}
                  y1={0}
                  x2={-6}
                  y2={0}
                  stroke="var(--color-focus)"
                  strokeWidth="2.5"
                  pointerEvents="none"
                />
                <line x1={6} y1={0} x2={22} y2={0} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
                <line
                  x1={0}
                  y1={-22}
                  x2={0}
                  y2={-6}
                  stroke="var(--color-focus)"
                  strokeWidth="2.5"
                  pointerEvents="none"
                />
                <line x1={0} y1={6} x2={0} y2={22} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
                <circle r={3} fill="var(--color-focus)" pointerEvents="none" />
              </g>
            )}
          </svg>
        </div>
      )}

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
