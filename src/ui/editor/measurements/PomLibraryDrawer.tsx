import { Archive, ArchiveRestore, BookMarked, Copy, ImagePlus, Link2, Pencil, Ruler, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryPomRecord, LibraryPomSpec, LibraryWhereUsedEntry } from '../../../domain/materialLibrarySchemas';
import { instantiatePomFromLibrary } from '../../../domain/materialLibrarySync';
import { formatDimensionDisplay } from '../../../domain/measurementEngine';
import {
  createMissingTraceableNumber,
  createUserTraceableNumber,
  type DimensionType,
  type GradingMethod,
  type LibrarySyncMode,
  MEASUREMENT_FORMULA_LIMIT,
  type MeasurementUnit,
  type ProjectLifecycleState,
  type TechPackProject,
} from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { resolveUploadMimeType } from '../../../services/browserUpload';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { DrawingPreviewSurface } from '../../components/DrawingPreviewSurface';
import { Select, SelectItem } from '../../components/Select';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';
import {
  formatLibraryActionLabel,
  formatLibraryListStatus,
  LibraryCardTitle,
  LibraryDrawerShell,
} from '../library/LibraryDrawerShell';
import { LibrarySearchToolbar } from '../library/LibrarySearchToolbar';
import { LibraryWhereUsedPanel } from '../library/LibraryWhereUsedPanel';
import { isAbortError, useLibraryListLoader } from '../library/useLibraryListLoader';
import { useLibraryPropagation } from '../library/useLibraryPropagation';
import { DIMENSION_TYPE_LABELS, GRADING_METHOD_LABELS, GRADING_METHOD_SHORT_LABELS } from './measurementTableHelpers';

export { isAbortError };

export type PomLibraryDrawerProps = {
  isOpen: boolean;
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject, insertedPomId?: string): void;
  onReloadProject?: () => void;
  onAnnouncement(message: string): void;
  onClose(): void;
};

type PomFormDraft = {
  pomCode: string;
  name: string;
  measurementMethod: string;
  dimensionType: DimensionType;
  unit: MeasurementUnit;
  toleranceMinus: string;
  tolerancePlus: string;
  gradingMethod: GradingMethod;
  stepIncrement: string;
  gradingFormula: string;
  htmLibraryAssetId: string;
  htmAssetFileName: string;
  notes: string;
};

type PomDraftErrors = {
  pomCode?: string;
  name?: string;
};

type PendingConfirmation =
  | { kind: 'archive'; item: LibraryPomRecord }
  | { kind: 'propagate'; item: LibraryPomRecord; eligibleDraftCount: number };

const LIFECYCLE_STATE_LABELS: Record<ProjectLifecycleState, string> = {
  draft: 'Draft',
  in_progress: 'In progress',
  submitted: 'Submitted',
  reviewed: 'Reviewed',
  archived: 'Archived',
};

export function validatePomDraft(draft: Pick<PomFormDraft, 'pomCode' | 'name'>): PomDraftErrors {
  const errors: PomDraftErrors = {};
  if (!draft.pomCode.trim()) {
    errors.pomCode = 'Enter a POM code.';
  }
  if (!draft.name.trim()) {
    errors.name = 'Enter a measurement name.';
  }
  return errors;
}

export function formatWhereUsedStatus(
  entry: Pick<LibraryWhereUsedEntry, 'syncMode' | 'isDraftEligible' | 'lifecycleState'>,
): string {
  if (entry.syncMode === 'detached') return 'Detached (skipped)';
  const label = LIFECYCLE_STATE_LABELS[entry.lifecycleState] ?? entry.lifecycleState.replace(/_/g, ' ');
  if (entry.isDraftEligible) return label;
  return `${label} (protected)`;
}

const now = () => new Date().toISOString();

export const POM_LIBRARY_SEARCH_DEBOUNCE_MS = 250;

export type PomLibraryListFilter = {
  search: string;
  showArchived: boolean;
};

export function isTypingPomSearchOnly(prev: PomLibraryListFilter | null, next: PomLibraryListFilter): boolean {
  if (!prev) return false;
  if (prev.search === next.search || next.search === '') return false;
  return prev.showArchived === next.showArchived;
}

function emptyPomDraft(defaultUnit: MeasurementUnit): PomFormDraft {
  return {
    pomCode: 'POM-A01',
    name: '',
    measurementMethod: '',
    dimensionType: 'finished_garment',
    unit: defaultUnit,
    toleranceMinus: '0.5',
    tolerancePlus: '0.5',
    gradingMethod: 'incremental',
    stepIncrement: '1.5',
    gradingFormula: '',
    htmLibraryAssetId: '',
    htmAssetFileName: '',
    notes: '',
  };
}

function draftFromPomRecord(record: LibraryPomRecord): PomFormDraft {
  return {
    pomCode: record.spec.pomCode,
    name: record.spec.name,
    measurementMethod: record.spec.measurementMethod,
    dimensionType: record.spec.dimensionType,
    unit: record.spec.unit,
    toleranceMinus: record.spec.toleranceMinus.value !== null ? String(Math.abs(record.spec.toleranceMinus.value)) : '',
    tolerancePlus: record.spec.tolerancePlus.value !== null ? String(Math.abs(record.spec.tolerancePlus.value)) : '',
    gradingMethod: record.spec.gradingMethod,
    stepIncrement: record.spec.stepIncrement !== null ? String(record.spec.stepIncrement) : '',
    gradingFormula: record.spec.gradingFormula ?? '',
    htmLibraryAssetId: record.htmLibraryAssetId ?? record.spec.htmLibraryAssetId ?? '',
    htmAssetFileName: record.htmAsset?.fileName ?? '',
    notes: record.spec.notes,
  };
}

function parseOptionalNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.').replace('−', '-');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function buildPomSpecFromDraft(draft: PomFormDraft, actorId: string, baseSpec?: LibraryPomSpec): LibraryPomSpec {
  const ts = now();
  const minusRaw = parseOptionalNumber(draft.toleranceMinus);
  const plusRaw = parseOptionalNumber(draft.tolerancePlus);
  const stepRaw = parseOptionalNumber(draft.stepIncrement);

  const toleranceMinus =
    minusRaw !== null
      ? createUserTraceableNumber(-Math.abs(minusRaw), actorId, ts)
      : createMissingTraceableNumber(actorId, ts);
  const tolerancePlus =
    plusRaw !== null
      ? createUserTraceableNumber(Math.abs(plusRaw), actorId, ts)
      : createMissingTraceableNumber(actorId, ts);

  const htmId = draft.htmLibraryAssetId.trim() || undefined;
  const formula =
    draft.gradingMethod === 'formula' ? draft.gradingFormula.trim().slice(0, MEASUREMENT_FORMULA_LIMIT) : undefined;

  return {
    ...(baseSpec ?? {}),
    pomCode: draft.pomCode.trim(),
    name: draft.name.trim(),
    measurementMethod: draft.measurementMethod.trim(),
    dimensionType: draft.dimensionType,
    unit: draft.unit,
    toleranceMinus,
    tolerancePlus,
    gradingMethod: draft.gradingMethod,
    stepIncrement: draft.gradingMethod === 'manual' || draft.gradingMethod === 'not_applicable' ? null : stepRaw,
    gradingFormula: formula || undefined,
    gradingFormulaUnit: formula ? draft.unit : undefined,
    htmLibraryAssetId: htmId,
    notes: draft.notes.trim(),
  };
}

function formatPomToleranceSummary(item: LibraryPomRecord): string {
  const minus = item.spec.toleranceMinus.value;
  const plus = item.spec.tolerancePlus.value;
  if (minus === null && plus === null) return 'No tolerance';
  if (minus !== null && plus !== null && Math.abs(Math.abs(minus) - Math.abs(plus)) < 1e-6) {
    return `±${formatDimensionDisplay(Math.abs(plus), item.spec.precisionDecimals)} ${item.unit}`;
  }
  const mStr = minus === null ? '—' : `-${formatDimensionDisplay(Math.abs(minus), item.spec.precisionDecimals)}`;
  const pStr = plus === null ? '—' : `+${formatDimensionDisplay(Math.abs(plus), item.spec.precisionDecimals)}`;
  return `${mStr}/${pStr} ${item.unit}`;
}

function formatPomGradingSummary(item: LibraryPomRecord): string {
  if (item.spec.gradingMethod === 'incremental' && item.spec.stepIncrement !== null) {
    const sign = item.spec.stepIncrement >= 0 ? '+' : '';
    return `${sign}${formatDimensionDisplay(item.spec.stepIncrement, item.spec.precisionDecimals)} ${item.unit}/size`;
  }
  return GRADING_METHOD_SHORT_LABELS[item.spec.gradingMethod];
}

export function formatPomUsageSummary(
  item: Pick<LibraryPomRecord, 'whereUsedCount' | 'linkedDraftCount'>,
  isLinkedInCurrentDraft = false,
): string {
  if (item.whereUsedCount === 0) {
    return isLinkedInCurrentDraft ? 'Linked in current draft (save pack to sync)' : 'Not linked yet';
  }
  const nonDraft = Math.max(0, item.whereUsedCount - item.linkedDraftCount);
  const parts: string[] = [];
  if (item.linkedDraftCount > 0) {
    parts.push(`${item.linkedDraftCount} draft${item.linkedDraftCount === 1 ? '' : 's'}`);
  }
  if (nonDraft > 0) {
    parts.push(`${nonDraft} submitted`);
  }
  return `Used in ${parts.join(', ')}`;
}

export function PomLibraryDrawer({
  isOpen,
  project,
  isReadOnly,
  actorId,
  onChange,
  onReloadProject,
  onAnnouncement,
  onClose,
}: PomLibraryDrawerProps) {
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [poms, setPoms] = useState<LibraryPomRecord[]>([]);

  // Create / Edit state
  const [isCreating, setIsCreating] = useState(false);
  const [editingPom, setEditingPom] = useState<LibraryPomRecord | null>(null);
  const [returnFocusKey, setReturnFocusKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<PomFormDraft>(() => emptyPomDraft(project.baseMeasurementUnit));
  const [fieldErrors, setFieldErrors] = useState<PomDraftErrors>({});
  const [whereUsed, setWhereUsed] = useState<LibraryWhereUsedEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [uploadingHtm, setUploadingHtm] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const htmInputRef = useRef<HTMLInputElement>(null);
  const lastRequestedFilterRef = useRef<PomLibraryListFilter | null>(null);

  const locallyLinkedLibraryIds = useMemo(() => {
    const ids = new Set<string>();
    for (const pom of project.pointsOfMeasure) {
      if (pom.libraryItemId && pom.syncMode !== 'detached') {
        ids.add(pom.libraryItemId);
      }
    }
    return ids;
  }, [project.pointsOfMeasure]);

  const isFormOpen = !isReadOnly && (isCreating || editingPom !== null);

  const fetchItems = useCallback(
    (signal: AbortSignal) => {
      lastRequestedFilterRef.current = { search, showArchived };
      return techPackApiClient.listLibraryPoms(
        {
          search,
          includeArchived: showArchived,
        },
        signal,
      );
    },
    [search, showArchived],
  );

  const { loading, listStatus, loadLibrary, scheduleLoad, cancelPendingLoad } = useLibraryListLoader({
    isFormOpen,
    loadingMessage: 'Loading brand POM library…',
    errorFallbackMessage: 'Could not load brand POM library.',
    fetchItems,
    onLoaded: (res) => setPoms(res.poms),
    formatSettledStatus: (res) => formatLibraryListStatus('pom', res.poms.length, search),
    onError: setError,
  });

  const refreshItemDetail = useCallback(async (itemId: string) => {
    const detail = await techPackApiClient.getLibraryPom(itemId);
    setEditingPom(detail.pom);
    setDraft(draftFromPomRecord(detail.pom));
    setWhereUsed(detail.pom.whereUsed ?? []);
  }, []);

  const reloadListSilently = useCallback(() => loadLibrary({ announce: false }), [loadLibrary]);

  const { propagating, propagate: handlePropagate } = useLibraryPropagation<'pom'>({
    projectId: project.id,
    onReloadProject,
    onAnnouncement,
    onStatusMessage: setStatusMessage,
    onError: setError,
    refreshItemDetail,
    reloadList: reloadListSilently,
    errorFallbackMessage: 'Could not push library POM update.',
  });

  useEffect(() => {
    if (!isOpen) {
      setPendingConfirm(null);
      setSearch('');
      return;
    }
    setIsCreating(false);
    setEditingPom(null);
    setReturnFocusKey(null);
    setWhereUsed([]);
    setFieldErrors({});
    setStatusMessage(null);
    setError(null);
    setPendingConfirm(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      lastRequestedFilterRef.current = null;
      cancelPendingLoad();
      return;
    }

    const prevFilter = lastRequestedFilterRef.current;
    const nextFilter: PomLibraryListFilter = { search, showArchived };
    if (isTypingPomSearchOnly(prevFilter, nextFilter)) {
      scheduleLoad(POM_LIBRARY_SEARCH_DEBOUNCE_MS);
      return;
    }

    void loadLibrary({ forceAnnounce: prevFilter === null });
  }, [isOpen, search, showArchived, loadLibrary, scheduleLoad, cancelPendingLoad]);

  const handleInsertPom = (item: LibraryPomRecord, syncMode: LibrarySyncMode) => {
    if (isReadOnly) return;
    const { project: next, created } = instantiatePomFromLibrary(project, item, syncMode, actorId, now());
    onChange(next, created.id);
    onAnnouncement(
      syncMode === 'linked'
        ? `Linked ${created.pomCode} (${created.name}, v${item.version}) from brand POM library.`
        : `Copied ${created.pomCode} (${created.name}) as a detached local measurement.`,
    );
    onClose();
  };

  const openEditPom = async (item: LibraryPomRecord) => {
    if (isReadOnly) return;
    setError(null);
    setStatusMessage(null);
    setFieldErrors({});
    setIsCreating(false);
    setReturnFocusKey(item.id);
    setEditingPom(item);
    setDraft(draftFromPomRecord(item));
    try {
      const detail = await techPackApiClient.getLibraryPom(item.id);
      setEditingPom(detail.pom);
      setDraft(draftFromPomRecord(detail.pom));
      setWhereUsed(detail.pom.whereUsed ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load where-used details.');
    }
  };

  const handleUploadHtmSketch = async (file: File | undefined) => {
    if (isReadOnly || !file) return;
    setUploadingHtm(true);
    setError(null);
    try {
      const { asset } = await techPackApiClient.uploadLibraryHtmAsset({
        file,
        fileName: file.name,
        mimeType: resolveUploadMimeType(file),
      });
      setDraft((d) => ({
        ...d,
        htmLibraryAssetId: asset.id,
        htmAssetFileName: asset.fileName,
      }));
      setStatusMessage(`Uploaded HTM sketch "${asset.fileName}". Save the POM to attach it.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not upload HTM sketch.');
    } finally {
      setUploadingHtm(false);
    }
  };

  const handleSaveForm = async () => {
    if (isReadOnly) return;
    const validationErrors = validatePomDraft(draft);
    if (validationErrors.pomCode || validationErrors.name) {
      setFieldErrors(validationErrors);
      return;
    }
    setFieldErrors({});
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const spec = buildPomSpecFromDraft(draft, actorId, editingPom?.spec);
      if (editingPom) {
        const { pom } = await techPackApiClient.updateLibraryPom(editingPom.id, spec);
        setEditingPom(pom);
        setDraft(draftFromPomRecord(pom));
        setWhereUsed(pom.whereUsed ?? []);
        setStatusMessage(
          `Saved ${pom.pomCode} (v${pom.version}). ${
            pom.linkedDraftCount > 0
              ? `Push update below to sync ${pom.linkedDraftCount} linked draft style(s) without altering submitted packs.`
              : 'No linked draft styles need updating.'
          }`,
        );
      } else {
        const { pom } = await techPackApiClient.createLibraryPom(spec);
        setIsCreating(false);
        setStatusMessage(`Added ${pom.pomCode} (${pom.name}) to brand POM library.`);
      }
      await loadLibrary({ announce: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save library POM.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmPropagate = async (itemId: string) => {
    if (isReadOnly) return;
    try {
      await handlePropagate(itemId, 'pom');
    } finally {
      setPendingConfirm(null);
    }
  };

  const handleArchivePom = async (item: LibraryPomRecord) => {
    if (isReadOnly) return;
    setArchiving(true);
    setError(null);
    try {
      await techPackApiClient.archiveLibraryPom(item.id, !item.isArchived);
      await loadLibrary({ announce: false });
      setStatusMessage(item.isArchived ? `Restored ${item.pomCode}.` : `Archived ${item.pomCode}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update archive status.');
    } finally {
      setArchiving(false);
      setPendingConfirm(null);
    }
  };

  const isEditingLinkedInCurrentDraft = editingPom ? locallyLinkedLibraryIds.has(editingPom.id) : false;
  const hasActiveSearch = search.trim().length > 0;
  const editorTitle = editingPom ? `Edit ${editingPom.pomCode} (v${editingPom.version})` : 'New brand POM';

  return (
    <>
      <LibraryDrawerShell
        title="Brand POM Library"
        description="Reuse standard Points of Measure, tolerances, grading rules, and How-to-Measure sketches across your brand’s styles. Linked rows stay connected so future updates push to drafts without altering submitted packs."
        isOpen={isOpen}
        onClose={onClose}
        drawerTestId="pom-library-drawer"
        editorTestId="pom-library-editor"
        listStatusTestId="pom-library-list-status"
        listStatus={listStatus}
        isFormOpen={isFormOpen}
        editorTitle={editorTitle}
        returnFocusKey={returnFocusKey}
        onBackToList={() => {
          setIsCreating(false);
          setEditingPom(null);
          setWhereUsed([]);
          setFieldErrors({});
        }}
        banners={
          <StatusMessage
            message={error ?? statusMessage}
            tone={error ? 'error' : 'info'}
            testId="pom-library-status-banner"
            className={
              error
                ? 'rounded-card border border-danger/40 bg-danger/10 p-3 text-compact text-danger'
                : 'rounded-card border border-accent/30 bg-wash p-3 text-compact text-text'
            }
          />
        }
        editorContent={
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label="POM code"
                isRequired
                value={draft.pomCode}
                placeholder="e.g. POM-A01"
                errorMessage={fieldErrors.pomCode}
                inputTestId="pom-library-code-input"
                onChange={(pomCode) => {
                  setDraft((d) => ({ ...d, pomCode }));
                  if (fieldErrors.pomCode && pomCode.trim()) {
                    setFieldErrors((prev) => ({ ...prev, pomCode: undefined }));
                  }
                }}
              />
              <TextField
                label="Measurement name"
                isRequired
                value={draft.name}
                placeholder="e.g. Chest Width (1/2) at 2.5cm Below Armhole"
                errorMessage={fieldErrors.name}
                inputTestId="pom-library-name-input"
                onChange={(name) => {
                  setDraft((d) => ({ ...d, name }));
                  if (fieldErrors.name && name.trim()) {
                    setFieldErrors((prev) => ({ ...prev, name: undefined }));
                  }
                }}
              />
              <div className="sm:col-span-2">
                <TextField
                  label="How to measure"
                  multiline
                  value={draft.measurementMethod}
                  placeholder="Lay garment flat, measure straight across chest 2.5 cm below armhole seam."
                  onChange={(measurementMethod) => setDraft((d) => ({ ...d, measurementMethod }))}
                />
              </div>
              <Select
                label="Dimension type"
                value={draft.dimensionType}
                onChange={(key) => {
                  if (key !== null) {
                    setDraft((d) => ({ ...d, dimensionType: String(key) as DimensionType }));
                  }
                }}
              >
                {(Object.entries(DIMENSION_TYPE_LABELS) as Array<[DimensionType, string]>).map(([val, text]) => (
                  <SelectItem key={val} id={val}>
                    {text}
                  </SelectItem>
                ))}
              </Select>
              <Select
                label="Unit"
                value={draft.unit}
                onChange={(key) => {
                  if (key !== null) {
                    setDraft((d) => ({ ...d, unit: String(key) as MeasurementUnit }));
                  }
                }}
              >
                <SelectItem id="cm">Centimetres (cm)</SelectItem>
                <SelectItem id="mm">Millimetres (mm)</SelectItem>
                <SelectItem id="in">Inches (in)</SelectItem>
              </Select>
              <TextField
                label={`Tolerance minus (-${draft.unit})`}
                inputMode="decimal"
                value={draft.toleranceMinus}
                placeholder="0.5"
                onChange={(toleranceMinus) => setDraft((d) => ({ ...d, toleranceMinus }))}
              />
              <TextField
                label={`Tolerance plus (+${draft.unit})`}
                inputMode="decimal"
                value={draft.tolerancePlus}
                placeholder="0.5"
                onChange={(tolerancePlus) => setDraft((d) => ({ ...d, tolerancePlus }))}
              />
              <div className="sm:col-span-2">
                <Select
                  label="Default grading rule"
                  value={draft.gradingMethod}
                  buttonTestId="pom-library-grading-select"
                  onChange={(key) => {
                    if (key !== null) {
                      setDraft((d) => ({ ...d, gradingMethod: String(key) as GradingMethod }));
                    }
                  }}
                >
                  {(Object.entries(GRADING_METHOD_LABELS) as Array<[GradingMethod, string]>).map(([val, text]) => (
                    <SelectItem key={val} id={val}>
                      {text}
                    </SelectItem>
                  ))}
                </Select>
              </div>
              {draft.gradingMethod !== 'manual' && draft.gradingMethod !== 'not_applicable' && (
                <TextField
                  label={`Step increment (${draft.unit}/size)`}
                  inputMode="decimal"
                  value={draft.stepIncrement}
                  placeholder="e.g. 2.0"
                  onChange={(stepIncrement) => setDraft((d) => ({ ...d, stepIncrement }))}
                />
              )}
              {draft.gradingMethod === 'formula' && (
                <div className="sm:col-span-2">
                  <TextField
                    label={`Grading formula (${draft.unit})`}
                    value={draft.gradingFormula}
                    placeholder="BASE + INDEX * STEP"
                    onChange={(gradingFormula) =>
                      setDraft((d) => ({ ...d, gradingFormula: gradingFormula.slice(0, MEASUREMENT_FORMULA_LIMIT) }))
                    }
                  />
                </div>
              )}

              {/* Brand-scoped HTM sketch upload */}
              <div className="flex flex-col gap-2 rounded-card border border-line bg-wash p-3 sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="m-0 text-label font-semibold text-text">How-to-Measure (HTM) sketch</p>
                    <p className="m-0 text-meta text-muted">
                      Stored at the brand level so deleting any style never breaks shared sketches.
                    </p>
                  </div>
                  {!isReadOnly && (
                    <>
                      <input
                        ref={htmInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        data-testid="pom-htm-file-input"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          void handleUploadHtmSketch(file);
                        }}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="small"
                          variant="secondary"
                          isDisabled={uploadingHtm}
                          onPress={() => htmInputRef.current?.click()}
                        >
                          <ImagePlus aria-hidden className="size-4" />
                          {uploadingHtm
                            ? 'Uploading…'
                            : draft.htmLibraryAssetId
                              ? 'Replace HTM sketch'
                              : 'Upload HTM sketch'}
                        </Button>
                        {draft.htmLibraryAssetId && (
                          <Button
                            size="small"
                            variant="quiet"
                            className="text-danger"
                            aria-label={
                              draft.htmAssetFileName.trim()
                                ? `Remove HTM sketch: ${draft.htmAssetFileName.trim()}`
                                : 'Remove HTM sketch'
                            }
                            onPress={() => setDraft((d) => ({ ...d, htmLibraryAssetId: '', htmAssetFileName: '' }))}
                          >
                            <Trash2 aria-hidden className="size-4" />
                            Remove
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                </div>
                {draft.htmLibraryAssetId && (
                  <div className="flex items-center gap-3 rounded-button border border-line bg-surface p-2">
                    <DrawingPreviewSurface
                      src={techPackApiClient.getLibraryAssetDownloadUrl(draft.htmLibraryAssetId)}
                      alt={`HTM sketch preview for ${draft.name || draft.pomCode}`}
                      data-testid="pom-library-editor-htm-preview"
                      className="size-16 shrink-0 rounded border border-line p-1"
                      imgClassName="size-full object-contain"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="m-0 truncate text-compact font-semibold text-text">
                        {draft.htmAssetFileName || 'Attached brand HTM sketch'}
                      </p>
                      <p className="m-0 text-meta text-muted">
                        {editingPom?.htmLibraryAssetId === draft.htmLibraryAssetId
                          ? 'Saved to brand library'
                          : 'Ready to attach when you save'}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <TextField label="Notes" value={draft.notes} onChange={(notes) => setDraft((d) => ({ ...d, notes }))} />
              </div>
            </div>

            {!isReadOnly && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  variant="primary"
                  isDisabled={saving || uploadingHtm}
                  data-testid="btn-save-pom-library-form"
                  onPress={() => void handleSaveForm()}
                >
                  {saving ? 'Saving…' : editingPom ? 'Save new version' : 'Save to library'}
                </Button>
              </div>
            )}

            {/* Where-used summary & explicit propagation confirmation */}
            {editingPom && (
              <LibraryWhereUsedPanel
                whereUsed={whereUsed}
                propagating={propagating}
                isReadOnly={isReadOnly}
                itemLabelPrefix="Row"
                panelTestId="pom-library-where-used"
                propagateButtonTestId="btn-propagate-pom-library-item"
                emptyMessage={
                  isEditingLinkedInCurrentDraft
                    ? 'Linked in current draft (save pack to sync where-used tracking and push updates).'
                    : undefined
                }
                formatStatusLabel={formatWhereUsedStatus}
                onPropagate={(eligibleDraftCount) =>
                  setPendingConfirm({
                    kind: 'propagate',
                    item: editingPom,
                    eligibleDraftCount,
                  })
                }
              />
            )}
          </>
        }
        listContent={
          <>
            {/* Search & Controls */}
            <LibrarySearchToolbar
              search={search}
              onSearchChange={setSearch}
              searchLabel="Search brand POM library"
              searchPlaceholder="Search POM code or name"
              searchInputTestId="pom-library-search-input"
              showArchived={showArchived}
              onToggleShowArchived={() => setShowArchived((v) => !v)}
              isReadOnly={isReadOnly}
              createButtonLabel="New brand POM"
              createButtonTestId="btn-new-pom-library-item"
              createButtonFocusKey="new"
              onCreate={() => {
                setError(null);
                setStatusMessage(null);
                setFieldErrors({});
                setReturnFocusKey('new');
                setDraft(emptyPomDraft(project.baseMeasurementUnit));
                setIsCreating(true);
              }}
            />

            {/* POM Library List */}
            {loading ? (
              <p className="text-label text-muted">Loading brand POM library…</p>
            ) : poms.length === 0 ? (
              hasActiveSearch ? (
                <div className="rounded-card bg-surface p-5 text-label text-muted" data-testid="pom-library-no-matches">
                  <p className="font-semibold text-text">No matching POMs</p>
                  <p className="mt-1">
                    No brand POMs matched “{search.trim()}”. Try a different code or name, or clear your search.
                  </p>
                </div>
              ) : (
                <div className="rounded-card bg-surface p-5 text-label text-muted" data-testid="pom-library-empty">
                  <p className="font-semibold text-text">No Points of Measure in your brand library yet.</p>
                  <p className="mt-1">
                    Create one here or click “Save to library” on any measurement card to reuse tolerances, grading
                    rules, and HTM sketches across styles.
                  </p>
                </div>
              )
            ) : (
              <ul className="flex flex-col gap-3">
                {poms.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
                    data-testid={`library-pom-${item.pomCode}`}
                  >
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="font-mono text-meta font-semibold">{item.pomCode}</span>
                          <span className="rounded-chip bg-wash px-2 py-0.5 font-mono text-micro text-muted">
                            v{item.version}
                          </span>
                          {item.isArchived && (
                            <span className="rounded-chip bg-wash px-2 py-0.5 text-micro text-muted">Archived</span>
                          )}
                        </div>
                        {!isReadOnly && (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              size="small"
                              variant="quiet"
                              aria-label={formatLibraryActionLabel('Edit', item.pomCode, item.name)}
                              data-testid={`btn-edit-library-pom-${item.pomCode}`}
                              data-library-focus-key={item.id}
                              onPress={() => void openEditPom(item)}
                            >
                              <Pencil aria-hidden className="size-4" />
                              Edit
                            </Button>
                            <Button
                              size="small"
                              variant="quiet"
                              aria-label={formatLibraryActionLabel(
                                item.isArchived ? 'Restore' : 'Archive',
                                item.pomCode,
                                item.name,
                              )}
                              data-testid={`btn-archive-library-pom-${item.pomCode}`}
                              onPress={() => setPendingConfirm({ kind: 'archive', item })}
                            >
                              {item.isArchived ? (
                                <ArchiveRestore aria-hidden className="size-4" />
                              ) : (
                                <Archive aria-hidden className="size-4" />
                              )}
                            </Button>
                          </div>
                        )}
                      </div>

                      <div className="flex min-w-0 items-start gap-3">
                        {item.htmLibraryAssetId ? (
                          <DrawingPreviewSurface
                            src={techPackApiClient.getLibraryAssetDownloadUrl(item.htmLibraryAssetId)}
                            alt={`HTM sketch for ${item.name}`}
                            data-testid={`pom-library-card-htm-preview-${item.pomCode}`}
                            className="size-12 shrink-0 rounded-button border border-line p-1"
                            imgClassName="size-full object-contain"
                          />
                        ) : (
                          <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-button border border-line bg-raised p-1">
                            <Ruler aria-hidden className="size-5 text-muted" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1" data-testid={`library-pom-content-${item.pomCode}`}>
                          <LibraryCardTitle className="m-0 text-body font-bold text-text [overflow-wrap:anywhere]">
                            {item.name}
                          </LibraryCardTitle>
                          <p className="mt-0.5 font-mono text-meta text-muted">
                            {formatPomToleranceSummary(item)} · {formatPomGradingSummary(item)} ·{' '}
                            {formatPomUsageSummary(item, locallyLinkedLibraryIds.has(item.id))}
                          </p>
                          {item.spec.measurementMethod && (
                            <p className="mt-1 line-clamp-2 text-compact text-muted">{item.spec.measurementMethod}</p>
                          )}
                        </div>
                      </div>
                    </div>

                    {!isReadOnly && !item.isArchived && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                        <Button
                          size="small"
                          variant="primary"
                          aria-label={formatLibraryActionLabel('Link to style', item.pomCode, item.name)}
                          data-testid={`btn-link-library-pom-${item.pomCode}`}
                          onPress={() => handleInsertPom(item, 'linked')}
                        >
                          <Link2 aria-hidden className="size-4" />
                          Link to style
                        </Button>
                        <Button
                          size="small"
                          variant="secondary"
                          aria-label={formatLibraryActionLabel('Copy detached', item.pomCode, item.name)}
                          data-testid={`btn-detach-library-pom-${item.pomCode}`}
                          onPress={() => handleInsertPom(item, 'detached')}
                        >
                          <Copy aria-hidden className="size-4" />
                          Copy detached
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {!isReadOnly && poms.length > 0 && (
              <div className="flex items-center gap-2 rounded-card bg-wash px-3 py-2 text-meta text-muted">
                <BookMarked aria-hidden className="size-4 shrink-0" />
                <span>
                  Select Edit on any brand POM to review where-used styles. Archiving or pushing updates requires
                  confirmation.
                </span>
              </div>
            )}
          </>
        }
      />
      <ConfirmDialog
        isOpen={pendingConfirm !== null}
        title={
          pendingConfirm?.kind === 'propagate'
            ? `Push update to ${pendingConfirm.eligibleDraftCount} draft${pendingConfirm.eligibleDraftCount === 1 ? '' : 's'}?`
            : pendingConfirm?.item.isArchived
              ? 'Restore brand POM?'
              : 'Archive brand POM?'
        }
        itemName={
          pendingConfirm
            ? `${pendingConfirm.item.pomCode} · ${pendingConfirm.item.name}${
                pendingConfirm.kind === 'propagate' ? ` (v${pendingConfirm.item.version})` : ''
              }`
            : ''
        }
        warningText={
          pendingConfirm?.kind === 'propagate'
            ? `This will overwrite linked tolerances, grading rules, and HTM sketches in ${pendingConfirm.eligibleDraftCount} linked draft style${pendingConfirm.eligibleDraftCount === 1 ? '' : 's'}. Submitted and detached packs will not be changed.`
            : pendingConfirm?.item.isArchived
              ? `Restoring makes this brand POM available to link in new tech packs again. Currently linked in ${pendingConfirm.item.linkedDraftCount} draft style${pendingConfirm.item.linkedDraftCount === 1 ? '' : 's'}.`
              : `Archiving hides this brand POM from default library lists. Currently linked in ${pendingConfirm?.item.linkedDraftCount ?? 0} draft style${(pendingConfirm?.item.linkedDraftCount ?? 0) === 1 ? '' : 's'}. Existing tech packs keep their saved values.`
        }
        isPending={archiving || propagating}
        confirmLabel={
          pendingConfirm?.kind === 'propagate'
            ? 'Push update'
            : pendingConfirm?.item.isArchived
              ? 'Restore POM'
              : 'Archive POM'
        }
        pendingLabel={
          pendingConfirm?.kind === 'propagate'
            ? 'Updating drafts…'
            : pendingConfirm?.item.isArchived
              ? 'Restoring…'
              : 'Archiving…'
        }
        onConfirm={() => {
          if (!pendingConfirm) return;
          if (pendingConfirm.kind === 'propagate') {
            void handleConfirmPropagate(pendingConfirm.item.id);
          } else {
            void handleArchivePom(pendingConfirm.item);
          }
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </>
  );
}
