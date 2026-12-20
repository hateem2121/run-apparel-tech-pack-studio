import { Lock, MessageSquare, Send } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiRequestError, techPackApiClient } from '../../services/apiClient';
import type { GuestShareInspectResult } from '../../services/contracts';
import { Button } from '../components/Button';
import { StatusChip } from '../components/StatusChip';

export interface GuestSharePageProps {
  token: string;
}

export function GuestSharePage({ token }: GuestSharePageProps) {
  const [data, setData] = useState<GuestShareInspectResult | null>(null);
  const [passcode, setPasscode] = useState('');
  const [unlockedPasscode, setUnlockedPasscode] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [authorName, setAuthorName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [about, setAbout] = useState('General');
  const [commentText, setCommentText] = useState('');
  const [isPosting, setIsPosting] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentNotice, setCommentNotice] = useState<string | null>(null);

  const loadLink = useCallback(
    async (providedPasscode?: string) => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await techPackApiClient.inspectGuestShareLink(token, providedPasscode);
        setData(res);
        if (!res.requiresPasscode && providedPasscode) {
          setUnlockedPasscode(providedPasscode);
        }
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setError(err.message);
        } else {
          setError(err instanceof Error ? err.message : 'Could not open this shared tech pack.');
        }
      } finally {
        setIsLoading(false);
      }
    },
    [token],
  );

  useEffect(() => {
    void loadLink();
  }, [loadLink]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) {
      setError('Enter the passcode to view this tech pack.');
      return;
    }
    await loadLink(passcode.trim());
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPosting) return;
    if (!authorName.trim() || !commentText.trim()) {
      setCommentError('Enter your name and a comment.');
      return;
    }
    setIsPosting(true);
    setCommentError(null);
    setCommentNotice(null);
    try {
      await techPackApiClient.addGuestLinkComment(token, {
        passcode: unlockedPasscode,
        authorName: authorName.trim(),
        companyName: companyName.trim() || undefined,
        about: about.trim() || 'General',
        text: commentText.trim(),
      });
      setCommentText('');
      setCommentNotice('Comment posted to the brand team.');
      await loadLink(unlockedPasscode);
    } catch (err) {
      setCommentError(err instanceof Error ? err.message : 'Could not post your comment.');
    } finally {
      setIsPosting(false);
    }
  };

  const project = data?.project ?? null;

  return (
    <div className="min-h-screen bg-bg text-text">
      <header className="border-b border-line bg-surface px-4 py-4 sm:px-8">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-chip bg-wash px-2.5 py-1 font-mono text-meta font-semibold text-text">
              RUN APPAREL
            </span>
            <span className="text-label font-semibold text-text">Guest Tech Pack View</span>
          </div>
          {data?.link && (
            <StatusChip tone="done">{data.link.allowComments ? 'Read and comment' : 'Read only'}</StatusChip>
          )}
        </div>
      </header>

      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8 sm:px-8">
        {isLoading && !data ? (
          <p role="status" className="text-label text-muted">
            Opening shared tech pack…
          </p>
        ) : error && !data ? (
          <section
            role="alert"
            data-testid="guest-share-error"
            className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-6"
          >
            <h1 className="text-heading font-bold text-text">Link unavailable</h1>
            <p className="text-body text-danger">{error}</p>
          </section>
        ) : data?.requiresPasscode ? (
          <section
            data-testid="guest-share-passcode-gate"
            className="mx-auto flex w-full max-w-md flex-col gap-4 rounded-panel border border-line bg-surface p-6"
          >
            <div className="flex items-center gap-2">
              <Lock aria-hidden className="size-5 text-accent" />
              <h1 className="text-heading font-bold text-text">{data.link.label}</h1>
            </div>
            <p className="text-label text-muted">
              This shared tech pack is passcode-protected. Enter the passcode shared with you to view the locked
              snapshot.
            </p>
            <form onSubmit={(e) => void handleUnlock(e)} className="flex flex-col gap-3">
              <label className="text-meta font-semibold text-text" htmlFor="guest-unlock-passcode">
                Passcode
              </label>
              <input
                id="guest-unlock-passcode"
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode"
                data-testid="input-guest-unlock-passcode"
                className="h-12 rounded-button border border-line-control bg-raised px-4 text-body text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
              />
              {error && (
                <p role="alert" className="text-label text-danger">
                  {error}
                </p>
              )}
              <Button type="submit" variant="primary" isDisabled={isLoading} data-testid="btn-guest-unlock">
                {isLoading ? 'Checking…' : 'Unlock tech pack'}
              </Button>
            </form>
          </section>
        ) : !data?.hasSubmittedSnapshot || !project ? (
          <section className="flex flex-col gap-2 rounded-panel border border-line bg-surface p-6">
            <h1 className="text-heading font-bold text-text">{data?.link.label ?? 'Shared tech pack'}</h1>
            <p className="text-label text-muted">
              This tech pack has not been submitted yet. Once the brand sends a locked copy, it will appear here
              automatically.
            </p>
          </section>
        ) : (
          <>
            {/* Locked Snapshot Summary */}
            <section
              data-testid="guest-share-snapshot"
              className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="rounded-chip bg-wash px-2.5 py-1 font-mono text-meta font-semibold text-text">
                    {project.style.styleCode}
                  </span>
                  <h1 className="text-title font-bold text-text">{project.style.styleName}</h1>
                </div>
                <span className="font-mono text-meta text-muted">Locked snapshot · {project.revisionLabel}</span>
              </div>
              {project.revisionNotes && <p className="text-body text-muted">{project.revisionNotes}</p>}
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-card bg-wash p-3.5">
                  <span className="block text-meta text-muted">Season / collection</span>
                  <span className="text-label font-semibold text-text">{project.style.seasonOrCollection || '—'}</span>
                </div>
                <div className="rounded-card bg-wash p-3.5">
                  <span className="block text-meta text-muted">Base size</span>
                  <span className="text-label font-semibold text-text">
                    {project.sizeSystem.sizes.find((size) => size.isBaseSize)?.code || '—'}
                  </span>
                </div>
                <div className="rounded-card bg-wash p-3.5">
                  <span className="block text-meta text-muted">Share link</span>
                  <span className="text-label font-semibold text-text">{data.link.label}</span>
                </div>
              </div>
            </section>

            {/* Measurements */}
            <section className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-6">
              <h2 className="text-subhead font-bold text-text">Measurements ({project.pointsOfMeasure.length})</h2>
              {project.pointsOfMeasure.length === 0 ? (
                <p className="text-label text-muted">No measurements listed in this snapshot.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-label">
                    <thead>
                      <tr className="border-b border-line text-meta text-muted">
                        <th className="py-2 pr-4 font-semibold">Code</th>
                        <th className="py-2 pr-4 font-semibold">Point of measure</th>
                        <th className="py-2 pr-4 font-semibold">Tolerance</th>
                        <th className="py-2 font-semibold">
                          Base ({project.sizeSystem.sizes.find((size) => size.isBaseSize)?.code ?? 'Base'})
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {project.pointsOfMeasure.map((pom) => (
                        <tr key={pom.id}>
                          <td className="py-2.5 pr-4 font-mono text-meta">{pom.pomCode}</td>
                          <td className="py-2.5 pr-4 font-medium">{pom.name}</td>
                          <td className="py-2.5 pr-4 font-mono text-meta">
                            ±{pom.tolerancePlus.value ?? '—'} {pom.unit || project.baseMeasurementUnit}
                          </td>
                          <td className="py-2.5 font-mono text-meta">
                            {pom.baseSizeValue.value ?? '—'} {pom.unit || project.baseMeasurementUnit}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Bill of Materials */}
            <section className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-6">
              <h2 className="text-subhead font-bold text-text">Bill of materials ({project.bomEntries.length})</h2>
              {project.bomEntries.length === 0 ? (
                <p className="text-label text-muted">No BOM items listed in this snapshot.</p>
              ) : (
                <ul className="divide-y divide-line rounded-card bg-wash">
                  {project.bomEntries.map((entry) => (
                    <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                      <span className="text-label font-medium text-text">
                        {entry.componentName} — {entry.placement}
                      </span>
                      <span className="font-mono text-meta text-muted">
                        {entry.consumptionPerUnit.value ?? '—'} {entry.consumptionUnit}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Guest Comments */}
            {data.link.allowComments && (
              <section
                data-testid="guest-share-comments"
                className="flex flex-col gap-4 rounded-panel border border-line bg-surface p-6"
              >
                <h2 className="flex items-center gap-2 text-subhead font-bold text-text">
                  <MessageSquare aria-hidden className="size-5 text-accent" />
                  Comments ({data.comments.length})
                </h2>

                {data.comments.length > 0 && (
                  <ul className="flex flex-col gap-2.5">
                    {data.comments.map((comment) => (
                      <li key={comment.id} className="flex flex-col gap-1.5 rounded-card bg-wash p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-label font-semibold text-text">
                            {comment.author}
                            {comment.factory ? ` · ${comment.factory}` : ''}
                          </span>
                          <span className="font-mono text-meta text-muted">{comment.about}</span>
                        </div>
                        <p className="text-body text-text">{comment.text}</p>
                        {comment.response && (
                          <p className="rounded-button bg-raised px-3 py-2 text-label text-muted">
                            Brand reply: {comment.response}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                <form onSubmit={(e) => void handlePostComment(e)} className="flex flex-col gap-3">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      type="text"
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      placeholder="Your name"
                      data-testid="input-guest-comment-author"
                      className="h-11 rounded-button border border-line-control bg-raised px-3.5 text-label text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                    />
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Factory or company (optional)"
                      data-testid="input-guest-comment-company"
                      className="h-11 rounded-button border border-line-control bg-raised px-3.5 text-label text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                    />
                    <input
                      type="text"
                      value={about}
                      onChange={(e) => setAbout(e.target.value)}
                      placeholder="Topic (e.g. General or POM-01)"
                      data-testid="input-guest-comment-about"
                      className="h-11 rounded-button border border-line-control bg-raised px-3.5 text-label text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Ask a question or leave a quote note on this locked snapshot…"
                    data-testid="input-guest-comment-text"
                    className="w-full resize-y rounded-button border border-line-control bg-raised px-3.5 py-2.5 text-body text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                  />
                  {commentError && (
                    <p role="alert" className="text-label text-danger">
                      {commentError}
                    </p>
                  )}
                  {commentNotice && (
                    <p role="status" className="text-label text-accent">
                      {commentNotice}
                    </p>
                  )}
                  <div className="flex justify-end">
                    <Button type="submit" variant="primary" isDisabled={isPosting} data-testid="btn-guest-post-comment">
                      <Send aria-hidden className="size-4" />
                      {isPosting ? 'Posting…' : 'Post comment'}
                    </Button>
                  </div>
                </form>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
