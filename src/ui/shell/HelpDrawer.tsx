import { Check, Copy, ExternalLink, FileText, Mail } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { SearchField } from '../components/SearchField';
import { Sheet } from '../components/Sheet';
import { StatusMessage } from '../components/StatusMessage';
import { Tab, TabList, TabPanel, Tabs } from '../components/Tabs';
import {
  buildDiagnosticSummary,
  filterHelpGuides,
  filterShortcutGroups,
  getShortcutGroups,
  HELP_COPY,
  HELP_GUIDES,
  type HelpTab,
  isMacPlatform,
} from './helpContent';
import { copyTextToClipboard, getSupportEmail, getSupportUrl, isExternalSupportUrl } from './supportLink';

export interface HelpDrawerProps {
  isOpen: boolean;
  activeTab: HelpTab;
  onTabChange(tab: HelpTab): void;
  onClose(): void;
  /** Optional active view label for the support diagnostic summary. */
  activeViewLabel?: string;
  /** Optional override primarily for tests. */
  configuredSupportUrl?: string;
  /** Optional platform override primarily for tests. */
  platformHint?: string;
}

export function ShortcutBadges({ chords }: { chords: readonly (readonly string[])[] }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
      {chords.map((chord, chordIndex) => (
        <Fragment key={chord.join('+')}>
          {chordIndex > 0 && (
            <>
              <span className="sr-only"> or </span>
              <span aria-hidden="true" className="px-0.5 font-mono text-meta text-muted">
                /
              </span>
            </>
          )}
          <span className="inline-flex items-center gap-1">
            {chord.map((key, keyIndex) => (
              <Fragment key={`${chord.join('+')}-${key}`}>
                {keyIndex > 0 && (
                  <>
                    <span className="sr-only"> plus </span>
                    <span aria-hidden="true" className="font-mono text-meta text-muted">
                      +
                    </span>
                  </>
                )}
                <kbd className="rounded-chip border border-line bg-wash px-2 py-0.5 font-mono text-meta font-medium text-text">
                  {key}
                </kbd>
              </Fragment>
            ))}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

/**
 * Slide-over Help and shortcuts drawer accessible from AppHeader, the `Ctrl+/` or `Cmd+/`
 * hotkey, editor shortcut hints, and AppErrorBoundary.
 */
export function HelpDrawer({
  isOpen,
  activeTab,
  onTabChange,
  onClose,
  activeViewLabel,
  configuredSupportUrl,
  platformHint,
}: HelpDrawerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [emailCopyState, setEmailCopyState] = useState<'idle' | 'copied' | 'fallback'>('idle');
  const [diagCopyState, setDiagCopyState] = useState<'idle' | 'copied' | 'fallback'>('idle');
  const [diagnosticText, setDiagnosticText] = useState('');
  const [statusAnnouncement, setStatusAnnouncement] = useState<{ message: string | null; key: number }>({
    message: null,
    key: 0,
  });
  const supportHeadingRef = useRef<HTMLHeadingElement>(null);
  const supportFocusRafRef = useRef<number | null>(null);

  const supportUrl = getSupportUrl(configuredSupportUrl);
  const supportIsExternal = isExternalSupportUrl(supportUrl);
  const supportEmail = getSupportEmail(configuredSupportUrl);

  const isMac = useMemo(() => isMacPlatform(platformHint), [platformHint]);
  const shortcutGroups = useMemo(() => getShortcutGroups(isMac), [isMac]);
  const filteredGuides = useMemo(() => filterHelpGuides(searchQuery, HELP_GUIDES), [searchQuery]);
  const filteredShortcuts = useMemo(
    () => filterShortcutGroups(searchQuery, shortcutGroups),
    [searchQuery, shortcutGroups],
  );

  useEffect(() => {
    if (!isOpen) return;
    setEmailCopyState('idle');
    setDiagCopyState('idle');
    setStatusAnnouncement((prev) => ({ message: null, key: prev.key }));
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (supportFocusRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(supportFocusRafRef.current);
      }
    };
  }, []);

  const announceStatus = (message: string) => {
    setStatusAnnouncement((prev) => ({ message, key: prev.key + 1 }));
  };

  const handleCopyEmail = async () => {
    if (!supportEmail) return;
    const ok = await copyTextToClipboard(supportEmail);
    setEmailCopyState(ok ? 'copied' : 'fallback');
    announceStatus(ok ? HELP_COPY.emailCopiedStatus : HELP_COPY.emailManualCopyStatus);
  };

  const handleCopyDiagnostics = async () => {
    const summary = buildDiagnosticSummary({ activeView: activeViewLabel });
    setDiagnosticText(summary);
    const ok = await copyTextToClipboard(summary);
    setDiagCopyState(ok ? 'copied' : 'fallback');
    announceStatus(ok ? HELP_COPY.diagnosticsCopiedStatus : HELP_COPY.diagnosticsManualCopyStatus);
  };

  const handleOpenSupportTab = () => {
    onTabChange('support');
    if (supportFocusRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(supportFocusRafRef.current);
    }
    if (typeof requestAnimationFrame === 'function') {
      supportFocusRafRef.current = requestAnimationFrame(() => {
        supportFocusRafRef.current = null;
        supportHeadingRef.current?.focus();
      });
    } else {
      supportHeadingRef.current?.focus();
    }
  };

  return (
    <Sheet
      title={HELP_COPY.drawerTitle}
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div data-testid="help-drawer" className="flex min-h-full flex-col gap-5 font-display text-body text-text">
        <StatusMessage
          message={statusAnnouncement.message}
          messageKey={statusAnnouncement.key}
          tone="info"
          visuallyHidden
          testId="help-copy-status"
        />
        <Tabs
          compact
          selectedKey={activeTab}
          onSelectionChange={(key) => {
            if (key === 'guides' || key === 'shortcuts' || key === 'support') {
              onTabChange(key);
            }
          }}
        >
          <TabList compact aria-label="Help sections">
            <Tab compact id="guides" data-testid="help-tab-guides">
              Guides
            </Tab>
            <Tab compact id="shortcuts" data-testid="help-tab-shortcuts">
              Shortcuts
            </Tab>
            <Tab compact id="support" data-testid="help-tab-support">
              Support
            </Tab>
          </TabList>

          {activeTab !== 'support' && (
            <SearchField
              label={HELP_COPY.searchLabel}
              placeholder={HELP_COPY.searchPlaceholder}
              hideLabel
              value={searchQuery}
              onChange={setSearchQuery}
              inputTestId="help-search-input"
            />
          )}

          <TabPanel id="guides" className="flex flex-col gap-4">
            {filteredGuides.length === 0 ? (
              <p role="status" className="rounded-card bg-surface p-4 text-label text-muted">
                {HELP_COPY.noGuidesMatch}
              </p>
            ) : (
              <ul aria-label="Workflow guides" className="m-0 flex list-none flex-col gap-3 p-0">
                {filteredGuides.map((guide) => (
                  <li
                    key={guide.id}
                    data-testid={`help-guide-${guide.id}`}
                    className="flex flex-col gap-1.5 rounded-card bg-surface p-4"
                  >
                    <span className="text-meta font-semibold text-muted">{guide.group}</span>
                    <h3 className="m-0 font-display text-subhead font-semibold text-text">{guide.title}</h3>
                    <p className="m-0 text-label text-text">{guide.summary}</p>
                    <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-label text-muted">
                      {guide.tips.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </TabPanel>

          <TabPanel id="shortcuts" className="flex flex-col gap-6">
            {filteredShortcuts.length === 0 ? (
              <p role="status" className="rounded-card bg-surface p-4 text-label text-muted">
                {HELP_COPY.noShortcutsMatch}
              </p>
            ) : (
              filteredShortcuts.map((group) => (
                <section key={group.id} aria-labelledby={`shortcut-group-${group.id}`} className="flex flex-col gap-2">
                  <h3
                    id={`shortcut-group-${group.id}`}
                    className="m-0 text-meta font-semibold tracking-wide text-muted"
                  >
                    {group.title}
                  </h3>
                  <ul className="m-0 list-none divide-y divide-line border-y border-line p-0">
                    {group.items.map((item) => (
                      <li
                        key={item.id}
                        data-testid={`shortcut-row-${item.id}`}
                        className="flex items-center justify-between gap-4 py-2.5"
                      >
                        <span className="text-label text-text">{item.label}</span>
                        <ShortcutBadges chords={item.chords} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </TabPanel>

          <TabPanel id="support" className="flex flex-col gap-4">
            <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
              <h3
                ref={supportHeadingRef}
                tabIndex={-1}
                data-testid="help-support-heading"
                className="m-0 font-display text-subhead font-semibold text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                Contact support
              </h3>
              <p className="m-0 text-label text-muted">{HELP_COPY.supportIntro}</p>
              {supportEmail && (
                <p className="m-0 text-label text-muted">
                  Email: <span className="font-mono font-medium text-text">{supportEmail}</span>
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {supportEmail && (
                  <Button
                    variant="primary"
                    size="small"
                    onPress={() => void handleCopyEmail()}
                    data-testid="help-copy-email-btn"
                  >
                    {emailCopyState === 'copied' ? (
                      <Check aria-hidden className="size-4 shrink-0" />
                    ) : (
                      <Copy aria-hidden className="size-4 shrink-0" />
                    )}
                    {emailCopyState === 'copied' ? 'Copied email' : 'Copy email'}
                  </Button>
                )}
                <a
                  href={supportUrl}
                  target={supportIsExternal ? '_blank' : undefined}
                  rel={supportIsExternal ? 'noopener noreferrer' : undefined}
                  data-testid="help-support-link"
                  className="inline-flex min-h-11 items-center gap-2 rounded-button border border-line-control bg-raised px-4 text-label font-semibold text-text outline-hidden hover:bg-wash focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {supportIsExternal ? (
                    <ExternalLink aria-hidden className="size-4 shrink-0" />
                  ) : (
                    <Mail aria-hidden className="size-4 shrink-0" />
                  )}
                  {supportIsExternal ? 'Open support portal' : 'Open email app'}
                </a>
              </div>
              {emailCopyState === 'fallback' && supportEmail && (
                <div className="flex flex-col gap-1.5 rounded-card bg-wash p-3">
                  <p className="m-0 text-meta text-muted">{HELP_COPY.manualCopyHint}</p>
                  <input
                    type="text"
                    readOnly
                    aria-label="Support email address"
                    data-testid="help-email-manual-input"
                    value={supportEmail}
                    onFocus={(event) => event.currentTarget.select()}
                    className="h-11 w-full rounded-button border border-line-control bg-raised px-3 font-mono text-label text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                  />
                </div>
              )}
            </section>

            <section className="flex flex-col gap-3 rounded-card bg-surface p-4">
              <h3 className="m-0 font-display text-subhead font-semibold text-text">Support details</h3>
              <p className="m-0 text-label text-muted">{HELP_COPY.diagnosticsIntro}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="small"
                  onPress={() => void handleCopyDiagnostics()}
                  data-testid="help-copy-diagnostics-btn"
                >
                  {diagCopyState === 'copied' ? (
                    <Check aria-hidden className="size-4 shrink-0" />
                  ) : (
                    <FileText aria-hidden className="size-4 shrink-0" />
                  )}
                  {diagCopyState === 'copied' ? 'Copied details' : 'Copy support details'}
                </Button>
              </div>
              {diagCopyState === 'fallback' && diagnosticText && (
                <div className="flex flex-col gap-1.5 rounded-card bg-wash p-3">
                  <p className="m-0 text-meta text-muted">{HELP_COPY.manualCopyHint}</p>
                  <textarea
                    readOnly
                    rows={5}
                    aria-label="Support details"
                    data-testid="help-diagnostics-manual-input"
                    value={diagnosticText}
                    onFocus={(event) => event.currentTarget.select()}
                    className="w-full rounded-button border border-line-control bg-raised p-3 font-mono text-meta text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                  />
                </div>
              )}
            </section>
          </TabPanel>
        </Tabs>

        {activeTab !== 'support' && (
          <footer className="mt-auto flex flex-col gap-2 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-label text-muted">
                Need more help?{' '}
                {supportEmail ? (
                  <span className="font-medium text-text">{supportEmail}</span>
                ) : (
                  <span className="font-medium text-text">Support portal</span>
                )}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {supportEmail && (
                  <Button
                    variant="primary"
                    size="small"
                    onPress={() => void handleCopyEmail()}
                    data-testid="help-footer-copy-email"
                  >
                    {emailCopyState === 'copied' ? 'Copied!' : 'Copy email'}
                  </Button>
                )}
                <Button
                  variant="link"
                  size="small"
                  onPress={handleOpenSupportTab}
                  data-testid="help-footer-open-support"
                >
                  Open Support tab
                </Button>
              </div>
            </div>
            {emailCopyState === 'fallback' && supportEmail && (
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
          </footer>
        )}
      </div>
    </Sheet>
  );
}
