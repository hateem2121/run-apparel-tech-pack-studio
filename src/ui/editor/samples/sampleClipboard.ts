import {
  getSampleSizeMeasurement,
  roundSizeCodes,
} from '../../../domain/sampleEngine';
import type { SampleMeasurement, SampleRound, SampleSizeMeasurement } from '../../../domain/sampleSchemas';
import { parseMeasureInput } from '../../components/measureInput';
import { parseClipboardTable } from '../measurements/gridClipboard';

export type SamplePasteField = 'measuredValue' | 'requestedSpecValue';

export type SampleCellEdit = {
  pomId: string;
  pomCode: string;
  sizeCode: string;
  field: SamplePasteField;
  value: number | null;
};

export type SampleRejectedCell = {
  row: number;
  column: number;
  pomCode: string;
  sizeCode: string;
  text: string;
  reason: string;
};

export type SamplePastePlan = {
  edits: SampleCellEdit[];
  rejected: SampleRejectedCell[];
  ignoredOutOfBounds: number;
};

/**
 * Plans a TSV clipboard paste into a sample round's measurement table starting at
 * `(startRow, startSizeIndex)` for either `measuredValue` or `requestedSpecValue`.
 *
 * - Reuses `parseClipboardTable` (Excel & Google Sheets TSV) and `parseMeasureInput`.
 * - Ignores cells beyond the bottom or right edge of the table.
 * - Reports non-numeric or locked cells in `rejected` without discarding valid cells.
 */
export function planSamplePaste(
  text: string,
  round: Pick<SampleRound, 'sizeCode' | 'sizeCodes' | 'measurements'>,
  startRow: number,
  startSizeIndex: number,
  field: SamplePasteField,
  options: { removedPomIds?: ReadonlySet<string> } = {},
): SamplePastePlan {
  const cells = parseClipboardTable(text);
  const sizes = roundSizeCodes(round);
  const edits: SampleCellEdit[] = [];
  const rejected: SampleRejectedCell[] = [];
  let ignoredOutOfBounds = 0;

  cells.forEach((line, rowOffset) => {
    const rowIndex = startRow + rowOffset;
    const measurement = round.measurements[rowIndex];
    if (!measurement) {
      ignoredOutOfBounds += line.length;
      return;
    }
    line.forEach((rawText, colOffset) => {
      const sizeIndex = startSizeIndex + colOffset;
      const targetSize = sizes[sizeIndex];
      if (!targetSize) {
        ignoredOutOfBounds++;
        return;
      }

      if (field === 'requestedSpecValue') {
        if (options.removedPomIds?.has(measurement.pomId)) {
          rejected.push({
            row: rowIndex,
            column: sizeIndex,
            pomCode: measurement.pomCode,
            sizeCode: targetSize,
            text: rawText,
            reason: 'This measurement was removed from the pack.',
          });
          return;
        }
        const cell = getSampleSizeMeasurement(measurement, targetSize, round.sizeCode);
        if (cell.changeAppliedAt) {
          rejected.push({
            row: rowIndex,
            column: sizeIndex,
            pomCode: measurement.pomCode,
            sizeCode: targetSize,
            text: rawText,
            reason: 'This spec change was already applied to the pack.',
          });
          return;
        }
      }

      const parsed = parseMeasureInput(rawText, { allowNegative: false, allowZero: true });
      if ('error' in parsed) {
        rejected.push({
          row: rowIndex,
          column: sizeIndex,
          pomCode: measurement.pomCode,
          sizeCode: targetSize,
          text: rawText,
          reason: parsed.error,
        });
        return;
      }

      edits.push({
        pomId: measurement.pomId,
        pomCode: measurement.pomCode,
        sizeCode: targetSize,
        field,
        value: parsed.value,
      });
    });
  });

  return { edits, rejected, ignoredOutOfBounds };
}

/** Returns true when clipboard text contains multiple rows or columns (TSV / spreadsheet grid). */
export function isTabularClipboardText(text: string): boolean {
  const cells = parseClipboardTable(text);
  return cells.length > 1 || (cells[0]?.length ?? 0) > 1;
}

/** Applies planned sample paste edits onto a round in a single immutable update. */
export function applySamplePasteEdits(round: SampleRound, edits: SampleCellEdit[]): SampleRound {
  if (edits.length === 0) return round;
  const editsByPom = new Map<string, SampleCellEdit[]>();
  for (const edit of edits) {
    const list = editsByPom.get(edit.pomId);
    if (list) list.push(edit);
    else editsByPom.set(edit.pomId, [edit]);
  }

  return {
    ...round,
    measurements: round.measurements.map((measurement): SampleMeasurement => {
      const own = editsByPom.get(measurement.pomId);
      if (!own) return measurement;
      let next: SampleMeasurement = { ...measurement };
      let nextBySize: Record<string, SampleSizeMeasurement> | undefined = measurement.bySize
        ? { ...measurement.bySize }
        : undefined;

      for (const edit of own) {
        if (nextBySize && Object.hasOwn(nextBySize, edit.sizeCode)) {
          nextBySize[edit.sizeCode] = {
            ...nextBySize[edit.sizeCode],
            [edit.field]: edit.value,
          };
        }
        if (edit.sizeCode === round.sizeCode) {
          next = { ...next, [edit.field]: edit.value };
        }
      }
      if (nextBySize) next.bySize = nextBySize;
      return next;
    }),
  };
}

/** Summarizes a paste result into a concise plain-language status message. */
export function formatSamplePasteFeedback(plan: SamplePastePlan, field: SamplePasteField): string {
  const label = field === 'measuredValue' ? 'measured' : 'new spec';
  const appliedPart =
    plan.edits.length === 0
      ? `No ${label} values were pasted.`
      : `Pasted ${plan.edits.length} ${label} ${plan.edits.length === 1 ? 'value' : 'values'}.`;
  const rejectedPart =
    plan.rejected.length === 0
      ? ''
      : ` ${plan.rejected.length} skipped: ${plan.rejected
          .slice(0, 3)
          .map(r => `${r.pomCode} (${r.sizeCode}): "${r.text.trim()}" — ${r.reason}`)
          .join('; ')}${plan.rejected.length > 3 ? ` (+${plan.rejected.length - 3} more)` : ''}`;
  const ignoredPart =
    plan.ignoredOutOfBounds > 0
      ? ` ${plan.ignoredOutOfBounds} out-of-range ${plan.ignoredOutOfBounds === 1 ? 'cell' : 'cells'} ignored.`
      : '';
  return `${appliedPart}${rejectedPart}${ignoredPart}`;
}
