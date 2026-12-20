import { ArrowUpRight, ExternalLink, MapPin, MousePointer2, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { PhotoAnnotation } from '../../../domain/sampleSchemas';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';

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

function clampPct(value: number): number {
  return Math.round(Math.min(100, Math.max(0, value)) * 100) / 100;
}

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
  const stageRef = useRef<HTMLDivElement>(null);
  const arrowMarkerId = useId();
  const arrowSelectedMarkerId = useId();

  const lastAssetIdRef = useRef(assetId);
  useEffect(() => {
    lastAssetIdRef.current = assetId;
    if (isOpen) {
      setDraft(annotations.map((item) => ({ ...item })));
      setSelectedId(annotations[0]?.id ?? null);
      setTool(isReadOnly ? 'select' : 'pin');
      setDrag(null);
    }
  }, [isOpen, assetId, annotations, isReadOnly]);

  const photoUrl = `/api/v1/assets/${encodeURIComponent(assetId)}/download`;

  const clientToPercent = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clampPct(((clientX - rect.left) / rect.width) * 100),
      y: clampPct(((clientY - rect.top) / rect.height) * 100),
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
              x2: clampPct(drag.startX + 10),
              y2: clampPct(drag.startY + 10),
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

  const updateNote = (id: string, note: string) => {
    setDraft((prev) => prev.map((item) => (item.id === id ? { ...item, note: note.slice(0, 300) } : item)));
  };

  const deleteAnnotation = (id: string) => {
    setDraft((prev) => renumberAnnotations(prev.filter((item) => item.id !== id)));
    setSelectedId((cur) => (cur === id ? null : cur));
  };

  const handleSave = () => {
    onSave(renumberAnnotations(draft));
    onOpenChange(false);
  };

  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} title={title} size="wide">
      <div className="flex flex-col gap-4" data-testid="photo-markup-dialog">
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
                ? 'Click on the photo to place a numbered pin.'
                : tool === 'arrow'
                  ? 'Click and drag on the photo to draw a directional arrow.'
                  : 'Drag any pin or arrow endpoint to reposition it.'}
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
              <svg
                data-testid="photo-markup-svg"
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
                        {/* Tail numbered badge (draggable) */}
                        <g
                          className={isReadOnly ? 'cursor-pointer' : 'cursor-grab'}
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            setSelectedId(item.id);
                            if (!isReadOnly) {
                              setDrag({ type: 'arrow-start', id: item.id });
                              (ev.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(
                                ev.pointerId,
                              );
                            }
                          }}
                        >
                          <circle
                            cx={`${item.x}%`}
                            cy={`${item.y}%`}
                            r="12"
                            fill={fill}
                            stroke="var(--color-markup-halo)"
                            strokeWidth="2"
                          />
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
                        {/* Tip drag handle */}
                        {!isReadOnly && (
                          <circle
                            cx={`${x2}%`}
                            cy={`${y2}%`}
                            r="7"
                            fill="var(--color-markup-halo)"
                            fillOpacity="0.85"
                            stroke={fill}
                            strokeWidth="2"
                            className="cursor-grab"
                            onPointerDown={(ev) => {
                              ev.stopPropagation();
                              setSelectedId(item.id);
                              setDrag({ type: 'arrow-end', id: item.id });
                              (ev.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(
                                ev.pointerId,
                              );
                            }}
                          />
                        )}
                      </g>
                    );
                  }

                  return (
                    <g
                      key={item.id}
                      data-testid={`markup-pin-${item.number}`}
                      className={isReadOnly ? 'cursor-pointer' : 'cursor-grab'}
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        setSelectedId(item.id);
                        if (!isReadOnly) {
                          setDrag({ type: 'pin', id: item.id });
                          (ev.currentTarget.ownerSVGElement as SVGSVGElement | null)?.setPointerCapture?.(ev.pointerId);
                        }
                      }}
                    >
                      <circle
                        cx={`${item.x}%`}
                        cy={`${item.y}%`}
                        r="13"
                        fill={fill}
                        stroke="var(--color-markup-halo)"
                        strokeWidth="2.5"
                      />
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
                  : 'Click the photo to add numbered pins or drag to draw arrows.'}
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
                          onClick={() => setSelectedId(item.id)}
                          className="flex cursor-pointer items-center gap-2 rounded-button text-left outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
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
                            {Math.round(item.x)}%, {Math.round(item.y)}%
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
                            className="cursor-pointer rounded-button p-1 text-danger hover:bg-wash"
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </button>
                        )}
                      </div>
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
