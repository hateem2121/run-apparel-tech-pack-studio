import type { DrawingAnnotation, DrawingVectorObject, TechnicalDrawingDoc } from '../../../domain/schemas';
import { drawingDocumentService, vectorCadOperations } from '../../../services/drawingAdapter';

export type CanvasPoint = { x: number; y: number };

export type DrawingCanvasEntity =
  | {
      kind: 'object';
      key: string;
      id: string;
      label: string;
      x: number;
      y: number;
      locked: boolean;
      object: DrawingVectorObject;
    }
  | {
      kind: 'pin_anchor';
      key: string;
      pinId: string;
      badgeNumber: number;
      label: string;
      x: number;
      y: number;
      annotation: DrawingAnnotation;
    }
  | {
      kind: 'pin_target';
      key: string;
      pinId: string;
      badgeNumber: number;
      label: string;
      x: number;
      y: number;
      annotation: DrawingAnnotation;
    };

export const objectEntityKey = (objectId: string) => `obj:${objectId}`;
export const pinAnchorEntityKey = (pinId: string) => `pin-anchor:${pinId}`;
export const pinTargetEntityKey = (pinId: string) => `pin-target:${pinId}`;

export function clampArtboardPoint(pt: CanvasPoint, width: number, height: number): CanvasPoint {
  return {
    x: Math.max(0, Math.min(width, Math.round(pt.x))),
    y: Math.max(0, Math.min(height, Math.round(pt.y))),
  };
}

export function getNudgeDelta(
  key: string,
  gridStep: number,
  shiftKey: boolean,
  fineStep = 2,
): { dx: number; dy: number } | null {
  const step = shiftKey ? fineStep : Math.max(1, gridStep);
  switch (key) {
    case 'ArrowLeft':
      return { dx: -step, dy: 0 };
    case 'ArrowRight':
      return { dx: step, dy: 0 };
    case 'ArrowUp':
      return { dx: 0, dy: -step };
    case 'ArrowDown':
      return { dx: 0, dy: step };
    default:
      return null;
  }
}

export function getDrawingCanvasEntities(drawing: TechnicalDrawingDoc): DrawingCanvasEntity[] {
  const entities: DrawingCanvasEntity[] = [];
  const sortedLayers = drawing.layers.toSorted((a, b) => a.order - b.order);

  for (const layer of sortedLayers) {
    if (!layer.visible) continue;
    for (const obj of drawing.vectorObjects) {
      if (obj.layerId !== layer.id || !obj.visible) continue;
      entities.push({
        kind: 'object',
        key: objectEntityKey(obj.id),
        id: obj.id,
        label: obj.name || `${obj.kind} shape`,
        x: Math.round(obj.x),
        y: Math.round(obj.y),
        locked: Boolean(layer.locked || obj.locked),
        object: obj,
      });
    }
  }

  drawing.annotations.forEach((ann, idx) => {
    const badgeNumber = ann.badgeNumber ?? idx + 1;
    const baseName = ann.annotationKind === 'text_note' ? `Note ${ann.label}` : `Pin ${badgeNumber} ${ann.label}`;
    entities.push({
      kind: 'pin_anchor',
      key: pinAnchorEntityKey(ann.id),
      pinId: ann.id,
      badgeNumber,
      label: `${baseName} anchor`,
      x: Math.round(ann.anchorX),
      y: Math.round(ann.anchorY),
      annotation: ann,
    });
    entities.push({
      kind: 'pin_target',
      key: pinTargetEntityKey(ann.id),
      pinId: ann.id,
      badgeNumber,
      label: `${baseName} badge`,
      x: Math.round(ann.targetX),
      y: Math.round(ann.targetY),
      annotation: ann,
    });
  });

  return entities;
}

export function resolveRovingFocusKey(
  keys: readonly string[],
  currentKey: string | null,
  preferredKey?: string | null,
): string | null {
  if (keys.length === 0) return null;
  if (currentKey && keys.includes(currentKey)) return currentKey;
  if (preferredKey && keys.includes(preferredKey)) return preferredKey;
  return keys[0] ?? null;
}

export function cycleRovingFocusKey(
  keys: readonly string[],
  currentKey: string | null,
  direction: 1 | -1,
): string | null {
  if (keys.length === 0) return null;
  const currentIdx = currentKey ? keys.indexOf(currentKey) : -1;
  if (currentIdx === -1) return direction === 1 ? keys[0] : keys[keys.length - 1];
  const nextIdx = (currentIdx + direction + keys.length) % keys.length;
  return keys[nextIdx] ?? null;
}

export function nudgeDrawingEntity(
  drawing: TechnicalDrawingDoc,
  entity: DrawingCanvasEntity,
  dx: number,
  dy: number,
  isReadOnly: boolean,
): { next: TechnicalDrawingDoc | null; announcement: string } {
  if (isReadOnly) {
    return { next: null, announcement: 'Drawing is read-only. Changes are disabled.' };
  }

  const artW = drawing.artboard?.width || 1000;
  const artH = drawing.artboard?.height || 620;

  if (entity.kind === 'object') {
    const layer = drawing.layers.find((l) => l.id === entity.object.layerId);
    if (entity.locked || layer?.locked || entity.object.locked) {
      return {
        next: null,
        announcement: `${entity.label} is locked and cannot be moved.`,
      };
    }
    const next = vectorCadOperations.transformObjects(drawing, [entity.id], { dx, dy });
    const updated = next.vectorObjects.find((o) => o.id === entity.id);
    const nx = Math.round(updated?.x ?? entity.x + dx);
    const ny = Math.round(updated?.y ?? entity.y + dy);
    return {
      next,
      announcement: `Moved ${entity.label} to ${nx}, ${ny}.`,
    };
  }

  if (entity.kind === 'pin_anchor') {
    const clamped = clampArtboardPoint(
      { x: entity.annotation.anchorX + dx, y: entity.annotation.anchorY + dy },
      artW,
      artH,
    );
    const next = drawingDocumentService.addOrUpdateAnnotation(drawing, {
      ...entity.annotation,
      anchorX: clamped.x,
      anchorY: clamped.y,
    });
    return {
      next,
      announcement: `Moved ${entity.label} to ${clamped.x}, ${clamped.y}.`,
    };
  }

  const clamped = clampArtboardPoint(
    { x: entity.annotation.targetX + dx, y: entity.annotation.targetY + dy },
    artW,
    artH,
  );
  const next = drawingDocumentService.addOrUpdateAnnotation(drawing, {
    ...entity.annotation,
    targetX: clamped.x,
    targetY: clamped.y,
  });
  return {
    next,
    announcement: `Moved ${entity.label} to ${clamped.x}, ${clamped.y}.`,
  };
}

export function deleteDrawingObjectByKeyboard(
  drawing: TechnicalDrawingDoc,
  objectId: string,
  isReadOnly: boolean,
): { next: TechnicalDrawingDoc | null; announcement: string } {
  if (isReadOnly) {
    return { next: null, announcement: 'Drawing is read-only. Cannot delete shapes.' };
  }
  const obj = drawing.vectorObjects.find((o) => o.id === objectId);
  if (!obj) {
    return { next: null, announcement: 'Shape not found.' };
  }
  const layer = drawing.layers.find((l) => l.id === obj.layerId);
  if (obj.locked || layer?.locked) {
    return {
      next: null,
      announcement: `${obj.name || 'Shape'} is locked and cannot be deleted.`,
    };
  }
  const next = vectorCadOperations.deleteObjects(drawing, [obj.id]);
  return {
    next,
    announcement: `Deleted ${obj.name || 'shape'}.`,
  };
}
