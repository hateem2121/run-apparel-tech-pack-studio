import type { PhotoAnnotation } from '../../../domain/sampleSchemas';
import { cycleRovingFocusKey, getNudgeDelta, resolveRovingFocusKey } from '../drawings/canvasKeyboard';

export { cycleRovingFocusKey, resolveRovingFocusKey };

export type PhotoMarkupPoint = {
  x: number;
  y: number;
};

type PhotoMarkupHandleKind = 'pin' | 'arrow-start' | 'arrow-end';

export type PhotoMarkupHandle = {
  key: string;
  id: string;
  kind: PhotoMarkupHandleKind;
  number: number;
  x: number;
  y: number;
  label: string;
  annotation: PhotoAnnotation;
};

export const PHOTO_MARKUP_NUDGE_STEP = 2;
export const PHOTO_MARKUP_FINE_NUDGE_STEP = 0.5;
export const PHOTO_MARKUP_DEFAULT_ARROW_OFFSET = 10;

export const pinHandleKey = (id: string) => `pin:${id}`;
export const arrowStartHandleKey = (id: string) => `arrow-start:${id}`;
export const arrowEndHandleKey = (id: string) => `arrow-end:${id}`;

export function clampMarkupPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.min(100, Math.max(0, value)) * 100) / 100;
}

export function clampMarkupPoint(pt: PhotoMarkupPoint): PhotoMarkupPoint {
  return {
    x: clampMarkupPct(pt.x),
    y: clampMarkupPct(pt.y),
  };
}

export function formatMarkupPct(value: number): string {
  const clamped = clampMarkupPct(value);
  const rounded = Math.round(clamped * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

export function getPhotoMarkupNudgeDelta(key: string, shiftKey: boolean): { dx: number; dy: number } | null {
  return getNudgeDelta(key, PHOTO_MARKUP_NUDGE_STEP, shiftKey, PHOTO_MARKUP_FINE_NUDGE_STEP);
}

export function nudgeMarkupPoint(pt: PhotoMarkupPoint, key: string, shiftKey: boolean): PhotoMarkupPoint | null {
  const delta = getPhotoMarkupNudgeDelta(key, shiftKey);
  if (!delta) return null;
  return clampMarkupPoint({ x: pt.x + delta.dx, y: pt.y + delta.dy });
}

export function getPhotoMarkupHandles(
  annotations: readonly PhotoAnnotation[],
  isReadOnly: boolean,
): PhotoMarkupHandle[] {
  const handles: PhotoMarkupHandle[] = [];
  for (const ann of annotations) {
    if (ann.kind === 'arrow') {
      handles.push({
        key: arrowStartHandleKey(ann.id),
        id: ann.id,
        kind: 'arrow-start',
        number: ann.number,
        x: ann.x,
        y: ann.y,
        label: `Arrow ${ann.number} tail`,
        annotation: ann,
      });
      if (!isReadOnly) {
        handles.push({
          key: arrowEndHandleKey(ann.id),
          id: ann.id,
          kind: 'arrow-end',
          number: ann.number,
          x: ann.x2 ?? ann.x,
          y: ann.y2 ?? ann.y,
          label: `Arrow ${ann.number} tip`,
          annotation: ann,
        });
      }
    } else {
      handles.push({
        key: pinHandleKey(ann.id),
        id: ann.id,
        kind: 'pin',
        number: ann.number,
        x: ann.x,
        y: ann.y,
        label: `Pin ${ann.number}`,
        annotation: ann,
      });
    }
  }
  return handles;
}

export function buildKeyboardAnnotation(
  tool: 'pin' | 'arrow',
  reticle: PhotoMarkupPoint,
  number: number,
  id: string,
): PhotoAnnotation {
  const x = clampMarkupPct(reticle.x);
  const y = clampMarkupPct(reticle.y);
  if (tool === 'arrow') {
    return {
      id,
      kind: 'arrow',
      number,
      x,
      y,
      x2: clampMarkupPct(x + PHOTO_MARKUP_DEFAULT_ARROW_OFFSET),
      y2: clampMarkupPct(y + PHOTO_MARKUP_DEFAULT_ARROW_OFFSET),
      note: '',
    };
  }
  return {
    id,
    kind: 'pin',
    number,
    x,
    y,
    note: '',
  };
}

export function nudgePhotoAnnotation(
  annotations: readonly PhotoAnnotation[],
  handle: PhotoMarkupHandle,
  dx: number,
  dy: number,
  isReadOnly: boolean,
): { next: PhotoAnnotation[] | null; announcement: string } {
  if (isReadOnly) {
    return {
      next: null,
      announcement: 'Photo markup is read-only. Changes are disabled.',
    };
  }

  let movedTo: PhotoMarkupPoint | null = null;
  const next = annotations.map((item) => {
    if (item.id !== handle.id) return item;
    if (handle.kind === 'arrow-end') {
      const nx = clampMarkupPct((item.x2 ?? item.x) + dx);
      const ny = clampMarkupPct((item.y2 ?? item.y) + dy);
      movedTo = { x: nx, y: ny };
      return { ...item, x2: nx, y2: ny };
    }
    const nx = clampMarkupPct(item.x + dx);
    const ny = clampMarkupPct(item.y + dy);
    movedTo = { x: nx, y: ny };
    return { ...item, x: nx, y: ny };
  });

  if (!movedTo) {
    return { next: null, announcement: `${handle.label} not found.` };
  }

  const target: PhotoMarkupPoint = movedTo;
  return {
    next,
    announcement: `Moved ${handle.label} to ${formatMarkupPct(target.x)}%, ${formatMarkupPct(target.y)}%.`,
  };
}

export function updatePhotoAnnotationCoord(
  annotations: readonly PhotoAnnotation[],
  id: string,
  field: 'x' | 'y' | 'x2' | 'y2',
  rawValue: number,
): PhotoAnnotation[] {
  const clamped = clampMarkupPct(rawValue);
  return annotations.map((item) => (item.id === id ? { ...item, [field]: clamped } : item));
}
