import { useRef, useState } from 'react';
import type { DrawingAnnotation, TechnicalDrawingDoc, TechPackProject } from '../../../domain/schemas';
import {
  buildSvgPathFromAnchorPoints,
  drawingDocumentService,
  getSeamDashArray,
  snapCoordinateToGrid,
  vectorCadOperations,
} from '../../../services/drawingAdapter';
import { ScrollableRegion } from '../../components/ScrollableRegion';
import { clampArtboardPoint, useSvgCanvasKeyboard } from '../useSvgCanvasKeyboard';

export type SimpleDrawingTool = 'select' | 'pin' | 'text' | 'add_line' | 'add_rect' | 'add_ellipse';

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
  const [preview, setPreview] = useState<TechnicalDrawingDoc | null>(null);
  const keyboard = useSvgCanvasKeyboard();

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
      const obj = gesture.drawing.vectorObjects.find(o => o.id === gesture.objectId);
      if (!obj || obj.locked) return null;
      const { originBounds, handle } = gesture;
      if (handle === 'start' || handle === 'end') {
        const x1 = handle === 'start' ? pt.x : originBounds.x;
        const y1 = handle === 'start' ? pt.y : originBounds.y;
        const x2 = handle === 'end' ? pt.x : (originBounds.x2 ?? originBounds.x + originBounds.width);
        const y2 = handle === 'end' ? pt.y : (originBounds.y2 ?? originBounds.y + originBounds.height);
        if (Math.hypot(x2 - x1, y2 - y1) < 4) return null;
        return vectorCadOperations.resizeObject(gesture.drawing, obj.id, { x: x1, y: y1, x2, y2 }, undefined, options);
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
      return vectorCadOperations.resizeObject(
        gesture.drawing,
        obj.id,
        {
          x: nextX,
          y: nextY,
          width: nextW,
          height: nextH,
        },
        undefined,
        options,
      );
    }
    return null;
  };

  const buildDraggedPlacementDoc = (
    baseDrawing: TechnicalDrawingDoc,
    start: Point,
    current: Point,
  ): TechnicalDrawingDoc | null => {
    const layer = baseDrawing.layers.find(l => l.id === activeLayerId);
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
      return;
    }
    const layer = drawing.layers.find((l) => l.id === activeLayerId);
    if (!layer?.visible || layer.locked) return;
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
      className="rounded-card bg-wash p-3"
    >
      <div className="mx-auto rounded-card bg-raised" style={{ width: `${zoomPercent}%` }}>
        {/* biome-ignore lint/a11y/useSemanticElements: SVG root uses role="group" per SVG-AAM; <fieldset> is invalid for SVG */}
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
                    const objKey = `obj:${obj.id}`;
                    const isFocused = keyboard.isFocused(objKey);
                    const canEditObj = !isReadOnly && !layer.locked && !obj.locked;
                    const dash = getSeamDashArray(obj.seamStyle);
                    const minX = obj.kind === 'line' ? Math.min(obj.x, obj.x2 ?? obj.x + obj.width) : obj.x;
                    const minY = obj.kind === 'line' ? Math.min(obj.y, obj.y2 ?? obj.y + obj.height) : obj.y;
                    const boxW =
                      obj.kind === 'line'
                        ? Math.max(10, Math.abs((obj.x2 ?? obj.x + obj.width) - obj.x))
                        : Math.max(10, obj.width);
                    const boxH =
                      obj.kind === 'line'
                        ? Math.max(10, Math.abs((obj.y2 ?? obj.y + obj.height) - obj.y))
                        : Math.max(10, obj.height);
                    const cx = obj.x + obj.width / 2;
                    const cy = obj.y + obj.height / 2;
                    const transforms: string[] = [];
                    if (obj.rotation !== 0) transforms.push(`rotate(${obj.rotation} ${cx} ${cy})`);
                    if (obj.flipX || obj.flipY) {
                      transforms.push(
                        `translate(${cx} ${cy}) scale(${obj.flipX ? -1 : 1} ${obj.flipY ? -1 : 1}) translate(${-cx} ${-cy})`,
                      );
                    }
                    const transform = transforms.length ? transforms.join(' ') : undefined;
                    const kindLabel = obj.kind.replace(/_/g, ' ');

                    return (
                      <g
                        key={obj.id}
                        data-drawing-object={obj.id}
                        transform={transform}
                        className={`outline-hidden ${placing ? '' : 'cursor-move'}`}
                        {...keyboard.getInteractiveProps(objKey, {
                          label: `${obj.name || kindLabel} (${kindLabel})${obj.locked || layer.locked ? ', locked' : ''}`,
                          pressed: isSelected,
                          step: gridStep,
                          fineStep: 2,
                          onActivate: () => onSelectObjects([obj.id]),
                          onNudge: canEditObj
                            ? (dx, dy) => {
                                onSelectObjects([obj.id]);
                                onCommitDrawing(vectorCadOperations.transformObjects(drawing, [obj.id], { dx, dy }));
                              }
                            : undefined,
                          onDelete: canEditObj
                            ? () => {
                                const idsToDelete = selectedObjectIds.includes(obj.id) ? selectedObjectIds : [obj.id];
                                onCommitDrawing(vectorCadOperations.deleteObjects(drawing, idsToDelete));
                                onSelectObjects([]);
                              }
                            : undefined,
                        })}
                        onPointerDown={(e) => {
                          if (placing || isReadOnly || !e.isPrimary || e.button !== 0) return;
                          e.stopPropagation();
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
                          x={minX + boxW / 2 - Math.max(boxW / 2, 98)}
                          y={minY + boxH / 2 - Math.max(boxH / 2, 98)}
                          width={Math.max(boxW, 196)}
                          height={Math.max(boxH, 196)}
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
                        {isSelected && (() => {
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
                            return (
                              <>
                                <rect
                                  x={minX - 5}
                                  y={minY - 5}
                                  width={boxW + 10}
                                  height={boxH + 10}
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
                            { handle: 'se', hx: obj.x + obj.width, hy: obj.y + obj.height, cursor: 'cursor-nwse-resize' },
                          ];

                          return (
                            <>
                              <rect
                                x={minX - 5}
                                y={minY - 5}
                                width={boxW + 10}
                                height={boxH + 10}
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
                        {isFocused && (
                          <rect
                            data-focus-ring="object"
                            x={minX - 9}
                            y={minY - 9}
                            width={boxW + 18}
                            height={boxH + 18}
                            rx={4}
                            fill="none"
                            stroke="var(--color-focus)"
                            strokeWidth="3.5"
                            pointerEvents="none"
                          />
                        )}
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
            const pinNumber = ann.badgeNumber ?? idx + 1;
            const pinPrefix = ann.annotationKind === 'text_note' ? 'Note' : `Pin ${pinNumber}`;
            const anchorKey = `pin-anchor:${ann.id}`;
            const badgeKey = `pin-badge:${ann.id}`;
            const anchorFocused = keyboard.isFocused(anchorKey);
            const badgeFocused = keyboard.isFocused(badgeKey);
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
                {/* Large invisible hit target on garment spot + keyboard focusable anchor */}
                <g
                  data-drawing-pin-anchor={ann.id}
                  className="cursor-pointer outline-hidden"
                  {...keyboard.getInteractiveProps(anchorKey, {
                    label: `${pinPrefix} anchor: ${ann.label}`,
                    pressed: selected,
                    step: gridStep,
                    fineStep: 2,
                    onActivate: () => onSelectPin(ann.id),
                    onNudge: !isReadOnly
                      ? (dx, dy) => {
                          onSelectPin(ann.id);
                          const nextPt = clampArtboardPoint(ann.anchorX + dx, ann.anchorY + dy, artW, artH);
                          onCommitDrawing(
                            drawingDocumentService.addOrUpdateAnnotation(drawing, {
                              ...ann,
                              anchorX: nextPt.x,
                              anchorY: nextPt.y,
                            }),
                          );
                        }
                      : undefined,
                  })}
                  onPointerDown={(e) => {
                    if (placing || isReadOnly || !e.isPrimary || e.button !== 0) return;
                    e.stopPropagation();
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
                >
                  <circle cx={ann.anchorX} cy={ann.anchorY} r={98} fill="transparent" pointerEvents="none" />
                  <circle cx={ann.anchorX} cy={ann.anchorY} r={72} fill="transparent" />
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
                      r={14}
                      fill="none"
                      stroke="var(--color-focus)"
                      strokeWidth="3.5"
                      pointerEvents="none"
                    />
                  )}
                </g>
                {/* Badge + large hit target + keyboard focusable badge */}
                <g
                  data-drawing-pin-badge={ann.id}
                  transform={`translate(${ann.targetX}, ${ann.targetY})`}
                  className="cursor-pointer outline-hidden"
                  {...keyboard.getInteractiveProps(badgeKey, {
                    label: `${pinPrefix} badge: ${ann.label}`,
                    pressed: selected,
                    step: gridStep,
                    fineStep: 2,
                    onActivate: () => onSelectPin(ann.id),
                    onNudge: !isReadOnly
                      ? (dx, dy) => {
                          onSelectPin(ann.id);
                          const nextPt = clampArtboardPoint(ann.targetX + dx, ann.targetY + dy, artW, artH);
                          onCommitDrawing(
                            drawingDocumentService.addOrUpdateAnnotation(drawing, {
                              ...ann,
                              targetX: nextPt.x,
                              targetY: nextPt.y,
                            }),
                          );
                        }
                      : undefined,
                  })}
                  onPointerDown={(e) => {
                    if (placing || isReadOnly || !e.isPrimary || e.button !== 0) return;
                    e.stopPropagation();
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
                  <title>
                    {ann.annotationKind === 'text_note' ? `Note: ${ann.label}` : `Pin ${pinNumber}: ${ann.label}`}
                  </title>
                  <circle r={98} fill="transparent" pointerEvents="none" />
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
                        stroke={selected ? 'var(--color-focus)' : 'var(--color-text)'}
                        strokeWidth={selected ? 3 : 1.8}
                      />
                      {badgeFocused && (
                        <rect
                          data-focus-ring="pin-badge"
                          x={-90}
                          y={-24}
                          width={180}
                          height={48}
                          rx={12}
                          fill="none"
                          stroke="var(--color-focus)"
                          strokeWidth="3.5"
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
                        stroke={selected ? 'var(--color-focus)' : 'var(--color-raised)'}
                        strokeWidth={selected ? 3 : 2}
                      />
                      {badgeFocused && (
                        <circle
                          data-focus-ring="pin-badge"
                          r={28}
                          fill="none"
                          stroke="var(--color-focus)"
                          strokeWidth="3.5"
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
                        {pinNumber}
                      </text>
                    </>
                  )}
                </g>
              </g>
            );
          })}
        </svg>
      </div>
    </ScrollableRegion>
  );
}
