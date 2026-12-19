import type { TechPackProject } from '../../domain/schemas';
import type { EditorPlace } from './EditorFrame';

/** Typing in one box within this time of the last change counts as the same change. */
export const BURST_MS = 1000;

type Entry = { project: TechPackProject; place: EditorPlace };
export type HistoryStep = { project: TechPackProject; place: EditorPlace };
export type RecordContext = { place: EditorPlace; target: unknown; at: number };

/**
 * One undo list for the whole pack (Plan 3, Task 3; Hateem, 4 Dec 2026). Each
 * change keeps the pack as it was before and the step it was made in; 100 are
 * kept. Typing in one box is one change until you pause or leave the box. An
 * undone pack keeps the version number and label of the pack on screen, so
 * the next save is checked against what the studio saved last.
 */
export function createEditorHistory(limit = 100) {
  const past: Entry[] = [];
  const future: Entry[] = [];
  let last: { target: unknown; place: EditorPlace; at: number } | null = null;

  const keepVersion = (from: TechPackProject, onto: TechPackProject): TechPackProject =>
    from.revisionNumber === onto.revisionNumber && from.revisionLabel === onto.revisionLabel
      ? onto
      : { ...onto, revisionNumber: from.revisionNumber, revisionLabel: from.revisionLabel };

  return {
    record(before: TechPackProject, { place, target, at }: RecordContext) {
      const sameBurst =
        last !== null && target !== null && last.target === target && last.place === place && at - last.at < BURST_MS;
      if (!sameBurst) {
        past.push({ project: before, place });
        if (past.length > limit) past.shift();
        future.length = 0;
      }
      last = { target, place, at };
    },
    undo(current: TechPackProject): HistoryStep | null {
      last = null;
      const previous = past.pop();
      if (!previous) return null;
      future.push({ project: current, place: previous.place });
      return { project: keepVersion(current, previous.project), place: previous.place };
    },
    redo(current: TechPackProject): HistoryStep | null {
      last = null;
      const next = future.pop();
      if (!next) return null;
      past.push({ project: current, place: next.place });
      return { project: keepVersion(current, next.project), place: next.place };
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
  };
}
