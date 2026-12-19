import { MapPin } from 'lucide-react';
import type { TechPackProject } from '../../domain/schemas';
import type { DrawingFeedbackReference, StructuredFeedbackItem } from '../../domain/submissionWorkflowSchemas';
import { Button } from '../components/Button';
import { STAFF_REVIEW } from '../copy/terms';
import { formatDrawingPinLabel, type PinFeedbackInput } from './reviewHelpers';

export interface ReviewDrawingOverlayProps {
  drawings: TechPackProject['drawings'];
  activeDrawingIdx: number;
  onSelectDrawing(index: number): void;
  feedbackItems: StructuredFeedbackItem[];
  pendingDrawingRef: DrawingFeedbackReference | null;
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
  onPinFeedback,
}: ReviewDrawingOverlayProps) {
  const activeDrawing = drawings[activeDrawingIdx] ?? drawings[0];

  if (drawings.length === 0 || !activeDrawing) {
    return (
      <div className="rounded-card bg-wash p-5 text-[15px] text-muted">
        No 2D technical drawings were included in this copy.
      </div>
    );
  }

  const artWidth = activeDrawing.artboard?.width || 1000;
  const artHeight = activeDrawing.artboard?.height || 620;
  const drawingPins = feedbackItems.filter((item) => item.drawingRef?.drawingId === activeDrawing.id);

  const pinAt = (px: number, py: number) => {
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
  };

  const handleKeyboardPin = () => {
    const offset = (drawingPins.length % 5) * 32;
    const px = Math.min(artWidth - 40, Math.round(artWidth / 2) + offset);
    const py = Math.min(artHeight - 40, Math.round(artHeight / 2));
    pinAt(px, py);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-[20px] font-bold text-text">Drawings</h2>
          <p className="text-[15px] text-muted">{STAFF_REVIEW.drawingPinHelp}</p>
        </div>
        <Button size="small" onPress={handleKeyboardPin}>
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
        <svg
          role="img"
          aria-label={`${activeDrawing.title} drawing with ${drawingPins.length} staff review pins`}
          viewBox={`0 0 ${artWidth} ${artHeight}`}
          data-testid="review-drawing-overlay-svg"
          className="h-80 w-full cursor-crosshair rounded-chip bg-raised"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            const px = Math.round(((event.clientX - rect.left) / rect.width) * artWidth);
            const py = Math.round(((event.clientY - rect.top) / rect.height) * artHeight);
            pinAt(px, py);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              pinAt(Math.round(artWidth / 2), Math.round(artHeight / 2));
            }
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
          {drawingPins.map((fb, idx) => (
            <g key={fb.id}>
              <circle
                cx={fb.drawingRef?.pointX ?? 100}
                cy={fb.drawingRef?.pointY ?? 100}
                r={14}
                fill="var(--color-btn-bg)"
                stroke="var(--color-raised)"
                strokeWidth={2.5}
              />
              <text
                x={fb.drawingRef?.pointX ?? 100}
                y={(fb.drawingRef?.pointY ?? 100) + 5}
                textAnchor="middle"
                fontSize={13}
                fontWeight="bold"
                fontFamily="var(--font-mono)"
                fill="var(--color-btn-text)"
              >
                R{idx + 1}
              </text>
            </g>
          ))}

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

        <p className="flex flex-wrap items-center justify-between gap-2 font-mono text-[13px] text-muted tabular-nums">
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
