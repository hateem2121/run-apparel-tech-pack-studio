import { mapDecisionActionToTrigger, type SubmissionTransitionTrigger } from '../../domain/submissionStateMachine';
import type {
  DrawingFeedbackReference,
  FeedbackEntityType,
  FeedbackPriority,
  FeedbackSection,
  ReviewDecisionAction,
  StaffQueueFilterInput,
  StructuredFeedbackCategory,
  StructuredFeedbackItem,
  SubmissionReviewDecisionRecord,
  SubmissionWorkflowState,
} from '../../domain/submissionWorkflowSchemas';
import { ApiRequestError } from '../../services/apiClient';
import type { StatusTone } from '../components/StatusChip';
import { STAFF_REVIEW } from '../copy/terms';
import { groupByStep, STEP_OF_FEEDBACK_SECTION, stepName } from '../editor/steps';

export type PinFeedbackInput = {
  category: StructuredFeedbackCategory;
  sectionId: FeedbackSection;
  entityType: FeedbackEntityType;
  entityId?: string | null;
  entityCodeOrLabel: string;
  drawingRef?: DrawingFeedbackReference | null;
};

export type SaveAttempt = { input: string; key: string };

export function keyForSaveAttempt(previous: SaveAttempt | null, input: object): SaveAttempt {
  const request = JSON.stringify(input);
  if (previous?.input === request) return previous;
  const key = Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) =>
    value.toString(16).padStart(8, '0'),
  ).join('');
  return { input: request, key };
}

export type ReviewSectionTab =
  | 'overview'
  | 'measurements'
  | 'materials_bom'
  | 'construction'
  | 'drawings'
  | 'colorways_artwork'
  | 'labels_packaging_quality'
  | 'factory_overlay'
  | 'attachments'
  | 'compare';

export const QUEUE_STATUS_OPTIONS: ReadonlyArray<readonly [StaffQueueFilterInput['state'], string]> = [
  ['all', 'All submissions'],
  ['active_queue', 'Active reviews'],
  ['submitted_awaiting_review', 'Awaiting review'],
  ['in_technical_review', 'In review'],
  ['revision_requested', 'Changes requested'],
  ['staff_accepted', 'Staff accepted'],
  ['withdrawn', 'Withdrawn'],
  ['superseded', 'Replaced by a newer round'],
  ['archived', 'Archived'],
];

export const QUEUE_ASSIGNMENT_OPTIONS: ReadonlyArray<readonly [StaffQueueFilterInput['assignment'], string]> = [
  ['all', 'All reviewers'],
  ['unassigned', 'Unassigned'],
  ['assigned_to_me', 'Assigned to me'],
];

export const QUEUE_SORT_OPTIONS: ReadonlyArray<readonly [StaffQueueFilterInput['sortBy'], string]> = [
  ['priority_default', 'Review order'],
  ['submitted_desc', 'Newest first'],
  ['submitted_asc', 'Oldest first'],
  ['updated_desc', 'Recently updated'],
];

export const INITIAL_QUEUE_FILTER: StaffQueueFilterInput = {
  search: '',
  state: 'all',
  organizationId: 'all',
  categoryId: 'all',
  assignment: 'all',
  sortBy: 'priority_default',
  page: 1,
  pageSize: 20,
};

export const FEEDBACK_CATEGORIES: ReadonlyArray<{ value: StructuredFeedbackCategory; label: string }> = [
  { value: 'measurement_clarification', label: 'Measurements' },
  { value: 'grading_correction', label: 'Size grading' },
  { value: 'bom_material_clarification', label: 'Materials and parts' },
  { value: 'construction_instruction', label: 'Sewing and seams' },
  { value: 'artwork_placement', label: 'Artwork' },
  { value: 'labeling_packaging', label: 'Labels and packing' },
  { value: 'drawing_discrepancy', label: 'Drawings' },
  { value: 'missing_information', label: 'Missing detail' },
  { value: 'quality_requirement', label: 'Quality checks' },
  { value: 'general_technical_observation', label: 'General' },
];

export const FEEDBACK_PRIORITIES: ReadonlyArray<{ value: FeedbackPriority; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'critical', label: 'Critical' },
];

const FEEDBACK_SECTIONS: Record<FeedbackSection, string> = {
  general: 'General',
  overview: 'Overview',
  measurements: 'Measurements',
  grading: 'Size grading',
  materials: 'Materials',
  bom: 'Parts list',
  construction: 'Construction',
  colorways: 'Colours',
  artwork: 'Artwork',
  labels_packaging: 'Labels and packaging',
  quality: 'Quality checks',
  drawings: 'Drawings',
  attachments: 'Attachments',
};

/** The review workspace's section picker, grouped under the shared seven step names. */
export const FEEDBACK_SECTION_GROUPS = groupByStep(FEEDBACK_SECTIONS, STEP_OF_FEEDBACK_SECTION);

export const REVIEW_SECTIONS: ReadonlyArray<{ id: ReviewSectionTab; label: string; stepHint?: string }> = [
  { id: 'overview', label: 'Overview and notes', stepHint: stepName('style') },
  { id: 'measurements', label: stepName('measurements') },
  { id: 'materials_bom', label: stepName('materials') },
  { id: 'construction', label: 'Sewing and seams', stepHint: stepName('sewing') },
  { id: 'drawings', label: stepName('drawings') },
  { id: 'colorways_artwork', label: 'Colours and artwork' },
  { id: 'labels_packaging_quality', label: 'Labels, packing and quality' },
  { id: 'factory_overlay', label: 'Factory specs (RUN)' },
  { id: 'attachments', label: 'Shared files' },
  { id: 'compare', label: 'Compare rounds' },
];

export function priorityLabel(priority: FeedbackPriority): string {
  return FEEDBACK_PRIORITIES.find((item) => item.value === priority)?.label ?? priority;
}

export function priorityTone(priority: FeedbackPriority): StatusTone {
  if (priority === 'critical') return 'error';
  if (priority === 'high') return 'warning';
  return 'todo';
}

export function formatQueueIssueSummary(errors: number, warnings: number): string {
  return `${errors} missing · ${warnings} to check`;
}

export function formatQueueFeedbackSummary(open: number, total: number, files: number): string {
  const noteWord = total === 1 ? 'note' : 'notes';
  const fileWord = files === 1 ? 'file' : 'files';
  return `${open} open of ${total} ${noteWord} · ${files} ${fileWord}`;
}

export function countActiveExtraFilters(filter: StaffQueueFilterInput): number {
  let count = 0;
  if (filter.organizationId && filter.organizationId !== 'all') count += 1;
  if (filter.assignment && filter.assignment !== 'all') count += 1;
  if (filter.sortBy && filter.sortBy !== 'priority_default') count += 1;
  return count;
}

const REVIEW_DECISION_OPTIONS: ReadonlyArray<readonly [ReviewDecisionAction, string]> = [
  ['comment_only', 'Leave a comment'],
  ['revision_requested', 'Request changes'],
  ['staff_accepted', 'Accept technical review'],
];

export function isTerminalSubmissionState(state: SubmissionWorkflowState): boolean {
  return state === 'withdrawn' || state === 'superseded' || state === 'archived';
}

export function getAllowedDecisionOptions(
  allowedTransitions: readonly SubmissionTransitionTrigger[],
): ReadonlyArray<readonly [ReviewDecisionAction, string]> {
  return REVIEW_DECISION_OPTIONS.filter(([action]) => allowedTransitions.includes(mapDecisionActionToTrigger(action)));
}

export function getDecisionLockedNotice(state: SubmissionWorkflowState): string {
  if (state === 'revision_requested') return STAFF_REVIEW.decisionLockedRevision;
  return STAFF_REVIEW.decisionLockedAccepted;
}

export function getClosedRoundDecisionNotice(state: SubmissionWorkflowState): string {
  if (state === 'withdrawn') return STAFF_REVIEW.closedWithdrawnDecision;
  if (state === 'superseded') return STAFF_REVIEW.closedSupersededDecision;
  return STAFF_REVIEW.closedArchivedDecision;
}

export function getClosedRoundFeedbackNotice(state: SubmissionWorkflowState): string {
  if (state === 'withdrawn') return STAFF_REVIEW.closedWithdrawnFeedback;
  if (state === 'superseded') return STAFF_REVIEW.closedSupersededFeedback;
  return STAFF_REVIEW.closedArchivedFeedback;
}

export function classifyReviewApiError(
  err: unknown,
  context: 'action' | 'feedback' | 'decision',
  fallback: string,
): {
  kind: 'conflict' | 'invalid_transition' | 'missing_rationale' | 'generic';
  message: string;
  needsRefresh: boolean;
} {
  if (err instanceof ApiRequestError) {
    if (err.code === 'CONFLICT') {
      return {
        kind: 'conflict',
        message: STAFF_REVIEW.conflictBanner,
        needsRefresh: true,
      };
    }
    if (err.code === 'INVALID_TRANSITION') {
      const message =
        context === 'decision'
          ? STAFF_REVIEW.invalidTransitionDecision
          : context === 'feedback'
            ? STAFF_REVIEW.invalidTransitionFeedback
            : STAFF_REVIEW.invalidTransitionAction;
      return {
        kind: 'invalid_transition',
        message,
        needsRefresh: true,
      };
    }
    if (err.code === 'MISSING_RATIONALE') {
      return {
        kind: 'missing_rationale',
        message: STAFF_REVIEW.missingRationale,
        needsRefresh: false,
      };
    }
    return {
      kind: 'generic',
      message: err.status === 409 ? fallback : err.message,
      needsRefresh: false,
    };
  }
  return {
    kind: 'generic',
    message: err instanceof Error && context === 'action' ? err.message : fallback,
    needsRefresh: false,
  };
}

export function formatDecisionLabel(decision: SubmissionReviewDecisionRecord['decision']): string {
  switch (decision) {
    case 'comment_only':
      return 'Leave a comment';
    case 'revision_requested':
      return 'Request changes';
    case 'staff_accepted':
      return 'Accept technical review';
    case 'review_started':
      return 'Review started';
    case 'reassigned':
      return 'Reviewer changed';
    case 'withdrawn':
      return 'Withdrawn';
    case 'superseded':
      return 'Replaced by a newer round';
    case 'archived':
      return 'Archived';
    default:
      return String(decision).replaceAll('_', ' ');
  }
}

export function feedbackStatusLabel(status: StructuredFeedbackItem['status']): string {
  switch (status) {
    case 'open':
      return 'Open';
    case 'customer_addressed':
      return 'Customer replied';
    case 'reviewer_verified':
      return 'Verified resolved';
    case 'deferred':
      return 'Deferred';
    case 'wont_fix_explained':
      return 'Explained';
    default:
      return String(status).replaceAll('_', ' ');
  }
}

export function feedbackStatusTone(status: StructuredFeedbackItem['status']): StatusTone {
  switch (status) {
    case 'reviewer_verified':
      return 'done';
    case 'open':
      return 'warning';
    default:
      return 'todo';
  }
}

export function formatDrawingPinLabel(drawingTitle: string, x: number, y: number): string {
  return `${drawingTitle} (${x}, ${y})`;
}

export function formatMeasurementCell(value: number | null | undefined, unit: string, baseUnit: string): string {
  if (value == null) return '—';
  const suffix = unit === baseUnit ? '' : ` ${unit}`;
  return `${value}${suffix}`;
}

export function formatTolerancePair(
  minus: number | null | undefined,
  plus: number | null | undefined,
  unit: string,
  baseUnit: string,
): string {
  const suffix = unit === baseUnit ? '' : ` ${unit}`;
  const left = minus == null ? 'Missing' : `−${Math.abs(minus)}${suffix}`;
  const right = plus == null ? 'Missing' : `+${Math.abs(plus)}${suffix}`;
  return `${left} / ${right}`;
}

export function formatVerificationLabel(status: string): string {
  const words = status.replaceAll('_', ' ').trim();
  if (!words) return 'Unchecked';
  return words.charAt(0).toUpperCase() + words.slice(1);
}
