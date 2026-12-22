import { MapPin } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { TechPackProject } from '../../domain/schemas';
import type { DrawingFeedbackReference, StructuredFeedbackItem } from '../../domain/submissionWorkflowSchemas';
import { Button } from '../components/Button';
import { STAFF_REVIEW } from '../copy/terms';
import {
  clampArtboardPoint,
  cycleRovingFocusKey,
  getNudgeDelta,
  resolveRovingFocusKey,
} from '../editor/drawings/canvasKeyboard';
import { formatDrawingPinLabel, type PinFeedbackInput } from './reviewHelpers';

export interface ReviewDrawingOverlayProps {
  drawings: TechPackProject['drawings'];
  activeDrawingIdx: number;
  onSelectDrawing(index: number): void;
  feedbackItems: StructuredFeedbackItem[];
  pendingDrawingRef: DrawingFeedbackReference | null;
  canPinFeedback?: boolean;
  onPinFeedback(input: PinFeedbackInput): void;
}

/**
 * Paper & Ink read-only 2D drawing viewer with a non-destructive staff pin overlay (Plan 5, Task 3).
 * Uses var(--color-*) tokens across light, dark, and high-contrast themes and includes
 * a keyboard-accessible "Pin note on this drawing" control.
 */
export function ReviewDrawingOverlay({
  drawings,
  activeDrawingIdx,
  onSelectDrawing,
  feedbackItems,
  pendingDrawingRef,
  canPinFeedback = true,
  onPinFeedback,
}: ReviewDrawingOverlayProps) {
  const activeDrawing = drawings[activeDrawingIdx] ?? drawings[0];
  const artWidth = activeDrawing?.artboard?.width || 1000;
  const artHeight = activeDrawing?.artboard?.height || 620;
  const pinHitSize = 256;
  const pinHitHalf = pinHitSize / 2;

  const [reticle, setReticle] = useState<{ x: number; y: number }>(() => ({
    x: Math.round(artWidth / 2),
    y: Math.round(artHeight / 2),
  }));
  const [rovingKey, setRovingKey] = useState<string | null>('reticle');
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());

  const drawingPins = useMemo(
    () => (activeDrawing ? feedbackItems.filter((item) => item.drawingRef?.drawingId === activeDrawing.id) : []),
    [feedbackItems, activeDrawing],
  );

  const focusKeys = useMemo(
    () =>
      canPinFeedback
        ? ['reticle', ...drawingPins.map((fb) => `pin:${fb.id}`)]
        : drawingPins.map((fb) => `pin:${fb.id}`),
    [canPinFeedback, drawingPins],
  );
  const activeFocusKey = resolveRovingFocusKey(focusKeys, rovingKey, canPinFeedback ? 'reticle' : (focusKeys[0] ?? ''));

  const drawingKey = `${activeDrawing?.id ?? ''}:${artWidth}:${artHeight}`;
  const prevDrawingKeyRef = useRef(drawingKey);
  useEffect(() => {
    if (prevDrawingKeyRef.current === drawingKey) return;
    prevDrawingKeyRef.current = drawingKey;
    setReticle({ x: Math.round(artWidth / 2), y: Math.round(artHeight / 2) });
    setRovingKey('reticle');
  }, [drawingKey, artWidth, artHeight]);

  if (drawings.length === 0 || !activeDrawing) {
    return (
      <div className="rounded-card bg-wash p-5 text-label text-muted">
        No 2D technical drawings were included in this copy.
      </div>
    );
  }

  const pinAt = (px: number, py: number) => {
    if (!canPinFeedback) return;
    onPinFeedback({
      category: 'drawing_discrepancy',
      sectionId: 'drawings',
      entityType: 'drawing',
      entityId: activeDrawing.id,
      entityCodeOrLabel: formatDrawingPinLabel(activeDrawing.title, px, py),
      drawingRef: {
        drawingId: activeDrawing.id,
        drawingTitle: activeDrawing.title,
        viewType: activeDrawing.viewType,
        pointX: px,
        pointY: py,
        markerNote: `Pinned on ${activeDrawing.viewType} view`,
      },
    });
    setLiveMessage(`Pinned review note on ${activeDrawing.title} at ${px}, ${py}.`);
  };

  const handleKeyboardPin = () => {
    const offset = (drawingPins.length % 5) * 32;
    const px = Math.min(artWidth - 40, Math.round(artWidth / 2) + offset);
    const py = Math.min(artHeight - 40, Math.round(artHeight / 2));
    pinAt(px, py);
  };

  const focusByKey = (key: string | null) => {
    if (!key) return;
    setRovingKey(key);
    itemRefs.current.get(key)?.focus();
    if (key === 'reticle') {
      setLiveMessage(`Focused review placement reticle at ${reticle.x}, ${reticle.y}.`);
      return;
    }
    const idx = drawingPins.findIndex((fb) => `pin:${fb.id}` === key);
    if (idx !== -1) {
      const fb = drawingPins[idx];
      const px = fb.drawingRef?.pointX ?? 100;
      const py = fb.drawingRef?.pointY ?? 100;
      setLiveMessage(
        `Focused staff review pin R${idx + 1} at ${px}, ${py}: ${fb.description || fb.entityCodeOrLabel}.`,
      );
    }
  };

  const handleReticleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = getNudgeDelta(event.key, 20, event.shiftKey, 4);
    if (delta) {
      event.preventDefault();
      const nextPt = clampArtboardPoint({ x: reticle.x + delta.dx, y: reticle.y + delta.dy }, artWidth, artHeight);
      setReticle(nextPt);
      setLiveMessage(`Review placement reticle at ${nextPt.x}, ${nextPt.y}.`);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pinAt(reticle.x, reticle.y);
      return;
    }
    if (event.key === 'PageDown' || event.key === ']') {
      event.preventDefault();
      focusByKey(cycleRovingFocusKey(focusKeys, 'reticle', 1));
      return;
    }
    if (event.key === 'PageUp' || event.key === '[') {
      event.preventDefault();
      focusByKey(cycleRovingFocusKey(focusKeys, 'reticle', -1));
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusByKey(focusKeys[0] ?? null);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusByKey(focusKeys[focusKeys.length - 1] ?? null);
    }
  };

  const handlePinMarkerKeyDown = (event: KeyboardEvent<HTMLButtonElement>, fb: StructuredFeedbackItem, idx: number) => {
    const pinKey = `pin:${fb.id}`;
    if (event.key === 'PageDown' || event.key === ']' || event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      focusByKey(cycleRovingFocusKey(focusKeys, pinKey, 1));
      return;
    }
    if (event.key === 'PageUp' || event.key === '[' || event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusByKey(cycleRovingFocusKey(focusKeys, pinKey, -1));
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusByKey(focusKeys[0] ?? null);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusByKey(focusKeys[focusKeys.length - 1] ?? null);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const px = fb.drawingRef?.pointX ?? 100;
      const py = fb.drawingRef?.pointY ?? 100;
      setLiveMessage(`Staff review pin R${idx + 1} at ${px}, ${py}: ${fb.description || fb.entityCodeOrLabel}.`);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="review-drawing-live-region"
        className="sr-only text-label"
      >
        {liveMessage}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-heading font-bold text-text">Drawings</h2>
          <p className="text-label text-muted">
            {canPinFeedback ? STAFF_REVIEW.drawingPinHelp : STAFF_REVIEW.closedDrawingHelp}
          </p>
        </div>
        <Button size="small" isDisabled={!canPinFeedback} onPress={handleKeyboardPin}>
          <MapPin aria-hidden className="size-4" />
          Pin note on this drawing
        </Button>
      </div>

      {drawings.length > 1 && (
        <fieldset aria-label="Drawing views" className="m-0 flex flex-wrap gap-2 border-0 p-0">
          {drawings.map((drawing, index) => (
            <Button
              key={drawing.id}
              size="small"
              variant={drawing.id === activeDrawing.id ? 'secondary' : 'quiet'}
              aria-pressed={drawing.id === activeDrawing.id}
              onPress={() => onSelectDrawing(index)}
            >
              {drawing.title} ({drawing.viewType})
            </Button>
          ))}
        </fieldset>
      )}

      <div className="flex flex-col gap-3 rounded-card bg-wash p-3">
        {/* biome-ignore lint/a11y/useSemanticElements: SVG root uses role="group" per SVG-AAM; <fieldset> is invalid for SVG */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard pin placement is provided via the placement reticle button and Pin note button */}
        <svg
          role="group"
          aria-label={`${activeDrawing.title} drawing with ${drawingPins.length} staff review pins`}
          viewBox={`0 0 ${artWidth} ${artHeight}`}
          data-testid="review-drawing-overlay-svg"
          className={`h-80 w-full rounded-chip bg-raised ${canPinFeedback ? 'cursor-crosshair' : 'cursor-default'}`}
          onClick={(event) => {
            if (!canPinFeedback) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const px = Math.round(((event.clientX - rect.left) / rect.width) * artWidth);
            const py = Math.round(((event.clientY - rect.top) / rect.height) * artHeight);
            pinAt(px, py);
          }}
        >
          <rect x={0} y={0} width={artWidth} height={artHeight} fill="var(--color-raised)" />

          {activeDrawing.backgroundAssetId && (
            <image
              href={`/api/v1/assets/${encodeURIComponent(activeDrawing.backgroundAssetId)}/download`}
              x={24}
              y={24}
              width={artWidth - 48}
              height={artHeight - 48}
              preserveAspectRatio="xMidYMid meet"
              opacity={0.95}
              pointerEvents="none"
            />
          )}

          {/* Frozen vector shapes rendered read-only */}
          {(activeDrawing.vectorObjects ?? []).map((obj) => {
            if (!obj.visible) return null;
            const stroke = obj.strokeColor || 'var(--color-text)';
            const strokeWidth = obj.strokeWidth || 1.5;
            if ((obj.kind === 'path' || obj.kind === 'bezier_path') && obj.svgPathD) {
              return (
                <path
                  key={obj.id}
                  d={obj.svgPathD}
                  fill={obj.fillColor || 'none'}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                />
              );
            }
            if (obj.kind === 'line') {
              return (
                <line
                  key={obj.id}
                  x1={obj.x}
                  y1={obj.y}
                  x2={obj.x2 ?? obj.x + (obj.width || 40)}
                  y2={obj.y2 ?? obj.y}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                />
              );
            }
            if (obj.kind === 'rect') {
              return (
                <rect
                  key={obj.id}
                  x={obj.x}
                  y={obj.y}
                  width={obj.width || 40}
                  height={obj.height || 40}
                  fill={obj.fillColor || 'none'}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                />
              );
            }
            if (obj.kind === 'ellipse') {
              return (
                <ellipse
                  key={obj.id}
                  cx={obj.x + (obj.width || 40) / 2}
                  cy={obj.y + (obj.height || 40) / 2}
                  rx={(obj.width || 40) / 2}
                  ry={(obj.height || 40) / 2}
                  fill={obj.fillColor || 'none'}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                />
              );
            }
            return null;
          })}

          {/* Frozen customer callout annotations */}
          {(activeDrawing.annotations ?? []).map((ann) => (
            <g key={ann.id}>
              <line
                x1={ann.anchorX}
                y1={ann.anchorY}
                x2={ann.targetX}
                y2={ann.targetY}
                stroke="var(--color-muted)"
                strokeWidth={1.5}
              />
              <circle cx={ann.anchorX} cy={ann.anchorY} r={5} fill="var(--color-text)" />
              <text
                x={ann.targetX + 8}
                y={ann.targetY + 5}
                fontSize={15}
                fontFamily="var(--font-mono)"
                fill="var(--color-text)"
              >
                {ann.label}
              </text>
            </g>
          ))}

          {/* Non-destructive staff review pins */}
          {drawingPins.map((fb, idx) => {
            const px = fb.drawingRef?.pointX ?? 100;
            const py = fb.drawingRef?.pointY ?? 100;
            const pinKey = `pin:${fb.id}`;
            const isFocused = focusedKey === pinKey;
            return (
              <g key={fb.id}>
                <circle
                  cx={px}
                  cy={py}
                  r={14}
                  fill="var(--color-btn-bg)"
                  stroke="var(--color-raised)"
                  strokeWidth={2.5}
                  pointerEvents="none"
                />
                {isFocused && (
                  <circle
                    cx={px}
                    cy={py}
                    r={22}
                    fill="none"
                    stroke="var(--color-focus)"
                    strokeWidth={3.5}
                    pointerEvents="none"
                  />
                )}
                <text
                  x={px}
                  y={py + 5}
                  textAnchor="middle"
                  fontSize={13}
                  fontWeight="bold"
                  fontFamily="var(--font-mono)"
                  fill="var(--color-btn-text)"
                  pointerEvents="none"
                >
                  R{idx + 1}
                </text>
                <foreignObject x={px - pinHitHalf} y={py - pinHitHalf} width={pinHitSize} height={pinHitSize}>
                  <button
                    ref={(el) => {
                      if (el) itemRefs.current.set(pinKey, el);
                      else itemRefs.current.delete(pinKey);
                    }}
                    type="button"
                    data-review-pin={fb.id}
                    aria-roledescription="staff review pin"
                    aria-label={`Staff review pin R${idx + 1} at ${px}, ${py}: ${fb.description || fb.entityCodeOrLabel}`}
                    tabIndex={activeFocusKey === pinKey ? 0 : -1}
                    className="h-full w-full cursor-pointer border-0 bg-transparent p-0 outline-none"
                    onFocus={() => {
                      setRovingKey(pinKey);
                      setFocusedKey(pinKey);
                    }}
                    onBlur={() => setFocusedKey((prev) => (prev === pinKey ? null : prev))}
                    onKeyDown={(e) => handlePinMarkerKeyDown(e, fb, idx)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setRovingKey(pinKey);
                      setLiveMessage(
                        `Staff review pin R${idx + 1} at ${px}, ${py}: ${fb.description || fb.entityCodeOrLabel}.`,
                      );
                    }}
                  />
                </foreignObject>
              </g>
            );
          })}

          {/* Keyboard placement reticle */}
          {canPinFeedback && (
            <g transform={`translate(${reticle.x}, ${reticle.y})`}>
              <circle
                r={focusedKey === 'reticle' ? 24 : 16}
                fill="none"
                stroke="var(--color-focus)"
                strokeWidth={focusedKey === 'reticle' ? 3.5 : 2}
                strokeDasharray="6,4"
                opacity={focusedKey === 'reticle' ? 1 : 0.7}
                pointerEvents="none"
              />
              <line x1={-26} y1={0} x2={-8} y2={0} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
              <line x1={8} y1={0} x2={26} y2={0} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
              <line x1={0} y1={-26} x2={0} y2={-8} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
              <line x1={0} y1={8} x2={0} y2={26} stroke="var(--color-focus)" strokeWidth="2.5" pointerEvents="none" />
              <circle r={3.5} fill="var(--color-focus)" pointerEvents="none" />
              <foreignObject x={-pinHitHalf} y={-pinHitHalf} width={pinHitSize} height={pinHitSize}>
                <button
                  ref={(el) => {
                    if (el) itemRefs.current.set('reticle', el);
                    else itemRefs.current.delete('reticle');
                  }}
                  type="button"
                  data-testid="review-drawing-reticle"
                  data-reticle-x={reticle.x}
                  data-reticle-y={reticle.y}
                  tabIndex={activeFocusKey === 'reticle' ? 0 : -1}
                  aria-label={`Review pin placement reticle on ${activeDrawing.title} at ${reticle.x}, ${reticle.y}. Use arrow keys to move, Enter or Space to pin feedback.`}
                  className="h-full w-full cursor-crosshair border-0 bg-transparent p-0 outline-none"
                  onFocus={() => {
                    setRovingKey('reticle');
                    setFocusedKey('reticle');
                  }}
                  onBlur={() => setFocusedKey((prev) => (prev === 'reticle' ? null : prev))}
                  onKeyDown={handleReticleKeyDown}
                  onClick={(event) => {
                    if (event.detail === 0) {
                      event.stopPropagation();
                      pinAt(reticle.x, reticle.y);
                    }
                  }}
                />
              </foreignObject>
            </g>
          )}

          {/* Pending draft pin preview */}
          {pendingDrawingRef &&
            pendingDrawingRef.drawingId === activeDrawing.id &&
            pendingDrawingRef.pointX !== undefined && (
              <circle
                cx={pendingDrawingRef.pointX}
                cy={pendingDrawingRef.pointY ?? 100}
                r={16}
                fill="none"
                stroke="var(--color-danger)"
                strokeWidth={3}
                strokeDasharray="5 3"
              />
            )}
        </svg>

        <p className="flex flex-wrap items-center justify-between gap-2 font-mono text-meta text-muted tabular-nums">
          <span>
            {(activeDrawing.vectorObjects ?? []).length}{' '}
            {(activeDrawing.vectorObjects ?? []).length === 1 ? 'shape' : 'shapes'} ·{' '}
            {(activeDrawing.annotations ?? []).length}{' '}
            {(activeDrawing.annotations ?? []).length === 1 ? 'customer callout' : 'customer callouts'}
          </span>
          <span>
            {drawingPins.length} {drawingPins.length === 1 ? 'staff pin' : 'staff pins'}
          </span>
        </p>
      </div>
    </div>
  );
}
