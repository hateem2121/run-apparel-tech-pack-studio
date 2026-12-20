import { extractReferencedPomTokens, normalizePomFormulaToken } from './measurementEngine';
import { MEASUREMENT_CODE_LIMIT, MEASUREMENT_FORMULA_LIMIT, type PointOfMeasure } from './schemas';

export function measurementFormulaToken(code: string): string | undefined {
  const token = normalizePomFormulaToken(code);
  return extractReferencedPomTokens(token).includes(token) ? token : undefined;
}

export function measurementCodeKey(code: string): string {
  return measurementFormulaToken(code) ?? code.trim().toUpperCase();
}

export function groupMeasurementCodes(rows: PointOfMeasure[]): Map<string, PointOfMeasure[]> {
  const groups = new Map<string, PointOfMeasure[]>();
  for (const row of rows) {
    const key = measurementCodeKey(row.pomCode);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export function nextUnusedMeasurementCode(taken: ReadonlySet<string>, start = 1): string {
  for (let index = start; ; index++) {
    const code = `POM-${String(index).padStart(2, '0')}`;
    if (!taken.has(measurementCodeKey(code))) return code;
  }
}

export function replaceMeasurementFormulaTokens(expression: string, tokens: ReadonlyMap<string, string>): string {
  return expression.replace(/\b[A-Za-z][A-Za-z0-9_]*\b/g, (token) => tokens.get(token.toUpperCase()) ?? token);
}

function referencesTo(rows: PointOfMeasure[], token: string | undefined): PointOfMeasure[] {
  if (!token) return [];
  return rows.filter((row) => row.gradingFormula && extractReferencedPomTokens(row.gradingFormula).includes(token));
}

export function planMeasurementCodeChange(rows: PointOfMeasure[], source: PointOfMeasure, value: string) {
  const code = value.trim();
  const previousToken = measurementFormulaToken(source.pomCode);
  const nextToken = measurementFormulaToken(code);
  const otherRows = rows.filter((row) => row.id !== source.id);
  const previousMatches = otherRows.filter(
    (row) => previousToken && measurementFormulaToken(row.pomCode) === previousToken,
  );
  const previousUsers = code !== source.pomCode && previousToken !== nextToken ? referencesTo(rows, previousToken) : [];
  const updates = previousMatches.length ? [] : previousUsers;
  const newUsers = previousToken === nextToken ? [] : referencesTo(rows, nextToken);
  const replacement = new Map(previousToken && nextToken ? [[previousToken, nextToken]] : []);
  const changedFormulas = new Map(
    updates.map((row) => [row.id, replaceMeasurementFormulaTokens(row.gradingFormula ?? '', replacement)]),
  );
  let error = '';
  if (!code) error = 'Enter a measurement code.';
  else if (code.length > MEASUREMENT_CODE_LIMIT) error = `Use ${MEASUREMENT_CODE_LIMIT} characters or fewer.`;
  else if (
    code !== source.pomCode &&
    otherRows.some((row) => measurementCodeKey(row.pomCode) === measurementCodeKey(code))
  ) {
    error = 'That code is already used by another measurement. Enter a different code.';
  } else if (updates.length && !nextToken) {
    error =
      'Formulas use this measurement. Start the code with a letter and use a code other than BASE, INDEX, ABS_INDEX or STEP.';
  } else {
    const long = updates.find((row) => (changedFormulas.get(row.id) ?? '').length > MEASUREMENT_FORMULA_LIMIT);
    if (long) error = `The new code makes the formula for ${long.pomCode} too long. Use a shorter code.`;
  }
  return {
    code,
    error,
    changedFormulas,
    updatedRows: updates,
    newUsers,
    sharedCode: previousUsers.length && previousMatches.length ? previousMatches : [],
  };
}

/** Translate references by the identity of each source row, in one pass even if codes were swapped. */
export function translateMeasurementFormulas(rows: PointOfMeasure[], destination: PointOfMeasure[]): PointOfMeasure[] {
  const codesById = new Map(destination.map((row) => [row.id, row.pomCode]));
  if (!rows.some((row) => codesById.has(row.id) && codesById.get(row.id) !== row.pomCode)) return rows;
  const destinationById = new Map(destination.map((row) => [row.id, measurementFormulaToken(row.pomCode)]));
  const from = new Map<string, string | undefined>();
  for (const row of rows) {
    const token = measurementFormulaToken(row.pomCode);
    if (token) from.set(token, from.has(token) ? undefined : destinationById.get(row.id));
  }
  const replacements = new Map<string, string>();
  for (const [token, target] of from) {
    if (target && token !== target) replacements.set(token, target);
  }
  if (!replacements.size) return rows;
  let changed = false;
  const translated = rows.map((row) => {
    if (!row.gradingFormula) return row;
    const gradingFormula = replaceMeasurementFormulaTokens(row.gradingFormula, replacements);
    if (gradingFormula === row.gradingFormula) return row;
    changed = true;
    return { ...row, gradingFormula };
  });
  return changed ? translated : rows;
}
