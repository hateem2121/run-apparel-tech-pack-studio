/**
 * Undo and redo for editor changes. `push` keeps the state before a change;
 * `undo` and `redo` take the state on screen now and return the one to show.
 * The oldest step drops off after `limit` steps.
 */
export function createUndoStack<T>(limit = 100) {
  const past: T[] = [];
  const future: T[] = [];
  return {
    push(state: T) {
      past.push(state);
      if (past.length > limit) past.shift();
      future.length = 0;
    },
    undo(current: T): T | null {
      const previous = past.pop();
      if (previous === undefined) return null;
      future.push(current);
      return previous;
    },
    redo(current: T): T | null {
      const next = future.pop();
      if (next === undefined) return null;
      past.push(current);
      return next;
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
  };
}
