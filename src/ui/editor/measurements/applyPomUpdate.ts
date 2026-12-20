import { recalculateAllProjectPoms } from '../../../domain/measurementEngine';
import {
  type PointOfMeasure,
  type TechPackProject,
  updateTraceableNumberWithInvalidation,
} from '../../../domain/schemas';

/**
 * Changes one measurement and returns the new pack. The other sizes are worked
 * out again when anything they depend on changes (the starting value, a typed
 * size, the rule, the step, the per-size steps or the formula), exactly as the
 * editor did before (ProjectWorkspace handleUpdatePom). Shared by the old table
 * and the new screens so both follow one rule.
 */
export function applyPomUpdate(
  project: TechPackProject,
  pomId: string,
  updater: (pom: PointOfMeasure) => PointOfMeasure,
  actorId: string,
  nowIso: string,
): TechPackProject {
  const previous = project.pointsOfMeasure.find((pom) => pom.id === pomId);
  if (!previous) return project;
  const updated = updater(previous);
  if (updated === previous) return project;
  const changedGrading =
    previous.baseSizeValue !== updated.baseSizeValue ||
    previous.gradedValues !== updated.gradedValues ||
    previous.gradingMethod !== updated.gradingMethod ||
    previous.stepIncrement !== updated.stepIncrement ||
    previous.perSizeStepIncrements !== updated.perSizeStepIncrements ||
    previous.gradingFormula !== updated.gradingFormula ||
    previous.manualSizeOverrides !== updated.manualSizeOverrides;
  const nextPoms = project.pointsOfMeasure.map((pom) => (pom.id === pomId ? updated : pom));
  return {
    ...project,
    pointsOfMeasure: changedGrading
      ? recalculateAllProjectPoms(nextPoms, project.sizeSystem.sizes, actorId, project.revisionNumber, nowIso).poms
      : nextPoms,
    updatedAt: nowIso,
  };
}

/** The starting size's value; a checked value loses its check when it changes. */
export function setStartingValue(
  pom: PointOfMeasure,
  value: number | null,
  actorId: string,
  nowIso: string,
): PointOfMeasure {
  const baseSizeValue = updateTraceableNumberWithInvalidation(pom.baseSizeValue, value, actorId, nowIso);
  return baseSizeValue === pom.baseSizeValue ? pom : { ...pom, baseSizeValue };
}

/** The same allowed difference both ways: the lower side is stored as a minus, as the engine expects. */
export function setAllowedDifference(
  pom: PointOfMeasure,
  value: number | null,
  actorId: string,
  nowIso: string,
): PointOfMeasure {
  const size = value === null ? null : Math.abs(value);
  const toleranceMinus = updateTraceableNumberWithInvalidation(
    pom.toleranceMinus,
    size === null ? null : -size,
    actorId,
    nowIso,
  );
  const tolerancePlus = updateTraceableNumberWithInvalidation(pom.tolerancePlus, size, actorId, nowIso);
  return toleranceMinus === pom.toleranceMinus && tolerancePlus === pom.tolerancePlus
    ? pom
    : { ...pom, toleranceMinus, tolerancePlus };
}

/** How much each size grows from the one before, for rows that use the same step. */
export function setStep(pom: PointOfMeasure, value: number | null): PointOfMeasure {
  return pom.stepIncrement === value ? pom : { ...pom, stepIncrement: value };
}

/** True when the lower and upper allowed differences are the same size, so one box can show both. */
export function hasEvenAllowedDifference(pom: PointOfMeasure): boolean {
  const minus = pom.toleranceMinus.value;
  const plus = pom.tolerancePlus.value;
  if (minus === null || plus === null) return minus === plus;
  return Math.abs(minus) === Math.abs(plus);
}
