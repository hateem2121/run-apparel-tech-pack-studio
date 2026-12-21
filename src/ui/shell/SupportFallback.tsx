import { Check, Copy, ExternalLink, Mail } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../components/Button';
import { StatusMessage } from '../components/StatusMessage';
import { HELP_COPY } from './helpContent';
import { copyTextToClipboard, getSupportEmail, getSupportUrl, isExternalSupportUrl } from './supportLink';

export interface SupportFallbackProps {
  /** Optional override primarily for tests. */
  configuredUrl?: string;
  /** Compact inline layout for password recovery / error cards. */
  compact?: boolean;
  /** Label for the support link. */
  linkLabel?: string;
}

/**
 * Browser-safe support contact control: pairs the configured support URL
 * (`https://` portal or `mailto:` address) with a one-click Copy email button
 * and a selectable read-only field when clipboard access is unavailable.
 */
export function SupportFallback({ configuredUrl, compact = false, linkLabel }: SupportFallbackProps) {
  const supportUrl = getSupportUrl(configuredUrl);
  const external = isExternalSupportUrl(supportUrl);
  const supportEmail = getSupportEmail(configuredUrl);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'fallback'>('idle');
  const [statusAnnouncement, setStatusAnnouncement] = useState<{ message: string | null; key: number }>({
    message: null,
    key: 0,
  });

  const handleCopyEmail = async () => {
    if (!supportEmail) return;
    const copied = await copyTextToClipboard(supportEmail);
    setCopyState(copied ? 'copied' : 'fallback');
    setStatusAnnouncement((prev) => ({
      message: copied ? HELP_COPY.emailCopiedStatus : HELP_COPY.emailManualCopyStatus,
      key: prev.key + 1,
    }));
  };

  return (
    <div className={`flex flex-col ${compact ? 'gap-2' : 'gap-3'}`}>
      <StatusMessage
        message={statusAnnouncement.message}
        messageKey={statusAnnouncement.key}
        tone="info"
        visuallyHidden
        testId="support-fallback-copy-status"
      />
      <div className="flex flex-wrap items-center gap-2">
        {supportEmail && (
          <Button
            variant="secondary"
            size="small"
            onPress={() => void handleCopyEmail()}
            data-testid="btn-copy-support-email"
          >
            {copyState === 'copied' ? (
              <Check aria-hidden className="size-4 shrink-0" />
            ) : (
              <Copy aria-hidden className="size-4 shrink-0" />
            )}
            {copyState === 'copied' ? 'Copied email' : 'Copy email'}
          </Button>
        )}
        <a
          href={supportUrl}
          target={external ? '_blank' : undefined}
          rel={external ? 'noopener noreferrer' : undefined}
          data-testid="link-support-fallback"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-button px-2 text-label font-semibold text-text underline underline-offset-4 decoration-line-control hover:decoration-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          {external ? (
            <ExternalLink aria-hidden className="size-4 shrink-0" />
          ) : (
            <Mail aria-hidden className="size-4 shrink-0" />
          )}
          {linkLabel ?? (external ? 'Open support portal' : 'Contact support')}
        </a>
      </div>

      {supportEmail && (
        <p className="m-0 text-meta text-muted">
          Support email: <span className="font-mono text-text">{supportEmail}</span>
        </p>
      )}

      {copyState === 'fallback' && supportEmail && (
        <div className="flex flex-col gap-1.5 rounded-card bg-wash p-3">
          <p className="m-0 text-meta text-muted">{HELP_COPY.manualCopyHint}</p>
          <input
            type="text"
            readOnly
            aria-label="Support email address"
            value={supportEmail}
            onFocus={(event) => event.currentTarget.select()}
            className="h-11 w-full rounded-button border border-line-control bg-raised px-3 font-mono text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
          />
        </div>
      )}
    </div>
  );
}
