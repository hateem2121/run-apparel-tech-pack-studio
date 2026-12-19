import { isSizeMeasurementOverride, recalculateAllProjectPoms } from '../../../domain/measurementEngine';
import {
  createUserTraceableNumber,
  type PointOfMeasure,
  type TechPackProject,
  type TraceableNumber,
  updateTraceableNumberWithInvalidation,
} from '../../../domain/schemas';
import { parseMeasureInput } from '../../components/measureInput';

/** A number column of the Expert table. Sizes other than the starting size are `{ size }`. */
export type MeasurementColumn = 'stepIncrement' | 'toleranceMinus' | 'tolerancePlus' | 'base' | { size: string };
/** One cell to write; `value` is what the pack stores (the lower allowed difference is a minus). */
export type CellEdit = { pomId: string; column: MeasurementColumn; value: number | null };
export type CellPosition = { row: number; column: number };
export type RejectedCell = { row: number; column: number; text: string; reason: string };

/**
 * Reads tab-separated text as Excel and Google Sheets copy it: rows end with
 * \r\n or \n, one trailing line end is ignored, and a cell in double quotes can
 * hold tabs, line ends and doubled quotes.
 */
export function parseClipboardTable(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let atCellStart = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && atCellStart) {
      quoted = true;
      atCellStart = false;
    } else if (ch === '\t') {
      row.push(cell);
      cell = '';
      atCellStart = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
    } else {
      cell += ch;
      atCellStart = false;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function columnKey(column: MeasurementColumn): string {
  return typeof column === 'string' ? column : `size:${column.size}`;
}

/** The number a cell shows now (the lower allowed difference as stored, a minus). */
export function cellValue(pom: PointOfMeasure, column: MeasurementColumn): number | null {
  if (column === 'stepIncrement') return pom.stepIncrement;
  if (column === 'toleranceMinus') return pom.toleranceMinus.value;
  if (column === 'tolerancePlus') return pom.tolerancePlus.value;
  if (column === 'base') return pom.baseSizeValue.value;
  return pom.gradedValues[column.size]?.value ?? null;
}

/** Why a cell cannot be typed in, or null when it can. */
export function lockedReason(pom: PointOfMeasure, column: MeasurementColumn): string | null {
  if (column === 'stepIncrement') {
    if (pom.gradingMethod === 'incremental') return null;
    return 'Step (+/-) can only be edited when the grading rule uses the same step between sizes. Open row settings to change the rule.';
  }
  if (typeof column === 'string') return null;
  if (pom.gradingMethod === 'manual' || isSizeMeasurementOverride(pom, column.size)) return null;
  return 'This size is worked out from the measurement’s rule. Open row settings to change the rule.';
}

function readCell(text: string, pom: PointOfMeasure, column: MeasurementColumn): number | null | { error: string } {
  const negativeAllowed =
    column === 'toleranceMinus' || column === 'stepIncrement' || pom.allowNegativeValues === true;
  const result = parseMeasureInput(text, negativeAllowed);
  if ('error' in result) return result;
  if (column === 'toleranceMinus' && result.value !== null) return -Math.abs(result.value);
  if (column === 'tolerancePlus' && result.value !== null) return Math.abs(result.value);
  return result.value;
}

/**
 * Plans a paste from `start`: "." or "," as the decimal mark, an empty cell
 * means no value, anything else is refused with a reason. Nothing is written
 * past the table's right or bottom edge.
 */
export function planPaste(
  start: CellPosition,
  cells: string[][],
  rows: PointOfMeasure[],
  columns: MeasurementColumn[],
): { edits: CellEdit[]; rejected: RejectedCell[] } {
  const edits: CellEdit[] = [];
  const rejected: RejectedCell[] = [];
  cells.forEach((line, i) => {
    const rowIndex = start.row + i;
    const pom = rows[rowIndex];
    if (!pom) return;
    line.forEach((text, j) => {
      const columnIndex = start.column + j;
      const column = columns[columnIndex];
      if (!column) return;
      const locked = lockedReason(pom, column);
      if (locked) {
        rejected.push({ row: rowIndex, column: columnIndex, text, reason: locked });
        return;
      }
      const value = readCell(text, pom, column);
      if (value !== null && typeof value === 'object') {
        rejected.push({ row: rowIndex, column: columnIndex, text, reason: value.error });
        return;
      }
      edits.push({ pomId: pom.id, column, value });
    });
  });
  return { edits, rejected };
}

/** Copies the value in `from` to the same column of each row down to `toRow`, skipping worked-out sizes. */
export function planFillDown(
  from: CellPosition,
  toRow: number,
  rows: PointOfMeasure[],
  columns: MeasurementColumn[],
): CellEdit[] {
  const source = rows[from.row];
  const column = columns[from.column];
  if (!source || !column) return [];
  if (column === 'stepIncrement' && lockedReason(source, column)) return [];
  const value = cellValue(source, column);
  const edits: CellEdit[] = [];
  for (let rowIndex = from.row + 1; rowIndex <= Math.min(toRow, rows.length - 1); rowIndex++) {
    if (!lockedReason(rows[rowIndex], column)) edits.push({ pomId: rows[rowIndex].id, column, value });
  }
  return edits;
}

function writeNumber(existing: TraceableNumber | undefined, value: number | null, actorId: string, nowIso: string) {
  return existing
    ? updateTraceableNumberWithInvalidation(existing, value, actorId, nowIso)
    : createUserTraceableNumber(value, actorId, nowIso);
}

/**
 * Writes many cells at once and works the other sizes out once at the end,
 * with the same rules as typing one cell (a checked value loses its check when
 * it changes).
 */
export function applyCellEdits(
  project: TechPackProject,
  edits: CellEdit[],
  actorId: string,
  nowIso: string,
): TechPackProject {
  if (edits.length === 0) return project;
  const byPom = new Map<string, CellEdit[]>();
  for (const edit of edits) byPom.set(edit.pomId, [...(byPom.get(edit.pomId) ?? []), edit]);
  let regrade = false;
  let changed = false;
  const poms = project.pointsOfMeasure.map((pom) => {
    const own = byPom.get(pom.id);
    if (!own) return pom;
    let next = pom;
    for (const { column, value } of own) {
      if (column === 'stepIncrement') {
        if (!lockedReason(next, column) && next.stepIncrement !== value) {
          next = { ...next, stepIncrement: value };
          regrade = true;
        }
      } else if (column === 'base') {
        const baseSizeValue = writeNumber(next.baseSizeValue, value, actorId, nowIso);
        if (baseSizeValue !== next.baseSizeValue) {
          next = { ...next, baseSizeValue };
          regrade = true;
        }
      } else if (column === 'toleranceMinus' || column === 'tolerancePlus') {
        const stored = value === null ? null : column === 'toleranceMinus' ? -Math.abs(value) : Math.abs(value);
        const cell = writeNumber(next[column], stored, actorId, nowIso);
        if (cell !== next[column]) next = { ...next, [column]: cell };
      } else if (!lockedReason(next, column)) {
        const existing = next.gradedValues[column.size];
        const cell = writeNumber(existing, value, actorId, nowIso);
        if (cell !== existing) {
          const keepOverride = isSizeMeasurementOverride(next, column.size);
          next = {
            ...next,
            gradedValues: { ...next.gradedValues, [column.size]: cell },
            manualSizeOverrides: keepOverride
              ? { ...next.manualSizeOverrides, [column.size]: true }
              : next.manualSizeOverrides,
          };
          regrade = true;
        }
      }
    }
    if (next !== pom) changed = true;
    return next;
  });
  if (!changed) return project;
  return {
    ...project,
    pointsOfMeasure: regrade
      ? recalculateAllProjectPoms(poms, project.sizeSystem.sizes, actorId, project.revisionNumber, nowIso).poms
      : poms,
    updatedAt: nowIso,
  };
}
