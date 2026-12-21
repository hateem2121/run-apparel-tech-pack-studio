import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkspaceRole } from '../../domain/schemas';
import { techPackApiClient } from '../../services/apiClient';
import type {
  AccountProfileRecord,
  ActorIdentity,
  DevOutboxEmailRecord,
  InvitationRecord,
} from '../../services/contracts';
import { Button } from '../components/Button';
import { SearchField } from '../components/SearchField';
import { Select, SelectItem } from '../components/Select';
import { StatusChip, type StatusTone } from '../components/StatusChip';
import { StatusMessage } from '../components/StatusMessage';
import { Tab, TabList, TabPanel, Tabs } from '../components/Tabs';
import { TextField } from '../components/TextField';
import type { EmailDeliveryMode } from './SignInPage';

type AccessSection = 'invitations' | 'accounts' | 'test_inbox';

const CHOOSE_WORKSPACE_KEY = '__choose_workspace__';
const NEW_WORKSPACE_KEY = '__new_workspace__';

function roleName(role: WorkspaceRole): string {
  if (role === 'admin') return 'Administrator';
  if (role === 'staff') return 'RUN APPAREL staff';
  if (role === 'factory') return 'Factory partner';
  return 'Customer';
}

function invitationTone(status: InvitationRecord['status']): StatusTone {
  if (status === 'accepted') return 'done';
  if (status === 'pending') return 'todo';
  return 'warning';
}

function invitationStatusLabel(status: InvitationRecord['status']): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function outboxTemplateLabel(templateType: DevOutboxEmailRecord['templateType']): string {
  if (templateType === 'invitation') return 'Invitation';
  if (templateType === 'password_recovery') return 'Password reset';
  return 'Review alert';
}

export type AdminAccessPageProps = {
  actor: ActorIdentity;
  emailDeliveryMode: EmailDeliveryMode;
  /** Opens a development outbox invitation token in the invitation acceptance flow. */
  onOpenTestInvitation?: (token: string) => void;
  /** Opens a development outbox password recovery code in the recovery flow. */
  onOpenTestRecovery?: (email: string, token: string) => void;
};

/**
 * Dedicated full-page administrator access console using Paper & Ink primitives.
 * Covers workspace invitations, account suspension/reactivation, and the
 * conditional development outbox test inbox.
 */
export function AdminAccessPage({
  actor,
  emailDeliveryMode,
  onOpenTestInvitation,
  onOpenTestRecovery,
}: AdminAccessPageProps) {
  const [activeTab, setActiveTab] = useState<AccessSection>('invitations');
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const [newInviteEmail, setNewInviteEmail] = useState('');
  const [newInviteRole, setNewInviteRole] = useState<WorkspaceRole>('customer');
  const [newInviteOrgId, setNewInviteOrgId] = useState<string>(CHOOSE_WORKSPACE_KEY);
  const [newInviteOrgName, setNewInviteOrgName] = useState('');
  const [newInviteHours, setNewInviteHours] = useState('48');
  const [lastIssuedTokenPreview, setLastIssuedTokenPreview] = useState<string | null>(null);

  const [customerWorkspaces, setCustomerWorkspaces] = useState<Array<{ id: string; name: string }>>([]);
  const [factoryWorkspaces, setFactoryWorkspaces] = useState<Array<{ id: string; name: string }>>([]);
  const [invitationsList, setInvitationsList] = useState<InvitationRecord[]>([]);
  const [usersList, setUsersList] = useState<AccountProfileRecord[]>([]);
  const [outboxMessages, setOutboxMessages] = useState<DevOutboxEmailRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [failedSections, setFailedSections] = useState<AccessSection[]>([]);

  const requestCounter = useRef(0);
  const actorUserIdRef = useRef(actor.userId);
  actorUserIdRef.current = actor.userId;

  const isDevOutbox = emailDeliveryMode === 'development_outbox';

  useEffect(() => {
    if (!isDevOutbox && activeTab === 'test_inbox') {
      setActiveTab('invitations');
    }
  }, [isDevOutbox, activeTab]);

  const refreshAccessData = useCallback(async () => {
    const requestActorId = actor.userId;
    const requestId = ++requestCounter.current;
    setLoading(true);
    setFailedSections([]);

    const [invitations, users, workspaces, factories, outbox] = await Promise.allSettled([
      techPackApiClient.listInvitations(),
      techPackApiClient.listUsers(),
      techPackApiClient.listCustomerWorkspaces(),
      techPackApiClient.listFactoryWorkspaces(),
      isDevOutbox ? techPackApiClient.listDevEmailOutbox() : Promise.resolve({ messages: [] }),
    ]);

    if (requestId !== requestCounter.current || actorUserIdRef.current !== requestActorId) return;

    const failed: AccessSection[] = [];
    if (invitations.status === 'fulfilled') setInvitationsList(invitations.value.invitations);
    if (workspaces.status === 'fulfilled') setCustomerWorkspaces(workspaces.value.workspaces);
    if (factories.status === 'fulfilled') setFactoryWorkspaces(factories.value.workspaces);
    if (invitations.status === 'rejected' || workspaces.status === 'rejected' || factories.status === 'rejected') {
      failed.push('invitations');
    }

    if (users.status === 'fulfilled') setUsersList(users.value.users);
    else failed.push('accounts');

    if (outbox.status === 'fulfilled') setOutboxMessages(outbox.value.messages);
    else failed.push('test_inbox');

    setFailedSections(failed);
    setLoading(false);
  }, [actor.userId, isDevOutbox]);

  useEffect(() => {
    void refreshAccessData();
  }, [refreshAccessData]);

  const parsedHours = Number.parseInt(newInviteHours, 10);
  const hoursValid = Number.isFinite(parsedHours) && parsedHours >= 1 && parsedHours <= 720;
  const requiresWorkspace = newInviteRole === 'customer' || newInviteRole === 'factory';
  const activeWorkspaces = newInviteRole === 'factory' ? factoryWorkspaces : customerWorkspaces;
  const workspaceMissing =
    requiresWorkspace &&
    (newInviteOrgId === CHOOSE_WORKSPACE_KEY || (newInviteOrgId === NEW_WORKSPACE_KEY && !newInviteOrgName.trim()));

  const canSubmitInvite =
    !busy && emailDeliveryMode !== 'unavailable' && Boolean(newInviteEmail.trim()) && hoursValid && !workspaceMissing;

  const handleCreateInvitation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmitInvite) return;
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.createInvitation({
        email: newInviteEmail.trim(),
        role: newInviteRole,
        organizationId:
          requiresWorkspace && newInviteOrgId !== CHOOSE_WORKSPACE_KEY && newInviteOrgId !== NEW_WORKSPACE_KEY
            ? newInviteOrgId
            : undefined,
        organizationName:
          requiresWorkspace && newInviteOrgId === NEW_WORKSPACE_KEY ? newInviteOrgName.trim() : undefined,
        expiresInHours: parsedHours,
      });
      setNewInviteEmail('');
      setNewInviteOrgId(CHOOSE_WORKSPACE_KEY);
      setNewInviteOrgName('');
      setLastIssuedTokenPreview(res.previewInvitationToken || null);
      await refreshAccessData();
      setStatusBanner({
        tone: 'success',
        text: isDevOutbox
          ? `Test invitation saved for ${res.invitation.email}.`
          : `Invitation sent to ${res.invitation.email}.`,
      });
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to issue invitation.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelInvitation = async (invitationId: string, triggerElement: Element | null) => {
    const label = triggerElement?.closest('li')?.querySelector<HTMLElement>('[data-invitation-label]');
    const startedWithFocus = triggerElement !== null && document.activeElement === triggerElement;
    setBusy(true);
    setStatusBanner(null);
    try {
      await techPackApiClient.cancelInvitation(invitationId);
      await refreshAccessData();
      setStatusBanner({ tone: 'info', text: 'Invitation cancelled.' });
      if (startedWithFocus) {
        requestAnimationFrame(() => {
          if (document.activeElement === triggerElement || document.activeElement === document.body) {
            label?.focus({ preventScroll: true });
          }
        });
      }
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to cancel invitation.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleUserStatus = async (user: AccountProfileRecord) => {
    setBusy(true);
    setStatusBanner(null);
    try {
      if (user.status === 'active') {
        await techPackApiClient.suspendUser(user.id, 'Administrative governance action');
        setStatusBanner({
          tone: 'info',
          text: `Suspended ${user.email} and revoked all active sessions.`,
        });
      } else {
        await techPackApiClient.activateUser(user.id);
        setStatusBanner({
          tone: 'success',
          text: `Reactivated account ${user.email}.`,
        });
      }
      await refreshAccessData();
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Account status update failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const visibleInvitations = invitationsList.filter((item) =>
    [item.email, item.organizationName, item.status].some((value) => value.toLowerCase().includes(normalizedSearch)),
  );
  const visibleUsers = usersList.filter((user) =>
    [user.displayName, user.email, user.organizationName, user.status].some((value) =>
      value.toLowerCase().includes(normalizedSearch),
    ),
  );
  const visibleMessages = outboxMessages.filter(
    (message) =>
      message.recipientEmail.toLowerCase().includes(normalizedSearch) ||
      message.subject.toLowerCase().includes(normalizedSearch),
  );

  const renderSectionError = (section: AccessSection) => {
    if (!failedSections.includes(section)) return null;
    return (
      <section
        aria-label="Section refresh error"
        className="flex flex-col items-start gap-3 rounded-card border border-danger bg-surface p-5"
      >
        <p role="alert" className="text-label text-danger">
          Couldn’t refresh all records for this section.
        </p>
        <Button variant="secondary" size="small" onPress={() => void refreshAccessData()}>
          Try again
        </Button>
      </section>
    );
  };

  return (
    <div
      data-testid="admin-access-page"
      className="mx-auto flex w-full max-w-[1040px] flex-col gap-6 font-display text-body text-text"
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-display font-bold text-text">Manage access</h1>
        <p className="text-label text-muted">Invite workspace users and manage account access.</p>
      </header>

      <StatusMessage
        message={statusBanner?.text ?? null}
        tone={statusBanner?.tone ?? 'info'}
        onDismiss={() => setStatusBanner(null)}
        testId="admin-access-status"
      />

      {loading && (
        <p role="status" className="text-label text-muted">
          Loading access records…
        </p>
      )}

      <Tabs
        selectedKey={activeTab}
        onSelectionChange={(key) => {
          if (key === 'invitations' || key === 'accounts' || key === 'test_inbox') {
            setActiveTab(key);
            setSearchQuery('');
          }
        }}
      >
        <TabList aria-label="Manage access sections">
          <Tab id="invitations">Invitations</Tab>
          <Tab id="accounts">Accounts</Tab>
          {isDevOutbox && <Tab id="test_inbox">Test inbox</Tab>}
        </TabList>

        <TabPanel id="invitations" className="flex flex-col gap-6">
          {renderSectionError('invitations')}

          <section
            aria-labelledby="invite-someone-heading"
            className="flex flex-col gap-5 rounded-card border border-line bg-surface p-5 sm:p-6"
          >
            <h2 id="invite-someone-heading" className="text-heading font-semibold text-text">
              Invite someone
            </h2>

            <form onSubmit={handleCreateInvitation} className="flex flex-col gap-5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <TextField
                  label="Email address"
                  type="email"
                  autoComplete="off"
                  isRequired
                  value={newInviteEmail}
                  onChange={setNewInviteEmail}
                  placeholder="designer@brand.example"
                  inputTestId="admin-invite-email"
                />

                <Select
                  label="Access level"
                  value={newInviteRole}
                  isDisabled={busy}
                  buttonTestId="admin-invite-role"
                  onChange={(next) => {
                    if (next === 'customer' || next === 'factory' || next === 'staff' || next === 'admin') {
                      setNewInviteRole(next);
                      setNewInviteOrgId(CHOOSE_WORKSPACE_KEY);
                      setNewInviteOrgName('');
                    }
                  }}
                >
                  <SelectItem id="customer">Customer</SelectItem>
                  <SelectItem id="factory">Factory partner</SelectItem>
                  <SelectItem id="staff">RUN APPAREL Staff</SelectItem>
                  <SelectItem id="admin">Administrator</SelectItem>
                </Select>

                {requiresWorkspace && (
                  <Select
                    label={newInviteRole === 'factory' ? 'Factory workspace' : 'Customer workspace'}
                    value={newInviteOrgId}
                    isDisabled={busy}
                    buttonTestId="admin-invite-workspace"
                    onChange={(next) => {
                      if (typeof next === 'string') {
                        setNewInviteOrgId(next);
                      }
                    }}
                  >
                    <SelectItem id={CHOOSE_WORKSPACE_KEY}>Choose a workspace</SelectItem>
                    {activeWorkspaces.map((workspace) => (
                      <SelectItem key={workspace.id} id={workspace.id}>
                        {workspace.name}
                      </SelectItem>
                    ))}
                    <SelectItem id={NEW_WORKSPACE_KEY}>Create a new workspace</SelectItem>
                  </Select>
                )}
              </div>

              {requiresWorkspace && newInviteOrgId === NEW_WORKSPACE_KEY && (
                <div className="max-w-md">
                  <TextField
                    label="New workspace name"
                    isRequired
                    value={newInviteOrgName}
                    onChange={setNewInviteOrgName}
                    placeholder="Acme Sportswear"
                    inputTestId="admin-invite-new-workspace"
                  />
                </div>
              )}

              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div className="w-full sm:w-52">
                  <TextField
                    label="Hours until it expires"
                    type="number"
                    isRequired
                    value={newInviteHours}
                    onChange={setNewInviteHours}
                    errorMessage={newInviteHours && !hoursValid ? 'Enter between 1 and 720 hours.' : null}
                    inputTestId="admin-invite-hours"
                  />
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  isDisabled={!canSubmitInvite}
                  data-testid="btn-create-invitation"
                >
                  {isDevOutbox ? 'Create test invitation' : 'Send invitation'}
                </Button>
              </div>

              {emailDeliveryMode === 'unavailable' && (
                <p role="alert" className="text-label text-danger">
                  Invitation email is unavailable. Set up email delivery before inviting someone.
                </p>
              )}

              {lastIssuedTokenPreview && isDevOutbox && onOpenTestInvitation && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="secondary"
                    size="small"
                    data-testid="btn-open-last-test-invitation"
                    onPress={() => onOpenTestInvitation(lastIssuedTokenPreview)}
                  >
                    Open test invitation
                  </Button>
                </div>
              )}
            </form>
          </section>

          <section
            aria-labelledby="issued-invitations-heading"
            className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 sm:p-6"
          >
            <h2 id="issued-invitations-heading" className="text-heading font-semibold text-text">
              Issued invitations
            </h2>

            <SearchField
              label="Search invitations"
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Filter by email or workspace..."
              inputTestId="search-invitations"
            />

            {!loading && visibleInvitations.length === 0 ? (
              <p className="text-label text-muted">
                {searchQuery.trim() ? 'No invitations match your search.' : 'No invitations to show.'}
              </p>
            ) : (
              <ul aria-label="Issued invitations" className="flex flex-col gap-3 [overflow-wrap:anywhere]">
                {visibleInvitations.map((invitation) => (
                  <li
                    key={invitation.id}
                    data-testid={`invitation-row-${invitation.id}`}
                    className="flex flex-col gap-3 rounded-button bg-raised px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <p tabIndex={-1} data-invitation-label className="font-semibold text-text outline-hidden">
                        {invitation.email}
                      </p>
                      <p className="text-label text-muted">
                        {roleName(invitation.role)} · {invitation.organizationName}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-label text-muted">
                        <StatusChip tone={invitationTone(invitation.status)}>
                          {invitationStatusLabel(invitation.status)}
                        </StatusChip>
                        <span>
                          Expires{' '}
                          <time dateTime={invitation.expiresAt}>{new Date(invitation.expiresAt).toLocaleString()}</time>
                        </span>
                      </div>
                    </div>

                    {invitation.status === 'pending' && (
                      <Button
                        size="small"
                        variant="secondary"
                        isDisabled={busy}
                        aria-label={`Cancel invitation for ${invitation.email}`}
                        onPress={(event) => void handleCancelInvitation(invitation.id, event.target)}
                      >
                        Cancel invitation
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabPanel>

        <TabPanel id="accounts" className="flex flex-col gap-6">
          {renderSectionError('accounts')}

          <section
            aria-labelledby="accounts-heading"
            className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 sm:p-6"
          >
            <h2 id="accounts-heading" className="text-heading font-semibold text-text">
              Accounts
            </h2>

            <SearchField
              label="Search accounts"
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Filter by name, email, or workspace..."
              inputTestId="search-accounts"
            />

            {!loading && visibleUsers.length === 0 ? (
              <p className="text-label text-muted">
                {searchQuery.trim() ? 'No accounts match your search.' : 'No accounts to show.'}
              </p>
            ) : (
              <ul aria-label="Workspace accounts" className="flex flex-col gap-3 [overflow-wrap:anywhere]">
                {visibleUsers.map((user) => (
                  <li
                    key={user.id}
                    data-testid={`account-row-${user.id}`}
                    className="flex flex-col gap-3 rounded-button bg-raised px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <p className="font-semibold text-text">{user.displayName}</p>
                      <p className="text-label text-muted">{user.email}</p>
                      <p className="text-label text-muted">
                        {roleName(user.role)} · {user.organizationName}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <StatusChip tone={user.status === 'active' ? 'done' : 'warning'}>
                          {user.status === 'active' ? 'Active' : 'Suspended'}
                        </StatusChip>
                        {user.id === actor.userId && <StatusChip tone="todo">Your account</StatusChip>}
                      </div>
                    </div>

                    {user.id !== actor.userId && (
                      <Button
                        size="small"
                        variant={user.status === 'active' ? 'danger' : 'secondary'}
                        isDisabled={busy}
                        aria-label={`${user.status === 'active' ? 'Suspend' : 'Reactivate'} account for ${user.email}`}
                        onPress={() => void handleToggleUserStatus(user)}
                      >
                        {user.status === 'active' ? 'Suspend account' : 'Reactivate account'}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabPanel>

        {isDevOutbox && (
          <TabPanel id="test_inbox" className="flex flex-col gap-6">
            {renderSectionError('test_inbox')}

            <section
              aria-labelledby="test-inbox-heading"
              className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5 sm:p-6"
            >
              <div className="flex flex-col gap-1">
                <h2 id="test-inbox-heading" className="text-heading font-semibold text-text">
                  Test inbox
                </h2>
                <p className="text-label text-muted">These messages stay inside the test installation.</p>
              </div>

              <SearchField
                label="Search test messages"
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder="Filter by recipient or subject..."
                inputTestId="search-test-inbox"
              />

              {!loading && visibleMessages.length === 0 ? (
                <p className="text-label text-muted">
                  {searchQuery.trim() ? 'No messages match your search.' : 'No test messages yet.'}
                </p>
              ) : (
                <ul aria-label="Test inbox messages" className="flex flex-col gap-3 [overflow-wrap:anywhere]">
                  {visibleMessages.map((message) => (
                    <li
                      key={message.id}
                      data-testid={`outbox-row-${message.id}`}
                      className="flex flex-col gap-2 rounded-button bg-raised px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-text">{message.recipientEmail}</p>
                        <StatusChip tone="todo">{outboxTemplateLabel(message.templateType)}</StatusChip>
                      </div>
                      <p className="text-label text-muted">{message.previewBodyText}</p>
                      {message.actionTokenPreviewOnly && (
                        <div className="pt-1">
                          <Button
                            size="small"
                            variant="secondary"
                            isDisabled={busy}
                            onPress={() => {
                              const code = message.actionTokenPreviewOnly;
                              if (!code) return;
                              if (message.templateType === 'invitation') {
                                onOpenTestInvitation?.(code);
                              } else {
                                onOpenTestRecovery?.(message.recipientEmail, code);
                              }
                            }}
                          >
                            {message.templateType === 'invitation' ? 'Open test invitation' : 'Use test reset code'}
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </TabPanel>
        )}
      </Tabs>
    </div>
  );
}
