import type { ColourTolerance, LabDipOption, LabDipRound } from './sampleSchemas';
import type { ColorwayVariant, TechPackProject } from './schemas';

export interface LabDipOptionEvaluation {
  primaryOk: boolean | null;
  secondaryOk: boolean | null;
  /** True when every measured light is within tolerance, null when nothing is measured or no tolerance is set. */
  withinTolerance: boolean | null;
}

export function evaluateLabDipOption(
  option: LabDipOption,
  tolerance: ColourTolerance | undefined,
): LabDipOptionEvaluation {
  if (!tolerance) return { primaryOk: null, secondaryOk: null, withinTolerance: null };
  const primaryOk = option.deltaEPrimary === null ? null : option.deltaEPrimary <= tolerance.primaryMax;
  const secondaryOk =
    option.deltaESecondary === null || tolerance.secondaryMax === undefined
      ? null
      : option.deltaESecondary <= tolerance.secondaryMax;
  const results = [primaryOk, secondaryOk].filter((value): value is boolean => value !== null);
  return { primaryOk, secondaryOk, withinTolerance: results.length === 0 ? null : results.every(Boolean) };
}

export function sortedLabDips(colorway: Pick<ColorwayVariant, 'labDips'>): LabDipRound[] {
  return [...(colorway.labDips ?? [])].sort((a, b) => a.roundNumber - b.roundNumber);
}

export function approvedLabDip(colorway: Pick<ColorwayVariant, 'labDips'>): LabDipRound | undefined {
  return [...sortedLabDips(colorway)].reverse().find((round) => round.decision === 'approved');
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

export function createLabDipRound(
  colorway: ColorwayVariant,
  input: { millName?: string; materialId?: string; submittedOn?: string; optionCodes?: string[] },
  actorId: string,
  nowIso = new Date().toISOString(),
  makeId: (prefix: string) => string = newId,
): LabDipRound {
  const rounds = sortedLabDips(colorway);
  return {
    id: makeId('dip'),
    roundNumber: (rounds[rounds.length - 1]?.roundNumber ?? 0) + 1,
    ...(input.materialId ? { materialId: input.materialId } : {}),
    millName: input.millName?.trim() ?? '',
    ...(input.submittedOn ? { submittedOn: input.submittedOn } : {}),
    options: (input.optionCodes ?? ['A', 'B', 'C']).map((code) => ({
      code,
      deltaEPrimary: null,
      deltaESecondary: null,
      note: '',
    })),
    decision: 'pending',
    decisionNote: '',
    spectralAssetIds: [],
    decisionHistory: [],
    createdAt: nowIso,
    createdByUserId: actorId,
  };
}

export interface ColourFinding {
  id: string;
  ruleId: 'COL-001' | 'COL-002' | 'COL-003';
  severity: 'warning' | 'info';
  category: 'colorway_discrepancy';
  section: 'colorways';
  entityId: string;
  title: string;
  detail: string;
  remediationHint: string;
}

export function colourApprovalFindings(project: TechPackProject): ColourFinding[] {
  const findings: ColourFinding[] = [];
  for (const colorway of project.colorways) {
    const rounds = sortedLabDips(colorway);
    if (rounds.length === 0 || colorway.status === 'dropped') continue;
    const approved = approvedLabDip(colorway);
    if (!approved) {
      if (colorway.status === 'active') {
        findings.push({
          id: `col2_${colorway.id}`,
          ruleId: 'COL-002',
          severity: 'info',
          category: 'colorway_discrepancy',
          section: 'colorways',
          entityId: colorway.id,
          title: `No lab dip approved for ${colorway.code} ${colorway.name}`,
          detail: `${rounds.length} round${rounds.length === 1 ? '' : 's'} recorded; the latest is ${rounds[rounds.length - 1].decision}.`,
          remediationHint: 'Approve an option once it matches the colour standard within tolerance.',
        });
      }
      continue;
    }
    const option = approved.options.find((entry) => entry.code === approved.approvedOptionCode);
    if (!option) {
      findings.push({
        id: `col3_${colorway.id}`,
        ruleId: 'COL-003',
        severity: 'warning',
        category: 'colorway_discrepancy',
        section: 'colorways',
        entityId: colorway.id,
        title: `Approved lab dip for ${colorway.code} does not say which option`,
        detail: `Round ${approved.roundNumber} is approved without an option code, so the mill cannot tell which dip to match in bulk.`,
        remediationHint: 'Choose the approved option (A, B, C …).',
      });
      continue;
    }
    const tolerance = colorway.colourTolerance;
    if (tolerance && evaluateLabDipOption(option, tolerance).withinTolerance === false) {
      findings.push({
        id: `col1_${colorway.id}`,
        ruleId: 'COL-001',
        severity: 'warning',
        category: 'colorway_discrepancy',
        section: 'colorways',
        entityId: colorway.id,
        title: `Approved lab dip for ${colorway.code} is outside the colour tolerance`,
        detail: `Option ${option.code}: ΔE ${option.deltaEPrimary ?? '–'} under ${tolerance.primaryLight} (limit ${tolerance.primaryMax})${tolerance.secondaryLight ? `, ${option.deltaESecondary ?? '–'} under ${tolerance.secondaryLight} (limit ${tolerance.secondaryMax ?? '–'})` : ''}.`,
        remediationHint: 'Record why it was accepted, or ask for a new dip.',
      });
    }
  }
  return findings;
}

/**
 * Server-side rules for lab-dip rounds, as for sample rounds: the server stamps who decided and when and
 * keeps the history; a decision never returns to pending; decided rounds cannot be deleted; round numbers
 * and creation stamps never change.
 */
export function guardLabDipsOnSave(
  existingColorways: ColorwayVariant[],
  incomingColorways: ColorwayVariant[],
  actor: { userId: string; displayName: string; role: 'customer' | 'staff' | 'admin' | 'factory' },
  nowIso: string,
  options: { historyNote?: string } = {},
): ColorwayVariant[] {
  const existingById = new Map(existingColorways.map((colorway) => [colorway.id, colorway]));
  const result = incomingColorways.map((colorway) => {
    const before = existingById.get(colorway.id);
    const beforeRounds = new Map((before?.labDips ?? []).map((round) => [round.id, round]));
    if (!colorway.labDips && !before?.labDips) return colorway;
    const used = new Set((before?.labDips ?? []).map((round) => round.roundNumber));
    let next = Math.max(0, ...used) + 1;
    const guarded = (colorway.labDips ?? []).map((round): LabDipRound => {
      const existing = beforeRounds.get(round.id);
      const { decidedByUserId: _u, decidedByName: _n, decidedAt: _a, decisionHistory: _h, ...rest } = round;
      const history = existing?.decisionHistory ?? [];
      const decision =
        existing && existing.decision !== 'pending' && round.decision === 'pending'
          ? existing.decision
          : round.decision;
      const base = existing
        ? {
            ...rest,
            decision,
            roundNumber: existing.roundNumber,
            createdAt: existing.createdAt,
            createdByUserId: existing.createdByUserId,
          }
        : (() => {
            let roundNumber = round.roundNumber;
            if (used.has(roundNumber)) roundNumber = next;
            used.add(roundNumber);
            next = Math.max(next, roundNumber + 1);
            return { ...rest, decision, roundNumber, createdAt: nowIso, createdByUserId: actor.userId };
          })();
      // On a decided round, a different approved option is a new decision by whoever changed it,
      // and changed colour differences are recorded as an edit.
      const optionChanged =
        existing && existing.decision !== 'pending' && existing.approvedOptionCode !== round.approvedOptionCode;
      const valuesChanged =
        existing &&
        existing.decision !== 'pending' &&
        JSON.stringify(
          [...existing.options]
            .sort((x, y) => x.code.localeCompare(y.code))
            .map(({ code, deltaEPrimary, deltaESecondary, note }) => [code, deltaEPrimary, deltaESecondary, note]),
        ) !==
          JSON.stringify(
            [...round.options]
              .sort((x, y) => x.code.localeCompare(y.code))
              .map(({ code, deltaEPrimary, deltaESecondary, note }) => [code, deltaEPrimary, deltaESecondary, note]),
          );
      if (existing && existing.decision === decision && !optionChanged) {
        return {
          ...base,
          ...(existing.decidedByUserId ? { decidedByUserId: existing.decidedByUserId } : {}),
          ...(existing.decidedByName ? { decidedByName: existing.decidedByName } : {}),
          ...(existing.decidedAt ? { decidedAt: existing.decidedAt } : {}),
          decisionHistory: valuesChanged
            ? [
                ...history,
                {
                  decision,
                  byUserId: actor.userId,
                  byName: actor.displayName,
                  byRole: actor.role,
                  at: nowIso,
                  note: 'Lab-dip options changed after the decision',
                },
              ]
            : history,
        };
      }
      if (decision === 'pending') return { ...base, decisionHistory: history };
      return {
        ...base,
        decidedByUserId: actor.userId,
        decidedByName: actor.displayName,
        decidedAt: nowIso,
        decisionHistory: [
          ...history,
          {
            decision,
            byUserId: actor.userId,
            byName: actor.displayName,
            byRole: actor.role,
            at: nowIso,
            ...(options.historyNote
              ? { note: options.historyNote }
              : optionChanged && existing?.decision === decision
                ? {
                    note: `Approved option changed from ${existing?.approvedOptionCode ?? 'none'} to ${round.approvedOptionCode ?? 'none'}`,
                  }
                : {}),
          },
        ],
      };
    });
    const incomingIds = new Set(guarded.map((round) => round.id));
    for (const round of before?.labDips ?? []) {
      if (!incomingIds.has(round.id) && (round.decision !== 'pending' || round.decisionHistory.length > 0))
        guarded.push(round);
    }
    guarded.sort((a, b) => a.roundNumber - b.roundNumber);
    return { ...colorway, labDips: guarded };
  });
  // A colour removed from the pack keeps its decided lab dips: it comes back marked as dropped.
  const incomingIds = new Set(incomingColorways.map((colorway) => colorway.id));
  for (const colorway of existingColorways) {
    const decided = (colorway.labDips ?? []).filter(
      (round) => round.decision !== 'pending' || round.decisionHistory.length > 0,
    );
    if (!incomingIds.has(colorway.id) && decided.length > 0)
      result.push({ ...colorway, status: 'dropped', labDips: decided });
  }
  return result;
}
