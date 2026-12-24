import { isEditableTarget } from '../shell/helpContent';
import type { EditorPlace } from './EditorFrame';

export interface WorkspaceUndoKeyEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  defaultPrevented?: boolean;
  target?: unknown;
}

export type WorkspaceUndoAction = 'undo' | 'redo' | null;

const LOCAL_UNDO_SELECTOR = '[role="dialog"], [aria-modal="true"], [data-own-undo]';

/**
 * Determines whether a global workspace keydown event should trigger pack-level
 * undo or redo. Returns `null` when the shortcut should be left to the browser
 * or a local control (editable fields, dialogs, `[data-own-undo]`, or costing).
 */
export function resolveWorkspaceUndoAction(event: WorkspaceUndoKeyEventLike, place: EditorPlace): WorkspaceUndoAction {
  if (event.defaultPrevented) return null;
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  const isRedo =
    (key === 'z' && Boolean(event.shiftKey)) ||
    (key === 'y' && Boolean(event.ctrlKey) && !event.metaKey && !event.shiftKey);
  const isUndo = key === 'z' && !event.shiftKey;
  if (!isUndo && !isRedo) return null;
  if (place === 'costing') return null;
  if (isEditableTarget(event.target)) return null;
  const target = event.target as { closest?: (selector: string) => unknown } | null | undefined;
  if (target && typeof target.closest === 'function' && target.closest(LOCAL_UNDO_SELECTOR)) {
    return null;
  }
  return isRedo ? 'redo' : 'undo';
}
