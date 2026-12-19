import type { FactoryComment } from '../../../domain/factoryCommentSchemas';
import { formatDimensionDisplay } from '../../../domain/measurementEngine';
import {
  type CreateSampleRoundInput,
  createSampleRound,
  evaluateSampleMeasurement,
  isPendingSampleChange,
  type SampleMeasurementStatus,
} from '../../../domain/sampleEngine';
import type {
  FitComment,
  FitCommentCategory,
  FitCommentPriority,
  SampleMeasurement,
  SampleRound,
} from '../../../domain/sampleSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import type { ThreeDLink } from '../../../domain/threeDSchemas';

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

export function describeSampleMeasurement(measurement: SampleMeasurement, precision = 2): SampleMeasurementDescription {
  const evaluation = evaluateSampleMeasurement(measurement);
  const deviationText = formatDeviation(evaluation.deviation, precision);
  const baseLabel = SAMPLE_STATUS_WORDS[evaluation.status];
  const label =
    evaluation.deviation !== null &&
    (evaluation.status === 'over' || evaluation.status === 'under' || evaluation.status === 'within')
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
    sampleRounds: (project.sampleRounds ?? []).map((round) => (round.id === roundId ? change(round) : round)),
    updatedAt: nowIso,
  };
}

export function removeSampleRound(project: TechPackProject, roundId: string, nowIso: string): TechPackProject {
  return {
    ...project,
    sampleRounds: (project.sampleRounds ?? []).filter((round) => round.id !== roundId),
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
    (round) => ({
      ...round,
      measurements: round.measurements.map((m) => (m.pomId === pomId ? { ...m, ...patch } : m)),
    }),
    nowIso,
  );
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
  return updateSampleRound(project, roundId, (round) => ({ ...round, comments: [...round.comments, comment] }), nowIso);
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
    (round) => ({
      ...round,
      comments: round.comments.map((c) => (c.id === commentId ? { ...c, ...patch } : c)),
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
    (round) => ({ ...round, comments: round.comments.filter((c) => c.id !== commentId) }),
    nowIso,
  );
}

export type PendingSpecChange = {
  pomId: string;
  pomCode: string;
  pomName: string;
  fromValue: number | null;
  toValue: number;
  unit: SampleMeasurement['unit'];
  removed: boolean;
};

export function pendingSpecChanges(project: TechPackProject, round: SampleRound): PendingSpecChange[] {
  const pomsById = new Map(project.pointsOfMeasure.map((p) => [p.id, p]));
  const baseCode = project.sizeSystem.sizes.find((s) => s.isBaseSize)?.code;
  return round.measurements.flatMap((m) => {
    if (!isPendingSampleChange(m) || m.requestedSpecValue === null) return [];
    const pom = pomsById.get(m.pomId);
    const currentSpec = pom
      ? round.sizeCode === baseCode
        ? pom.baseSizeValue.value
        : Object.hasOwn(pom.gradedValues, round.sizeCode)
          ? pom.gradedValues[round.sizeCode].value
          : null
      : m.specValue;
    return [
      {
        pomId: m.pomId,
        pomCode: m.pomCode,
        pomName: m.pomName,
        fromValue: currentSpec,
        toValue: m.requestedSpecValue,
        unit: m.unit,
        removed: !pom,
      },
    ];
  });
}

export function updateFactoryComment(
  project: TechPackProject,
  commentId: string,
  patch: Partial<FactoryComment>,
  nowIso: string,
): TechPackProject {
  return {
    ...project,
    factoryComments: (project.factoryComments ?? []).map((c) => (c.id === commentId ? { ...c, ...patch } : c)),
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
    threeDLinks: (project.threeDLinks ?? []).map((link) => (link.id === linkId ? { ...link, ...patch } : link)),
    updatedAt: nowIso,
  };
}

export function removeThreeDLink(project: TechPackProject, linkId: string, nowIso: string): TechPackProject {
  return {
    ...project,
    threeDLinks: (project.threeDLinks ?? []).filter((link) => link.id !== linkId),
    updatedAt: nowIso,
  };
}
