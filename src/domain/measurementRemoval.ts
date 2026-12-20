import { extractReferencedPomTokens, normalizePomFormulaToken } from './measurementEngine';
import type { PointOfMeasure, TechPackProject } from './schemas';
import {
  clearSpecificationReferences,
  listSpecificationReferences,
  type SpecificationReference,
} from './specificationReferences';

export interface MeasurementRemovalPlan {
  measurement: PointOfMeasure;
  formulaUsers: PointOfMeasure[];
  references: SpecificationReference[];
}

export function measurementsUsingFormulaSource(rows: PointOfMeasure[], source: PointOfMeasure): PointOfMeasure[] {
  const token = normalizePomFormulaToken(source.pomCode);
  return rows.filter(
    (row) =>
      row.id !== source.id &&
      row.gradingMethod === 'formula' &&
      row.gradingFormula &&
      extractReferencedPomTokens(row.gradingFormula).includes(token),
  );
}

export function planMeasurementRemoval(project: TechPackProject, id: string): MeasurementRemovalPlan | null {
  const measurement = project.pointsOfMeasure.find((row) => row.id === id);
  if (!measurement) return null;
  return {
    measurement,
    formulaUsers: measurementsUsingFormulaSource(project.pointsOfMeasure, measurement),
    references: listSpecificationReferences(project, 'pom', id),
  };
}

export function removeMeasurementFromDraft(
  project: TechPackProject,
  id: string,
  now = new Date().toISOString(),
): TechPackProject | null {
  const plan = planMeasurementRemoval(project, id);
  if (!plan || plan.formulaUsers.length) return null;
  return applyMeasurementRemoval(project, id, now);
}

export function applyMeasurementRemoval(
  project: TechPackProject,
  id: string,
  now = project.updatedAt,
): TechPackProject {
  return {
    ...project,
    ...clearSpecificationReferences(project, 'pom', id, now),
    pointsOfMeasure: project.pointsOfMeasure.filter((row) => row.id !== id),
    updatedAt: now,
  };
}
