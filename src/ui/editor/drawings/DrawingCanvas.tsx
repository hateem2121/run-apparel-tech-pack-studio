import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { DrawingAnnotation, TechnicalDrawingDoc, TechPackProject } from '../../../domain/schemas';
import {
  buildSvgPathFromAnchorPoints,
  drawingDocumentService,
  getSeamDashArray,
  snapCoordinateToGrid,
  vectorCadOperations,
} from '../../../services/drawingAdapter';
import { ScrollableRegion } from '../../components/ScrollableRegion';
import {
  clampArtboardPoint,
  cycleRovingFocusKey,
  type DrawingCanvasEntity,
  deleteDrawingObjectByKeyboard,
  getDrawingCanvasEntities,
  getNudgeDelta,
  nudgeDrawingEntity,
  objectEntityKey,
  pinAnchorEntityKey,
  pinTargetEntityKey,
  resolveRovingFocusKey,
} from './canvasKeyboard';

export type SimpleDrawingTool = 'select' | 'pin' | 'text' | 'add_line' | 'add_rect' | 'add_ellipse';

const TOOL_LABELS: Record<Exclude<SimpleDrawingTool, 'select'>, string> = {
  pin: 'callout pin',
  text: 'note',
  add_line: 'seam line',
  add_rect: 'rectangle',
  add_ellipse: 'ellipse',
};

export type DrawingCanvasProps = {
  project: TechPackProject;
  drawing: TechnicalDrawingDoc;
  activeTool: SimpleDrawingTool;
  activeLayerId: string;
  zoomPercent: number;
  isReadOnly: boolean;
  selectedPinId: string | null;
  selectedObjectIds: string[];
  onSelectPin(pinId: string | null): void;
  onSelectObjects(ids: string[]): void;
  onSpotChosen(
    coords: { anchorX: number; anchorY: number; targetX: number; targetY: number },
    kind: 'pin' | 'text',
  ): void;
  onCommitDrawing(next: TechnicalDrawingDoc): void;
};

type Point = { x: number; y: number };
type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se' | 'start' | 'end';
type Gesture =
  | {
      mode: 'move_pin';
      pinId: string;
      endpoint: 'anchor' | 'target';
      pointerId: number;
      startClient: Point;
      drawing: TechnicalDrawingDoc;
      moved: boolean;
    }
  | {
      mode: 'move_object';
      objectId: string;
      pointerId: number;
      startClient: Point;
      start: Point;
      drawing: TechnicalDrawingDoc;
      moved: boolean;
    }
  | {
      mode: 'resize_object';
      objectId: string;
      handle: ResizeHandle;
      pointerId: number;
      startClient: Point;
      originBounds: { x: number; y: number; width: number; height: number; x2?: number; y2?: number };
      drawing: TechnicalDrawingDoc;
      moved: boolean;
    }
  | {
      mode: 'place';
      pointerId: number;
      startClient: Point;
      start: Point;
      drawing: TechnicalDrawingDoc;
      moved: boolean;
    };

export function DrawingCanvas({
  project,
  drawing,
  activeTool,
  activeLayerId,
  zoomPercent,
  isReadOnly,
  selectedPinId,
  selectedObjectIds,
  onSelectPin,
  onSelectObjects,
  onSpotChosen,
  onCommitDrawing,
}: DrawingCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const entityRefs = useRef(new Map<string, SVGGElement>());
  const reticleRef = useRef<SVGGElement | null>(null);
  const [preview, setPreview] = useState<TechnicalDrawingDoc | null>(null);
  const [rovingFocusKey, setRovingFocusKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');

  const shown = preview ?? drawing;
  const artW = shown.artboard?.width || 1000;
  const artH = shown.artboard?.height || 620;
  const gridStep = shown.artboard?.gridSize || 20;
  const sortedLayers = shown.layers.toSorted((a, b) => a.order - b.order);
  const visibleObjectsByLayer = new Map<string, TechnicalDrawingDoc['vectorObjects']>();
  for (const obj of shown.vectorObjects) {
    if (!obj.visible) continue;
    const list = visibleObjectsByLayer.get(obj.layerId);
    if (list) {
      list.push(obj);
    } else {
      visibleObjectsByLayer.set(obj.layerId, [obj]);
    }
  }
  const placing = activeTool !== 'select';

  const [reticle, setReticle] = useState<Point>(() => ({
    x: Math.round(artW / 2),
    y: Math.round(artH / 2),
  }));

  const entities = useMemo(() => getDrawingCanvasEntities(shown), [shown]);
  const entityKeys = useMemo(() => entities.map((e) => e.key), [entities]);
  const entityByKey = useMemo(() => new Map(entities.map((e) => [e.key, e])), [entities]);

  const preferredKey = selectedPinId
    ? pinTargetEntityKey(selectedPinId)
    : selectedObjectIds[0]
      ? objectEntityKey(selectedObjectIds[0])
      : null;

  const activeFocusKey = resolveRovingFocusKey(entityKeys, rovingFocusKey, preferredKey);
  const latestReticleRef = useRef(reticle);
  latestReticleRef.current = reticle;

  useEffect(() => {
    setReticle((prev) => clampArtboardPoint(prev, artW, artH));
  }, [artW, artH]);

  useEffect(() => {
    if (placing && !isReadOnly) {
      const current = latestReticleRef.current;
      setLiveMessage(
        `Placement mode active for ${TOOL_LABELS[activeTool]}. Reticle at ${current.x}, ${current.y}. Use arrow keys to move and Enter to place.`,
      );
    }
  }, [activeTool, placing, isReadOnly]);

  const focusEntityByKey = (key: string | null, announce = true) => {
    if (!key) return;
    setRovingFocusKey(key);
    const el = entityRefs.current.get(key);
    el?.focus();
    if (announce) {
      const target = entityByKey.get(key);
      if (target) {
        setLiveMessage(`Focused ${target.label} at ${target.x}, ${target.y}.`);
      }
    }
  };

  const toArtboard = (clientX: number, clientY: number): Point => {
    const svg = svgRef.current;
    if (!svg) return { x: Math.round(artW / 2), y: Math.round(artH / 2) };
    const rect = svg.getBoundingClientRect();
    const rawX = ((clientX - rect.left) / Math.max(1, rect.width)) * artW;
    const rawY = ((clientY - rect.top) / Math.max(1, rect.height)) * artH;
    const snap = drawing.artboard?.snapToGrid ?? true;
    const grid = drawing.artboard?.gridSize || 20;
    return {
      x: Math.max(0, Math.min(artW, snapCoordinateToGrid(rawX, grid, snap))),
      y: Math.max(0, Math.min(artH, snapCoordinateToGrid(rawY, grid, snap))),
    };
  };

  const applyDrag = (
    gesture: Gesture,
    pt: Point,
    options?: { deferRehydration?: boolean; skipValidation?: boolean },
  ): TechnicalDrawingDoc | null => {
    if (gesture.mode === 'move_pin') {
      const ann = gesture.drawing.annotations.find((a) => a.id === gesture.pinId);
      if (!ann) return null;
      return drawingDocumentService.addOrUpdateAnnotation(
        gesture.drawing,
        {
          ...ann,
          ...(gesture.endpoint === 'anchor' ? { anchorX: pt.x, anchorY: pt.y } : { targetX: pt.x, targetY: pt.y }),
        },
        options,
      );
    }
    if (gesture.mode === 'move_object') {
      const obj = gesture.drawing.vectorObjects.find((o) => o.id === gesture.objectId);
      if (!obj || obj.locked) return null;
      const dx = pt.x - gesture.start.x;
      const dy = pt.y - gesture.start.y;
      return dx || dy
        ? vectorCadOperations.transformObjects(gesture.drawing, [obj.id], { dx, dy }, undefined, options)
        : null;
    }
    if (gesture.mode === 'resize_object') {
      const obj = gesture.drawing.vectorObjects.find((o) => o.id === gesture.objectId);
      if (!obj || obj.locked) return null;
      const { originBounds, handle } = gesture;
      if (handle === 'start' || handle === 'end') {
        const x1 = handle === 'start' ? pt.x : originBounds.x;
        const y1 = handle === 'start' ? pt.y : originBounds.y;
        const x2 = handle === 'end' ? pt.x : (originBounds.x2 ?? originBounds.x + originBounds.width);
        const y2 = handle === 'end' ? pt.y : (originBounds.y2 ?? originBounds.y + originBounds.height);
        if (Math.hypot(x2 - x1, y2 - y1) < 4) return null;
        return vectorCadOperations.resizeObject(gesture.drawing, obj.id, { x: x1, y: y1, x2, y2 });
      }
      const left = originBounds.x;
      const top = originBounds.y;
      const right = originBounds.x + originBounds.width;
      const bottom = originBounds.y + originBounds.height;
      let nextX = left;
      let nextY = top;
      let nextW = originBounds.width;
      let nextH = originBounds.height;
      if (handle === 'se') {
        nextW = Math.max(4, pt.x - left);
        nextH = Math.max(4, pt.y - top);
      } else if (handle === 'nw') {
        nextX = Math.min(right - 4, pt.x);
        nextY = Math.min(bottom - 4, pt.y);
        nextW = Math.max(4, right - nextX);
        nextH = Math.max(4, bottom - nextY);
      } else if (handle === 'ne') {
        nextY = Math.min(bottom - 4, pt.y);
        nextW = Math.max(4, pt.x - left);
        nextH = Math.max(4, bottom - nextY);
      } else if (handle === 'sw') {
        nextX = Math.min(right - 4, pt.x);
        nextW = Math.max(4, right - nextX);
        nextH = Math.max(4, pt.y - top);
      }
      return vectorCadOperations.resizeObject(gesture.drawing, obj.id, {
        x: nextX,
        y: nextY,
        width: nextW,
        height: nextH,
      });
    }
    return null;
  };

  const buildDraggedPlacementDoc = (
    baseDrawing: TechnicalDrawingDoc,
    start: Point,
    current: Point,
  ): TechnicalDrawingDoc | null => {
    const layer = baseDrawing.layers.find((l) => l.id === activeLayerId);
    if (!layer?.visible || layer.locked) return null;
    if (activeTool === 'add_line') {
      if (Math.hypot(current.x - start.x, current.y - start.y) < 4) return null;
      return vectorCadOperations.addVectorShape(baseDrawing, {
        kind: 'line',
        name: `Seam line (${start.x}, ${start.y})`,
        layerId: activeLayerId,
        x: start.x,
        y: start.y,
        width: Math.abs(current.x - start.x),
        height: Math.abs(current.y - start.y),
        x2: current.x,
        y2: current.y,
        seamStyle: 'single_needle_topstitch',
      });
    }
    if (activeTool === 'add_rect') {
      const x = Math.min(start.x, current.x);
      const y = Math.min(start.y, current.y);
      const width = Math.max(4, Math.abs(current.x - start.x));
      const height = Math.max(4, Math.abs(current.y - start.y));
      return vectorCadOperations.addVectorShape(baseDrawing, {
        kind: 'rect',
        name: `Pocket or panel (${x}, ${y})`,
        layerId: activeLayerId,
        x,
        y,
        width,
        height,
        radius: 2,
        seamStyle: 'single_needle_topstitch',
      });
    }
    if (activeTool === 'add_ellipse') {
      const x = Math.min(start.x, current.x);
      const y = Math.min(start.y, current.y);
      const width = Math.max(4, Math.abs(current.x - start.x));
      const height = Math.max(4, Math.abs(current.y - start.y));
      return vectorCadOperations.addVectorShape(baseDrawing, {
        kind: 'ellipse',
        name: `Detail oval (${x}, ${y})`,
        layerId: activeLayerId,
        x,
        y,
        width,
        height,
        seamStyle: 'solid_contour',
      });
    }
    return null;
  };

  const placeAt = (pt: Point) => {
    if (isReadOnly) return;
    if (activeTool === 'pin' || activeTool === 'text') {
      onSpotChosen(
        {
          anchorX: pt.x,
          anchorY: pt.y,
          targetX: Math.min(artW - 36, pt.x + 110),
          targetY: Math.max(36, pt.y - 48),
        },
        activeTool,
      );
      setLiveMessage(`Placed ${TOOL_LABELS[activeTool]} at ${pt.x}, ${pt.y}.`);
      return;
    }
    const layer = drawing.layers.find((l) => l.id === activeLayerId);
    if (!layer?.visible || layer.locked) {
      setLiveMessage('Active layer is locked or hidden. Cannot place shape.');
      return;
    }
    if (activeTool === 'add_line') {
      const next = vectorCadOperations.addVectorShape(drawing, {
        kind: 'line',
        name: `Seam line (${pt.x}, ${pt.y})`,
        layerId: activeLayerId,
        x: Math.max(0, pt.x - 80),
        y: pt.y,
        width: 160,
        height: 0,
        x2: Math.min(artW, pt.x + 80),
        y2: pt.y,
        seamStyle: 'single_needle_topstitch',
      });
      onCommitDrawing(next);
      setLiveMessage(`Placed seam line at ${pt.x}, ${pt.y}.`);
      return;
    }
    if (activeTool === 'add_rect') {
      const next = vectorCadOperations.addVectorShape(drawing, {
        kind: 'rect',
        name: `Pocket or panel (${pt.x}, ${pt.y})`,
        layerId: activeLayerId,
        x: pt.x - 50,
        y: pt.y - 40,
        width: 100,
        height: 80,
        radius: 2,
        seamStyle: 'single_needle_topstitch',
      });
      onCommitDrawing(next);
      setLiveMessage(`Placed rectangle at ${pt.x}, ${pt.y}.`);
      return;
    }
    if (activeTool === 'add_ellipse') {
      const next = vectorCadOperations.addVectorShape(drawing, {
        kind: 'ellipse',
        name: `Detail oval (${pt.x}, ${pt.y})`,
        layerId: activeLayerId,
        x: pt.x - 30,
        y: pt.y - 30,
        width: 60,
        height: 60,
        seamStyle: 'solid_contour',
      });
      onCommitDrawing(next);
      setLiveMessage(`Placed ellipse at ${pt.x}, ${pt.y}.`);
    }
  };

  const handleEntityKeyDown = (event: KeyboardEvent<SVGGElement>, entity: DrawingCanvasEntity) => {
    if (event.key === 'PageDown' || event.key === ']') {
      event.preventDefault();
      focusEntityByKey(cycleRovingFocusKey(entityKeys, entity.key, 1));
      return;
    }
    if (event.key === 'PageUp' || event.key === '[') {
      event.preventDefault();
      focusEntityByKey(cycleRovingFocusKey(entityKeys, entity.key, -1));
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusEntityByKey(entityKeys[0] ?? null);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusEntityByKey(entityKeys[entityKeys.length - 1] ?? null);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (entity.kind === 'object') {
        onSelectPin(null);
        onSelectObjects([entity.id]);
      } else {
        onSelectObjects([]);
        onSelectPin(entity.pinId);
      }
      setLiveMessage(`Selected ${entity.label} at ${entity.x}, ${entity.y}.`);
      return;
    }

    const delta = getNudgeDelta(event.key, gridStep, event.shiftKey);
    if (delta) {
      event.preventDefault();
      if (entity.kind === 'object') {
        onSelectPin(null);
        onSelectObjects([entity.id]);
      } else {
        onSelectObjects([]);
        onSelectPin(entity.pinId);
      }
      const { next, announcement } = nudgeDrawingEntity(drawing, entity, delta.dx, delta.dy, isReadOnly);
      if (next) onCommitDrawing(next);
      setLiveMessage(announcement);
      return;
    }

    if ((event.key === 'Delete' || event.key === 'Backspace') && entity.kind === 'object') {
      event.preventDefault();
      const { next, announcement } = deleteDrawingObjectByKeyboard(drawing, entity.id, isReadOnly);
      setLiveMessage(announcement);
      if (next) {
        const remainingKeys = entityKeys.filter((k) => k !== entity.key);
        const currentIdx = entityKeys.indexOf(entity.key);
        const nextFocusKey = remainingKeys[Math.min(currentIdx, remainingKeys.length - 1)] ?? null;
        onCommitDrawing(next);
        onSelectObjects(selectedObjectIds.filter((id) => id !== entity.id));
        if (nextFocusKey) {
          setRovingFocusKey(nextFocusKey);
          requestAnimationFrame(() => entityRefs.current.get(nextFocusKey)?.focus());
        }
      }
    }
  };

  const handleReticleKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    const delta = getNudgeDelta(event.key, gridStep, event.shiftKey);
    if (delta) {
      event.preventDefault();
      const nextPt = clampArtboardPoint({ x: reticle.x + delta.dx, y: reticle.y + delta.dy }, artW, artH);
      setReticle(nextPt);
      setLiveMessage(`Placement reticle at ${nextPt.x}, ${nextPt.y}.`);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      placeAt(reticle);
    }
  };

  const clearGesture = (pointerId?: number): Gesture | null => {
    const g = gestureRef.current;
    if (!g || (pointerId !== undefined && g.pointerId !== pointerId)) return null;
    gestureRef.current = null;
    setPreview(null);
    if (svgRef.current?.hasPointerCapture(g.pointerId)) {
      svgRef.current.releasePointerCapture(g.pointerId);
    }
    return g;
  };

  const isPinBroken = (ann: DrawingAnnotation) =>
    (Boolean(ann.linkedPomId) && !project.pointsOfMeasure.some((p) => p.id === ann.linkedPomId)) ||
    (Boolean(ann.linkedBomId) && !project.bomEntries.some((b) => b.id === ann.linkedBomId)) ||
    (Boolean(ann.linkedConstructionId) && !project.constructionSpecs.some((c) => c.id === ann.linkedConstructionId));

  return (
    <ScrollableRegion
      aria-label={`${drawing.title} drawing viewport`}
      fadeSurface="wash"
      className="rounded-card bg-wash p-3"
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="drawing-canvas-live-region"
        className="sr-only text-label"
      >
        {liveMessage}
      </div>
      <div className="mx-auto rounded-card bg-raised" style={{ width: `${zoomPercent}%` }}>
        {/* biome-ignore lint/a11y/useSemanticElements: interactive SVG canvas groups shapes/pins */}
        <svg
          ref={svgRef}
          data-testid="vector-cad-svg-canvas"
          role="group"
          aria-label={`${drawing.title} drawing canvas`}
          viewBox={`0 0 ${artW} ${artH}`}
          className={`block h-auto w-full select-none ${placing ? 'cursor-crosshair' : 'cursor-default'}`}
          onPointerDown={(e) => {
            if (isReadOnly || !e.isPrimary || e.button !== 0) return;
            if (!placing) return;
            svgRef.current?.setPointerCapture(e.pointerId);
            gestureRef.current = {
              mode: 'place',
              pointerId: e.pointerId,
              startClient: { x: e.clientX, y: e.clientY },
              start: toArtboard(e.clientX, e.clientY),
              drawing,
              moved: false,
            };
          }}
          onPointerMove={(e) => {
            const g = gestureRef.current;
            if (!g || e.pointerId !== g.pointerId) return;
            g.moved ||= Math.hypot(e.clientX - g.startClient.x, e.clientY - g.startClient.y) >= 4;
            if (!g.moved) return;
            const pt = toArtboard(e.clientX, e.clientY);
            if (g.mode === 'place') {
              if (activeTool === 'add_line' || activeTool === 'add_rect' || activeTool === 'add_ellipse') {
                const next = buildDraggedPlacementDoc(g.drawing, g.start, pt);
                if (next) setPreview(next);
              }
              return;
            }
            const next = applyDrag(g, pt, { deferRehydration: true });
            if (next) setPreview(next);
          }}
          onPointerUp={(e) => {
            const g = clearGesture(e.pointerId);
            if (!g || isReadOnly) return;
            const moved = g.moved || Math.hypot(e.clientX - g.startClient.x, e.clientY - g.startClient.y) >= 4;
            if (g.mode === 'place') {
              if (!moved) {
                placeAt(g.start);
              } else if (activeTool === 'add_line' || activeTool === 'add_rect' || activeTool === 'add_ellipse') {
                const next = buildDraggedPlacementDoc(g.drawing, g.start, toArtboard(e.clientX, e.clientY));
                if (next) {
                  onCommitDrawing(next);
                  const created = next.vectorObjects[next.vectorObjects.length - 1];
                  if (created) onSelectObjects([created.id]);
                }
              }
            } else if (moved) {
              const next = applyDrag(g, toArtboard(e.clientX, e.clientY), {
                deferRehydration: true,
                skipValidation: false,
              });
              if (next) onCommitDrawing(next);
            }
          }}
          onPointerCancel={(e) => clearGesture(e.pointerId)}
          onLostPointerCapture={(e) => clearGesture(e.pointerId)}
        >
          <defs>
            <pattern
              id="studio-drawing-grid"
              width={shown.artboard?.gridSize || 20}
              height={shown.artboard?.gridSize || 20}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${shown.artboard?.gridSize || 20} 0 L 0 0 0 ${shown.artboard?.gridSize || 20}`}
                fill="none"
                stroke="var(--color-line)"
                strokeWidth="0.75"
              />
            </pattern>
          </defs>

          <rect width={artW} height={artH} fill="var(--color-raised)" />
          {shown.artboard?.showGrid && <rect width={artW} height={artH} fill="url(#studio-drawing-grid)" />}

          {shown.backgroundAssetId && (
            <image
              href={`/api/v1/assets/${encodeURIComponent(shown.backgroundAssetId)}/download`}
              x={24}
              y={24}
              width={artW - 48}
              height={artH - 48}
              preserveAspectRatio="xMidYMid meet"
              opacity={0.95}
              pointerEvents="none"
            />
          )}

          {shown.artboard?.showCenterGuide && (
            <line
              x1={artW / 2}
              y1={16}
              x2={artW / 2}
              y2={artH - 16}
              stroke="var(--color-muted)"
              strokeWidth="1.2"
              strokeDasharray="6,4"
              opacity="0.55"
              pointerEvents="none"
            />
          )}

          {sortedLayers
            .filter((layer) => layer.visible)
            .map((layer) => {
              const objects = visibleObjectsByLayer.get(layer.id) ?? [];
              return (
                <g key={layer.id} opacity={layer.opacity}>
                  {objects.map((obj) => {
                    const isSelected = selectedObjectIds.includes(obj.id);
                    const entityKey = objectEntityKey(obj.id);
                    const entity = entityByKey.get(entityKey);
                    const isFocused = focusedKey === entityKey;
                    const isLocked = Boolean(layer.locked || obj.locked);
                    const dash = getSeamDashArray(obj.seamStyle);
                    const cx = obj.x + obj.width / 2;
                    const cy = obj.y + obj.height / 2;
                    const minTarget = 192;
                    const targetW = Math.max(obj.width, minTarget);
                    const targetH = Math.max(obj.height, minTarget);
                    const transforms: string[] = [];
                    if (obj.rotation !== 0) transforms.push(`rotate(${obj.rotation} ${cx} ${cy})`);
                    if (obj.flipX || obj.flipY) {
                      transforms.push(
                        `translate(${cx} ${cy}) scale(${obj.flipX ? -1 : 1} ${obj.flipY ? -1 : 1}) translate(${-cx} ${-cy})`,
                      );
                    }
                    const transform = transforms.length ? transforms.join(' ') : undefined;

                    return (
                      // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: WAI-ARIA Graphics-ARIA object inside SVG canvas
                      <g
                        key={obj.id}
                        ref={(el) => {
                          if (el) entityRefs.current.set(entityKey, el);
                          else entityRefs.current.delete(entityKey);
                        }}
                        data-drawing-object={obj.id}
                        role="graphics-object"
                        aria-roledescription="drawing shape"
                        aria-label={`${obj.name || `${obj.kind} shape`} at ${Math.round(obj.x)}, ${Math.round(obj.y)}${isLocked ? ', locked' : ''}${isSelected ? ', selected' : ''}`}
                        tabIndex={!placing && activeFocusKey === entityKey ? 0 : -1}
                        transform={transform}
                        className={`${placing ? '' : 'cursor-move '}outline-none`}
                        onFocus={() => {
                          setRovingFocusKey(entityKey);
                          setFocusedKey(entityKey);
                        }}
                        onBlur={() => setFocusedKey((prev) => (prev === entityKey ? null : prev))}
                        onKeyDown={(e) => {
                          if (entity) handleEntityKeyDown(e, entity);
                        }}
                        onPointerDown={(e) => {
                          if (placing || isReadOnly || !e.isPrimary || e.button !== 0) return;
                          e.stopPropagation();
                          setRovingFocusKey(entityKey);
                          onSelectObjects([obj.id]);
                          if (!layer.locked && !obj.locked) {
                            svgRef.current?.setPointerCapture(e.pointerId);
                            gestureRef.current = {
                              mode: 'move_object',
                              objectId: obj.id,
                              pointerId: e.pointerId,
                              startClient: { x: e.clientX, y: e.clientY },
                              start: toArtboard(e.clientX, e.clientY),
                              drawing,
                              moved: false,
                            };
                          }
                        }}
                      >
                        <rect
                          x={cx - targetW / 2}
                          y={cy - targetH / 2}
                          width={targetW}
                          height={targetH}
                          fill="transparent"
                          pointerEvents="none"
                        />
                        {obj.kind === 'rect' && (
                          <rect
                            x={obj.x}
                            y={obj.y}
                            width={Math.max(2, obj.width)}
                            height={Math.max(2, obj.height)}
                            rx={obj.radius || 0}
                            fill="var(--color-surface)"
                            stroke="var(--color-text)"
                            strokeWidth={obj.strokeWidth}
                            strokeDasharray={dash}
                          />
                        )}
                        {obj.kind === 'ellipse' && (
                          <ellipse
                            cx={cx}
                            cy={cy}
                            rx={Math.max(2, obj.width / 2)}
                            ry={Math.max(2, obj.height / 2)}
                            fill="var(--color-surface)"
                            stroke="var(--color-text)"
                            strokeWidth={obj.strokeWidth}
                            strokeDasharray={dash}
                          />
                        )}
                        {obj.kind === 'line' && (
                          <line
                            x1={obj.x}
                            y1={obj.y}
                            x2={obj.x2 ?? obj.x + obj.width}
                            y2={obj.y2 ?? obj.y + obj.height}
                            stroke="var(--color-text)"
                            strokeWidth={obj.strokeWidth}
                            strokeDasharray={dash}
                          />
                        )}
                        {obj.kind === 'polygon' && (
                          <polygon
                            points={(() => {
                              const sides = Math.max(3, Math.min(24, obj.sides || 6));
                              const r = Math.max(4, Math.min(obj.width, obj.height) / 2);
                              const pts: string[] = [];
                              for (let i = 0; i < sides; i += 1) {
                                const ang = (i * 2 * Math.PI) / sides - Math.PI / 2;
                                pts.push(`${cx + r * Math.cos(ang)},${cy + r * Math.sin(ang)}`);
                              }
                              return pts.join(' ');
                            })()}
                            fill="var(--color-surface)"
                            stroke="var(--color-text)"
                            strokeWidth={obj.strokeWidth}
                            strokeDasharray={dash}
                          />
                        )}
                        {(obj.kind === 'path' || obj.kind === 'bezier_path' || obj.kind === 'garment_component') && (
                          <path
                            d={
                              obj.points.length > 0
                                ? buildSvgPathFromAnchorPoints(obj.points, obj.closed)
                                : obj.svgPathD || ''
                            }
                            fill="none"
                            stroke="var(--color-text)"
                            strokeWidth={obj.strokeWidth}
                            strokeDasharray={dash}
                            strokeLinejoin="round"
                            strokeLinecap="round"
                          />
                        )}
                        {isFocused && (
                          <rect
                            data-focus-ring="object"
                            x={(obj.kind === 'line' ? Math.min(obj.x, obj.x2 ?? obj.x + obj.width) : obj.x) - 6}
                            y={(obj.kind === 'line' ? Math.min(obj.y, obj.y2 ?? obj.y + obj.height) : obj.y) - 6}
                            width={Math.max(
                              12,
                              (obj.kind === 'line' ? Math.abs((obj.x2 ?? obj.x + obj.width) - obj.x) : obj.width) + 12,
                            )}
                            height={Math.max(
                              12,
                              (obj.kind === 'line' ? Math.abs((obj.y2 ?? obj.y + obj.height) - obj.y) : obj.height) +
                                12,
                            )}
                            fill="none"
                            stroke="var(--color-focus)"
                            strokeWidth={3.5}
                            pointerEvents="none"
                          />
                        )}
                        {isSelected &&
                          (() => {
                            const canResize = !isReadOnly && !placing && !layer.locked && !obj.locked;
                            const startResize = (handle: ResizeHandle) => (e: React.PointerEvent) => {
                              if (!canResize || !e.isPrimary || e.button !== 0) return;
                              e.stopPropagation();
                              svgRef.current?.setPointerCapture(e.pointerId);
                              gestureRef.current = {
                                mode: 'resize_object',
                                objectId: obj.id,
                                handle,
                                pointerId: e.pointerId,
                                startClient: { x: e.clientX, y: e.clientY },
                                originBounds: {
                                  x: obj.x,
                                  y: obj.y,
                                  width: obj.width,
                                  height: obj.height,
                                  x2: obj.x2,
                                  y2: obj.y2,
                                },
                                drawing,
                                moved: false,
                              };
                            };

                            if (obj.kind === 'line') {
                              const x1 = obj.x;
                              const y1 = obj.y;
                              const x2 = obj.x2 ?? obj.x + obj.width;
                              const y2 = obj.y2 ?? obj.y + obj.height;
                              const minX = Math.min(x1, x2);
                              const minY = Math.min(y1, y2);
                              const boxW = Math.abs(x2 - x1);
                              const boxH = Math.abs(y2 - y1);
                              return (
                                <>
                                  <rect
                                    x={minX - 5}
                                    y={minY - 5}
                                    width={Math.max(10, boxW + 10)}
                                    height={Math.max(10, boxH + 10)}
                                    fill="none"
                                    stroke="var(--color-focus)"
                                    strokeWidth="2"
                                    strokeDasharray="6,4"
                                    pointerEvents="none"
                                  />
                                  {canResize &&
                                    (
                                      [
                                        { handle: 'start', hx: x1, hy: y1 },
                                        { handle: 'end', hx: x2, hy: y2 },
                                      ] as const
                                    ).map(({ handle, hx, hy }) => (
                                      <g
                                        key={handle}
                                        data-resize-handle={handle}
                                        className="cursor-grab"
                                        onPointerDown={startResize(handle)}
                                      >
                                        <circle cx={hx} cy={hy} r={18} fill="transparent" />
                                        <circle
                                          cx={hx}
                                          cy={hy}
                                          r={7}
                                          fill="var(--color-raised)"
                                          stroke="var(--color-focus)"
                                          strokeWidth="2"
                                          pointerEvents="none"
                                        />
                                      </g>
                                    ))}
                                </>
                              );
                            }

                            const cornerHandles: Array<{
                              handle: 'nw' | 'ne' | 'sw' | 'se';
                              hx: number;
                              hy: number;
                              cursor: string;
                            }> = [
                              { handle: 'nw', hx: obj.x, hy: obj.y, cursor: 'cursor-nwse-resize' },
                              { handle: 'ne', hx: obj.x + obj.width, hy: obj.y, cursor: 'cursor-nesw-resize' },
                              { handle: 'sw', hx: obj.x, hy: obj.y + obj.height, cursor: 'cursor-nesw-resize' },
                              {
                                handle: 'se',
                                hx: obj.x + obj.width,
                                hy: obj.y + obj.height,
                                cursor: 'cursor-nwse-resize',
                              },
                            ];

                            return (
                              <>
                                <rect
                                  x={obj.x - 5}
                                  y={obj.y - 5}
                                  width={Math.max(10, obj.width + 10)}
                                  height={Math.max(10, obj.height + 10)}
                                  fill="none"
                                  stroke="var(--color-focus)"
                                  strokeWidth="2"
                                  strokeDasharray="6,4"
                                  pointerEvents="none"
                                />
                                {canResize &&
                                  cornerHandles.map(({ handle, hx, hy, cursor }) => (
                                    <g
                                      key={handle}
                                      data-resize-handle={handle}
                                      className={cursor}
                                      onPointerDown={startResize(handle)}
                                    >
                                      <rect x={hx - 14} y={hy - 14} width={28} height={28} fill="transparent" />
                                      <rect
                                        x={hx - 6}
                                        y={hy - 6}
                                        width={12}
                                        height={12}
                                        rx={2}
                                        fill="var(--color-raised)"
                                        stroke="var(--color-focus)"
                                        strokeWidth="2"
                                        pointerEvents="none"
                                      />
                                    </g>
                                  ))}
                              </>
                            );
                          })()}
                      </g>
                    );
                  })}
                </g>
              );
            })}

          {/* Numbered callout pins with generous 44px+ hit areas */}
          {shown.annotations.map((ann, idx) => {
            const broken = isPinBroken(ann);
            const selected = selectedPinId === ann.id;
            const pinFill = broken ? 'var(--color-danger)' : 'var(--color-btn-bg)';
            const pinText = broken ? 'var(--color-raised)' : 'var(--color-btn-text)';
            const badgeNum = ann.badgeNumber ?? idx + 1;
            const anchorKey = pinAnchorEntityKey(ann.id);
            const targetKey = pinTargetEntityKey(ann.id);
            const anchorEntity = entityByKey.get(anchorKey);
            const targetEntity = entityByKey.get(targetKey);
            const anchorFocused = focusedKey === anchorKey;
            const targetFocused = focusedKey === targetKey;
            const baseLabel =
              ann.annotationKind === 'text_note' ? `Note: ${ann.label}` : `Pin ${badgeNum}: ${ann.label}`;

            return (
              <g key={ann.id}>
                <line
                  x1={ann.anchorX}
                  y1={ann.anchorY}
                  x2={ann.targetX}
                  y2={ann.targetY}
                  stroke={broken ? 'var(--color-danger)' : 'var(--color-text)'}
                  strokeWidth={selected ? 3 : 2}
                  strokeDasharray={ann.annotationKind === 'dimension_line' ? '6,3' : undefined}
                />
                {/* Pin anchor group with roving keyboard focus + large hit target */}
                {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: WAI-ARIA Graphics-ARIA pin anchor inside SVG canvas */}
                <g
                  ref={(el) => {
                    if (el) entityRefs.current.set(anchorKey, el);
                    else entityRefs.current.delete(anchorKey);
                  }}
                  data-drawing-pin-anchor={ann.id}
                  role="graphics-object"
                  aria-roledescription="pin anchor"
                  aria-label={`${baseLabel} anchor at ${Math.round(ann.anchorX)}, ${Math.round(ann.anchorY)}${selected ? ', selected' : ''}`}
                  tabIndex={!placing && activeFocusKey === anchorKey ? 0 : -1}
                  className="cursor-pointer outline-none"
                  onFocus={() => {
                    setRovingFocusKey(anchorKey);
                    setFocusedKey(anchorKey);
                  }}
                  onBlur={() => setFocusedKey((prev) => (prev === anchorKey ? null : prev))}
                  onKeyDown={(e) => {
                    if (anchorEntity) handleEntityKeyDown(e, anchorEntity);
                  }}
                >
                  <circle cx={ann.anchorX} cy={ann.anchorY} r={96} fill="transparent" pointerEvents="none" />
                  {/* Large invisible hit target on garment spot (r=72 in 1000-wide artboard >= 44px at 320px width) */}
                  <circle
                    cx={ann.anchorX}
                    cy={ann.anchorY}
                    r={72}
                    fill="transparent"
                    className="cursor-pointer"
                    onPointerDown={(e) => {
                      if (placing || isReadOnly || !e.isPrimary || e.button !== 0) return;
                      e.stopPropagation();
                      setRovingFocusKey(anchorKey);
                      onSelectPin(ann.id);
                      svgRef.current?.setPointerCapture(e.pointerId);
                      gestureRef.current = {
                        mode: 'move_pin',
                        pinId: ann.id,
                        endpoint: 'anchor',
                        pointerId: e.pointerId,
                        startClient: { x: e.clientX, y: e.clientY },
                        drawing,
                        moved: false,
                      };
                    }}
                  />
                  <circle
                    cx={ann.anchorX}
                    cy={ann.anchorY}
                    r={selected ? 8 : 6}
                    fill={pinFill}
                    stroke="var(--color-raised)"
                    strokeWidth="2"
                    pointerEvents="none"
                  />
                  {anchorFocused && (
                    <circle
                      data-focus-ring="pin-anchor"
                      cx={ann.anchorX}
                      cy={ann.anchorY}
                      r={16}
                      fill="none"
                      stroke="var(--color-focus)"
                      strokeWidth="3.5"
                      pointerEvents="none"
                    />
                  )}
                </g>
                {/* Badge + large hit target */}
                {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: WAI-ARIA Graphics-ARIA pin badge inside SVG canvas */}
                <g
                  ref={(el) => {
                    if (el) entityRefs.current.set(targetKey, el);
                    else entityRefs.current.delete(targetKey);
                  }}
                  data-drawing-pin-badge={ann.id}
                  role="graphics-object"
                  aria-roledescription="pin badge"
                  aria-label={`${baseLabel} badge at ${Math.round(ann.targetX)}, ${Math.round(ann.targetY)}${selected ? ', selected' : ''}`}
                  tabIndex={!placing && activeFocusKey === targetKey ? 0 : -1}
                  transform={`translate(${ann.targetX}, ${ann.targetY})`}
                  className="cursor-pointer outline-none"
                  onFocus={() => {
                    setRovingFocusKey(targetKey);
                    setFocusedKey(targetKey);
                  }}
                  onBlur={() => setFocusedKey((prev) => (prev === targetKey ? null : prev))}
                  onKeyDown={(e) => {
                    if (targetEntity) handleEntityKeyDown(e, targetEntity);
                  }}
                  onPointerDown={(e) => {
                    if (placing || isReadOnly || !e.isPrimary || e.button !== 0) return;
                    e.stopPropagation();
                    setRovingFocusKey(targetKey);
                    onSelectPin(ann.id);
                    svgRef.current?.setPointerCapture(e.pointerId);
                    gestureRef.current = {
                      mode: 'move_pin',
                      pinId: ann.id,
                      endpoint: 'target',
                      pointerId: e.pointerId,
                      startClient: { x: e.clientX, y: e.clientY },
                      drawing,
                      moved: false,
                    };
                  }}
                >
                  <title>{baseLabel}</title>
                  <circle r={96} fill="transparent" pointerEvents="none" />
                  <circle r={72} fill="transparent" />
                  {ann.annotationKind === 'text_note' ? (
                    <>
                      <rect
                        x={-84}
                        y={-18}
                        width={168}
                        height={36}
                        rx={8}
                        fill="var(--color-surface)"
                        stroke={selected || targetFocused ? 'var(--color-focus)' : 'var(--color-text)'}
                        strokeWidth={selected || targetFocused ? 3 : 1.8}
                      />
                      {targetFocused && (
                        <rect
                          data-focus-ring="pin-badge"
                          x={-90}
                          y={-24}
                          width={180}
                          height={48}
                          rx={11}
                          fill="none"
                          stroke="var(--color-focus)"
                          strokeWidth={3}
                          pointerEvents="none"
                        />
                      )}
                      <text
                        x={0}
                        y={0}
                        fill="var(--color-text)"
                        fontSize="13"
                        fontWeight="600"
                        textAnchor="middle"
                        dominantBaseline="central"
                        pointerEvents="none"
                      >
                        {ann.label.length > 22 ? `${ann.label.slice(0, 21)}…` : ann.label}
                      </text>
                    </>
                  ) : (
                    <>
                      <circle
                        r={22}
                        fill={pinFill}
                        stroke={selected || targetFocused ? 'var(--color-focus)' : 'var(--color-raised)'}
                        strokeWidth={selected || targetFocused ? 3 : 2}
                      />
                      {targetFocused && (
                        <circle
                          data-focus-ring="pin-badge"
                          r={29}
                          fill="none"
                          stroke="var(--color-focus)"
                          strokeWidth={3.5}
                          pointerEvents="none"
                        />
                      )}
                      <text
                        x={0}
                        y={0}
                        fill={pinText}
                        fontSize="17"
                        fontWeight="700"
                        textAnchor="middle"
                        dominantBaseline="central"
                        pointerEvents="none"
                      >
                        {badgeNum}
                      </text>
                    </>
                  )}
                </g>
              </g>
            );
          })}

          {/* Keyboard placement reticle when a placement tool is active */}
          {placing && !isReadOnly && (
            // biome-ignore lint/a11y/useSemanticElements: SVG placement reticle requires <g transform>
            <g
              ref={reticleRef}
              data-testid="drawing-canvas-reticle"
              data-reticle-x={reticle.x}
              data-reticle-y={reticle.y}
              role="button"
              tabIndex={0}
              aria-label={`Place ${TOOL_LABELS[activeTool]} at ${reticle.x}, ${reticle.y}. Use arrow keys to move, Enter or Space to place.`}
              transform={`translate(${reticle.x}, ${reticle.y})`}
              className="cursor-crosshair outline-none"
              onFocus={() => setFocusedKey('reticle')}
              onBlur={() => setFocusedKey((prev) => (prev === 'reticle' ? null : prev))}
              onKeyDown={handleReticleKeyDown}
            >
              <circle r={96} fill="transparent" pointerEvents="none" />
              <circle
                r={focusedKey === 'reticle' ? 24 : 18}
                fill="none"
                stroke="var(--color-focus)"
                strokeWidth={focusedKey === 'reticle' ? 3.5 : 2.5}
                strokeDasharray="6,4"
                pointerEvents="none"
              />
              <line x1={-28} y1={0} x2={-8} y2={0} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
              <line x1={8} y1={0} x2={28} y2={0} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
              <line x1={0} y1={-28} x2={0} y2={-8} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
              <line x1={0} y1={8} x2={0} y2={28} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
              <circle r={3.5} fill="var(--color-focus)" pointerEvents="none" />
            </g>
          )}
        </svg>
      </div>
    </ScrollableRegion>
  );
}
