import type { TechPackProject } from '../../domain/schemas';
import type { ValidationReadinessReport } from '../../domain/validationEngine';
import { STEP_OF_VALIDATION_SECTION, STEP_ORDER, type StepKey } from './steps';

export type StepStatus = { done: boolean; summary: string };

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Whether each step is done, and how far it has got in plain words, from the
 * pack and the engine's own checks (moved from the old editor's
 * `guidedCompletion`, Plan 3 Task 2). A step is done when its required parts
 * are filled in and the engine reports nothing blocking in it.
 */
export function stepStatus(project: TechPackProject, report: ValidationReadinessReport): Record<StepKey, StepStatus> {
  const blocking = (step: StepKey) =>
    report.findings.filter(
      (finding) => finding.severity === 'error' && STEP_OF_VALIDATION_SECTION[finding.section] === step,
    ).length;

  const style = project.style;
  const styleFilled = [style.styleCode, style.styleName, style.productSummary].every((text) => text.trim().length > 0);
  const base = project.sizeSystem.sizes.find((size) => size.isBaseSize);

  const poms = project.pointsOfMeasure;
  const pomsFilled = poms.filter(
    (pom) => pom.baseSizeValue.value !== null && pom.baseSizeValue.origin !== 'missing',
  ).length;

  const parts = project.bomEntries;
  const partsFilled = parts.filter((part) => part.composition.value && part.composition.origin !== 'missing').length;

  const drawn = project.drawings.filter((drawing) => drawing.vectorObjects.some((object) => object.visible));
  const pins = project.drawings.reduce((sum, drawing) => sum + drawing.annotations.length, 0);

  const markets = project.compliance?.targetMarkets ?? [];
  const rounds = project.sampleRounds ?? [];
  const sampleFollowUps = report.findings.filter(
    (finding) => finding.section === 'samples' && finding.severity !== 'info',
  ).length;

  const status: Record<StepKey, StepStatus> = {
    style: {
      done: styleFilled && blocking('style') === 0,
      summary: styleFilled
        ? `${plural(project.sizeSystem.sizes.length, 'size')}, starting size ${base?.code ?? 'not chosen'}`
        : 'Name, code and summary needed',
    },
    measurements: {
      done: poms.length > 0 && pomsFilled === poms.length && blocking('measurements') === 0,
      summary:
        poms.length === 0
          ? 'No measurements yet'
          : pomsFilled < poms.length
            ? `${pomsFilled} of ${poms.length} filled in`
            : blocking('measurements') > 0
              ? `${plural(blocking('measurements'), 'thing')} to fix`
              : `${pomsFilled} of ${poms.length} filled in`,
    },
    materials: {
      done:
        ((project.materials?.length ?? 0) > 0 || parts.length > 0) &&
        ((project.materials?.length ?? 0) > 0
          ? (project.materials ?? []).every((m) => m.materialName.trim().length > 0)
          : partsFilled === parts.length) &&
        blocking('materials') === 0,
      summary:
        (project.materials?.length ?? 0) > 0
          ? `${plural(project.materials?.length ?? 0, 'fabric or trim')}, ${plural(project.colorways.length, 'colour')}`
          : parts.length === 0
            ? 'No fabrics or trims yet'
            : `${partsFilled} of ${parts.length} parts filled in`,
    },
    sewing: {
      done: project.constructionSpecs.length > 0 && blocking('sewing') === 0,
      summary:
        project.constructionSpecs.length === 0
          ? 'No sewing steps yet'
          : `${plural(project.constructionSpecs.length, 'sewing step')}, ${plural(project.labelPackagingSpecs.length, 'label')}`,
    },
    drawings: {
      done: drawn.length > 0 && blocking('drawings') === 0,
      summary: drawn.length === 0 ? 'No drawings yet' : `${plural(drawn.length, 'drawing')}, ${plural(pins, 'pin')}`,
    },
    markets: {
      done: markets.length > 0 && blocking('markets') === 0,
      summary:
        markets.length === 0
          ? 'No markets chosen'
          : blocking('markets') > 0
            ? `${plural(blocking('markets'), 'thing')} to fix`
            : markets.join(', '),
    },
    samples: {
      done: rounds.length > 0 && sampleFollowUps === 0,
      summary:
        rounds.length === 0
          ? 'No sample rounds yet'
          : sampleFollowUps > 0
            ? `${plural(sampleFollowUps, 'thing')} to follow up`
            : plural(rounds.length, 'round'),
    },
  };
  return status;
}

/** The finished steps, in step order, for the step list's ticks. */
export function completedSteps(
  status: Record<StepKey, StepStatus>,
  visibleKeys: readonly StepKey[] = STEP_ORDER,
): StepKey[] {
  return visibleKeys.filter((key) => status[key].done);
}
