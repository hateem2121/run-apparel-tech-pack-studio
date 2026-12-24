/**
 * Workspace Layout Preferences Service.
 *
 * Manages persistent browser-local user preferences for workspace layout
 * (resizable left navigation width, right inspector width, collapsed states,
 * table density, dashboard view mode, and per-user Simple/Expert editor view).
 *
 * Kept separate from draftRecoveryService.ts so lightweight shell and home
 * routes do not pull TechPackProjectSchema or zod into the initial bundle.
 */

export type DashboardViewMode = 'table' | 'cards' | 'board';

export interface WorkspaceLayoutPreferences {
  leftNavWidthPx: number;
  rightInspectorWidthPx: number;
  isLeftNavCollapsed: boolean;
  isRightInspectorCollapsed: boolean;
  tableDensity: 'compact' | 'comfortable';
  dashboardViewMode: DashboardViewMode;
  /** Each person's Simple or Expert view, by user id (src/ui/editor/viewPreference.ts). */
  editorViewByUser?: Record<string, 'simple' | 'expert'>;
  /** Each person's Step 2 measurement layout, by user id (src/ui/editor/viewPreference.ts). */
  measurementLayoutByUser?: Record<string, 'cards' | 'table'>;
}

function normalizeDashboardViewMode(value: unknown): DashboardViewMode {
  if (value === 'table' || value === 'board') return value;
  return 'cards';
}

function normalizeEditorViews(value: unknown): Record<string, 'simple' | 'expert'> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const kept = Object.entries(value as Record<string, unknown>).filter(
    (entry): entry is [string, 'simple' | 'expert'] => entry[1] === 'simple' || entry[1] === 'expert',
  );
  return kept.length ? Object.fromEntries(kept) : undefined;
}

function normalizeMeasurementLayouts(value: unknown): Record<string, 'cards' | 'table'> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const kept = Object.entries(value as Record<string, unknown>).filter(
    (entry): entry is [string, 'cards' | 'table'] => entry[1] === 'cards' || entry[1] === 'table',
  );
  return kept.length ? Object.fromEntries(kept) : undefined;
}

export const DEFAULT_WORKSPACE_PREFERENCES: WorkspaceLayoutPreferences = {
  leftNavWidthPx: 232,
  rightInspectorWidthPx: 320,
  isLeftNavCollapsed: false,
  isRightInspectorCollapsed: false,
  tableDensity: 'compact',
  dashboardViewMode: 'cards',
};

const WORKSPACE_PREFS_KEY = 'run_tp_workspace_prefs_v1';

export function clampPanelWidth(width: number, min: number, max: number): number {
  if (!Number.isFinite(width)) return min;
  return Math.max(min, Math.min(max, Math.round(width)));
}

export function loadWorkspacePreferences(): WorkspaceLayoutPreferences {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_WORKSPACE_PREFERENCES;
  }
  try {
    const raw = window.localStorage.getItem(WORKSPACE_PREFS_KEY);
    if (!raw) return DEFAULT_WORKSPACE_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayoutPreferences>;
    return {
      leftNavWidthPx: clampPanelWidth(parsed.leftNavWidthPx ?? DEFAULT_WORKSPACE_PREFERENCES.leftNavWidthPx, 180, 340),
      rightInspectorWidthPx: clampPanelWidth(
        parsed.rightInspectorWidthPx ?? DEFAULT_WORKSPACE_PREFERENCES.rightInspectorWidthPx,
        260,
        440,
      ),
      isLeftNavCollapsed: Boolean(parsed.isLeftNavCollapsed),
      isRightInspectorCollapsed: Boolean(parsed.isRightInspectorCollapsed),
      tableDensity: parsed.tableDensity === 'comfortable' ? 'comfortable' : 'compact',
      dashboardViewMode: normalizeDashboardViewMode(parsed.dashboardViewMode),
      editorViewByUser: normalizeEditorViews(parsed.editorViewByUser),
      measurementLayoutByUser: normalizeMeasurementLayouts(parsed.measurementLayoutByUser),
    };
  } catch {
    return DEFAULT_WORKSPACE_PREFERENCES;
  }
}

export function saveWorkspacePreferences(
  patchOrPrefs: Partial<WorkspaceLayoutPreferences>,
): WorkspaceLayoutPreferences {
  const current = loadWorkspacePreferences();
  const merged = { ...current, ...patchOrPrefs };
  const normalized: WorkspaceLayoutPreferences = {
    leftNavWidthPx: clampPanelWidth(merged.leftNavWidthPx, 180, 340),
    rightInspectorWidthPx: clampPanelWidth(merged.rightInspectorWidthPx, 260, 440),
    isLeftNavCollapsed: Boolean(merged.isLeftNavCollapsed),
    isRightInspectorCollapsed: Boolean(merged.isRightInspectorCollapsed),
    tableDensity: merged.tableDensity === 'comfortable' ? 'comfortable' : 'compact',
    dashboardViewMode: normalizeDashboardViewMode(merged.dashboardViewMode),
    editorViewByUser: normalizeEditorViews(merged.editorViewByUser),
    measurementLayoutByUser: normalizeMeasurementLayouts(merged.measurementLayoutByUser),
  };

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(WORKSPACE_PREFS_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage errors
    }
  }
  return normalized;
}
