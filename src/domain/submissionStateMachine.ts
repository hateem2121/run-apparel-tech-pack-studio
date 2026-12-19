import { AuditAction, WorkspaceRole } from './schemas';
import {
  EnrichedSubmissionSummary,
  ReviewDecisionAction,
  SubmissionWorkflowState,
  WorkflowNotificationEventType,
} from './submissionWorkflowSchemas';

export const SUBMISSION_STATE_MACHINE_VERSION = '1.0.0' as const;

export type SubmissionTransitionTrigger =
  | 'start_technical_review'
  | 'record_comment_only'
  | 'request_revision'
  | 'staff_accept'
  | 'withdraw_submission'
  | 'supersede_by_new_submission'
  | 'archive_submission';

export interface SubmissionTransitionRule {
  id: string;
  trigger: SubmissionTransitionTrigger;
  fromStates: SubmissionWorkflowState[];
  toState: SubmissionWorkflowState | 'preserve_current';
  permittedRoles: WorkspaceRole[];
  requiresOwningOrganization: boolean;
  requiresRationale: boolean;
  requiredConditions: string[];
  requiredMetadata: string[];
  sideEffects: string[];
  auditAction: AuditAction;
  notificationEvent: WorkflowNotificationEventType | null;
  idempotencyBehavior: string;
}

/**
 * Explicit, Versioned Submission & Technical Review State Machine (Prompt 09 §4 & §15).
 *
 * CRITICAL APPROVAL BOUNDARY (Prompt 09 §5):
 * - `staff_accepted` means ONLY that an authorized RUN APPAREL technical reviewer accepted
 *   the submitted technical specification for the defined technical review stage.
 * - It NEVER transitions `factoryApprovalStatus` to `factory_approved`.
 */
export const SUBMISSION_STATE_TRANSITIONS: SubmissionTransitionRule[] = [
  {
    id: 'tr_start_review',
    trigger: 'start_technical_review',
    fromStates: ['submitted_awaiting_review'],
    toState: 'in_technical_review',
    permittedRoles: ['staff', 'admin'],
    requiresOwningOrganization: false,
    requiresRationale: false,
    requiredConditions: [
      'Submission must be committed and in submitted_awaiting_review state.',
      'Actor must hold active RUN APPAREL Staff or Administrator role.',
    ],
    requiredMetadata: ['actorUserId', 'actorName', 'stateVersion'],
    sideEffects: [
      'Transitions submission_state to in_technical_review.',
      'Auto-assigns reviewer if unassigned.',
      'Appends review_started record to append-only submission_review_decisions.',
      'Increments state_version.',
    ],
    auditAction: 'submission.review_started',
    notificationEvent: 'review_started',
    idempotencyBehavior: 'Idempotent when same idempotencyKey is replayed; rejects stale stateVersion with 409.',
  },
  {
    id: 'tr_comment_only',
    trigger: 'record_comment_only',
    fromStates: ['submitted_awaiting_review', 'in_technical_review', 'revision_requested', 'staff_accepted'],
    toState: 'preserve_current',
    permittedRoles: ['staff', 'admin'],
    requiresOwningOrganization: false,
    requiresRationale: true,
    requiredConditions: [
      'Submission must not be withdrawn, superseded, or archived.',
      'Rationale / technical observation note must be non-empty.',
    ],
    requiredMetadata: ['actorUserId', 'rationale', 'stateVersion'],
    sideEffects: [
      'Preserves current submission_state (or advances submitted_awaiting_review -> in_technical_review if requested).',
      'Appends comment_only entry to submission_review_decisions.',
      'Increments state_version.',
    ],
    auditAction: 'submission.decision_recorded',
    notificationEvent: 'staff_feedback_added',
    idempotencyBehavior: 'Duplicate idempotencyKey returns original decision without creating duplicate records.',
  },
  {
    id: 'tr_request_revision',
    trigger: 'request_revision',
    fromStates: ['submitted_awaiting_review', 'in_technical_review'],
    toState: 'revision_requested',
    permittedRoles: ['staff', 'admin'],
    requiresOwningOrganization: false,
    requiresRationale: true,
    requiredConditions: [
      'Submission must be in submitted_awaiting_review or in_technical_review.',
      'Reviewer must provide explicit rationale (min 5 characters) describing requested changes.',
    ],
    requiredMetadata: ['actorUserId', 'rationale', 'associatedFeedbackIds', 'stateVersion'],
    sideEffects: [
      'Transitions submission_state to revision_requested.',
      'Syncs legacy review_status to revision_requested.',
      'Appends revision_requested record to submission_review_decisions.',
      'Notifies owning customer organization.',
    ],
    auditAction: 'submission.decision_recorded',
    notificationEvent: 'revision_requested',
    idempotencyBehavior: 'Duplicate idempotencyKey replays original decision without state corruption.',
  },
  {
    id: 'tr_staff_accept',
    trigger: 'staff_accept',
    fromStates: ['submitted_awaiting_review', 'in_technical_review'],
    toState: 'staff_accepted',
    permittedRoles: ['staff', 'admin'],
    requiresOwningOrganization: false,
    requiresRationale: true,
    requiredConditions: [
      'Submission must be in submitted_awaiting_review or in_technical_review.',
      'Reviewer must provide acceptance summary rationale.',
      'Does NOT confer factory_approved status.',
    ],
    requiredMetadata: ['actorUserId', 'rationale', 'stateVersion'],
    sideEffects: [
      'Transitions submission_state to staff_accepted.',
      'Explicitly keeps factory_approval_status = not_approved.',
      'Does NOT rewrite or mutate the original submitted PDF.',
      'Appends staff_accepted record to submission_review_decisions.',
      'Notifies owning customer organization.',
    ],
    auditAction: 'submission.decision_recorded',
    notificationEvent: 'staff_accepted',
    idempotencyBehavior: 'Duplicate idempotencyKey replays original decision without duplicating history.',
  },
  {
    id: 'tr_withdraw',
    trigger: 'withdraw_submission',
    fromStates: ['submitted_awaiting_review', 'revision_requested'],
    toState: 'withdrawn',
    permittedRoles: ['customer'],
    requiresOwningOrganization: true,
    requiresRationale: true,
    requiredConditions: [
      'Actor must be a Customer belonging to the owning organization.',
      'Submission must be in submitted_awaiting_review or revision_requested (cannot withdraw once in_technical_review or staff_accepted).',
      'Withdrawal reason is required.',
    ],
    requiredMetadata: ['actorUserId', 'reason', 'stateVersion'],
    sideEffects: [
      'Transitions submission_state to withdrawn.',
      'Retains immutable snapshot, frozen assets, and audit trail (never hard-deletes).',
      'Appends withdrawn record to submission_review_decisions.',
      'Notifies RUN APPAREL staff.',
    ],
    auditAction: 'submission.withdrawn',
    notificationEvent: 'submission_withdrawn',
    idempotencyBehavior: 'Re-withdrawing an already withdrawn submission is rejected as invalid transition.',
  },
  {
    id: 'tr_supersede',
    trigger: 'supersede_by_new_submission',
    fromStates: ['submitted_awaiting_review', 'in_technical_review', 'revision_requested'],
    toState: 'superseded',
    permittedRoles: ['customer'],
    requiresOwningOrganization: true,
    requiresRationale: false,
    requiredConditions: [
      'Triggered automatically when the owning customer commits a newer submission for the same project.',
    ],
    requiredMetadata: ['supersededBySubmissionId'],
    sideEffects: [
      'Transitions prior submission_state to superseded.',
      'Links superseded_by_submission_id to the new submission ID.',
      'Retains prior snapshot, feedback, and original PDF immutably.',
    ],
    auditAction: 'submission.superseded',
    notificationEvent: 'submission_superseded',
    idempotencyBehavior: 'Protected by new submission idempotency key inside the same atomic batch.',
  },
  {
    id: 'tr_archive',
    trigger: 'archive_submission',
    fromStates: ['staff_accepted', 'superseded', 'withdrawn'],
    toState: 'archived',
    permittedRoles: ['staff', 'admin'],
    requiresOwningOrganization: false,
    requiresRationale: false,
    requiredConditions: [
      'Submission must be in a terminal state (staff_accepted, superseded, or withdrawn).',
      'Actor must hold RUN APPAREL Staff or Administrator role.',
    ],
    requiredMetadata: ['actorUserId', 'stateVersion'],
    sideEffects: [
      'Transitions submission_state to archived.',
      'Marks retention_policy_state = archived_retained (never deletes immutable records).',
      'Appends archived entry to submission_review_decisions.',
    ],
    auditAction: 'submission.archived',
    notificationEvent: null,
    idempotencyBehavior: 'Archiving an already archived submission is rejected as invalid transition.',
  },
];

export const SUBMISSION_STATE_LABELS: Record<
  SubmissionWorkflowState,
  {
    label: string;
    shortLabel: string;
    plainLanguageHelp: string;
  }
> = {
  submitted_awaiting_review: {
    label: 'Submitted — Awaiting Review',
    shortLabel: 'Awaiting Review',
    plainLanguageHelp:
      'Your frozen technical specification snapshot has been delivered to RUN APPAREL and is waiting for a technical reviewer to begin inspection.',
  },
  in_technical_review: {
    label: 'In Technical Review',
    shortLabel: 'In Review',
    plainLanguageHelp:
      'A RUN APPAREL technical developer is actively inspecting your submitted measurements, materials, construction details, drawings, and attachments.',
  },
  revision_requested: {
    label: 'Revision Requested',
    shortLabel: 'Revision Requested',
    plainLanguageHelp:
      'RUN APPAREL reviewers found items that need clarification or updates. Review the linked feedback, edit your working draft, save a new revision, and submit a fresh snapshot.',
  },
  staff_accepted: {
    label: 'Staff Accepted (Not Factory Approved)',
    shortLabel: 'Staff Accepted',
    plainLanguageHelp:
      'A RUN APPAREL reviewer accepted this technical document for the next development step (such as costing or sampling). This is NOT a factory production approval or physical sample sign-off.',
  },
  withdrawn: {
    label: 'Withdrawn by Customer',
    shortLabel: 'Withdrawn',
    plainLanguageHelp:
      'The customer withdrew this submission before acceptance. The snapshot and audit history remain preserved for traceability.',
  },
  superseded: {
    label: 'Superseded by Newer Submission',
    shortLabel: 'Superseded',
    plainLanguageHelp:
      'A newer submission was created for this project. This historical snapshot remains locked and readable for comparison.',
  },
  archived: {
    label: 'Archived (Retained)',
    shortLabel: 'Archived',
    plainLanguageHelp:
      'Closed out of the active review queue while preserving the immutable snapshot, PDF, and audit history.',
  },
};

export function mapDecisionActionToTrigger(
  decision: ReviewDecisionAction
): SubmissionTransitionTrigger {
  switch (decision) {
    case 'comment_only':
      return 'record_comment_only';
    case 'revision_requested':
      return 'request_revision';
    case 'staff_accepted':
      return 'staff_accept';
  }
}

export function mapWorkflowStateToLegacyReviewStatus(
  state: SubmissionWorkflowState
): 'pending_staff_review' | 'accepted' | 'revision_requested' {
  switch (state) {
    case 'staff_accepted':
      return 'accepted';
    case 'revision_requested':
      return 'revision_requested';
    default:
      return 'pending_staff_review';
  }
}

export interface TransitionValidationInput {
  currentState: SubmissionWorkflowState;
  trigger: SubmissionTransitionTrigger;
  actorRole: WorkspaceRole;
  actorOrganizationId: string;
  submissionOrganizationId: string;
  rationale?: string;
}

export interface TransitionValidationResult {
  allowed: boolean;
  nextState: SubmissionWorkflowState;
  rule: SubmissionTransitionRule | null;
  errorCode?: 'INVALID_TRANSITION' | 'FORBIDDEN_ACTOR' | 'MISSING_RATIONALE';
  errorMessage?: string;
}

/**
 * Deterministic server-side state transition validator (Prompt 09 §4).
 * Rejects invalid transitions, unauthorized roles, cross-tenant actors, and missing rationales.
 */
export function validateSubmissionStateTransition(
  input: TransitionValidationInput
): TransitionValidationResult {
  const rule = SUBMISSION_STATE_TRANSITIONS.find((r) => r.trigger === input.trigger) ?? null;
  if (!rule) {
    return {
      allowed: false,
      nextState: input.currentState,
      rule: null,
      errorCode: 'INVALID_TRANSITION',
      errorMessage: `Unknown workflow transition trigger "${input.trigger}".`,
    };
  }

  if (!rule.permittedRoles.includes(input.actorRole)) {
    return {
      allowed: false,
      nextState: input.currentState,
      rule,
      errorCode: 'FORBIDDEN_ACTOR',
      errorMessage: `Role "${input.actorRole}" is not authorized to perform "${input.trigger}". Permitted roles: ${rule.permittedRoles.join(', ')}.`,
    };
  }

  if (
    rule.requiresOwningOrganization &&
    input.actorOrganizationId !== input.submissionOrganizationId
  ) {
    return {
      allowed: false,
      nextState: input.currentState,
      rule,
      errorCode: 'FORBIDDEN_ACTOR',
      errorMessage: `Only the owning customer organization may perform "${input.trigger}".`,
    };
  }

  if (!rule.fromStates.includes(input.currentState)) {
    return {
      allowed: false,
      nextState: input.currentState,
      rule,
      errorCode: 'INVALID_TRANSITION',
      errorMessage: `Invalid state transition: cannot execute "${input.trigger}" from state "${input.currentState}". Allowed starting states: ${rule.fromStates.join(', ')}.`,
    };
  }

  const trimmedRationale = (input.rationale ?? '').trim();
  if (rule.requiresRationale && trimmedRationale.length < 3) {
    return {
      allowed: false,
      nextState: input.currentState,
      rule,
      errorCode: 'MISSING_RATIONALE',
      errorMessage: `A clear technical rationale (at least 3 characters) is required for "${input.trigger}".`,
    };
  }

  const nextState: SubmissionWorkflowState =
    rule.toState === 'preserve_current' ? input.currentState : rule.toState;

  return {
    allowed: true,
    nextState,
    rule,
  };
}

export function getAllowedTriggersForActor(params: {
  currentState: SubmissionWorkflowState;
  actorRole: WorkspaceRole;
  actorOrganizationId: string;
  submissionOrganizationId: string;
}): SubmissionTransitionTrigger[] {
  const allowed: SubmissionTransitionTrigger[] = [];
  for (const rule of SUBMISSION_STATE_TRANSITIONS) {
    if (rule.trigger === 'supersede_by_new_submission') continue;
    if (!rule.permittedRoles.includes(params.actorRole)) continue;
    if (
      rule.requiresOwningOrganization &&
      params.actorOrganizationId !== params.submissionOrganizationId
    ) {
      continue;
    }
    if (!rule.fromStates.includes(params.currentState)) continue;
    allowed.push(rule.trigger);
  }
  return allowed;
}

/**
 * Explicit deterministic review queue prioritization rules (Prompt 09 §11).
 * Uses clear operational ordering — NEVER fabricated urgency scores or automatic rankings.
 *
 * Tier 1: Resubmissions awaiting review (submitted_awaiting_review with previousSubmissionId) — oldest first
 * Tier 2: Initial submissions awaiting review (submitted_awaiting_review) — oldest first
 * Tier 3: Active in_technical_review — oldest updated first
 * Tier 4: Revision requested (waiting on customer) — newest updated first
 * Tier 5: Terminal states (staff_accepted, superseded, withdrawn, archived) — newest first
 */
export function computeExplicitQueuePriority(sub: Pick<
  EnrichedSubmissionSummary,
  'submissionState' | 'previousSubmissionId' | 'submittedAt' | 'updatedAt'
>): { tier: number; sortTimestamp: number; ruleReason: string } {
  const submittedMs = Date.parse(sub.submittedAt) || 0;
  const updatedMs = Date.parse(sub.updatedAt) || submittedMs;

  if (sub.submissionState === 'submitted_awaiting_review' && sub.previousSubmissionId) {
    return {
      tier: 1,
      sortTimestamp: submittedMs,
      ruleReason: 'Tier 1: Resubmission awaiting review (FIFO oldest first)',
    };
  }
  if (sub.submissionState === 'submitted_awaiting_review') {
    return {
      tier: 2,
      sortTimestamp: submittedMs,
      ruleReason: 'Tier 2: New submission awaiting review (FIFO oldest first)',
    };
  }
  if (sub.submissionState === 'in_technical_review') {
    return {
      tier: 3,
      sortTimestamp: updatedMs,
      ruleReason: 'Tier 3: Active technical review in progress',
    };
  }
  if (sub.submissionState === 'revision_requested') {
    return {
      tier: 4,
      sortTimestamp: -updatedMs,
      ruleReason: 'Tier 4: Revision requested — awaiting customer update',
    };
  }
  return {
    tier: 5,
    sortTimestamp: -submittedMs,
    ruleReason: 'Tier 5: Completed / historical submission',
  };
}

/**
 * Guided Mode plain-language definitions for beginners (Prompt 09 §25).
 */
export const SUBMISSION_WORKFLOW_GLOSSARY: Array<{
  term: string;
  key: string;
  plainLanguage: string;
}> = [
  {
    key: 'submission',
    term: 'Submission (Immutable Snapshot)',
    plainLanguage:
      'A locked, timestamped copy of your current project revision, drawings, attachments, and PDF shared with RUN APPAREL. Your working draft stays editable, and future edits will never alter a submitted snapshot.',
  },
  {
    key: 'technical_review',
    term: 'Technical Review',
    plainLanguage:
      'An inspection by a RUN APPAREL technical developer checking measurements, grading, materials, Bill of Materials, seam construction, drawings, and tolerances for clarity and manufacturability.',
  },
  {
    key: 'revision_request',
    term: 'Revision Request',
    plainLanguage:
      'A formal response listing specific fields or drawings that need clarification or updates before RUN APPAREL can accept the specification.',
  },
  {
    key: 'staff_acceptance',
    term: 'Staff Accepted',
    plainLanguage:
      'Confirmation that a RUN APPAREL technical reviewer finds the submitted technical package clear for sampling, costing, or next-stage development. It does NOT mean a physical factory sample has been approved.',
  },
  {
    key: 'factory_approval',
    term: 'Factory / Sample Approval',
    plainLanguage:
      'A separate manufacturing sign-off backed by physical sample measurement, lab testing, or documented factory authorization. Never assumed automatically from Staff Accepted.',
  },
  {
    key: 'unverified_specifications',
    term: 'Unverified Specifications',
    plainLanguage:
      'Values entered or imported into your draft that have not yet been verified against a sample garment, supplier datasheet, or lab test. You can still submit drafts with warnings so RUN APPAREL can help review them.',
  },
  {
    key: 'technical_feedback',
    term: 'Structured Technical Feedback',
    plainLanguage:
      'Review items pinned directly to a specific POM row, BOM component, seam operation, or drawing callout so you can jump straight to the exact field in your working draft.',
  },
  {
    key: 'resubmission',
    term: 'Resubmission',
    plainLanguage:
      'Submitting a newly saved project revision after addressing feedback. It creates a new submission sequence number linked to the prior round so staff can compare every change.',
  },
];
