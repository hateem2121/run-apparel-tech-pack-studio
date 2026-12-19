import { synchronizeCrossModuleLinks } from './manufacturingEngine';
import { applyMeasurementCodeChoices, planMergedMeasurementCodes } from './measurementCodeConflicts';
import { translateMeasurementFormulas } from './measurementCodes';
import { type FormulaCodeProtection, planFormulaCodeProtection } from './measurementFormulaMerge';
import { applyMeasurementRemoval, measurementsUsingFormulaSource } from './measurementRemoval';
import { listPartReferences, removePartAndClearReferences } from './partReferences';
import type { BomEntry, PointOfMeasure, TechPackProject } from './schemas';
import { describeSpecificationReference, listSpecificationReferences } from './specificationReferences';

export interface DraftConflict {
  field: string;
  saved: unknown;
  draft: unknown;
  linkedRemoval?: { kind: 'measurement' | 'part'; label: string; uses: string[] };
  measurementCodeConflict?: boolean;
  formulaCodeProtection?: FormulaCodeProtection;
}

type RemovableItem = { section: 'pointsOfMeasure'; row: PointOfMeasure } | { section: 'bomEntries'; row: BomEntry };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameValue(left: unknown, right: unknown): boolean {
  return left === right || JSON.stringify(left) === JSON.stringify(right);
}

function rowsById(value: unknown): Map<string, Record<string, unknown>> | null {
  if (!Array.isArray(value)) return null;
  const rows = new Map<string, Record<string, unknown>>();
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id || rows.has(item.id)) return null;
    rows.set(item.id, item);
  }
  return rows;
}

function measurementContent(record: Record<string, unknown>) {
  const { updatedAt: _updatedAt, updatedBy: _updatedBy, ...content } = record;
  return content;
}

function mergeFields(
  base: TechPackProject,
  draft: TechPackProject,
  saved: TechPackProject,
  preferDraft = false,
): { project: TechPackProject; conflicts: DraftConflict[] } {
  const conflicts: DraftConflict[] = [];

  function merge(before: unknown, local: unknown, current: unknown, path: string): unknown {
    if (sameValue(before, local) || sameValue(local, current)) return current;
    if (sameValue(before, current)) return local;

    if (isRecord(before) && isRecord(local) && isRecord(current)) {
      // A checked value and its source record describe the same measurement.
      if (
        [before, local, current].every((item) => 'value' in item && 'verificationStatus' in item && 'origin' in item)
      ) {
        if (sameValue(measurementContent(before), measurementContent(local))) return current;
        if (sameValue(measurementContent(before), measurementContent(current))) return local;
        if (sameValue(measurementContent(local), measurementContent(current))) return current;
        conflicts.push({ field: path, saved: current.value, draft: local.value });
        return preferDraft ? local : current;
      }
      const keys = new Set([...Object.keys(before), ...Object.keys(local), ...Object.keys(current)]);
      return Object.fromEntries(
        [...keys].map((key) => [key, merge(before[key], local[key], current[key], path ? `${path}.${key}` : key)]),
      );
    }

    const originalRows = rowsById(before);
    const localRows = rowsById(local);
    const savedRows = rowsById(current);
    if (originalRows && localRows && savedRows) {
      if (path === 'sizeSystem.sizes') {
        const baseSize = (rows: Map<string, Record<string, unknown>>) =>
          [...rows.values()].find((row) => row.isBaseSize === true);
        const previousBase = baseSize(originalRows);
        const draftBase = baseSize(localRows);
        const savedBase = baseSize(savedRows);
        if (
          draftBase?.id !== previousBase?.id &&
          savedBase?.id !== previousBase?.id &&
          draftBase?.id !== savedBase?.id
        ) {
          conflicts.push({ field: 'sizeSystem.baseSize', saved: savedBase?.code, draft: draftBase?.code });
          return preferDraft ? local : current;
        }
      }
      const originalIds = [...originalRows.keys()];
      const draftIds = [...localRows.keys()];
      const savedIds = [...savedRows.keys()];
      const sharedIds = new Set(originalIds.filter((id) => localRows.has(id) && savedRows.has(id)));
      const originalOrder = originalIds.filter((id) => sharedIds.has(id));
      const draftOrder = draftIds.filter((id) => sharedIds.has(id));
      const savedOrder = savedIds.filter((id) => sharedIds.has(id));
      const draftReordered = !sameValue(originalOrder, draftOrder);
      const savedReordered = !sameValue(originalOrder, savedOrder);
      const conflictingOrder = draftReordered && savedReordered && !sameValue(draftOrder, savedOrder);
      if (conflictingOrder) conflicts.push({ field: `${path}.order`, saved: savedOrder, draft: draftOrder });

      const keepDraftOrder = draftReordered && (!savedReordered || (conflictingOrder && preferDraft));
      const order = keepDraftOrder ? [...draftIds] : [...savedIds];
      const additions = keepDraftOrder ? savedIds : draftIds;
      const included = new Set(order);
      let previous: string | undefined;
      for (const id of additions) {
        if (!included.has(id)) {
          const index = previous === undefined ? 0 : order.indexOf(previous) + 1;
          order.splice(index, 0, id);
          included.add(id);
        }
        previous = id;
      }
      return order.flatMap((id) => {
        const row = merge(originalRows.get(id), localRows.get(id), savedRows.get(id), `${path}.${id}`);
        return row === undefined ? [] : [row];
      });
    }

    conflicts.push({ field: path, saved: current, draft: local });
    return preferDraft ? local : current;
  }

  const keepSavedMetadata = {
    id: saved.id,
    schemaVersion: saved.schemaVersion,
    organizationId: saved.organizationId,
    ownerUserId: saved.ownerUserId,
    revisionNumber: saved.revisionNumber,
    revisionLabel: saved.revisionLabel,
    revisionNotes: saved.revisionNotes,
    createdAt: saved.createdAt,
    updatedAt: saved.updatedAt,
    lastSavedByUserId: saved.lastSavedByUserId,
  };
  const project = merge(
    { ...base, ...keepSavedMetadata },
    { ...draft, ...keepSavedMetadata },
    saved,
    '',
  ) as TechPackProject;
  return { project, conflicts };
}

function mergeWithMeasurementCodes(
  base: TechPackProject,
  draft: TechPackProject,
  saved: TechPackProject,
  preferDraft: boolean,
) {
  const first = mergeFields(base, draft, saved, preferDraft);
  const codeOrRowConflict = first.conflicts.some((conflict) =>
    /^pointsOfMeasure\.[^.]+(?:\.pomCode)?$/.test(conflict.field),
  );
  const formulaConflict = first.conflicts.some((conflict) =>
    /^pointsOfMeasure\.[^.]+\.gradingFormula$/.test(conflict.field),
  );
  const alternate =
    codeOrRowConflict || formulaConflict ? mergeFields(base, draft, saved, !preferDraft).project.pointsOfMeasure : [];
  const plan = planMergedMeasurementCodes(
    first.project.pointsOfMeasure,
    draft.pointsOfMeasure,
    saved.pointsOfMeasure,
    alternate,
  );
  const choices = new Map(plan ? (preferDraft ? plan.draftCodes : plan.savedCodes) : []);
  const provisional = choices.size
    ? applyMeasurementCodeChoices(first.project.pointsOfMeasure, choices)
    : first.project.pointsOfMeasure;
  const formulaProtections = planFormulaCodeProtection(
    provisional,
    [first.project.pointsOfMeasure, alternate],
    [base.pointsOfMeasure, draft.pointsOfMeasure, saved.pointsOfMeasure],
  );
  for (const [id, protection] of formulaProtections) choices.set(id, protection.kept);
  const destination = formulaProtections.size ? applyMeasurementCodeChoices(provisional, choices) : provisional;
  const translate = (version: TechPackProject) => {
    const pointsOfMeasure = translateMeasurementFormulas(version.pointsOfMeasure, destination);
    return pointsOfMeasure === version.pointsOfMeasure ? version : { ...version, pointsOfMeasure };
  };
  const original = translate(base);
  const local = translate(draft);
  const current = translate(saved);
  const result =
    original === base && local === draft && current === saved
      ? first
      : mergeFields(original, local, current, preferDraft);
  if (!choices.size) return result;

  const describe = (rows: PointOfMeasure[], values: ReadonlyMap<string, string>) =>
    rows.map((row) => `${row.name} · ${values.get(row.id) ?? row.pomCode}`).join('\n');
  const conflicts: DraftConflict[] =
    plan?.groups.map((rows) => ({
      field: `measurementCodes.${rows[0].id}`,
      saved: describe(rows, preferDraft ? plan.savedCodes : choices),
      draft: describe(rows, preferDraft ? choices : plan.draftCodes),
      measurementCodeConflict: true,
    })) ?? [];
  for (const [id, protection] of formulaProtections) {
    conflicts.push({
      field: `measurementCodes.${id}.formula`,
      saved: saved.pointsOfMeasure.find((row) => row.id === id)?.pomCode,
      draft: draft.pointsOfMeasure.find((row) => row.id === id)?.pomCode,
      formulaCodeProtection: protection,
    });
  }
  const groupedFields = new Set([...choices.keys()].map((id) => `pointsOfMeasure.${id}.pomCode`));
  return {
    project: {
      ...result.project,
      pointsOfMeasure: applyMeasurementCodeChoices(result.project.pointsOfMeasure, choices),
    },
    conflicts: [...conflicts, ...result.conflicts.filter((conflict) => !groupedFields.has(conflict.field))],
  };
}

function keepReviewOnEditedRows<Row extends { id: string }, Key extends keyof Row>(
  restored: Row[],
  edited: Row[],
  afterRemoval: Row[],
  reviewKey: Key,
): Row[] {
  const editedById = new Map(edited.map((row) => [row.id, row]));
  const expectedById = new Map(afterRemoval.map((row) => [row.id, row]));
  return restored.map((row) => {
    const actual = editedById.get(row.id);
    if (!actual || actual[reviewKey] === row[reviewKey] || sameValue(actual, expectedById.get(row.id))) return row;
    // A different result or instruction must keep the review state of the edited record.
    return { ...row, [reviewKey]: actual[reviewKey] };
  });
}

function cancelRemoval(base: TechPackProject, removedVersion: TechPackProject, item: RemovableItem): TechPackProject {
  // Reverse the removal and its link changes using the same merge used for ordinary edits.
  const afterRemoval =
    item.section === 'pointsOfMeasure'
      ? applyMeasurementRemoval(base, item.row.id)
      : removePartAndClearReferences(base, item.row.id, base.updatedAt);
  const { project: restored } = mergeFields(afterRemoval, base, removedVersion);
  return {
    ...restored,
    qualityRequirements:
      restored.qualityRequirements &&
      keepReviewOnEditedRows(
        restored.qualityRequirements,
        removedVersion.qualityRequirements ?? [],
        afterRemoval.qualityRequirements ?? [],
        'reviewDecision',
      ),
    constructionSpecs:
      item.section === 'bomEntries'
        ? keepReviewOnEditedRows(
            restored.constructionSpecs,
            removedVersion.constructionSpecs,
            afterRemoval.constructionSpecs,
            'verificationStatus',
          )
        : restored.constructionSpecs,
  };
}

function itemIds(project: TechPackProject) {
  return {
    pointsOfMeasure: new Set(project.pointsOfMeasure.map((row) => row.id)),
    bomEntries: new Set(project.bomEntries.map((row) => row.id)),
  };
}

function referencesToRemovedItem(
  project: TechPackProject,
  item: RemovableItem,
  retainedVersion: TechPackProject,
): string[] {
  if (item.section === 'bomEntries') {
    // Include the removed part when looking up older sewing links that used its printed code.
    const retained = retainedVersion.bomEntries.find((row) => row.id === item.row.id);
    const versions = retained && retained.partCode !== item.row.partCode ? [item.row, retained] : [item.row];
    return versions.flatMap((row) =>
      listPartReferences({ ...project, bomEntries: [...project.bomEntries, row] }, row.id),
    );
  }
  const retained = retainedVersion.pointsOfMeasure.find((row) => row.id === item.row.id);
  const formulaUsers = measurementsUsingFormulaSource(project.pointsOfMeasure, item.row);
  if (retained && retained.pomCode !== item.row.pomCode) {
    formulaUsers.push(...measurementsUsingFormulaSource(project.pointsOfMeasure, retained));
  }
  return [
    ...formulaUsers.map((row) => `Size formula for ${row.pomCode} · ${row.name}`),
    ...listSpecificationReferences(project, 'pom', item.row.id).map(describeSpecificationReference),
  ];
}

/** Reapply independent edits and hold any removal that would break a newly combined link. */
export function mergeProjectDraft(
  base: TechPackProject,
  draft: TechPackProject,
  saved: TechPackProject,
  preferDraft = false,
): { project: TechPackProject; conflicts: DraftConflict[] } {
  let draftWithLinks = draft;
  let savedWithLinks = saved;
  let merged = mergeWithMeasurementCodes(base, draftWithLinks, savedWithLinks, preferDraft);
  const linkConflicts: DraftConflict[] = [];
  const knownItems: RemovableItem[] = [
    ...base.pointsOfMeasure.map((row) => ({ section: 'pointsOfMeasure' as const, row })),
    ...base.bomEntries.map((row) => ({ section: 'bomEntries' as const, row })),
  ];

  // Restoring a measurement may also restore its formula, which can require another removed row.
  while (true) {
    const inDraft = itemIds(draftWithLinks);
    const inSaved = itemIds(savedWithLinks);
    const removals = knownItems.filter(
      ({ section, row }) => inDraft[section].has(row.id) !== inSaved[section].has(row.id),
    );
    if (!removals.length) break;

    const possibilities = [merged.project];
    if (merged.conflicts.length)
      possibilities.push(mergeWithMeasurementCodes(base, draftWithLinks, savedWithLinks, !preferDraft).project);
    const versions = possibilities.map((project) => ({ project, ids: itemIds(project) }));
    let restoredItem = false;
    for (const item of removals) {
      const { section, row } = item;
      const removedFromDraft = !inDraft[section].has(row.id);
      const retainedVersion = removedFromDraft ? savedWithLinks : draftWithLinks;
      const uses = new Set(
        versions.flatMap(({ project, ids }) =>
          ids[section].has(row.id) ? [] : referencesToRemovedItem(project, item, retainedVersion),
        ),
      );
      if (!uses.size) continue;

      const kind = section === 'pointsOfMeasure' ? 'measurement' : 'part';
      const label =
        item.section === 'pointsOfMeasure'
          ? `${item.row.pomCode} · ${item.row.name}`
          : `${item.row.partCode} · ${item.row.componentName}`;
      const removal = `Removes this ${kind} and clears its links.`;
      const kept = `Keeps this ${kind}.`;
      linkConflicts.push({
        field: `${section}.${row.id}.removal`,
        saved: removedFromDraft ? kept : removal,
        draft: removedFromDraft ? removal : kept,
        linkedRemoval: { kind, label, uses: [...uses] },
      });
      if (removedFromDraft) draftWithLinks = cancelRemoval(base, draftWithLinks, item);
      else savedWithLinks = cancelRemoval(base, savedWithLinks, item);
      restoredItem = true;
    }
    if (!restoredItem) break;
    merged = mergeWithMeasurementCodes(base, draftWithLinks, savedWithLinks, preferDraft);
  }
  const project = linkConflicts.length
    ? synchronizeCrossModuleLinks(merged.project, merged.project.updatedAt)
    : merged.project;
  return { project, conflicts: [...linkConflicts, ...merged.conflicts] };
}
