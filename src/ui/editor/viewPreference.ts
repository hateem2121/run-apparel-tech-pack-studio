import { useCallback, useSyncExternalStore } from 'react';
import type { EditingMode } from '../../domain/schemas';
import { loadWorkspacePreferences, saveWorkspacePreferences } from '../../services/draftRecoveryService';

/**
 * Simple (shown today as "Guided") or Expert ("Professional"). Each person's
 * own choice, kept in their browser and never saved in the pack. Packs still
 * carry `editingMode` from before; it only decides the view for someone who
 * has not chosen yet.
 */
export type EditorView = 'simple' | 'expert';

const listeners = new Set<() => void>();

/** Today's screens still say "Guided" and "Professional". */
export function editorViewFromMode(mode?: EditingMode): EditorView {
  return mode === 'professional' ? 'expert' : 'simple';
}

export function readEditorView(userId: string, legacy?: EditingMode): EditorView {
  const stored = loadWorkspacePreferences().editorViewByUser?.[userId];
  if (stored === 'simple' || stored === 'expert') return stored;
  return editorViewFromMode(legacy);
}

export function writeEditorView(userId: string, view: EditorView): void {
  const current = loadWorkspacePreferences().editorViewByUser ?? {};
  saveWorkspacePreferences({ editorViewByUser: { ...current, [userId]: view } });
  for (const listener of listeners) listener();
}

// Other tabs of the same browser change local storage too; the `storage`
// event tells this tab.
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export type MeasurementLayout = 'cards' | 'table';

export function measurementLayoutFromMode(mode?: EditingMode): MeasurementLayout {
  return mode === 'professional' ? 'table' : 'cards';
}

export function readMeasurementLayout(userId: string, legacy?: EditingMode): MeasurementLayout {
  const prefs = loadWorkspacePreferences();
  const stored = prefs.measurementLayoutByUser?.[userId];
  if (stored === 'cards' || stored === 'table') return stored;
  const legacyView = prefs.editorViewByUser?.[userId];
  if (legacyView === 'expert') return 'table';
  if (legacyView === 'simple') return 'cards';
  return measurementLayoutFromMode(legacy);
}

export function writeMeasurementLayout(userId: string, layout: MeasurementLayout): void {
  const current = loadWorkspacePreferences().measurementLayoutByUser ?? {};
  saveWorkspacePreferences({ measurementLayoutByUser: { ...current, [userId]: layout } });
  for (const listener of listeners) listener();
}

export function useMeasurementLayout(
  userId: string,
  legacy?: EditingMode,
): [MeasurementLayout, (layout: MeasurementLayout) => void] {
  const layout = useSyncExternalStore(subscribe, () => readMeasurementLayout(userId, legacy));
  const setLayout = useCallback((next: MeasurementLayout) => writeMeasurementLayout(userId, next), [userId]);
  return [layout, setLayout];
}

export function useEditorView(userId: string, legacy?: EditingMode): [EditorView, (view: EditorView) => void] {
  const view = useSyncExternalStore(subscribe, () => readEditorView(userId, legacy));
  const setView = useCallback((next: EditorView) => writeEditorView(userId, next), [userId]);
  return [view, setView];
}
