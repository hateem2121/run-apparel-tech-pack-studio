import { AlertTriangle, Archive, CheckCircle2, Lock, RefreshCw, RotateCcw, UserCheck } from 'lucide-react';
import type { FormEvent, RefObject } from 'react';
import type { SubmissionTransitionTrigger } from '../../domain/submissionStateMachine';
import type {
  EnrichedSubmissionSummary,
  FeedbackPriority,
  FeedbackSection,
  ReviewDecisionAction,
  StructuredFeedbackCategory,
  StructuredFeedbackItem,
  SubmissionReviewDecisionRecord,
  SubmissionWorkflowState,
} from '../../domain/submissionWorkflowSchemas';
import type { ActorIdentity } from '../../services/contracts';
import { Button } from '../components/Button';
import { StatusChip } from '../components/StatusChip';
import { STAFF_REVIEW } from '../copy/terms';
import { submissionStateShortLabel } from '../editor/check/checkHelpers';
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_PRIORITIES,
  FEEDBACK_SECTION_GROUPS,
  feedbackStatusLabel,
  feedbackStatusTone,
  formatDecisionLabel,
  getAllowedDecisionOptions,
  getClosedRoundDecisionNotice,
  getClosedRoundFeedbackNotice,
  getDecisionLockedNotice,
  priorityLabel,
  priorityTone,
} from './reviewHelpers';

const SELECT_CLASS =
  'mt-1.5 h-12 w-full rounded-button border border-line-control bg-raised px-3 text-body font-normal text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus';

const INPUT_CLASS =
  'mt-1.5 h-12 w-full rounded-button border border-line-control bg-raised px-3 text-body font-normal text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus';

const TEXTAREA_CLASS =
  'mt-1.5 w-full rounded-button border border-line-control bg-raised p-3 text-body font-normal text-text outline-hidden placeholder:text-muted focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus';

export interface ReviewerCardProps {
  submission: EnrichedSubmissionSummary;
  activeActor: ActorIdentity;
  allowedTransitions: SubmissionTransitionTrigger[];
  isTransitioning: boolean;
  onAssignToMe(): void;
  onRequestArchive(): void;
}

export function ReviewerCard({
  submission,
  activeActor,
  allowedTransitions,
  isTransitioning,
  onAssignToMe,
  onRequestArchive,
}: ReviewerCardProps) {
  const canAssign = submission.assignedReviewerUserId !== activeActor.userId;
  const canArchive = allowedTransitions.includes('archive_submission');

  return (
    <section className="flex flex-col gap-3 rounded-panel bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-heading font-bold text-text">Reviewer</h2>
        <span className="text-label text-muted">{submission.assignedReviewerName || 'Unassigned'}</span>
      </div>

      {(canAssign || canArchive) && (
        <div className="flex flex-wrap gap-2">
          {canAssign && (
            <Button size="small" isDisabled={isTransitioning} onPress={onAssignToMe}>
              <UserCheck aria-hidden className="size-4" />
              {STAFF_REVIEW.assignToMe}
            </Button>
          )}
          {canArchive && (
            <Button size="small" variant="quiet" isDisabled={isTransitioning} onPress={onRequestArchive}>
              <Archive aria-hidden className="size-4" />
              Archive
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

export interface FeedbackComposerPanelProps {
  formRef?: RefObject<HTMLFormElement | null>;
  descriptionRef?: RefObject<HTMLTextAreaElement | null>;
  submissionState: SubmissionWorkflowState;
  isClosedRound: boolean;
  section: FeedbackSection;
  category: StructuredFeedbackCategory;
  priority: FeedbackPriority;
  entityLabel: string;
  description: string;
  correction: string;
  isSaving: boolean;
  error: string | null;
  needsRefresh?: boolean;
  isRefreshing?: boolean;
  status: string | null;
  inSheet?: boolean;
  onSectionChange(value: FeedbackSection): void;
  onCategoryChange(value: StructuredFeedbackCategory): void;
  onPriorityChange(value: FeedbackPriority): void;
  onDescriptionChange(value: string): void;
  onCorrectionChange(value: string): void;
  onClearTarget(): void;
  onRefresh?(): void;
  onSubmit(event: FormEvent<HTMLFormElement>): void;
}

export function FeedbackComposerPanel({
  formRef,
  descriptionRef,
  submissionState,
  isClosedRound,
  section,
  category,
  priority,
  entityLabel,
  description,
  correction,
  isSaving,
  error,
  needsRefresh,
  isRefreshing,
  status,
  inSheet,
  onSectionChange,
  onCategoryChange,
  onPriorityChange,
  onDescriptionChange,
  onCorrectionChange,
  onClearTarget,
  onRefresh,
  onSubmit,
}: FeedbackComposerPanelProps) {
  if (isClosedRound) {
    return (
      <section
        aria-labelledby={inSheet ? undefined : 'staff-feedback-title'}
        aria-label={inSheet ? STAFF_REVIEW.addFeedback : undefined}
        data-testid="staff-feedback-composer"
        className={inSheet ? 'flex min-w-0 flex-col gap-3' : 'flex min-w-0 flex-col gap-3 rounded-panel bg-surface p-5'}
      >
        {!inSheet && (
          <h2 id="staff-feedback-title" className="text-heading font-bold text-text">
            {STAFF_REVIEW.addFeedback}
          </h2>
        )}
        <div
          role="status"
          data-testid="feedback-closed-round-notice"
          className="flex items-start gap-2.5 rounded-card bg-wash p-3 text-label text-text"
        >
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
          <p>{getClosedRoundFeedbackNotice(submissionState)}</p>
        </div>
      </section>
    );
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      aria-labelledby={inSheet ? undefined : 'staff-feedback-title'}
      aria-label={inSheet ? 'Add feedback form' : undefined}
      data-testid="staff-feedback-composer"
      className={
        inSheet ? 'flex min-w-0 flex-col gap-4' : 'scroll-mt-6 flex min-w-0 flex-col gap-4 rounded-panel bg-surface p-5'
      }
    >
      {!inSheet && (
        <h2 id="staff-feedback-title" className="text-heading font-bold text-text">
          {STAFF_REVIEW.addFeedback}
        </h2>
      )}

      <fieldset disabled={isSaving} className="flex min-w-0 flex-col gap-4">
        {entityLabel ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-wash p-3 text-label">
            <span className="min-w-0 text-text [overflow-wrap:anywhere]">
              Pinned to <strong>{entityLabel}</strong>
            </span>
            <Button size="small" variant="quiet" onPress={onClearTarget}>
              Clear target
            </Button>
          </div>
        ) : (
          <label className="block text-label font-semibold text-text">
            Section
            <select
              value={section}
              onChange={(event) => onSectionChange(event.target.value as FeedbackSection)}
              className={SELECT_CLASS}
            >
              {FEEDBACK_SECTION_GROUPS.map((group) => (
                <optgroup key={group.name} label={group.name}>
                  {group.items.map(({ value, label }) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}

        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          <label className="min-w-0 text-label font-semibold text-text">
            Feedback type
            <select
              value={category}
              onChange={(event) => onCategoryChange(event.target.value as StructuredFeedbackCategory)}
              className={SELECT_CLASS}
            >
              {FEEDBACK_CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          <label className="min-w-0 text-label font-semibold text-text">
            Priority
            <select
              value={priority}
              onChange={(event) => onPriorityChange(event.target.value as FeedbackPriority)}
              className={SELECT_CLASS}
            >
              {FEEDBACK_PRIORITIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block text-label font-semibold text-text">
          What needs attention?
          <textarea
            ref={descriptionRef}
            rows={3}
            required
            minLength={3}
            maxLength={2000}
            value={description}
            onChange={(event) => onDescriptionChange(event.target.value)}
            data-testid="input-staff-feedback-description"
            className={TEXTAREA_CLASS}
          />
        </label>

        <label className="block text-label font-semibold text-text">
          Suggested fix (optional)
          <input
            type="text"
            value={correction}
            maxLength={1500}
            onChange={(event) => onCorrectionChange(event.target.value)}
            data-testid="input-staff-feedback-correction"
            className={INPUT_CLASS}
          />
        </label>

        <Button
          type="submit"
          isDisabled={isSaving || description.trim().length < 3}
          data-testid="btn-submit-staff-feedback"
          className="w-full"
        >
          {isSaving ? 'Saving feedback…' : 'Save feedback'}
        </Button>
      </fieldset>

      {error && (
        <div
          role="alert"
          data-testid="feedback-error-alert"
          className="flex flex-col items-start gap-2.5 rounded-card bg-wash p-3 text-label text-danger"
        >
          <p>{error}</p>
          {needsRefresh && onRefresh && (
            <Button size="small" onPress={onRefresh} isDisabled={isRefreshing}>
              <RefreshCw aria-hidden className="size-4" />
              {STAFF_REVIEW.refresh}
            </Button>
          )}
        </div>
      )}
      {status && (
        <p role="status" className="text-label font-semibold text-accent">
          {status}
        </p>
      )}
    </form>
  );
}

export interface ReviewDecisionPanelProps {
  formRef?: RefObject<HTMLFormElement | null>;
  selectRef?: RefObject<HTMLSelectElement | null>;
  submissionState: SubmissionWorkflowState;
  allowedTransitions: readonly SubmissionTransitionTrigger[];
  action: ReviewDecisionAction | '';
  rationale: string;
  isSaving: boolean;
  error: string | null;
  needsRefresh?: boolean;
  isRefreshing?: boolean;
  status: string | null;
  inSheet?: boolean;
  onActionChange(value: ReviewDecisionAction | ''): void;
  onRationaleChange(value: string): void;
  onRefresh?(): void;
  onSubmit(event: FormEvent<HTMLFormElement>): void;
}

export function ReviewDecisionPanel({
  formRef,
  selectRef,
  submissionState,
  allowedTransitions,
  action,
  rationale,
  isSaving,
  error,
  needsRefresh,
  isRefreshing,
  status,
  inSheet,
  onActionChange,
  onRationaleChange,
  onRefresh,
  onSubmit,
}: ReviewDecisionPanelProps) {
  const allowedOptions = getAllowedDecisionOptions(allowedTransitions);
  const commentOnly = allowedOptions.length === 1 && allowedOptions[0][0] === 'comment_only';
  const selectedAction = commentOnly ? 'comment_only' : action;

  if (allowedOptions.length === 0) {
    return (
      <section
        aria-labelledby={inSheet ? undefined : 'staff-decision-title'}
        aria-label={inSheet ? STAFF_REVIEW.reviewDecision : undefined}
        data-testid="staff-decision-panel"
        className={inSheet ? 'flex min-w-0 flex-col gap-3' : 'flex min-w-0 flex-col gap-3 rounded-panel bg-surface p-5'}
      >
        {!inSheet && (
          <h2 id="staff-decision-title" className="text-heading font-bold text-text">
            {STAFF_REVIEW.reviewDecision}
          </h2>
        )}
        <div
          role="status"
          data-testid="decision-closed-round-notice"
          className="flex items-start gap-2.5 rounded-card bg-wash p-3 text-label text-text"
        >
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
          <p>{getClosedRoundDecisionNotice(submissionState)}</p>
        </div>
      </section>
    );
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      aria-labelledby={inSheet ? undefined : 'staff-decision-title'}
      aria-label={inSheet ? 'Review decision form' : undefined}
      data-testid="staff-decision-panel"
      className={
        inSheet ? 'flex min-w-0 flex-col gap-4' : 'scroll-mt-6 flex min-w-0 flex-col gap-4 rounded-panel bg-surface p-5'
      }
    >
      {!inSheet && (
        <h2 id="staff-decision-title" className="text-heading font-bold text-text">
          {STAFF_REVIEW.reviewDecision}
        </h2>
      )}

      {commentOnly && (
        <div
          role="status"
          data-testid="review-decision-locked-notice"
          className="flex items-start gap-2.5 rounded-card bg-wash p-3 text-label text-text"
        >
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
          <p>{getDecisionLockedNotice(submissionState)}</p>
        </div>
      )}

      <fieldset disabled={isSaving} className="flex min-w-0 flex-col gap-4">
        <label className="block text-label font-semibold text-text">
          Outcome
          <select
            ref={selectRef}
            value={selectedAction}
            required
            onChange={(event) => onActionChange(event.target.value as ReviewDecisionAction | '')}
            data-testid="select-review-decision"
            className={SELECT_CLASS}
          >
            {!commentOnly && <option value="">Choose an outcome</option>}
            {allowedOptions.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        {selectedAction === 'staff_accepted' && (
          <div className="flex items-start gap-2.5 rounded-card bg-wash p-3 text-label text-text">
            <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-text" />
            <p>{STAFF_REVIEW.acceptWarning}</p>
          </div>
        )}

        <label className="block text-label font-semibold text-text">
          Reason for your decision
          <textarea
            rows={3}
            required
            minLength={3}
            maxLength={2000}
            value={rationale}
            placeholder={commentOnly ? STAFF_REVIEW.commentOnlyPlaceholder : undefined}
            onChange={(event) => onRationaleChange(event.target.value)}
            data-testid="input-review-decision-rationale"
            className={TEXTAREA_CLASS}
          />
        </label>

        <Button
          type="submit"
          isDisabled={isSaving || !selectedAction || rationale.trim().length < 3}
          data-testid="btn-record-review-decision"
          className="w-full"
        >
          {isSaving ? 'Saving decision…' : 'Save decision'}
        </Button>
      </fieldset>

      {error && (
        <div
          role="alert"
          data-testid="decision-error-alert"
          className="flex flex-col items-start gap-2.5 rounded-card bg-wash p-3 text-label text-danger"
        >
          <p>{error}</p>
          {needsRefresh && onRefresh && (
            <Button size="small" onPress={onRefresh} isDisabled={isRefreshing}>
              <RefreshCw aria-hidden className="size-4" />
              {STAFF_REVIEW.refresh}
            </Button>
          )}
        </div>
      )}
      {status && (
        <p role="status" className="text-label font-semibold text-accent">
          {status}
        </p>
      )}
    </form>
  );
}

export interface FeedbackListPanelProps {
  feedbackItems: StructuredFeedbackItem[];
  verifyingId: string | null;
  onVerify(feedbackId: string, verification: 'verified_resolved' | 'still_open'): void;
}

export function FeedbackListPanel({ feedbackItems, verifyingId, onVerify }: FeedbackListPanelProps) {
  return (
    <section className="flex flex-col gap-3 rounded-panel bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-heading font-bold text-text">Notes ({feedbackItems.length})</h2>
      </div>

      {feedbackItems.length === 0 ? (
        <p className="text-label text-muted">{STAFF_REVIEW.noFeedbackYet}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {feedbackItems.map((fb) => (
            <li key={fb.id} className="flex flex-col gap-2.5 rounded-card bg-wash p-4 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusChip tone={priorityTone(fb.priority)}>{priorityLabel(fb.priority)}</StatusChip>
                <StatusChip tone={feedbackStatusTone(fb.status)}>{feedbackStatusLabel(fb.status)}</StatusChip>
              </div>

              <p className="font-mono text-meta text-muted">{fb.entityCodeOrLabel || fb.sectionId}</p>

              <p className="text-label text-text">{fb.description}</p>

              {fb.requestedCorrection && (
                <p className="text-label text-muted">
                  <strong className="text-text">Suggested fix:</strong> {fb.requestedCorrection}
                </p>
              )}

              {fb.customerResponseText && (
                <div className="rounded-chip bg-surface p-3 text-label text-text">
                  <p className="font-mono text-meta text-muted">Customer reply</p>
                  <p>{fb.customerResponseText}</p>
                </div>
              )}

              <div className="flex justify-end pt-1">
                {fb.reviewerVerificationStatus !== 'verified_resolved' ? (
                  <Button
                    size="small"
                    isDisabled={verifyingId === fb.id}
                    data-testid={`btn-verify-feedback-${fb.id}`}
                    onPress={() => onVerify(fb.id, 'verified_resolved')}
                  >
                    <CheckCircle2 aria-hidden className="size-4" />
                    Verify resolved
                  </Button>
                ) : (
                  <Button
                    size="small"
                    variant="quiet"
                    isDisabled={verifyingId === fb.id}
                    onPress={() => onVerify(fb.id, 'still_open')}
                  >
                    <RotateCcw aria-hidden className="size-4" />
                    Reopen
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function DecisionHistoryPanel({ decisions }: { decisions: SubmissionReviewDecisionRecord[] }) {
  return (
    <section className="flex flex-col gap-3 rounded-panel bg-surface p-5">
      <h2 className="text-heading font-bold text-text">Decision history ({decisions.length})</h2>
      {decisions.length === 0 ? (
        <p className="text-label text-muted">{STAFF_REVIEW.noDecisionsYet}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {decisions.map((decision) => (
            <li key={decision.id} className="flex flex-col gap-1 rounded-card bg-wash p-4 [overflow-wrap:anywhere]">
              <p className="text-label font-bold text-text">{formatDecisionLabel(decision.decision)}</p>
              <p className="font-mono text-meta text-muted">
                {submissionStateShortLabel(decision.fromState)} → {submissionStateShortLabel(decision.toState)}
              </p>
              <p className="text-label text-text">{decision.rationale}</p>
              <p className="font-mono text-meta text-muted tabular-nums">
                {decision.reviewerName} ·{' '}
                <time dateTime={decision.createdAt}>{new Date(decision.createdAt).toLocaleString()}</time>
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
