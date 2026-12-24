import { Camera, Check, ChevronLeft, ChevronRight, MapPin, Plus, Ruler, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Fragment, useId, useMemo, useRef, useState } from 'react';
import { formatDimensionDisplay } from '../../../domain/measurementEngine';
import {
  formatRoundSizes,
  getSampleSizeMeasurement,
  isPendingSampleChangeForSize,
  roundSizeCodes,
  sampleDecisionAllowsChanges,
  summarizeSampleRound,
} from '../../../domain/sampleEngine';
import {
  FIT_COMMENT_CATEGORY_LABELS,
  type FitCommentCategory,
  FitCommentCategorySchema,
  type FitCommentPriority,
  FitCommentPrioritySchema,
  SAMPLE_DECISION_LABELS,
  SAMPLE_STAGE_LABELS,
  type SampleDecision,
  SampleDecisionSchema,
  type SampleMeasurement,
  type SampleRound,
  type SampleSizeMeasurement,
} from '../../../domain/sampleSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Dialog } from '../../components/Dialog';
import { ScrollableRegion } from '../../components/ScrollableRegion';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import { SAMPLES_STEP } from '../../copy/terms';
import { PhotoMarkupDialog } from './PhotoMarkupDialog';
import {
  describeSampleMeasurementForSize,
  parseDecimalInput,
  pendingSpecChanges,
  setPhotoAnnotations,
} from './sampleChanges';
import {
  applySamplePasteEdits,
  formatSamplePasteFeedback,
  isTabularClipboardText,
  planSamplePaste,
  type SamplePasteField,
} from './sampleClipboard';

export type SampleRoundCardProps = {
  round: SampleRound;
  previous?: SampleRound;
  project: TechPackProject;
  isReadOnly: boolean;
  isOpen: boolean;
  defaultShowAll?: boolean;
  uploading: string | null;
  onToggleOpen(): void;
  onOpenDetails(): void;
  onUpdate(change: (round: SampleRound) => SampleRound): void;
  onUpdateMeasurement(pomId: string, patch: Partial<SampleMeasurement>): void;
  onUpdateSizeMeasurement?(
    pomId: string,
    sizeCode: string,
    patch: Partial<Pick<SampleSizeMeasurement, 'measuredValue' | 'requestedSpecValue'>>,
  ): void;
  onAddComment(draft: {
    section: string;
    issue: string;
    requestedChange: string;
    priority: FitCommentPriority;
    category: FitCommentCategory;
    pomId?: string;
  }): void;
  onUpdateComment(commentId: string, patch: { status: 'open' | 'resolved' }): void;
  onRemoveComment(commentId: string): void;
  onUploadPhotos(files: FileList | null, commentId?: string): void;
  onConfirmApply(): void;
};

export function SampleRoundCard({
  round,
  previous,
  project,
  isReadOnly,
  isOpen,
  defaultShowAll = false,
  uploading,
  onToggleOpen,
  onOpenDetails,
  onUpdate,
  onUpdateMeasurement,
  onUpdateSizeMeasurement,
  onAddComment,
  onUpdateComment,
  onRemoveComment,
  onUploadPhotos,
  onConfirmApply,
}: SampleRoundCardProps) {
  const baseId = useId();
  const measurementsPanelId = `${baseId}-measurements`;
  const commentFormId = `${baseId}-fit-comment-form`;
  const sizes = useMemo(() => roundSizeCodes(round), [round]);
  const isMultiSize = sizes.length > 1;
  const [viewMode, setViewMode] = useState<'one' | 'all' | 'matrix'>(
    isMultiSize ? 'matrix' : defaultShowAll ? 'all' : 'one',
  );
  const [activeSize, setActiveSize] = useState<string>(sizes[0] ?? round.sizeCode);
  const [measureIndex, setMeasureIndex] = useState(0);
  const [measuredDrafts, setMeasuredDrafts] = useState<Record<string, string>>({});
  const [specDrafts, setSpecDrafts] = useState<Record<string, string>>({});
  const [pasteFeedback, setPasteFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [markupTarget, setMarkupTarget] = useState<{
    commentId: string;
    assetId: string;
    title: string;
  } | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<
    | { kind: 'comment'; commentId: string }
    | { kind: 'photo'; commentId: string; assetId: string; photoIndex: number }
    | null
  >(null);
  const [addingComment, setAddingComment] = useState(false);
  const [draftComment, setDraftComment] = useState<{
    section: string;
    issue: string;
    requestedChange: string;
    priority: FitCommentPriority;
    category: FitCommentCategory;
    pomId: string;
  }>({ section: '', issue: '', requestedChange: '', priority: 'medium', category: 'fit', pomId: '' });

  const resolvedActiveSize = sizes.includes(activeSize) ? activeSize : (sizes[0] ?? round.sizeCode);
  const summary = useMemo(() => summarizeSampleRound(round), [round]);
  const pending = useMemo(() => pendingSpecChanges(project, round), [project, round]);
  const pomsById = useMemo(() => new Map(project.pointsOfMeasure.map((p) => [p.id, p])), [project.pointsOfMeasure]);
  const removedPomIds = useMemo(
    () => new Set(round.measurements.filter((m) => !pomsById.has(m.pomId)).map((m) => m.pomId)),
    [round.measurements, pomsById],
  );
  const previousMeasured = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const m of previous?.measurements ?? []) {
      map.set(m.pomId, getSampleSizeMeasurement(m, resolvedActiveSize, previous?.sizeCode).measuredValue);
    }
    return map;
  }, [previous, resolvedActiveSize]);
  const colorway = project.colorways.find((c) => c.id === round.colorwayId);
  const decided = round.decision !== 'pending';
  const canApply = !isReadOnly && sampleDecisionAllowsChanges(round) && pending.length > 0;
  const safeIndex = Math.min(measureIndex, Math.max(0, round.measurements.length - 1));
  const currentRow = round.measurements[safeIndex] ?? null;

  const commitSizePatch = (
    pomId: string,
    targetSize: string,
    patch: Partial<Pick<SampleSizeMeasurement, 'measuredValue' | 'requestedSpecValue'>>,
  ) => {
    if (onUpdateSizeMeasurement) {
      onUpdateSizeMeasurement(pomId, targetSize, patch);
    } else if (targetSize === round.sizeCode) {
      onUpdateMeasurement(pomId, patch);
    } else {
      onUpdate((cur) => ({
        ...cur,
        measurements: cur.measurements.map((m) =>
          m.pomId !== pomId
            ? m
            : {
                ...m,
                ...(m.bySize && Object.hasOwn(m.bySize, targetSize)
                  ? { bySize: { ...m.bySize, [targetSize]: { ...m.bySize[targetSize], ...patch } } }
                  : {}),
              },
        ),
      }));
    }
  };

  const handleMeasurementPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    sizeIndex: number,
    field: SamplePasteField,
  ) => {
    if (isReadOnly) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text || !isTabularClipboardText(text)) return;
    e.preventDefault();
    const plan = planSamplePaste(text, round, rowIndex, sizeIndex, field, { removedPomIds });
    if (plan.edits.length > 0) {
      onUpdate((cur) => applySamplePasteEdits(cur, plan.edits));
      if (field === 'measuredValue') {
        setMeasuredDrafts((prev) => {
          const next = { ...prev };
          for (const edit of plan.edits) delete next[`${edit.pomId}::${edit.sizeCode}`];
          return next;
        });
      } else {
        setSpecDrafts((prev) => {
          const next = { ...prev };
          for (const edit of plan.edits) delete next[`${edit.pomId}::${edit.sizeCode}`];
          return next;
        });
      }
    }
    setPasteFeedback({
      tone: plan.rejected.length > 0 || plan.edits.length === 0 ? 'error' : 'ok',
      text: formatSamplePasteFeedback(plan, field),
    });
  };

  const commitComment = () => {
    if (!draftComment.issue.trim()) return;
    onAddComment({
      section: draftComment.section,
      issue: draftComment.issue,
      requestedChange: draftComment.requestedChange,
      priority: draftComment.priority,
      category: draftComment.category,
      pomId: draftComment.pomId || undefined,
    });
    setDraftComment({ section: '', issue: '', requestedChange: '', priority: 'medium', category: 'fit', pomId: '' });
    setAddingComment(false);
  };

  const renderMeasurementEditor = (m: SampleMeasurement, rowIndex: number) => {
    const targetSize = resolvedActiveSize;
    const sizeIndex = Math.max(0, sizes.indexOf(targetSize));
    const cell = getSampleSizeMeasurement(m, targetSize, round.sizeCode);
    const draftKey = `${m.pomId}::${targetSize}`;
    const precision = pomsById.get(m.pomId)?.precisionDecimals ?? 2;
    const removed = !pomsById.has(m.pomId);
    const info = describeSampleMeasurementForSize(m, targetSize, round.sizeCode, precision);
    const rowPending = isPendingSampleChangeForSize(cell);
    const rowLabel = isMultiSize ? `${m.pomCode} ${m.pomName} size ${targetSize}` : `${m.pomCode} ${m.pomName}`;
    const prevValue = previousMeasured.get(m.pomId) ?? null;
    const measuredValue =
      draftKey in measuredDrafts
        ? measuredDrafts[draftKey]
        : cell.measuredValue === null
          ? ''
          : String(cell.measuredValue);
    const requestedValue =
      draftKey in specDrafts
        ? specDrafts[draftKey]
        : cell.requestedSpecValue === null
          ? ''
          : String(cell.requestedSpecValue);

    const tolText =
      m.toleranceMinus === null && m.tolerancePlus === null
        ? 'Not set'
        : `−${m.toleranceMinus === null ? '—' : formatDimensionDisplay(m.toleranceMinus, precision)} / +${m.tolerancePlus === null ? '—' : formatDimensionDisplay(m.tolerancePlus, precision)} ${m.unit}`;

    return (
      <div key={`${m.pomId}-${targetSize}`} className="flex flex-col gap-4 rounded-card bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <p className="text-body font-bold text-text">
              <span className="font-mono">{m.pomCode}</span> {m.pomName}
              {isMultiSize && <span className="ml-2 font-mono text-compact text-muted">({targetSize})</span>}
            </p>
            <p className="text-label text-muted">
              Spec:{' '}
              <strong className="font-mono text-text">
                {formatDimensionDisplay(cell.specValue, precision)} {m.unit}
              </strong>
              {' · '}Allowed difference: <span className="font-mono text-text">{tolText}</span>
              {previous && (
                <>
                  {' · '}Round {previous.roundNumber}:{' '}
                  <span className="font-mono text-text">{formatDimensionDisplay(prevValue, precision)}</span>
                </>
              )}
            </p>
            {removed && <p className="text-label text-danger">This measurement was removed from the pack.</p>}
          </div>
          <StatusChip tone={info.tone === 'ok' ? 'done' : info.tone === 'warn' ? 'error' : 'todo'}>
            {info.label}
          </StatusChip>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-label font-semibold text-text">Measured ({m.unit})</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label={`Measured ${rowLabel} in ${m.unit}`}
              disabled={isReadOnly}
              value={measuredValue}
              placeholder={m.unit}
              onPaste={(e) => handleMeasurementPaste(e, rowIndex, sizeIndex, 'measuredValue')}
              onChange={(e) => {
                const raw = e.target.value;
                setMeasuredDrafts((prev) => ({ ...prev, [draftKey]: raw }));
                commitSizePatch(m.pomId, targetSize, { measuredValue: parseDecimalInput(raw) });
              }}
              onBlur={() =>
                setMeasuredDrafts((prev) => {
                  const next = { ...prev };
                  delete next[draftKey];
                  return next;
                })
              }
              className="min-h-12 w-full min-w-[96px] rounded-button border border-line-control bg-raised px-3 font-mono text-heading text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus disabled:opacity-50"
            />
          </label>

          <div className="flex flex-col gap-1.5">
            {cell.changeAppliedAt ? (
              <>
                <span className="text-label font-semibold text-text">New spec ({m.unit})</span>
                <p className="flex min-h-12 items-center text-label text-accent">
                  {formatDimensionDisplay(cell.requestedSpecValue, precision)} {m.unit} (in pack since{' '}
                  {cell.changeAppliedAt.slice(0, 10)})
                </p>
              </>
            ) : (
              <label className="flex flex-col gap-1.5">
                <span className="text-label font-semibold text-text">New spec ({m.unit})</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`New spec for ${rowLabel} in ${m.unit}`}
                  disabled={isReadOnly || removed}
                  value={requestedValue}
                  placeholder={m.unit}
                  onPaste={(e) => handleMeasurementPaste(e, rowIndex, sizeIndex, 'requestedSpecValue')}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setSpecDrafts((prev) => ({ ...prev, [draftKey]: raw }));
                    commitSizePatch(m.pomId, targetSize, { requestedSpecValue: parseDecimalInput(raw) });
                  }}
                  onBlur={() =>
                    setSpecDrafts((prev) => {
                      const next = { ...prev };
                      delete next[draftKey];
                      return next;
                    })
                  }
                  className="min-h-12 w-full min-w-[96px] rounded-button border border-line-control bg-raised px-3 font-mono text-heading text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus disabled:opacity-50"
                />
                {rowPending && <span className="text-meta text-danger">Waiting to apply to pack</span>}
              </label>
            )}
          </div>

          <TextField
            label="Note"
            aria-label={`Note for ${rowLabel}`}
            value={m.note}
            isReadOnly={isReadOnly}
            onChange={(note) => onUpdateMeasurement(m.pomId, { note: note.slice(0, 300) })}
          />
        </div>
      </div>
    );
  };

  const renderMatrixTable = () => (
    <div className="flex flex-col gap-2" data-testid="sample-matrix-container">
      {!isReadOnly && (
        <p className="text-meta text-muted">
          Tip: Paste a grid from Excel or Google Sheets into any Measured or New spec cell to fill rows and sizes at
          once.
        </p>
      )}
      <ScrollableRegion
        aria-label={`Round ${round.roundNumber} sample measurements`}
        stickyStartSelector="th.sticky"
        className="overflow-x-auto rounded-card border border-line-control bg-surface"
        data-scroll-region
      >
        <table className="w-max min-w-full border-collapse text-left text-meta" data-testid="sample-matrix-table">
          <thead>
            <tr className="border-b border-line-control bg-wash text-text">
              <th
                rowSpan={2}
                scope="col"
                className="sticky left-0 z-10 w-[min(40vw,8.5rem)] min-w-[7.5rem] max-w-[8.5rem] border-r border-line-control bg-wash px-2.5 py-2 font-bold sm:w-auto sm:min-w-[180px] sm:max-w-72 sm:px-3"
              >
                Measurement
              </th>
              <th rowSpan={2} scope="col" className="min-w-[82px] border-r border-line-control px-2.5 py-2 font-bold">
                Tol.
              </th>
              {sizes.map((sz) => (
                <th
                  key={sz}
                  scope="colgroup"
                  colSpan={4}
                  className="border-r border-line-control px-2.5 py-1.5 text-center font-mono text-compact font-bold last:border-r-0"
                >
                  Size {sz}
                </th>
              ))}
            </tr>
            <tr className="border-b border-line-control bg-wash/70 text-micro text-muted">
              {sizes.map((sz) => (
                <Fragment key={`${sz}-sub`}>
                  <th
                    scope="col"
                    className="min-w-[54px] border-r border-line-control/50 px-2 py-1 text-right font-semibold"
                  >
                    Spec
                  </th>
                  <th
                    scope="col"
                    className="min-w-[78px] border-r border-line-control/50 px-2 py-1 text-center font-semibold"
                  >
                    Measured
                  </th>
                  <th
                    scope="col"
                    className="min-w-[72px] border-r border-line-control/50 px-2 py-1 text-center font-semibold"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="min-w-[78px] border-r border-line-control px-2 py-1 text-center font-semibold last:border-r-0"
                  >
                    New spec
                  </th>
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line-control/60">
            {round.measurements.map((m, rowIndex) => {
              const precision = pomsById.get(m.pomId)?.precisionDecimals ?? 2;
              const removed = !pomsById.has(m.pomId);
              const tolShort =
                m.toleranceMinus === null && m.tolerancePlus === null
                  ? '—'
                  : `−${m.toleranceMinus === null ? '—' : formatDimensionDisplay(m.toleranceMinus, precision)}/+${m.tolerancePlus === null ? '—' : formatDimensionDisplay(m.tolerancePlus, precision)}`;
              return (
                <tr key={m.pomId} className="hover:bg-wash/30">
                  <th
                    scope="row"
                    title={m.pomName}
                    className="sticky left-0 z-10 w-[min(40vw,8.5rem)] min-w-[7.5rem] max-w-[8.5rem] border-r border-line-control bg-surface px-2.5 py-2 font-normal sm:w-auto sm:min-w-[180px] sm:max-w-72 sm:px-3"
                  >
                    <div className="flex min-w-0 flex-col">
                      <span className="font-mono text-micro font-bold text-text">{m.pomCode}</span>
                      <span className="line-clamp-2 text-meta text-text [overflow-wrap:anywhere] sm:line-clamp-none">
                        {m.pomName}
                      </span>
                      <span className="text-micro text-muted">{m.unit}</span>
                    </div>
                  </th>
                  <td className="border-r border-line-control px-2.5 py-2 font-mono text-micro text-muted">
                    {tolShort}
                  </td>
                  {sizes.map((sz, sizeIndex) => {
                    const cell = getSampleSizeMeasurement(m, sz, round.sizeCode);
                    const info = describeSampleMeasurementForSize(m, sz, round.sizeCode, precision);
                    const draftKey = `${m.pomId}::${sz}`;
                    const measuredVal =
                      draftKey in measuredDrafts
                        ? measuredDrafts[draftKey]
                        : cell.measuredValue === null
                          ? ''
                          : String(cell.measuredValue);
                    const requestedVal =
                      draftKey in specDrafts
                        ? specDrafts[draftKey]
                        : cell.requestedSpecValue === null
                          ? ''
                          : String(cell.requestedSpecValue);
                    const isOut = info.status === 'over' || info.status === 'under';
                    const isOk = info.status === 'within';
                    const pendingCell = isPendingSampleChangeForSize(cell);
                    const outBg = isOut ? 'bg-danger/10' : '';

                    return (
                      <Fragment key={`${m.pomId}-${sz}`}>
                        <td
                          className={`min-w-[54px] border-r border-line-control/40 px-2 py-2 text-right align-middle font-mono text-meta text-muted ${outBg}`}
                        >
                          {formatDimensionDisplay(cell.specValue, precision)}
                        </td>
                        <td className={`min-w-[78px] border-r border-line-control/40 p-1 align-middle ${outBg}`}>
                          <input
                            type="text"
                            inputMode="decimal"
                            data-testid={`matrix-measured-${m.pomCode}-${sz}`}
                            aria-label={`Measured ${m.pomCode} ${m.pomName} size ${sz} in ${m.unit}`}
                            disabled={isReadOnly}
                            value={measuredVal}
                            placeholder="—"
                            onPaste={(e) => handleMeasurementPaste(e, rowIndex, sizeIndex, 'measuredValue')}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setMeasuredDrafts((prev) => ({ ...prev, [draftKey]: raw }));
                              commitSizePatch(m.pomId, sz, { measuredValue: parseDecimalInput(raw) });
                            }}
                            onBlur={() =>
                              setMeasuredDrafts((prev) => {
                                const next = { ...prev };
                                delete next[draftKey];
                                return next;
                              })
                            }
                            className={`min-h-9 w-full min-w-[70px] rounded-button border px-2 text-right font-mono text-compact text-text outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus disabled:opacity-50 ${
                              isOut ? 'border-danger bg-raised font-bold text-danger' : 'border-line-control bg-raised'
                            }`}
                          />
                        </td>
                        <td
                          className={`min-w-[72px] border-r border-line-control/40 px-1.5 py-1 text-center align-middle font-mono text-micro ${outBg}`}
                        >
                          {isOut ? (
                            <span
                              data-testid={`matrix-status-${m.pomCode}-${sz}`}
                              className="inline-block rounded-button bg-danger/15 px-1.5 py-0.5 font-bold text-danger"
                            >
                              {info.deviationText} {info.status === 'over' ? 'OVER' : 'UNDER'}
                            </span>
                          ) : isOk ? (
                            <span
                              data-testid={`matrix-status-${m.pomCode}-${sz}`}
                              className="inline-block rounded-button bg-accent/15 px-1.5 py-0.5 font-semibold text-accent"
                            >
                              {info.deviationText}
                            </span>
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td
                          className={`min-w-[78px] border-r border-line-control p-1 align-middle last:border-r-0 ${outBg}`}
                        >
                          {cell.changeAppliedAt ? (
                            <span className="block px-1 text-right font-mono text-micro text-accent">
                              {formatDimensionDisplay(cell.requestedSpecValue, precision)} ✓
                            </span>
                          ) : (
                            <input
                              type="text"
                              inputMode="decimal"
                              data-testid={`matrix-newspec-${m.pomCode}-${sz}`}
                              aria-label={`New spec ${m.pomCode} ${m.pomName} size ${sz} in ${m.unit}`}
                              disabled={isReadOnly || removed}
                              value={requestedVal}
                              placeholder="—"
                              onPaste={(e) => handleMeasurementPaste(e, rowIndex, sizeIndex, 'requestedSpecValue')}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setSpecDrafts((prev) => ({ ...prev, [draftKey]: raw }));
                                commitSizePatch(m.pomId, sz, { requestedSpecValue: parseDecimalInput(raw) });
                              }}
                              onBlur={() =>
                                setSpecDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[draftKey];
                                  return next;
                                })
                              }
                              className={`min-h-9 w-full min-w-[70px] rounded-button border px-2 text-right font-mono text-compact text-text outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus disabled:opacity-50 ${
                                pendingCell ? 'border-danger bg-raised' : 'border-line-control bg-raised'
                              }`}
                            />
                          )}
                        </td>
                      </Fragment>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollableRegion>
    </div>
  );

  const activeMarkupComment = markupTarget
    ? (round.comments.find((c) => c.id === markupTarget.commentId) ?? null)
    : null;

  return (
    <article className="flex flex-col gap-4 rounded-card bg-raised p-4 sm:p-5">
      {/* Card summary header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h4 className="text-body font-bold text-text">
            Round {round.roundNumber}: {round.label || SAMPLE_STAGE_LABELS[round.stage]}, {formatRoundSizes(round)}
          </h4>
          <p className="text-label text-muted">
            Cut from {round.cutFromRevisionLabel || `revision ${round.cutFromRevisionNumber}`}
            {round.factoryName ? ` · ${round.factoryName}` : ''}
            {colorway ? ` · ${colorway.code} ${colorway.name}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={round.decision === 'approved' ? 'done' : round.decision === 'rejected' ? 'error' : 'todo'}>
            {SAMPLE_DECISION_LABELS[round.decision]}
          </StatusChip>
          <StatusChip tone="todo">{`${summary.measured} of ${summary.total} measured`}</StatusChip>
          {summary.within > 0 && <StatusChip tone="done">{`${summary.within} within`}</StatusChip>}
          {summary.outOfTolerance > 0 && (
            <StatusChip tone="error">{`${summary.outOfTolerance} out of allowed difference`}</StatusChip>
          )}
          {pending.length > 0 && (
            <StatusChip tone="warning">
              {`${pending.length} ${pending.length === 1 ? 'change' : 'changes'} waiting`}
            </StatusChip>
          )}
        </div>
      </div>

      {/* Card action row */}
      <div className="flex flex-wrap items-center gap-2">
        <Button isExpanded={isOpen} aria-controls={measurementsPanelId} onPress={onToggleOpen}>
          <Ruler className="size-4" aria-hidden />
          {isOpen ? 'Hide measurements' : SAMPLES_STEP.measureSample}
        </Button>
        <Button variant="quiet" onPress={onOpenDetails}>
          <SlidersHorizontal className="size-4" aria-hidden />
          {SAMPLES_STEP.roundDetails}
        </Button>
        {!isOpen && pending.length > 0 && (
          <Button isDisabled={!canApply} onPress={() => setApplyOpen(true)}>
            <Check className="size-4" aria-hidden />
            {SAMPLES_STEP.applyChanges} ({pending.length})
          </Button>
        )}
      </div>

      {isOpen && (
        <div id={measurementsPanelId} className="flex flex-col gap-6 pt-2">
          {/* Mode toggle: One at a time vs All measurements vs Size matrix */}
          {round.measurements.length > 0 && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <fieldset
                  aria-label="Measurement view"
                  className="m-0 inline-flex min-w-0 rounded-button border-0 bg-wash p-1"
                >
                  <button
                    type="button"
                    aria-pressed={viewMode === 'matrix'}
                    onClick={() => setViewMode('matrix')}
                    className={`min-h-11 cursor-pointer rounded-button px-3 text-label outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                      viewMode === 'matrix' ? 'bg-raised font-semibold text-text' : 'text-muted'
                    }`}
                  >
                    {SAMPLES_STEP.matrixView}
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === 'one'}
                    onClick={() => setViewMode('one')}
                    className={`min-h-11 cursor-pointer rounded-button px-3 text-label outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                      viewMode === 'one' ? 'bg-raised font-semibold text-text' : 'text-muted'
                    }`}
                  >
                    {SAMPLES_STEP.oneAtATime}
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === 'all'}
                    onClick={() => setViewMode('all')}
                    className={`min-h-11 cursor-pointer rounded-button px-3 text-label outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                      viewMode === 'all' ? 'bg-raised font-semibold text-text' : 'text-muted'
                    }`}
                  >
                    {SAMPLES_STEP.allRows}
                  </button>
                </fieldset>

                {viewMode !== 'matrix' && isMultiSize && (
                  <fieldset
                    aria-label="Active size"
                    className="m-0 inline-flex min-w-0 items-center gap-1 rounded-button border-0 bg-wash p-1"
                  >
                    {sizes.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        aria-pressed={resolvedActiveSize === sz}
                        onClick={() => setActiveSize(sz)}
                        className={`min-h-9 cursor-pointer rounded-button px-2.5 font-mono text-meta font-semibold outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                          resolvedActiveSize === sz ? 'bg-raised text-text' : 'text-muted'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </fieldset>
                )}

                {viewMode === 'one' && (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-meta text-muted">
                      Measurement {safeIndex + 1} of {round.measurements.length}
                    </span>
                    <Button
                      variant="quiet"
                      isDisabled={safeIndex <= 0}
                      onPress={() => setMeasureIndex((i) => Math.max(0, i - 1))}
                    >
                      <ChevronLeft className="size-4" aria-hidden />
                      Previous
                    </Button>
                    {safeIndex < round.measurements.length - 1 && (
                      <Button
                        variant="quiet"
                        onPress={() => setMeasureIndex((i) => Math.min(round.measurements.length - 1, i + 1))}
                      >
                        Next
                        <ChevronRight className="size-4" aria-hidden />
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {pasteFeedback && (
                <p
                  role="status"
                  aria-live="polite"
                  data-testid="sample-paste-feedback"
                  className={`rounded-card bg-wash px-3 py-2 text-compact ${
                    pasteFeedback.tone === 'ok' ? 'text-text' : 'text-danger'
                  }`}
                >
                  {pasteFeedback.text}
                </p>
              )}

              {viewMode === 'matrix'
                ? renderMatrixTable()
                : viewMode === 'one' && currentRow
                  ? renderMeasurementEditor(currentRow, safeIndex)
                  : round.measurements.map((m, idx) => renderMeasurementEditor(m, idx))}
            </div>
          )}

          {/* Fit comments */}
          <div className="flex flex-col gap-3 rounded-card bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h5 className="text-body font-bold">
                {SAMPLES_STEP.fitCommentsTitle} ({round.comments.length})
              </h5>
              {!isReadOnly && (
                <Button
                  variant="quiet"
                  isExpanded={addingComment}
                  aria-controls={commentFormId}
                  onPress={() => setAddingComment((v) => !v)}
                >
                  <Plus className="size-4" aria-hidden />
                  {addingComment ? SAMPLES_STEP.cancel : SAMPLES_STEP.addFitComment}
                </Button>
              )}
            </div>

            {round.comments.length === 0 ? (
              <p className="text-label text-muted">{SAMPLES_STEP.noFitComments}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {round.comments.map((comment, commentIndex) => (
                  <FitCommentItem
                    key={comment.id}
                    comment={comment}
                    commentNumber={commentIndex + 1}
                    pomCode={comment.pomId ? pomsById.get(comment.pomId)?.pomCode : undefined}
                    isReadOnly={isReadOnly}
                    canRemove={!isReadOnly && !decided}
                    uploading={uploading === comment.id}
                    onToggleResolved={(resolved) =>
                      onUpdateComment(comment.id, { status: resolved ? 'resolved' : 'open' })
                    }
                    onUploadPhotos={(files) => onUploadPhotos(files, comment.id)}
                    onOpenPhotoMarkup={(assetId, photoIdx) =>
                      setMarkupTarget({
                        commentId: comment.id,
                        assetId,
                        title: `Fit comment (${comment.section || 'General'}) photo ${photoIdx + 1} markup`,
                      })
                    }
                    onRemovePhoto={(assetId, photoIdx) =>
                      setPendingRemoval({ kind: 'photo', commentId: comment.id, assetId, photoIndex: photoIdx })
                    }
                    onRemove={() => setPendingRemoval({ kind: 'comment', commentId: comment.id })}
                  />
                ))}
              </ul>
            )}

            {!isReadOnly && addingComment && (
              <div id={commentFormId} className="flex flex-col gap-3 rounded-card bg-raised p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <TextField
                    label="Garment area"
                    placeholder="Shoulder"
                    value={draftComment.section}
                    onChange={(section) => setDraftComment((prev) => ({ ...prev, section: section.slice(0, 80) }))}
                  />
                  <Select
                    label="Linked measurement"
                    value={draftComment.pomId || '__none'}
                    onChange={(key) => {
                      if (key === null) return;
                      setDraftComment((prev) => ({ ...prev, pomId: key === '__none' ? '' : String(key) }));
                    }}
                  >
                    <SelectItem id="__none">None</SelectItem>
                    {project.pointsOfMeasure.map((pom) => (
                      <SelectItem key={pom.id} id={pom.id}>
                        {`${pom.pomCode} ${pom.name}`}
                      </SelectItem>
                    ))}
                  </Select>
                </div>
                <TextField
                  label="What you see"
                  value={draftComment.issue}
                  onChange={(issue) => setDraftComment((prev) => ({ ...prev, issue: issue.slice(0, 400) }))}
                />
                <TextField
                  label="Change to make"
                  value={draftComment.requestedChange}
                  onChange={(requestedChange) =>
                    setDraftComment((prev) => ({ ...prev, requestedChange: requestedChange.slice(0, 400) }))
                  }
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Select
                    label="Type"
                    value={draftComment.category}
                    onChange={(key) => {
                      if (key === null) return;
                      setDraftComment((prev) => ({ ...prev, category: FitCommentCategorySchema.parse(String(key)) }));
                    }}
                  >
                    {FitCommentCategorySchema.options.map((option) => (
                      <SelectItem key={option} id={option}>
                        {FIT_COMMENT_CATEGORY_LABELS[option]}
                      </SelectItem>
                    ))}
                  </Select>
                  <Select
                    label="Priority"
                    value={draftComment.priority}
                    onChange={(key) => {
                      if (key === null) return;
                      setDraftComment((prev) => ({ ...prev, priority: FitCommentPrioritySchema.parse(String(key)) }));
                    }}
                  >
                    {FitCommentPrioritySchema.options.map((option) => (
                      <SelectItem key={option} id={option}>
                        {option[0].toUpperCase() + option.slice(1)}
                      </SelectItem>
                    ))}
                  </Select>
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="quiet" onPress={() => setAddingComment(false)}>
                    {SAMPLES_STEP.cancel}
                  </Button>
                  <Button isDisabled={!draftComment.issue.trim()} onPress={commitComment}>
                    Add comment
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Decision and Apply bar */}
          <div className="flex flex-col gap-4 rounded-card bg-surface p-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Select
                label="Decision"
                value={round.decision}
                isDisabled={isReadOnly}
                onChange={(key) => {
                  if (key === null) return;
                  onUpdate((cur) => ({
                    ...cur,
                    decision: SampleDecisionSchema.parse(String(key)) as SampleDecision,
                  }));
                }}
              >
                {SampleDecisionSchema.options.map((option) => (
                  <SelectItem
                    key={option}
                    id={option}
                    isDisabled={option === 'pending' && round.decisionHistory.length > 0}
                  >
                    {SAMPLE_DECISION_LABELS[option]}
                  </SelectItem>
                ))}
              </Select>
              <TextField
                label="Decision note"
                value={round.decisionNote}
                isReadOnly={isReadOnly}
                onChange={(decisionNote) => onUpdate((cur) => ({ ...cur, decisionNote: decisionNote.slice(0, 600) }))}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!sampleDecisionAllowsChanges(round) && pending.length > 0 ? (
                <p className="text-label text-muted">
                  Pick &ldquo;Approved with changes&rdquo; or &ldquo;Rejected&rdquo; to apply the new spec values.
                </p>
              ) : (
                <span />
              )}
              <Button isDisabled={!canApply} onPress={() => setApplyOpen(true)}>
                <Check className="size-4" aria-hidden />
                {SAMPLES_STEP.applyChanges}
                {pending.length > 0 ? ` (${pending.length})` : ''}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Preview Dialog before applying agreed changes */}
      <Dialog isOpen={applyOpen} onOpenChange={setApplyOpen} title={SAMPLES_STEP.applyDialogTitle}>
        <div className="flex flex-col gap-4">
          <p className="text-label text-muted">{SAMPLES_STEP.applyDialogHelp}</p>
          <ul className="flex flex-col gap-2">
            {pending.map((item) => (
              <li key={`${item.pomId}-${item.sizeCode}`} className="rounded-card bg-surface p-3 text-label">
                <span className="font-mono font-bold">{item.pomCode}</span> {item.pomName}:{' '}
                <span className="font-mono">
                  {item.fromValue ?? '—'} → {item.toValue} {item.unit}
                </span>{' '}
                (size {item.sizeCode}
                {isMultiSize
                  ? item.isBaseSize
                    ? ', base size — re-grades other sizes first'
                    : ', graded override'
                  : ''}
                ){item.removed && <span className="block text-danger">Removed from the pack — will be skipped.</span>}
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="quiet" onPress={() => setApplyOpen(false)}>
              {SAMPLES_STEP.cancel}
            </Button>
            <Button
              variant="primary"
              onPress={() => {
                onConfirmApply();
                setApplyOpen(false);
              }}
            >
              Apply changes
            </Button>
          </div>
        </div>
      </Dialog>

      {markupTarget && activeMarkupComment && (
        <PhotoMarkupDialog
          isOpen={markupTarget !== null}
          onOpenChange={(open) => {
            if (!open) setMarkupTarget(null);
          }}
          assetId={markupTarget.assetId}
          title={markupTarget.title}
          annotations={activeMarkupComment.photoAnnotations?.[markupTarget.assetId] ?? []}
          isReadOnly={isReadOnly}
          onSave={(next) =>
            onUpdate((cur) => ({
              ...cur,
              comments: cur.comments.map((c) =>
                c.id === markupTarget.commentId
                  ? { ...c, photoAnnotations: setPhotoAnnotations(c.photoAnnotations, markupTarget.assetId, next) }
                  : c,
              ),
            }))
          }
        />
      )}

      {(() => {
        const targetComment = pendingRemoval ? round.comments.find((c) => c.id === pendingRemoval.commentId) : null;
        const sectionLabel = targetComment?.section?.trim() || 'General';
        let title = 'Remove fit comment?';
        let itemName = sectionLabel;
        let warningText = 'This removes this fit comment from the sample round.';
        let confirmLabel = 'Remove comment';

        if (pendingRemoval && targetComment) {
          if (pendingRemoval.kind === 'comment') {
            const photoCount = targetComment.photoAssetIds.length;
            const calloutCount = targetComment.photoAssetIds.reduce(
              (sum, id) => sum + (targetComment.photoAnnotations?.[id]?.length ?? 0),
              0,
            );
            const photoText = photoCount === 1 ? '1 attached photo' : `${photoCount} attached photos`;
            const calloutText = calloutCount === 1 ? '1 markup callout' : `${calloutCount} markup callouts`;
            if (photoCount > 0 && calloutCount > 0) {
              warningText = `This removes this fit comment, its ${photoText}, and ${calloutText}.`;
            } else if (photoCount > 0) {
              warningText = `This removes this fit comment and its ${photoText}.`;
            }
          } else {
            const calloutCount = targetComment.photoAnnotations?.[pendingRemoval.assetId]?.length ?? 0;
            const calloutText = calloutCount === 1 ? '1 markup callout' : `${calloutCount} markup callouts`;
            title = 'Remove photo?';
            itemName = `${sectionLabel} · Photo ${pendingRemoval.photoIndex + 1}`;
            warningText =
              calloutCount > 0
                ? `This removes this photo and its ${calloutText} from the fit comment.`
                : 'This removes this photo from the fit comment.';
            confirmLabel = 'Remove photo';
          }
        }

        return (
          <ConfirmDialog
            isOpen={pendingRemoval !== null && targetComment !== null}
            title={title}
            itemName={itemName}
            warningText={warningText}
            confirmLabel={confirmLabel}
            cancelLabel={SAMPLES_STEP.cancel}
            onCancel={() => setPendingRemoval(null)}
            onConfirm={() => {
              if (!pendingRemoval) return;
              if (pendingRemoval.kind === 'comment') {
                onRemoveComment(pendingRemoval.commentId);
              } else {
                const { commentId, assetId } = pendingRemoval;
                onUpdate((cur) => ({
                  ...cur,
                  comments: cur.comments.map((c) =>
                    c.id === commentId
                      ? {
                          ...c,
                          photoAssetIds: c.photoAssetIds.filter((id) => id !== assetId),
                          photoAnnotations: setPhotoAnnotations(c.photoAnnotations, assetId, []),
                        }
                      : c,
                  ),
                }));
              }
              setPendingRemoval(null);
            }}
          />
        );
      })()}
    </article>
  );
}

function FitCommentItem({
  comment,
  commentNumber,
  pomCode,
  isReadOnly,
  canRemove,
  uploading,
  onToggleResolved,
  onUploadPhotos,
  onOpenPhotoMarkup,
  onRemovePhoto,
  onRemove,
}: {
  comment: SampleRound['comments'][number];
  commentNumber: number;
  pomCode?: string;
  isReadOnly: boolean;
  canRemove: boolean;
  uploading: boolean;
  onToggleResolved(resolved: boolean): void;
  onUploadPhotos(files: FileList | null): void;
  onOpenPhotoMarkup(assetId: string, idx: number): void;
  onRemovePhoto(assetId: string, idx: number): void;
  onRemove(): void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <li className="flex flex-col gap-2 rounded-card bg-raised p-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip tone={comment.priority === 'high' ? 'error' : 'todo'}>{`${comment.priority} priority`}</StatusChip>
        <StatusChip tone="todo">{FIT_COMMENT_CATEGORY_LABELS[comment.category]}</StatusChip>
        {pomCode && <StatusChip tone="todo">{pomCode}</StatusChip>}
        {comment.carriedFromCommentId && <StatusChip tone="warning">From previous round</StatusChip>}
      </div>
      <p className="text-label text-text">
        <strong>{comment.section || 'General'}:</strong> {comment.issue}
      </p>
      {comment.requestedChange && (
        <p className="text-label text-muted">
          <strong className="text-text">Change:</strong> {comment.requestedChange}
        </p>
      )}
      <CheckboxRow
        label="Resolved on this sample"
        isSelected={comment.status === 'resolved'}
        isDisabled={isReadOnly}
        onChange={onToggleResolved}
      />
      <div className="flex flex-wrap items-center gap-2">
        {!isReadOnly && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                onUploadPhotos(e.target.files);
                e.target.value = '';
              }}
            />
            <Button variant="quiet" isDisabled={uploading} onPress={() => inputRef.current?.click()}>
              <Camera className="size-4" aria-hidden />
              {uploading ? 'Uploading…' : 'Add photo'}
            </Button>
          </>
        )}
        {canRemove && (
          <Button variant="quiet" onPress={onRemove}>
            <Trash2 className="size-4" aria-hidden />
            Remove comment
          </Button>
        )}
      </div>
      {comment.photoAssetIds.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {comment.photoAssetIds.map((assetId, idx) => {
            const count = comment.photoAnnotations?.[assetId]?.length ?? 0;
            return (
              <li key={assetId} className="flex flex-col items-center gap-1">
                <button
                  type="button"
                  onClick={() => onOpenPhotoMarkup(assetId, idx)}
                  aria-label={`Markup comment photo ${idx + 1}${count > 0 ? ` (${count} callouts)` : ''}`}
                  className="group relative block cursor-pointer overflow-hidden rounded-button bg-surface outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                >
                  <img
                    src={`/api/v1/assets/${encodeURIComponent(assetId)}/download`}
                    alt={`Comment on ${comment.section || 'the sample'}, attachment ${idx + 1}`}
                    loading="lazy"
                    className="size-20 object-cover transition-opacity group-hover:opacity-85"
                  />
                  {count > 0 && (
                    <span
                      data-testid={`comment-photo-badge-${assetId}`}
                      className="absolute right-1 top-1 inline-flex items-center gap-0.5 rounded-full bg-markup-pin px-1.5 py-0.5 font-mono text-micro font-bold text-on-markup shadow"
                    >
                      <MapPin className="size-3" aria-hidden />
                      {count}
                    </span>
                  )}
                </button>
                {!isReadOnly && (
                  <Button
                    variant="link"
                    size="small"
                    aria-label={`Remove comment ${commentNumber} (${comment.section || 'General'}) photo ${idx + 1}`}
                    onPress={() => onRemovePhoto(assetId, idx)}
                    className="text-danger"
                  >
                    Remove
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
