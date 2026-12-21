import React from 'react';
import { copyTextToClipboard, getSupportEmail, getSupportUrl, isExternalSupportUrl } from '../shell/supportLink';
import { Button } from './Button';

type AppErrorBoundaryScope = 'root' | 'view' | 'dialog' | 'tool';

export interface AppErrorBoundaryProps {
  scope?: AppErrorBoundaryScope;
  label?: string;
  resetKeys?: readonly unknown[];
  onReset?: () => void;
  onDismiss?: () => void;
  onReload?: () => void;
  onOpenHelp?: () => void;
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
  resetCount: number;
  copyState: 'idle' | 'copied' | 'fallback';
}

const CHUNK_ERROR_PATTERNS = [
  /ChunkLoadError/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /error loading dynamically imported module/i,
  /Loading (?:CSS )?chunk [\w-]+ failed/i,
  /Unable to preload CSS/i,
];

/**
 * Detects stale-deployment or network dynamic-import failures across browsers
 * and bundlers so the recovery card can offer a full studio reload.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  return CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(name) || pattern.test(message));
}

export function haveResetKeysChanged(prevKeys?: readonly unknown[], nextKeys?: readonly unknown[]): boolean {
  if (prevKeys === nextKeys) return false;
  if (!prevKeys || !nextKeys) return Boolean(prevKeys?.length || nextKeys?.length);
  if (prevKeys.length !== nextKeys.length) return true;
  for (let index = 0; index < prevKeys.length; index += 1) {
    if (!Object.is(prevKeys[index], nextKeys[index])) return true;
  }
  return false;
}

function describeBoundaryCopy(
  scope: AppErrorBoundaryScope,
  label: string | undefined,
  chunkError: boolean,
): {
  heading: string;
  body: string;
} {
  if (scope === 'root') {
    return {
      heading: 'The studio ran into a problem.',
      body: chunkError
        ? 'A newer version of the studio may be available. Reload the studio to continue.'
        : 'Your saved work is safe. Reload the studio or try again to continue.',
    };
  }
  if (scope === 'dialog') {
    return {
      heading: `Couldn’t open ${label ?? 'this panel'}.`,
      body: chunkError
        ? 'This panel may have been updated. Try again, or reload the studio.'
        : 'Your current workspace is safe. Try again to reopen it.',
    };
  }
  if (scope === 'tool') {
    return {
      heading: `Couldn’t load ${label ?? 'this tool'}.`,
      body: chunkError
        ? 'This tool may have been updated. You can keep editing the pack, try again, or reload the studio.'
        : 'You can keep editing the pack. Try again or switch to another section.',
    };
  }
  return {
    heading: `Couldn’t open ${label ?? 'this page'}.`,
    body: chunkError
      ? 'This view may have been updated. Try again, or reload the studio.'
      : 'Check your connection and try again, or switch to another page.',
  };
}

/**
 * Shared zero-dependency React error boundary with stale-chunk detection,
 * resetKeys auto-recovery, and accessible inline retry actions.
 */
export class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    error: null,
    resetCount: 0,
    copyState: 'idle',
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error, copyState: 'idle' };
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps): void {
    if (this.state.error && haveResetKeysChanged(prevProps.resetKeys, this.props.resetKeys)) {
      this.setState((prev) => ({
        error: null,
        resetCount: prev.resetCount + 1,
        copyState: 'idle',
      }));
    }
  }

  handleRetry = (): void => {
    this.setState(
      (prev) => ({
        error: null,
        resetCount: prev.resetCount + 1,
        copyState: 'idle',
      }),
      () => {
        this.props.onReset?.();
      },
    );
  };

  handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  handleCopySupportEmail = async (email: string): Promise<void> => {
    const copied = await copyTextToClipboard(email);
    this.setState({ copyState: copied ? 'copied' : 'fallback' });
  };

  render(): React.ReactNode {
    const { error, resetCount, copyState } = this.state;
    const { scope = 'view', label, onDismiss, onOpenHelp, children } = this.props;

    if (!error) {
      return <React.Fragment key={resetCount}>{children}</React.Fragment>;
    }

    const chunkError = isChunkLoadError(error);
    const { heading, body } = describeBoundaryCopy(scope, label, chunkError);
    const showReload = scope === 'root' || chunkError;

    const actions = (
      <div className="flex flex-wrap items-center gap-2">
        {scope === 'root' ? (
          <>
            <Button variant="primary" onPress={this.handleReload}>
              Reload studio
            </Button>
            <Button variant="secondary" onPress={this.handleRetry}>
              Try again
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" onPress={this.handleRetry}>
              Try again
            </Button>
            {showReload && (
              <Button variant="quiet" onPress={this.handleReload}>
                Reload studio
              </Button>
            )}
            {scope === 'dialog' && onDismiss && (
              <Button variant="quiet" onPress={onDismiss}>
                Close
              </Button>
            )}
            {onOpenHelp && (
              <Button variant="quiet" onPress={onOpenHelp} data-testid="error-boundary-help">
                Help and support
              </Button>
            )}
          </>
        )}
      </div>
    );

    if (scope === 'root') {
      const supportUrl = getSupportUrl();
      const supportIsExternal = isExternalSupportUrl(supportUrl);
      const supportEmail = getSupportEmail();
      return (
        <div className="flex min-h-dvh items-center justify-center bg-bg p-6 text-text">
          <section
            role="alert"
            data-error-scope="root"
            className="flex w-full max-w-lg flex-col items-start gap-4 rounded-panel bg-surface p-6 text-text"
          >
            <h1 className="m-0 font-display text-title font-bold text-text">{heading}</h1>
            <p className="m-0 text-body text-muted">{body}</p>
            {actions}
            <div className="flex w-full flex-col gap-2 border-t border-line pt-4">
              <div className="flex flex-wrap items-center gap-2">
                {supportEmail && (
                  <Button
                    variant="secondary"
                    size="small"
                    onPress={() => void this.handleCopySupportEmail(supportEmail)}
                    data-testid="root-error-copy-email"
                  >
                    {copyState === 'copied' ? 'Copied support email' : 'Copy support email'}
                  </Button>
                )}
                <a
                  href={supportUrl}
                  target={supportIsExternal ? '_blank' : undefined}
                  rel={supportIsExternal ? 'noopener noreferrer' : undefined}
                  data-testid="root-error-support-link"
                  className="inline-flex min-h-11 items-center rounded-button px-2 text-label font-semibold text-text underline underline-offset-4 decoration-line-control hover:decoration-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {supportIsExternal ? 'Open support portal' : 'Contact support'}
                </a>
              </div>
              {supportEmail && (
                <p className="m-0 text-meta text-muted">
                  Support email: <span className="font-mono text-text">{supportEmail}</span>
                </p>
              )}
              {copyState === 'fallback' && supportEmail && (
                <input
                  type="text"
                  readOnly
                  aria-label="Support email address"
                  data-testid="root-error-email-manual-input"
                  value={supportEmail}
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-11 w-full rounded-button border border-line-control bg-raised px-3 font-mono text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                />
              )}
            </div>
          </section>
        </div>
      );
    }

    if (scope === 'dialog') {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-text/40 p-4">
          <section
            role="alert"
            data-error-scope="dialog"
            className="flex w-full max-w-lg flex-col items-start gap-4 rounded-panel bg-raised p-6 text-text shadow-2xl"
          >
            <h2 className="m-0 font-display text-heading font-bold text-text">{heading}</h2>
            <p className="m-0 text-label text-muted">{body}</p>
            {actions}
          </section>
        </div>
      );
    }

    if (scope === 'tool') {
      return (
        <section
          role="alert"
          data-error-scope="tool"
          className="flex flex-col items-start gap-3 rounded-card bg-wash p-4 text-label text-text"
        >
          <p className="m-0 font-semibold text-danger">{heading}</p>
          <p className="m-0 text-muted">{body}</p>
          {actions}
        </section>
      );
    }

    return (
      <section
        role="alert"
        data-error-scope="view"
        className="mx-auto flex max-w-lg flex-col items-start gap-3 rounded-card bg-surface p-5 text-text"
      >
        <h2 className="m-0 font-display text-heading font-bold text-text">{heading}</h2>
        <p className="m-0 text-label text-muted">{body}</p>
        {actions}
      </section>
    );
  }
}
