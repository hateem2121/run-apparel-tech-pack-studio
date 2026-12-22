import { ArrowLeft, Download, FileText, Lock, MessageSquarePlus, MessagesSquare, Play, RefreshCw } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '../../components/useMediaQuery';
import type { TechPackProject } from '../../domain/schemas';
import type { SubmissionTransitionTrigger } from '../../domain/submissionStateMachine';
import type {
  DrawingFeedbackReference,
  EnrichedSubmissionSummary,
  FeedbackEntityType,
  FeedbackPriority,
  FeedbackSection,
  ReviewDecisionAction,
  StructuredFeedbackCategory,
  StructuredFeedbackItem,
  SubmissionFrozenAsset,
  SubmissionReviewDecisionRecord,
} from '../../domain/submissionWorkflowSchemas';
import type { ValidationReadinessReport } from '../../domain/validationEngine';
import { techPackApiClient } from '../../services/apiClient';
import { downloadBase64File } from '../../services/browserDownload';
import type { ActorIdentity } from '../../services/contracts';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { Sheet } from '../components/Sheet';
import { StatusChip } from '../components/StatusChip';
import { STAFF_REVIEW } from '../copy/terms';
import { factoryApprovalLabel, submissionStateShortLabel, submissionStatusTone } from '../editor/check/checkHelpers';
import { SubmittedReadingCopyAction } from '../editor/check/SubmittedReadingCopyAction';
import {
  DecisionHistoryPanel,
  FeedbackComposerPanel,
  FeedbackListPanel,
  ReviewDecisionPanel,
  ReviewerCard,
} from './ReviewActionRail';
import { ReviewSnapshotPanels } from './ReviewSnapshotPanels';
import {
  classifyReviewApiError,
  getAllowedDecisionOptions,
  isTerminalSubmissionState,
  keyForSaveAttempt,
  type PinFeedbackInput,
  REVIEW_SECTIONS,
  type ReviewSectionTab,
  type SaveAttempt,
} from './reviewHelpers';

export interface StaffReviewWorkspacePageProps {
  submissionId: string;
  activeActor: ActorIdentity;
  onBackToQueue: () => void;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
}

type SubmissionDetail = {
  submission: EnrichedSubmissionSummary;
  snapshotProject: TechPackProject;
  frozenAssets: SubmissionFrozenAsset[];
  decisions: SubmissionReviewDecisionRecord[];
  feedbackItems: StructuredFeedbackItem[];
  validationReport: ValidationReadinessReport;
  allowedTransitions: SubmissionTransitionTrigger[];
  siblingSubmissions: EnrichedSubmissionSummary[];
};

/**
 * Calm Paper & Ink Staff Review Workspace (Plan 5, Task 3).
 * Paints its own bg-bg ground, limits the screen to one primary action (Start review when awaiting),
 * keeps phones at 15 or fewer first-screen controls by holding Feedback / Decision / Notes in Sheets,
 * confirms Archive with a Paper & Ink Dialog, and keeps Technical Review strictly separate from
 * Factory Approval.
 */
export function StaffReviewWorkspacePage({
  submissionId,
  activeActor,
  onBackToQueue,
  onStatusMessage,
}: StaffReviewWorkspacePageProps) {
  const [detail, setDetail] = useState<SubmissionDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [stateRecoveryBanner, setStateRecoveryBanner] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ReviewSectionTab>('overview');
  const [compactSheet, setCompactSheet] = useState<'feedback' | 'decision' | 'notes' | null>(null);
  const [archiveDialogOpen, setArchiveDialogOpen] = useState(false);

  const compact = useMediaQuery('(max-width: 1023px)');
  const feedbackFormRef = useRef<HTMLFormElement>(null);
  const feedbackDescRef = useRef<HTMLTextAreaElement>(null);
  const decisionFormRef = useRef<HTMLFormElement>(null);
  const decisionSelectRef = useRef<HTMLSelectElement>(null);
  const feedbackAttempt = useRef<SaveAttempt | null>(null);
  const decisionAttempt = useRef<SaveAttempt | null>(null);

  // Feedback Composer State
  const [fbCategory, setFbCategory] = useState<StructuredFeedbackCategory>('general_technical_observation');
  const [fbPriority, setFbPriority] = useState<FeedbackPriority>('normal');
  const [fbSection, setFbSection] = useState<FeedbackSection>('general');
  const [fbEntityType, setFbEntityType] = useState<FeedbackEntityType>('none');
  const [fbEntityId, setFbEntityId] = useState<string | null>(null);
  const [fbEntityLabel, setFbEntityLabel] = useState('');
  const [fbDrawingRef, setFbDrawingRef] = useState<DrawingFeedbackReference | null>(null);
  const [fbDescription, setFbDescription] = useState('');
  const [fbCorrection, setFbCorrection] = useState('');
  const [isCreatingFeedback, setIsCreatingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackNeedsRefresh, setFeedbackNeedsRefresh] = useState(false);
  const [feedbackStatus, setFeedbackStatus] = useState<string | null>(null);

  // Review Decision State
  const [decisionAction, setDecisionAction] = useState<ReviewDecisionAction | ''>('');
  const [decisionRationale, setDecisionRationale] = useState('');
  const [isRecordingDecision, setIsRecordingDecision] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [decisionNeedsRefresh, setDecisionNeedsRefresh] = useState(false);
  const [decisionStatus, setDecisionStatus] = useState<string | null>(null);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await techPackApiClient.getSubmissionDetail(submissionId);
      setDetail(res);
      setConflictBanner(null);
      setStateRecoveryBanner(null);
      setFeedbackError(null);
      setFeedbackNeedsRefresh(false);
      setDecisionError(null);
      setDecisionNeedsRefresh(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not open this sent copy.');
    } finally {
      setIsLoading(false);
    }
  }, [submissionId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleActionConflict = (err: unknown, fallback: string) => {
    const classified = classifyReviewApiError(err, 'action', fallback);
    if (classified.kind === 'conflict') {
      setStateRecoveryBanner(null);
      setConflictBanner(classified.message);
      return;
    }
    if (classified.kind === 'invalid_transition') {
      setConflictBanner(null);
      setStateRecoveryBanner(classified.message);
      return;
    }
    onStatusMessage?.('error', classified.message);
  };

  const focusDesktopForm = (form: HTMLFormElement | null, field: HTMLElement | null) => {
    form?.scrollIntoView({ block: 'start' });
    field?.focus({ preventScroll: true });
  };

  const openFeedbackTarget = () => {
    if (compact) {
      setCompactSheet('feedback');
      return;
    }
    focusDesktopForm(feedbackFormRef.current, feedbackDescRef.current);
  };

  const openDecisionTarget = () => {
    if (compact) {
      setCompactSheet('decision');
      return;
    }
    focusDesktopForm(decisionFormRef.current, decisionSelectRef.current);
  };

  const clearFeedbackTarget = () => {
    setFbSection('general');
    setFbCategory('general_technical_observation');
    setFbEntityType('none');
    setFbEntityId(null);
    setFbEntityLabel('');
    setFbDrawingRef(null);
  };

  const pinFeedbackTarget = (params: PinFeedbackInput) => {
    if (isCreatingFeedback || (detail && isTerminalSubmissionState(detail.submission.submissionState))) return;
    setFbCategory(params.category);
    setFbSection(params.sectionId);
    setFbEntityType(params.entityType);
    setFbEntityId(params.entityId ?? null);
    setFbEntityLabel(params.entityCodeOrLabel);
    setFbDrawingRef(params.drawingRef ?? null);
    setFeedbackStatus(null);
    openFeedbackTarget();
  };

  const handleStartReview = async () => {
    if (!detail) return;
    setIsTransitioning(true);
    try {
      await techPackApiClient.startSubmissionReview(detail.submission.id, {
        expectedStateVersion: detail.submission.stateVersion,
        idempotencyKey: `start_rev_${detail.submission.id}_v${detail.submission.stateVersion}`,
      });
      await loadDetail();
      onStatusMessage?.('success', 'Started technical review.');
    } catch (err) {
      handleActionConflict(err, 'Could not start review.');
    } finally {
      setIsTransitioning(false);
    }
  };

  const handleAssignToMe = async () => {
    if (!detail) return;
    setIsTransitioning(true);
    try {
      await techPackApiClient.assignSubmissionReviewer(detail.submission.id, {
        reviewerUserId: activeActor.userId,
        reviewerName: activeActor.displayName,
        note: 'Assigned inside Staff Technical Review Workspace',
        expectedStateVersion: detail.submission.stateVersion,
      });
      await loadDetail();
      onStatusMessage?.('success', `Assigned reviewer: ${activeActor.displayName}.`);
    } catch (err) {
      handleActionConflict(err, 'Could not assign reviewer.');
    } finally {
      setIsTransitioning(false);
    }
  };

  const handleArchiveConfirmed = async () => {
    if (!detail) return;
    setIsTransitioning(true);
    try {
      await techPackApiClient.archiveSubmission(detail.submission.id, {
        note: 'Archived from active review queue after closeout',
        expectedStateVersion: detail.submission.stateVersion,
      });
      setArchiveDialogOpen(false);
      setCompactSheet(null);
      await loadDetail();
      onStatusMessage?.('success', 'Archived this round. The locked copy stays saved.');
    } catch (err) {
      setArchiveDialogOpen(false);
      handleActionConflict(err, 'Could not archive this round.');
    } finally {
      setIsTransitioning(false);
    }
  };

  const handleCreateFeedback = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !detail ||
      isCreatingFeedback ||
      isTerminalSubmissionState(detail.submission.submissionState) ||
      fbDescription.trim().length < 3
    ) {
      return;
    }
    setIsCreatingFeedback(true);
    setFeedbackError(null);
    setFeedbackNeedsRefresh(false);
    setFeedbackStatus(null);
    const input = {
      category: fbCategory,
      priority: fbPriority,
      sectionId: fbSection,
      entityType: fbEntityType,
      entityId: fbEntityId,
      entityCodeOrLabel: fbEntityLabel.slice(0, 200),
      drawingRef: fbDrawingRef,
      description: fbDescription.trim(),
      requestedCorrection: fbCorrection.trim(),
      evidenceAssetIds: [],
    };
    try {
      feedbackAttempt.current = keyForSaveAttempt(feedbackAttempt.current, input);
      const { feedbackItem: feedback } = await techPackApiClient.createSubmissionFeedback(detail.submission.id, {
        ...input,
        idempotencyKey: feedbackAttempt.current.key,
      });
      setDetail((current) =>
        current && current.submission.id === feedback.submissionId
          ? {
              ...current,
              feedbackItems: [feedback, ...current.feedbackItems.filter((item) => item.id !== feedback.id)],
            }
          : current,
      );
      feedbackAttempt.current = null;
      setFbDescription('');
      setFbCorrection('');
      setFbPriority('normal');
      clearFeedbackTarget();
      setFeedbackStatus('Feedback saved.');
    } catch (err) {
      const classified = classifyReviewApiError(
        err,
        'feedback',
        'We could not confirm that the feedback saved. Try Save feedback again.',
      );
      if (classified.kind === 'conflict') {
        setStateRecoveryBanner(null);
        setConflictBanner(classified.message);
        setFeedbackError(null);
        setFeedbackNeedsRefresh(false);
      } else if (classified.kind === 'invalid_transition') {
        setConflictBanner(null);
        setFeedbackError(classified.message);
        setFeedbackNeedsRefresh(true);
      } else {
        setFeedbackError(classified.message);
        setFeedbackNeedsRefresh(false);
      }
    } finally {
      setIsCreatingFeedback(false);
    }
  };

  const handleVerifyFeedback = async (feedbackId: string, verification: 'verified_resolved' | 'still_open') => {
    if (!detail) return;
    setVerifyingId(feedbackId);
    try {
      await techPackApiClient.verifySubmissionFeedback(detail.submission.id, feedbackId, {
        reviewerVerificationStatus: verification,
        status: verification === 'verified_resolved' ? 'reviewer_verified' : 'open',
        note:
          verification === 'verified_resolved'
            ? 'Verified resolved during RUN APPAREL technical review.'
            : 'Reopened for further customer clarification.',
      });
      await loadDetail();
      onStatusMessage?.(
        'success',
        verification === 'verified_resolved' ? 'Feedback note marked verified resolved.' : 'Feedback note reopened.',
      );
    } catch (err) {
      onStatusMessage?.('error', err instanceof Error ? err.message : 'Could not update note.');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRecordDecision = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!detail || isRecordingDecision || decisionRationale.trim().length < 3) {
      return;
    }
    const allowedOptions = getAllowedDecisionOptions(detail.allowedTransitions);
    const resolvedAction: ReviewDecisionAction | '' =
      allowedOptions.length === 1
        ? allowedOptions[0][0]
        : allowedOptions.some(([value]) => value === decisionAction)
          ? decisionAction
          : '';
    if (!resolvedAction) {
      return;
    }
    setIsRecordingDecision(true);
    setDecisionError(null);
    setDecisionNeedsRefresh(false);
    setDecisionStatus(null);
    const input = {
      decision: resolvedAction,
      rationale: decisionRationale.trim(),
      associatedFeedbackIds: detail.feedbackItems.map((feedback) => feedback.id),
      expectedStateVersion: detail.submission.stateVersion,
    };
    try {
      decisionAttempt.current = keyForSaveAttempt(decisionAttempt.current, input);
      const result = await techPackApiClient.recordSubmissionDecision(detail.submission.id, {
        ...input,
        idempotencyKey: decisionAttempt.current.key,
      });
      setDetail((current) =>
        current && current.submission.id === result.submission.id
          ? {
              ...current,
              submission: result.submission,
              decisions: [
                result.decision,
                ...current.decisions.filter((decision) => decision.id !== result.decision.id),
              ],
            }
          : current,
      );
      decisionAttempt.current = null;
      setDecisionAction('');
      setDecisionRationale('');
      await loadDetail();
      setDecisionStatus('Decision saved.');
    } catch (err) {
      const classified = classifyReviewApiError(
        err,
        'decision',
        'We could not confirm that the decision saved. Try Save decision again.',
      );
      if (classified.kind === 'conflict') {
        setStateRecoveryBanner(null);
        setConflictBanner(classified.message);
        setDecisionError(null);
        setDecisionNeedsRefresh(false);
      } else if (classified.kind === 'invalid_transition') {
        setConflictBanner(null);
        setDecisionError(classified.message);
        setDecisionNeedsRefresh(true);
      } else if (classified.kind === 'missing_rationale') {
        setConflictBanner(null);
        setDecisionError(classified.message);
        setDecisionNeedsRefresh(false);
      } else {
        setDecisionError(classified.message);
        setDecisionNeedsRefresh(false);
      }
    } finally {
      setIsRecordingDecision(false);
    }
  };

  const handleDownloadSubmittedPdf = async () => {
    if (!detail) return;
    try {
      const res = await techPackApiClient.fetchSubmittedPdfJson(detail.submission.id);
      downloadBase64File(res.pdfBase64, 'application/pdf', res.fileName);
      onStatusMessage?.('success', `Downloaded original PDF (${res.fileName}).`);
    } catch (err) {
      onStatusMessage?.('error', err instanceof Error ? err.message : 'Failed to download original PDF.');
    }
  };

  const handleDownloadReviewSummaryPdf = async () => {
    if (!detail) return;
    try {
      const res = await techPackApiClient.fetchReviewSummaryPdfJson(detail.submission.id);
      downloadBase64File(res.pdfBase64, 'application/pdf', res.fileName);
      onStatusMessage?.('success', `Downloaded review summary PDF (${res.fileName}).`);
    } catch (err) {
      onStatusMessage?.('error', err instanceof Error ? err.message : 'Failed to generate review summary PDF.');
    }
  };

  const handleDownloadFrozenAsset = async (assetId: string) => {
    if (!detail) return;
    try {
      const res = await techPackApiClient.fetchFrozenAssetJson(detail.submission.id, assetId);
      downloadBase64File(res.contentBase64, res.asset.mimeType, res.asset.sanitizedName);
      onStatusMessage?.('success', `Downloaded shared file "${res.asset.fileName}".`);
    } catch (err) {
      onStatusMessage?.('error', err instanceof Error ? err.message : 'Failed to download shared file.');
    }
  };

  if (isLoading && !detail) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 rounded-panel bg-bg p-6 font-display text-body text-text">
        <p role="status" className="text-label text-muted">
          Opening the locked customer copy…
        </p>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col items-start gap-4 rounded-panel bg-bg p-6 font-display text-body text-text">
        <Button size="small" variant="quiet" onPress={onBackToQueue}>
          <ArrowLeft aria-hidden className="size-4" />
          {STAFF_REVIEW.backToQueue}
        </Button>
        <div role="alert" className="w-full rounded-panel bg-surface p-5 text-label text-danger">
          {error || 'We could not find this sent copy.'}
        </div>
      </div>
    );
  }

  const {
    submission,
    snapshotProject,
    frozenAssets,
    decisions,
    feedbackItems,
    validationReport,
    allowedTransitions,
    siblingSubmissions,
  } = detail;

  const canStartReview = allowedTransitions.includes('start_technical_review');
  const isClosedRound = isTerminalSubmissionState(submission.submissionState);
  const allowedDecisionOptions = getAllowedDecisionOptions(allowedTransitions);
  const effectiveDecisionAction: ReviewDecisionAction | '' =
    allowedDecisionOptions.length === 1
      ? allowedDecisionOptions[0][0]
      : allowedDecisionOptions.some(([value]) => value === decisionAction)
        ? decisionAction
        : '';

  const downloadsControl = (
    <details className="rounded-card bg-wash px-3 py-1">
      <summary className="flex min-h-11 cursor-pointer items-center text-label font-semibold text-text">
        {STAFF_REVIEW.downloads}
      </summary>
      <div className="flex flex-wrap gap-2 pb-3 pt-1">
        {submission.submittedPdfAvailable && (
          <Button
            size="small"
            data-testid="btn-download-submitted-pdf"
            onPress={() => void handleDownloadSubmittedPdf()}
          >
            <Download aria-hidden className="size-4 shrink-0" />
            {STAFF_REVIEW.originalPdf}
          </Button>
        )}
        <SubmittedReadingCopyAction
          key={submission.id}
          submissionId={submission.id}
          label={STAFF_REVIEW.readingCopy}
          onStatusMessage={onStatusMessage}
        />
        <Button
          size="small"
          data-testid="btn-download-review-summary-pdf"
          onPress={() => void handleDownloadReviewSummaryPdf()}
        >
          <FileText aria-hidden className="size-4 shrink-0" />
          {STAFF_REVIEW.reviewSummary}
        </Button>
      </div>
    </details>
  );

  const feedbackComposerProps = {
    formRef: feedbackFormRef,
    descriptionRef: feedbackDescRef,
    submissionState: submission.submissionState,
    isClosedRound,
    section: fbSection,
    category: fbCategory,
    priority: fbPriority,
    entityLabel: fbEntityLabel,
    description: fbDescription,
    correction: fbCorrection,
    isSaving: isCreatingFeedback,
    error: feedbackError,
    needsRefresh: feedbackNeedsRefresh,
    isRefreshing: isLoading,
    status: feedbackStatus,
    onSectionChange: setFbSection,
    onCategoryChange: setFbCategory,
    onPriorityChange: setFbPriority,
    onDescriptionChange: setFbDescription,
    onCorrectionChange: setFbCorrection,
    onClearTarget: clearFeedbackTarget,
    onRefresh: () => void loadDetail(),
    onSubmit: handleCreateFeedback,
  };

  const decisionPanelProps = {
    formRef: decisionFormRef,
    selectRef: decisionSelectRef,
    submissionState: submission.submissionState,
    allowedTransitions,
    action: effectiveDecisionAction,
    rationale: decisionRationale,
    isSaving: isRecordingDecision,
    error: decisionError,
    needsRefresh: decisionNeedsRefresh,
    isRefreshing: isLoading,
    status: decisionStatus,
    onActionChange: setDecisionAction,
    onRationaleChange: setDecisionRationale,
    onRefresh: () => void loadDetail(),
    onSubmit: handleRecordDecision,
  };

  return (
    <div
      data-testid="staff-review-workspace"
      className="mx-auto flex w-full min-w-0 max-w-[1440px] flex-col gap-6 rounded-panel bg-bg p-4 font-display text-body text-text sm:p-6"
    >
      {/* Workspace Header */}
      <header className="flex flex-col gap-4 rounded-panel bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="small" variant="quiet" onPress={onBackToQueue}>
            <ArrowLeft aria-hidden className="size-4" />
            {STAFF_REVIEW.backToQueue}
          </Button>
          <span className="inline-flex items-center gap-1.5 font-mono text-meta text-muted">
            <Lock aria-hidden className="size-4 shrink-0" />
            {STAFF_REVIEW.lockedCopy}
          </span>
        </div>

        <div className="flex min-w-0 flex-col gap-1.5 [overflow-wrap:anywhere]">
          <h1 className="text-display leading-tight font-bold text-text">{submission.styleName}</h1>
          <p className="font-mono text-meta text-muted tabular-nums">
            {submission.styleCode} · Submission #{submission.submissionSequence} · Rev {submission.submittedRevision} ·{' '}
            {submission.organizationName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span data-testid="review-workspace-state-badge">
            <StatusChip tone={submissionStatusTone(submission.submissionState)}>
              {submissionStateShortLabel(submission.submissionState)}
            </StatusChip>
          </span>
          <span data-testid="review-workspace-factory-approval-badge">
            <StatusChip tone={submission.factoryApprovalStatus === 'factory_approved' ? 'done' : 'warning'}>
              {factoryApprovalLabel(submission.factoryApprovalStatus)}
            </StatusChip>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canStartReview && (
            <Button
              variant="primary"
              size="small"
              isDisabled={isTransitioning}
              data-testid="btn-start-technical-review"
              onPress={() => void handleStartReview()}
            >
              <Play aria-hidden className="size-4" />
              {STAFF_REVIEW.startReview}
            </Button>
          )}
          {!isClosedRound && (
            <>
              <Button size="small" data-testid="btn-header-add-feedback" onPress={openFeedbackTarget}>
                <MessageSquarePlus aria-hidden className="size-4" />
                {STAFF_REVIEW.addFeedback}
              </Button>
              <Button size="small" data-testid="btn-header-review-decision" onPress={openDecisionTarget}>
                {STAFF_REVIEW.reviewDecision}
              </Button>
            </>
          )}
          {compact && (
            <Button size="small" variant="quiet" onPress={() => setCompactSheet('notes')}>
              <MessagesSquare aria-hidden className="size-4" />
              Notes &amp; history ({feedbackItems.length})
            </Button>
          )}
        </div>
      </header>

      {/* Conflict / State Recovery / Error Banners */}
      {conflictBanner && (
        <div
          role="alert"
          data-testid="review-conflict-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-panel bg-wash p-4 text-label text-danger"
        >
          <span>{conflictBanner}</span>
          <Button size="small" onPress={() => void loadDetail()} isDisabled={isLoading}>
            <RefreshCw aria-hidden className="size-4" />
            {STAFF_REVIEW.refresh}
          </Button>
        </div>
      )}

      {stateRecoveryBanner && (
        <div
          role="alert"
          data-testid="review-transition-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-panel bg-wash p-4 text-label text-text"
        >
          <span>{stateRecoveryBanner}</span>
          <Button size="small" onPress={() => void loadDetail()} isDisabled={isLoading}>
            <RefreshCw aria-hidden className="size-4" />
            {STAFF_REVIEW.refresh}
          </Button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-panel bg-wash p-4 text-label text-danger"
        >
          <span>Could not refresh this review. {error}</span>
          <Button size="small" onPress={() => void loadDetail()} isDisabled={isLoading}>
            Try again
          </Button>
        </div>
      )}

      {/* Main 3-Zone Workspace on xl+, 2-Column with Inline Rail on lg, Calm 1-Column + Sheets on Compact */}
      <div className="grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-[12rem_minmax(0,1fr)] xl:grid-cols-[12rem_minmax(0,1fr)_18.5rem]">
        {/* Zone 1: Section Navigation + Downloads */}
        <aside
          aria-label="Review navigation and downloads"
          className="flex min-w-0 flex-col gap-3 rounded-panel bg-surface p-4 lg:row-span-2 xl:row-span-1"
        >
          {compact ? (
            <label className="block text-label font-semibold text-text">
              Review section
              <select
                aria-label="Review section"
                value={activeTab}
                onChange={(event) => setActiveTab(event.target.value as ReviewSectionTab)}
                className="mt-1.5 h-12 w-full rounded-button border border-line-control bg-raised px-3 text-body font-normal text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {REVIEW_SECTIONS.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <nav aria-label="Review sections" className="flex flex-col gap-1">
              {REVIEW_SECTIONS.map((section) => {
                const active = activeTab === section.id;
                return (
                  <button
                    key={section.id}
                    type="button"
                    aria-pressed={active}
                    data-testid={`review-nav-${section.id}`}
                    onClick={() => setActiveTab(section.id)}
                    className={`flex min-h-11 w-full cursor-pointer items-center rounded-button px-3 py-2 text-left text-label outline-hidden transition-colors duration-(--ui) ease-ui focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus ${
                      active ? 'bg-wash font-bold text-text' : 'text-muted hover:bg-wash/60 hover:text-text'
                    }`}
                  >
                    {section.label}
                  </button>
                );
              })}
            </nav>
          )}
          {downloadsControl}
        </aside>

        {/* Zone 2: Read-Only Technical Data Sheets & Non-Destructive Drawing Overlay */}
        <section className="@container min-w-0 rounded-panel bg-surface p-5">
          <ReviewSnapshotPanels
            activeTab={activeTab}
            submission={submission}
            snapshotProject={snapshotProject}
            frozenAssets={frozenAssets}
            validationReport={validationReport}
            siblingSubmissions={siblingSubmissions}
            feedbackItems={feedbackItems}
            pendingDrawingRef={fbDrawingRef}
            canPinFeedback={!isClosedRound}
            onPinFeedback={pinFeedbackTarget}
            onDownloadFrozenAsset={(assetId) => void handleDownloadFrozenAsset(assetId)}
          />
        </section>

        {/* Zone 3: Desktop Action Rail (Reviewer, Add feedback, Decision, Notes, History) */}
        {!compact && (
          <aside
            aria-label="Review actions and history"
            className="flex min-w-0 flex-col gap-5 lg:col-start-2 xl:col-start-auto"
          >
            <ReviewerCard
              submission={submission}
              activeActor={activeActor}
              allowedTransitions={allowedTransitions}
              isTransitioning={isTransitioning}
              onAssignToMe={() => void handleAssignToMe()}
              onRequestArchive={() => setArchiveDialogOpen(true)}
            />
            <FeedbackComposerPanel {...feedbackComposerProps} />
            <ReviewDecisionPanel {...decisionPanelProps} />
            <FeedbackListPanel
              feedbackItems={feedbackItems}
              verifyingId={verifyingId}
              onVerify={(id, status) => void handleVerifyFeedback(id, status)}
            />
            <DecisionHistoryPanel decisions={decisions} />
          </aside>
        )}
      </div>

      {/* Compact (< 1024px) Drawers so phones stay calm (<= 15 first-screen controls) */}
      {compact && (
        <>
          <Sheet
            title={STAFF_REVIEW.addFeedback}
            width="narrow"
            isOpen={compactSheet === 'feedback'}
            onOpenChange={(open) => setCompactSheet(open ? 'feedback' : null)}
          >
            <FeedbackComposerPanel {...feedbackComposerProps} inSheet />
          </Sheet>

          <Sheet
            title={STAFF_REVIEW.reviewDecision}
            width="narrow"
            isOpen={compactSheet === 'decision'}
            onOpenChange={(open) => setCompactSheet(open ? 'decision' : null)}
          >
            <ReviewDecisionPanel {...decisionPanelProps} inSheet />
          </Sheet>

          <Sheet
            title="Notes & history"
            width="narrow"
            isOpen={compactSheet === 'notes'}
            onOpenChange={(open) => setCompactSheet(open ? 'notes' : null)}
          >
            <div className="flex flex-col gap-5">
              <ReviewerCard
                submission={submission}
                activeActor={activeActor}
                allowedTransitions={allowedTransitions}
                isTransitioning={isTransitioning}
                onAssignToMe={() => void handleAssignToMe()}
                onRequestArchive={() => setArchiveDialogOpen(true)}
              />
              {isClosedRound && (
                <>
                  <FeedbackComposerPanel {...feedbackComposerProps} />
                  <ReviewDecisionPanel {...decisionPanelProps} />
                </>
              )}
              <FeedbackListPanel
                feedbackItems={feedbackItems}
                verifyingId={verifyingId}
                onVerify={(id, status) => void handleVerifyFeedback(id, status)}
              />
              <DecisionHistoryPanel decisions={decisions} />
            </div>
          </Sheet>
        </>
      )}

      {/* Paper & Ink Archive Confirmation Dialog */}
      <Dialog title={STAFF_REVIEW.archiveTitle} isOpen={archiveDialogOpen} onOpenChange={setArchiveDialogOpen}>
        <div className="flex flex-col gap-5">
          <p className="text-label text-muted">{STAFF_REVIEW.archiveHelp}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="quiet" isDisabled={isTransitioning} onPress={() => setArchiveDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              isDisabled={isTransitioning}
              className="text-danger"
              onPress={() => void handleArchiveConfirmed()}
            >
              {STAFF_REVIEW.archiveConfirm}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
