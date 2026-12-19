import { useCallback, useEffect, useState } from 'react';
import { techPackApiClient } from '../../services/apiClient';
import type {
  ActiveSessionSummary,
  ActorIdentity,
  InvitationRecord,
  TeamMemberSummary,
} from '../../services/contracts';
import { Button } from '../components/Button';
import { ChoiceCards } from '../components/ChoiceCards';
import { StatusChip } from '../components/StatusChip';
import { TextField } from '../components/TextField';
import { ACCOUNT, THEME } from '../copy/terms';
import { parseThemeChoice, THEME_OPTIONS, useThemeChoice } from '../theme/themePreference';
import { type EmailDeliveryMode, ResetForm } from './SignInPage';

export type AccountPageProps = {
  actor: ActorIdentity;
  authMode: 'session_cookie' | 'development_fixture_preview' | 'unauthenticated';
  emailDeliveryMode: EmailDeliveryMode;
  /** After signing out or changing the password; `notice` is shown on the sign-in page. */
  onSignedOut(notice?: string): Promise<void>;
};

const ROLE_NAMES = {
  customer: 'Customer',
  staff: 'RUN APPAREL staff',
  admin: 'Administrator',
  factory: 'Factory',
} as const;
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * "Your account" as a page (Plan 2, Task 8): who you are, where you are signed
 * in, and your password. Hateem, 4 Dec 2026: no new server actions. "Sign out
 * everywhere" signs out each other device and then this one; "Change password"
 * uses the reset code, which signs you out on every device.
 */
export function AccountPage({ actor, authMode, emailDeliveryMode, onSignedOut }: AccountPageProps) {
  const signedIn = authMode === 'session_cookie';
  const [themeChoice, setThemeChoice] = useThemeChoice();
  const [sessions, setSessions] = useState<ActiveSessionSummary[] | null>(null);
  const [sessionsFailed, setSessionsFailed] = useState(false);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  const isCustomerTeamView = signedIn && actor.role === 'customer';
  const [teamMembers, setTeamMembers] = useState<TeamMemberSummary[]>([]);
  const [teamInvitations, setTeamInvitations] = useState<InvitationRecord[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [latestInviteToken, setLatestInviteToken] = useState<string | null>(null);

  const loadTeam = useCallback(async () => {
    if (!isCustomerTeamView) return;
    try {
      const mRes = await techPackApiClient.listTeamMembers();
      setTeamMembers(mRes.members);
      if (actor.isOrgOwner) {
        const iRes = await techPackApiClient.listTeamInvitations();
        setTeamInvitations(iRes.invitations);
      }
    } catch {
      // Non-fatal; team section stays quiet if unavailable
    }
  }, [isCustomerTeamView, actor.isOrgOwner]);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam]);

  const handleInviteTeammate = async () => {
    const email = inviteEmail.trim();
    if (!email?.includes('@')) {
      setMessage({ tone: 'error', text: 'Enter a valid teammate email address.' });
      return;
    }
    setInviteBusy(true);
    setMessage(null);
    setLatestInviteToken(null);
    try {
      const res = await techPackApiClient.createTeamInvitation(email);
      setInviteEmail('');
      setLatestInviteToken(res.previewInvitationToken ?? null);
      setMessage({ tone: 'info', text: `Invitation created for ${res.invitation.email}.` });
      await loadTeam();
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not send that invitation.',
      });
    } finally {
      setInviteBusy(false);
    }
  };

  const handleRevokeInvite = async (invitationId: string) => {
    setInviteBusy(true);
    setMessage(null);
    try {
      await techPackApiClient.revokeTeamInvitation(invitationId);
      setMessage({ tone: 'info', text: 'Invitation revoked.' });
      await loadTeam();
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not revoke that invitation.',
      });
    } finally {
      setInviteBusy(false);
    }
  };

  const loadSessions = useCallback(async () => {
    setSessionsFailed(false);
    try {
      setSessions((await techPackApiClient.listActiveSessions()).sessions);
    } catch {
      setSessionsFailed(true);
    }
  }, []);
  useEffect(() => {
    if (signedIn) void loadSessions();
  }, [signedIn, loadSessions]);

  const signOutHere = async () => {
    setBusy(true);
    try {
      await techPackApiClient.logout();
      await onSignedOut();
    } catch {
      setMessage({ tone: 'error', text: ACCOUNT.tryAgain });
      setBusy(false);
    }
  };
  const signOutOther = async (session: ActiveSessionSummary) => {
    setBusy(true);
    try {
      await techPackApiClient.revokeSession(session.id);
      await loadSessions();
    } catch {
      setMessage({ tone: 'error', text: ACCOUNT.tryAgain });
    } finally {
      setBusy(false);
    }
  };
  const signOutEverywhere = async () => {
    setBusy(true);
    try {
      const current = await techPackApiClient.listActiveSessions();
      for (const session of current.sessions.filter((each) => !each.isCurrent))
        await techPackApiClient.revokeSession(session.id);
      await techPackApiClient.logout();
      await onSignedOut();
    } catch {
      setMessage({ tone: 'error', text: ACCOUNT.tryAgain });
      setBusy(false);
      await loadSessions();
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 rounded-panel bg-bg p-4 font-display text-body text-text sm:p-8">
      <h1 className="text-[28px] font-bold">{ACCOUNT.accountTitle}</h1>
      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'} className="rounded-card bg-wash px-4 py-3">
          {message.text}
        </p>
      )}

      <section aria-labelledby="account-who" className="flex flex-col gap-1 rounded-card bg-surface p-5">
        <h2 id="account-who" className="text-[22px] font-bold break-words">
          {actor.displayName}
        </h2>
        {actor.email && <p className="break-all">{actor.email}</p>}
        <p className="text-muted">
          {actor.organizationName} · {ROLE_NAMES[actor.role] ?? actor.role}
        </p>
      </section>

      {!signedIn ? (
        <section className="flex flex-col gap-2 rounded-card bg-surface p-5">
          <h2 className="text-body font-semibold">{ACCOUNT.sampleTitle}</h2>
          <p className="text-muted">{ACCOUNT.sampleHelp}</p>
        </section>
      ) : (
        <>
          <section aria-labelledby="account-where" className="flex flex-col gap-4 rounded-card bg-surface p-5">
            <h2 id="account-where" className="text-body font-semibold">
              {ACCOUNT.whereSignedIn}
            </h2>
            {sessionsFailed ? (
              <div className="flex flex-col items-start gap-3">
                <p role="alert">{ACCOUNT.sessionsFailed}</p>
                <Button onPress={() => void loadSessions()}>Try again</Button>
              </div>
            ) : (
              <ul aria-label={ACCOUNT.whereSignedIn} className="flex flex-col gap-4">
                {(sessions ?? []).map((session) => (
                  <li key={session.id} className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-col">
                      <span className="font-semibold">
                        {session.isCurrent ? ACCOUNT.thisDevice : ACCOUNT.anotherDevice}
                      </span>
                      <span className="text-[15px] text-muted">Signed in {when(session.createdAt)}</span>
                    </div>
                    {session.isCurrent ? (
                      <Button isDisabled={busy} onPress={() => void signOutHere()}>
                        {ACCOUNT.signOutHere}
                      </Button>
                    ) : (
                      <Button
                        isDisabled={busy}
                        onPress={() => void signOutOther(session)}
                        aria-label={`${ACCOUNT.signOutThere}, another device signed in ${when(session.createdAt)}`}
                      >
                        {ACCOUNT.signOutThere}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-col items-start gap-1">
              <Button variant="link" isDisabled={busy} onPress={() => void signOutEverywhere()}>
                {ACCOUNT.signOutEverywhere}
              </Button>
              <p className="text-[15px] text-muted">{ACCOUNT.signOutEverywhereHelp}</p>
            </div>
          </section>

          <section aria-labelledby="account-password" className="flex flex-col gap-4 rounded-card bg-surface p-5">
            <h2 id="account-password" className="text-body font-semibold">
              {ACCOUNT.password}
            </h2>
            {!changing ? (
              <div className="flex flex-col items-start gap-3">
                <p className="text-muted">{ACCOUNT.changePasswordHelp}</p>
                <Button onPress={() => setChanging(true)}>{ACCOUNT.changePassword}</Button>
              </div>
            ) : (
              <ResetForm
                email={actor.email ?? ''}
                lockedEmail
                emailDeliveryMode={emailDeliveryMode}
                onMessage={setMessage}
                onDone={() => onSignedOut(ACCOUNT.passwordChanged)}
              />
            )}
          </section>

          {isCustomerTeamView && (
            <section
              aria-labelledby="account-team"
              data-testid="brand-team-section"
              className="flex flex-col gap-4 rounded-card bg-surface p-5"
            >
              <div className="flex flex-col gap-1">
                <h2 id="account-team" className="text-body font-semibold">
                  Your team ({actor.organizationName})
                </h2>
                <p className="text-[15px] text-muted">
                  Everyone in your brand workspace shares access to your team’s tech packs.
                </p>
              </div>

              {teamMembers.length > 0 && (
                <ul className="flex flex-col gap-2">
                  {teamMembers.map((member) => (
                    <li
                      key={member.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-button bg-raised px-3 py-2"
                    >
                      <div className="flex flex-col">
                        <span className="font-semibold text-text">{member.displayName}</span>
                        <span className="text-[15px] text-muted break-all">{member.email}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {member.isOrgOwner && <StatusChip tone="done">Brand owner</StatusChip>}
                        {member.id === actor.userId && <StatusChip tone="todo">You</StatusChip>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {actor.isOrgOwner && (
                <div className="flex flex-col gap-3 border-t border-hair pt-4">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-56 flex-1">
                      <TextField
                        label="Invite a teammate by email"
                        type="email"
                        value={inviteEmail}
                        onChange={setInviteEmail}
                        placeholder="colleague@yourbrand.com"
                        inputTestId="brand-invite-email-input"
                      />
                    </div>
                    <Button
                      isDisabled={inviteBusy}
                      data-testid="btn-send-brand-team-invite"
                      onPress={() => void handleInviteTeammate()}
                    >
                      {inviteBusy ? 'Sending…' : 'Send invite'}
                    </Button>
                  </div>

                  {latestInviteToken && (
                    <div className="rounded-button bg-wash p-3 text-[15px] text-text">
                      <p className="font-semibold">One-time invite code (local preview):</p>
                      <code className="mt-1 block break-all font-mono text-[15px]">{latestInviteToken}</code>
                    </div>
                  )}

                  {teamInvitations.length > 0 && (
                    <ul className="flex flex-col gap-2">
                      {teamInvitations.map((inv) => (
                        <li
                          key={inv.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-button bg-raised px-3 py-2 text-[15px]"
                        >
                          <div className="flex flex-col">
                            <span className="font-medium text-text break-all">{inv.email}</span>
                            <span className="text-muted capitalize">{inv.status}</span>
                          </div>
                          {inv.status === 'pending' && (
                            <Button
                              size="small"
                              variant="quiet"
                              isDisabled={inviteBusy}
                              onPress={() => void handleRevokeInvite(inv.id)}
                            >
                              Revoke
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          )}
        </>
      )}

      <section aria-labelledby="account-appearance" className="flex flex-col gap-3 rounded-card bg-surface p-5">
        <h2 id="account-appearance" className="text-body font-semibold">
          {THEME.heading}
        </h2>
        <p className="text-[15px] text-muted">{THEME.help}</p>
        <ChoiceCards
          label={THEME.heading}
          hideLabel
          value={themeChoice}
          onChange={(next) => setThemeChoice(parseThemeChoice(next))}
          choices={THEME_OPTIONS.map((option) => ({ id: option.id, name: option.label }))}
        />
      </section>
    </div>
  );
}
