import { convertDimensionUnit, fromScaledInt, recalculatePomGrading, toScaledInt } from './measurementEngine';
import type { FitComment, SampleMeasurement, SampleRound, SampleStage } from './sampleSchemas';
import { SAMPLE_STAGE_LABELS } from './sampleSchemas';
import {
  type PointOfMeasure,
  type TechPackProject,
  type TraceableNumber,
  updateTraceableNumberWithInvalidation,
} from './schemas';

export type SampleMeasurementStatus = 'within' | 'over' | 'under' | 'not_measured' | 'no_spec' | 'no_tolerance';

export interface SampleMeasurementEvaluation {
  deviation: number | null;
  status: SampleMeasurementStatus;
}

export interface SampleRoundSummary {
  total: number;
  measured: number;
  within: number;
  outOfTolerance: number;
  notMeasured: number;
  openComments: number;
  pendingChanges: number;
  appliedChanges: number;
}

export interface CreateSampleRoundInput {
  stage: SampleStage;
  sizeCode: string;
  label?: string;
  factoryName?: string;
  colorwayId?: string;
  requestedOn?: string;
  dueOn?: string;
}

const DEVIATION_PRECISION = 4;

export function baseSizeCode(project: Pick<TechPackProject, 'sizeSystem'>): string | undefined {
  return project.sizeSystem.sizes.find((size) => size.isBaseSize)?.code;
}

export function pomValueForSize(pom: PointOfMeasure, sizeCode: string, baseCode: string | undefined): number | null {
  if (sizeCode === baseCode) return pom.baseSizeValue.value;
  return Object.hasOwn(pom.gradedValues, sizeCode) ? pom.gradedValues[sizeCode].value : null;
}

function magnitude(value: number | null): number | null {
  return value === null ? null : Math.abs(value);
}

function newId(prefix: string): string {
  const random =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${random}`;
}

export function sortedSampleRounds(project: Pick<TechPackProject, 'sampleRounds'>): SampleRound[] {
  return [...(project.sampleRounds ?? [])].sort((a, b) => a.roundNumber - b.roundNumber);
}

export function latestSampleRound(project: Pick<TechPackProject, 'sampleRounds'>): SampleRound | undefined {
  const rounds = sortedSampleRounds(project).filter((round) => round.decision !== 'cancelled');
  return rounds[rounds.length - 1];
}

/**
 * Starts a sample round for one size. Every measurement's spec and tolerance is copied
 * in now, so the record still shows what the sample was judged against after the
 * spec changes. Open comments from the previous round are carried forward to be re-checked.
 */
export function createSampleRound(
  project: TechPackProject,
  input: CreateSampleRoundInput,
  actorId: string,
  nowIso = new Date().toISOString(),
  makeId: (prefix: string) => string = newId,
): SampleRound {
  const size = project.sizeSystem.sizes.find((entry) => entry.code === input.sizeCode);
  if (!size) throw new Error(`Size "${input.sizeCode}" is not in this pack's size range.`);
  const base = baseSizeCode(project);
  const rounds = sortedSampleRounds(project);
  const previous = [...rounds].reverse().find((round) => round.decision !== 'cancelled');

  const measurements: SampleMeasurement[] = [...project.pointsOfMeasure]
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((pom) => ({
      pomId: pom.id,
      pomCode: pom.pomCode,
      pomName: pom.name,
      unit: pom.unit,
      specValue: pomValueForSize(pom, input.sizeCode, base),
      toleranceMinus: magnitude(pom.toleranceMinus.value),
      tolerancePlus: magnitude(pom.tolerancePlus.value),
      measuredValue: null,
      note: '',
      requestedSpecValue: null,
      photoAssetIds: [],
    }));

  const carried: FitComment[] = (previous?.comments ?? [])
    .filter((comment) => comment.status === 'open')
    .map((comment) => ({
      ...comment,
      id: makeId('fitc'),
      photoAssetIds: [...comment.photoAssetIds],
      carriedFromCommentId: comment.id,
    }));

  return {
    id: makeId('smp'),
    roundNumber: (rounds[rounds.length - 1]?.roundNumber ?? 0) + 1,
    stage: input.stage,
    label: input.label?.trim() || SAMPLE_STAGE_LABELS[input.stage],
    sizeCode: input.sizeCode,
    ...(input.colorwayId ? { colorwayId: input.colorwayId } : {}),
    cutFromRevisionNumber: project.revisionNumber,
    cutFromRevisionLabel: project.revisionLabel,
    factoryName: input.factoryName?.trim() ?? '',
    ...(input.requestedOn ? { requestedOn: input.requestedOn } : {}),
    ...(input.dueOn ? { dueOn: input.dueOn } : {}),
    fitModel: '',
    fabricUsed: '',
    measurements,
    comments: carried,
    photoAssetIds: [],
    decision: 'pending',
    decisionNote: '',
    decisionHistory: [],
    signOffHistory: [],
    createdAt: nowIso,
    createdByUserId: actorId,
  };
}

export function evaluateSampleMeasurement(measurement: SampleMeasurement): SampleMeasurementEvaluation {
  if (measurement.specValue === null) return { deviation: null, status: 'no_spec' };
  if (measurement.measuredValue === null) return { deviation: null, status: 'not_measured' };
  const deviationScaled = toScaledInt(measurement.measuredValue) - toScaledInt(measurement.specValue);
  const deviation = fromScaledInt(deviationScaled, DEVIATION_PRECISION);
  if (measurement.toleranceMinus === null || measurement.tolerancePlus === null) {
    return { deviation, status: 'no_tolerance' };
  }
  if (deviationScaled > toScaledInt(Math.abs(measurement.tolerancePlus))) return { deviation, status: 'over' };
  if (-deviationScaled > toScaledInt(Math.abs(measurement.toleranceMinus))) return { deviation, status: 'under' };
  return { deviation, status: 'within' };
}

export function isPendingSampleChange(measurement: SampleMeasurement): boolean {
  return (
    measurement.requestedSpecValue !== null &&
    !measurement.changeAppliedAt &&
    measurement.requestedSpecValue !== measurement.specValue
  );
}

export function summarizeSampleRound(round: SampleRound): SampleRoundSummary {
  const summary: SampleRoundSummary = {
    total: round.measurements.length,
    measured: 0,
    within: 0,
    outOfTolerance: 0,
    notMeasured: 0,
    openComments: round.comments.filter((comment) => comment.status === 'open').length,
    pendingChanges: 0,
    appliedChanges: 0,
  };
  for (const measurement of round.measurements) {
    const { status } = evaluateSampleMeasurement(measurement);
    if (status === 'not_measured') summary.notMeasured++;
    if (measurement.measuredValue !== null) summary.measured++;
    if (status === 'within') summary.within++;
    if (status === 'over' || status === 'under') summary.outOfTolerance++;
    if (isPendingSampleChange(measurement)) summary.pendingChanges++;
    if (measurement.changeAppliedAt) summary.appliedChanges++;
  }
  return summary;
}

/** Decisions after which the requested measurement changes should go into the pack. */
export function sampleDecisionAllowsChanges(round: SampleRound): boolean {
  return round.decision === 'approved_with_changes' || round.decision === 'rejected';
}

export interface AppliedSampleChange {
  pomId: string;
  pomCode: string;
  sizeCode: string;
  unit: SampleMeasurement['unit'];
  fromValue: number | null;
  toValue: number;
}

export interface SkippedSampleChange {
  pomId: string;
  pomCode: string;
  reason: string;
}

export interface ApplySampleChangesResult {
  project: TechPackProject;
  applied: AppliedSampleChange[];
  skipped: SkippedSampleChange[];
}

function withSourceNote(value: TraceableNumber, note: string): TraceableNumber {
  return { ...value, sourceNote: note };
}

/**
 * Writes a decided round's requested measurement changes into the pack: the base size
 * re-grades the other sizes (manual overrides are kept), and a graded size becomes a
 * manual override so grading does not undo it. Changed values lose any earlier check,
 * and each changed measurement is marked as applied on the round.
 */
export function applySampleRoundChanges(
  project: TechPackProject,
  roundId: string,
  actorId: string,
  nowIso = new Date().toISOString(),
): ApplySampleChangesResult {
  const round = (project.sampleRounds ?? []).find((entry) => entry.id === roundId);
  if (!round) throw new Error('That sample round is not in this pack.');
  if (!sampleDecisionAllowsChanges(round)) {
    throw new Error('Record the round as "approved with changes" or "rejected" before applying its changes.');
  }

  const base = baseSizeCode(project);
  const applied: AppliedSampleChange[] = [];
  const skipped: SkippedSampleChange[] = [];
  const pomsById = new Map(project.pointsOfMeasure.map((pom) => [pom.id, pom]));
  const appliedPomIds = new Set<string>();
  const note = `Fit change from round ${round.roundNumber} (${round.label || SAMPLE_STAGE_LABELS[round.stage]}), ${nowIso.slice(0, 10)}`;

  for (const measurement of round.measurements) {
    if (!isPendingSampleChange(measurement)) continue;
    const pom = pomsById.get(measurement.pomId);
    if (!pom) {
      skipped.push({
        pomId: measurement.pomId,
        pomCode: measurement.pomCode,
        reason: 'This measurement was removed from the pack.',
      });
      continue;
    }
    if (!round.sizeCode || !project.sizeSystem.sizes.some((size) => size.code === round.sizeCode)) {
      skipped.push({
        pomId: pom.id,
        pomCode: pom.pomCode,
        reason: `Size ${round.sizeCode} is no longer in the size range.`,
      });
      continue;
    }
    const requested = measurement.requestedSpecValue as number;
    const toValue =
      pom.unit === measurement.unit
        ? requested
        : convertDimensionUnit(requested, measurement.unit, pom.unit, pom.precisionDecimals ?? 2);
    const fromValue = pomValueForSize(pom, round.sizeCode, base);

    let next: PointOfMeasure;
    if (round.sizeCode === base) {
      const baseSizeValue = withSourceNote(
        updateTraceableNumberWithInvalidation(pom.baseSizeValue, toValue, actorId, nowIso),
        note,
      );
      next = recalculatePomGrading(
        { ...pom, baseSizeValue },
        project.sizeSystem.sizes,
        actorId,
        project.revisionNumber,
        nowIso,
      );
    } else {
      const existing = Object.hasOwn(pom.gradedValues, round.sizeCode)
        ? pom.gradedValues[round.sizeCode]
        : {
            value: null,
            origin: 'missing' as const,
            verificationStatus: 'unverified' as const,
            updatedAt: nowIso,
            updatedBy: actorId,
          };
      const cell = withSourceNote(updateTraceableNumberWithInvalidation(existing, toValue, actorId, nowIso), note);
      const graded = pom.gradingMethod !== 'manual' && pom.gradingMethod !== 'not_applicable';
      next = {
        ...pom,
        gradedValues: { ...pom.gradedValues, [round.sizeCode]: cell },
        manualSizeOverrides: graded
          ? { ...(pom.manualSizeOverrides ?? {}), [round.sizeCode]: true }
          : pom.manualSizeOverrides,
      };
    }
    pomsById.set(pom.id, next);
    appliedPomIds.add(pom.id);
    applied.push({ pomId: pom.id, pomCode: pom.pomCode, sizeCode: round.sizeCode, unit: pom.unit, fromValue, toValue });
  }

  const sampleRounds = (project.sampleRounds ?? []).map((entry) =>
    entry.id !== round.id
      ? entry
      : {
          ...entry,
          measurements: entry.measurements.map((measurement) =>
            appliedPomIds.has(measurement.pomId) && isPendingSampleChange(measurement)
              ? { ...measurement, changeAppliedAt: nowIso, changeAppliedByUserId: actorId }
              : measurement,
          ),
        },
  );

  return {
    project: {
      ...project,
      pointsOfMeasure: project.pointsOfMeasure.map((pom) => pomsById.get(pom.id) ?? pom),
      sampleRounds,
    },
    applied,
    skipped,
  };
}

export interface SampleRoundActor {
  userId: string;
  displayName: string;
  role: 'customer' | 'staff' | 'admin' | 'factory';
}

const SNAPSHOT_FIELDS = ['pomCode', 'pomName', 'unit', 'specValue', 'toleranceMinus', 'tolerancePlus'] as const;

/**
 * Server-side rules for saving sample rounds, so the record can be trusted:
 * - who decided and when comes from the signed-in person, never from the browser, and every
 *   decision change is added to the round's history;
 * - once decided, a round never goes back to "waiting for review", and it cannot be deleted
 *   (it can be cancelled);
 * - the spec copied into a round, its number and the pack version it was cut from never change;
 * - a change marked as applied stays applied, with the server's time and person.
 */
export function guardSampleRoundsOnSave(
  existingRounds: SampleRound[] | undefined,
  incomingRounds: SampleRound[] | undefined,
  actor: SampleRoundActor,
  nowIso: string,
  options: { historyNote?: string } = {},
): SampleRound[] | undefined {
  const existingById = new Map((existingRounds ?? []).map((round) => [round.id, round]));
  const incomingIds = new Set((incomingRounds ?? []).map((round) => round.id));
  const usedNumbers = new Set((existingRounds ?? []).map((round) => round.roundNumber));
  let nextNumber = Math.max(0, ...usedNumbers) + 1;

  const guarded = (incomingRounds ?? []).map((incoming): SampleRound => {
    const existing = existingById.get(incoming.id);
    const stampDecision = (round: SampleRound): SampleRound => {
      const {
        decidedByUserId: _u,
        decidedByName: _n,
        decidedByRole: _r,
        decidedAt: _a,
        decisionHistory: _h,
        ...rest
      } = round;
      const history = existing?.decisionHistory ?? [];
      // A recorded decision never returns to "waiting for review".
      const decision =
        existing && existing.decision !== 'pending' && round.decision === 'pending'
          ? existing.decision
          : round.decision;
      if (existing && existing.decision === decision) {
        return {
          ...rest,
          decision,
          ...(existing.decidedByUserId ? { decidedByUserId: existing.decidedByUserId } : {}),
          ...(existing.decidedByName ? { decidedByName: existing.decidedByName } : {}),
          ...(existing.decidedByRole ? { decidedByRole: existing.decidedByRole } : {}),
          ...(existing.decidedAt ? { decidedAt: existing.decidedAt } : {}),
          decisionHistory: history,
        };
      }
      if (decision === 'pending') return { ...rest, decision, decisionHistory: history };
      return {
        ...rest,
        decision,
        decidedByUserId: actor.userId,
        decidedByName: actor.displayName,
        decidedByRole: actor.role,
        decidedAt: nowIso,
        decisionHistory: [
          ...history,
          {
            decision,
            byUserId: actor.userId,
            byName: actor.displayName,
            byRole: actor.role,
            at: nowIso,
            ...(options.historyNote ? { note: options.historyNote } : {}),
          },
        ],
      };
    };

    const withSignOffHistory = (round: SampleRound, before: SampleRound | undefined): SampleRound => {
      const history = before?.signOffHistory ?? [];
      // An area removed by the browser counts as set back to "not checked", and stays on the record.
      const areas = new Set([...Object.keys(before?.signOff ?? {}), ...Object.keys(round.signOff ?? {})]);
      const signOff: Record<string, 'pending' | 'ok' | 'not_ok' | 'not_applicable'> = {};
      const changes: SampleRound['signOffHistory'] = [];
      for (const area of areas) {
        const state = round.signOff?.[area] ?? 'pending';
        signOff[area] = state;
        if ((before?.signOff?.[area] ?? 'pending') !== state) {
          changes.push({
            area,
            state,
            byUserId: actor.userId,
            byName: actor.displayName,
            byRole: actor.role,
            at: nowIso,
          });
        }
      }
      return { ...round, ...(areas.size > 0 ? { signOff } : {}), signOffHistory: [...history, ...changes] };
    };

    if (!existing) {
      let roundNumber = incoming.roundNumber;
      if (usedNumbers.has(roundNumber)) roundNumber = nextNumber;
      usedNumbers.add(roundNumber);
      nextNumber = Math.max(nextNumber, roundNumber + 1);
      return withSignOffHistory(
        stampDecision({
          ...incoming,
          roundNumber,
          createdAt: nowIso,
          createdByUserId: actor.userId,
          // A round can be started and its changes applied before the first save.
          measurements: incoming.measurements.map((measurement) => {
            const { changeAppliedAt, changeAppliedByUserId: _by, ...rest } = measurement;
            return changeAppliedAt ? { ...rest, changeAppliedAt: nowIso, changeAppliedByUserId: actor.userId } : rest;
          }),
        }),
        undefined,
      );
    }

    const existingMeasurements = new Map(existing.measurements.map((measurement) => [measurement.pomId, measurement]));
    const measurements = incoming.measurements.map((measurement): SampleMeasurement => {
      const before = existingMeasurements.get(measurement.pomId);
      if (!before) {
        const { changeAppliedAt, changeAppliedByUserId: _by, ...rest } = measurement;
        return changeAppliedAt ? { ...rest, changeAppliedAt: nowIso, changeAppliedByUserId: actor.userId } : rest;
      }
      const kept: SampleMeasurement = { ...measurement };
      for (const field of SNAPSHOT_FIELDS) (kept as Record<string, unknown>)[field] = before[field];
      if (before.changeAppliedAt) {
        kept.changeAppliedAt = before.changeAppliedAt;
        kept.changeAppliedByUserId = before.changeAppliedByUserId;
        kept.requestedSpecValue = before.requestedSpecValue;
      } else if (measurement.changeAppliedAt) {
        kept.changeAppliedAt = nowIso;
        kept.changeAppliedByUserId = actor.userId;
      } else {
        delete kept.changeAppliedAt;
        delete kept.changeAppliedByUserId;
      }
      return kept;
    });
    // Snapshot rows that the browser dropped come back: a round's record is complete.
    for (const before of existing.measurements) {
      if (!incoming.measurements.some((measurement) => measurement.pomId === before.pomId)) measurements.push(before);
    }

    const stamped = stampDecision({
      ...incoming,
      roundNumber: existing.roundNumber,
      cutFromRevisionNumber: existing.cutFromRevisionNumber,
      cutFromRevisionLabel: existing.cutFromRevisionLabel,
      createdAt: existing.createdAt,
      createdByUserId: existing.createdByUserId,
      measurements,
    });
    // Values changed after a decision are recorded against the person who changed them.
    const decidedBefore = existing.decision !== 'pending';
    const editable = (rows: SampleMeasurement[]) =>
      JSON.stringify(
        [...rows]
          .sort((a, b) => a.pomId.localeCompare(b.pomId))
          .map((row) => [
            row.pomId,
            row.measuredValue,
            row.requestedSpecValue,
            row.note,
            [...row.photoAssetIds].sort(),
          ]),
      );
    const valuesChanged = editable(existing.measurements) !== editable(measurements);
    if (decidedBefore && stamped.decision === existing.decision && valuesChanged) {
      stamped.decisionHistory = [
        ...stamped.decisionHistory,
        {
          decision: stamped.decision,
          byUserId: actor.userId,
          byName: actor.displayName,
          byRole: actor.role,
          at: nowIso,
          note: 'Measurements changed after the decision',
        },
      ];
    }
    return withSignOffHistory(stamped, existing);
  });

  for (const round of existingRounds ?? []) {
    const everDecided = round.decision !== 'pending' || (round.decisionHistory ?? []).length > 0;
    if (!incomingIds.has(round.id) && everDecided) guarded.push(round);
  }
  guarded.sort((a, b) => a.roundNumber - b.roundNumber);
  return guarded.length === 0 && incomingRounds === undefined && existingRounds === undefined ? undefined : guarded;
}

/** Check findings for sample rounds, in the shape the validation engine reports. */
export function sampleRoundFindings(project: Pick<TechPackProject, 'sampleRounds'>): Array<{
  id: string;
  ruleId: string;
  severity: 'warning' | 'info';
  category: 'sample_follow_up';
  section: 'samples';
  entityId: string;
  title: string;
  detail: string;
  remediationHint: string;
}> {
  const findings: ReturnType<typeof sampleRoundFindings> = [];
  for (const round of sortedSampleRounds(project)) {
    if (round.decision === 'cancelled') continue;
    const pending = round.measurements.filter(isPendingSampleChange);
    if (pending.length > 0 && sampleDecisionAllowsChanges(round)) {
      findings.push({
        id: `smp001_${round.id}`,
        ruleId: 'SMP-001',
        severity: 'warning',
        category: 'sample_follow_up',
        section: 'samples',
        entityId: round.id,
        title: `Fit changes from round ${round.roundNumber} are not in the pack yet`,
        detail: `Requested on ${round.label || SAMPLE_STAGE_LABELS[round.stage]} (size ${round.sizeCode}): ${pending.map((m) => m.pomCode).join(', ')}.`,
        remediationHint: 'Open Samples and fit, then choose "Apply changes to the pack".',
      });
    }
    if (round.decision === 'pending') {
      const { outOfTolerance } = summarizeSampleRound(round);
      if (outOfTolerance > 0) {
        findings.push({
          id: `smp002_${round.id}`,
          ruleId: 'SMP-002',
          severity: 'info',
          category: 'sample_follow_up',
          section: 'samples',
          entityId: round.id,
          title: `Round ${round.roundNumber}: ${outOfTolerance} measurement${outOfTolerance === 1 ? '' : 's'} out of tolerance`,
          detail: `${round.label || SAMPLE_STAGE_LABELS[round.stage]}, size ${round.sizeCode}, is waiting for a decision.`,
          remediationHint: 'Record a decision and any requested measurement changes for this round.',
        });
      }
    }
  }
  return findings;
}

export type BulkReleaseStatus = 'no_pp_sample' | 'pp_pending' | 'pp_rejected' | 'released' | 'released_with_open_items';

export interface BulkRelease {
  status: BulkReleaseStatus;
  ppRound?: SampleRound;
  topApproved: boolean;
  openItems: string[];
}

function openSignOffItems(round: SampleRound): string[] {
  return Object.entries(round.signOff ?? {})
    .filter(([, state]) => state === 'not_ok' || state === 'pending')
    .map(([area, state]) => `${area} (${state === 'not_ok' ? 'not OK' : 'not checked'})`);
}

function isApprovedRound(round: SampleRound): boolean {
  return (
    round.decision === 'approved' ||
    (round.decision === 'approved_with_changes' && !round.measurements.some(isPendingSampleChange))
  );
}

/** Whether bulk can go ahead: an approved pre-production sample with every sign-off area OK or not applicable. */
export function bulkReleaseStatus(project: Pick<TechPackProject, 'sampleRounds'>): BulkRelease {
  const rounds = sortedSampleRounds(project).filter((round) => round.decision !== 'cancelled');
  const pp = rounds.filter((round) => round.stage === 'pre_production');
  const topApproved = rounds.some((round) => round.stage === 'top_of_production' && isApprovedRound(round));
  const approvedPp = [...pp].reverse().find(isApprovedRound);
  if (approvedPp) {
    const openItems = openSignOffItems(approvedPp);
    return {
      status: openItems.length ? 'released_with_open_items' : 'released',
      ppRound: approvedPp,
      topApproved,
      openItems,
    };
  }
  const latest = pp[pp.length - 1];
  if (!latest) return { status: 'no_pp_sample', topApproved, openItems: [] };
  return {
    status: latest.decision === 'rejected' ? 'pp_rejected' : 'pp_pending',
    ppRound: latest,
    topApproved,
    openItems: [],
  };
}

export const BULK_RELEASE_LABELS: Record<BulkReleaseStatus, string> = {
  no_pp_sample: 'No pre-production sample yet',
  pp_pending: 'Pre-production sample waiting for approval',
  pp_rejected: 'Pre-production sample rejected',
  released: 'Bulk released: pre-production sample approved',
  released_with_open_items: 'Pre-production sample approved with open sign-off items',
};

export function signOffFindings(
  project: Pick<TechPackProject, 'sampleRounds' | 'compliance'>,
): ReturnType<typeof sampleRoundFindings> {
  const findings: ReturnType<typeof sampleRoundFindings> = [];
  const release = bulkReleaseStatus(project);
  const orders = project.compliance?.productionOrders ?? [];
  if (orders.length > 0 && release.status !== 'released' && release.status !== 'released_with_open_items') {
    findings.push({
      id: 'sgn001',
      ruleId: 'SGN-001',
      severity: 'warning',
      category: 'sample_follow_up',
      section: 'samples',
      entityId: release.ppRound?.id ?? 'bulk',
      title: 'Production orders recorded without an approved pre-production sample',
      detail: `${BULK_RELEASE_LABELS[release.status]}. ${orders.length} order${orders.length === 1 ? '' : 's'} on the Weights and batches tab.`,
      remediationHint: 'Approve a pre-production (PP) sample before bulk cutting.',
    });
  }
  for (const round of sortedSampleRounds(project)) {
    if ((round.stage !== 'pre_production' && round.stage !== 'top_of_production') || !isApprovedRound(round)) continue;
    const open = openSignOffItems(round);
    if (open.length > 0) {
      findings.push({
        id: `sgn002_${round.id}`,
        ruleId: 'SGN-002',
        severity: 'warning',
        category: 'sample_follow_up',
        section: 'samples',
        entityId: round.id,
        title: `${SAMPLE_STAGE_LABELS[round.stage]} approved with open sign-off items`,
        detail: `Round ${round.roundNumber}: ${open.join(', ')}.`,
        remediationHint: 'Resolve each item, or record why it is accepted.',
      });
    } else if (Object.keys(round.signOff ?? {}).length === 0) {
      findings.push({
        id: `sgn003_${round.id}`,
        ruleId: 'SGN-003',
        severity: 'info',
        category: 'sample_follow_up',
        section: 'samples',
        entityId: round.id,
        title: `${SAMPLE_STAGE_LABELS[round.stage]} approved without a sign-off checklist`,
        detail: `Round ${round.roundNumber}: fabric, colour, trims, construction, measurements, artwork, labels and packaging were not marked.`,
        remediationHint: 'Mark each area as OK, not OK or not applicable.',
      });
    }
  }
  return findings;
}
