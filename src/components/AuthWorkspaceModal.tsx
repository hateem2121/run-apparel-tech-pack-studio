import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Heading } from 'react-aria-components';
import type { WorkspaceRole } from '../domain/schemas';
import { ApiRequestError, techPackApiClient } from '../services/apiClient';
import type { ActiveSessionSummary, ActorIdentity } from '../services/contracts';
import { Dialog } from '../ui/components/Dialog';
import { StatusMessage } from '../ui/components/StatusMessage';
import { getSupportUrl, isExternalSupportUrl } from '../ui/shell/supportLink';

export type AuthModalTab = 'profile' | 'login' | 'accept_invite' | 'recovery' | 'bootstrap';

interface AuthWorkspaceModalProps {
  isOpen: boolean;
  initialTab?: AuthModalTab;
  initialInviteToken?: string;
  initialRecoveryEmail?: string;
  initialRecoveryToken?: string;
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
  initialInviteToken,
  initialRecoveryEmail,
  initialRecoveryToken,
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

  const inspectInvitationToken = useCallback(async (tokenToInspect: string) => {
    if (!tokenToInspect.trim()) return;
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
  }, []);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setStatusBanner(null);
      if (initialTab === 'accept_invite' && initialInviteToken) {
        setInviteTokenInput(initialInviteToken);
        void inspectInvitationToken(initialInviteToken);
      }
      if (initialTab === 'recovery' && initialRecoveryToken) {
        if (initialRecoveryEmail) setRecoveryEmail(initialRecoveryEmail);
        setRecoveryTokenInput(initialRecoveryToken);
        setShowResetCode(true);
      }
    }
  }, [isOpen, initialTab, initialInviteToken, initialRecoveryEmail, initialRecoveryToken, inspectInvitationToken]);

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
  }, [isOpen, activeTab, signedIn, refreshSessions]);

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
    await inspectInvitationToken(tokenToInspect);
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
      setActiveTab('profile');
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

  const accountTabs: Array<{ id: AuthModalTab; label: string }> = signedIn
    ? [{ id: 'profile', label: 'Your account' }]
    : [
        { id: 'login', label: 'Sign in' },
        { id: 'accept_invite', label: 'Accept invitation' },
      ];
  if (signedIn && activeTab === 'accept_invite') {
    accountTabs.push({ id: 'accept_invite', label: 'Accept invitation' });
  }
  if (activeTab === 'recovery') accountTabs.push({ id: 'recovery', label: 'Reset password' });
  if (!signedIn && !bootstrapStatus?.isBootstrapped && bootstrapStatus?.bootstrapTokenConfigured) {
    accountTabs.push({ id: 'bootstrap', label: 'First administrator setup' });
  }
  // The signed-in header can still open this panel using a local test identity.
  if (!signedIn && activeTab === 'profile') accountTabs.unshift({ id: 'profile', label: 'Your account' });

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
      </div>
    </Dialog>
  );
};
