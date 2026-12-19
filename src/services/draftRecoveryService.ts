import { TechPackProject, TechPackProjectSchema } from '../domain/schemas';

/**
 * Local Draft Recovery Buffer & Workspace Layout Preferences Service.
 *
 * Provides protection against accidental tab closure or network interruption
 * before backend SQLite persistence confirms a save, without claiming full
 * offline application operation.
 *
 * Also manages persistent user preferences for the Concept B 3-Zone Professional
 * Workspace (resizable left navigation width, right inspector width, collapsed
 * states, and table density).
 */

export interface BufferedDraftEnvelope {
  projectId: string;
  organizationId: string;
  baseRevisionNumber: number;
  bufferedAt: string;
  savedAtIso: string;
  projectDraft: TechPackProject;
  baseProject?: TechPackProject;
  draftOwnerId?: string;
  writerId?: string;
}

export interface WorkspaceLayoutPreferences {
  leftNavWidthPx: number;
  rightInspectorWidthPx: number;
  isLeftNavCollapsed: boolean;
  isRightInspectorCollapsed: boolean;
  tableDensity: 'compact' | 'comfortable';
  dashboardViewMode: 'table' | 'cards';
  /** Each person's Simple or Expert view, by user id (src/ui/editor/viewPreference.ts). */
  editorViewByUser?: Record<string, 'simple' | 'expert'>;
  /** Each person's Step 2 measurements layout ('cards' or 'table'), by user id (src/ui/editor/viewPreference.ts). */
  measurementLayoutByUser?: Record<string, 'cards' | 'table'>;
}

function normalizeEditorViews(value: unknown): Record<string, 'simple' | 'expert'> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const kept = Object.entries(value as Record<string, unknown>).filter(
    (entry): entry is [string, 'simple' | 'expert'] => entry[1] === 'simple' || entry[1] === 'expert'
  );
  return kept.length ? Object.fromEntries(kept) : undefined;
}

function normalizeMeasurementLayouts(value: unknown): Record<string, 'cards' | 'table'> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const kept = Object.entries(value as Record<string, unknown>).filter(
    (entry): entry is [string, 'cards' | 'table'] => entry[1] === 'cards' || entry[1] === 'table'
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

const DRAFT_BUFFER_PREFIX = 'run_tp_draft_buffer_v1_';
const WORKSPACE_PREFS_KEY = 'run_tp_workspace_prefs_v1';

let pageWriter: { id: string; previousId?: string } | undefined;

function getPageWriter() {
  if (pageWriter) return pageWriter;
  const key = 'run_tp_draft_writer';
  const id = globalThis.crypto?.randomUUID?.() ?? `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  pageWriter = { id };
  try {
    // Tabs opened by another tab can inherit its session storage. A fresh writer keeps their copies separate.
    pageWriter.previousId = window.sessionStorage.getItem(key) ?? undefined;
    window.sessionStorage.setItem(key, id);
  } catch {
    // A page can still use its own writer when session storage is disabled.
  }
  return pageWriter;
}

function bufferStorageKey(projectId: string, writerId?: string): string {
  return `${DRAFT_BUFFER_PREFIX}${projectId}${writerId ? `:${writerId}` : ''}`;
}

function readBuffer(key: string): BufferedDraftEnvelope | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BufferedDraftEnvelope;
    const draft = TechPackProjectSchema.safeParse(parsed.projectDraft);
    const base = TechPackProjectSchema.safeParse(parsed.baseProject);
    if (!draft.success || parsed.projectId !== draft.data.id) return null;
    return { ...parsed, savedAtIso: parsed.savedAtIso || parsed.bufferedAt,
      projectDraft: draft.data, baseProject: base.success ? base.data : undefined };
  } catch {
    return null;
  }
}


export function clampPanelWidth(width: number, min: number, max: number): number {
  if (!Number.isFinite(width)) return min;
  return Math.max(min, Math.min(max, Math.round(width)));
}

export function evaluateBufferedDraftStatus(
  envelope: BufferedDraftEnvelope | null,
  serverProject: TechPackProject
): {
  status: 'none' | 'recoverable_same_revision' | 'stale_conflict_newer_on_server';
  envelope: BufferedDraftEnvelope | null;
} {
  if (!envelope || envelope.projectId !== serverProject.id || envelope.organizationId !== serverProject.organizationId) {
    return { status: 'none', envelope: null };
  }

  // If the draft matches the server payload identically, no recovery needed
  if (JSON.stringify(envelope.projectDraft) === JSON.stringify(serverProject)) {
    return { status: 'none', envelope: null };
  }

  if (
    envelope.baseRevisionNumber !== serverProject.revisionNumber ||
    (envelope.baseProject ?? envelope.projectDraft).updatedAt !== serverProject.updatedAt
  ) {
    return {
      status: 'stale_conflict_newer_on_server',
      envelope,
    };
  }

  return {
    status: 'recoverable_same_revision',
    envelope,
  };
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
      leftNavWidthPx: clampPanelWidth(
        parsed.leftNavWidthPx ?? DEFAULT_WORKSPACE_PREFERENCES.leftNavWidthPx,
        180,
        340
      ),
      rightInspectorWidthPx: clampPanelWidth(
        parsed.rightInspectorWidthPx ?? DEFAULT_WORKSPACE_PREFERENCES.rightInspectorWidthPx,
        260,
        440
      ),
      isLeftNavCollapsed: Boolean(parsed.isLeftNavCollapsed),
      isRightInspectorCollapsed: Boolean(parsed.isRightInspectorCollapsed),
      tableDensity: parsed.tableDensity === 'comfortable' ? 'comfortable' : 'compact',
      dashboardViewMode: parsed.dashboardViewMode === 'table' ? 'table' : 'cards',
      editorViewByUser: normalizeEditorViews(parsed.editorViewByUser),
      measurementLayoutByUser: normalizeMeasurementLayouts(parsed.measurementLayoutByUser),
    };
  } catch {
    return DEFAULT_WORKSPACE_PREFERENCES;
  }
}

export function saveWorkspacePreferences(
  patchOrPrefs: Partial<WorkspaceLayoutPreferences>
): WorkspaceLayoutPreferences {
  const current = loadWorkspacePreferences();
  const merged = { ...current, ...patchOrPrefs };
  const normalized: WorkspaceLayoutPreferences = {
    leftNavWidthPx: clampPanelWidth(merged.leftNavWidthPx, 180, 340),
    rightInspectorWidthPx: clampPanelWidth(merged.rightInspectorWidthPx, 260, 440),
    isLeftNavCollapsed: Boolean(merged.isLeftNavCollapsed),
    isRightInspectorCollapsed: Boolean(merged.isRightInspectorCollapsed),
    tableDensity: merged.tableDensity === 'comfortable' ? 'comfortable' : 'compact',
    dashboardViewMode: merged.dashboardViewMode === 'table' ? 'table' : 'cards',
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

export const draftRecoveryService = {
  saveDraftToBuffer(project: TechPackProject, baseProject?: TechPackProject, userId?: string): BufferedDraftEnvelope | null {
    const validated = TechPackProjectSchema.safeParse(project);
    if (!validated.success) return null;

    const nowIso = new Date().toISOString();
    const envelope: BufferedDraftEnvelope = {
      projectId: project.id,
      organizationId: project.organizationId,
      baseRevisionNumber: project.revisionNumber,
      bufferedAt: nowIso,
      savedAtIso: nowIso,
      projectDraft: validated.data,
      baseProject,
      draftOwnerId: userId ?? project.ownerUserId,
      writerId: typeof window === 'undefined' ? undefined : getPageWriter().id,
    };

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          bufferStorageKey(project.id, envelope.writerId),
          JSON.stringify(envelope)
        );
      } catch {
        return null;
      }
    }
    return envelope;
  },

  loadBufferedDraft(projectId: string, userId?: string): BufferedDraftEnvelope | null {
    if (typeof window === 'undefined') return null;
    try {
      const prefix = bufferStorageKey(projectId);
      const writer = getPageWriter();
      const candidates: BufferedDraftEnvelope[] = [];
      for (let index = 0; index < window.localStorage.length; index++) {
        const key = window.localStorage.key(index);
        if (!key || (key !== prefix && !key.startsWith(`${prefix}:`))) continue;
        const entry = readBuffer(key);
        if (!entry || (userId && (entry.draftOwnerId ?? entry.projectDraft.ownerUserId) !== userId)) continue;
        if (entry.writerId === writer.id) return entry;
        candidates.push(entry);
      }
      return candidates.find(entry => writer.previousId && entry.writerId === writer.previousId)
        ?? candidates.sort((a, b) => b.bufferedAt.localeCompare(a.bufferedAt))[0] ?? null;
    } catch {
      return null;
    }
  },

  clearBufferedDraft(projectId: string, ownDraft?: BufferedDraftEnvelope | null): void {
    if (typeof window === 'undefined' || ownDraft === null) return;
    try {
      const key = bufferStorageKey(projectId, ownDraft ? ownDraft.writerId : getPageWriter().id);
      if (ownDraft) {
        const stored = readBuffer(key);
        if (!stored || stored.bufferedAt !== ownDraft.bufferedAt ||
          JSON.stringify(stored.projectDraft) !== JSON.stringify(ownDraft.projectDraft)) return;
      }
      window.localStorage.removeItem(key);
    } catch {
      // Restricted browser storage does not affect the server save.
    }
  },

  loadWorkspacePreferences,
  saveWorkspacePreferences,
};
