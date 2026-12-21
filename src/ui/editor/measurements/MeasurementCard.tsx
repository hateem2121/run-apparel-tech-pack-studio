import { BookmarkPlus, Link2, Unlink } from 'lucide-react';
import { forwardRef, type ReactNode, useEffect, useRef, useState } from 'react';
import { formatDimensionDisplay, formatImperialFraction } from '../../../domain/measurementEngine';
import { createUserTraceableNumber, type PointOfMeasure, type SizeEntry } from '../../../domain/schemas';
import { Button } from '../../components/Button';
import { MeasureField } from '../../components/MeasureField';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import { HELP, TERMS } from '../../copy/terms';
import {
  focusElementSafely,
  type MeasurementCardFocusField,
  VALIDATION_HIGHLIGHT_MS,
  VALIDATION_HIGHLIGHT_RING,
} from '../focusTarget';
import { hasEvenAllowedDifference, setAllowedDifference, setStartingValue, setStep } from './applyPomUpdate';

export type MeasurementCardProps = {
  pom: PointOfMeasure;
  sizes: SizeEntry[];
  isReadOnly: boolean;
  actorId: string;
  onChange(next: PointOfMeasure): void;
  onDelete?(): void;
  onSaveToLibrary?(): void;
  onDetachFromLibrary?(): void;
  savingToLibrary?: boolean;
  /** The drawing with this measurement's pin, when there is one. */
  sketch?: ReactNode;
  focusRequest?: { pomId: string; field: MeasurementCardFocusField; nonce: number } | null;
};

/** A measurement counts as filled in once its starting value is set (matching stepStatus). */
export function isMeasurementFilled(pom: PointOfMeasure): boolean {
  return pom.baseSizeValue.value !== null && pom.baseSizeValue.origin !== 'missing';
}

export const MeasurementCard = forwardRef<HTMLHeadingElement, MeasurementCardProps>(function MeasurementCard(
  {
    pom,
    sizes,
    isReadOnly,
    actorId,
    onChange,
    onDelete,
    onSaveToLibrary,
    onDetachFromLibrary,
    savingToLibrary,
    sketch,
    focusRequest,
  },
  headingRef,
) {
  const [editingMeta, setEditingMeta] = useState(false);
  const [highlightedField, setHighlightedField] = useState<MeasurementCardFocusField | null>(null);
  const localHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const lastHandledNonceRef = useRef<number | null>(null);
  const base = sizes.find((size) => size.isBaseSize);
  const others = sizes.filter((size) => !size.isBaseSize && size.applicable !== false);
  const now = () => new Date().toISOString();
  const even = hasEvenAllowedDifference(pom);
  const allowNegative = pom.allowNegativeValues === true;
  const filled = isMeasurementFilled(pom);
  const isLinkedToLibrary = Boolean(pom.libraryItemId) && pom.syncMode !== 'detached';

  const setHeadingNode = (node: HTMLHeadingElement | null) => {
    localHeadingRef.current = node;
    if (typeof headingRef === 'function') headingRef(node);
    else if (headingRef) headingRef.current = node;
  };

  useEffect(() => {
    if (!highlightedField) return;
    const timer = window.setTimeout(() => setHighlightedField(null), VALIDATION_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedField]);

  useEffect(() => {
    if (!focusRequest || focusRequest.pomId !== pom.id) return;
    if (lastHandledNonceRef.current === focusRequest.nonce) return;
    lastHandledNonceRef.current = focusRequest.nonce;

    if (focusRequest.field === 'measurementMethod' && !isReadOnly) {
      setEditingMeta(true);
    }
    setHighlightedField(focusRequest.field);

    const frame = requestAnimationFrame(() => {
      const targetId =
        focusRequest.field === 'measurementMethod'
          ? `method-${pom.id}`
          : focusRequest.field === 'tolerance'
            ? `allowed-${pom.id}`
            : focusRequest.field === 'stepIncrement'
              ? `step-${pom.id}`
              : `start-${pom.id}`;
      const el = document.getElementById(targetId);
      focusElementSafely(el, { isReadOnly, fallbackEl: localHeadingRef.current });
    });

    return () => cancelAnimationFrame(frame);
  }, [focusRequest, isReadOnly, pom.id]);

  return (
    <article className="flex flex-col gap-5 sm:gap-8">
      <div className="flex flex-col gap-2 sm:gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <StatusChip tone={filled ? 'done' : 'todo'}>{filled ? 'Filled in' : 'To fill in'}</StatusChip>
          <span className="font-mono text-meta text-muted">{pom.pomCode}</span>
          {pom.libraryItemId && (
            <span
              data-testid="pom-library-link-chip"
              className="inline-flex items-center gap-1 rounded-chip bg-wash px-2 py-0.5 font-mono text-meta text-muted"
            >
              <Link2 className="size-3.5 text-accent" aria-hidden />
              {pom.syncMode === 'detached' ? 'Detached' : `Linked · v${pom.libraryVersion ?? 1}`}
            </span>
          )}
        </div>
        {editingMeta && !isReadOnly ? (
          <div
            data-validation-highlight={highlightedField === 'measurementMethod' ? 'true' : undefined}
            className={`grid gap-4 rounded-card bg-wash p-4 ${highlightedField === 'measurementMethod' ? VALIDATION_HIGHLIGHT_RING : ''}`}
          >
            <TextField
              label="Measurement name"
              value={pom.name}
              onChange={(name) => onChange({ ...pom, name })}
              onBlur={() => {
                if (highlightedField === 'measurementMethod') setHighlightedField(null);
              }}
            />
            <TextField
              id={`method-${pom.id}`}
              label={TERMS.howToMeasure.plain}
              value={pom.measurementMethod}
              placeholder="e.g. Measure flat across chest 1 in below armhole"
              onChange={(measurementMethod) => onChange({ ...pom, measurementMethod })}
              onBlur={() => {
                if (highlightedField === 'measurementMethod') setHighlightedField(null);
              }}
            />
          </div>
        ) : (
          <>
            <h3
              ref={setHeadingNode}
              tabIndex={-1}
              className="font-display text-title font-bold [overflow-wrap:anywhere] outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
              dir="auto"
            >
              {pom.name}
            </h3>
            <div
              data-validation-highlight={highlightedField === 'measurementMethod' ? 'true' : undefined}
              className={`flex flex-col gap-1 rounded-card ${highlightedField === 'measurementMethod' ? `${VALIDATION_HIGHLIGHT_RING} p-2` : ''}`}
            >
              <p className="text-label font-semibold text-muted">{TERMS.howToMeasure.plain}</p>
              <p className="[overflow-wrap:anywhere]" dir="auto">
                {pom.measurementMethod.trim() ||
                  'Not written yet — click “Edit name & guide” below, or let RUN APPAREL confirm.'}
              </p>
            </div>
          </>
        )}
        {sketch}
      </div>

      <div
        data-validation-highlight={highlightedField === 'baseSizeValue' ? 'true' : undefined}
        className={`rounded-card ${highlightedField === 'baseSizeValue' ? `${VALIDATION_HIGHLIGHT_RING} p-2` : ''}`}
      >
        <MeasureField
          id={`start-${pom.id}`}
          label={`${TERMS.startingSize.plain}${base ? ` (${base.code})` : ''}`}
          value={pom.baseSizeValue.value}
          unit={pom.unit}
          allowNegative={allowNegative}
          allowZero={allowNegative}
          isReadOnly={isReadOnly}
          description={HELP.startingValue}
          onChange={(value) => onChange(setStartingValue(pom, value, actorId, now()))}
        />
      </div>

      {!isReadOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="small" variant="quiet" onPress={() => setEditingMeta((v) => !v)}>
            {editingMeta ? 'Done editing details' : 'Edit name & guide'}
          </Button>
          {onSaveToLibrary && !isLinkedToLibrary && (
            <Button
              size="small"
              variant="quiet"
              isDisabled={savingToLibrary}
              data-testid="btn-save-pom-to-library"
              onPress={onSaveToLibrary}
            >
              <BookmarkPlus className="size-4" aria-hidden />
              {savingToLibrary ? 'Saving…' : 'Save to library'}
            </Button>
          )}
          {isLinkedToLibrary && onDetachFromLibrary && (
            <Button
              size="small"
              variant="quiet"
              data-testid="btn-detach-pom-from-library"
              onPress={onDetachFromLibrary}
            >
              <Unlink className="size-4" aria-hidden />
              Detach
            </Button>
          )}
          {onDelete && (
            <Button size="small" variant="quiet" onPress={onDelete}>
              Delete
            </Button>
          )}
        </div>
      )}

      {even ? (
        <div
          data-validation-highlight={highlightedField === 'tolerance' ? 'true' : undefined}
          className={`rounded-card ${highlightedField === 'tolerance' ? `${VALIDATION_HIGHLIGHT_RING} p-2` : ''}`}
        >
          <MeasureField
            id={`allowed-${pom.id}`}
            label={`${TERMS.allowedDifference.plain} (±)`}
            value={pom.tolerancePlus.value === null ? null : Math.abs(pom.tolerancePlus.value)}
            unit={pom.unit}
            isReadOnly={isReadOnly}
            description={HELP.allowedDifference}
            onChange={(value) => onChange(setAllowedDifference(pom, value, actorId, now()))}
          />
        </div>
      ) : (
        <p
          data-validation-highlight={highlightedField === 'tolerance' ? 'true' : undefined}
          className={`rounded-card text-muted ${highlightedField === 'tolerance' ? `${VALIDATION_HIGHLIGHT_RING} p-2` : ''}`}
        >
          {TERMS.allowedDifference.plain}: smaller by up to{' '}
          {formatDimensionDisplay(Math.abs(pom.toleranceMinus.value ?? 0), pom.precisionDecimals)}, larger by up to{' '}
          {formatDimensionDisplay(Math.abs(pom.tolerancePlus.value ?? 0), pom.precisionDecimals)} {pom.unit}. Switch to
          Table view above to edit uneven minus/plus tolerances.
        </p>
      )}

      {others.length > 0 && pom.gradingMethod === 'incremental' && (
        <div
          data-validation-highlight={highlightedField === 'stepIncrement' ? 'true' : undefined}
          className={`rounded-card ${highlightedField === 'stepIncrement' ? `${VALIDATION_HIGHLIGHT_RING} p-2` : ''}`}
        >
          <MeasureField
            id={`step-${pom.id}`}
            label="Each size grows by"
            value={pom.stepIncrement}
            unit={pom.unit}
            isReadOnly={isReadOnly}
            description={HELP.otherSizes}
            onChange={(value) => onChange(setStep(pom, value))}
          />
        </div>
      )}

      {others.length > 0 && (
        <div className="flex flex-col gap-3 rounded-card bg-wash p-4">
          <p className="font-semibold">
            {pom.gradingMethod === 'manual'
              ? TERMS.otherSizes.plain
              : `${TERMS.otherSizes.plain}: ${TERMS.workedOut.plain.toLowerCase()}`}
          </p>
          {pom.gradingMethod === 'manual' && !isReadOnly ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {others.map((size) => (
                <MeasureField
                  key={size.id}
                  label={`Size ${size.code}`}
                  value={pom.gradedValues[size.code]?.value ?? null}
                  unit={pom.unit}
                  allowNegative={allowNegative}
                  allowZero={allowNegative}
                  onChange={(val) =>
                    onChange({
                      ...pom,
                      gradedValues: {
                        ...pom.gradedValues,
                        [size.code]: createUserTraceableNumber(val, actorId, now()),
                      },
                    })
                  }
                />
              ))}
            </div>
          ) : (
            <ul className="flex flex-wrap gap-x-5 gap-y-1 font-mono" aria-label={TERMS.otherSizes.plain}>
              {others.map((size) => {
                const value = pom.gradedValues[size.code]?.value ?? null;
                return (
                  <li key={size.id}>
                    {size.code}{' '}
                    <span className="font-semibold">
                      {value === null
                        ? '—'
                        : pom.unit === 'in'
                          ? formatImperialFraction(value)
                          : formatDimensionDisplay(value, pom.precisionDecimals)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {pom.gradingMethod !== 'manual' && pom.gradingMethod !== 'incremental' && (
            <p className="text-label text-muted">
              Calculated automatically from your grading rule (switch to Table view to adjust rules).
            </p>
          )}
        </div>
      )}
    </article>
  );
});
