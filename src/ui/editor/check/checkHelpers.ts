import type {
  FeedbackSection,
  SubmissionWorkflowState,
} from '../../../domain/submissionWorkflowSchemas';
import { SUBMISSION_STATE_LABELS } from '../../../domain/submissionStateMachine';
import type {
  ValidationFinding,
  ValidationReadinessReport,
  ValidationSeverity,
} from '../../../domain/validationEngine';
import type { StatusTone } from '../../components/StatusChip';
import { CHECK_SEND, STEPS } from '../../copy/terms';
import {
  STEP_OF_FEEDBACK_SECTION,
  STEP_OF_VALIDATION_SECTION,
  STEP_ORDER,
  stepName,
  type StepKey,
} from '../steps';

export type ReplyStatus = 'addressed_by_customer' | 'needs_clarification' | 'acknowledged';
export type CustomerReplyDraft = { text: string; status: ReplyStatus | ''; attemptKey?: string };

export const REPLY_STATUS_LABELS: Record<ReplyStatus, string> = {
  addressed_by_customer: 'I fixed this',
  needs_clarification: 'I have a question',
  acknowledged: 'I read this',
};

/** Focus areas shown in Step 3 of Send for review, using the shared seven STEPS names. */
export const REQUESTED_REVIEW_AREAS: readonly string[] = STEPS.map(step => step.name);

const LEGACY_STEP_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bMeasurements and grading\b/gi, stepName('measurements')],
  [/\bSamples and approvals\b/gi, stepName('samples')],
  [/\bMarkets and compliance\b/gi, stepName('markets')],
  [/\bStyle Identification\b/gi, stepName('style')],
  [/\bBill of Materials \(BOM\)\b/gi, stepName('materials')],
  [/\bSeam Construction\b/gi, stepName('sewing')],
  [/\bWeights and batches tab\b/gi, `${stepName('markets')} (Technical details)`],
  [/\bChildren['’]s wear tab\b/gi, `${stepName('markets')} (children under 14)`],
  [/\bSize labels tab\b/gi, `${stepName('sewing')} (Labels & care)`],
  [/\bLabel sheets\b/gi, `${stepName('sewing')} (Labels & care)`],
];

/** Translates legacy engine step names inside remediation hints into the shared seven STEPS names. */
export function translateRemediationHint(hint: string): string {
  let out = hint;
  for (const [pattern, replacement] of LEGACY_STEP_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function feedbackStepName(section: FeedbackSection): string {
  return stepName(STEP_OF_FEEDBACK_SECTION[section]);
}

function findingStepKey(finding: Pick<ValidationFinding, 'section'>): StepKey {
  return STEP_OF_VALIDATION_SECTION[finding.section];
}

export function findingStepName(finding: Pick<ValidationFinding, 'section'>): string {
  return stepName(findingStepKey(finding));
}

export function severityLabel(severity: ValidationSeverity): string {
  if (severity === 'error') return 'Needs fixing';
  if (severity === 'warning') return 'Check this';
  return 'Note';
}

export function severityTone(severity: ValidationSeverity): StatusTone {
  if (severity === 'error') return 'error';
  if (severity === 'warning') return 'warning';
  return 'todo';
}

const SEVERITY_RANK: Record<ValidationSeverity, number> = { error: 0, warning: 1, info: 2 };

export interface GroupedFindings {
  stepKey: StepKey;
  stepName: string;
  items: ValidationFinding[];
}

/** Groups validation findings in the shared seven-step order, sorting errors first inside each group. */
export function groupFindingsByStep(findings: ValidationFinding[]): GroupedFindings[] {
  const byStep = new Map<StepKey, ValidationFinding[]>();
  for (const finding of findings) {
    const key = findingStepKey(finding);
    const list = byStep.get(key) ?? [];
    list.push(finding);
    byStep.set(key, list);
  }
  return STEP_ORDER.filter(key => byStep.has(key)).map(key => ({
    stepKey: key,
    stepName: stepName(key),
    items: (byStep.get(key) ?? []).toSorted((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]),
  }));
}

export function readinessSummary(report: ValidationReadinessReport): {
  ready: boolean;
  label: string;
  tone: StatusTone;
  help: string;
} {
  const { errors, warnings } = report.counts;
  if (errors === 0 && warnings === 0) {
    return {
      ready: true,
      label: CHECK_SEND.readyLabel,
      tone: 'done',
      help: CHECK_SEND.readyHelp,
    };
  }
  if (errors === 0) {
    return {
      ready: true,
      label: CHECK_SEND.readyLabel,
      tone: 'done',
      help: CHECK_SEND.readyHelp,
    };
  }
  return {
    ready: false,
    label: errors === 1 ? '1 thing missing' : `${errors} things missing`,
    tone: 'warning',
    help: CHECK_SEND.missingHelp,
  };
}

export function submissionStatusTone(state: SubmissionWorkflowState): StatusTone {
  if (state === 'staff_accepted') return 'done';
  if (state === 'revision_requested') return 'warning';
  if (state === 'withdrawn') return 'error';
  return 'todo';
}

export function submissionStateShortLabel(state: SubmissionWorkflowState): string {
  return SUBMISSION_STATE_LABELS[state]?.shortLabel ?? state;
}

export function factoryApprovalLabel(status: 'factory_approved' | 'not_approved' | string): string {
  return status === 'factory_approved' ? 'Approved for factory use' : 'Not approved for factory use';
}

export function formatDecisionLabel(decision: string): string {
  if (decision === 'review_started') return 'Review started';
  if (decision === 'comment_only') return 'Staff note added';
  if (decision === 'revision_requested') return 'Changes requested';
  if (decision === 'staff_accepted') return 'Accepted by RUN APPAREL staff';
  if (decision === 'withdrawn') return 'Withdrawn';
  if (decision === 'superseded') return 'Replaced by a newer round';
  if (decision === 'archived') return 'Archived';
  return decision.replace(/_/g, ' ');
}
