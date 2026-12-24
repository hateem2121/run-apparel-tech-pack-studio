import { Check } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Form } from 'react-aria-components';
import {
  CARE_SYMBOL_LEGAL_NOTICE,
  CARE_SYMBOL_SOURCE_BADGES,
  type WorkspaceCareSymbolPack,
} from '../../domain/careSymbols';
import type { BrandRole } from '../../domain/schemas';
import { ApiRequestError, techPackApiClient } from '../../services/apiClient';
import type {
  ActiveSessionSummary,
  ActorIdentity,
  BillingCycle,
  BillingSummary,
  InvitationRecord,
  TeamMemberSummary,
} from '../../services/contracts';
import { Button } from '../components/Button';
import { ChoiceCards } from '../components/ChoiceCards';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { Select, SelectItem } from '../components/Select';
import { StatusChip } from '../components/StatusChip';
import { StatusMessage } from '../components/StatusMessage';
import { TextField } from '../components/TextField';
import { ACCOUNT, THEME } from '../copy/terms';
import { LicensedCarePackSheet } from '../editor/sewing/LicensedCarePackSheet';
import { parseThemeChoice, THEME_OPTIONS, useThemeChoice } from '../theme/themePreference';
import { type EmailDeliveryMode, ResetForm } from './SignInPage';

export type AccountPageProps = {
  actor: ActorIdentity;
  authMode: 'session_cookie' | 'development_fixture_preview' | 'unauthenticated';
  emailDeliveryMode: EmailDeliveryMode;
  /** After signing out or changing the password; `notice` is shown on the sign-in page. */
  onSignedOut(notice?: string): Promise<void>;
  /** Called when the current actor's role/ownership changes (e.g. after transferring brand ownership). */
  onActorChanged?(): Promise<void>;
};

const ROLE_NAMES = {
  customer: 'Customer',
  staff: 'RUN APPAREL staff',
  admin: 'Administrator',
  factory: 'Factory',
} as const;
const BRAND_ROLE_LABELS: Record<BrandRole, string> = {
  owner: 'Brand owner',
  editor: 'Editor',
  viewer: 'Viewer',
};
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
export function AccountPage({ actor, authMode, emailDeliveryMode, onSignedOut, onActorChanged }: AccountPageProps) {
  const signedIn = authMode === 'session_cookie';
  const [themeChoice, setThemeChoice] = useThemeChoice();
  const [sessions, setSessions] = useState<ActiveSessionSummary[] | null>(null);
  const [sessionsFailed, setSessionsFailed] = useState(false);
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmSignOutEverywhere, setConfirmSignOutEverywhere] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  const isCustomerTeamView = signedIn && actor.role === 'customer';
  const [teamMembers, setTeamMembers] = useState<TeamMemberSummary[]>([]);
  const [teamInvitations, setTeamInvitations] = useState<InvitationRecord[]>([]);
  const [teamFailed, setTeamFailed] = useState(false);
  const [billing, setBilling] = useState<BillingSummary | null>(null);
  const [billingFailed, setBillingFailed] = useState(false);
  const [billingBusy, setBillingBusy] = useState(false);
  const [selectedCycle, setSelectedCycle] = useState<BillingCycle>('monthly');
  const [pendingLocalCheckout, setPendingLocalCheckout] = useState<{
    sessionId: string;
    planTier: 'starter' | 'pro';
    billingCycle: BillingCycle;
  } | null>(null);
  const [seatLimitPrompt, setSeatLimitPrompt] = useState<string | null>(null);
  const billingSectionRef = useRef<HTMLElement>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteEmailError, setInviteEmailError] = useState<string | null>(null);
  const [inviteBrandRole, setInviteBrandRole] = useState<'editor' | 'viewer'>('editor');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [memberActionBusyId, setMemberActionBusyId] = useState<string | null>(null);
  const [latestInviteToken, setLatestInviteToken] = useState<string | null>(null);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);
  const [confirmRemoveMember, setConfirmRemoveMember] = useState<TeamMemberSummary | null>(null);
  const [confirmTransferMember, setConfirmTransferMember] = useState<TeamMemberSummary | null>(null);
  const teamHeadingRef = useRef<HTMLHeadingElement>(null);
  const [careSymbolPack, setCareSymbolPack] = useState<WorkspaceCareSymbolPack | null>(null);
  const [carePackOpen, setCarePackOpen] = useState(false);

  const canManageCarePack =
    actor.role === 'admin' ||
    actor.role === 'staff' ||
    (actor.role === 'customer' && (actor.isOrgOwner || actor.brandRole === 'owner'));

  useEffect(() => {
    let active = true;
    techPackApiClient
      .getCareSymbolPack()
      .then((res) => {
        if (active) setCareSymbolPack(res.pack);
      })
      .catch(() => {
        // Fall back cleanly to neutral ASTM default
      });
    return () => {
      active = false;
    };
  }, []);

  const activeSeatCount = teamMembers.filter((member) => member.status === 'active').length;

  const loadBilling = useCallback(async () => {
    if (!isCustomerTeamView) return;
    setBillingFailed(false);
    try {
      const res = await techPackApiClient.getBillingSummary();
      setBilling(res.billing);
      setSelectedCycle(res.billing.billingCycle);
    } catch {
      setBillingFailed(true);
    }
  }, [isCustomerTeamView]);

  const loadTeam = useCallback(async () => {
    if (!isCustomerTeamView) return;
    setTeamFailed(false);
    try {
      const mRes = await techPackApiClient.listTeamMembers();
      setTeamMembers(mRes.members);
      if (actor.isOrgOwner) {
        const iRes = await techPackApiClient.listTeamInvitations();
        setTeamInvitations(iRes.invitations);
      } else {
        setTeamInvitations([]);
      }
    } catch {
      setTeamFailed(true);
    }
  }, [isCustomerTeamView, actor.isOrgOwner]);

  useEffect(() => {
    void loadTeam();
    void loadBilling();
  }, [loadTeam, loadBilling]);

  const handleStartCheckout = async (planTier: 'starter' | 'pro') => {
    setBillingBusy(true);
    setMessage(null);
    setPendingLocalCheckout(null);
    try {
      const res = await techPackApiClient.createBillingCheckout({ planTier, billingCycle: selectedCycle });
      if (res.mode === 'stripe') {
        window.location.assign(res.checkoutUrl);
        return;
      }
      setPendingLocalCheckout({
        sessionId: res.sessionId,
        planTier: res.planTier,
        billingCycle: res.billingCycle,
      });
      setMessage({
        tone: 'info',
        text: `Test checkout session ready for ${planTier === 'pro' ? 'Pro' : 'Starter'} (${selectedCycle}). Complete the test upgrade below to apply it.`,
      });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not start checkout right now. Please try again.',
      });
    } finally {
      setBillingBusy(false);
    }
  };

  const handleCompleteLocalCheckout = async () => {
    if (!pendingLocalCheckout || !billing) return;
    setBillingBusy(true);
    setMessage(null);
    try {
      await techPackApiClient.sendBillingWebhookEvent({
        id: `evt_local_${pendingLocalCheckout.sessionId}`,
        type: 'checkout.session.completed',
        data: {
          object: {
            id: pendingLocalCheckout.sessionId,
            client_reference_id: billing.organizationId,
            customer: `cus_local_${billing.organizationId}`,
            subscription: `sub_local_${pendingLocalCheckout.sessionId}`,
            metadata: {
              organizationId: billing.organizationId,
              planTier: pendingLocalCheckout.planTier,
              billingCycle: pendingLocalCheckout.billingCycle,
            },
          },
        },
      });
      const planLabel = pendingLocalCheckout.planTier === 'pro' ? 'Pro' : 'Starter';
      setPendingLocalCheckout(null);
      setSeatLimitPrompt(null);
      await loadBilling();
      if (onActorChanged) await onActorChanged();
      setMessage({
        tone: 'info',
        text: `Your workspace is now on the ${planLabel} plan.`,
      });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not finish the test upgrade. Please try again.',
      });
    } finally {
      setBillingBusy(false);
    }
  };

  const handleOpenPortal = async () => {
    setBillingBusy(true);
    setMessage(null);
    try {
      const res = await techPackApiClient.createBillingPortalSession();
      if (res.mode === 'stripe') {
        window.location.assign(res.portalUrl);
        return;
      }
      setMessage({
        tone: 'info',
        text: 'Stripe billing portal is available once Stripe keys are configured for this workspace.',
      });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not open the billing portal right now.',
      });
    } finally {
      setBillingBusy(false);
    }
  };

  const scrollToBilling = () => {
    billingSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleInviteTeammate = async (event: FormEvent) => {
    event.preventDefault();
    const email = inviteEmail.trim();
    if (!email.includes('@')) {
      setInviteEmailError('Enter a valid teammate email address.');
      setMessage(null);
      return;
    }
    setInviteEmailError(null);
    setInviteBusy(true);
    setMessage(null);
    setSeatLimitPrompt(null);
    setLatestInviteToken(null);
    setLatestInviteUrl(null);
    setCopiedInviteLink(false);
    try {
      const res = await techPackApiClient.createTeamInvitation(email, inviteBrandRole);
      setInviteEmail('');
      setLatestInviteToken(res.previewInvitationToken ?? null);
      setLatestInviteUrl(
        res.inviteUrl ??
          (res.previewInvitationToken && typeof window !== 'undefined'
            ? `${window.location.origin}/?invite=${encodeURIComponent(res.previewInvitationToken)}`
            : null),
      );
      setMessage({
        tone: 'info',
        text: `Invitation created for ${res.invitation.email} (${BRAND_ROLE_LABELS[inviteBrandRole]}).`,
      });
      await Promise.all([loadTeam(), loadBilling()]);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 409 && err.code === 'SEAT_LIMIT_EXCEEDED') {
        setSeatLimitPrompt(err.message);
      }
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not send that invitation.',
      });
    } finally {
      setInviteBusy(false);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!latestInviteUrl) return;
    try {
      await navigator.clipboard.writeText(latestInviteUrl);
      setCopiedInviteLink(true);
      setMessage({ tone: 'info', text: 'Invite link copied to clipboard.' });
    } catch {
      setMessage({ tone: 'error', text: 'Could not copy the invite link automatically. Copy it below.' });
    }
  };

  const handleRevokeInvite = async (invitationId: string) => {
    setInviteBusy(true);
    setMessage(null);
    try {
      await techPackApiClient.revokeTeamInvitation(invitationId);
      setSeatLimitPrompt(null);
      setMessage({ tone: 'info', text: 'Invitation revoked.' });
      await Promise.all([loadTeam(), loadBilling()]);
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not revoke that invitation.',
      });
    } finally {
      setInviteBusy(false);
    }
  };

  const handleChangeMemberRole = async (member: TeamMemberSummary, nextRole: 'editor' | 'viewer') => {
    if (member.brandRole === nextRole) return;
    setMemberActionBusyId(member.id);
    setMessage(null);
    try {
      await techPackApiClient.updateTeamMemberRole(member.id, nextRole);
      setMessage({
        tone: 'info',
        text: `${member.displayName} is now ${nextRole === 'viewer' ? 'a Viewer' : 'an Editor'}.`,
      });
      await loadTeam();
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not update that teammate’s role.',
      });
    } finally {
      setMemberActionBusyId(null);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!confirmRemoveMember) return;
    const target = confirmRemoveMember;
    setMemberActionBusyId(target.id);
    setMessage(null);
    try {
      await techPackApiClient.removeTeamMember(target.id);
      setConfirmRemoveMember(null);
      setSeatLimitPrompt(null);
      setMessage({
        tone: 'info',
        text: `${target.displayName} was removed and signed out of all active sessions.`,
      });
      await Promise.all([loadTeam(), loadBilling()]);
      requestAnimationFrame(() => {
        teamHeadingRef.current?.focus();
      });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not remove that teammate.',
      });
    } finally {
      setMemberActionBusyId(null);
    }
  };

  const handleConfirmTransferOwnership = async () => {
    if (!confirmTransferMember) return;
    const target = confirmTransferMember;
    setMemberActionBusyId(target.id);
    setMessage(null);
    try {
      await techPackApiClient.transferBrandOwnership(target.id);
      setConfirmTransferMember(null);
      setMessage({
        tone: 'info',
        text: `Ownership transferred to ${target.displayName}. Your role is now Editor.`,
      });
      if (onActorChanged) {
        await onActorChanged();
      } else {
        await loadTeam();
      }
      requestAnimationFrame(() => {
        teamHeadingRef.current?.focus();
      });
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'We could not transfer brand ownership.',
      });
    } finally {
      setMemberActionBusyId(null);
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
      setConfirmSignOutEverywhere(false);
      await onSignedOut();
    } catch {
      setMessage({ tone: 'error', text: ACCOUNT.tryAgain });
      setBusy(false);
      setConfirmSignOutEverywhere(false);
      await loadSessions();
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8 rounded-panel bg-bg p-4 font-display text-body text-text sm:p-8">
      <h1 className="text-display font-bold">{ACCOUNT.accountTitle}</h1>
      <StatusMessage
        message={message?.text ?? null}
        tone={message?.tone ?? 'info'}
        className="rounded-card bg-wash px-4 py-3"
      />

      <section aria-labelledby="account-who" className="flex flex-col gap-1 rounded-card bg-surface p-5">
        <h2 id="account-who" className="text-title font-bold break-words">
          {actor.displayName}
        </h2>
        {actor.email && <p className="break-all">{actor.email}</p>}
        <p className="text-muted">
          {actor.organizationName} ·{' '}
          {actor.role === 'customer' && actor.brandRole
            ? BRAND_ROLE_LABELS[actor.brandRole]
            : (ROLE_NAMES[actor.role] ?? actor.role)}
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
                      <span className="text-label text-muted">Signed in {when(session.createdAt)}</span>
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
              <Button variant="link" isDisabled={busy} onPress={() => setConfirmSignOutEverywhere(true)}>
                {ACCOUNT.signOutEverywhere}
              </Button>
              <p className="text-label text-muted">{ACCOUNT.signOutEverywhereHelp}</p>
            </div>
            <ConfirmDialog
              isOpen={confirmSignOutEverywhere}
              title="Sign out everywhere?"
              warningText="This signs you out on all other devices and this browser right away. You will need to sign in again."
              confirmLabel={ACCOUNT.signOutEverywhere}
              pendingLabel="Signing out..."
              cancelLabel="Cancel"
              isPending={busy}
              onConfirm={() => void signOutEverywhere()}
              onCancel={() => {
                if (!busy) setConfirmSignOutEverywhere(false);
              }}
            />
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
              ref={billingSectionRef}
              aria-labelledby="account-billing"
              data-testid="plan-billing-section"
              className="flex flex-col gap-5 rounded-card bg-surface p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="account-billing" className="text-title font-bold">
                  {ACCOUNT.billingTitle}
                </h2>
                {billing && (
                  <span data-testid="billing-status-chip">
                    <StatusChip
                      tone={billing.isReadOnly || billing.subscriptionStatus === 'past_due' ? 'warning' : 'done'}
                    >
                      {billing.subscriptionStatus === 'trialing'
                        ? `14-day free trial · ${billing.trialDaysRemaining ?? 0} ${(billing.trialDaysRemaining ?? 0) === 1 ? 'day' : 'days'} left`
                        : billing.subscriptionStatus === 'expired'
                          ? 'Trial ended · Read-only'
                          : billing.subscriptionStatus === 'canceled'
                            ? 'Cancelled · Read-only'
                            : billing.subscriptionStatus === 'past_due'
                              ? 'Payment past due'
                              : billing.planTier === 'starter'
                                ? `Starter · ${billing.billingCycle === 'annual' ? 'Annual' : 'Monthly'}`
                                : billing.planTier === 'pro'
                                  ? `Pro · ${billing.billingCycle === 'annual' ? 'Annual' : 'Monthly'}`
                                  : 'Active plan'}
                    </StatusChip>
                  </span>
                )}
              </div>

              {billingFailed ? (
                <div className="flex flex-col items-start gap-3" data-testid="billing-load-error">
                  <p role="alert">{ACCOUNT.billingFailed}</p>
                  <Button onPress={() => void loadBilling()}>Try again</Button>
                </div>
              ) : billing ? (
                <>
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-semibold tabular-nums" data-testid="billing-seat-usage">
                        {`${billing.usedSeatCount} of ${billing.seatLimit} seats used`}
                      </span>
                      <span className="text-label text-muted">
                        {billing.isReadOnly
                          ? 'Upgrade to resume editing tech packs.'
                          : billing.usedSeatCount >= billing.seatLimit
                            ? 'Seat cap reached. Upgrade before inviting more teammates.'
                            : billing.planTier === 'trial'
                              ? 'Upgrade before inviting more teammates.'
                              : `${billing.activeSeatCount} active${billing.pendingInvitationCount > 0 ? `, ${billing.pendingInvitationCount} pending` : ''}`}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-wash" aria-hidden="true">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{
                          width: `${Math.min(100, Math.round((billing.usedSeatCount / Math.max(1, billing.seatLimit)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>

                  {billing.canManageBilling ? (
                    <>
                      <fieldset className="inline-flex self-start gap-1 rounded-button bg-wash p-1">
                        <legend className="sr-only">Billing cycle</legend>
                        <button
                          type="button"
                          aria-pressed={selectedCycle === 'monthly'}
                          data-testid="billing-cycle-monthly"
                          onClick={() => setSelectedCycle('monthly')}
                          className={`min-h-11 rounded-chip px-4 text-label font-semibold transition-colors ${
                            selectedCycle === 'monthly' ? 'bg-raised text-text' : 'text-muted hover:text-text'
                          }`}
                        >
                          Monthly
                        </button>
                        <button
                          type="button"
                          aria-pressed={selectedCycle === 'annual'}
                          data-testid="billing-cycle-annual"
                          onClick={() => setSelectedCycle('annual')}
                          className={`min-h-11 rounded-chip px-4 text-label font-semibold transition-colors ${
                            selectedCycle === 'annual' ? 'bg-raised text-text' : 'text-muted hover:text-text'
                          }`}
                        >
                          Annual (save 15%)
                        </button>
                      </fieldset>

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        {billing.plans.map((plan) => {
                          const isPro = plan.tier === 'pro';
                          const isCurrent =
                            billing.planTier === plan.tier &&
                            billing.subscriptionStatus === 'active' &&
                            billing.billingCycle === selectedCycle;
                          const price = selectedCycle === 'annual' ? plan.annualPriceUsd : plan.monthlyPriceUsd;
                          return (
                            <div
                              key={plan.tier}
                              data-testid={`plan-card-${plan.tier}`}
                              className={`flex flex-col justify-between gap-5 rounded-card bg-raised p-5 ${
                                isPro ? 'ring-2 ring-accent' : 'ring-1 ring-line'
                              }`}
                            >
                              <div className="flex flex-col gap-3">
                                <div className="flex flex-col gap-1">
                                  <h3 className="text-body font-semibold">{plan.name}</h3>
                                  <p className="flex items-baseline gap-1.5">
                                    <span className="text-title font-bold tabular-nums">{`$${price}`}</span>
                                    <span className="text-label text-muted">/ seat / month</span>
                                  </p>
                                </div>
                                <ul className="flex flex-col gap-2 border-t border-line pt-3 text-label">
                                  {plan.features.map((feature) => (
                                    <li key={feature} className="flex items-center gap-2">
                                      <Check aria-hidden className="size-4 shrink-0 text-accent" strokeWidth={2.5} />
                                      <span>{feature}</span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                              <Button
                                variant={isPro ? 'primary' : 'secondary'}
                                isDisabled={billingBusy || isCurrent}
                                data-testid={`btn-select-plan-${plan.tier}`}
                                onPress={() => void handleStartCheckout(plan.tier)}
                                className="w-full"
                              >
                                {isCurrent ? 'Current plan' : isPro ? 'Upgrade to Pro' : 'Choose Starter'}
                              </Button>
                            </div>
                          );
                        })}
                      </div>

                      {pendingLocalCheckout && (
                        <div
                          data-testid="local-checkout-confirm"
                          className="flex flex-wrap items-center justify-between gap-3 rounded-button bg-wash p-4 text-label"
                        >
                          <span>
                            Test checkout ready for{' '}
                            <span className="font-semibold">
                              {pendingLocalCheckout.planTier === 'pro' ? 'Pro' : 'Starter'} (
                              {pendingLocalCheckout.billingCycle})
                            </span>
                            .
                          </span>
                          <Button
                            size="small"
                            variant="secondary"
                            isDisabled={billingBusy}
                            data-testid="btn-complete-local-checkout"
                            onPress={() => void handleCompleteLocalCheckout()}
                          >
                            Complete test upgrade
                          </Button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                        <Button
                          variant="link"
                          isDisabled={billingBusy}
                          data-testid="btn-manage-billing"
                          onPress={() => void handleOpenPortal()}
                        >
                          {ACCOUNT.manageBilling}
                        </Button>
                        <span className="text-label text-muted">{ACCOUNT.poweredByStripe}</span>
                      </div>
                    </>
                  ) : (
                    <p className="text-label text-muted">{ACCOUNT.billingOwnerOnly}</p>
                  )}
                </>
              ) : null}
            </section>
          )}

          {isCustomerTeamView && (
            <section
              aria-labelledby="account-team"
              data-testid="brand-team-section"
              className="flex flex-col gap-4 rounded-card bg-surface p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <h2
                    id="account-team"
                    ref={teamHeadingRef}
                    tabIndex={-1}
                    className="text-body font-semibold outline-hidden"
                  >
                    Your team ({actor.organizationName})
                  </h2>
                  <p className="text-label text-muted">
                    Everyone in your brand workspace shares access to your team’s tech packs according to their role.
                  </p>
                </div>
                {!teamFailed && (billing || teamMembers.length > 0) && (
                  <span data-testid="active-seat-count">
                    <StatusChip tone="todo">
                      {billing
                        ? `${activeSeatCount} ${activeSeatCount === 1 ? 'active seat' : 'active seats'} (${billing.usedSeatCount} of ${billing.seatLimit} used)`
                        : `${activeSeatCount} ${activeSeatCount === 1 ? 'active seat' : 'active seats'}`}
                    </StatusChip>
                  </span>
                )}
              </div>

              {teamFailed ? (
                <div className="flex flex-col items-start gap-3" data-testid="team-load-error">
                  <p role="alert">{ACCOUNT.teamFailed}</p>
                  <Button data-testid="btn-retry-team-load" onPress={() => void loadTeam()}>
                    Try again
                  </Button>
                </div>
              ) : (
                <>
                  {teamMembers.length > 0 && (
                    <ul aria-label="Team members" className="flex flex-col gap-3">
                      {teamMembers.map((member) => {
                        const isSelf = member.id === actor.userId;
                        const isRowBusy = memberActionBusyId === member.id;
                        const canManageMember =
                          Boolean(actor.isOrgOwner) && !isSelf && !member.isOrgOwner && member.status === 'active';

                        return (
                          <li
                            key={member.id}
                            data-testid={`team-member-row-${member.id}`}
                            className="flex flex-col gap-3 rounded-button bg-raised px-4 py-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 flex-col">
                                <span className="font-semibold text-text break-words">{member.displayName}</span>
                                <span className="text-label text-muted break-all">{member.email}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <StatusChip tone={member.isOrgOwner ? 'done' : 'todo'}>
                                  {BRAND_ROLE_LABELS[member.brandRole] ?? 'Editor'}
                                </StatusChip>
                                {member.status === 'suspended' && <StatusChip tone="warning">Suspended</StatusChip>}
                                {isSelf && <StatusChip tone="todo">You</StatusChip>}
                              </div>
                            </div>

                            {canManageMember && (
                              <div className="flex flex-wrap items-end gap-2">
                                <div className="min-w-36">
                                  <Select
                                    label={`Role for ${member.displayName}`}
                                    value={member.brandRole === 'viewer' ? 'viewer' : 'editor'}
                                    isDisabled={isRowBusy}
                                    onChange={(next) => {
                                      if (next === 'editor' || next === 'viewer') {
                                        void handleChangeMemberRole(member, next);
                                      }
                                    }}
                                  >
                                    <SelectItem id="editor">Editor</SelectItem>
                                    <SelectItem id="viewer">Viewer</SelectItem>
                                  </Select>
                                </div>
                                <Button
                                  size="small"
                                  variant="secondary"
                                  isDisabled={isRowBusy}
                                  data-testid={`btn-transfer-ownership-${member.id}`}
                                  aria-label={`Transfer ownership to ${member.displayName}`}
                                  onPress={() => setConfirmTransferMember(member)}
                                >
                                  Transfer ownership
                                </Button>
                                <Button
                                  size="small"
                                  variant="quiet"
                                  isDisabled={isRowBusy}
                                  data-testid={`btn-remove-member-${member.id}`}
                                  aria-label={`Remove ${member.displayName}`}
                                  onPress={() => setConfirmRemoveMember(member)}
                                >
                                  Remove
                                </Button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {actor.isOrgOwner && (
                    <div className="flex flex-col gap-4 border-t border-line pt-4">
                      <Form
                        validationBehavior="aria"
                        onSubmit={(event) => void handleInviteTeammate(event)}
                        className="flex flex-wrap items-start gap-3"
                      >
                        <div className="min-w-52 flex-1">
                          <TextField
                            label="Invite a teammate by email"
                            type="email"
                            value={inviteEmail}
                            onChange={(value) => {
                              setInviteEmail(value);
                              if (inviteEmailError) setInviteEmailError(null);
                            }}
                            isInvalid={Boolean(inviteEmailError)}
                            errorMessage={inviteEmailError}
                            placeholder="colleague@yourbrand.com"
                            inputTestId="brand-invite-email-input"
                          />
                        </div>
                        <div className="flex flex-wrap items-end gap-3">
                          <div className="min-w-36">
                            <Select
                              label="Role"
                              value={inviteBrandRole}
                              isDisabled={inviteBusy}
                              onChange={(next) => {
                                if (next === 'editor' || next === 'viewer') {
                                  setInviteBrandRole(next);
                                }
                              }}
                            >
                              <SelectItem id="editor">Editor</SelectItem>
                              <SelectItem id="viewer">Viewer</SelectItem>
                            </Select>
                          </div>
                          <Button type="submit" isDisabled={inviteBusy} data-testid="btn-send-brand-team-invite">
                            {inviteBusy ? 'Sending…' : 'Send invite'}
                          </Button>
                        </div>
                      </Form>

                      {seatLimitPrompt && (
                        <div
                          role="alert"
                          data-testid="seat-limit-upgrade-prompt"
                          className="flex flex-wrap items-center justify-between gap-3 rounded-button bg-wash p-4 text-label text-text"
                        >
                          <span>{seatLimitPrompt}</span>
                          <Button
                            size="small"
                            variant="secondary"
                            data-testid="btn-seat-limit-upgrade"
                            onPress={scrollToBilling}
                          >
                            Upgrade plan
                          </Button>
                        </div>
                      )}

                      {(latestInviteUrl || latestInviteToken) && (
                        <div className="flex flex-col gap-3 rounded-button bg-wash p-4 text-label text-text">
                          {latestInviteUrl && (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="font-semibold">Shareable invite link ready</p>
                              <Button
                                size="small"
                                variant="secondary"
                                data-testid="btn-copy-invite-link"
                                onPress={() => void handleCopyInviteLink()}
                              >
                                {copiedInviteLink ? 'Copied invite link' : 'Copy invite link'}
                              </Button>
                            </div>
                          )}
                          {latestInviteUrl && (
                            <code data-testid="latest-invite-url" className="block break-all font-mono text-label">
                              {latestInviteUrl}
                            </code>
                          )}
                          {latestInviteToken && (
                            <div>
                              <p className="font-semibold">One-time invite code (local preview):</p>
                              <code className="mt-1 block break-all font-mono text-label">{latestInviteToken}</code>
                            </div>
                          )}
                        </div>
                      )}

                      {teamInvitations.length > 0 && (
                        <ul aria-label="Team invitations" className="flex flex-col gap-2">
                          {teamInvitations.map((inv) => (
                            <li
                              key={inv.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-button bg-raised px-3 py-2 text-label"
                            >
                              <div className="flex min-w-0 flex-col">
                                <span className="font-medium text-text break-all">{inv.email}</span>
                                <span className="text-muted capitalize">
                                  {inv.status}
                                  {inv.brandRole ? ` · ${BRAND_ROLE_LABELS[inv.brandRole]}` : ''}
                                </span>
                              </div>
                              {inv.status === 'pending' && (
                                <Button
                                  size="small"
                                  variant="quiet"
                                  isDisabled={inviteBusy}
                                  aria-label={`Revoke invitation for ${inv.email}`}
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
                </>
              )}

              <Dialog
                title="Remove teammate?"
                isOpen={confirmRemoveMember !== null}
                onOpenChange={(open) => {
                  if (!open) setConfirmRemoveMember(null);
                }}
                isDismissable
              >
                {(close) => (
                  <div className="flex flex-col gap-4">
                    <p>
                      Remove <span className="font-semibold">{confirmRemoveMember?.displayName}</span> (
                      {confirmRemoveMember?.email}) from {actor.organizationName}? Their account will be suspended and
                      all active sessions will be signed out immediately.
                    </p>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="quiet" onPress={close}>
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        isDisabled={memberActionBusyId !== null}
                        data-testid="btn-confirm-remove-member"
                        onPress={() => void handleConfirmRemoveMember()}
                      >
                        Remove teammate
                      </Button>
                    </div>
                  </div>
                )}
              </Dialog>

              <Dialog
                title="Transfer brand ownership?"
                isOpen={confirmTransferMember !== null}
                onOpenChange={(open) => {
                  if (!open) setConfirmTransferMember(null);
                }}
                isDismissable
              >
                {(close) => (
                  <div className="flex flex-col gap-4">
                    <p>
                      Make <span className="font-semibold">{confirmTransferMember?.displayName}</span> (
                      {confirmTransferMember?.email}) the new brand owner of {actor.organizationName}? Your role will
                      change to Editor, and only the new owner will be able to invite or manage teammates.
                    </p>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button variant="quiet" onPress={close}>
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        isDisabled={memberActionBusyId !== null}
                        data-testid="btn-confirm-transfer-ownership"
                        onPress={() => void handleConfirmTransferOwnership()}
                      >
                        Transfer ownership
                      </Button>
                    </div>
                  </div>
                )}
              </Dialog>
            </section>
          )}
        </>
      )}

      <section aria-labelledby="account-care-symbols" className="flex flex-col gap-3 rounded-card bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="account-care-symbols" className="text-body font-semibold">
              Care symbols
            </h2>
            <p className="text-label text-muted">
              Choose the care symbol set shown on your tech packs, label sheets and factory PDFs.
            </p>
          </div>
          <Button size="small" onPress={() => setCarePackOpen(true)}>
            {careSymbolPack ? 'Manage ISO 3758 pack' : 'Use licensed ISO 3758 pack'}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-label">
          <span className="inline-flex items-center rounded-full border border-line bg-raised px-2.5 py-1 font-mono text-label text-muted">
            {careSymbolPack?.activeSource === 'licensed_iso3758' && careSymbolPack.licenseConfirmed
              ? `${CARE_SYMBOL_SOURCE_BADGES.licensed_iso3758} · ${careSymbolPack.packName}`
              : CARE_SYMBOL_SOURCE_BADGES.neutral_astm}
          </span>
        </div>
        <p className="text-label text-muted">{CARE_SYMBOL_LEGAL_NOTICE}</p>
      </section>

      <LicensedCarePackSheet
        isOpen={carePackOpen}
        pack={careSymbolPack}
        canManage={canManageCarePack}
        onPackChange={setCareSymbolPack}
        onClose={() => setCarePackOpen(false)}
      />

      <section aria-labelledby="account-appearance" className="flex flex-col gap-3 rounded-card bg-surface p-5">
        <h2 id="account-appearance" className="text-body font-semibold">
          {THEME.heading}
        </h2>
        <p className="text-label text-muted">{THEME.help}</p>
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
