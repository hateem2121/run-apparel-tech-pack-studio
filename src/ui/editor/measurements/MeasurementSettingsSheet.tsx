import { BookmarkPlus, Link2, Pencil, Trash2, Unlink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  type DimensionType,
  type GradingMethod,
  MEASUREMENT_FORMULA_LIMIT,
  type PointOfMeasure,
  type TechPackProject,
} from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { DrawingPreviewSurface } from '../../components/DrawingPreviewSurface';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { TextField } from '../../components/TextField';
import {
  focusElementSafely,
  type MeasurementSettingsFocusField,
  VALIDATION_HIGHLIGHT_MS,
  VALIDATION_HIGHLIGHT_RING,
} from '../focusTarget';
import { DIMENSION_TYPE_LABELS, GRADING_METHOD_LABELS, VERIFICATION_STATUS_LABELS } from './measurementTableHelpers';

export type MeasurementSettingsSheetProps = {
  isOpen: boolean;
  onOpenChange(open: boolean): void;
  pom: PointOfMeasure | null;
  project: TechPackProject;
  isReadOnly: boolean;
  gradingIssue?: string;
  focusFormula?: boolean;
  focusField?: MeasurementSettingsFocusField | null;
  onUpdatePom(pomId: string, updater: (pom: PointOfMeasure) => PointOfMeasure): void;
  onOpenCodeDialog(pomId: string): void;
  onOpenRemoveDialog(pomId: string): void;
  onOpenBulkCheck(pomId: string): void;
  onResetCheck(pomId: string): void;
  onOpenDrawings?: () => void;
  onSaveToLibrary?: (pomId: string) => void;
  onDetachFromLibrary?: (pomId: string) => void;
  savingToLibrary?: boolean;
};

function parseSignedDecimal(text: string): number | null {
  const trimmed = text.trim().replace(',', '.').replace('−', '-');
  if (!trimmed || trimmed === '-' || trimmed === '.' || trimmed === '-.') return null;
  const val = Number(trimmed);
  return Number.isFinite(val) ? val : null;
}

export function MeasurementSettingsSheet({
  isOpen,
  onOpenChange,
  pom,
  project,
  isReadOnly,
  gradingIssue,
  focusFormula,
  focusField,
  onUpdatePom,
  onOpenCodeDialog,
  onOpenRemoveDialog,
  onOpenBulkCheck,
  onResetCheck,
  onOpenDrawings,
  onSaveToLibrary,
  onDetachFromLibrary,
  savingToLibrary,
}: MeasurementSettingsSheetProps) {
  const [stepDraft, setStepDraft] = useState<string | null>(null);
  const [perSizeDrafts, setPerSizeDrafts] = useState<Record<string, string>>({});
  const [highlightedField, setHighlightedField] = useState<MeasurementSettingsFocusField | null>(null);
  const formulaWrapRef = useRef<HTMLDivElement>(null);
  const stepWrapRef = useRef<HTMLDivElement>(null);
  const methodWrapRef = useRef<HTMLDivElement>(null);

  const pomId = pom?.id ?? null;
  const lastSettingsResetKeyRef = useRef(`${pomId ?? ''}:${isOpen}`);
  useEffect(() => {
    const resetKey = `${pomId ?? ''}:${isOpen}`;
    if (lastSettingsResetKeyRef.current === resetKey) return;
    lastSettingsResetKeyRef.current = resetKey;
    setStepDraft(null);
    setPerSizeDrafts({});
  }, [pomId, isOpen]);

  useEffect(() => {
    if (!highlightedField) return;
    const timer = window.setTimeout(() => setHighlightedField(null), VALIDATION_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedField]);

  const effectiveFocusField: MeasurementSettingsFocusField | null =
    focusField ?? (focusFormula ? 'gradingFormula' : null);

  const lastFocusPomIdRef = useRef<string | null>(pomId);
  useEffect(() => {
    if (!isOpen || !effectiveFocusField) return;
    lastFocusPomIdRef.current = pomId;
    setHighlightedField(effectiveFocusField);
    const frame = requestAnimationFrame(() => {
      const wrap =
        effectiveFocusField === 'gradingFormula'
          ? formulaWrapRef.current
          : effectiveFocusField === 'stepIncrement'
            ? stepWrapRef.current
            : methodWrapRef.current;
      focusElementSafely(wrap, { isReadOnly, fallbackEl: wrap });
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, effectiveFocusField, isReadOnly, pomId]);

  if (!pom) return null;

  const orderedSizes = [...project.sizeSystem.sizes]
    .filter((s) => s.applicable !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const stepDisplay = stepDraft !== null ? stepDraft : pom.stepIncrement === null ? '' : String(pom.stepIncrement);

  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={`Measurement settings · ${pom.pomCode}`} width="wide">
      <div className="flex flex-col gap-6">
        {/* Code and pins */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface p-4">
          <div className="flex flex-col gap-1">
            <span className="text-meta text-muted">Measurement code</span>
            <span className="font-mono text-body font-bold text-text">{pom.pomCode}</span>
          </div>
          {!isReadOnly && (
            <Button onPress={() => onOpenCodeDialog(pom.id)}>
              <Pencil className="size-4" aria-hidden />
              Change code
            </Button>
          )}
        </div>

        {/* Name & how to measure */}
        <TextField
          label="Measurement name"
          value={pom.name}
          isReadOnly={isReadOnly}
          onChange={(name) => onUpdatePom(pom.id, (cur) => ({ ...cur, name }))}
        />

        <div
          ref={methodWrapRef}
          tabIndex={-1}
          data-validation-highlight={highlightedField === 'measurementMethod' ? 'true' : undefined}
          className={`rounded-card outline-hidden ${highlightedField === 'measurementMethod' ? `${VALIDATION_HIGHLIGHT_RING} p-2` : ''}`}
        >
          <TextField
            label="How to measure"
            multiline
            placeholder="Say where to place the tape on the flat garment"
            value={pom.measurementMethod}
            isReadOnly={isReadOnly}
            onChange={(measurementMethod) => onUpdatePom(pom.id, (cur) => ({ ...cur, measurementMethod }))}
            onBlur={() => {
              if (highlightedField === 'measurementMethod') setHighlightedField(null);
            }}
          />
        </div>

        {/* Type */}
        <Select
          label="Dimension type"
          value={pom.dimensionType}
          isDisabled={isReadOnly}
          onChange={(key) => {
            if (key !== null) {
              onUpdatePom(pom.id, (cur) => ({ ...cur, dimensionType: String(key) as DimensionType }));
            }
          }}
        >
          {(Object.entries(DIMENSION_TYPE_LABELS) as Array<[DimensionType, string]>).map(([val, text]) => (
            <SelectItem key={val} id={val}>
              {text}
            </SelectItem>
          ))}
        </Select>

        {/* Grading rule, step and formula */}
        <div className="flex flex-col gap-4 rounded-card bg-surface p-4">
          <Select
            label="Grading rule"
            value={pom.gradingMethod}
            isDisabled={isReadOnly}
            onChange={(key) => {
              if (key !== null) {
                onUpdatePom(pom.id, (cur) => ({ ...cur, gradingMethod: String(key) as GradingMethod }));
              }
            }}
          >
            {(Object.entries(GRADING_METHOD_LABELS) as Array<[GradingMethod, string]>).map(([val, text]) => (
              <SelectItem key={val} id={val}>
                {text}
              </SelectItem>
            ))}
          </Select>

          {pom.gradingMethod !== 'manual' && (
            <div
              ref={stepWrapRef}
              tabIndex={-1}
              data-validation-highlight={highlightedField === 'stepIncrement' ? 'true' : undefined}
              className={`rounded-card outline-hidden ${highlightedField === 'stepIncrement' ? `${VALIDATION_HIGHLIGHT_RING} p-2` : ''}`}
            >
              <TextField
                label={`Step (${pom.unit})`}
                inputMode="decimal"
                value={stepDisplay}
                isReadOnly={isReadOnly}
                onChange={(raw) => {
                  setStepDraft(raw);
                  onUpdatePom(pom.id, (cur) => ({ ...cur, stepIncrement: parseSignedDecimal(raw) }));
                }}
                onBlur={() => {
                  setStepDraft(null);
                  if (highlightedField === 'stepIncrement') setHighlightedField(null);
                }}
              />
            </div>
          )}

          {pom.gradingMethod === 'formula' && (
            <div
              ref={formulaWrapRef}
              tabIndex={-1}
              data-validation-highlight={highlightedField === 'gradingFormula' ? 'true' : undefined}
              className={`flex flex-col gap-2 rounded-card outline-hidden ${highlightedField === 'gradingFormula' ? `${VALIDATION_HIGHLIGHT_RING} p-2` : ''}`}
            >
              <TextField
                label={`Formula (${pom.gradingFormulaUnit ?? pom.unit})`}
                description="Try BASE + INDEX * STEP. Use underscores in place of dashes for another code."
                errorMessage={gradingIssue ?? null}
                value={pom.gradingFormula ?? ''}
                isReadOnly={isReadOnly}
                onChange={(raw) =>
                  onUpdatePom(pom.id, (cur) => ({
                    ...cur,
                    gradingFormula: raw.slice(0, MEASUREMENT_FORMULA_LIMIT),
                  }))
                }
                onBlur={() => {
                  if (highlightedField === 'gradingFormula') setHighlightedField(null);
                }}
              />
            </div>
          )}

          {pom.gradingMethod === 'asymmetric_per_size' && (
            <div className="flex flex-col gap-3">
              <p className="text-label text-muted">
                Enter the change from the next size closer to the starting size. Use a minus sign for smaller steps.
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {orderedSizes
                  .filter((size) => !size.isBaseSize)
                  .map((size) => {
                    const saved = pom.perSizeStepIncrements?.[size.code];
                    const shown =
                      size.code in perSizeDrafts ? perSizeDrafts[size.code] : saved === undefined ? '' : String(saved);
                    return (
                      <TextField
                        key={size.id}
                        label={`Step to ${size.code}`}
                        inputMode="decimal"
                        value={shown}
                        isReadOnly={isReadOnly}
                        onChange={(raw) => {
                          setPerSizeDrafts((prev) => ({ ...prev, [size.code]: raw }));
                          const parsed = parseSignedDecimal(raw);
                          onUpdatePom(pom.id, (cur) => {
                            const nextSteps = { ...(cur.perSizeStepIncrements ?? {}) };
                            if (parsed === null) delete nextSteps[size.code];
                            else nextSteps[size.code] = parsed;
                            return { ...cur, perSizeStepIncrements: nextSteps };
                          });
                        }}
                        onBlur={() =>
                          setPerSizeDrafts((prev) => {
                            const next = { ...prev };
                            delete next[size.code];
                            return next;
                          })
                        }
                      />
                    );
                  })}
              </div>
              {gradingIssue && <p className="text-label text-danger">{gradingIssue}</p>}
            </div>
          )}
        </div>

        {/* Verification status */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface p-4">
          <div className="flex flex-col gap-1">
            <span className="text-meta text-muted">Check status</span>
            <StatusChip tone={pom.baseSizeValue.verificationStatus === 'unverified' ? 'todo' : 'done'}>
              {VERIFICATION_STATUS_LABELS[pom.baseSizeValue.verificationStatus]}
            </StatusChip>
          </div>
          {!isReadOnly && (
            <div className="flex flex-wrap gap-2">
              {pom.baseSizeValue.verificationStatus !== 'unverified' ? (
                <Button variant="quiet" onPress={() => onResetCheck(pom.id)}>
                  Reset check
                </Button>
              ) : (
                <Button variant="quiet" onPress={() => onOpenBulkCheck(pom.id)}>
                  Record check
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Brand POM library linkage & HTM sketch */}
        <div className="flex flex-col gap-3 rounded-card bg-surface p-4" data-testid="settings-pom-library-section">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-1">
              <span className="text-meta text-muted">Brand POM library</span>
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip tone={pom.libraryItemId && pom.syncMode !== 'detached' ? 'done' : 'todo'}>
                  {pom.libraryItemId
                    ? pom.syncMode === 'detached'
                      ? 'Detached copy'
                      : `Linked · v${pom.libraryVersion ?? 1}`
                    : 'Project-only'}
                </StatusChip>
              </div>
            </div>
            {!isReadOnly && (
              <div className="flex flex-wrap items-center gap-2">
                {onSaveToLibrary && (
                  <Button
                    size="small"
                    variant="quiet"
                    isDisabled={savingToLibrary}
                    data-testid="settings-btn-save-pom-to-library"
                    onPress={() => onSaveToLibrary(pom.id)}
                  >
                    <BookmarkPlus className="size-4" aria-hidden />
                    {savingToLibrary ? 'Saving…' : 'Save to library'}
                  </Button>
                )}
                {pom.libraryItemId && pom.syncMode !== 'detached' && onDetachFromLibrary && (
                  <Button
                    size="small"
                    variant="quiet"
                    data-testid="settings-btn-detach-pom"
                    onPress={() => onDetachFromLibrary(pom.id)}
                  >
                    <Unlink className="size-4" aria-hidden />
                    Detach
                  </Button>
                )}
              </div>
            )}
          </div>
          {pom.htmLibraryAssetId && (
            <div className="flex items-center gap-3 rounded-button bg-wash p-2">
              <DrawingPreviewSurface
                src={techPackApiClient.getLibraryAssetDownloadUrl(pom.htmLibraryAssetId)}
                alt={`HTM sketch for ${pom.name}`}
                data-testid="settings-htm-sketch-preview"
                className="size-14 shrink-0 rounded border border-line p-1"
                imgClassName="size-full object-contain"
              />
              <span className="text-compact text-muted">
                Brand HTM sketch attached. View it in the Measurement Diagram panel.
              </span>
            </div>
          )}
        </div>

        {/* Drawing pins */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface p-4">
          <div className="flex items-center gap-2 text-label text-text">
            <Link2 className="size-4 text-accent" aria-hidden />
            <span>
              {pom.linkedDrawingAnnotationIds.length === 0
                ? 'Not pinned to a drawing yet.'
                : `Pinned to ${pom.linkedDrawingAnnotationIds.length} drawing ${
                    pom.linkedDrawingAnnotationIds.length === 1 ? 'pin' : 'pins'
                  }.`}
            </span>
          </div>
          {onOpenDrawings && (
            <Button
              variant="quiet"
              onPress={() => {
                onOpenChange(false);
                onOpenDrawings();
              }}
            >
              Open drawings
            </Button>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          {!isReadOnly ? (
            <Button variant="quiet" className="text-danger" onPress={() => onOpenRemoveDialog(pom.id)}>
              <Trash2 className="size-4" aria-hidden />
              Remove measurement
            </Button>
          ) : (
            <span />
          )}
          <Button variant="primary" onPress={() => onOpenChange(false)}>
            Done
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
