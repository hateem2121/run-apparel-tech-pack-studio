import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Heading } from 'react-aria-components';
import type { WorkspaceRole } from '../domain/schemas';
import { ApiRequestError, techPackApiClient } from '../services/apiClient';
import type {
  AccountProfileRecord,
  ActiveSessionSummary,
  ActorIdentity,
  DevOutboxEmailRecord,
  InvitationRecord,
} from '../services/contracts';
import { Dialog } from '../ui/components/Dialog';
import { StatusMessage } from '../ui/components/StatusMessage';
import { getSupportUrl, isExternalSupportUrl } from '../ui/shell/supportLink';

type AccessSection = 'invitations' | 'accounts' | 'test_inbox';

const accessSections: Array<{ id: AccessSection; label: string }> = [
  { id: 'invitations', label: 'Invitations' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'test_inbox', label: 'Test inbox' },
];

function roleName(role: WorkspaceRole): string {
  if (role === 'admin') return 'Administrator';
  if (role === 'staff') return 'RUN APPAREL staff';
  if (role === 'factory') return 'Factory partner';
  return 'Customer';
}

export type AuthModalTab = 'profile' | 'login' | 'accept_invite' | 'recovery' | 'bootstrap' | 'admin_console';

interface AuthWorkspaceModalProps {
  isOpen: boolean;
  initialTab?: AuthModalTab;
  actor: ActorIdentity | null;
  authMode: 'session_cookie' | 'development_fixture_preview' | 'unauthenticated';
  emailDeliveryMode: 'email' | 'development_outbox' | 'unavailable';
  bootstrapStatus?: {
    isBootstrapped: boolean;
    adminCount?: number;
    bootstrapTokenConfigured: boolean;
  };
  onClose: () => void;
  onAuthChanged: () => Promise<void>;
}

export const AuthWorkspaceModal: React.FC<AuthWorkspaceModalProps> = ({
  isOpen,
  initialTab = 'profile',
  actor,
  authMode,
  emailDeliveryMode,
  bootstrapStatus,
  onClose,
  onAuthChanged,
}) => {
  const [activeTab, setActiveTab] = useState<AuthModalTab>(initialTab);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Invitation Acceptance state
  const [inviteTokenInput, setInviteTokenInput] = useState('');
  const [inspectedInvite, setInspectedInvite] = useState<{
    id: string;
    email: string;
    role: WorkspaceRole;
    organizationId: string;
    organizationName: string;
    status: 'pending' | 'accepted' | 'cancelled' | 'expired';
    expiresAt: string;
  } | null>(null);
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [invitePassword, setInvitePassword] = useState('');

  // Password Recovery state
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [recoveryTokenInput, setRecoveryTokenInput] = useState('');
  const [recoveryNewPassword, setRecoveryNewPassword] = useState('');
  const [showResetCode, setShowResetCode] = useState(false);

  // First-Admin Bootstrap state
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [bootstrapEmail, setBootstrapEmail] = useState('');
  const [bootstrapDisplayName, setBootstrapDisplayName] = useState('');
  const [bootstrapPassword, setBootstrapPassword] = useState('');

  // Profile & Sessions state
  const [activeSessions, setActiveSessions] = useState<ActiveSessionSummary[]>([]);
  const [sessionsFailed, setSessionsFailed] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const signedIn = authMode === 'session_cookie';
  const accountField = 'mt-1 block min-h-11 w-full rounded-lg border border-line-control bg-raised px-3 py-2 text-sm';

  // Admin Governance state
  const [newInviteEmail, setNewInviteEmail] = useState('');
  const [newInviteRole, setNewInviteRole] = useState<WorkspaceRole>('customer');
  const [newInviteOrgId, setNewInviteOrgId] = useState('');
  const [newInviteOrgName, setNewInviteOrgName] = useState('');
  const [customerWorkspaces, setCustomerWorkspaces] = useState<Array<{ id: string; name: string }>>([]);
  const [factoryWorkspaces, setFactoryWorkspaces] = useState<Array<{ id: string; name: string }>>([]);
  const [newInviteHours, setNewInviteHours] = useState(48);
  const [lastIssuedTokenPreview, setLastIssuedTokenPreview] = useState<string | null>(null);
  const [invitationsList, setInvitationsList] = useState<InvitationRecord[]>([]);
  const [usersList, setUsersList] = useState<AccountProfileRecord[]>([]);
  const [outboxMessages, setOutboxMessages] = useState<DevOutboxEmailRecord[]>([]);
  const [accessSection, setAccessSection] = useState<AccessSection>('invitations');
  const [accessSearch, setAccessSearch] = useState('');
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessFailures, setAccessFailures] = useState<AccessSection[]>([]);
  const accessRequest = useRef(0);

  const actorUserId = actor?.userId;
  const actorUserIdRef = useRef(actorUserId);
  actorUserIdRef.current = actorUserId;

  const refreshSessions = useCallback(async () => {
    const requestActorId = actorUserId;
    setSessionsFailed(false);
    try {
      const result = await techPackApiClient.listActiveSessions();
      if (actorUserIdRef.current !== requestActorId) return;
      setActiveSessions(result.sessions);
    } catch {
      if (actorUserIdRef.current !== requestActorId) return;
      setSessionsFailed(true);
    }
  }, [actorUserId]);

  const refreshAdminConsoleData = useCallback(async () => {
    const requestActorId = actorUserId;
    const request = ++accessRequest.current;
    setAccessLoading(true);
    setAccessFailures([]);
    const [invitations, users, workspaces, factories, outbox] = await Promise.allSettled([
      techPackApiClient.listInvitations(),
      techPackApiClient.listUsers(),
      techPackApiClient.listCustomerWorkspaces(),
      techPackApiClient.listFactoryWorkspaces(),
      emailDeliveryMode === 'development_outbox'
        ? techPackApiClient.listDevEmailOutbox()
        : Promise.resolve({ messages: [] }),
    ]);
    if (request !== accessRequest.current || actorUserIdRef.current !== requestActorId) return;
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
    setAccessFailures(failed);
    setAccessLoading(false);
  }, [actorUserId, emailDeliveryMode]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setStatusBanner(null);
    }
  }, [isOpen, initialTab]);

  const prevFocusStateRef = useRef({ isOpen: false, activeTab });
  useEffect(() => {
    const prev = prevFocusStateRef.current;
    prevFocusStateRef.current = { isOpen, activeTab };
    if (!isOpen || !panel.current) return;
    if (!prev.isOpen || prev.activeTab !== activeTab) {
      panel.current.scrollTop = 0;
      panel.current.focus({ preventScroll: true });
    }
  }, [isOpen, activeTab]);

  useEffect(() => {
    if (!isOpen) return;
    if (activeTab === 'profile' && signedIn) void refreshSessions();
    if (activeTab === 'admin_console' && actor?.role === 'admin') void refreshAdminConsoleData();
  }, [isOpen, activeTab, actor?.role, signedIn, refreshSessions, refreshAdminConsoleData]);

  function openTab(tab: AuthModalTab) {
    if (tab === 'recovery' && loginEmail.trim()) setRecoveryEmail(loginEmail);
    setStatusBanner(null);
    setActiveTab(tab);
  }

  async function signOutSession(session: ActiveSessionSummary) {
    if (session.isCurrent) {
      await handleLogout();
      return;
    }
    setBusy(true);
    setStatusBanner(null);
    try {
      await techPackApiClient.revokeSession(session.id);
      setActiveSessions((previous) => previous.filter((other) => other.id !== session.id));
      setStatusBanner({ type: 'success', text: 'The other session was signed out.' });
    } catch {
      setStatusBanner({ type: 'error', text: 'Couldn’t sign out that session. Try again.' });
    } finally {
      setBusy(false);
    }
  }

  if (!isOpen) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.loginWithPassword({
        email: loginEmail,
        password: loginPassword,
      });
      setLoginPassword('');
      await onAuthChanged();
      setStatusBanner({
        type: 'success',
        text: `Signed in as ${res.user.displayName}.`,
      });
      setActiveTab('profile');
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text:
          err instanceof ApiRequestError && err.status === 401
            ? 'Email or password was not recognized.'
            : 'Couldn’t sign in. Try again.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    setStatusBanner(null);
    try {
      await techPackApiClient.logout();
      await onAuthChanged();
      setStatusBanner({ type: 'info', text: 'You’re signed out.' });
      setActiveTab('login');
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Logout failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleInspectInvite = async (tokenToInspect = inviteTokenInput) => {
    if (!tokenToInspect.trim() || busy) return;
    setInspectedInvite(null);
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.inspectInvitation(tokenToInspect.trim());
      setInspectedInvite(res.invitation);
      if (res.invitation.status !== 'pending') {
        setStatusBanner({
          type: 'error',
          text: `This invitation is ${res.invitation.status}. Ask your workspace administrator for a new invitation if you still need access.`,
        });
      }
    } catch (err) {
      setInspectedInvite(null);
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Invalid invitation token.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inspectedInvite?.status !== 'pending' || busy) return;
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.acceptInvitation({
        token: inviteTokenInput.trim(),
        displayName: inviteDisplayName,
        password: invitePassword,
      });
      setInvitePassword('');
      setInviteTokenInput('');
      setInspectedInvite(null);
      await onAuthChanged();
      setStatusBanner({
        type: 'success',
        text: `You joined ${res.user.organizationName}.`,
      });
      setActiveTab('profile');
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to accept invitation.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusBanner(null);
    try {
      await techPackApiClient.bootstrapFirstAdmin({
        bootstrapSecret,
        email: bootstrapEmail,
        displayName: bootstrapDisplayName,
        password: bootstrapPassword,
      });
      setBootstrapSecret('');
      setBootstrapPassword('');
      await onAuthChanged();
      setStatusBanner({
        type: 'success',
        text: 'Your administrator account is ready.',
      });
      setActiveTab('admin_console');
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'First-admin bootstrap failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRequestRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.requestPasswordRecovery(recoveryEmail);
      if (res.previewRecoveryToken) {
        setRecoveryTokenInput(res.previewRecoveryToken);
      }
      setShowResetCode(true);
      setStatusBanner({
        type: 'info',
        text: res.previewRecoveryToken ? 'Test reset code filled in below.' : res.message,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Recovery request failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusBanner(null);
    try {
      await techPackApiClient.resetPasswordWithToken({
        token: recoveryTokenInput,
        newPassword: recoveryNewPassword,
      });
      setRecoveryNewPassword('');
      setRecoveryTokenInput('');
      setShowResetCode(false);
      setLoginEmail(recoveryEmail);
      await onAuthChanged();
      setStatusBanner({
        type: 'success',
        text: 'Your password was changed. Sign in with your new password.',
      });
      setActiveTab('login');
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Password reset failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const requiresWorkspace = newInviteRole === 'customer' || newInviteRole === 'factory';
  const activeWorkspaces = newInviteRole === 'factory' ? factoryWorkspaces : customerWorkspaces;

  const handleCreateInvitation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      busy ||
      emailDeliveryMode === 'unavailable' ||
      (requiresWorkspace && (!newInviteOrgId || (newInviteOrgId === 'new' && !newInviteOrgName.trim())))
    ) {
      return;
    }
    setBusy(true);
    setStatusBanner(null);
    try {
      const res = await techPackApiClient.createInvitation({
        email: newInviteEmail,
        role: newInviteRole,
        organizationId: requiresWorkspace && newInviteOrgId !== 'new' ? newInviteOrgId : undefined,
        organizationName: requiresWorkspace && newInviteOrgId === 'new' ? newInviteOrgName.trim() : undefined,
        expiresInHours: newInviteHours,
      });
      setNewInviteEmail('');
      setNewInviteOrgId('');
      setNewInviteOrgName('');
      setLastIssuedTokenPreview(res.previewInvitationToken || null);
      await refreshAdminConsoleData();
      setStatusBanner({
        type: 'success',
        text:
          emailDeliveryMode === 'development_outbox'
            ? `Test invitation saved for ${res.invitation.email}.`
            : `Invitation sent to ${res.invitation.email}.`,
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to issue invitation.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelInvitation = async (invitationId: string, trigger: HTMLButtonElement) => {
    const label = trigger.closest('li')?.querySelector<HTMLElement>('[data-invitation-label]');
    const startedWithFocus = document.activeElement === trigger;
    setBusy(true);
    try {
      await techPackApiClient.cancelInvitation(invitationId);
      await refreshAdminConsoleData();
      setStatusBanner({ type: 'info', text: 'Invitation cancelled.' });
      if (startedWithFocus)
        requestAnimationFrame(() => {
          if (document.activeElement === trigger || document.activeElement === document.body) {
            label?.focus({ preventScroll: true });
          }
        });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to cancel invitation.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleUserStatus = async (user: AccountProfileRecord) => {
    setBusy(true);
    try {
      if (user.status === 'active') {
        await techPackApiClient.suspendUser(user.id, 'Administrative governance action');
        setStatusBanner({
          type: 'info',
          text: `Suspended ${user.email} and revoked all active sessions.`,
        });
      } else {
        await techPackApiClient.activateUser(user.id);
        setStatusBanner({
          type: 'success',
          text: `Reactivated account ${user.email}.`,
        });
      }
      await refreshAdminConsoleData();
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Account status update failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const accountTabs: Array<{ id: AuthModalTab; label: string }> = signedIn
    ? [{ id: 'profile', label: 'Your account' }]
    : [
        { id: 'login', label: 'Sign in' },
        { id: 'accept_invite', label: 'Accept invitation' },
      ];
  if (!signedIn && activeTab === 'recovery') accountTabs.push({ id: 'recovery', label: 'Reset password' });
  if (!signedIn && !bootstrapStatus?.isBootstrapped && bootstrapStatus?.bootstrapTokenConfigured) {
    accountTabs.push({ id: 'bootstrap', label: 'First administrator setup' });
  }
  if (actor?.role === 'admin') accountTabs.push({ id: 'admin_console', label: 'Manage access' });
  // The signed-in header can still open this panel using a local test identity.
  if (!signedIn && activeTab === 'profile') accountTabs.unshift({ id: 'profile', label: 'Your account' });

  const accessQuery = accessSearch.trim().toLowerCase();
  const visibleInvitations = invitationsList.filter((item) =>
    [item.email, item.organizationName, item.status].some((value) => value.toLowerCase().includes(accessQuery)),
  );
  const visibleUsers = usersList.filter((user) =>
    [user.displayName, user.email, user.organizationName, user.status].some((value) =>
      value.toLowerCase().includes(accessQuery),
    ),
  );
  const visibleMessages = outboxMessages.filter(
    (message) =>
      message.recipientEmail.toLowerCase().includes(accessQuery) || message.subject.toLowerCase().includes(accessQuery),
  );

  return (
    <Dialog
      title="Account"
      size="xl"
      isOpen={isOpen}
      isDismissable
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      dialogClassName="flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel bg-surface p-0 outline-hidden"
      header={(close) => (
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hair bg-raised p-3 sm:p-4 short:px-3 short:py-1.5">
          <Heading slot="title" id="auth-workspace-modal-title" className="text-xl font-semibold short:text-lg">
            Account
          </Heading>
          <button type="button" onClick={close} className="studio-secondary text-sm">
            Close account
          </button>
        </header>
      )}
    >
      <nav
        className="flex shrink-0 flex-wrap gap-2 border-b border-hair p-3 sm:p-4 short:gap-1.5 short:px-3 short:py-1.5"
        aria-label="Account sections"
      >
        {accountTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={activeTab === tab.id}
            disabled={busy}
            onClick={() => openTab(tab.id)}
            className={`min-h-11 rounded-lg border px-3 text-sm font-semibold ${activeTab === tab.id ? 'border-line-control bg-wash' : 'border-hair bg-raised hover:bg-wash'}`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <div ref={panel} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-5 short:p-3">
        <StatusMessage
          message={statusBanner?.text ?? null}
          tone={statusBanner?.type === 'error' ? 'error' : 'success'}
          className={`mb-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere] ${
            statusBanner?.type === 'error'
              ? 'border-danger bg-surface text-danger'
              : 'border-line-control bg-wash text-text'
          }`}
        />

        {activeTab === 'profile' && (
          <div className="space-y-4">
            <section className="space-y-2 rounded-lg border border-hair bg-raised p-4 [overflow-wrap:anywhere]">
              <h3 className="text-lg font-semibold">{actor?.displayName ?? 'Your account'}</h3>
              {actor && (
                <>
                  <p className="text-sm">{actor.email}</p>
                  <p className="text-sm text-muted">
                    {actor.organizationName} ·{' '}
                    {actor.role === 'admin'
                      ? 'Administrator'
                      : actor.role === 'staff'
                        ? 'RUN APPAREL staff'
                        : 'Customer'}
                  </p>
                </>
              )}
              {signedIn ? (
                <button type="button" disabled={busy} onClick={handleLogout} className="studio-secondary text-sm">
                  Sign out
                </button>
              ) : (
                <button type="button" onClick={() => openTab('login')} className="studio-primary text-sm">
                  Sign in with an account
                </button>
              )}
            </section>

            {signedIn && (
              <section
                className="space-y-3 rounded-lg border border-hair bg-raised p-4"
                aria-label="Where you are signed in"
              >
                <h3 className="text-base font-semibold">Where you’re signed in</h3>
                {sessionsFailed ? (
                  <div className="space-y-2 text-sm">
                    <p role="alert">Couldn’t load your active sessions.</p>
                    <button type="button" onClick={() => void refreshSessions()} className="studio-secondary text-sm">
                      Try again
                    </button>
                  </div>
                ) : (
                  activeSessions.length > 0 && (
                    <ul className="divide-y divide-hair">
                      {activeSessions.map((session) => (
                        <li key={session.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                          <div>
                            <p className="font-semibold">{session.isCurrent ? 'This session' : 'Another session'}</p>
                            <p className="text-muted">
                              Signed in{' '}
                              <time dateTime={session.createdAt}>{new Date(session.createdAt).toLocaleString()}</time>
                            </p>
                          </div>
                          {!session.isCurrent && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void signOutSession(session)}
                              className="studio-secondary text-sm"
                            >
                              Sign out this session
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )
                )}
              </section>
            )}
          </div>
        )}

        {activeTab === 'login' && (
          <form
            onSubmit={handleLoginSubmit}
            className="mx-auto max-w-md space-y-4 rounded-lg border border-hair bg-raised p-4 sm:p-5"
          >
            <h3 className="text-lg font-semibold">Sign in to Tech Pack Studio</h3>
            <div>
              <label htmlFor="auth-login-email" className="block text-sm font-semibold">
                Email address
              </label>
              <input
                id="auth-login-email"
                type="email"
                autoComplete="username"
                autoCapitalize="none"
                required
                value={loginEmail}
                onChange={(event) => setLoginEmail(event.target.value)}
                className={accountField}
              />
            </div>
            <div>
              <label htmlFor="auth-login-password" className="block text-sm font-semibold">
                Password
              </label>
              <input
                id="auth-login-password"
                type="password"
                autoComplete="current-password"
                required
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                className={accountField}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" disabled={busy} className="studio-primary text-sm">
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
              <button
                type="button"
                onClick={() => openTab('recovery')}
                disabled={busy}
                className="studio-secondary text-sm"
              >
                Forgot password?
              </button>
            </div>
          </form>
        )}

        {activeTab === 'accept_invite' && (
          <section className="mx-auto max-w-lg space-y-4 rounded-lg border border-hair bg-raised p-4 sm:p-5">
            <h3 className="text-lg font-semibold">Accept your invitation</h3>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleInspectInvite();
              }}
              className="space-y-3"
            >
              <div>
                <label htmlFor="auth-invite-token" className="block text-sm font-semibold">
                  Invitation code
                </label>
                <input
                  id="auth-invite-token"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  disabled={busy}
                  value={inviteTokenInput}
                  onChange={(event) => {
                    setInviteTokenInput(event.target.value);
                    setInspectedInvite(null);
                    setStatusBanner(null);
                  }}
                  className={accountField}
                />
              </div>
              <button type="submit" disabled={busy || !inviteTokenInput.trim()} className="studio-secondary text-sm">
                Check invitation
              </button>
            </form>
            {inspectedInvite?.status === 'pending' && (
              <form onSubmit={handleAcceptInviteSubmit} className="space-y-3 border-t border-hair pt-4">
                <p className="text-sm [overflow-wrap:anywhere]">
                  Join <strong>{inspectedInvite.organizationName}</strong> as{' '}
                  {inspectedInvite.role === 'customer'
                    ? 'a customer'
                    : inspectedInvite.role === 'staff'
                      ? 'RUN APPAREL staff'
                      : 'an administrator'}{' '}
                  using {inspectedInvite.email}.
                </p>
                <div>
                  <label htmlFor="auth-invite-name" className="block text-sm font-semibold">
                    Full name
                  </label>
                  <input
                    id="auth-invite-name"
                    type="text"
                    autoComplete="name"
                    required
                    value={inviteDisplayName}
                    onChange={(event) => setInviteDisplayName(event.target.value)}
                    className={accountField}
                  />
                </div>
                <div>
                  <label htmlFor="auth-invite-password" className="block text-sm font-semibold">
                    Choose a password
                  </label>
                  <input
                    id="auth-invite-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={10}
                    maxLength={128}
                    value={invitePassword}
                    onChange={(event) => setInvitePassword(event.target.value)}
                    aria-describedby="invite-password-rules"
                    className={accountField}
                  />
                  <p id="invite-password-rules" className="mt-1 text-sm text-muted">
                    Use at least 10 characters, including a letter and a number.
                  </p>
                </div>
                <button type="submit" disabled={busy} className="studio-primary text-sm">
                  {busy ? 'Joining…' : 'Join workspace'}
                </button>
              </form>
            )}
          </section>
        )}

        {activeTab === 'recovery' && (
          <section className="mx-auto max-w-lg space-y-4 rounded-lg border border-hair bg-raised p-4 sm:p-5">
            <h3 className="text-lg font-semibold">Reset your password</h3>
            {emailDeliveryMode === 'unavailable' ? (
              <p className="text-sm text-muted">
                Password reset email is unavailable. Contact your workspace administrator or{' '}
                <a
                  href={getSupportUrl()}
                  target={isExternalSupportUrl(getSupportUrl()) ? '_blank' : undefined}
                  rel={isExternalSupportUrl(getSupportUrl()) ? 'noopener noreferrer' : undefined}
                  className="font-semibold text-text underline underline-offset-4 decoration-line-control hover:decoration-text"
                >
                  contact support
                </a>{' '}
                for help.
              </p>
            ) : (
              <form onSubmit={handleRequestRecovery} className="space-y-3">
                <div>
                  <label htmlFor="auth-recovery-email" className="block text-sm font-semibold">
                    Email address
                  </label>
                  <input
                    id="auth-recovery-email"
                    type="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    required
                    value={recoveryEmail}
                    onChange={(event) => setRecoveryEmail(event.target.value)}
                    className={accountField}
                  />
                </div>
                <button type="submit" disabled={busy} className="studio-primary text-sm">
                  Request a reset code
                </button>
              </form>
            )}
            {!showResetCode && (
              <button
                type="button"
                onClick={() => setShowResetCode(true)}
                disabled={busy}
                className="studio-secondary text-sm"
              >
                I already have a reset code
              </button>
            )}
            {showResetCode && (
              <form onSubmit={handleResetPasswordSubmit} className="space-y-3 border-t border-hair pt-4">
                <div>
                  <label htmlFor="auth-recovery-token" className="block text-sm font-semibold">
                    Reset code
                  </label>
                  <input
                    id="auth-recovery-token"
                    type="text"
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={recoveryTokenInput}
                    onChange={(event) => setRecoveryTokenInput(event.target.value)}
                    className={accountField}
                  />
                </div>
                <div>
                  <label htmlFor="auth-recovery-new-password" className="block text-sm font-semibold">
                    New password
                  </label>
                  <input
                    id="auth-recovery-new-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={10}
                    maxLength={128}
                    value={recoveryNewPassword}
                    onChange={(event) => setRecoveryNewPassword(event.target.value)}
                    aria-describedby="reset-password-rules"
                    className={accountField}
                  />
                  <p id="reset-password-rules" className="mt-1 text-sm text-muted">
                    Use at least 10 characters, including a letter and a number.
                  </p>
                </div>
                <button type="submit" disabled={busy} className="studio-primary text-sm">
                  Save new password
                </button>
              </form>
            )}
          </section>
        )}

        {activeTab === 'bootstrap' && (
          <section className="mx-auto max-w-lg space-y-3 rounded-xl border border-hair bg-raised p-4 sm:p-5">
            <h3 className="text-lg font-semibold">Set up the first administrator</h3>
            {bootstrapStatus?.isBootstrapped ? (
              <p className="text-sm text-muted">
                An administrator has already set up this installation. Use an invitation to add another account.
              </p>
            ) : !bootstrapStatus?.bootstrapTokenConfigured ? (
              <p className="text-sm text-muted">Ask the person who installed the studio to provide a setup code.</p>
            ) : (
              <form onSubmit={handleBootstrapSubmit} className="space-y-3">
                <div>
                  <label htmlFor="bootstrap-secret-input" className="block text-sm font-semibold">
                    One-time setup code
                  </label>
                  <input
                    id="bootstrap-secret-input"
                    type="password"
                    autoComplete="one-time-code"
                    required
                    value={bootstrapSecret}
                    onChange={(event) => setBootstrapSecret(event.target.value)}
                    aria-describedby="bootstrap-code-help"
                    className={accountField}
                  />
                  <p id="bootstrap-code-help" className="mt-1 text-sm text-muted">
                    Use the code from the person who installed the studio.
                  </p>
                </div>
                <div>
                  <label htmlFor="bootstrap-email-input" className="block text-sm font-semibold">
                    Administrator email address
                  </label>
                  <input
                    id="bootstrap-email-input"
                    type="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    required
                    value={bootstrapEmail}
                    onChange={(event) => setBootstrapEmail(event.target.value)}
                    className={accountField}
                  />
                </div>
                <div>
                  <label htmlFor="bootstrap-name-input" className="block text-sm font-semibold">
                    Full name
                  </label>
                  <input
                    id="bootstrap-name-input"
                    type="text"
                    autoComplete="name"
                    required
                    value={bootstrapDisplayName}
                    onChange={(event) => setBootstrapDisplayName(event.target.value)}
                    className={accountField}
                  />
                </div>
                <div>
                  <label htmlFor="bootstrap-password-input" className="block text-sm font-semibold">
                    Choose a password
                  </label>
                  <input
                    id="bootstrap-password-input"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={10}
                    maxLength={128}
                    value={bootstrapPassword}
                    onChange={(event) => setBootstrapPassword(event.target.value)}
                    aria-describedby="bootstrap-password-rules"
                    className={accountField}
                  />
                  <p id="bootstrap-password-rules" className="mt-1 text-sm text-muted">
                    Use at least 10 characters, including a letter and a number.
                  </p>
                </div>
                <button type="submit" disabled={busy} className="studio-primary text-sm">
                  {busy ? 'Setting up…' : 'Create administrator account'}
                </button>
              </form>
            )}
          </section>
        )}

        {activeTab === 'admin_console' && actor?.role === 'admin' && (
          <div className="min-w-0 space-y-4 short:space-y-2.5">
            <nav className="flex flex-wrap gap-2 short:gap-1.5" aria-label="Access management">
              {accessSections
                .filter((section) => section.id !== 'test_inbox' || emailDeliveryMode === 'development_outbox')
                .map((section) => (
                  <button
                    key={section.id}
                    type="button"
                    aria-pressed={accessSection === section.id}
                    onClick={() => {
                      setAccessSection(section.id);
                      setAccessSearch('');
                    }}
                    className={`min-h-11 rounded-lg border px-3 text-sm font-semibold ${accessSection === section.id ? 'border-line-control bg-wash' : 'border-hair bg-raised hover:bg-wash'}`}
                  >
                    {section.label}
                  </button>
                ))}
            </nav>
            {accessLoading && (
              <p role="status" className="text-sm text-muted">
                Loading access records…
              </p>
            )}
            {accessFailures.includes(accessSection) && (
              <div className="space-y-2 rounded-lg border border-danger bg-surface p-3">
                <p role="alert" className="text-sm text-danger">
                  Couldn’t refresh all records for this section.
                </p>
                <button
                  type="button"
                  onClick={() => void refreshAdminConsoleData()}
                  className="studio-secondary text-sm"
                >
                  Try again
                </button>
              </div>
            )}

            {accessSection === 'invitations' && (
              <>
                {/* Issue Invitation Form */}
                <form
                  onSubmit={handleCreateInvitation}
                  className="rounded-xl border border-hair bg-raised p-4 short:p-3"
                >
                  <h3 className="text-base font-semibold text-text">Invite someone</h3>
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4 short:mt-2 short:gap-2">
                    <div>
                      <label htmlFor="admin-invite-email" className="block text-sm font-semibold">
                        Email address
                      </label>
                      <input
                        id="admin-invite-email"
                        type="email"
                        autoComplete="off"
                        autoCapitalize="none"
                        required
                        value={newInviteEmail}
                        onChange={(e) => setNewInviteEmail(e.target.value)}
                        placeholder="designer@brand.example"
                        className={accountField}
                      />
                    </div>
                    <div>
                      <label htmlFor="admin-invite-role" className="block text-sm font-semibold">
                        Access level
                      </label>
                      <select
                        id="admin-invite-role"
                        value={newInviteRole}
                        onChange={(e) => {
                          setNewInviteRole(e.target.value as WorkspaceRole);
                          setNewInviteOrgId('');
                          setNewInviteOrgName('');
                        }}
                        className={accountField}
                      >
                        <option value="customer">Customer</option>
                        <option value="factory">Factory partner</option>
                        <option value="staff">RUN APPAREL Staff</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </div>
                    {requiresWorkspace && (
                      <div className="md:col-span-2 min-w-0">
                        <label htmlFor="admin-invite-org-id" className="block text-sm font-semibold">
                          {newInviteRole === 'factory' ? 'Factory workspace' : 'Customer workspace'}
                        </label>
                        <select
                          id="admin-invite-org-id"
                          required
                          value={newInviteOrgId}
                          onChange={(event) => setNewInviteOrgId(event.target.value)}
                          className={accountField}
                        >
                          <option value="">Choose a workspace</option>
                          {activeWorkspaces.map((workspace) => (
                            <option key={workspace.id} value={workspace.id}>
                              {workspace.name}
                            </option>
                          ))}
                          <option value="new">Create a new workspace</option>
                        </select>
                        {newInviteOrgId === 'new' && (
                          <div className="mt-2">
                            <label htmlFor="admin-invite-org-name" className="block text-sm font-semibold">
                              New workspace name
                            </label>
                            <input
                              id="admin-invite-org-name"
                              type="text"
                              required
                              value={newInviteOrgName}
                              onChange={(event) => setNewInviteOrgName(event.target.value)}
                              className={accountField}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex flex-wrap items-end justify-between gap-3 short:mt-2 short:gap-2">
                    <div className="max-w-40">
                      <label htmlFor="admin-invite-ttl" className="block text-sm font-semibold">
                        Hours until it expires
                      </label>
                      <input
                        id="admin-invite-ttl"
                        type="number"
                        min={1}
                        max={720}
                        required
                        value={newInviteHours}
                        onChange={(event) => setNewInviteHours(Number(event.target.value))}
                        className={accountField}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={
                        busy ||
                        emailDeliveryMode === 'unavailable' ||
                        (requiresWorkspace &&
                          (!newInviteOrgId || (newInviteOrgId === 'new' && !newInviteOrgName.trim())))
                      }
                      className="studio-primary text-sm"
                    >
                      {emailDeliveryMode === 'development_outbox' ? 'Create test invitation' : 'Send invitation'}
                    </button>
                  </div>
                  {emailDeliveryMode === 'unavailable' && (
                    <p className="mt-3 text-sm text-danger">
                      Invitation email is unavailable. Set up email delivery before inviting someone.
                    </p>
                  )}

                  {lastIssuedTokenPreview && (
                    <button
                      type="button"
                      className="studio-secondary mt-3 text-sm"
                      onClick={() => {
                        setInviteTokenInput(lastIssuedTokenPreview);
                        setActiveTab('accept_invite');
                        void handleInspectInvite(lastIssuedTokenPreview);
                      }}
                    >
                      Open test invitation
                    </button>
                  )}
                </form>

                <section
                  aria-label="Issued invitations"
                  className="space-y-3 rounded-xl border border-hair bg-raised p-4"
                >
                  <h3 className="text-base font-semibold">Issued invitations</h3>
                  <label className="block text-sm font-semibold">
                    Search invitations
                    <input
                      type="search"
                      value={accessSearch}
                      onChange={(event) => setAccessSearch(event.target.value)}
                      className={accountField}
                    />
                  </label>
                  {!accessLoading && visibleInvitations.length === 0 ? (
                    <p className="text-sm text-muted">
                      {accessSearch.trim() ? 'No invitations match your search.' : 'No invitations to show.'}
                    </p>
                  ) : (
                    <ul className="divide-y divide-hair [overflow-wrap:anywhere]">
                      {visibleInvitations.map((invitation) => (
                        <li
                          key={invitation.id}
                          className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"
                        >
                          <div className="min-w-0">
                            <p tabIndex={-1} data-invitation-label className="font-semibold">
                              {invitation.email}
                            </p>
                            <p className="text-muted">
                              {roleName(invitation.role)} · {invitation.organizationName}
                            </p>
                            <p className="text-muted">
                              <span className="capitalize">{invitation.status}</span>
                              {' · Expires '}
                              <time dateTime={invitation.expiresAt}>
                                {new Date(invitation.expiresAt).toLocaleString()}
                              </time>
                            </p>
                          </div>
                          {invitation.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={(event) => void handleCancelInvitation(invitation.id, event.currentTarget)}
                              aria-label={`Cancel invitation for ${invitation.email}`}
                              className="studio-secondary text-sm"
                            >
                              Cancel invitation
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            )}

            {accessSection === 'accounts' && (
              <section aria-label="Accounts" className="space-y-3 rounded-xl border border-hair bg-raised p-4">
                <h3 className="text-base font-semibold">Accounts</h3>
                <label className="block text-sm font-semibold">
                  Search accounts
                  <input
                    type="search"
                    value={accessSearch}
                    onChange={(event) => setAccessSearch(event.target.value)}
                    className={accountField}
                  />
                </label>
                {!accessLoading && visibleUsers.length === 0 ? (
                  <p className="text-sm text-muted">
                    {accessSearch.trim() ? 'No accounts match your search.' : 'No accounts to show.'}
                  </p>
                ) : (
                  <ul className="divide-y divide-hair [overflow-wrap:anywhere]">
                    {visibleUsers.map((user) => (
                      <li key={user.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                        <div className="min-w-0">
                          <p className="font-semibold">{user.displayName}</p>
                          <p>{user.email}</p>
                          <p className="text-muted">
                            {roleName(user.role)} · {user.organizationName}
                          </p>
                          <p className="capitalize text-muted">
                            {user.status}
                            {user.id === actor.userId && ' · Your account'}
                          </p>
                        </div>
                        {user.id !== actor.userId && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleUserStatus(user)}
                            aria-label={`${user.status === 'active' ? 'Suspend' : 'Reactivate'} account for ${user.email}`}
                            className="studio-secondary text-sm"
                          >
                            {user.status === 'active' ? 'Suspend account' : 'Reactivate account'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {accessSection === 'test_inbox' && emailDeliveryMode === 'development_outbox' && (
              <section aria-label="Test inbox" className="space-y-3 rounded-xl border border-hair bg-raised p-4">
                <h3 className="text-base font-semibold">Test inbox</h3>
                <p className="text-sm text-muted">These messages stay inside the test installation.</p>
                <label className="block text-sm font-semibold">
                  Search test messages
                  <input
                    type="search"
                    value={accessSearch}
                    onChange={(event) => setAccessSearch(event.target.value)}
                    className={accountField}
                  />
                </label>
                {!accessLoading && visibleMessages.length === 0 ? (
                  <p className="text-sm text-muted">
                    {accessSearch.trim() ? 'No messages match your search.' : 'No test messages yet.'}
                  </p>
                ) : (
                  <ul className="space-y-3 [overflow-wrap:anywhere]">
                    {visibleMessages.map((message) => (
                      <li key={message.id} className="space-y-2 rounded-lg border border-hair bg-surface p-3 text-sm">
                        <p className="font-semibold">
                          {message.templateType === 'invitation'
                            ? 'Invitation'
                            : message.templateType === 'password_recovery'
                              ? 'Password reset'
                              : 'Review alert'}
                        </p>
                        <p>{message.recipientEmail}</p>
                        <p className="text-muted">{message.previewBodyText}</p>
                        {message.actionTokenPreviewOnly && (
                          <button
                            type="button"
                            disabled={busy}
                            className="studio-secondary text-sm"
                            onClick={() => {
                              const code = message.actionTokenPreviewOnly;
                              if (!code) return;
                              if (message.templateType === 'invitation') {
                                setInviteTokenInput(code);
                                setActiveTab('accept_invite');
                                void handleInspectInvite(code);
                              } else {
                                setRecoveryEmail(message.recipientEmail);
                                setRecoveryTokenInput(code);
                                setShowResetCode(true);
                                setStatusBanner(null);
                                setActiveTab('recovery');
                              }
                            }}
                          >
                            {message.templateType === 'invitation' ? 'Open test invitation' : 'Use test reset code'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
};
