import { measurementCodeKey, nextUnusedMeasurementCode } from '../../../domain/measurementCodes';
import { recalculateAllProjectPoms } from '../../../domain/measurementEngine';
import {
  applyTraceableNumberVerification,
  createMissingTraceableNumber,
  type DimensionType,
  type GradingMethod,
  type PointOfMeasure,
  type TechPackProject,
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

export function applyBulkMeasurementUpdate(
  project: TechPackProject,
  pomIds: string[],
  actor: { userId: string; displayName: string; role: WorkspaceRole },
  patch: {
    applyVerification?: { method: VerificationMethod; basis: string };
    resetToUnverified?: boolean;
    dimensionType?: DimensionType;
  },
  nowIso: string,
): { project: TechPackProject; updatedCount: number; skippedNullCount: number } {
  const idSet = new Set(pomIds);
  let skippedNullCount = 0;
  let updatedCount = 0;

  const nextPoms = project.pointsOfMeasure.map((pom) => {
    if (!idSet.has(pom.id)) return pom;
    let nextBase = pom.baseSizeValue;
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
      updatedCount += 1;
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
        updatedCount += 1;
      }
    } else if (patch.dimensionType) {
      updatedCount += 1;
    }

    return {
      ...pom,
      dimensionType: patch.dimensionType ?? pom.dimensionType,
      baseSizeValue: nextBase,
    };
  });

  return {
    project: {
      ...project,
      pointsOfMeasure: nextPoms,
      updatedAt: nowIso,
    },
    updatedCount,
    skippedNullCount,
  };
}
