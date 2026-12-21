import { Check, Copy, Factory, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { StatusChip } from '../../components/StatusChip';

export interface FactorySharingPanelProps {
  project: TechPackProject;
  hasSubmittedSnapshot: boolean;
  onSharedUpdated?: (organizationIds: string[]) => void;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
}

export function FactorySharingPanel({
  project,
  hasSubmittedSnapshot,
  onSharedUpdated,
  onStatusMessage,
}: FactorySharingPanelProps) {
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>(project.sharedWithFactoryOrganizationIds ?? []);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const savedKey = useMemo(
    () => [...(project.sharedWithFactoryOrganizationIds ?? [])].sort().join(','),
    [project.sharedWithFactoryOrganizationIds],
  );

  const savedIdsKey = `${project.id}:${savedKey}`;
  const lastSavedIdsKeyRef = useRef(savedIdsKey);
  useEffect(() => {
    if (lastSavedIdsKeyRef.current === savedIdsKey) return;
    lastSavedIdsKeyRef.current = savedIdsKey;
    setSelectedIds(project.sharedWithFactoryOrganizationIds ?? []);
  }, [savedIdsKey, project.sharedWithFactoryOrganizationIds]);

  const loadWorkspaces = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await techPackApiClient.listFactoryWorkspaces();
      setWorkspaces(res.workspaces);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load active factory workspaces.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const isDirty = useMemo(() => {
    const currentKey = [...selectedIds].sort().join(',');
    return currentKey !== savedKey;
  }, [selectedIds, savedKey]);

  const packUrl = useMemo(() => {
    if (typeof window === 'undefined') return `/?view=specification&project=${encodeURIComponent(project.id)}`;
    return `${window.location.origin}/?view=specification&project=${encodeURIComponent(project.id)}`;
  }, [project.id]);

  const toggleWorkspace = (workspaceId: string, checked: boolean) => {
    setSavedNotice(null);
    setSelectedIds((prev) =>
      checked ? [...new Set([...prev, workspaceId])] : prev.filter((id) => id !== workspaceId),
    );
  };

  const handleSaveSharing = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await techPackApiClient.setProjectFactorySharing(project.id, selectedIds);
      setSelectedIds(res.sharedWithFactoryOrganizationIds);
      onSharedUpdated?.(res.sharedWithFactoryOrganizationIds);
      const count = res.sharedWithFactoryOrganizationIds.length;
      const msg =
        count === 0
          ? 'Factory sharing cleared. No external factories can view this pack.'
          : `Shared ${project.style.styleCode} with ${count} factory ${count === 1 ? 'workspace' : 'workspaces'}.`;
      setSavedNotice(msg);
      onStatusMessage?.('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save factory sharing.';
      setError(msg);
      onStatusMessage?.('error', msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyLink = async () => {
    try {
      let copied = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(packUrl);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (!copied && typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = packUrl;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        try {
          copied = document.execCommand('copy');
        } finally {
          document.body.removeChild(textarea);
        }
      }
      if (!copied) {
        throw new Error('Clipboard copy unavailable');
      }
      setError(null);
      setCopiedLink(true);
      onStatusMessage?.('success', 'Copied direct pack link for factory reviewers.');
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      const msg = 'Could not copy link automatically. Copy it from the box below.';
      setCopiedLink(false);
      setError(msg);
      onStatusMessage?.('error', msg);
    }
  };

  return (
    <section
      aria-label="Share with factory workspaces"
      data-testid="factory-sharing-panel"
      className="flex flex-col gap-4 rounded-panel bg-surface p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-2 text-subhead font-bold text-text">
              <Factory aria-hidden className="size-5 text-accent" />
              Factory workspace sharing
            </h3>
            <StatusChip tone={selectedIds.length > 0 ? 'done' : 'todo'}>
              {selectedIds.length === 0
                ? 'Not shared'
                : `Shared with ${selectedIds.length} ${selectedIds.length === 1 ? 'factory' : 'factories'}`}
            </StatusChip>
          </div>
          <p className="text-label text-muted">
            Select active factory workspaces that can read the latest submitted snapshot and post live comments.
            Factories never see costing sheets, private drafts, or other factory workspaces.
          </p>
        </div>
        <Button size="small" variant="quiet" isDisabled={isLoading} onPress={() => void loadWorkspaces()}>
          <RefreshCw aria-hidden className="size-4" />
          {isLoading ? 'Loading…' : 'Refresh'}
        </Button>
      </div>

      {!hasSubmittedSnapshot && (
        <p className="rounded-card bg-wash p-3 text-label text-muted" data-testid="factory-sharing-unsubmitted-note">
          This pack has not been submitted yet. You can pre-select factories now, and they will gain read-only access as
          soon as a submitted snapshot is created.
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-card bg-wash p-3 text-label text-danger">
          {error}
        </p>
      )}

      {isLoading ? (
        <p className="text-label text-muted">Loading active factory workspaces…</p>
      ) : workspaces.length === 0 ? (
        <p className="rounded-card bg-wash p-4 text-label text-muted" data-testid="factory-sharing-empty">
          No active factory workspaces exist yet. Invite a factory partner from Manage access to share packs directly.
        </p>
      ) : (
        <ul className="flex flex-col gap-1 rounded-card bg-wash p-2" data-testid="factory-workspaces-list">
          {workspaces.map((workspace) => (
            <li key={workspace.id}>
              <CheckboxRow
                label={workspace.name}
                isSelected={selectedIds.includes(workspace.id)}
                isDisabled={isSaving}
                inputTestId={`factory-workspace-checkbox-${workspace.id}`}
                onChange={(checked) => toggleWorkspace(workspace.id, checked)}
              />
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="primary"
          size="small"
          data-testid="btn-save-factory-sharing"
          isDisabled={isSaving || isLoading || !isDirty || workspaces.length === 0}
          onPress={() => void handleSaveSharing()}
        >
          {isSaving ? 'Saving…' : 'Save factory sharing'}
        </Button>
        <Button
          size="small"
          variant="quiet"
          data-testid="btn-copy-factory-pack-link"
          onPress={() => void handleCopyLink()}
        >
          {copiedLink ? <Check aria-hidden className="size-4 text-accent" /> : <Copy aria-hidden className="size-4" />}
          {copiedLink ? 'Link copied' : 'Copy pack link'}
        </Button>
      </div>

      <div className="flex flex-col gap-1 rounded-card bg-wash px-3 py-2.5">
        <span className="text-meta font-semibold text-muted">Direct link for signed-in factory reviewers</span>
        <code data-testid="factory-pack-direct-url" className="break-all font-mono text-meta text-text select-all">
          {packUrl}
        </code>
      </div>

      <div role="status" aria-live="polite">
        {savedNotice && (
          <p data-testid="factory-sharing-saved-notice" className="rounded-card bg-wash p-3 text-label text-text">
            {savedNotice}
          </p>
        )}
      </div>
    </section>
  );
}
