import React from 'react';
import { getSupportUrl, isExternalSupportUrl } from '../shell/supportLink';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

/**
 * Top-level React error boundary so an uncaught render error anywhere in the
 * studio presents an accessible recovery screen with Retry, Reload, and Support
 * actions instead of a blank page.
 */
export class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error && error.message ? error.message : null,
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('Studio render error:', error, info.componentStack);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const supportUrl = getSupportUrl();
    const external = isExternalSupportUrl(supportUrl);

    return (
      <div className="flex min-h-screen items-center justify-center bg-bg p-6 font-display text-text">
        <div
          role="alert"
          className="w-full max-w-lg rounded-card border border-hair bg-surface p-6 shadow-sm"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-danger">
            Studio error
          </p>
          <h1 className="mt-1 text-xl font-bold text-text">
            Something went wrong in Tech Pack Studio
          </h1>
          <p className="mt-2 text-[15px] text-muted">
            Your saved tech packs are safe. Try rendering the screen again, reload the studio, or reach out to support if this keeps happening.
          </p>
          {this.state.errorMessage && (
            <p className="mt-3 rounded-button bg-wash px-3 py-2 font-mono text-xs text-muted break-words">
              {this.state.errorMessage}
            </p>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-button bg-btn-bg px-5 text-[15px] font-semibold text-btn-text outline-hidden hover:opacity-90 focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-button border border-line-control bg-raised px-5 text-[15px] font-semibold text-text outline-hidden hover:bg-wash focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              Reload studio
            </button>
            <a
              href={supportUrl}
              target={external ? '_blank' : undefined}
              rel={external ? 'noopener noreferrer' : undefined}
              className="inline-flex min-h-11 items-center rounded-button px-2 text-[15px] font-semibold text-text underline underline-offset-4 decoration-line-control outline-hidden hover:decoration-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              Contact support
            </a>
          </div>
        </div>
      </div>
    );
  }
}
