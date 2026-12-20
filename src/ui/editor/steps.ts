import type { PdfSectionId } from '../../domain/pdfPublishingSchemas';
import type { TechPackProject, WorkspaceRole } from '../../domain/schemas';
import { PDF_SECTION_STEP_KEY } from '../../domain/stepNames';
import type { FieldChangeEntry } from '../../domain/submissionComparisonEngine';
import type { FeedbackSection } from '../../domain/submissionWorkflowSchemas';
import type { ValidationSection } from '../../domain/validationEngine';
import { STEPS, WHOLE_PACK } from '../copy/terms';

/**
 * Where every part of a pack lives among the steps. Samples stays hidden on
 * brand-new drafts until the pack is submitted, a sample round or factory comment exists,
 * or a factory account is viewing the shared pack.
 */
export type StepKey = (typeof STEPS)[number]['key'];
export type StepOrWholePack = StepKey | 'whole_pack';

export const STEP_ORDER: StepKey[] = STEPS.map((step) => step.key);

export function isSamplesVisibleForProject(
  project: Pick<TechPackProject, 'sampleRounds'> & Partial<Pick<TechPackProject, 'factoryComments' | 'lifecycleState'>>,
  submissionCount: number,
  actorRole?: WorkspaceRole,
): boolean {
  return (
    actorRole === 'factory' ||
    submissionCount > 0 ||
    project.lifecycleState === 'submitted' ||
    project.lifecycleState === 'reviewed' ||
    (project.sampleRounds?.length ?? 0) > 0 ||
    (project.factoryComments?.length ?? 0) > 0
  );
}

export function visibleStepsForProject(
  project: Pick<TechPackProject, 'sampleRounds'> & Partial<Pick<TechPackProject, 'factoryComments' | 'lifecycleState'>>,
  submissionCount: number,
  actorRole?: WorkspaceRole,
): StepKey[] {
  return STEP_ORDER.filter(
    (key) => key !== 'samples' || isSamplesVisibleForProject(project, submissionCount, actorRole),
  );
}

export function stepName(key: StepOrWholePack): string {
  return key === 'whole_pack' ? WHOLE_PACK : (STEPS.find((step) => step.key === key)?.name ?? key);
}

export const STEP_OF_VALIDATION_SECTION: Record<ValidationSection, StepKey> = {
  style: 'style',
  measurements: 'measurements',
  materials: 'materials',
  bom: 'materials',
  colorways: 'materials',
  construction: 'sewing',
  artwork: 'sewing',
  labels_packaging: 'sewing',
  quality: 'sewing',
  drawings: 'drawings',
  custom_sections: 'drawings',
  compliance: 'markets',
  samples: 'samples',
};

export const STEP_OF_FEEDBACK_SECTION: Record<FeedbackSection, StepOrWholePack> = {
  overview: 'style',
  measurements: 'measurements',
  grading: 'measurements',
  materials: 'materials',
  bom: 'materials',
  colorways: 'materials',
  construction: 'sewing',
  artwork: 'sewing',
  labels_packaging: 'sewing',
  quality: 'sewing',
  drawings: 'drawings',
  attachments: 'drawings',
  general: 'whole_pack',
};

export const STEP_OF_CHANGE_SECTION: Record<FieldChangeEntry['section'], StepKey> = {
  product_metadata: 'style',
  pom_values: 'measurements',
  size_grading: 'measurements',
  tolerances: 'measurements',
  materials: 'materials',
  bom: 'materials',
  colorways: 'materials',
  construction: 'sewing',
  artwork: 'sewing',
  labels: 'sewing',
  packaging: 'sewing',
  quality: 'sewing',
  custom_sections: 'drawings',
  drawings: 'drawings',
  attachments: 'drawings',
};

/** The PDF's Table of Contents and section picker group every PDF section under these seven steps (Plan 4). */
export const STEP_OF_PDF_SECTION: Record<PdfSectionId, StepOrWholePack> = PDF_SECTION_STEP_KEY;

export type SectionGroup<S extends string> = { name: string; items: { value: S; label: string }[] };

/** Sorts sections into groups named after the steps, in step order; whole-pack items come last. */
export function groupByStep<S extends string>(
  labels: Record<S, string>,
  stepOf: Record<S, StepOrWholePack>,
): SectionGroup<S>[] {
  const order: StepOrWholePack[] = [...STEP_ORDER, 'whole_pack'];
  return order
    .map((key) => ({
      name: stepName(key),
      items: (Object.entries(labels) as [S, string][])
        .filter(([value]) => stepOf[value] === key)
        .map(([value, label]) => ({ value, label })),
    }))
    .filter((group) => group.items.length > 0);
}
