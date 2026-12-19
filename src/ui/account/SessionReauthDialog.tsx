import { useEffect, useState, type FormEvent } from 'react';
import { techPackApiClient } from '../../services/apiClient';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { TextField } from '../components/TextField';

export type SessionReauthDialogProps = {
  isOpen: boolean;
  defaultEmail?: string;
  onDismiss(): void;
  onSignedIn(): void;
};

/**
 * Shown if the user's 24-hour session expires mid-edit: signs them back in
 * in place so their open tech pack draft stays intact and immediately saves.
 */
export function SessionReauthDialog({
  isOpen,
  defaultEmail = '',
  onDismiss,
  onSignedIn,
}: SessionReauthDialogProps) {
  const [email, setEmail] = useState(defaultEmail);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setEmail(prev => prev || defaultEmail);
      setError(null);
    }
  }, [isOpen, defaultEmail]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const resolvedEmail = email.trim();
    if (!resolvedEmail || !password) {
      setError('Enter your email and password to continue.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await techPackApiClient.loginWithPassword({ email: resolvedEmail, password });
      setPassword('');
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed. Check your password and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Your session expired — sign in to save your work"
      isOpen={isOpen}
      isDismissable
      onOpenChange={open => {
        if (!open) onDismiss();
      }}
    >
      {close => (
        <form onSubmit={e => void submit(e)} className="flex flex-col gap-5">
          <p className="text-[15px] text-muted">
            Your unsaved edits are still safely held on this page. Sign in again to resume saving.
          </p>
          <TextField
            label="Email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={setEmail}
          />
          <TextField
            label="Password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
          />
          {error && (
            <p role="alert" className="text-[15px] text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-3">
            <Button
              variant="quiet"
              onPress={() => {
                onDismiss();
                close();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" isDisabled={busy}>
              {busy ? 'Signing in…' : 'Sign in and resume'}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
