import { groupMeasurementCodes, measurementCodeKey, nextUnusedMeasurementCode } from './measurementCodes';
import type { PointOfMeasure } from './schemas';

export function planMergedMeasurementCodes(
  merged: PointOfMeasure[],
  draft: PointOfMeasure[],
  saved: PointOfMeasure[],
  alternate: PointOfMeasure[] = [],
) {
  const byId = new Map(merged.map((row) => [row.id, row]));
  const collisions = [
    ...groupMeasurementCodes(merged),
    ...groupMeasurementCodes(alternate.filter((row) => byId.has(row.id))),
  ].filter(([, rows]) => rows.length > 1);
  if (!collisions.length) return null;

  const draftGroups = groupMeasurementCodes(draft);
  const savedGroups = groupMeasurementCodes(saved);
  const sharedCode = collisions.filter(
    ([key, rows]) =>
      ![draftGroups, savedGroups].some((groups) =>
        rows.every((row) => groups.get(key)?.some((previous) => previous.id === row.id)),
      ),
  );
  if (!sharedCode.length) return null;

  // A second code can be freed by an edit in the other tab. Keep those edits together too.
  const codesById = new Map<string, Set<string>>();
  const idsByCode = new Map<string, Set<string>>();
  for (const row of [...merged, ...draft, ...saved, ...alternate]) {
    if (!byId.has(row.id)) continue;
    const key = measurementCodeKey(row.pomCode);
    const keys = codesById.get(row.id) ?? new Set<string>();
    const ids = idsByCode.get(key) ?? new Set<string>();
    keys.add(key);
    ids.add(row.id);
    codesById.set(row.id, keys);
    idsByCode.set(key, ids);
  }
  const visited = new Set<string>();
  const groups: PointOfMeasure[][] = [];
  for (const [, rows] of sharedCode) {
    if (visited.has(rows[0].id)) continue;
    const ids = new Set(rows.map((row) => row.id));
    for (const id of ids) {
      for (const key of codesById.get(id) ?? []) {
        for (const linkedId of idsByCode.get(key) ?? []) ids.add(linkedId);
      }
      visited.add(id);
    }
    groups.push(merged.filter((row) => ids.has(row.id)));
  }

  const affected = new Set(groups.flatMap((rows) => rows.map((row) => row.id)));
  const reserveCodes = (preferred: PointOfMeasure[]) => {
    const preferredById = new Map(preferred.map((row) => [row.id, row.pomCode]));
    const proposed = new Map<string, string>();
    const occupied = new Set(
      merged.filter((row) => !affected.has(row.id)).map((row) => measurementCodeKey(row.pomCode)),
    );
    for (const row of merged) {
      const code = preferredById.get(row.id);
      if (affected.has(row.id) && code !== undefined) {
        proposed.set(row.id, code);
        occupied.add(measurementCodeKey(code));
      }
    }
    for (const row of merged) {
      if (!affected.has(row.id) || proposed.has(row.id)) continue;
      // A new row may be absent from the preferred tab. Keep it and propose a free code.
      const code = occupied.has(measurementCodeKey(row.pomCode))
        ? nextUnusedMeasurementCode(new Set([...occupied, ...idsByCode.keys()]), merged.length + 1)
        : row.pomCode;
      proposed.set(row.id, code);
      occupied.add(measurementCodeKey(code));
    }
    return proposed;
  };
  const draftCodes = reserveCodes(draft);
  const savedCodes = reserveCodes(saved);
  return { groups, draftCodes, savedCodes };
}

export function applyMeasurementCodeChoices(
  rows: PointOfMeasure[],
  codes: ReadonlyMap<string, string>,
): PointOfMeasure[] {
  return rows.map((row) => {
    const pomCode = codes.get(row.id);
    return pomCode !== undefined && pomCode !== row.pomCode ? { ...row, pomCode } : row;
  });
}
