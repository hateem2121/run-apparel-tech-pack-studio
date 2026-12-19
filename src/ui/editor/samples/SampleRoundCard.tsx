import { useId, useMemo, useRef, useState } from 'react';
import { Camera, Check, ChevronLeft, ChevronRight, Plus, Ruler, SlidersHorizontal, Trash2 } from 'lucide-react';
import { formatDimensionDisplay } from '../../../domain/measurementEngine';
import {
  isPendingSampleChange,
  sampleDecisionAllowsChanges,
  summarizeSampleRound,
} from '../../../domain/sampleEngine';
import {
  FIT_COMMENT_CATEGORY_LABELS,
  FitCommentCategorySchema,
  FitCommentPrioritySchema,
  SAMPLE_DECISION_LABELS,
  SAMPLE_STAGE_LABELS,
  SampleDecisionSchema,
  type FitCommentCategory,
  type FitCommentPriority,
  type SampleDecision,
  type SampleMeasurement,
  type SampleRound,
} from '../../../domain/sampleSchemas';
import type { TechPackProject } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { CheckboxRow } from '../../components/CheckboxRow';
import { Dialog } from '../../components/Dialog';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import { SAMPLES_STEP } from '../../copy/terms';
import {
  describeSampleMeasurement,
  parseDecimalInput,
  pendingSpecChanges,
} from './sampleChanges';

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
  onAddComment,
  onUpdateComment,
  onRemoveComment,
  onUploadPhotos,
  onConfirmApply,
}: SampleRoundCardProps) {
  const baseId = useId();
  const measurementsPanelId = `${baseId}-measurements`;
  const commentFormId = `${baseId}-fit-comment-form`;
  const [viewMode, setViewMode] = useState<'one' | 'all'>(defaultShowAll ? 'all' : 'one');
  const [measureIndex, setMeasureIndex] = useState(0);
  const [measuredDrafts, setMeasuredDrafts] = useState<Record<string, string>>({});
  const [specDrafts, setSpecDrafts] = useState<Record<string, string>>({});
  const [applyOpen, setApplyOpen] = useState(false);
  const [addingComment, setAddingComment] = useState(false);
  const [draftComment, setDraftComment] = useState<{
    section: string;
    issue: string;
    requestedChange: string;
    priority: FitCommentPriority;
    category: FitCommentCategory;
    pomId: string;
  }>({ section: '', issue: '', requestedChange: '', priority: 'medium', category: 'fit', pomId: '' });

  const summary = useMemo(() => summarizeSampleRound(round), [round]);
  const pending = useMemo(() => pendingSpecChanges(project, round), [project, round]);
  const pomsById = useMemo(() => new Map(project.pointsOfMeasure.map(p => [p.id, p])), [project.pointsOfMeasure]);
  const previousMeasured = useMemo(
    () => new Map((previous?.measurements ?? []).map(m => [m.pomId, m.measuredValue])),
    [previous],
  );
  const colorway = project.colorways.find(c => c.id === round.colorwayId);
  const decided = round.decision !== 'pending';
  const canApply = !isReadOnly && sampleDecisionAllowsChanges(round) && pending.length > 0;
  const safeIndex = Math.min(measureIndex, Math.max(0, round.measurements.length - 1));
  const currentRow = round.measurements[safeIndex] ?? null;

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

  const renderMeasurementEditor = (m: SampleMeasurement) => {
    const precision = pomsById.get(m.pomId)?.precisionDecimals ?? 2;
    const removed = !pomsById.has(m.pomId);
    const info = describeSampleMeasurement(m, precision);
    const rowPending = isPendingSampleChange(m);
    const rowLabel = `${m.pomCode} ${m.pomName}`;
    const prevValue = previousMeasured.get(m.pomId) ?? null;
    const measuredValue = m.pomId in measuredDrafts ? measuredDrafts[m.pomId] : m.measuredValue === null ? '' : String(m.measuredValue);
    const requestedValue = m.pomId in specDrafts ? specDrafts[m.pomId] : m.requestedSpecValue === null ? '' : String(m.requestedSpecValue);

    const tolText =
      m.toleranceMinus === null && m.tolerancePlus === null
        ? 'Not set'
        : `−${m.toleranceMinus === null ? '—' : formatDimensionDisplay(m.toleranceMinus, precision)} / +${m.tolerancePlus === null ? '—' : formatDimensionDisplay(m.tolerancePlus, precision)} ${m.unit}`;

    return (
      <div key={m.pomId} className="flex flex-col gap-4 rounded-card bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <p className="text-body font-bold text-text">
              <span className="font-mono">{m.pomCode}</span> {m.pomName}
            </p>
            <p className="text-[15px] text-muted">
              Spec: <strong className="font-mono text-text">{formatDimensionDisplay(m.specValue, precision)} {m.unit}</strong>
              {' · '}Allowed difference: <span className="font-mono text-text">{tolText}</span>
              {previous && (
                <>
                  {' · '}Round {previous.roundNumber}: <span className="font-mono text-text">{formatDimensionDisplay(prevValue, precision)}</span>
                </>
              )}
            </p>
            {removed && <p className="text-[15px] text-danger">This measurement was removed from the pack.</p>}
          </div>
          <StatusChip tone={info.tone === 'ok' ? 'done' : info.tone === 'warn' ? 'error' : 'todo'}>
            {info.label}
          </StatusChip>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[15px] font-semibold text-text">Measured ({m.unit})</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label={`Measured ${rowLabel} in ${m.unit}`}
              disabled={isReadOnly}
              value={measuredValue}
              placeholder={m.unit}
              onChange={e => {
                const raw = e.target.value;
                setMeasuredDrafts(prev => ({ ...prev, [m.pomId]: raw }));
                onUpdateMeasurement(m.pomId, { measuredValue: parseDecimalInput(raw) });
              }}
              onBlur={() =>
                setMeasuredDrafts(prev => {
                  const next = { ...prev };
                  delete next[m.pomId];
                  return next;
                })
              }
              className="min-h-12 w-full min-w-[96px] rounded-button border border-line-control bg-raised px-3 font-mono text-[20px] text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus disabled:opacity-50"
            />
          </label>

          <div className="flex flex-col gap-1.5">
            {m.changeAppliedAt ? (
              <>
                <span className="text-[15px] font-semibold text-text">New spec ({m.unit})</span>
                <p className="flex min-h-12 items-center text-[15px] text-accent">
                  {formatDimensionDisplay(m.requestedSpecValue, precision)} {m.unit} (in pack since {m.changeAppliedAt.slice(0, 10)})
                </p>
              </>
            ) : (
              <label className="flex flex-col gap-1.5">
                <span className="text-[15px] font-semibold text-text">New spec ({m.unit})</span>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`New spec for ${rowLabel} in ${m.unit}`}
                  disabled={isReadOnly || removed}
                  value={requestedValue}
                  placeholder={m.unit}
                  onChange={e => {
                    const raw = e.target.value;
                    setSpecDrafts(prev => ({ ...prev, [m.pomId]: raw }));
                    onUpdateMeasurement(m.pomId, { requestedSpecValue: parseDecimalInput(raw) });
                  }}
                  onBlur={() =>
                    setSpecDrafts(prev => {
                      const next = { ...prev };
                      delete next[m.pomId];
                      return next;
                    })
                  }
                  className="min-h-12 w-full min-w-[96px] rounded-button border border-line-control bg-raised px-3 font-mono text-[20px] text-text outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus disabled:opacity-50"
                />
                {rowPending && <span className="text-[13px] text-danger">Waiting to apply to pack</span>}
              </label>
            )}
          </div>

          <TextField
            label="Note"
            aria-label={`Note for ${rowLabel}`}
            value={m.note}
            isReadOnly={isReadOnly}
            onChange={note => onUpdateMeasurement(m.pomId, { note: note.slice(0, 300) })}
          />
        </div>
      </div>
    );
  };

  return (
    <article className="flex flex-col gap-4 rounded-card bg-raised p-4 sm:p-5">
      {/* Card summary header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h4 className="text-body font-bold text-text">
            Round {round.roundNumber}: {round.label || SAMPLE_STAGE_LABELS[round.stage]}, size {round.sizeCode}
          </h4>
          <p className="text-[15px] text-muted">
            Cut from {round.cutFromRevisionLabel || `revision ${round.cutFromRevisionNumber}`}
            {round.factoryName ? ` · ${round.factoryName}` : ''}
            {colorway ? ` · ${colorway.code} ${colorway.name}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={round.decision === 'approved' ? 'done' : round.decision === 'rejected' ? 'error' : 'todo'}>
            {SAMPLE_DECISION_LABELS[round.decision]}
          </StatusChip>
          <StatusChip tone="todo">
            {`${summary.measured} of ${summary.total} measured`}
          </StatusChip>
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
        <Button
          isExpanded={isOpen}
          aria-controls={measurementsPanelId}
          onPress={onToggleOpen}
        >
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
          {/* Mode toggle: One at a time vs All measurements */}
          {round.measurements.length > 0 && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-button bg-wash p-1" role="group" aria-label="Measurement view">
                  <button
                    type="button"
                    aria-pressed={viewMode === 'one'}
                    onClick={() => setViewMode('one')}
                    className={`min-h-11 cursor-pointer rounded-button px-3 text-[15px] outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                      viewMode === 'one' ? 'bg-raised font-semibold text-text' : 'text-muted'
                    }`}
                  >
                    {SAMPLES_STEP.oneAtATime}
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === 'all'}
                    onClick={() => setViewMode('all')}
                    className={`min-h-11 cursor-pointer rounded-button px-3 text-[15px] outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus ${
                      viewMode === 'all' ? 'bg-raised font-semibold text-text' : 'text-muted'
                    }`}
                  >
                    {SAMPLES_STEP.allRows}
                  </button>
                </div>

                {viewMode === 'one' && (
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[13px] text-muted">
                      Measurement {safeIndex + 1} of {round.measurements.length}
                    </span>
                    <Button
                      variant="quiet"
                      isDisabled={safeIndex <= 0}
                      onPress={() => setMeasureIndex(i => Math.max(0, i - 1))}
                    >
                      <ChevronLeft className="size-4" aria-hidden />
                      Previous
                    </Button>
                    {safeIndex < round.measurements.length - 1 && (
                      <Button
                        variant="quiet"
                        onPress={() => setMeasureIndex(i => Math.min(round.measurements.length - 1, i + 1))}
                      >
                        Next
                        <ChevronRight className="size-4" aria-hidden />
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {viewMode === 'one' && currentRow
                ? renderMeasurementEditor(currentRow)
                : round.measurements.map(m => renderMeasurementEditor(m))}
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
                  onPress={() => setAddingComment(v => !v)}
                >
                  <Plus className="size-4" aria-hidden />
                  {addingComment ? SAMPLES_STEP.cancel : SAMPLES_STEP.addFitComment}
                </Button>
              )}
            </div>

            {round.comments.length === 0 ? (
              <p className="text-[15px] text-muted">{SAMPLES_STEP.noFitComments}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {round.comments.map(comment => (
                  <FitCommentItem
                    key={comment.id}
                    comment={comment}
                    pomCode={comment.pomId ? pomsById.get(comment.pomId)?.pomCode : undefined}
                    isReadOnly={isReadOnly}
                    canRemove={!isReadOnly && !decided}
                    uploading={uploading === comment.id}
                    onToggleResolved={resolved =>
                      onUpdateComment(comment.id, { status: resolved ? 'resolved' : 'open' })
                    }
                    onUploadPhotos={files => onUploadPhotos(files, comment.id)}
                    onRemovePhoto={assetId =>
                      onUpdate(cur => ({
                        ...cur,
                        comments: cur.comments.map(c =>
                          c.id === comment.id
                            ? { ...c, photoAssetIds: c.photoAssetIds.filter(id => id !== assetId) }
                            : c,
                        ),
                      }))
                    }
                    onRemove={() => onRemoveComment(comment.id)}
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
                    onChange={section => setDraftComment(prev => ({ ...prev, section: section.slice(0, 80) }))}
                  />
                  <Select
                    label="Linked measurement"
                    value={draftComment.pomId || '__none'}
                    onChange={key => {
                      if (key === null) return;
                      setDraftComment(prev => ({ ...prev, pomId: key === '__none' ? '' : String(key) }));
                    }}
                  >
                    <SelectItem id="__none">None</SelectItem>
                    {project.pointsOfMeasure.map(pom => (
                      <SelectItem key={pom.id} id={pom.id}>
                        {`${pom.pomCode} ${pom.name}`}
                      </SelectItem>
                    ))}
                  </Select>
                </div>
                <TextField
                  label="What you see"
                  value={draftComment.issue}
                  onChange={issue => setDraftComment(prev => ({ ...prev, issue: issue.slice(0, 400) }))}
                />
                <TextField
                  label="Change to make"
                  value={draftComment.requestedChange}
                  onChange={requestedChange =>
                    setDraftComment(prev => ({ ...prev, requestedChange: requestedChange.slice(0, 400) }))
                  }
                />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Select
                    label="Type"
                    value={draftComment.category}
                    onChange={key => {
                      if (key === null) return;
                      setDraftComment(prev => ({ ...prev, category: FitCommentCategorySchema.parse(String(key)) }));
                    }}
                  >
                    {FitCommentCategorySchema.options.map(option => (
                      <SelectItem key={option} id={option}>
                        {FIT_COMMENT_CATEGORY_LABELS[option]}
                      </SelectItem>
                    ))}
                  </Select>
                  <Select
                    label="Priority"
                    value={draftComment.priority}
                    onChange={key => {
                      if (key === null) return;
                      setDraftComment(prev => ({ ...prev, priority: FitCommentPrioritySchema.parse(String(key)) }));
                    }}
                  >
                    {FitCommentPrioritySchema.options.map(option => (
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
                onChange={key => {
                  if (key === null) return;
                  onUpdate(cur => ({
                    ...cur,
                    decision: SampleDecisionSchema.parse(String(key)) as SampleDecision,
                  }));
                }}
              >
                {SampleDecisionSchema.options.map(option => (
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
                onChange={decisionNote => onUpdate(cur => ({ ...cur, decisionNote: decisionNote.slice(0, 600) }))}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {!sampleDecisionAllowsChanges(round) && pending.length > 0 ? (
                <p className="text-[15px] text-muted">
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
      <Dialog
        isOpen={applyOpen}
        onOpenChange={setApplyOpen}
        title={SAMPLES_STEP.applyDialogTitle}
      >
        <div className="flex flex-col gap-4">
          <p className="text-[15px] text-muted">{SAMPLES_STEP.applyDialogHelp}</p>
          <ul className="flex flex-col gap-2">
            {pending.map(item => (
              <li key={item.pomId} className="rounded-card bg-surface p-3 text-[15px]">
                <span className="font-mono font-bold">{item.pomCode}</span> {item.pomName}:{' '}
                <span className="font-mono">
                  {item.fromValue ?? '—'} → {item.toValue} {item.unit}
                </span>{' '}
                (size {round.sizeCode})
                {item.removed && (
                  <span className="block text-danger">Removed from the pack — will be skipped.</span>
                )}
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
    </article>
  );
}

function FitCommentItem({
  comment,
  pomCode,
  isReadOnly,
  canRemove,
  uploading,
  onToggleResolved,
  onUploadPhotos,
  onRemovePhoto,
  onRemove,
}: {
  comment: SampleRound['comments'][number];
  pomCode?: string;
  isReadOnly: boolean;
  canRemove: boolean;
  uploading: boolean;
  onToggleResolved(resolved: boolean): void;
  onUploadPhotos(files: FileList | null): void;
  onRemovePhoto(assetId: string): void;
  onRemove(): void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <li className="flex flex-col gap-2 rounded-card bg-raised p-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip tone={comment.priority === 'high' ? 'error' : 'todo'}>
          {`${comment.priority} priority`}
        </StatusChip>
        <StatusChip tone="todo">{FIT_COMMENT_CATEGORY_LABELS[comment.category]}</StatusChip>
        {pomCode && <StatusChip tone="todo">{pomCode}</StatusChip>}
        {comment.carriedFromCommentId && <StatusChip tone="warning">From previous round</StatusChip>}
      </div>
      <p className="text-[15px] text-text">
        <strong>{comment.section || 'General'}:</strong> {comment.issue}
      </p>
      {comment.requestedChange && (
        <p className="text-[15px] text-muted">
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
              onChange={e => {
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
          {comment.photoAssetIds.map((assetId, idx) => (
            <li key={assetId} className="flex flex-col items-center gap-1">
              <a
                href={`/api/v1/assets/${encodeURIComponent(assetId)}/download`}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-button bg-surface"
              >
                <img
                  src={`/api/v1/assets/${encodeURIComponent(assetId)}/download`}
                  alt={`Comment on ${comment.section || 'the sample'}, photo ${idx + 1}`}
                  loading="lazy"
                  className="size-20 object-cover"
                />
              </a>
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => onRemovePhoto(assetId)}
                  className="cursor-pointer text-[12px] font-semibold text-danger underline"
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
