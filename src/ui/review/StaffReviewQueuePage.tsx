import { ArrowRight, RefreshCw, SlidersHorizontal, UserCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  EnrichedSubmissionSummary,
  StaffQueueFilterInput,
} from '../../domain/submissionWorkflowSchemas';
import { ApiRequestError, techPackApiClient } from '../../services/apiClient';
import type { ActorIdentity } from '../../services/contracts';
import { Button } from '../components/Button';
import { SearchField } from '../components/SearchField';
import { Select, SelectItem } from '../components/Select';
import { Sheet } from '../components/Sheet';
import { SkeletonSubmissionList } from '../components/Skeleton';
import { StatusChip } from '../components/StatusChip';
import { STAFF_REVIEW } from '../copy/terms';
import {
  factoryApprovalLabel,
  submissionStateShortLabel,
  submissionStatusTone,
} from '../editor/check/checkHelpers';
import {
  countActiveExtraFilters,
  formatQueueFeedbackSummary,
  formatQueueIssueSummary,
  INITIAL_QUEUE_FILTER,
  QUEUE_ASSIGNMENT_OPTIONS,
  QUEUE_SORT_OPTIONS,
  QUEUE_STATUS_OPTIONS,
} from './reviewHelpers';

export interface StaffReviewQueuePageProps {
  activeActor: ActorIdentity;
  onOpenSubmissionWorkspace(submissionId: string): void;
  onStatusMessage?: (type: 'success' | 'error', message: string) => void;
}

type QueueData = Awaited<ReturnType<typeof techPackApiClient.listStaffReviewQueue>>;

/**
 * Calm Paper & Ink Staff Review Queue (Plan 5, Task 2).
 * Keeps phone first screens at 15 controls or fewer by holding extra filters
 * in a clean Sheet, avoids nested borders, and keeps zero per-row primary buttons.
 */
export function StaffReviewQueuePage({
  activeActor,
  onOpenSubmissionWorkspace,
  onStatusMessage,
}: StaffReviewQueuePageProps) {
  const [filter, setFilter] = useState<StaffQueueFilterInput>(INITIAL_QUEUE_FILTER);
  const [refresh, setRefresh] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [lastResult, setLastResult] = useState<{
    key: string;
    actorKey: string;
    data: QueueData;
  } | null>(null);
  const [lastError, setLastError] = useState<{ key: string; message: string } | null>(null);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [lastAssigned, setLastAssigned] = useState<{
    id: string;
    styleName: string;
    submissionSequence: number;
  } | null>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);

  const actorKey = `${activeActor.userId}:${activeActor.organizationId}`;
  const requestKey = JSON.stringify([actorKey, filter, refresh]);
  const queue = lastResult?.key === requestKey ? lastResult.data : null;
  const previousData = lastResult?.actorKey === actorKey ? lastResult.data : null;
  const error = lastError?.key === requestKey ? lastError.message : null;
  const isLoading = !queue && error === null;
  const extraFilterCount = countActiveExtraFilters(filter);
  const hasAnyFilter =
    Boolean(filter.search?.trim()) || filter.state !== 'all' || extraFilterCount > 0;

  useEffect(() => {
    let relevant = true;
    const timer = window.setTimeout(
      () => {
        techPackApiClient
          .listStaffReviewQueue({ ...filter, search: filter.search?.trim() })
          .then(
            data => {
              if (relevant) setLastResult({ key: requestKey, actorKey, data });
            },
            err => {
              if (relevant) {
                setLastError({
                  key: requestKey,
                  message: err instanceof ApiRequestError ? err.message : '',
                });
              }
            },
          );
      },
      filter.search?.trim() ? 220 : 0,
    );
    return () => {
      relevant = false;
      window.clearTimeout(timer);
    };
  }, [actorKey, filter, requestKey]);

  const applyFilters = (changes: Partial<StaffQueueFilterInput>) => {
    setFilter(previous => ({ ...previous, ...changes, page: 1 }));
    setRefresh(previous => previous + 1);
  };

  const changePage = (page: number) => {
    setFilter(previous => ({ ...previous, page }));
    setRefresh(previous => previous + 1);
    resultsHeading.current?.focus();
  };

  const assignToMe = async (submission: EnrichedSubmissionSummary) => {
    setAssigningId(submission.id);
    try {
      await techPackApiClient.assignSubmissionReviewer(submission.id, {
        reviewerUserId: activeActor.userId,
        reviewerName: activeActor.displayName,
        note: 'Self-assigned from RUN APPAREL Technical Review Queue',
        expectedStateVersion: submission.stateVersion,
      });
      setLastAssigned({
        id: submission.id,
        styleName: submission.styleName,
        submissionSequence: submission.submissionSequence,
      });
      setRefresh(previous => previous + 1);
      onStatusMessage?.(
        'success',
        `Submission #${submission.submissionSequence} was assigned to you.`,
      );
    } catch (err) {
      onStatusMessage?.(
        'error',
        err instanceof ApiRequestError
          ? err.message
          : 'We could not assign this round. Refresh the list to check who is reviewing it.',
      );
    } finally {
      setAssigningId(null);
    }
  };

  return (
    <section
      data-testid="staff-review-queue"
      className="mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-6 rounded-panel bg-bg p-4 font-display text-body text-text sm:p-8"
    >
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-[28px] leading-tight font-bold text-text">
            {STAFF_REVIEW.queueTitle}
          </h1>
          <p className="max-w-prose text-[15px] text-muted">{STAFF_REVIEW.queueHelp}</p>
        </div>
        <Button
          size="small"
          variant="quiet"
          isDisabled={isLoading}
          onPress={() => setRefresh(previous => previous + 1)}
        >
          <RefreshCw aria-hidden className="size-4" />
          {isLoading ? STAFF_REVIEW.refreshing : STAFF_REVIEW.refresh}
        </Button>
      </header>

      {/* Calm Filter Band */}
      <div className="flex flex-col gap-4 rounded-panel bg-surface p-5">
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_16rem_auto]">
          <div className="min-w-0">
            <SearchField
              label={STAFF_REVIEW.searchLabel}
              value={filter.search ?? ''}
              onChange={search => applyFilters({ search })}
              placeholder={STAFF_REVIEW.searchPlaceholder}
              inputTestId="input-queue-search"
            />
          </div>

          <div className="min-w-0">
            <Select
              label={STAFF_REVIEW.statusLabel}
              value={filter.state ?? 'all'}
              onChange={key =>
                key && applyFilters({ state: String(key) as StaffQueueFilterInput['state'] })
              }
            >
              {QUEUE_STATUS_OPTIONS.map(([value, label]) => (
                <SelectItem key={value} id={value}>
                  {label}
                </SelectItem>
              ))}
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onPress={() => setFiltersOpen(true)}>
              <SlidersHorizontal aria-hidden className="size-4" />
              {extraFilterCount > 0
                ? `${STAFF_REVIEW.moreFilters} (${extraFilterCount})`
                : STAFF_REVIEW.moreFilters}
            </Button>
            {hasAnyFilter && (
              <Button variant="quiet" onPress={() => applyFilters(INITIAL_QUEUE_FILTER)}>
                {STAFF_REVIEW.clearFilters}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Results List */}
      <section aria-labelledby="review-results-heading" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="review-results-heading"
            ref={resultsHeading}
            tabIndex={-1}
            className="scroll-mt-24 text-[18px] font-bold text-text outline-hidden"
          >
            Submissions
          </h2>
          <p role="status" className="font-mono text-[13px] text-muted tabular-nums">
            {isLoading && 'Loading submissions…'}
            {queue &&
              `${queue.totalCount} ${queue.totalCount === 1 ? 'submission' : 'submissions'}`}
          </p>
        </div>

        {lastAssigned && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash px-4 py-3 text-[15px] text-text"
          >
            <span>
              Assigned <strong>{lastAssigned.styleName}</strong> (Submission #{lastAssigned.submissionSequence}) to you.
            </span>
            <div className="flex items-center gap-2">
              <Button size="small" onPress={() => onOpenSubmissionWorkspace(lastAssigned.id)}>
                {STAFF_REVIEW.openReview}
              </Button>
              <Button size="small" variant="quiet" onPress={() => setLastAssigned(null)}>
                Dismiss
              </Button>
            </div>
          </div>
        )}

        {error !== null && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-panel bg-wash p-5">
            <div className="flex flex-col gap-1 text-[15px] text-danger">
              <p className="font-semibold">We could not load the review queue.</p>
              {error && <p>{error}</p>}
            </div>
            <Button size="small" onPress={() => setRefresh(previous => previous + 1)}>
              Try again
            </Button>
          </div>
        )}

        {isLoading && (
          <div aria-busy="true">
            <SkeletonSubmissionList />
          </div>
        )}

        {queue?.items.length === 0 && (
          <div className="flex flex-col items-start gap-3 rounded-panel bg-surface p-6">
            <h3 className="text-[18px] font-bold text-text">{STAFF_REVIEW.emptyTitle}</h3>
            <p className="text-[15px] text-muted">{STAFF_REVIEW.emptyHelp}</p>
            {hasAnyFilter && (
              <Button size="small" onPress={() => applyFilters(INITIAL_QUEUE_FILTER)}>
                {STAFF_REVIEW.clearFilters}
              </Button>
            )}
          </div>
        )}

        {!!queue?.items.length && (
          <ul aria-label="Review results" className="flex flex-col gap-3">
            {queue.items.map(submission => (
              <li
                key={submission.id}
                data-testid={`queue-row-${submission.id}`}
                className="flex flex-col gap-4 rounded-panel bg-surface p-5 [overflow-wrap:anywhere] lg:flex-row lg:items-start lg:justify-between"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[18px] font-bold text-text">{submission.styleName}</h3>
                    <StatusChip tone={submissionStatusTone(submission.submissionState)}>
                      {submissionStateShortLabel(submission.submissionState)}
                    </StatusChip>
                    {submission.previousSubmissionId && (
                      <StatusChip tone="todo">Resubmission</StatusChip>
                    )}
                  </div>

                  <p className="font-mono text-[13px] text-muted tabular-nums">
                    {submission.styleCode} · Submission #{submission.submissionSequence} · Rev{' '}
                    {submission.submittedRevision}
                  </p>

                  <p className="text-[15px] text-muted">
                    {submission.organizationName} · {submission.submittedByName} ·{' '}
                    <time dateTime={submission.submittedAt}>
                      {new Date(submission.submittedAt).toLocaleString()}
                    </time>
                  </p>

                  <p className="text-[15px] text-muted">
                    {factoryApprovalLabel(submission.factoryApprovalStatus)} ·{' '}
                    {formatQueueIssueSummary(
                      submission.validationErrorsCount,
                      submission.validationWarningsCount,
                    )}{' '}
                    ·{' '}
                    {formatQueueFeedbackSummary(
                      submission.openFeedbackCount,
                      submission.totalFeedbackCount,
                      submission.frozenAssetsCount,
                    )}
                  </p>

                  {submission.assignedReviewerUserId && (
                    <p className="text-[15px] font-semibold text-text">
                      Reviewer: {submission.assignedReviewerName || 'Assigned'}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    data-testid={`btn-open-review-workspace-${submission.id}`}
                    onPress={() => onOpenSubmissionWorkspace(submission.id)}
                  >
                    {STAFF_REVIEW.openReview}
                    <ArrowRight aria-hidden className="size-4" />
                  </Button>
                  {!submission.assignedReviewerUserId && (
                    <Button
                      variant="quiet"
                      isDisabled={Boolean(assigningId)}
                      onPress={() => void assignToMe(submission)}
                    >
                      <UserCheck aria-hidden className="size-4" />
                      {assigningId === submission.id
                        ? STAFF_REVIEW.assigning
                        : STAFF_REVIEW.assignToMe}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {queue && queue.totalPages > 1 && (
          <nav
            aria-label="Review list pages"
            className="flex flex-wrap items-center justify-between gap-3 rounded-panel bg-surface p-4"
          >
            <p className="font-mono text-[13px] text-muted tabular-nums">
              Page {queue.page} of {queue.totalPages}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="small"
                isDisabled={queue.page <= 1}
                onPress={() => changePage(queue.page - 1)}
              >
                Previous
              </Button>
              <Button
                size="small"
                isDisabled={queue.page >= queue.totalPages}
                onPress={() => changePage(queue.page + 1)}
              >
                Next
              </Button>
            </div>
          </nav>
        )}
      </section>

      {/* More Filters Drawer */}
      <Sheet
        title={STAFF_REVIEW.moreFilters}
        width="narrow"
        isOpen={filtersOpen}
        onOpenChange={setFiltersOpen}
      >
        <div className="flex flex-col gap-5">
          <Select
            label={STAFF_REVIEW.companyLabel}
            value={filter.organizationId ?? 'all'}
            onChange={key => key && applyFilters({ organizationId: String(key) })}
          >
            <SelectItem id="all">All companies</SelectItem>
            {(previousData?.organizations ?? []).map(company => (
              <SelectItem key={company.organizationId} id={company.organizationId}>
                {company.organizationName}
              </SelectItem>
            ))}
          </Select>

          <Select
            label={STAFF_REVIEW.reviewerLabel}
            value={filter.assignment ?? 'all'}
            onChange={key =>
              key &&
              applyFilters({ assignment: String(key) as StaffQueueFilterInput['assignment'] })
            }
          >
            {QUEUE_ASSIGNMENT_OPTIONS.map(([value, label]) => (
              <SelectItem key={value} id={value}>
                {label}
              </SelectItem>
            ))}
          </Select>

          <Select
            label={STAFF_REVIEW.sortLabel}
            value={filter.sortBy ?? 'priority_default'}
            onChange={key =>
              key && applyFilters({ sortBy: String(key) as StaffQueueFilterInput['sortBy'] })
            }
          >
            {QUEUE_SORT_OPTIONS.map(([value, label]) => (
              <SelectItem key={value} id={value}>
                {label}
              </SelectItem>
            ))}
          </Select>

          {previousData?.priorityPolicySummary && (
            <details className="rounded-card bg-wash px-4 py-1">
              <summary className="flex min-h-11 cursor-pointer items-center text-[15px] font-semibold text-text">
                How review order works
              </summary>
              <p className="pb-3 text-[15px] text-muted">{previousData.priorityPolicySummary}</p>
            </details>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button
              variant="quiet"
              isDisabled={!hasAnyFilter}
              onPress={() => applyFilters(INITIAL_QUEUE_FILTER)}
            >
              {STAFF_REVIEW.clearFilters}
            </Button>
            <Button variant="primary" onPress={() => setFiltersOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      </Sheet>
    </section>
  );
}
