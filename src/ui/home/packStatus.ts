import type { ProjectListEntry } from '../../services/contracts';
import type { StatusTone } from '../components/StatusChip';

export type PackStatus = {
  label: string;
  tone: StatusTone;
  nextAction: 'Continue' | 'See what to change' | 'Open';
};

const LIFECYCLE: Record<ProjectListEntry['lifecycleState'], Pick<PackStatus, 'label' | 'tone'>> = {
  draft: { label: 'Draft', tone: 'todo' },
  in_progress: { label: 'In progress', tone: 'todo' },
  submitted: { label: 'Sent to RUN APPAREL', tone: 'todo' },
  reviewed: { label: 'Reviewed by RUN APPAREL', tone: 'done' },
  archived: { label: 'Archived', tone: 'todo' },
};

/**
 * One status in plain words and one next action. An archived pack says
 * Archived; otherwise the latest submission speaks, unless it was withdrawn
 * or replaced; otherwise the pack's own state.
 */
export function packStatus(
  entry: Pick<ProjectListEntry, 'lifecycleState' | 'latestSubmission'>,
  canChange: boolean,
): PackStatus {
  if (entry.lifecycleState === 'archived') return { ...LIFECYCLE.archived, nextAction: 'Open' };
  const action = canChange ? 'Continue' : 'Open';
  switch (entry.latestSubmission?.state) {
    case 'revision_requested':
      return { label: 'Changes requested', tone: 'warning', nextAction: canChange ? 'See what to change' : 'Open' };
    case 'staff_accepted':
      return { label: 'Accepted by RUN APPAREL', tone: 'done', nextAction: action };
    case 'submitted_awaiting_review':
    case 'in_technical_review':
      return { label: 'Sent to RUN APPAREL', tone: 'todo', nextAction: action };
    default:
      return { ...LIFECYCLE[entry.lifecycleState], nextAction: action };
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "2 of 3 measurements checked · 3 things needed" */
export function progressText(counts: ProjectListEntry['counts']): string {
  const measured =
    counts.totalMeasurements === 0
      ? 'No measurements yet'
      : `${counts.verifiedMeasurements} of ${plural(counts.totalMeasurements, 'measurement', 'measurements')} checked`;
  const needed = counts.errors === 0 ? 'nothing missing' : `${plural(counts.errors, 'thing', 'things')} needed`;
  return `${measured} · ${needed}`;
}
