import {
  ArrowUpRight,
  Download,
  FileText,
  Lock,
  MessageSquare,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TechPackProject } from '../../../domain/schemas';
import { evaluateFeedbackTargetFreshness } from '../../../domain/submissionComparisonEngine';
import type {
  EnrichedSubmissionSummary,
  FeedbackSection,
  StructuredFeedbackItem,
  SubmissionFrozenAsset,
  SubmissionReviewDecisionRecord,
} from '../../../domain/submissionWorkflowSchemas';
import { ApiRequestError, techPackApiClient } from '../../../services/apiClient';
import { downloadBase64File } from '../../../services/browserDownload';
import { Button } from '../../components/Button';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import { CHECK_SEND } from '../../copy/terms';
import {
  type CustomerReplyDraft,
  factoryApprovalLabel,
  feedbackStepName,
  formatDecisionLabel,
  REPLY_STATUS_LABELS,
  type ReplyStatus,
  submissionStateShortLabel,
  submissionStatusTone,
} from './checkHelpers';
import { SubmittedReadingCopyAction } from './SubmittedReadingCopyAction';

export interface SubmissionDetailSheetProps {
  submissionId: string | null;
  project: TechPackProject;
  canCustomerSubmit: boolean;
  responseDrafts: Record<string, CustomerReplyDraft>;
  setResponseDrafts: React.Dispatch<React.SetStateAction<Record<string, CustomerReplyDraft>>>;
  onClose(): void;
  onJumpToWorkingDraftSection(section: FeedbackSection, entityId?: string | null): void;
  onFeedbackReplied(): void;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
}

interface LoadedSubmissionDetail {
  submission: EnrichedSubmissionSummary;
  snapshotProject: TechPackProject;
  frozenAssets: SubmissionFrozenAsset[];
  decisions: SubmissionReviewDecisionRecord[];
  feedbackItems: StructuredFeedbackItem[];
}

/**
 * Read-only drawer showing a submitted round's locked files, staff feedback
 * with plain step names, customer replies, and review decisions (Plan 4, Task 5).
 */
export function SubmissionDetailSheet({
  submissionId,
  project,
  canCustomerSubmit,
  responseDrafts,
  setResponseDrafts,
  onClose,
  onJumpToWorkingDraftSection,
  onFeedbackReplied,
  onStatusMessage,
}: SubmissionDetailSheetProps) {
  const [detail, setDetail] = useState<LoadedSubmissionDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [replyMessages, setReplyMessages] = useState<
    Record<string, { type: 'success' | 'error'; text: string }>
  >({});
  const requestSeq = useRef(0);

  const loadDetail = useCallback(
    async (id: string) => {
      const req = ++requestSeq.current;
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await techPackApiClient.getSubmissionDetail(id);
        if (req !== requestSeq.current) return;
        if (res.submission.projectId !== project.id) {
          setLoadError('This submission belongs to another pack.');
          return;
        }
        setDetail({
          submission: res.submission,
          snapshotProject: res.snapshotProject,
          frozenAssets: res.frozenAssets,
          decisions: res.decisions,
          feedbackItems: res.feedbackItems,
        });
      } catch (err) {
        if (req === requestSeq.current) {
          setLoadError(
            err instanceof ApiRequestError
              ? err.message
              : 'We could not open this submission. Try again.',
          );
        }
      } finally {
        if (req === requestSeq.current) setIsLoading(false);
      }
    },
    [project.id],
  );

  useEffect(() => {
    if (submissionId) {
      void loadDetail(submissionId);
    } else {
      setDetail(null);
      setLoadError(null);
    }
    return () => {
      requestSeq.current += 1;
    };
  }, [submissionId, loadDetail]);

  const downloadSubmittedPdf = async (id: string) => {
    try {
      const res = await techPackApiClient.fetchSubmittedPdfJson(id);
      downloadBase64File(res.pdfBase64, 'application/pdf', res.fileName);
      onStatusMessage?.('success', `Downloaded submitted PDF (${res.fileName}).`);
    } catch (err) {
      onStatusMessage?.(
        'error',
        err instanceof Error ? err.message : 'We could not download the submitted PDF.',
      );
    }
  };

  const downloadReviewSummaryPdf = async (id: string) => {
    try {
      const res = await techPackApiClient.fetchReviewSummaryPdfJson(id);
      downloadBase64File(res.pdfBase64, 'application/pdf', res.fileName);
      onStatusMessage?.('success', `Downloaded review summary PDF (${res.fileName}).`);
    } catch (err) {
      onStatusMessage?.(
        'error',
        err instanceof Error ? err.message : 'We could not create the review summary PDF.',
      );
    }
  };

  const downloadFrozenAsset = async (subId: string, frozenAssetId: string) => {
    try {
      const res = await techPackApiClient.fetchFrozenAssetJson(subId, frozenAssetId);
      downloadBase64File(res.contentBase64, res.asset.mimeType, res.asset.sanitizedName);
      onStatusMessage?.('success', `Downloaded file "${res.asset.fileName}".`);
    } catch (err) {
      onStatusMessage?.(
        'error',
        err instanceof Error ? err.message : 'We could not download this file.',
      );
    }
  };

  const submitReply = async (subId: string, feedbackId: string) => {
    const draft = responseDrafts[feedbackId];
    if (!draft || !draft.status || draft.text.trim().length < 2 || respondingId) return;
    setRespondingId(feedbackId);
    setReplyMessages(prev => ({ ...prev, [feedbackId]: { type: 'success', text: '' } }));
    const attemptKey =
      draft.attemptKey ??
      Array.from(crypto.getRandomValues(new Uint32Array(4)), v =>
        v.toString(16).padStart(8, '0'),
      ).join('');
    setResponseDrafts(current => ({ ...current, [feedbackId]: { ...draft, attemptKey } }));
    try {
      const { feedbackItem } = await techPackApiClient.respondToSubmissionFeedback(
        subId,
        feedbackId,
        {
          idempotencyKey: attemptKey,
          responseText: draft.text.trim(),
          customerResponseStatus: draft.status,
        },
      );
      setDetail(current =>
        current?.submission.id === subId
          ? {
              ...current,
              feedbackItems: current.feedbackItems.map(item =>
                item.id === feedbackId ? feedbackItem : item,
              ),
            }
          : current,
      );
      setResponseDrafts(current => {
        if (current[feedbackId]?.attemptKey !== attemptKey) return current;
        const next = { ...current };
        delete next[feedbackId];
        return next;
      });
      setReplyMessages(prev => ({
        ...prev,
        [feedbackId]: { type: 'success', text: 'Reply saved.' },
      }));
      onFeedbackReplied();
    } catch (err) {
      const text =
        err instanceof ApiRequestError
          ? err.message
          : 'We could not confirm that your reply saved. Try Save reply again.';
      setReplyMessages(prev => ({ ...prev, [feedbackId]: { type: 'error', text } }));
    } finally {
      setRespondingId(null);
    }
  };

  if (!submissionId) return null;

  const title =
    detail && detail.submission.id === submissionId
      ? `Submission #${detail.submission.submissionSequence}`
      : 'Submission feedback';

  return (
    <Sheet
      title={title}
      width="wide"
      isOpen={Boolean(submissionId)}
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <div data-testid="customer-submission-inspector" className="flex flex-col gap-6">
        {loadError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card bg-wash p-4 text-[15px] text-danger">
            <span>{loadError}</span>
            <Button size="small" onPress={() => void loadDetail(submissionId)}>
              Try again
            </Button>
          </div>
        ) : isLoading || detail?.submission.id !== submissionId ? (
          <p role="status" className="text-[15px] text-muted">
            Opening submission…
          </p>
        ) : (
          <>
            {/* Summary & Downloads */}
            <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Lock aria-hidden className="size-4 text-muted" />
                <span className="text-[15px] font-semibold text-text">
                  Locked copy · Rev {detail.submission.submittedRevision}
                </span>
                <StatusChip tone={submissionStatusTone(detail.submission.submissionState)}>
                  {submissionStateShortLabel(detail.submission.submissionState)}
                </StatusChip>
              </div>
              <p className="text-[15px] text-muted">
                {factoryApprovalLabel(detail.submission.factoryApprovalStatus)}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                {detail.submission.submittedPdfAvailable && (
                  <Button
                    size="small"
                    onPress={() => void downloadSubmittedPdf(detail.submission.id)}
                  >
                    <Download aria-hidden className="size-4" />
                    {CHECK_SEND.submittedPdf}
                  </Button>
                )}
                <SubmittedReadingCopyAction
                  submissionId={detail.submission.id}
                  onStatusMessage={onStatusMessage}
                />
                <Button
                  size="small"
                  onPress={() => void downloadReviewSummaryPdf(detail.submission.id)}
                >
                  <FileText aria-hidden className="size-4" />
                  {CHECK_SEND.reviewSummaryPdf}
                </Button>
              </div>
            </div>

            {/* Highlight the latest review decision note first so a founder clicking "See what to change" reads it immediately */}
            {(() => {
              const latestNote = detail.decisions.find(d => d.rationale?.trim());
              if (!latestNote) return null;
              return (
                <section
                  aria-label="Latest review note"
                  className="flex flex-col gap-1.5 rounded-card bg-wash p-4"
                >
                  <span className="text-[15px] font-bold text-text">
                    {formatDecisionLabel(latestNote.decision)} · {latestNote.reviewerName}
                  </span>
                  <p className="text-body text-text">{latestNote.rationale}</p>
                </section>
              );
            })()}

            {/* Staff Feedback */}
            <section aria-label="Staff feedback" className="flex flex-col gap-3">
              <h3 className="flex items-center gap-2 text-[18px] font-bold text-text">
                <MessageSquare aria-hidden className="size-5 text-accent" />
                Staff feedback ({detail.feedbackItems.length})
              </h3>

              {detail.feedbackItems.length === 0 ? (
                <p className="rounded-card bg-surface p-4 text-[15px] text-muted">
                  No staff feedback notes have been added to this round yet.
                </p>
              ) : (
                <div className="flex flex-col gap-4">
                  {detail.feedbackItems.map(fb => {
                    const freshness = evaluateFeedbackTargetFreshness(
                      fb,
                      detail.snapshotProject,
                      project,
                    );
                    const draft: CustomerReplyDraft = responseDrafts[fb.id] ?? {
                      text: '',
                      status: '',
                    };
                    const replyMessage = replyMessages[fb.id];
                    const isMeasurement =
                      fb.entityType === 'pom' && freshness.status !== 'stale_missing_in_draft';
                    const isResolved = fb.reviewerVerificationStatus === 'verified_resolved';
                    const chipTone = isResolved
                      ? 'done'
                      : fb.customerResponseStatus === 'addressed_by_customer'
                        ? 'todo'
                        : 'warning';
                    const chipLabel = isResolved
                      ? 'Resolved'
                      : fb.customerResponseStatus === 'addressed_by_customer'
                        ? 'Awaiting staff check'
                        : 'Open';

                    return (
                      <article
                        key={fb.id}
                        data-testid={`customer-feedback-item-${fb.id}`}
                        className="flex flex-col gap-3 rounded-card bg-surface p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <StatusChip tone={chipTone}>{chipLabel}</StatusChip>
                              <span className="text-[13px] font-semibold text-muted">
                                {feedbackStepName(fb.sectionId)}
                                {fb.entityCodeOrLabel ? ` · ${fb.entityCodeOrLabel}` : ''}
                              </span>
                            </div>
                            <p className="text-body font-semibold text-text">{fb.description}</p>
                            {fb.requestedCorrection && (
                              <p className="text-[15px] text-muted">
                                Requested fix: {fb.requestedCorrection}
                              </p>
                            )}
                            {fb.drawingRef && (
                              <p className="font-mono text-[13px] text-muted">
                                Drawing pin: {fb.drawingRef.drawingTitle || fb.drawingRef.drawingId}{' '}
                                ({fb.drawingRef.viewType})
                              </p>
                            )}
                          </div>

                          <Button
                            size="small"
                            data-testid={`btn-jump-to-draft-${fb.id}`}
                            onPress={() => {
                              onClose();
                              onJumpToWorkingDraftSection(fb.sectionId, fb.entityId);
                            }}
                          >
                            {isMeasurement ? 'Edit this measurement' : 'Open step'}
                            <ArrowUpRight aria-hidden className="size-4" />
                          </Button>
                        </div>

                        {freshness.status === 'stale_missing_in_draft' && (
                          <div className="flex items-start gap-2 rounded-card bg-wash p-3 text-[15px] text-warning">
                            <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                            <span>{freshness.message}</span>
                          </div>
                        )}

                        {fb.customerResponseText && (
                          <div className="flex flex-col gap-1 rounded-card bg-wash p-3">
                            <span className="text-[13px] font-semibold text-text">
                              Your reply
                              {fb.customerResponseStatus !== 'pending'
                                ? ` · ${REPLY_STATUS_LABELS[fb.customerResponseStatus]}`
                                : ''}
                            </span>
                            <p className="text-[15px] text-text">{fb.customerResponseText}</p>
                          </div>
                        )}

                        {canCustomerSubmit && !isResolved && (
                          <form
                            aria-label={`Reply to feedback for ${fb.entityCodeOrLabel || 'this step'}`}
                            onSubmit={event => {
                              event.preventDefault();
                              void submitReply(detail.submission.id, fb.id);
                            }}
                            className="flex flex-col gap-3 pt-2"
                          >
                            <Select
                              label="Reply type"
                              value={draft.status || null}
                              isDisabled={respondingId !== null}
                              onChange={key =>
                                setResponseDrafts(current => ({
                                  ...current,
                                  [fb.id]: {
                                    text: draft.text,
                                    status: (key ? String(key) : '') as ReplyStatus | '',
                                  },
                                }))
                              }
                            >
                              {(Object.entries(REPLY_STATUS_LABELS) as [ReplyStatus, string][]).map(
                                ([value, label]) => (
                                  <SelectItem key={value} id={value}>
                                    {label}
                                  </SelectItem>
                                ),
                              )}
                            </Select>

                            <TextField
                              label="Your reply"
                              multiline
                              isDisabled={respondingId !== null}
                              value={draft.text}
                              inputTestId={`input-customer-feedback-response-${fb.id}`}
                              onChange={text =>
                                setResponseDrafts(current => ({
                                  ...current,
                                  [fb.id]: { text, status: draft.status },
                                }))
                              }
                            />

                            <div>
                              <Button
                                type="submit"
                                size="small"
                                data-testid={`btn-submit-customer-response-${fb.id}`}
                                isDisabled={
                                  respondingId !== null ||
                                  !draft.status ||
                                  draft.text.trim().length < 2
                                }
                              >
                                {respondingId === fb.id ? 'Saving reply…' : 'Save reply'}
                              </Button>
                            </div>

                            {replyMessage?.text && (
                              <p
                                role={replyMessage.type === 'error' ? 'alert' : 'status'}
                                className={
                                  replyMessage.type === 'error'
                                    ? 'rounded-card bg-wash p-3 text-[15px] text-danger'
                                    : 'text-[15px] text-done'
                                }
                              >
                                {replyMessage.text}
                              </p>
                            )}
                          </form>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Review Decisions */}
            <section aria-label="Review decisions" className="flex flex-col gap-3">
              <h3 className="text-[18px] font-bold text-text">
                Review decisions ({detail.decisions.length})
              </h3>
              {detail.decisions.length === 0 ? (
                <p className="rounded-card bg-surface p-4 text-[15px] text-muted">
                  Waiting for RUN APPAREL staff to start the review.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {detail.decisions.map(decision => (
                    <li
                      key={decision.id}
                      className="flex flex-col gap-1 rounded-card bg-surface p-4"
                    >
                      <span className="text-[15px] font-semibold text-text">
                        {formatDecisionLabel(decision.decision)}
                      </span>
                      <span className="text-[15px] text-muted">{decision.reviewerName}</span>
                      {decision.rationale && (
                        <p className="text-[15px] text-text">{decision.rationale}</p>
                      )}
                      <time
                        dateTime={decision.createdAt}
                        className="font-mono text-[13px] text-muted tabular-nums"
                      >
                        {new Date(decision.createdAt).toLocaleString()}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Frozen Attachments */}
            <section aria-label="Files shared in this round" className="flex flex-col gap-3">
              <h3 className="text-[18px] font-bold text-text">
                Files shared in this round ({detail.frozenAssets.length})
              </h3>
              {detail.frozenAssets.length === 0 ? (
                <p className="rounded-card bg-surface p-4 text-[15px] text-muted">
                  No extra files were shared in this round.
                </p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {detail.frozenAssets.map(asset => (
                    <li
                      key={asset.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface p-4"
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-[15px] font-semibold text-text">
                          {asset.fileName}
                        </span>
                        <span className="font-mono text-[13px] text-muted">
                          {(asset.sizeBytes / 1024).toFixed(1)} KB
                        </span>
                      </div>
                      <Button
                        size="small"
                        onPress={() => void downloadFrozenAsset(detail.submission.id, asset.id)}
                      >
                        <Download aria-hidden className="size-4" />
                        Download
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </Sheet>
  );
}
