import { useMemo, useState } from 'react';
import { formatDimensionDisplay } from '../../../domain/measurementEngine';
import { baseSizeCode, buildSampleProgressionMatrix } from '../../../domain/sampleEngine';
import { SAMPLE_DECISION_LABELS, SAMPLE_STAGE_LABELS } from '../../../domain/sampleSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import { ScrollableRegion } from '../../components/ScrollableRegion';
import { SAMPLES_STEP } from '../../copy/terms';

export type SampleProgressionTableProps = {
  project: TechPackProject;
  onSelectRound(roundId: string): void;
};

function formatSignedDeviation(value: number | null, precision: number): string {
  if (value === null) return '—';
  const text = formatDimensionDisplay(Math.abs(value), precision);
  if (value > 0) return `+${text}`;
  if (value < 0) return `−${text}`;
  return text;
}

/**
 * Read-only POM x Round progression table comparing every non-cancelled sample round
 * side by side for a selected size. Clicking any round header opens that round card.
 */
export function SampleProgressionTable({ project, onSelectRound }: SampleProgressionTableProps) {
  const base = baseSizeCode(project);
  const initialMatrix = useMemo(() => buildSampleProgressionMatrix(project, base), [project, base]);
  const [selectedSize, setSelectedSize] = useState<string>(initialMatrix.sizeCode);
  const [outOfToleranceOnly, setOutOfToleranceOnly] = useState(false);

  const effectiveSize = initialMatrix.availableSizes.includes(selectedSize) ? selectedSize : initialMatrix.sizeCode;
  const matrix = useMemo(
    () =>
      effectiveSize === initialMatrix.sizeCode ? initialMatrix : buildSampleProgressionMatrix(project, effectiveSize),
    [project, effectiveSize, initialMatrix],
  );

  const visibleRows = useMemo(
    () => (outOfToleranceOnly ? matrix.rows.filter((row) => row.hasOutOfTolerance) : matrix.rows),
    [matrix.rows, outOfToleranceOnly],
  );

  return (
    <div className="flex flex-col gap-4" data-testid="sample-progression-view">
      {/* Toolbar: size selector pills + out-of-tolerance toggle */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          {matrix.availableSizes.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-label font-semibold text-muted">Size</span>
              <fieldset
                aria-label="Progression size"
                data-testid="progression-size-selector"
                className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0"
              >
                {matrix.availableSizes.map((sz) => {
                  const active = sz === matrix.sizeCode;
                  return (
                    <button
                      key={sz}
                      type="button"
                      aria-pressed={active}
                      data-testid={`progression-size-${sz}`}
                      onClick={() => setSelectedSize(sz)}
                      className={`min-h-11 min-w-11 cursor-pointer rounded-button px-3 font-mono text-compact font-semibold outline-hidden transition-colors focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                        active ? 'bg-accent text-on-accent' : 'bg-wash text-text hover:bg-wash/80'
                      }`}
                    >
                      {sz}
                    </button>
                  );
                })}
              </fieldset>
            </div>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={outOfToleranceOnly}
            data-testid="progression-oot-toggle"
            onClick={() => setOutOfToleranceOnly((prev) => !prev)}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-button px-2 text-label font-semibold text-text outline-hidden transition-colors hover:bg-wash/60 focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
          >
            <span
              aria-hidden="true"
              className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                outOfToleranceOnly ? 'bg-btn-bg' : 'bg-wash'
              }`}
            >
              <span
                className={`inline-block size-5 rounded-full transition-transform ${
                  outOfToleranceOnly ? 'translate-x-5 bg-btn-text' : 'translate-x-0 bg-muted'
                }`}
              />
            </span>
            <span>{SAMPLES_STEP.outOfToleranceOnly}</span>
          </button>
        </div>
      </div>

      {/* Progression table */}
      {visibleRows.length === 0 ? (
        <p className="rounded-card bg-raised p-4 text-label text-muted" data-testid="progression-empty-filter">
          {SAMPLES_STEP.progressionAllWithin(matrix.sizeCode)}
        </p>
      ) : (
        <ScrollableRegion
          aria-label={`Round progression table for size ${matrix.sizeCode}`}
          className="rounded-card bg-raised"
        >
          <table className="w-full border-collapse text-left text-meta" data-testid="sample-progression-table">
            <thead>
              <tr className="border-b border-line bg-wash text-text">
                <th
                  rowSpan={2}
                  scope="col"
                  className="sticky left-0 z-10 min-w-[200px] border-r border-line bg-wash px-3.5 py-2.5 align-bottom text-label font-bold"
                >
                  Measurement
                </th>
                <th
                  rowSpan={2}
                  scope="col"
                  className="min-w-[84px] whitespace-nowrap border-r border-line px-3 py-2.5 align-bottom text-label font-bold"
                >
                  Tol.
                </th>
                {matrix.rounds.map(({ round }) => {
                  const stageLabel = round.label || SAMPLE_STAGE_LABELS[round.stage];
                  const revLabel = round.cutFromRevisionLabel || `Rev ${round.cutFromRevisionNumber}`;
                  const decisionTone =
                    round.decision === 'approved'
                      ? 'bg-raised text-accent'
                      : round.decision === 'rejected'
                        ? 'bg-raised text-danger'
                        : 'bg-raised text-muted';
                  return (
                    <th
                      key={round.id}
                      colSpan={4}
                      scope="colgroup"
                      className="border-r border-line px-3 py-2 align-middle last:border-r-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          data-testid={`progression-round-header-${round.roundNumber}`}
                          onClick={() => onSelectRound(round.id)}
                          className="min-h-11 cursor-pointer rounded-button px-1 text-left text-compact font-bold text-text underline decoration-line-control underline-offset-2 outline-hidden hover:text-accent focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                        >
                          {`Round ${round.roundNumber}: ${stageLabel} · ${revLabel}`}
                        </button>
                        <span
                          className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-chip px-2 py-0.5 text-meta font-semibold ${decisionTone}`}
                        >
                          {SAMPLE_DECISION_LABELS[round.decision]}
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
              <tr className="border-b border-line bg-wash text-meta text-muted">
                {matrix.rounds.map(({ round }) => (
                  <th
                    key={`${round.id}-sub`}
                    colSpan={4}
                    className="border-r border-line p-0 font-semibold last:border-r-0"
                  >
                    <div className="grid grid-cols-[64px_76px_112px_76px] divide-x divide-line">
                      <span className="px-2.5 py-2 text-right">Spec</span>
                      <span className="px-2.5 py-2 text-right">Measured</span>
                      <span className="px-2.5 py-2 text-center">Status</span>
                      <span className="px-2.5 py-2 text-right">New spec</span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-raised">
              {visibleRows.map((row) => {
                const tolText =
                  row.toleranceMinus === null && row.tolerancePlus === null
                    ? '—'
                    : `−${row.toleranceMinus === null ? '—' : formatDimensionDisplay(row.toleranceMinus, row.precisionDecimals)}/+${row.tolerancePlus === null ? '—' : formatDimensionDisplay(row.tolerancePlus, row.precisionDecimals)}`;
                return (
                  <tr key={row.pomId} data-testid={`progression-row-${row.pomCode}`} className="hover:bg-surface">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 border-r border-line bg-raised px-3.5 py-2.5 font-normal text-text"
                    >
                      <div className="flex flex-col">
                        <span className="text-compact font-semibold text-text">
                          <span className="mr-1.5 font-mono text-muted">{row.pomCode}</span>
                          {row.pomName}
                        </span>
                        <span className="font-mono text-meta text-muted">{row.unit}</span>
                      </div>
                    </th>
                    <td className="whitespace-nowrap border-r border-line px-3 py-2.5 font-mono text-meta text-muted tabular-nums">
                      {tolText}
                    </td>
                    {row.cells.map((cell) => {
                      const isOut = cell.status === 'over' || cell.status === 'under';
                      const isWithin = cell.status === 'within';
                      const devText = formatSignedDeviation(cell.deviation, row.precisionDecimals);
                      return (
                        <td
                          key={`${row.pomId}-${cell.roundId}`}
                          colSpan={4}
                          data-testid={`progression-cell-${row.pomCode}-r${cell.roundNumber}`}
                          className="border-r border-line p-0 align-middle last:border-r-0"
                        >
                          <div className="grid grid-cols-[64px_76px_112px_76px] items-center divide-x divide-line font-mono text-meta tabular-nums">
                            <span className="px-2.5 py-2.5 text-right text-text">
                              {cell.sizeMeasuredInRound
                                ? formatDimensionDisplay(cell.specValue, row.precisionDecimals)
                                : '—'}
                            </span>
                            <span
                              className={`px-2.5 py-2.5 text-right ${
                                isOut
                                  ? 'bg-danger/10 font-bold text-danger'
                                  : cell.sizeMeasuredInRound && cell.measuredValue !== null
                                    ? 'text-text'
                                    : 'text-muted'
                              }`}
                            >
                              {cell.sizeMeasuredInRound
                                ? formatDimensionDisplay(cell.measuredValue, row.precisionDecimals)
                                : '—'}
                            </span>
                            <span className="flex items-center justify-center px-2 py-2">
                              {isOut ? (
                                <span className="inline-flex items-center whitespace-nowrap rounded-chip bg-danger/10 px-2 py-0.5 font-bold text-danger">
                                  {`${devText} ${cell.status === 'over' ? 'OVER' : 'UNDER'}`}
                                </span>
                              ) : isWithin ? (
                                <span className="inline-flex items-center whitespace-nowrap rounded-chip bg-wash px-2 py-0.5 font-semibold text-accent">
                                  {devText}
                                </span>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </span>
                            <span
                              className={`px-2.5 py-2.5 text-right ${
                                cell.requestedSpecValue !== null ? 'font-semibold text-text' : 'text-muted'
                              }`}
                            >
                              {cell.sizeMeasuredInRound && cell.requestedSpecValue !== null
                                ? `${formatDimensionDisplay(cell.requestedSpecValue, row.precisionDecimals)}${cell.changeAppliedAt ? ' ✓' : ''}`
                                : '—'}
                            </span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollableRegion>
      )}

      <p className="text-meta text-muted">{SAMPLES_STEP.progressionHelp}</p>
    </div>
  );
}
