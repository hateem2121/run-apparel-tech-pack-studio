import {
  groupMeasurementCodes,
  measurementCodeKey,
  measurementFormulaToken,
  replaceMeasurementFormulaTokens,
} from './measurementCodes';
import { extractReferencedPomTokens } from './measurementEngine';
import { MEASUREMENT_FORMULA_LIMIT, type PointOfMeasure } from './schemas';

export interface FormulaCodeProtection {
  label: string;
  requested: string;
  kept: string;
  users: string[];
  lengthLimit: boolean;
}

export function planFormulaCodeProtection(
  destination: PointOfMeasure[],
  alternatives: PointOfMeasure[][],
  versions: PointOfMeasure[][],
): Map<string, FormulaCodeProtection> {
  const destinationById = new Map(destination.map((row) => [row.id, row]));
  if (
    !versions.some((rows) =>
      rows.some((row) => {
        const chosen = destinationById.get(row.id);
        return chosen && chosen.pomCode !== row.pomCode;
      }),
    )
  )
    return new Map();
  const relevantFormulas = new Map<string, Set<string>>();
  for (const rows of alternatives) {
    for (const row of rows) {
      if (!row.gradingFormula || !destinationById.has(row.id)) continue;
      const formulas = relevantFormulas.get(row.id) ?? new Set<string>();
      formulas.add(row.gradingFormula);
      relevantFormulas.set(row.id, formulas);
    }
  }
  if (!relevantFormulas.size) return new Map();

  const codesById = new Map<string, Set<string>>();
  const requirements = versions.flatMap((rows) => {
    const groups = groupMeasurementCodes(rows);
    for (const row of rows) {
      const codes = codesById.get(row.id) ?? new Set<string>();
      codes.add(row.pomCode);
      codesById.set(row.id, codes);
    }
    return rows.flatMap((user) => {
      const formula = user.gradingFormula;
      if (!formula || !relevantFormulas.get(user.id)?.has(formula)) return [];
      const sources = extractReferencedPomTokens(formula).flatMap((token) => {
        const matching = groups.get(token);
        return matching?.length === 1 && destinationById.has(matching[0].id) ? [{ token, source: matching[0] }] : [];
      });
      return [{ user, formula, sources }];
    });
  });

  const chosen = new Map(destination.map((row) => [row.id, row.pomCode]));
  const owners = new Map(
    [...groupMeasurementCodes(destination)].map(([key, rows]) => [key, new Set(rows.map((row) => row.id))]),
  );
  const result = new Map<string, FormulaCodeProtection>();
  const isFree = (code: string, id: string) =>
    [...(owners.get(measurementCodeKey(code)) ?? [])].every((owner) => owner === id);

  const protect = (source: PointOfMeasure, cap?: number) => {
    const candidates = [source.pomCode, ...(codesById.get(source.id) ?? [])];
    let code = candidates.find((candidate) => {
      const token = measurementFormulaToken(candidate);
      return token && token.length <= (cap ?? Number.MAX_SAFE_INTEGER) && isFree(candidate, source.id);
    });
    if (!code) {
      // An old code may have been assigned to a different row in the other tab.
      for (let sequence = 0; ; sequence++) {
        const suffix = sequence < 26 ? String.fromCharCode(65 + sequence) : `M${sequence - 25}`;
        if (isFree(suffix, source.id)) {
          code = suffix;
          break;
        }
      }
    }
    const previous = chosen.get(source.id);
    if (previous !== undefined) owners.get(measurementCodeKey(previous))?.delete(source.id);
    const key = measurementCodeKey(code);
    const nextOwners = owners.get(key) ?? new Set<string>();
    nextOwners.add(source.id);
    owners.set(key, nextOwners);
    chosen.set(source.id, code);

    const row = destinationById.get(source.id);
    if (!row) return;
    const existing = result.get(source.id);
    result.set(source.id, {
      label: row.name,
      requested: row.pomCode,
      kept: code,
      users: [],
      lengthLimit: Boolean(existing?.lengthLimit || cap),
    });
  };

  const selectedToken = (source: PointOfMeasure) => measurementFormulaToken(chosen.get(source.id) ?? '');
  for (const { sources } of requirements) {
    for (const { source } of sources) {
      if (!selectedToken(source)) protect(source);
    }
  }
  for (const { formula, sources } of requirements) {
    if (formula.length > MEASUREMENT_FORMULA_LIMIT) continue;
    const translated = () =>
      replaceMeasurementFormulaTokens(
        formula,
        new Map(sources.map(({ token, source }) => [token, selectedToken(source) ?? token])),
      );
    for (const { token, source } of sources) {
      if (translated().length <= MEASUREMENT_FORMULA_LIMIT) break;
      if ((selectedToken(source)?.length ?? 0) > token.length) protect(source, token.length);
    }
  }
  for (const [id, protection] of result) {
    protection.users = [
      ...new Set(
        requirements
          .filter((requirement) => requirement.sources.some(({ source }) => source.id === id))
          .map(({ user }) => {
            const current = destinationById.get(user.id) ?? user;
            return `${chosen.get(user.id) ?? current.pomCode} · ${current.name}`;
          }),
      ),
    ];
  }
  return result;
}
