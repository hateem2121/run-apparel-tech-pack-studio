import { measurementCodeKey, nextUnusedMeasurementCode } from '../../../domain/measurementCodes';
import { recalculateAllProjectPoms } from '../../../domain/measurementEngine';
import {
  applyTraceableNumberVerification,
  createMissingTraceableNumber,
  updateTraceableNumberWithInvalidation,
  type DimensionType,
  type GradingMethod,
  type PointOfMeasure,
  type TechPackProject,
  type TraceableNumber,
  type VerificationMethod,
  type VerificationStatus,
  type WorkspaceRole,
} from '../../../domain/schemas';

export const DIMENSION_TYPE_LABELS: Record<DimensionType, string> = {
  finished_garment: 'Finished garment',
  body_reference: 'Body reference',
  component_measurement: 'Component measurement',
  packaging_accessory: 'Packaging or bag',
  visual_drawing_reference: 'Drawing reference only',
};

export const GRADING_METHOD_LABELS: Record<GradingMethod, string> = {
  incremental: 'Same step between sizes',
  asymmetric_per_size: 'Different steps by size',
  formula: 'Use a formula',
  manual: 'Enter each size manually',
  not_applicable: 'One size or fixed value',
};

export const GRADING_METHOD_SHORT_LABELS: Record<GradingMethod, string> = {
  incremental: 'Step',
  asymmetric_per_size: 'By size',
  formula: 'Formula',
  manual: 'Manual',
  not_applicable: 'Fixed',
};

export const VERIFICATION_METHOD_LABELS: Record<VerificationMethod, string> = {
  customer_self_check: 'Customer self-check (not factory approved)',
  sample_garment_measure: 'Measured physical sample garment',
  pattern_cad_check: 'Checked against 2D pattern',
  supplier_datasheet: 'Supplier datasheet',
  laboratory_test_report: 'Lab test report',
  staff_technical_review: 'RUN APPAREL staff technical review',
  factory_pp_sample: 'Factory pre-production sample approval',
};

export const VERIFICATION_STATUS_LABELS: Record<VerificationStatus, string> = {
  unverified: 'Not checked yet',
  pending_review: 'Waiting for review',
  customer_checked: 'Checked by customer',
  verified: 'Source checked',
  staff_reviewed: 'Reviewed by staff',
  factory_approved: 'Factory sample approved',
  rejected: 'Needs revision',
};

export function addMeasurementRow(
  project: TechPackProject,
  actorId: string,
  nowIso: string,
): { project: TechPackProject; created: PointOfMeasure } {
  const takenCodes = new Set(project.pointsOfMeasure.map((row) => measurementCodeKey(row.pomCode)));
  const created: PointOfMeasure = {
    id: `pom_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    pomCode: nextUnusedMeasurementCode(takenCodes, project.pointsOfMeasure.length + 1),
    name: 'New measurement',
    measurementMethod: '',
    dimensionType: 'finished_garment',
    unit: project.baseMeasurementUnit,
    toleranceMinus: createMissingTraceableNumber(actorId, nowIso),
    tolerancePlus: createMissingTraceableNumber(actorId, nowIso),
    gradingMethod: 'manual',
    stepIncrement: null,
    baseSizeValue: createMissingTraceableNumber(actorId, nowIso),
    gradedValues: {},
    linkedDrawingAnnotationIds: [],
    notes: '',
  };
  return {
    created,
    project: {
      ...project,
      pointsOfMeasure: [...project.pointsOfMeasure, created],
      updatedAt: nowIso,
    },
  };
}

export function applyMeasurementCodeChange(
  project: TechPackProject,
  sourceId: string,
  nextCode: string,
  changedFormulas: ReadonlyMap<string, string>,
  nowIso: string,
): TechPackProject {
  return {
    ...project,
    pointsOfMeasure: project.pointsOfMeasure.map((row) => {
      const gradingFormula = changedFormulas.get(row.id) ?? row.gradingFormula;
      if (row.id === sourceId) return { ...row, pomCode: nextCode, gradingFormula };
      return gradingFormula === row.gradingFormula ? row : { ...row, gradingFormula };
    }),
    updatedAt: nowIso,
  };
}

export function recalculateProjectMeasurements(
  project: TechPackProject,
  actorId: string,
  nowIso: string,
): TechPackProject {
  const { poms } = recalculateAllProjectPoms(
    project.pointsOfMeasure,
    project.sizeSystem.sizes,
    actorId,
    project.revisionNumber,
    nowIso,
  );
  return {
    ...project,
    pointsOfMeasure: poms,
    updatedAt: nowIso,
  };
}

export function reorderMeasurementRow(
  project: TechPackProject,
  pomId: string,
  direction: 'up' | 'down',
  nowIso: string,
): TechPackProject {
  const sorted = project.pointsOfMeasure.toSorted((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const index = sorted.findIndex(row => row.id === pomId);
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (index === -1 || targetIndex < 0 || targetIndex >= sorted.length) return project;

  const swapped = [...sorted];
  [swapped[index], swapped[targetIndex]] = [swapped[targetIndex], swapped[index]];
  const normalized = swapped.map((pom, idx) => ({ ...pom, sortOrder: idx }));
  return {
    ...project,
    pointsOfMeasure: normalized,
    updatedAt: nowIso,
  };
}

function cloneTraceableNumber(num: TraceableNumber): TraceableNumber {
  return {
    ...num,
    calculationMeta: num.calculationMeta
      ? {
          ...num.calculationMeta,
          inputs: { ...num.calculationMeta.inputs },
        }
      : undefined,
    importProvenance: num.importProvenance ? { ...num.importProvenance } : undefined,
  };
}

export function duplicateMeasurementRow(
  project: TechPackProject,
  pomId: string,
  actorId: string,
  nowIso: string,
): { project: TechPackProject; created: PointOfMeasure | null } {
  const sorted = project.pointsOfMeasure.toSorted((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const index = sorted.findIndex(row => row.id === pomId);
  if (index === -1) return { project, created: null };

  const source = sorted[index];
  const takenCodes = new Set(project.pointsOfMeasure.map(row => measurementCodeKey(row.pomCode)));
  const pomCode = nextUnusedMeasurementCode(takenCodes, project.pointsOfMeasure.length + 1);
  const clonedGradedValues: Record<string, TraceableNumber> = {};
  for (const [sizeCode, val] of Object.entries(source.gradedValues)) {
    clonedGradedValues[sizeCode] = { ...cloneTraceableNumber(val), updatedBy: actorId, updatedAt: nowIso };
  }

  const created: PointOfMeasure = {
    ...source,
    id: `pom_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
    pomCode,
    name: `${source.name} (copy)`,
    toleranceMinus: { ...cloneTraceableNumber(source.toleranceMinus), updatedBy: actorId, updatedAt: nowIso },
    tolerancePlus: { ...cloneTraceableNumber(source.tolerancePlus), updatedBy: actorId, updatedAt: nowIso },
    baseSizeValue: { ...cloneTraceableNumber(source.baseSizeValue), updatedBy: actorId, updatedAt: nowIso },
    gradedValues: clonedGradedValues,
    manualSizeOverrides: source.manualSizeOverrides ? { ...source.manualSizeOverrides } : undefined,
    perSizeStepIncrements: source.perSizeStepIncrements ? { ...source.perSizeStepIncrements } : undefined,
    linkedDrawingAnnotationIds: [],
  };

  const inserted = [...sorted.slice(0, index + 1), created, ...sorted.slice(index + 1)].map((pom, idx) => ({
    ...pom,
    sortOrder: idx,
  }));
  const persistedCreated = inserted[index + 1];

  return {
    created: persistedCreated,
    project: {
      ...project,
      pointsOfMeasure: inserted,
      updatedAt: nowIso,
    },
  };
}

export function applyBulkMeasurementUpdate(
  project: TechPackProject,
  pomIds: string[],
  actor: { userId: string; displayName: string; role: WorkspaceRole },
  patch: {
    applyVerification?: { method: VerificationMethod; basis: string };
    resetToUnverified?: boolean;
    dimensionType?: DimensionType;
    toleranceMinus?: number | null;
    tolerancePlus?: number | null;
    gradingMethod?: GradingMethod;
    stepIncrement?: number | null;
  },
  nowIso: string,
): { project: TechPackProject; updatedCount: number; skippedNullCount: number } {
  const idSet = new Set(pomIds);
  let skippedNullCount = 0;
  let updatedCount = 0;
  let regrade = false;

  const hasToleranceMinus = 'toleranceMinus' in patch && patch.toleranceMinus !== undefined;
  const hasTolerancePlus = 'tolerancePlus' in patch && patch.tolerancePlus !== undefined;
  const hasGradingMethod = patch.gradingMethod !== undefined;
  const hasStepIncrement = 'stepIncrement' in patch && patch.stepIncrement !== undefined;

  const nextPoms = project.pointsOfMeasure.map((pom) => {
    if (!idSet.has(pom.id)) return pom;
    let nextBase = pom.baseSizeValue;
    let nextToleranceMinus = pom.toleranceMinus;
    let nextTolerancePlus = pom.tolerancePlus;
    let nextGradingMethod = pom.gradingMethod;
    let nextStepIncrement = pom.stepIncrement;
    let rowUpdated = false;

    if (patch.resetToUnverified) {
      nextBase = {
        ...pom.baseSizeValue,
        verificationStatus: 'unverified',
        origin: pom.baseSizeValue.value === null ? 'missing' : 'user_supplied',
        verifiedBy: undefined,
        verifiedAt: undefined,
        updatedAt: nowIso,
        updatedBy: actor.userId,
      };
      rowUpdated = true;
    } else if (patch.applyVerification) {
      if (pom.baseSizeValue.value === null) {
        skippedNullCount += 1;
      } else {
        nextBase = applyTraceableNumberVerification(
          pom.baseSizeValue,
          { userId: actor.userId, displayName: actor.displayName, role: actor.role },
          {
            method: patch.applyVerification.method,
            basis: patch.applyVerification.basis,
            revisionNumber: project.revisionNumber,
            nowIso,
          },
        );
        rowUpdated = true;
      }
    }

    if (patch.dimensionType) {
      rowUpdated = true;
    }

    if (hasToleranceMinus) {
      const stored = patch.toleranceMinus === null ? null : -Math.abs(patch.toleranceMinus!);
      nextToleranceMinus = updateTraceableNumberWithInvalidation(pom.toleranceMinus, stored, actor.userId, nowIso);
      rowUpdated = true;
    }

    if (hasTolerancePlus) {
      const stored = patch.tolerancePlus === null ? null : Math.abs(patch.tolerancePlus!);
      nextTolerancePlus = updateTraceableNumberWithInvalidation(pom.tolerancePlus, stored, actor.userId, nowIso);
      rowUpdated = true;
    }

    if (hasGradingMethod) {
      nextGradingMethod = patch.gradingMethod!;
      rowUpdated = true;
      regrade = true;
    }

    if (hasStepIncrement) {
      nextStepIncrement = patch.stepIncrement!;
      rowUpdated = true;
      regrade = true;
    }

    if (rowUpdated) updatedCount += 1;

    return {
      ...pom,
      dimensionType: patch.dimensionType ?? pom.dimensionType,
      toleranceMinus: nextToleranceMinus,
      tolerancePlus: nextTolerancePlus,
      gradingMethod: nextGradingMethod,
      stepIncrement: nextStepIncrement,
      baseSizeValue: nextBase,
    };
  });

  const finalPoms = regrade
    ? recalculateAllProjectPoms(nextPoms, project.sizeSystem.sizes, actor.userId, project.revisionNumber, nowIso).poms
    : nextPoms;

  return {
    project: {
      ...project,
      pointsOfMeasure: finalPoms,
      updatedAt: nowIso,
    },
    updatedCount,
    skippedNullCount,
  };
}
