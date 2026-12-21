import { useCallback, useSyncExternalStore } from 'react';
import type { EditingMode } from '../../domain/schemas';
import { loadWorkspacePreferences, saveWorkspacePreferences } from '../../services/workspacePreferences';

const listeners = new Set<() => void>();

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
