import { Check, Copy, Factory, Link2, Lock, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import type { ActorIdentity, FactoryWorkspaceSummary, GuestShareLinkSummary } from '../../../services/contracts';
import { Button } from '../../components/Button';
import { StatusChip } from '../../components/StatusChip';

export interface FactorySharingPanelProps {
  project: TechPackProject;
  activeActor: ActorIdentity;
  hasSubmittedSnapshot: boolean;
  onSharedUpdated?: (organizationIds: string[]) => void;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
}

function formatExpiryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function FactorySharingPanel({
  project,
  activeActor,
  hasSubmittedSnapshot,
  onSharedUpdated,
  onStatusMessage,
}: FactorySharingPanelProps) {
  const isCustomer = activeActor.role === 'customer';
  const isReadOnlyViewer = isCustomer && activeActor.brandRole === 'viewer';
  const canManageSharing = !isReadOnlyViewer && activeActor.role !== 'factory';
  const canInviteFactory = isCustomer && (activeActor.isOrgOwner === true || activeActor.brandRole === 'owner');

  const [workspaces, setWorkspaces] = useState<FactoryWorkspaceSummary[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>(project.sharedWithFactoryOrganizationIds ?? []);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [copiedPackLink, setCopiedPackLink] = useState(false);

  // Inline invite factory partner state
  const [inviteFactoryName, setInviteFactoryName] = useState('');
  const [inviteFactoryEmail, setInviteFactoryEmail] = useState('');
  const [isSendingInvite, setIsSendingInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [lastCreatedInvite, setLastCreatedInvite] = useState<{
    factoryName: string;
    email: string;
    inviteUrl: string;
  } | null>(null);
  const [copiedInviteUrl, setCopiedInviteUrl] = useState(false);

  // Expiring guest links state
  const [guestLinks, setGuestLinks] = useState<GuestShareLinkSummary[]>([]);
  const [isLoadingGuestLinks, setIsLoadingGuestLinks] = useState(true);
  const [guestLinkError, setGuestLinkError] = useState<string | null>(null);
  const [showCreateGuestLink, setShowCreateGuestLink] = useState(false);
  const [guestLabel, setGuestLabel] = useState('');
  const [guestExpiryDays, setGuestExpiryDays] = useState<number>(14);
  const [guestPasscode, setGuestPasscode] = useState('');
  const [isCreatingGuestLink, setIsCreatingGuestLink] = useState(false);
  const [revokingLinkId, setRevokingLinkId] = useState<string | null>(null);
  const [sessionShareUrls, setSessionShareUrls] = useState<Record<string, string>>({});
  const [copiedGuestLinkId, setCopiedGuestLinkId] = useState<string | null>(null);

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
      setError(err instanceof Error ? err.message : 'Could not load linked factory workspaces.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadGuestLinks = useCallback(async () => {
    setIsLoadingGuestLinks(true);
    setGuestLinkError(null);
    try {
      const res = await techPackApiClient.listProjectGuestLinks(project.id);
      setGuestLinks(res.links);
    } catch (err) {
      setGuestLinkError(err instanceof Error ? err.message : 'Could not load guest links.');
    } finally {
      setIsLoadingGuestLinks(false);
    }
  }, [project.id]);

  useEffect(() => {
    void loadWorkspaces();
    void loadGuestLinks();
  }, [loadWorkspaces, loadGuestLinks]);

  const isDirty = useMemo(() => {
    const currentKey = [...selectedIds].sort().join(',');
    return currentKey !== savedKey;
  }, [selectedIds, savedKey]);

  const packUrl = useMemo(() => {
    if (typeof window === 'undefined') return `/?view=specification&project=${encodeURIComponent(project.id)}`;
    return `${window.location.origin}/?view=specification&project=${encodeURIComponent(project.id)}`;
  }, [project.id]);

  const toggleWorkspace = (workspaceId: string, checked: boolean) => {
    if (!canManageSharing) return;
    setSavedNotice(null);
    setSelectedIds((prev) =>
      checked ? [...new Set([...prev, workspaceId])] : prev.filter((id) => id !== workspaceId),
    );
  };

  const handleSaveSharing = async () => {
    if (isSaving || !canManageSharing) return;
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

  const handleSendFactoryInvite = async () => {
    if (isSendingInvite || !canInviteFactory) return;
    const factoryName = inviteFactoryName.trim();
    const email = inviteFactoryEmail.trim();
    if (factoryName.length < 2) {
      setInviteError('Enter a factory name (at least 2 characters).');
      return;
    }
    if (!email.includes('@')) {
      setInviteError('Enter a valid factory contact email.');
      return;
    }
    setIsSendingInvite(true);
    setInviteError(null);
    try {
      const res = await techPackApiClient.createBrandFactoryInvitation({
        factoryName,
        email,
        projectId: project.id,
      });
      setInviteFactoryName('');
      setInviteFactoryEmail('');
      setLastCreatedInvite({
        factoryName: res.factoryWorkspace.name,
        email: res.invitation.email,
        inviteUrl: res.inviteUrl,
      });
      setWorkspaces((prev) => {
        if (prev.some((w) => w.id === res.factoryWorkspace.id)) return prev;
        return [...prev, res.factoryWorkspace].sort((a, b) => a.name.localeCompare(b.name));
      });
      if (res.sharedWithFactoryOrganizationIds) {
        setSelectedIds(res.sharedWithFactoryOrganizationIds);
        onSharedUpdated?.(res.sharedWithFactoryOrganizationIds);
      }
      const msg = `Sent factory invite to ${res.invitation.email} for ${res.factoryWorkspace.name}.`;
      setSavedNotice(msg);
      onStatusMessage?.('success', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not send factory invitation.';
      setInviteError(msg);
      onStatusMessage?.('error', msg);
    } finally {
      setIsSendingInvite(false);
    }
  };

  const handleCreateGuestLink = async () => {
    if (isCreatingGuestLink || !canManageSharing) return;
    const label = guestLabel.trim();
    if (label.length < 2) {
      setGuestLinkError('Enter a short label for this guest link (e.g. Sample Quote — Apex Textiles).');
      return;
    }
    setIsCreatingGuestLink(true);
    setGuestLinkError(null);
    try {
      const created = await techPackApiClient.createProjectGuestLink(project.id, {
        label,
        expiresInDays: guestExpiryDays,
        passcode: guestPasscode.trim() || undefined,
        allowComments: true,
      });
      setGuestLinks((prev) => [created.link, ...prev]);
      setSessionShareUrls((prev) => ({ ...prev, [created.link.id]: created.shareUrl }));
      setGuestLabel('');
      setGuestPasscode('');
      setGuestExpiryDays(14);
      setShowCreateGuestLink(false);
      onStatusMessage?.('success', `Created guest link "${created.link.label}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create guest link.';
      setGuestLinkError(msg);
      onStatusMessage?.('error', msg);
    } finally {
      setIsCreatingGuestLink(false);
    }
  };

  const handleRevokeGuestLink = async (link: GuestShareLinkSummary) => {
    if (revokingLinkId || !canManageSharing) return;
    setRevokingLinkId(link.id);
    setGuestLinkError(null);
    try {
      const res = await techPackApiClient.revokeProjectGuestLink(project.id, link.id);
      setGuestLinks((prev) => prev.map((item) => (item.id === link.id ? res.link : item)));
      onStatusMessage?.('success', `Revoked guest link "${link.label}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not revoke guest link.';
      setGuestLinkError(msg);
      onStatusMessage?.('error', msg);
    } finally {
      setRevokingLinkId(null);
    }
  };

  const copyTextToClipboard = async (text: string, onCopied: () => void, successMessage: string) => {
    try {
      let copied = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          copied = true;
        } catch {
          copied = false;
        }
      }
      if (!copied && typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = text;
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
      onCopied();
      onStatusMessage?.('success', successMessage);
    } catch {
      const msg = 'Could not copy link automatically. Select and copy the link manually.';
      setError(msg);
      onStatusMessage?.('error', msg);
    }
  };

  const activeGuestLinks = useMemo(() => guestLinks.filter((link) => link.isActive), [guestLinks]);

  return (
    <section
      aria-label="Share with factory workspaces"
      data-testid="factory-sharing-panel"
      className="flex flex-col gap-6 rounded-panel bg-surface p-5 sm:p-6"
    >
      {/* Panel Header */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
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
          <Button
            size="small"
            variant="quiet"
            isDisabled={isLoading}
            onPress={() => {
              void loadWorkspaces();
              void loadGuestLinks();
            }}
          >
            <RefreshCw aria-hidden className="size-4" />
            {isLoading ? 'Loading…' : 'Refresh sharing'}
          </Button>
        </div>
        <p className="max-w-2xl text-label text-muted">
          Choose linked factories that can read the latest sent copy and post comments. Factories never see costing
          sheets, private drafts, or each other.
        </p>
      </div>

      {isReadOnlyViewer && (
        <p className="rounded-card bg-wash p-3 text-label text-muted" data-testid="factory-sharing-viewer-note">
          You have view-only access in this brand workspace. Ask a brand owner or editor to update factory sharing,
          invite partners, or manage guest links.
        </p>
      )}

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

      {/* Section 1: Linked factory workspaces */}
      <div className="flex flex-col gap-4">
        <h4 className="text-label font-semibold text-text">
          {isCustomer ? 'Linked factory workspaces' : 'Active factory workspaces'}
        </h4>

        {isLoading ? (
          <p className="text-label text-muted">Loading factory workspaces…</p>
        ) : workspaces.length === 0 ? (
          <p className="rounded-card bg-wash p-4 text-label text-muted" data-testid="factory-sharing-empty">
            {canInviteFactory
              ? 'No factory workspaces are linked to your brand yet. Invite your first factory partner below to link their workspace and share this pack.'
              : isCustomer
                ? 'No factory workspaces are linked to your brand yet. Ask your brand owner to invite a factory partner.'
                : 'No active factory workspaces exist yet. Invite a factory partner from Manage access to share packs directly.'}
          </p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="factory-workspaces-list">
            {workspaces.map((workspace) => {
              const isSelected = selectedIds.includes(workspace.id);
              const statusText =
                workspace.linkStatus === 'invited' ? 'Invite pending' : isSelected ? 'Active workspace' : 'Not shared';
              return (
                <li key={workspace.id} className="rounded-card bg-wash">
                  <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-raised/60 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70">
                    <span className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={!canManageSharing || isSaving}
                        data-testid={`factory-workspace-checkbox-${workspace.id}`}
                        onChange={(e) => toggleWorkspace(workspace.id, e.target.checked)}
                        className="size-4 rounded-chip border-line-control accent-btn-bg"
                      />
                      <span className="text-label font-medium text-text">{workspace.name}</span>
                    </span>
                    <span className="font-mono text-meta text-muted">{statusText}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        {/* Inline Invite Factory Partner Form (Brand Owners) */}
        {canInviteFactory && (
          <div className="flex flex-col gap-2 pt-1" data-testid="invite-factory-partner-section">
            <span className="text-meta font-semibold text-muted">Invite factory partner</span>
            <div className="flex flex-col items-stretch gap-2.5 sm:flex-row sm:items-center">
              <label className="sr-only" htmlFor="invite-factory-name">
                Factory name
              </label>
              <input
                id="invite-factory-name"
                type="text"
                value={inviteFactoryName}
                onChange={(e) => {
                  setInviteFactoryName(e.target.value);
                  setInviteError(null);
                }}
                placeholder="Factory name"
                disabled={isSendingInvite}
                data-testid="input-invite-factory-name"
                className="h-11 flex-1 rounded-button border border-line-control bg-raised px-3.5 text-label text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
              />
              <label className="sr-only" htmlFor="invite-factory-email">
                Factory email
              </label>
              <input
                id="invite-factory-email"
                type="email"
                value={inviteFactoryEmail}
                onChange={(e) => {
                  setInviteFactoryEmail(e.target.value);
                  setInviteError(null);
                }}
                placeholder="Factory email"
                disabled={isSendingInvite}
                data-testid="input-invite-factory-email"
                className="h-11 flex-1 rounded-button border border-line-control bg-raised px-3.5 text-label text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
              />
              <Button
                variant="secondary"
                size="small"
                isDisabled={isSendingInvite}
                data-testid="btn-send-factory-invite"
                onPress={() => void handleSendFactoryInvite()}
              >
                <Send aria-hidden className="size-4" />
                {isSendingInvite ? 'Sending…' : 'Send factory invite'}
              </Button>
            </div>
            {inviteError && (
              <p role="alert" className="text-label text-danger">
                {inviteError}
              </p>
            )}
            {lastCreatedInvite && (
              <div
                data-testid="factory-invite-created-banner"
                className="flex flex-col gap-2 rounded-card bg-wash p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-label font-medium text-text">
                    Invite ready for {lastCreatedInvite.factoryName} ({lastCreatedInvite.email})
                  </p>
                  <code className="block break-all font-mono text-meta text-muted select-all">
                    {lastCreatedInvite.inviteUrl}
                  </code>
                </div>
                <Button
                  size="small"
                  variant="secondary"
                  onPress={() =>
                    void copyTextToClipboard(
                      lastCreatedInvite.inviteUrl,
                      () => {
                        setCopiedInviteUrl(true);
                        window.setTimeout(() => setCopiedInviteUrl(false), 2000);
                      },
                      'Copied factory invitation link.',
                    )
                  }
                >
                  {copiedInviteUrl ? (
                    <Check aria-hidden className="size-4 text-accent" />
                  ) : (
                    <Copy aria-hidden className="size-4" />
                  )}
                  {copiedInviteUrl ? 'Copied' : 'Copy invite'}
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Save & Direct Pack Link Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Button
            size="small"
            variant="quiet"
            data-testid="btn-copy-factory-pack-link"
            onPress={() =>
              void copyTextToClipboard(
                packUrl,
                () => {
                  setCopiedPackLink(true);
                  window.setTimeout(() => setCopiedPackLink(false), 2500);
                },
                'Copied direct pack link for signed-in factory reviewers.',
              )
            }
          >
            {copiedPackLink ? (
              <Check aria-hidden className="size-4 text-accent" />
            ) : (
              <Copy aria-hidden className="size-4" />
            )}
            {copiedPackLink ? 'Link copied' : 'Copy pack link'}
          </Button>

          {canManageSharing && (
            <Button
              variant="secondary"
              size="small"
              data-testid="btn-save-factory-sharing"
              isDisabled={isSaving || isLoading || !isDirty || workspaces.length === 0}
              onPress={() => void handleSaveSharing()}
            >
              {isSaving ? 'Saving…' : 'Save factory sharing'}
            </Button>
          )}
        </div>

        <div className="sr-only" data-testid="factory-pack-direct-url">
          {packUrl}
        </div>

        <div role="status" aria-live="polite">
          {savedNotice && (
            <p data-testid="factory-sharing-saved-notice" className="rounded-card bg-wash p-3 text-label text-text">
              {savedNotice}
            </p>
          )}
        </div>
      </div>

      {/* Subtle Horizontal Divider */}
      <hr className="h-px border-0 bg-line" />

      {/* Section 2: Expiring guest links */}
      <div className="flex flex-col gap-4" data-testid="guest-links-section">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h4 className="flex items-center gap-2 text-label font-semibold text-text">
            <Link2 aria-hidden className="size-4 text-muted" />
            Expiring guest links
          </h4>
          {canManageSharing && (
            <Button
              size="small"
              variant="secondary"
              data-testid="btn-new-guest-link"
              onPress={() => {
                setShowCreateGuestLink((open) => !open);
                setGuestLinkError(null);
              }}
            >
              <Plus aria-hidden className="size-4" />
              New guest link
            </Button>
          )}
        </div>

        {guestLinkError && (
          <p role="alert" className="rounded-card bg-wash p-3 text-label text-danger">
            {guestLinkError}
          </p>
        )}

        {showCreateGuestLink && canManageSharing && (
          <div data-testid="create-guest-link-form" className="flex flex-col gap-3 rounded-card bg-wash p-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="flex flex-col gap-1 sm:col-span-2">
                <label className="text-meta font-semibold text-text" htmlFor="guest-link-label">
                  Link label
                </label>
                <input
                  id="guest-link-label"
                  type="text"
                  value={guestLabel}
                  onChange={(e) => setGuestLabel(e.target.value)}
                  placeholder="Sample Quote — Apex Textiles"
                  data-testid="input-guest-link-label"
                  className="h-11 rounded-button border border-line-control bg-raised px-3.5 text-label text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-meta font-semibold text-text" htmlFor="guest-link-expiry">
                  Expires in
                </label>
                <select
                  id="guest-link-expiry"
                  value={guestExpiryDays}
                  onChange={(e) => setGuestExpiryDays(Number(e.target.value))}
                  data-testid="select-guest-link-expiry"
                  className="h-11 rounded-button border border-line-control bg-raised px-3 text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                >
                  <option value={7}>7 days</option>
                  <option value={14}>14 days</option>
                  <option value={30}>30 days</option>
                  <option value={60}>60 days</option>
                </select>
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-meta font-semibold text-text" htmlFor="guest-link-passcode">
                Optional passcode
              </label>
              <input
                id="guest-link-passcode"
                type="text"
                value={guestPasscode}
                onChange={(e) => setGuestPasscode(e.target.value)}
                placeholder="Leave blank for open link, or enter 4+ characters"
                data-testid="input-guest-link-passcode"
                className="h-11 rounded-button border border-line-control bg-raised px-3.5 text-label text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button size="small" variant="quiet" onPress={() => setShowCreateGuestLink(false)}>
                Cancel
              </Button>
              <Button
                size="small"
                variant="secondary"
                isDisabled={isCreatingGuestLink}
                data-testid="btn-submit-guest-link"
                onPress={() => void handleCreateGuestLink()}
              >
                {isCreatingGuestLink ? 'Creating…' : 'Create guest link'}
              </Button>
            </div>
          </div>
        )}

        {isLoadingGuestLinks ? (
          <p className="text-label text-muted">Loading guest links…</p>
        ) : activeGuestLinks.length === 0 ? (
          <p className="rounded-card bg-wash px-4 py-3 text-label text-muted" data-testid="guest-links-empty">
            No active guest links. Create a temporary link for one-off factory quotes without requiring an account.
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5" data-testid="guest-links-list">
            {activeGuestLinks.map((link) => {
              const shareUrl = sessionShareUrls[link.id];
              const isCopied = copiedGuestLinkId === link.id;
              return (
                <li
                  key={link.id}
                  data-testid={`guest-link-row-${link.id}`}
                  className="flex flex-col justify-between gap-3 rounded-card bg-wash px-4 py-3.5 sm:flex-row sm:items-center"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-label font-semibold text-text">{link.label}</span>
                      <StatusChip tone="done">{link.allowComments ? 'Read and comment' : 'Read only'}</StatusChip>
                    </div>
                    <span className="flex items-center gap-1.5 font-mono text-meta text-muted">
                      {link.hasPasscode && <Lock aria-hidden className="size-3.5 shrink-0" />}
                      Expires {formatExpiryDate(link.expiresAt)} · {link.hasPasscode ? 'Passcode on' : 'No passcode'}
                    </span>
                    {shareUrl && (
                      <code
                        data-testid={`guest-link-url-${link.id}`}
                        className="break-all font-mono text-meta text-muted select-all"
                      >
                        {shareUrl}
                      </code>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2 self-start sm:self-center">
                    {shareUrl && (
                      <Button
                        size="small"
                        variant="secondary"
                        data-testid={`btn-copy-guest-link-${link.id}`}
                        onPress={() =>
                          void copyTextToClipboard(
                            shareUrl,
                            () => {
                              setCopiedGuestLinkId(link.id);
                              window.setTimeout(() => setCopiedGuestLinkId(null), 2000);
                            },
                            `Copied guest link "${link.label}".`,
                          )
                        }
                      >
                        {isCopied ? (
                          <Check aria-hidden className="size-4 text-accent" />
                        ) : (
                          <Copy aria-hidden className="size-4" />
                        )}
                        {isCopied ? 'Copied' : 'Copy link'}
                      </Button>
                    )}
                    {canManageSharing && (
                      <Button
                        size="small"
                        variant="quiet"
                        isDisabled={revokingLinkId === link.id}
                        data-testid={`btn-revoke-guest-link-${link.id}`}
                        onPress={() => void handleRevokeGuestLink(link)}
                      >
                        <Trash2 aria-hidden className="size-4" />
                        {revokingLinkId === link.id ? 'Revoking…' : 'Revoke'}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
