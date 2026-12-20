import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Form } from 'react-aria-components';
import type { BrandRole, WorkspaceRole } from '../../domain/schemas';
import { ApiRequestError, techPackApiClient } from '../../services/apiClient';
import { Button } from '../components/Button';
import { StatusMessage } from '../components/StatusMessage';
import { TextField } from '../components/TextField';
import { ACCOUNT } from '../copy/terms';
import { getSupportUrl, isExternalSupportUrl } from '../shell/supportLink';

export type EmailDeliveryMode = 'email' | 'development_outbox' | 'unavailable';
type Mode = 'sign_in' | 'sign_up' | 'reset' | 'invite' | 'first_admin';
type Message = { tone: 'error' | 'info'; text: string } | null;

export type SignInPageProps = {
  emailDeliveryMode: EmailDeliveryMode;
  bootstrapStatus: { isBootstrapped: boolean; bootstrapTokenConfigured: boolean };
  selfServeSignupEnabled?: boolean;
  /** Called after any change of who is signed in; the app asks the server again. */
  onAuthChanged(): Promise<void>;
  /** A message from elsewhere, such as "Your password was changed." */
  notice?: string | null;
};

const roleWords = (role: WorkspaceRole, brandRole?: BrandRole) => {
  if (role === 'customer') {
    if (brandRole === 'viewer') return 'a viewer';
    if (brandRole === 'editor') return 'an editor';
    if (brandRole === 'owner') return 'a brand owner';
    return 'a customer';
  }
  if (role === 'staff') return 'RUN APPAREL staff';
  if (role === 'factory') return 'a factory partner';
  return 'an administrator';
};

function readInviteTokenFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const token = new URLSearchParams(window.location.search).get('invite')?.trim();
  return token || null;
}

/** The page for someone who is not signed in (Plan 2, Task 8): one short form at a time, reached by links. */
export function SignInPage({
  emailDeliveryMode,
  bootstrapStatus,
  selfServeSignupEnabled = true,
  onAuthChanged,
  notice,
}: SignInPageProps) {
  const [initialInviteToken] = useState<string | null>(() => readInviteTokenFromLocation());
  const [mode, setMode] = useState<Mode>(() => (initialInviteToken ? 'invite' : 'sign_in'));
  const [message, setMessage] = useState<Message>(notice ? { tone: 'info', text: notice } : null);
  const [email, setEmail] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  useEffect(() => {
    if (!initialInviteToken || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (!params.has('invite')) return;
    params.delete('invite');
    const remaining = params.toString();
    const cleanedUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', cleanedUrl);
  }, [initialInviteToken]);

  useEffect(() => {
    if (notice) setMessage({ tone: 'info', text: notice });
  }, [notice]);

  // A new form moves focus to its heading, so a screen reader says where you are.
  useEffect(() => {
    void mode;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus();
  }, [mode]);

  const go = (next: Mode, keep: Message = null) => {
    setMessage(keep);
    setMode(next);
  };
  const canSetUp = !bootstrapStatus.isBootstrapped && bootstrapStatus.bootstrapTokenConfigured;
  const title = {
    sign_in: ACCOUNT.signInTitle,
    sign_up: ACCOUNT.signUpTitle,
    reset: ACCOUNT.resetTitle,
    invite: ACCOUNT.inviteTitle,
    first_admin: ACCOUNT.firstAdminTitle,
  }[mode];

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-6 rounded-panel bg-surface p-6 font-display text-body text-text sm:p-8">
      <div className="flex flex-col gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-display font-bold outline-hidden">
          {title}
        </h1>
        {mode === 'sign_in' && <p className="text-muted">{ACCOUNT.signInIntro}</p>}
        {mode === 'sign_up' && <p className="text-muted">{ACCOUNT.signUpIntro}</p>}
      </div>
      <StatusMessage
        message={message?.text ?? null}
        tone={message?.tone ?? 'info'}
        className="rounded-card bg-wash px-4 py-3"
      />

      {mode === 'sign_in' && (
        <SignInForm
          email={email}
          onEmail={setEmail}
          onError={(text) => setMessage({ tone: 'error', text })}
          onSignedIn={onAuthChanged}
        />
      )}
      {mode === 'sign_up' && (
        <SignUpForm email={email} onEmail={setEmail} onMessage={setMessage} onSignedUp={onAuthChanged} />
      )}
      {mode === 'reset' && (
        <ResetForm
          email={email}
          onEmail={setEmail}
          emailDeliveryMode={emailDeliveryMode}
          onMessage={setMessage}
          // Nobody is signed in here, so there is nothing to ask the server again;
          // doing so reloaded this page and lost the message (found 4 Dec 2026).
          onDone={async () => go('sign_in', { tone: 'info', text: ACCOUNT.passwordChanged })}
        />
      )}
      {mode === 'invite' && (
        <InviteForm initialCode={initialInviteToken ?? undefined} onMessage={setMessage} onJoined={onAuthChanged} />
      )}
      {mode === 'first_admin' && <FirstAdminForm onMessage={setMessage} onReady={onAuthChanged} />}

      <nav aria-label="Other ways in" className="flex flex-col items-start gap-1">
        {mode === 'sign_in' ? (
          <>
            {selfServeSignupEnabled && <LinkButton onPress={() => go('sign_up')}>{ACCOUNT.startFreeTrial}</LinkButton>}
            <LinkButton onPress={() => go('reset')}>{ACCOUNT.forgot}</LinkButton>
            <LinkButton onPress={() => go('invite')}>{ACCOUNT.haveInvite}</LinkButton>
            {canSetUp && <LinkButton onPress={() => go('first_admin')}>{ACCOUNT.setUpAdmin}</LinkButton>}
          </>
        ) : (
          <LinkButton onPress={() => go('sign_in')}>{ACCOUNT.backToSignIn}</LinkButton>
        )}
      </nav>
    </div>
  );
}

function LinkButton({ onPress, children }: { onPress(): void; children: ReactNode }) {
  return (
    <Button variant="link" onPress={onPress}>
      {children}
    </Button>
  );
}

function SignInForm({
  email,
  onEmail,
  onError,
  onSignedIn,
}: {
  email: string;
  onEmail(value: string): void;
  onError(text: string): void;
  onSignedIn(): Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await techPackApiClient.loginWithPassword({ email: email.trim(), password });
      setPassword('');
      await onSignedIn();
    } catch (failure) {
      // The same words whether the email is known or not.
      onError(
        failure instanceof ApiRequestError && failure.status === 401 ? ACCOUNT.wrongPassword : ACCOUNT.signInFailed,
      );
      setBusy(false);
    }
  };
  return (
    <Form onSubmit={submit} className="flex flex-col gap-5">
      <TextField label="Email" type="email" autoComplete="username" isRequired value={email} onChange={onEmail} />
      <TextField
        label="Password"
        type="password"
        autoComplete="current-password"
        isRequired
        value={password}
        onChange={setPassword}
      />
      <Button type="submit" variant="primary" isDisabled={busy} className="self-start">
        {busy ? ACCOUNT.signingIn : 'Sign in'}
      </Button>
    </Form>
  );
}

function SignUpForm({
  email,
  onEmail,
  onMessage,
  onSignedUp,
}: {
  email: string;
  onEmail(value: string): void;
  onMessage(message: Message): void;
  onSignedUp(): Promise<void>;
}) {
  const [brandName, setBrandName] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onMessage(null);
    try {
      await techPackApiClient.signupSelfServeTrial({
        organizationName: brandName.trim(),
        displayName: fullName.trim(),
        email: email.trim(),
        password,
      });
      setPassword('');
      await onSignedUp();
    } catch (failure) {
      onMessage({
        tone: 'error',
        text: failure instanceof ApiRequestError && failure.status < 500 ? failure.message : ACCOUNT.signUpFailed,
      });
      setBusy(false);
    }
  };

  return (
    <Form onSubmit={submit} className="flex flex-col gap-5">
      <TextField
        label="Brand name"
        autoComplete="organization"
        isRequired
        minLength={2}
        maxLength={80}
        value={brandName}
        onChange={setBrandName}
      />
      <TextField
        label="Full name"
        autoComplete="name"
        isRequired
        minLength={2}
        maxLength={80}
        value={fullName}
        onChange={setFullName}
      />
      <TextField label="Email" type="email" autoComplete="username" isRequired value={email} onChange={onEmail} />
      <TextField
        label="Choose a password"
        type="password"
        autoComplete="new-password"
        isRequired
        minLength={10}
        maxLength={128}
        description={ACCOUNT.passwordRule}
        value={password}
        onChange={setPassword}
      />
      <Button type="submit" variant="primary" isDisabled={busy} className="self-start">
        {busy ? ACCOUNT.creatingWorkspace : ACCOUNT.startFreeTrial}
      </Button>
    </Form>
  );
}

/** Ask for a code, then set a new password with it. Also used by "Change password" on the account page. */
export function ResetForm({
  email,
  onEmail,
  emailDeliveryMode,
  onMessage,
  onDone,
  lockedEmail,
}: {
  email: string;
  onEmail?: (value: string) => void;
  emailDeliveryMode: EmailDeliveryMode;
  onMessage(message: Message): void;
  onDone(): Promise<void>;
  /** On the account page the email is the person's own and is not typed. */
  lockedEmail?: boolean;
}) {
  const [codeShown, setCodeShown] = useState(false);
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);

  if (emailDeliveryMode === 'unavailable') {
    const supportUrl = getSupportUrl();
    const external = isExternalSupportUrl(supportUrl);
    return (
      <div className="space-y-3">
        <p>{ACCOUNT.resetNeedsEmail}</p>
        <a
          href={supportUrl}
          target={external ? '_blank' : undefined}
          rel={external ? 'noopener noreferrer' : undefined}
          className="inline-flex min-h-11 items-center font-semibold text-text underline underline-offset-4 decoration-line-control hover:decoration-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          Contact support
        </a>
      </div>
    );
  }

  const sendCode = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onMessage(null);
    try {
      const sent = await techPackApiClient.requestPasswordRecovery(email.trim());
      if (sent.previewRecoveryToken) setCode(sent.previewRecoveryToken);
      setCodeShown(true);
      onMessage({ tone: 'info', text: sent.previewRecoveryToken ? ACCOUNT.testCodeFilled : ACCOUNT.codeSent });
    } catch {
      onMessage({ tone: 'error', text: ACCOUNT.codeFailed });
    } finally {
      setBusy(false);
    }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onMessage(null);
    try {
      await techPackApiClient.resetPasswordWithToken({ token: code.trim(), newPassword });
      setNewPassword('');
      await onDone();
    } catch (failure) {
      onMessage({
        tone: 'error',
        text: failure instanceof ApiRequestError && failure.status < 500 ? ACCOUNT.resetFailed : ACCOUNT.tryAgain,
      });
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Form onSubmit={sendCode} className="flex flex-col gap-5">
        {lockedEmail ? (
          <p>
            {ACCOUNT.codeGoesTo} <span className="font-semibold break-all">{email}</span>.
          </p>
        ) : (
          <TextField
            label="Email"
            type="email"
            autoComplete="username"
            isRequired
            value={email}
            onChange={(value) => onEmail?.(value)}
          />
        )}
        <Button type="submit" variant={codeShown ? 'secondary' : 'primary'} isDisabled={busy} className="self-start">
          {codeShown ? ACCOUNT.sendAgain : ACCOUNT.sendCode}
        </Button>
      </Form>
      {codeShown ? (
        <Form onSubmit={save} className="flex flex-col gap-5">
          <TextField label="Reset code" autoComplete="one-time-code" isRequired value={code} onChange={setCode} />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            isRequired
            minLength={10}
            maxLength={128}
            description={ACCOUNT.passwordRule}
            value={newPassword}
            onChange={setNewPassword}
          />
          <Button type="submit" variant="primary" isDisabled={busy} className="self-start">
            {ACCOUNT.saveNewPassword}
          </Button>
        </Form>
      ) : (
        <div>
          <LinkButton onPress={() => setCodeShown(true)}>{ACCOUNT.haveCode}</LinkButton>
        </div>
      )}
    </div>
  );
}

function InviteForm({
  initialCode,
  onMessage,
  onJoined,
}: {
  initialCode?: string;
  onMessage(message: Message): void;
  onJoined(): Promise<void>;
}) {
  const [code, setCode] = useState(initialCode ?? '');
  const [invite, setInvite] = useState<{
    email: string;
    role: WorkspaceRole;
    brandRole?: BrandRole;
    organizationName: string;
    status: string;
  } | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const autoCheckedRef = useRef(false);
  const ready = invite?.status === 'pending';

  const checkToken = useCallback(
    async (rawCode: string) => {
      const trimmed = rawCode.trim();
      if (!trimmed) return;
      setBusy(true);
      setInvite(null);
      onMessage(null);
      try {
        const { invitation } = await techPackApiClient.inspectInvitation(trimmed);
        setInvite(invitation);
        if (invitation.status !== 'pending') {
          onMessage({ tone: 'error', text: ACCOUNT.inviteNotUsable(invitation.status) });
        }
      } catch {
        onMessage({ tone: 'error', text: ACCOUNT.inviteCodeFailed });
      } finally {
        setBusy(false);
      }
    },
    [onMessage],
  );

  useEffect(() => {
    if (!initialCode || autoCheckedRef.current) return;
    autoCheckedRef.current = true;
    void checkToken(initialCode);
  }, [initialCode, checkToken]);

  const check = async (event: FormEvent) => {
    event.preventDefault();
    await checkToken(code);
  };
  const join = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    onMessage(null);
    try {
      await techPackApiClient.acceptInvitation({ token: code.trim(), displayName: name.trim(), password });
      setPassword('');
      await onJoined();
    } catch (failure) {
      onMessage({ tone: 'error', text: failure instanceof Error ? failure.message : ACCOUNT.tryAgain });
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Form onSubmit={check} className="flex flex-col gap-5">
        <TextField
          label="Invitation code"
          autoComplete="off"
          isRequired
          description={ACCOUNT.inviteCodeHelp}
          value={code}
          onChange={(value) => {
            setCode(value);
            setInvite(null);
          }}
        />
        <Button
          type="submit"
          variant={ready ? 'secondary' : 'primary'}
          isDisabled={busy || !code.trim()}
          className="self-start"
        >
          {ACCOUNT.checkCode}
        </Button>
      </Form>
      {ready && invite && (
        <Form onSubmit={join} className="flex flex-col gap-5">
          <p className="break-words">
            Join <span className="font-semibold">{invite.organizationName}</span> as{' '}
            {roleWords(invite.role, invite.brandRole)}, with {invite.email}.
          </p>
          <TextField label="Full name" autoComplete="name" isRequired value={name} onChange={setName} />
          <TextField
            label="Choose a password"
            type="password"
            autoComplete="new-password"
            isRequired
            minLength={10}
            maxLength={128}
            description={ACCOUNT.passwordRule}
            value={password}
            onChange={setPassword}
          />
          <Button type="submit" variant="primary" isDisabled={busy} className="self-start">
            {busy ? ACCOUNT.joining : 'Join'}
          </Button>
        </Form>
      )}
    </div>
  );
}

function FirstAdminForm({ onMessage, onReady }: { onMessage(message: Message): void; onReady(): Promise<void> }) {
  const [setupCode, setSetupCode] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    onMessage(null);
    try {
      await techPackApiClient.bootstrapFirstAdmin({
        bootstrapSecret: setupCode,
        email: email.trim(),
        displayName: name.trim(),
        password,
      });
      setSetupCode('');
      setPassword('');
      await onReady();
    } catch (failure) {
      onMessage({ tone: 'error', text: failure instanceof Error ? failure.message : ACCOUNT.tryAgain });
      setBusy(false);
    }
  };
  return (
    <Form onSubmit={submit} className="flex flex-col gap-5">
      <TextField
        label="One-time setup code"
        type="password"
        autoComplete="one-time-code"
        isRequired
        description={ACCOUNT.setupCodeHelp}
        value={setupCode}
        onChange={setSetupCode}
      />
      <TextField label="Email" type="email" autoComplete="username" isRequired value={email} onChange={setEmail} />
      <TextField label="Full name" autoComplete="name" isRequired value={name} onChange={setName} />
      <TextField
        label="Choose a password"
        type="password"
        autoComplete="new-password"
        isRequired
        minLength={10}
        maxLength={128}
        description={ACCOUNT.passwordRule}
        value={password}
        onChange={setPassword}
      />
      <Button type="submit" variant="primary" isDisabled={busy} className="self-start">
        {busy ? ACCOUNT.settingUp : 'Create administrator account'}
      </Button>
    </Form>
  );
}
