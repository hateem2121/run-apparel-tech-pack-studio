import { ArrowUpRight, ExternalLink, MapPin, MousePointer2, Trash2 } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { PhotoAnnotation } from '../../../domain/sampleSchemas';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import {
  arrowEndHandleKey,
  arrowStartHandleKey,
  buildKeyboardAnnotation,
  clampMarkupPct,
  cycleRovingFocusKey,
  formatMarkupPct,
  getPhotoMarkupHandles,
  getPhotoMarkupNudgeDelta,
  nudgeMarkupPoint,
  nudgePhotoAnnotation,
  type PhotoMarkupHandle,
  type PhotoMarkupPoint,
  pinHandleKey,
  resolveRovingFocusKey,
  updatePhotoAnnotationCoord,
} from './photoMarkupKeyboard';

export type PhotoMarkupDialogProps = {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  assetId: string;
  title: string;
  annotations: PhotoAnnotation[];
  isReadOnly: boolean;
  onSave(next: PhotoAnnotation[]): void;
};

type MarkupTool = 'select' | 'pin' | 'arrow';

type DragState =
  | { type: 'pin'; id: string }
  | { type: 'arrow-start'; id: string }
  | { type: 'arrow-end'; id: string }
  | { type: 'drawing-arrow'; id: string; startX: number; startY: number };

const DEFAULT_RETICLE: PhotoMarkupPoint = { x: 50, y: 50 };

function renumberAnnotations(list: PhotoAnnotation[]): PhotoAnnotation[] {
  return list.map((item, idx) => ({ ...item, number: idx + 1 }));
}

function newAnnotationId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `ann_${crypto.randomUUID().slice(0, 10)}`
    : `ann_${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Interactive SVG markup dialog for sample fit photos.
 * Stores normalized 0..100 percentage coordinates so pins and arrows stay aligned
 * across screen sizes and aspect ratios without modifying the uploaded JPEG asset.
 */
export function PhotoMarkupDialog({
  isOpen,
  onOpenChange,
  assetId,
  title,
  annotations,
  isReadOnly,
  onSave,
}: PhotoMarkupDialogProps) {
  const [draft, setDraft] = useState<PhotoAnnotation[]>(annotations);
  const [tool, setTool] = useState<MarkupTool>('pin');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [reticle, setReticle] = useState<PhotoMarkupPoint>(DEFAULT_RETICLE);
  const [rovingFocusKey, setRovingFocusKey] = useState<string | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const stageRef = useRef<HTMLDivElement>(null);
  const handleRefs = useRef<Map<string, SVGGElement>>(new Map());
  const reticleRef = useRef<SVGGElement>(null);
  const latestReticleRef = useRef<PhotoMarkupPoint>(reticle);
  latestReticleRef.current = reticle;
  const arrowMarkerId = useId();
  const arrowSelectedMarkerId = useId();

  const wasOpenRef = useRef(false);
  const lastAssetIdRef = useRef(assetId);
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    const assetChanged = isOpen && lastAssetIdRef.current !== assetId;
    wasOpenRef.current = isOpen;
    lastAssetIdRef.current = assetId;
    if (justOpened || assetChanged) {
      setDraft(annotations.map((item) => ({ ...item })));
      setSelectedId(annotations[0]?.id ?? null);
      setTool(isReadOnly ? 'select' : 'pin');
      setDrag(null);
      setReticle(DEFAULT_RETICLE);
      setRovingFocusKey(null);
      setFocusedKey(null);
      setLiveMessage('');
    }
  }, [isOpen, assetId, annotations, isReadOnly]);

  const placing = !isReadOnly && tool !== 'select';
  const handles = useMemo(() => getPhotoMarkupHandles(draft, isReadOnly), [draft, isReadOnly]);
  const handleKeys = useMemo(() => handles.map((h) => h.key), [handles]);
  const handleByKey = useMemo(() => new Map(handles.map((h) => [h.key, h])), [handles]);

  const preferredKey = useMemo(() => {
    if (!selectedId) return null;
    const ann = draft.find((item) => item.id === selectedId);
    if (!ann) return null;
    return ann.kind === 'arrow' ? arrowStartHandleKey(ann.id) : pinHandleKey(ann.id);
  }, [draft, selectedId]);

  const activeFocusKey = resolveRovingFocusKey(handleKeys, rovingFocusKey, preferredKey);

  useEffect(() => {
    if (isOpen && placing) {
      const current = latestReticleRef.current;
      setLiveMessage(
        `Placement mode active for ${tool}. Reticle at ${formatMarkupPct(current.x)}%, ${formatMarkupPct(current.y)}%. Use arrow keys to move and Enter or Space to place.`,
      );
    }
  }, [isOpen, placing, tool]);

  const focusHandleByKey = (key: string | null, announce = true) => {
    if (!key) return;
    setRovingFocusKey(key);
    handleRefs.current.get(key)?.focus();
    if (announce) {
      const target = handleByKey.get(key);
      if (target) {
        setLiveMessage(`Focused ${target.label} at ${formatMarkupPct(target.x)}%, ${formatMarkupPct(target.y)}%.`);
      }
    }
  };

  const photoUrl = `/api/v1/assets/${encodeURIComponent(assetId)}/download`;

  const clientToPercent = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clampMarkupPct(((clientX - rect.left) / rect.width) * 100),
      y: clampMarkupPct(((clientY - rect.top) / rect.height) * 100),
    };
  };

  const handleStagePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (isReadOnly || e.button !== 0) return;
    const pos = clientToPercent(e.clientX, e.clientY);
    if (!pos) return;

    if (tool === 'pin') {
      const id = newAnnotationId();
      const created: PhotoAnnotation = {
        id,
        kind: 'pin',
        number: draft.length + 1,
        x: pos.x,
        y: pos.y,
        note: '',
      };
      setDraft((prev) => [...prev, created]);
      setSelectedId(id);
      setRovingFocusKey(pinHandleKey(id));
    } else if (tool === 'arrow') {
      const id = newAnnotationId();
      const created: PhotoAnnotation = {
        id,
        kind: 'arrow',
        number: draft.length + 1,
        x: pos.x,
        y: pos.y,
        x2: pos.x,
        y2: pos.y,
        note: '',
      };
      setDraft((prev) => [...prev, created]);
      setSelectedId(id);
      setRovingFocusKey(arrowStartHandleKey(id));
      setDrag({ type: 'drawing-arrow', id, startX: pos.x, startY: pos.y });
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } else {
      setSelectedId(null);
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drag || isReadOnly) return;
    const pos = clientToPercent(e.clientX, e.clientY);
    if (!pos) return;

    setDraft((prev) =>
      prev.map((item) => {
        if (item.id !== drag.id) return item;
        if (drag.type === 'pin' || drag.type === 'arrow-start') {
          return { ...item, x: pos.x, y: pos.y };
        }
        return { ...item, x2: pos.x, y2: pos.y };
      }),
    );
  };

  const handleStagePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drag) return;
    if (drag.type === 'drawing-arrow') {
      setDraft((prev) =>
        prev.map((item) => {
          if (item.id !== drag.id) return item;
          const dx = (item.x2 ?? item.x) - drag.startX;
          const dy = (item.y2 ?? item.y) - drag.startY;
          if (Math.hypot(dx, dy) < 1.5) {
            return {
              ...item,
              x2: clampMarkupPct(drag.startX + 10),
              y2: clampMarkupPct(drag.startY + 10),
            };
          }
          return item;
        }),
      );
    }
    setDrag(null);
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleReticleKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    const nextPt = nudgeMarkupPoint(reticle, event.key, event.shiftKey);
    if (nextPt) {
      event.preventDefault();
      setReticle(nextPt);
      setLiveMessage(`Placement reticle at ${formatMarkupPct(nextPt.x)}%, ${formatMarkupPct(nextPt.y)}%.`);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (isReadOnly || tool === 'select') return;
      const id = newAnnotationId();
      const created = buildKeyboardAnnotation(tool, reticle, draft.length + 1, id);
      setDraft((prev) => [...prev, created]);
      setSelectedId(id);
      setRovingFocusKey(created.kind === 'arrow' ? arrowStartHandleKey(id) : pinHandleKey(id));
      if (created.kind === 'arrow') {
        setLiveMessage(
          `Placed Arrow ${created.number} from ${formatMarkupPct(created.x)}%, ${formatMarkupPct(created.y)}% to ${formatMarkupPct(created.x2 ?? created.x)}%, ${formatMarkupPct(created.y2 ?? created.y)}%.`,
        );
      } else {
        setLiveMessage(
          `Placed Pin ${created.number} at ${formatMarkupPct(created.x)}%, ${formatMarkupPct(created.y)}%.`,
        );
      }
    }
  };

  const handleHandleKeyDown = (event: KeyboardEvent<SVGGElement>, handle: PhotoMarkupHandle) => {
    if (event.key === 'PageDown' || event.key === ']') {
      event.preventDefault();
      focusHandleByKey(cycleRovingFocusKey(handleKeys, handle.key, 1));
      return;
    }
    if (event.key === 'PageUp' || event.key === '[') {
      event.preventDefault();
      focusHandleByKey(cycleRovingFocusKey(handleKeys, handle.key, -1));
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      focusHandleByKey(handleKeys[0] ?? null);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      focusHandleByKey(handleKeys[handleKeys.length - 1] ?? null);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setSelectedId(handle.id);
      setLiveMessage(`Selected ${handle.label} at ${formatMarkupPct(handle.x)}%, ${formatMarkupPct(handle.y)}%.`);
      return;
    }

    const delta = getPhotoMarkupNudgeDelta(event.key, event.shiftKey);
    if (delta) {
      event.preventDefault();
      setSelectedId(handle.id);
      const { next, announcement } = nudgePhotoAnnotation(draft, handle, delta.dx, delta.dy, isReadOnly);
      if (next) setDraft(next);
      setLiveMessage(announcement);
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (isReadOnly) {
        setLiveMessage('Photo markup is read-only. Cannot delete callouts.');
        return;
      }
      const remainingHandles = handles.filter((h) => h.id !== handle.id);
      const currentIdx = handleKeys.indexOf(handle.key);
      const nextHandle = remainingHandles[Math.min(currentIdx, remainingHandles.length - 1)] ?? null;
      setDraft((prev) => renumberAnnotations(prev.filter((item) => item.id !== handle.id)));
      setSelectedId(nextHandle?.id ?? null);
      setLiveMessage(`Deleted ${handle.annotation.kind === 'arrow' ? 'Arrow' : 'Pin'} ${handle.number}.`);
      if (nextHandle) {
        setRovingFocusKey(nextHandle.key);
        requestAnimationFrame(() => handleRefs.current.get(nextHandle.key)?.focus());
      } else {
        setRovingFocusKey(null);
        if (placing) {
          requestAnimationFrame(() => reticleRef.current?.focus());
        }
      }
    }
  };

  const updateNote = (id: string, note: string) => {
    setDraft((prev) => prev.map((item) => (item.id === id ? { ...item, note: note.slice(0, 300) } : item)));
  };

  const updateCoord = (id: string, field: 'x' | 'y' | 'x2' | 'y2', rawValue: string) => {
    const parsed = Number.parseFloat(rawValue);
    if (!Number.isFinite(parsed)) return;
    setDraft((prev) => updatePhotoAnnotationCoord(prev, id, field, parsed));
  };

  const deleteAnnotation = (id: string) => {
    setDraft((prev) => renumberAnnotations(prev.filter((item) => item.id !== id)));
    setSelectedId((cur) => (cur === id ? null : cur));
  };

  const handleSave = () => {
    onSave(renumberAnnotations(draft));
    onOpenChange(false);
  };

  const reticleFocused = focusedKey === 'reticle';

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} title={title} size="wide">
      <div className="flex flex-col gap-4" data-testid="photo-markup-dialog">
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-testid="photo-markup-live-region"
          className="sr-only text-label"
        >
          {liveMessage}
        </div>
        {!isReadOnly && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <fieldset aria-label="Markup tool" className="m-0 inline-flex min-w-0 rounded-button border-0 bg-wash p-1">
              <button
                type="button"
                aria-pressed={tool === 'pin'}
                onClick={() => setTool('pin')}
                data-testid="markup-tool-pin"
                className={`inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-button px-3 text-compact outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  tool === 'pin' ? 'bg-raised font-semibold text-text' : 'text-muted'
                }`}
              >
                <MapPin className="size-4" aria-hidden />
                Add pin
              </button>
              <button
                type="button"
                aria-pressed={tool === 'arrow'}
                onClick={() => setTool('arrow')}
                data-testid="markup-tool-arrow"
                className={`inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-button px-3 text-compact outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  tool === 'arrow' ? 'bg-raised font-semibold text-text' : 'text-muted'
                }`}
              >
                <ArrowUpRight className="size-4" aria-hidden />
                Add arrow
              </button>
              <button
                type="button"
                aria-pressed={tool === 'select'}
                onClick={() => setTool('select')}
                data-testid="markup-tool-select"
                className={`inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-button px-3 text-compact outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                  tool === 'select' ? 'bg-raised font-semibold text-text' : 'text-muted'
                }`}
              >
                <MousePointer2 className="size-4" aria-hidden />
                Select / Move
              </button>
            </fieldset>
            <p className="text-meta text-muted">
              {tool === 'pin'
                ? 'Click the photo or move the reticle with arrow keys and press Enter to place a pin.'
                : tool === 'arrow'
                  ? 'Click and drag on the photo, or move the reticle with arrow keys and press Enter to place an arrow.'
                  : 'Drag any handle, nudge focused handles with arrow keys (Shift for fine step), or edit X/Y coordinates.'}
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(240px,1fr)]">
          {/* Photo + SVG overlay */}
          <div className="flex items-center justify-center overflow-hidden rounded-card border border-line-control bg-surface p-2">
            <div ref={stageRef} className="relative inline-block max-h-[55dvh] max-w-full select-none">
              <img
                src={photoUrl}
                alt={title}
                draggable={false}
                className="block max-h-[55dvh] max-w-full rounded-button object-contain"
              />
              {/* biome-ignore lint/a11y/useSemanticElements: interactive SVG overlay groups markup handles and placement reticle */}
              <svg
                data-testid="photo-markup-svg"
                role="group"
                aria-label={`${title} markup overlay`}
                className={`absolute inset-0 h-full w-full touch-none ${
                  isReadOnly ? 'cursor-default' : tool === 'select' ? 'cursor-default' : 'cursor-crosshair'
                }`}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
              >
                <title>{`${title} markup overlay`}</title>
                <defs>
                  <marker
                    id={arrowMarkerId}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-markup-pin)" />
                  </marker>
                  <marker
                    id={arrowSelectedMarkerId}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-markup-selected)" />
                  </marker>
                </defs>

                {draft.map((item) => {
                  const isSelected = item.id === selectedId;
                  const fill = isSelected ? 'var(--color-markup-selected)' : 'var(--color-markup-pin)';
                  if (item.kind === 'arrow') {
                    const x2 = item.x2 ?? item.x;
                    const y2 = item.y2 ?? item.y;
                    const tailKey = arrowStartHandleKey(item.id);
                    const tipKey = arrowEndHandleKey(item.id);
                    const tailHandle = handleByKey.get(tailKey);
                    const tipHandle = handleByKey.get(tipKey);
                    const tailFocused = focusedKey === tailKey;
                    const tipFocused = focusedKey === tipKey;
                    return (
                      <g key={item.id} data-testid={`markup-arrow-${item.number}`}>
                        <line
                          x1={`${item.x}%`}
                          y1={`${item.y}%`}
                          x2={`${x2}%`}
                          y2={`${y2}%`}
                          stroke="var(--color-markup-halo)"
                          strokeWidth="5"
                          strokeLinecap="round"
                        />
                        <line
                          x1={`${item.x}%`}
                          y1={`${item.y}%`}
                          x2={`${x2}%`}
                          y2={`${y2}%`}
                          stroke={fill}
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          markerEnd={`url(#${isSelected ? arrowSelectedMarkerId : arrowMarkerId})`}
                        />
                        {/* Tail numbered badge (focusable + draggable + 28x28 hit target) */}
                        {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: WAI-ARIA Graphics-ARIA arrow tail handle inside SVG overlay */}
                        <g
                          ref={(el) => {
                            if (el) handleRefs.current.set(tailKey, el);
                            else handleRefs.current.delete(tailKey);
                          }}
                          data-testid={`markup-arrow-tail-${item.number}`}
                          data-markup-handle={tailKey}
                          role="graphics-object"
                          aria-roledescription="arrow tail"
                          aria-label={`Arrow ${item.number} tail at ${formatMarkupPct(item.x)}%, ${formatMarkupPct(item.y)}%${item.note ? `, ${item.note}` : ''}${isSelected ? ', selected' : ''}`}
                          tabIndex={activeFocusKey === tailKey ? 0 : -1}
                          className={`${isReadOnly ? 'cursor-pointer' : 'cursor-grab'} outline-none`}
                          onFocus={() => {
                            setRovingFocusKey(tailKey);
                            setFocusedKey(tailKey);
                          }}
                          onBlur={() => setFocusedKey((prev) => (prev === tailKey ? null : prev))}
                          onKeyDown={(ev) => {
                            if (tailHandle) handleHandleKeyDown(ev, tailHandle);
                          }}
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            setSelectedId(item.id);
                            setRovingFocusKey(tailKey);
                            if (!isReadOnly) {
                              setDrag({ type: 'arrow-start', id: item.id });
                              (ev.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(
                                ev.pointerId,
                              );
                            }
                          }}
                        >
                          <circle cx={`${item.x}%`} cy={`${item.y}%`} r="14" fill="transparent" />
                          <circle
                            cx={`${item.x}%`}
                            cy={`${item.y}%`}
                            r="12"
                            fill={fill}
                            stroke="var(--color-markup-halo)"
                            strokeWidth="2"
                            pointerEvents="none"
                          />
                          {tailFocused && (
                            <circle
                              data-focus-ring="arrow-tail"
                              cx={`${item.x}%`}
                              cy={`${item.y}%`}
                              r="17"
                              fill="none"
                              stroke="var(--color-focus)"
                              strokeWidth="3"
                              pointerEvents="none"
                            />
                          )}
                          <text
                            x={`${item.x}%`}
                            y={`${item.y}%`}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill="var(--color-on-markup)"
                            fontSize="11"
                            fontWeight="700"
                            style={{ pointerEvents: 'none' }}
                          >
                            {item.number}
                          </text>
                        </g>
                        {/* Tip drag handle (focusable + draggable + 28x28 hit target) */}
                        {!isReadOnly && (
                          // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: WAI-ARIA Graphics-ARIA arrow tip handle inside SVG overlay
                          <g
                            ref={(el) => {
                              if (el) handleRefs.current.set(tipKey, el);
                              else handleRefs.current.delete(tipKey);
                            }}
                            data-testid={`markup-arrow-tip-${item.number}`}
                            data-markup-handle={tipKey}
                            role="graphics-object"
                            aria-roledescription="arrow tip"
                            aria-label={`Arrow ${item.number} tip at ${formatMarkupPct(x2)}%, ${formatMarkupPct(y2)}%${isSelected ? ', selected' : ''}`}
                            tabIndex={activeFocusKey === tipKey ? 0 : -1}
                            className="cursor-grab outline-none"
                            onFocus={() => {
                              setRovingFocusKey(tipKey);
                              setFocusedKey(tipKey);
                            }}
                            onBlur={() => setFocusedKey((prev) => (prev === tipKey ? null : prev))}
                            onKeyDown={(ev) => {
                              if (tipHandle) handleHandleKeyDown(ev, tipHandle);
                            }}
                            onPointerDown={(ev) => {
                              ev.stopPropagation();
                              setSelectedId(item.id);
                              setRovingFocusKey(tipKey);
                              setDrag({ type: 'arrow-end', id: item.id });
                              (ev.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(
                                ev.pointerId,
                              );
                            }}
                          >
                            <circle cx={`${x2}%`} cy={`${y2}%`} r="14" fill="transparent" />
                            <circle
                              cx={`${x2}%`}
                              cy={`${y2}%`}
                              r="7"
                              fill="var(--color-markup-halo)"
                              fillOpacity="0.85"
                              stroke={fill}
                              strokeWidth="2"
                              pointerEvents="none"
                            />
                            {tipFocused && (
                              <circle
                                data-focus-ring="arrow-tip"
                                cx={`${x2}%`}
                                cy={`${y2}%`}
                                r="12"
                                fill="none"
                                stroke="var(--color-focus)"
                                strokeWidth="3"
                                pointerEvents="none"
                              />
                            )}
                          </g>
                        )}
                      </g>
                    );
                  }

                  const pinKey = pinHandleKey(item.id);
                  const pinHandle = handleByKey.get(pinKey);
                  const pinFocused = focusedKey === pinKey;
                  return (
                    // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: WAI-ARIA Graphics-ARIA pin callout handle inside SVG overlay
                    <g
                      key={item.id}
                      ref={(el) => {
                        if (el) handleRefs.current.set(pinKey, el);
                        else handleRefs.current.delete(pinKey);
                      }}
                      data-testid={`markup-pin-${item.number}`}
                      data-markup-handle={pinKey}
                      role="graphics-object"
                      aria-roledescription="pin callout"
                      aria-label={`Pin ${item.number} at ${formatMarkupPct(item.x)}%, ${formatMarkupPct(item.y)}%${item.note ? `, ${item.note}` : ''}${isSelected ? ', selected' : ''}`}
                      tabIndex={activeFocusKey === pinKey ? 0 : -1}
                      className={`${isReadOnly ? 'cursor-pointer' : 'cursor-grab'} outline-none`}
                      onFocus={() => {
                        setRovingFocusKey(pinKey);
                        setFocusedKey(pinKey);
                      }}
                      onBlur={() => setFocusedKey((prev) => (prev === pinKey ? null : prev))}
                      onKeyDown={(ev) => {
                        if (pinHandle) handleHandleKeyDown(ev, pinHandle);
                      }}
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        setSelectedId(item.id);
                        setRovingFocusKey(pinKey);
                        if (!isReadOnly) {
                          setDrag({ type: 'pin', id: item.id });
                          (ev.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(ev.pointerId);
                        }
                      }}
                    >
                      <circle cx={`${item.x}%`} cy={`${item.y}%`} r="14" fill="transparent" />
                      <circle
                        cx={`${item.x}%`}
                        cy={`${item.y}%`}
                        r="13"
                        fill={fill}
                        stroke="var(--color-markup-halo)"
                        strokeWidth="2.5"
                        pointerEvents="none"
                      />
                      {pinFocused && (
                        <circle
                          data-focus-ring="pin"
                          cx={`${item.x}%`}
                          cy={`${item.y}%`}
                          r="18"
                          fill="none"
                          stroke="var(--color-focus)"
                          strokeWidth="3"
                          pointerEvents="none"
                        />
                      )}
                      <text
                        x={`${item.x}%`}
                        y={`${item.y}%`}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="var(--color-on-markup)"
                        fontSize="12"
                        fontWeight="700"
                        style={{ pointerEvents: 'none' }}
                      >
                        {item.number}
                      </text>
                    </g>
                  );
                })}

                {/* Keyboard placement reticle when a placement tool is active */}
                {placing && (
                  // biome-ignore lint/a11y/useSemanticElements: SVG placement reticle requires <g>
                  <g
                    ref={reticleRef}
                    data-testid="photo-markup-reticle"
                    data-reticle-x={reticle.x}
                    data-reticle-y={reticle.y}
                    role="button"
                    tabIndex={0}
                    aria-label={`Place ${tool} at ${formatMarkupPct(reticle.x)}%, ${formatMarkupPct(reticle.y)}%. Use arrow keys to move, Shift for fine step, Enter or Space to place.`}
                    className="cursor-crosshair outline-none"
                    onFocus={() => setFocusedKey('reticle')}
                    onBlur={() => setFocusedKey((prev) => (prev === 'reticle' ? null : prev))}
                    onKeyDown={handleReticleKeyDown}
                  >
                    <svg
                      x={`${reticle.x}%`}
                      y={`${reticle.y}%`}
                      overflow="visible"
                      aria-hidden="true"
                      className="pointer-events-none"
                    >
                      <circle r={14} fill="transparent" />
                      <circle
                        data-focus-ring={reticleFocused ? 'reticle' : undefined}
                        r={reticleFocused ? 18 : 14}
                        fill="none"
                        stroke="var(--color-focus)"
                        strokeWidth={reticleFocused ? 3 : 2}
                        strokeDasharray="4,3"
                      />
                      <line x1={-20} y1={0} x2={-6} y2={0} stroke="var(--color-focus)" strokeWidth="2" />
                      <line x1={6} y1={0} x2={20} y2={0} stroke="var(--color-focus)" strokeWidth="2" />
                      <line x1={0} y1={-20} x2={0} y2={-6} stroke="var(--color-focus)" strokeWidth="2" />
                      <line x1={0} y1={6} x2={0} y2={20} stroke="var(--color-focus)" strokeWidth="2" />
                      <circle r={3} fill="var(--color-focus)" />
                    </svg>
                  </g>
                )}
              </svg>
            </div>
          </div>

          {/* Numbered callout legend */}
          <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <h4 className="text-label font-bold text-text">Callouts ({draft.length})</h4>
            {draft.length === 0 ? (
              <p className="text-compact text-muted">
                {isReadOnly
                  ? 'No callouts on this photo.'
                  : 'Click the photo or use the keyboard reticle to add numbered pins and arrows.'}
              </p>
            ) : (
              <ol className="flex max-h-[45dvh] flex-col gap-2 overflow-y-auto pr-1">
                {draft.map((item) => {
                  const isSelected = item.id === selectedId;
                  return (
                    <li
                      key={item.id}
                      className={`flex flex-col gap-1.5 rounded-button border p-2.5 ${
                        isSelected ? 'border-focus bg-raised' : 'border-line-control bg-raised/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setSelectedId(item.id)}
                          data-testid={`callout-select-${item.number}`}
                          className="flex min-h-7 cursor-pointer items-center gap-2 rounded-button py-0.5 text-left outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                        >
                          <span
                            className={`inline-flex size-6 items-center justify-center rounded-full font-mono text-micro font-bold text-on-markup ${
                              isSelected ? 'bg-markup-selected' : 'bg-markup-pin'
                            }`}
                          >
                            {item.number}
                          </span>
                          <span className="text-meta font-semibold text-text">
                            {item.kind === 'arrow' ? 'Arrow' : 'Pin'}
                          </span>
                          <span className="font-mono text-micro text-muted">
                            {formatMarkupPct(item.x)}%, {formatMarkupPct(item.y)}%
                          </span>
                        </button>
                        {!isReadOnly && (
                          <button
                            type="button"
                            aria-label={`Delete callout ${item.number}`}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              deleteAnnotation(item.id);
                            }}
                            className="inline-flex min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-button p-1 text-danger hover:bg-wash outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </button>
                        )}
                      </div>
                      {!isReadOnly && isSelected && (
                        <div className="grid grid-cols-2 gap-2 pt-0.5" data-testid={`callout-coords-${item.number}`}>
                          <label className="flex flex-col gap-0.5 text-micro text-muted">
                            <span>{item.kind === 'arrow' ? 'Tail X (%)' : 'X (%)'}</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={1}
                              aria-label={
                                item.kind === 'arrow'
                                  ? `Callout ${item.number} tail X percent`
                                  : `Callout ${item.number} X percent`
                              }
                              value={item.x}
                              onChange={(ev) => updateCoord(item.id, 'x', ev.target.value)}
                              className="min-h-9 w-full rounded-button border border-line-control bg-raised px-2 font-mono text-compact text-text outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus"
                            />
                          </label>
                          <label className="flex flex-col gap-0.5 text-micro text-muted">
                            <span>{item.kind === 'arrow' ? 'Tail Y (%)' : 'Y (%)'}</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={1}
                              aria-label={
                                item.kind === 'arrow'
                                  ? `Callout ${item.number} tail Y percent`
                                  : `Callout ${item.number} Y percent`
                              }
                              value={item.y}
                              onChange={(ev) => updateCoord(item.id, 'y', ev.target.value)}
                              className="min-h-9 w-full rounded-button border border-line-control bg-raised px-2 font-mono text-compact text-text outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus"
                            />
                          </label>
                          {item.kind === 'arrow' && (
                            <>
                              <label className="flex flex-col gap-0.5 text-micro text-muted">
                                <span>Tip X (%)</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  step={1}
                                  aria-label={`Callout ${item.number} tip X percent`}
                                  value={item.x2 ?? item.x}
                                  onChange={(ev) => updateCoord(item.id, 'x2', ev.target.value)}
                                  className="min-h-9 w-full rounded-button border border-line-control bg-raised px-2 font-mono text-compact text-text outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus"
                                />
                              </label>
                              <label className="flex flex-col gap-0.5 text-micro text-muted">
                                <span>Tip Y (%)</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={100}
                                  step={1}
                                  aria-label={`Callout ${item.number} tip Y percent`}
                                  value={item.y2 ?? item.y}
                                  onChange={(ev) => updateCoord(item.id, 'y2', ev.target.value)}
                                  className="min-h-9 w-full rounded-button border border-line-control bg-raised px-2 font-mono text-compact text-text outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus"
                                />
                              </label>
                            </>
                          )}
                        </div>
                      )}
                      {isReadOnly ? (
                        <p className="text-compact text-text">{item.note || 'No note'}</p>
                      ) : (
                        <input
                          type="text"
                          aria-label={`Callout ${item.number} note`}
                          placeholder="Add fit note (e.g. Collar gaping 1 cm)"
                          value={item.note}
                          onFocus={() => setSelectedId(item.id)}
                          onChange={(ev) => updateNote(item.id, ev.target.value)}
                          className="min-h-9 w-full rounded-button border border-line-control bg-raised px-2.5 text-compact text-text outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus"
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <a
            href={photoUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-compact font-semibold text-accent underline"
          >
            <ExternalLink className="size-4" aria-hidden />
            Open original photo
          </a>
          <div className="flex items-center gap-2">
            <Button variant="quiet" onPress={() => onOpenChange(false)}>
              {isReadOnly ? 'Close' : 'Cancel'}
            </Button>
            {!isReadOnly && (
              <Button variant="primary" onPress={handleSave}>
                Save markup
              </Button>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
