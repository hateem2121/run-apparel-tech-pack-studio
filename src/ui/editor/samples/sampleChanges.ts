import { formatDimensionDisplay } from '../../../domain/measurementEngine';
import {
  baseSizeCode,
  createSampleRound,
  evaluateSampleMeasurement,
  evaluateSampleMeasurementForSize,
  getSampleSizeMeasurement,
  isPendingSampleChangeForSize,
  roundSizeCodes,
  type CreateSampleRoundInput,
  type SampleMeasurementStatus,
} from '../../../domain/sampleEngine';
import type {
  FitComment,
  FitCommentCategory,
  FitCommentPriority,
  PhotoAnnotation,
  SampleMeasurement,
  SampleRound,
  SampleSizeMeasurement,
} from '../../../domain/sampleSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import type { ThreeDLink } from '../../../domain/threeDSchemas';
import type { FactoryComment } from '../../../domain/factoryCommentSchemas';

const SAMPLE_STATUS_WORDS: Record<SampleMeasurementStatus, string> = {
  within: 'Within allowed difference',
  over: 'Over allowed difference',
  under: 'Under allowed difference',
  not_measured: 'Not measured yet',
  no_spec: 'No spec value set',
  no_tolerance: 'No allowed difference set',
};

export type SampleMeasurementDescription = {
  status: SampleMeasurementStatus;
  deviation: number | null;
  deviationText: string;
  label: string;
  tone: 'neutral' | 'ok' | 'warn';
};

export function parseDecimalInput(text: string): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function formatDeviation(value: number | null, precision = 2): string {
  if (value === null) return '—';
  const text = formatDimensionDisplay(Math.abs(value), precision);
  if (value > 0) return `+${text}`;
  if (value < 0) return `−${text}`;
  return text;
}

export function describeSampleMeasurement(
  measurement: SampleMeasurement,
  precision = 2,
): SampleMeasurementDescription {
  const evaluation = evaluateSampleMeasurement(measurement);
  const deviationText = formatDeviation(evaluation.deviation, precision);
  const baseLabel = SAMPLE_STATUS_WORDS[evaluation.status];
  const label =
    evaluation.deviation !== null && (evaluation.status === 'over' || evaluation.status === 'under' || evaluation.status === 'within')
      ? `${baseLabel} (${deviationText} ${measurement.unit})`
      : baseLabel;
  const tone =
    evaluation.status === 'within'
      ? 'ok'
      : evaluation.status === 'over' || evaluation.status === 'under' || evaluation.status === 'no_tolerance'
        ? 'warn'
        : 'neutral';
  return { status: evaluation.status, deviation: evaluation.deviation, deviationText, label, tone };
}

export function describeSampleMeasurementForSize(
  measurement: SampleMeasurement,
  sizeCode: string,
  primarySizeCode: string,
  precision = 2,
): SampleMeasurementDescription {
  const evaluation = evaluateSampleMeasurementForSize(measurement, sizeCode, primarySizeCode);
  const deviationText = formatDeviation(evaluation.deviation, precision);
  const baseLabel = SAMPLE_STATUS_WORDS[evaluation.status];
  const label =
    evaluation.deviation !== null && (evaluation.status === 'over' || evaluation.status === 'under' || evaluation.status === 'within')
      ? `${baseLabel} (${deviationText} ${measurement.unit})`
      : baseLabel;
  const tone =
    evaluation.status === 'within'
      ? 'ok'
      : evaluation.status === 'over' || evaluation.status === 'under' || evaluation.status === 'no_tolerance'
        ? 'warn'
        : 'neutral';
  return { status: evaluation.status, deviation: evaluation.deviation, deviationText, label, tone };
}

export function startSampleRound(
  project: TechPackProject,
  input: CreateSampleRoundInput,
  actorId: string,
  nowIso: string,
): { project: TechPackProject; created: SampleRound } {
  const created = createSampleRound(project, input, actorId, nowIso);
  return {
    created,
    project: {
      ...project,
      sampleRounds: [...(project.sampleRounds ?? []), created],
      updatedAt: nowIso,
    },
  };
}

export function updateSampleRound(
  project: TechPackProject,
  roundId: string,
  change: (round: SampleRound) => SampleRound,
  nowIso: string,
): TechPackProject {
  return {
    ...project,
    sampleRounds: (project.sampleRounds ?? []).map(round => (round.id === roundId ? change(round) : round)),
    updatedAt: nowIso,
  };
}

export function removeSampleRound(project: TechPackProject, roundId: string, nowIso: string): TechPackProject {
  return {
    ...project,
    sampleRounds: (project.sampleRounds ?? []).filter(round => round.id !== roundId),
    updatedAt: nowIso,
  };
}

export function updateRoundMeasurement(
  project: TechPackProject,
  roundId: string,
  pomId: string,
  patch: Partial<SampleMeasurement>,
  nowIso: string,
): TechPackProject {
  return updateSampleRound(
    project,
    roundId,
    round => ({
      ...round,
      measurements: round.measurements.map(m => (m.pomId === pomId ? { ...m, ...patch } : m)),
    }),
    nowIso,
  );
}

export function updateRoundSizeMeasurement(
  project: TechPackProject,
  roundId: string,
  pomId: string,
  sizeCode: string,
  patch: Partial<Pick<SampleSizeMeasurement, 'measuredValue' | 'requestedSpecValue'>>,
  nowIso: string,
): TechPackProject {
  return updateSampleRound(
    project,
    roundId,
    round => ({
      ...round,
      measurements: round.measurements.map(m => {
        if (m.pomId !== pomId) return m;
        const nextBySize = m.bySize
          ? {
              ...m.bySize,
              ...(Object.hasOwn(m.bySize, sizeCode)
                ? { [sizeCode]: { ...m.bySize[sizeCode], ...patch } }
                : {}),
            }
          : undefined;
        return {
          ...m,
          ...(sizeCode === round.sizeCode ? patch : {}),
          ...(nextBySize ? { bySize: nextBySize } : {}),
        };
      }),
    }),
    nowIso,
  );
}

export function setPhotoAnnotations(
  existing: Record<string, PhotoAnnotation[]> | undefined,
  assetId: string,
  annotations: PhotoAnnotation[],
): Record<string, PhotoAnnotation[]> | undefined {
  const next = { ...(existing ?? {}) };
  if (annotations.length === 0) {
    delete next[assetId];
  } else {
    next[assetId] = annotations;
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

export function addFitComment(
  project: TechPackProject,
  roundId: string,
  draft: {
    section: string;
    issue: string;
    requestedChange: string;
    priority: FitCommentPriority;
    category: FitCommentCategory;
    pomId?: string;
  },
  nowIso: string,
): TechPackProject {
  const comment: FitComment = {
    id: `fitc_${crypto.randomUUID().slice(0, 12)}`,
    section: draft.section.trim(),
    issue: draft.issue.trim(),
    requestedChange: draft.requestedChange.trim(),
    priority: draft.priority,
    category: draft.category,
    photoAssetIds: [],
    status: 'open',
    ...(draft.pomId ? { pomId: draft.pomId } : {}),
  };
  return updateSampleRound(
    project,
    roundId,
    round => ({ ...round, comments: [...round.comments, comment] }),
    nowIso,
  );
}

export function updateFitComment(
  project: TechPackProject,
  roundId: string,
  commentId: string,
  patch: Partial<FitComment>,
  nowIso: string,
): TechPackProject {
  return updateSampleRound(
    project,
    roundId,
    round => ({
      ...round,
      comments: round.comments.map(c => (c.id === commentId ? { ...c, ...patch } : c)),
    }),
    nowIso,
  );
}

export function removeFitComment(
  project: TechPackProject,
  roundId: string,
  commentId: string,
  nowIso: string,
): TechPackProject {
  return updateSampleRound(
    project,
    roundId,
    round => ({ ...round, comments: round.comments.filter(c => c.id !== commentId) }),
    nowIso,
  );
}

export type PendingSpecChange = {
  pomId: string;
  pomCode: string;
  pomName: string;
  sizeCode: string;
  isBaseSize: boolean;
  fromValue: number | null;
  toValue: number;
  unit: SampleMeasurement['unit'];
  removed: boolean;
};

export function pendingSpecChanges(project: TechPackProject, round: SampleRound): PendingSpecChange[] {
  const pomsById = new Map(project.pointsOfMeasure.map(p => [p.id, p]));
  const baseCode = baseSizeCode(project);
  const sizes = roundSizeCodes(round);
  const results: PendingSpecChange[] = [];

  for (const m of round.measurements) {
    const rowChanges: PendingSpecChange[] = [];
    for (const sz of sizes) {
      const cell = getSampleSizeMeasurement(m, sz, round.sizeCode);
      if (!isPendingSampleChangeForSize(cell) || cell.requestedSpecValue === null) continue;
      const pom = pomsById.get(m.pomId);
      const currentSpec = pom
        ? sz === baseCode
          ? pom.baseSizeValue.value
          : Object.hasOwn(pom.gradedValues, sz)
            ? pom.gradedValues[sz].value
            : null
        : cell.specValue;
      rowChanges.push({
        pomId: m.pomId,
        pomCode: m.pomCode,
        pomName: m.pomName,
        sizeCode: sz,
        isBaseSize: sz === baseCode,
        fromValue: currentSpec,
        toValue: cell.requestedSpecValue,
        unit: m.unit,
        removed: !pom,
      });
    }
    // Show base-size re-grade first, then graded-size overrides (matching apply order).
    rowChanges.sort((a, b) => (a.isBaseSize === b.isBaseSize ? 0 : a.isBaseSize ? -1 : 1));
    results.push(...rowChanges);
  }
  return results;
}

export function updateFactoryComment(
  project: TechPackProject,
  commentId: string,
  patch: Partial<FactoryComment>,
  nowIso: string,
): TechPackProject {
  return {
    ...project,
    factoryComments: (project.factoryComments ?? []).map(c => (c.id === commentId ? { ...c, ...patch } : c)),
    updatedAt: nowIso,
  };
}

export function addThreeDLink(
  project: TechPackProject,
  nowIso: string,
): { project: TechPackProject; created: ThreeDLink } {
  const created: ThreeDLink = {
    id: `3dl_${crypto.randomUUID().slice(0, 12)}`,
    software: 'clo',
    purpose: 'style_file',
    fileName: '',
    location: '',
    version: '',
    notes: '',
  };
  return {
    created,
    project: {
      ...project,
      threeDLinks: [...(project.threeDLinks ?? []), created],
      updatedAt: nowIso,
    },
  };
}

export function updateThreeDLink(
  project: TechPackProject,
  linkId: string,
  patch: Partial<ThreeDLink>,
  nowIso: string,
): TechPackProject {
  return {
    ...project,
    threeDLinks: (project.threeDLinks ?? []).map(link => (link.id === linkId ? { ...link, ...patch } : link)),
    updatedAt: nowIso,
  };
}

export function removeThreeDLink(project: TechPackProject, linkId: string, nowIso: string): TechPackProject {
  return {
    ...project,
    threeDLinks: (project.threeDLinks ?? []).filter(link => link.id !== linkId),
    updatedAt: nowIso,
  };
}
