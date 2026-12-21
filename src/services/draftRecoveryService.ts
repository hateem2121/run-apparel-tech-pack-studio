import { type TechPackProject, TechPackProjectSchema } from '../domain/schemas';
import {
  clampPanelWidth,
  DEFAULT_WORKSPACE_PREFERENCES,
  loadWorkspacePreferences,
  saveWorkspacePreferences,
  type WorkspaceLayoutPreferences,
} from './workspacePreferences';

export {
  clampPanelWidth,
  DEFAULT_WORKSPACE_PREFERENCES,
  loadWorkspacePreferences,
  saveWorkspacePreferences,
  type WorkspaceLayoutPreferences,
};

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

const DRAFT_BUFFER_PREFIX = 'run_tp_draft_buffer_v1_';
const DRAFT_BASE_PREFIX = 'run_tp_draft_base_v1_';

let pageWriter: { id: string; previousId?: string } | undefined;
const writtenBaseByStorage = new WeakMap<Storage, Map<string, string>>();

function getWrittenBaseMap(): Map<string, string> | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  let map = writtenBaseByStorage.get(window.localStorage);
  if (!map) {
    map = new Map<string, string>();
    writtenBaseByStorage.set(window.localStorage, map);
  } else if (window.localStorage.length === 0 && map.size > 0) {
    map.clear();
  }
  return map;
}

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

function baseBufferStorageKey(projectId: string, writerId?: string): string {
  return `${DRAFT_BASE_PREFIX}${projectId}${writerId ? `:${writerId}` : ''}`;
}

function baseStorageKeyForBufferKey(bufferKey: string): string {
  return `${DRAFT_BASE_PREFIX}${bufferKey.slice(DRAFT_BUFFER_PREFIX.length)}`;
}

function baseProjectSignature(baseProject: TechPackProject): string {
  return `${baseProject.id}:${baseProject.revisionNumber}:${baseProject.updatedAt}`;
}

function readCompanionBaseProject(bufferKey: string, expectedProjectId: string): TechPackProject | undefined {
  try {
    const raw = window.localStorage.getItem(baseStorageKeyForBufferKey(bufferKey));
    if (!raw) return undefined;
    const parsed = TechPackProjectSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.id !== expectedProjectId) return undefined;
    return parsed.data;
  } catch {
    return undefined;
  }
}

function readBuffer(key: string): BufferedDraftEnvelope | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BufferedDraftEnvelope;
    const draft = TechPackProjectSchema.safeParse(parsed.projectDraft);
    if (!draft.success || parsed.projectId !== draft.data.id) return null;
    // Preserve backward-compatible reading of legacy single-key envelopes that embed baseProject inline.
    let baseProject: TechPackProject | undefined;
    if (parsed.baseProject !== undefined) {
      const inlineBase = TechPackProjectSchema.safeParse(parsed.baseProject);
      baseProject = inlineBase.success ? inlineBase.data : undefined;
    } else {
      baseProject = readCompanionBaseProject(key, draft.data.id);
    }
    return {
      ...parsed,
      savedAtIso: parsed.savedAtIso || parsed.bufferedAt,
      projectDraft: draft.data,
      baseProject,
    };
  } catch {
    return null;
  }
}

export function evaluateBufferedDraftStatus(
  envelope: BufferedDraftEnvelope | null,
  serverProject: TechPackProject,
): {
  status: 'none' | 'recoverable_same_revision' | 'stale_conflict_newer_on_server';
  envelope: BufferedDraftEnvelope | null;
} {
  if (
    !envelope ||
    envelope.projectId !== serverProject.id ||
    envelope.organizationId !== serverProject.organizationId
  ) {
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

export const draftRecoveryService = {
  saveDraftToBuffer(
    project: TechPackProject,
    baseProject?: TechPackProject,
    userId?: string,
  ): BufferedDraftEnvelope | null {
    const validated = TechPackProjectSchema.safeParse(project);
    if (!validated.success) return null;

    const nowIso = new Date().toISOString();
    const writerId = typeof window === 'undefined' ? undefined : getPageWriter().id;
    const envelope: BufferedDraftEnvelope = {
      projectId: project.id,
      organizationId: project.organizationId,
      baseRevisionNumber: project.revisionNumber,
      bufferedAt: nowIso,
      savedAtIso: nowIso,
      projectDraft: validated.data,
      baseProject,
      draftOwnerId: userId ?? project.ownerUserId,
      writerId,
    };

    if (typeof window !== 'undefined') {
      try {
        const bufferKey = bufferStorageKey(project.id, writerId);
        const baseKey = baseBufferStorageKey(project.id, writerId);
        const writtenBaseMap = getWrittenBaseMap();

        if (baseProject) {
          const signature = baseProjectSignature(baseProject);
          if (writtenBaseMap?.get(baseKey) !== signature) {
            window.localStorage.setItem(baseKey, JSON.stringify(baseProject));
            writtenBaseMap?.set(baseKey, signature);
          }
        } else {
          window.localStorage.removeItem(baseKey);
          writtenBaseMap?.delete(baseKey);
        }

        const { baseProject: _splitBaseProject, ...storedEnvelope } = envelope;
        window.localStorage.setItem(bufferKey, JSON.stringify(storedEnvelope));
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
      return (
        candidates.find((entry) => writer.previousId && entry.writerId === writer.previousId) ??
        candidates.sort((a, b) => b.bufferedAt.localeCompare(a.bufferedAt))[0] ??
        null
      );
    } catch {
      return null;
    }
  },

  clearBufferedDraft(projectId: string, ownDraft?: BufferedDraftEnvelope | null): void {
    if (typeof window === 'undefined' || ownDraft === null) return;
    try {
      const writerId = ownDraft ? ownDraft.writerId : getPageWriter().id;
      const key = bufferStorageKey(projectId, writerId);
      if (ownDraft) {
        const stored = readBuffer(key);
        if (
          !stored ||
          stored.bufferedAt !== ownDraft.bufferedAt ||
          JSON.stringify(stored.projectDraft) !== JSON.stringify(ownDraft.projectDraft)
        )
          return;
      }
      const baseKey = baseBufferStorageKey(projectId, writerId);
      window.localStorage.removeItem(key);
      window.localStorage.removeItem(baseKey);
      getWrittenBaseMap()?.delete(baseKey);
    } catch {
      // Restricted browser storage does not affect the server save.
    }
  },

  loadWorkspacePreferences,
  saveWorkspacePreferences,
};
