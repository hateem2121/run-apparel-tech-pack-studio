import { Archive, ArchiveRestore, BookMarked, Copy, Info, Link2, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  LibraryColorwayRecord,
  LibraryColorwaySpec,
  LibraryMaterialRecord,
  LibraryMaterialSpec,
  LibraryWhereUsedEntry,
} from '../../../domain/materialLibrarySchemas';
import { instantiateColorwayFromLibrary, instantiateMaterialFromLibrary } from '../../../domain/materialLibrarySync';
import {
  COLOR_STANDARD_SYSTEM_LABELS,
  type ColorStandardSystem,
  inferColorStandardSystem,
  PHYSICAL_LAB_DIP_DISCLAIMER,
} from '../../../domain/pantoneCatalog';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  GARMENT_LAYER_LABELS,
  type LibrarySyncMode,
  type TechPackProject,
  TRIM_SUBTYPE_LABELS,
} from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { PantoneSwatchCombobox } from '../../components/PantoneSwatchCombobox';
import { SearchField } from '../../components/SearchField';
import { Select, SelectItem } from '../../components/Select';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import { TextField } from '../../components/TextField';

export type LibraryPickerKind = 'fabric' | 'trim' | 'colorway';

export type MaterialLibraryDrawerProps = {
  isOpen: boolean;
  kind: LibraryPickerKind;
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  onChange(next: TechPackProject): void;
  onReloadProject?: () => void;
  onAnnouncement(message: string): void;
  onClose(): void;
};

type MaterialFormDraft = {
  materialCode: string;
  materialName: string;
  composition: string;
  weightGsm: string;
  supplierRef: string;
  supplierMaterialCode: string;
  finishTreatment: string;
  shrinkageNote: string;
  placementUsage: string;
  notes: string;
};

type ColorwayFormDraft = {
  code: string;
  name: string;
  pantoneRef: string;
  colorStandardSystem?: ColorStandardSystem;
  hexPreview: string;
  notes: string;
};

const now = () => new Date().toISOString();

export const MATERIAL_LIBRARY_SEARCH_DEBOUNCE_MS = 250;

export type MaterialLibraryListFilter = {
  kind: LibraryPickerKind;
  search: string;
  showArchived: boolean;
};

export function isTypingMaterialSearchOnly(
  prev: MaterialLibraryListFilter | null,
  next: MaterialLibraryListFilter,
): boolean {
  if (!prev) return false;
  if (prev.search === next.search || next.search === '') return false;
  return prev.kind === next.kind && prev.showArchived === next.showArchived;
}

function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'name' in err && err.name === 'AbortError';
}

const LIBRARY_KIND_NOUNS: Record<LibraryPickerKind, { singular: string; plural: string }> = {
  fabric: { singular: 'fabric', plural: 'fabrics' },
  trim: { singular: 'trim', plural: 'trims' },
  colorway: { singular: 'colour', plural: 'colours' },
};

export function formatLibraryActionLabel(action: string, code: string, name?: string | null): string {
  const detail = [code.trim(), (name ?? '').trim()].filter(Boolean).join(' ');
  return detail ? `${action}: ${detail}` : action;
}

export function formatLibraryListStatus(kind: LibraryPickerKind, count: number, search: string): string {
  const { singular, plural } = LIBRARY_KIND_NOUNS[kind];
  if (count === 0) {
    return search.trim().length > 0 ? `No ${plural} match your search` : `No ${plural} in your brand library yet.`;
  }
  return `Showing ${count} ${count === 1 ? singular : plural}`;
}

function emptyMaterialDraft(kind: 'fabric' | 'trim'): MaterialFormDraft {
  return {
    materialCode: kind === 'trim' ? 'LIB-TRM-01' : 'LIB-FAB-01',
    materialName: '',
    composition: '',
    weightGsm: '',
    supplierRef: '',
    supplierMaterialCode: '',
    finishTreatment: '',
    shrinkageNote: '',
    placementUsage: '',
    notes: '',
  };
}

function draftFromMaterialRecord(record: LibraryMaterialRecord): MaterialFormDraft {
  return {
    materialCode: record.spec.materialCode,
    materialName: record.spec.materialName,
    composition:
      record.spec.compositionFibers.length > 0
        ? record.spec.compositionFibers.map((f) => `${f.percentage}% ${f.fiberName}`).join(', ')
        : (record.spec.compositionSummary.value ?? ''),
    weightGsm: record.spec.weightSpec.value !== null ? String(record.spec.weightSpec.value) : '',
    supplierRef: record.spec.supplierRef,
    supplierMaterialCode: record.spec.supplierMaterialCode,
    finishTreatment: record.spec.finishTreatment,
    shrinkageNote: record.spec.shrinkageRequirement.value ?? '',
    placementUsage: record.spec.placementUsage,
    notes: record.spec.notes,
  };
}

function emptyColorwayDraft(): ColorwayFormDraft {
  return {
    code: 'LIB-CW-01',
    name: '',
    pantoneRef: '',
    colorStandardSystem: undefined,
    hexPreview: '',
    notes: '',
  };
}

function draftFromColorwayRecord(record: LibraryColorwayRecord): ColorwayFormDraft {
  return {
    code: record.spec.code,
    name: record.spec.name,
    pantoneRef: record.spec.pantoneOrColorRef.value ?? '',
    colorStandardSystem: record.spec.colorStandardSystem,
    hexPreview: record.spec.hexPreview ?? '',
    notes: record.spec.notes,
  };
}

function buildMaterialSpecFromDraft(
  draft: MaterialFormDraft,
  kind: 'fabric' | 'trim',
  actorId: string,
  baseSpec?: LibraryMaterialSpec,
): LibraryMaterialSpec {
  const ts = now();
  const parsedWeight = draft.weightGsm.trim() ? Number(draft.weightGsm.trim()) : null;
  const weightSpec =
    parsedWeight !== null && Number.isFinite(parsedWeight)
      ? createUserTraceableNumber(parsedWeight, actorId, ts)
      : (baseSpec?.weightSpec ?? createMissingTraceableNumber(actorId, ts));

  const compText = draft.composition.trim();
  const compositionSummary = compText
    ? createUserTraceableString(compText, actorId, ts)
    : createMissingTraceableString(actorId, ts);

  const shrinkText = draft.shrinkageNote.trim();
  const shrinkageRequirement = shrinkText
    ? createUserTraceableString(shrinkText, actorId, ts)
    : createMissingTraceableString(actorId, ts);

  return {
    ...(baseSpec ?? {
      materialClass: kind,
      garmentLayer: kind === 'fabric' ? 'outer_shell' : undefined,
      trimSpecs: kind === 'trim' ? { subtype: 'zipper' } : undefined,
      materialType: kind === 'trim' ? 'hardware_metal_plastic' : 'knit_fabric',
      knitOrWoven: kind === 'trim' ? 'not_applicable' : 'knit',
      structureDescription: '',
      compositionFibers: [],
      weightUnit: kind === 'trim' ? 'not_applicable' : 'gsm',
      fullWidth: createMissingTraceableNumber(actorId, ts),
      usableWidth: createMissingTraceableNumber(actorId, ts),
      widthUnit: kind === 'trim' ? 'not_applicable' : 'cm',
      colorOrShadeNote: '',
      coatingOrLamination: '',
      stretchProperties: '',
      performanceProperties: '',
      approvedAlternatives: [],
      testingRequirements: '',
      supportingAssetIds: [],
      verificationStatus: 'unverified',
    }),
    materialCode: draft.materialCode.trim() || (kind === 'trim' ? 'LIB-TRM' : 'LIB-FAB'),
    materialName: draft.materialName.trim() || (kind === 'trim' ? 'Library Trim' : 'Library Fabric'),
    materialClass: kind,
    compositionSummary,
    weightSpec,
    finishTreatment: draft.finishTreatment.trim(),
    shrinkageRequirement,
    placementUsage: draft.placementUsage.trim(),
    supplierRef: draft.supplierRef.trim(),
    supplierMaterialCode: draft.supplierMaterialCode.trim(),
    notes: draft.notes.trim(),
  };
}

function buildColorwaySpecFromDraft(
  draft: ColorwayFormDraft,
  actorId: string,
  baseSpec?: LibraryColorwaySpec,
): LibraryColorwaySpec {
  const ts = now();
  const ref = draft.pantoneRef.trim();
  const hex = /^#[0-9A-Fa-f]{6}$/.test(draft.hexPreview.trim()) ? draft.hexPreview.trim().toUpperCase() : null;
  const colorStandardSystem = draft.colorStandardSystem ?? inferColorStandardSystem(ref);
  return {
    ...(baseSpec ?? {
      status: 'active' as const,
      notes: '',
    }),
    code: draft.code.trim() || 'LIB-CW',
    name: draft.name.trim() || 'Library Colour',
    pantoneOrColorRef: ref ? createUserTraceableString(ref, actorId, ts) : createMissingTraceableString(actorId, ts),
    colorStandardSystem,
    hexPreview: hex,
    physicalSwatchApproved: false,
    verificationStatus: 'unverified',
    notes: draft.notes.trim(),
  };
}

export function MaterialLibraryDrawer({
  isOpen,
  kind,
  project,
  isReadOnly,
  actorId,
  onChange,
  onReloadProject,
  onAnnouncement,
  onClose,
}: MaterialLibraryDrawerProps) {
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [listStatus, setListStatus] = useState<{ message: string | null; key: number }>({
    message: null,
    key: 0,
  });

  const [materials, setMaterials] = useState<LibraryMaterialRecord[]>([]);
  const [colorways, setColorways] = useState<LibraryColorwayRecord[]>([]);

  // Create / Edit state
  const [isCreating, setIsCreating] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<LibraryMaterialRecord | null>(null);
  const [editingColorway, setEditingColorway] = useState<LibraryColorwayRecord | null>(null);
  const [materialDraft, setMaterialDraft] = useState<MaterialFormDraft>(() =>
    emptyMaterialDraft(kind === 'trim' ? 'trim' : 'fabric'),
  );
  const [colorwayDraft, setColorwayDraft] = useState<ColorwayFormDraft>(() => emptyColorwayDraft());
  const [whereUsed, setWhereUsed] = useState<LibraryWhereUsedEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [propagating, setPropagating] = useState(false);

  const isFormOpen = isCreating || editingMaterial !== null || editingColorway !== null;
  const isFormOpenRef = useRef(isFormOpen);
  isFormOpenRef.current = isFormOpen;
  const loadRequestSeqRef = useRef(0);
  const activeRequestRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const lastRequestedFilterRef = useRef<MaterialLibraryListFilter | null>(null);

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const loadLibrary = useCallback(
    async (options?: { announce?: boolean }) => {
      clearDebounceTimer();
      activeRequestRef.current?.abort();
      const controller = new AbortController();
      activeRequestRef.current = controller;
      const shouldAnnounce = (options?.announce ?? true) && !isFormOpenRef.current;
      const seq = ++loadRequestSeqRef.current;
      lastRequestedFilterRef.current = { kind, search, showArchived };
      setLoading(true);
      setError(null);
      if (shouldAnnounce) {
        setListStatus((prev) => ({ message: 'Loading brand library…', key: prev.key + 1 }));
      }
      try {
        if (kind === 'colorway') {
          const res = await techPackApiClient.listLibraryColorways(
            {
              search,
              includeArchived: showArchived,
            },
            controller.signal,
          );
          if (seq !== loadRequestSeqRef.current) return;
          setColorways(res.colorways);
          if (shouldAnnounce && !isFormOpenRef.current) {
            setListStatus((prev) => ({
              message: formatLibraryListStatus(kind, res.colorways.length, search),
              key: prev.key + 1,
            }));
          }
        } else {
          const res = await techPackApiClient.listLibraryMaterials(
            {
              materialClass: kind,
              search,
              includeArchived: showArchived,
            },
            controller.signal,
          );
          if (seq !== loadRequestSeqRef.current) return;
          setMaterials(res.materials);
          if (shouldAnnounce && !isFormOpenRef.current) {
            setListStatus((prev) => ({
              message: formatLibraryListStatus(kind, res.materials.length, search),
              key: prev.key + 1,
            }));
          }
        }
      } catch (err) {
        if (seq !== loadRequestSeqRef.current || controller.signal.aborted || isAbortError(err)) return;
        setError(err instanceof Error ? err.message : 'Could not load brand library.');
        setListStatus((prev) => ({ message: null, key: prev.key }));
      } finally {
        if (activeRequestRef.current === controller) {
          activeRequestRef.current = null;
        }
        if (seq === loadRequestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [clearDebounceTimer, kind, search, showArchived],
  );

  const lastKindRef = useRef(kind);
  useEffect(() => {
    if (!isOpen) return;
    lastKindRef.current = kind;
    setIsCreating(false);
    setEditingMaterial(null);
    setEditingColorway(null);
    setWhereUsed([]);
    setStatusMessage(null);
    isFormOpenRef.current = false;
  }, [isOpen, kind]);

  useEffect(() => {
    if (!isOpen) {
      clearDebounceTimer();
      loadRequestSeqRef.current += 1;
      activeRequestRef.current?.abort();
      activeRequestRef.current = null;
      lastRequestedFilterRef.current = null;
      setLoading(false);
      setListStatus((prev) => ({ message: null, key: prev.key }));
      return;
    }

    const nextFilter: MaterialLibraryListFilter = { kind, search, showArchived };
    if (isTypingMaterialSearchOnly(lastRequestedFilterRef.current, nextFilter)) {
      clearDebounceTimer();
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void loadLibrary();
      }, MATERIAL_LIBRARY_SEARCH_DEBOUNCE_MS);
      return clearDebounceTimer;
    }

    clearDebounceTimer();
    void loadLibrary();
    return undefined;
  }, [clearDebounceTimer, isOpen, kind, loadLibrary, search, showArchived]);

  useEffect(() => {
    return () => {
      clearDebounceTimer();
      loadRequestSeqRef.current += 1;
      activeRequestRef.current?.abort();
      activeRequestRef.current = null;
      lastRequestedFilterRef.current = null;
    };
  }, [clearDebounceTimer]);

  if (!isOpen) return null;

  const title =
    kind === 'fabric'
      ? 'Brand Fabric Library'
      : kind === 'trim'
        ? 'Brand Trim & Hardware Library'
        : 'Brand Colour Library';

  const handleInsertMaterial = (item: LibraryMaterialRecord, syncMode: LibrarySyncMode) => {
    const { project: next, created } = instantiateMaterialFromLibrary(project, item, syncMode, actorId, now());
    onChange(next);
    onAnnouncement(
      syncMode === 'linked'
        ? `Linked ${created.materialName} (v${item.version}) from brand library.`
        : `Copied ${created.materialName} as a detached local material.`,
    );
    onClose();
  };

  const handleInsertColorway = (item: LibraryColorwayRecord, syncMode: LibrarySyncMode) => {
    const { project: next, created } = instantiateColorwayFromLibrary(project, item, syncMode, now());
    onChange(next);
    onAnnouncement(
      syncMode === 'linked'
        ? `Linked colour ${created.name} (v${item.version}) from brand library.`
        : `Copied colour ${created.name} as a detached local copy.`,
    );
    onClose();
  };

  const openEditMaterial = async (item: LibraryMaterialRecord) => {
    setError(null);
    setStatusMessage(null);
    setIsCreating(false);
    setEditingMaterial(item);
    setMaterialDraft(draftFromMaterialRecord(item));
    try {
      const detail = await techPackApiClient.getLibraryMaterial(item.id);
      setEditingMaterial(detail.material);
      setWhereUsed(detail.material.whereUsed ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load where-used details.');
    }
  };

  const openEditColorway = async (item: LibraryColorwayRecord) => {
    setError(null);
    setStatusMessage(null);
    setIsCreating(false);
    setEditingColorway(item);
    setColorwayDraft(draftFromColorwayRecord(item));
    try {
      const detail = await techPackApiClient.getLibraryColorway(item.id);
      setEditingColorway(detail.colorway);
      setWhereUsed(detail.colorway.whereUsed ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load where-used details.');
    }
  };

  const handleSaveMaterialForm = async () => {
    if (kind === 'colorway') return;
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const spec = buildMaterialSpecFromDraft(materialDraft, kind, actorId, editingMaterial?.spec);
      if (editingMaterial) {
        const { material } = await techPackApiClient.updateLibraryMaterial(editingMaterial.id, spec);
        setEditingMaterial(material);
        setWhereUsed(material.whereUsed ?? []);
        setStatusMessage(
          `Saved ${material.materialCode} (v${material.version}). ${
            material.linkedDraftCount > 0
              ? `Push update below to sync ${material.linkedDraftCount} linked draft style(s).`
              : 'No linked draft styles need updating.'
          }`,
        );
      } else {
        const { material } = await techPackApiClient.createLibraryMaterial(spec);
        setIsCreating(false);
        setStatusMessage(`Added ${material.materialCode} to brand library.`);
      }
      await loadLibrary({ announce: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save library material.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveColorwayForm = async () => {
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      const spec = buildColorwaySpecFromDraft(colorwayDraft, actorId, editingColorway?.spec);
      if (editingColorway) {
        const { colorway } = await techPackApiClient.updateLibraryColorway(editingColorway.id, spec);
        setEditingColorway(colorway);
        setWhereUsed(colorway.whereUsed ?? []);
        setStatusMessage(
          `Saved ${colorway.code} (v${colorway.version}). ${
            colorway.linkedDraftCount > 0
              ? `Push update below to sync ${colorway.linkedDraftCount} linked draft style(s).`
              : 'No linked draft styles need updating.'
          }`,
        );
      } else {
        const { colorway } = await techPackApiClient.createLibraryColorway(spec);
        setIsCreating(false);
        setStatusMessage(`Added ${colorway.code} to brand colour library.`);
      }
      await loadLibrary({ announce: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save library colour.');
    } finally {
      setSaving(false);
    }
  };

  const handlePropagate = async (itemId: string, itemType: 'material' | 'colorway') => {
    setPropagating(true);
    setError(null);
    setStatusMessage(null);
    try {
      const { result } = await techPackApiClient.propagateLibraryItem(itemId, { itemType });
      const skippedCount = result.skippedProjects.length;
      const summary = `Pushed v${result.libraryVersion} to ${result.updatedProjectIds.length} draft style(s)${
        skippedCount > 0 ? ` (${skippedCount} skipped — submitted or detached)` : ''
      }.`;
      setStatusMessage(summary);
      onAnnouncement(summary);
      if (result.updatedProjectIds.includes(project.id)) {
        onReloadProject?.();
      }
      if (itemType === 'material') {
        const [detail] = await Promise.all([
          techPackApiClient.getLibraryMaterial(itemId),
          loadLibrary({ announce: false }),
        ]);
        setEditingMaterial(detail.material);
        setWhereUsed(detail.material.whereUsed ?? []);
      } else {
        const [detail] = await Promise.all([
          techPackApiClient.getLibraryColorway(itemId),
          loadLibrary({ announce: false }),
        ]);
        setEditingColorway(detail.colorway);
        setWhereUsed(detail.colorway.whereUsed ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not push library update.');
    } finally {
      setPropagating(false);
    }
  };

  const handleArchiveMaterial = async (item: LibraryMaterialRecord) => {
    setError(null);
    try {
      await techPackApiClient.archiveLibraryMaterial(item.id, !item.isArchived);
      await loadLibrary({ announce: false });
      setStatusMessage(item.isArchived ? `Restored ${item.materialCode}.` : `Archived ${item.materialCode}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update archive status.');
    }
  };

  const handleArchiveColorway = async (item: LibraryColorwayRecord) => {
    setError(null);
    try {
      await techPackApiClient.archiveLibraryColorway(item.id, !item.isArchived);
      await loadLibrary({ announce: false });
      setStatusMessage(item.isArchived ? `Restored ${item.code}.` : `Archived ${item.code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update archive status.');
    }
  };

  const eligibleDraftEntries = whereUsed.filter((w) => w.isDraftEligible);
  const nonDraftOrDetachedEntries = whereUsed.filter((w) => !w.isDraftEligible);

  return (
    <Sheet
      title={title}
      width="wide"
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {() => (
        <div className="flex flex-col gap-5" data-testid="material-library-drawer">
          <p className="text-label text-muted">
            Reuse approved specs across your brand’s styles. Linked items stay connected so future updates can push to
            draft tech packs without altering submitted snapshots.
          </p>

          <StatusMessage
            message={error ?? statusMessage}
            tone={error ? 'error' : 'info'}
            className={
              error
                ? 'rounded-card border border-danger/40 bg-danger/10 p-3 text-compact text-danger'
                : 'rounded-card border border-accent/30 bg-wash p-3 text-compact text-text'
            }
          />

          <StatusMessage
            visuallyHidden
            tone="info"
            message={isFormOpen ? null : listStatus.message}
            messageKey={listStatus.key}
            testId="library-list-status"
          />

          {/* Create or Edit Form */}
          {isFormOpen ? (
            <div
              className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4"
              data-testid="library-item-editor"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-body font-bold">
                  {editingMaterial
                    ? `Edit ${editingMaterial.materialCode} (v${editingMaterial.version})`
                    : editingColorway
                      ? `Edit ${editingColorway.code} (v${editingColorway.version})`
                      : `New brand library ${kind}`}
                </h3>
                <Button
                  size="small"
                  variant="quiet"
                  onPress={() => {
                    setIsCreating(false);
                    setEditingMaterial(null);
                    setEditingColorway(null);
                    setWhereUsed([]);
                  }}
                >
                  Back to list
                </Button>
              </div>

              {kind === 'colorway' ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextField
                    label="Colour code"
                    value={colorwayDraft.code}
                    onChange={(code) => setColorwayDraft((d) => ({ ...d, code }))}
                  />
                  <TextField
                    label="Colour name"
                    value={colorwayDraft.name}
                    placeholder="e.g. Obsidian Black"
                    onChange={(name) => setColorwayDraft((d) => ({ ...d, name }))}
                  />
                  <PantoneSwatchCombobox
                    label="Pantone / colour reference"
                    value={colorwayDraft.pantoneRef}
                    selectedSystem={colorwayDraft.colorStandardSystem}
                    placeholder="e.g. 19-4006 TCX"
                    isReadOnly={isReadOnly}
                    inputTestId="library-pantone-combobox"
                    onChange={(pantoneRef) =>
                      setColorwayDraft((d) => ({
                        ...d,
                        pantoneRef,
                        colorStandardSystem: inferColorStandardSystem(pantoneRef) ?? d.colorStandardSystem,
                      }))
                    }
                    onSelectSwatch={(swatch) =>
                      setColorwayDraft((d) => ({
                        ...d,
                        pantoneRef: swatch.code,
                        colorStandardSystem: swatch.system,
                        hexPreview: swatch.hex ?? d.hexPreview,
                        name: d.name.trim() ? d.name : swatch.name,
                      }))
                    }
                  />
                  <Select
                    label="Colour standard system"
                    value={colorwayDraft.colorStandardSystem ?? 'auto'}
                    isDisabled={isReadOnly}
                    onChange={(value) => {
                      const chosen = String(value ?? 'auto');
                      setColorwayDraft((d) => ({
                        ...d,
                        colorStandardSystem: chosen === 'auto' ? undefined : (chosen as ColorStandardSystem),
                      }));
                    }}
                  >
                    <SelectItem id="auto">Auto-detect / custom</SelectItem>
                    {Object.entries(COLOR_STANDARD_SYSTEM_LABELS).map(([id, label]) => (
                      <SelectItem key={id} id={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </Select>
                  <div className="flex items-end gap-2">
                    <div className="min-w-0 flex-1">
                      <TextField
                        label="Screen preview hex (optional)"
                        value={colorwayDraft.hexPreview}
                        placeholder="#1E1D1B"
                        isReadOnly={isReadOnly}
                        onChange={(hexPreview) => setColorwayDraft((d) => ({ ...d, hexPreview }))}
                      />
                    </div>
                    <span
                      aria-hidden
                      className="mb-0.5 size-12 shrink-0 rounded-button border border-line bg-wash"
                      style={
                        /^#[0-9A-Fa-f]{6}$/.test(colorwayDraft.hexPreview.trim())
                          ? { backgroundColor: colorwayDraft.hexPreview.trim() }
                          : undefined
                      }
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <p className="flex items-start gap-2 text-compact text-muted">
                      <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                      <span>{PHYSICAL_LAB_DIP_DISCLAIMER}</span>
                    </p>
                  </div>
                  <div className="sm:col-span-2">
                    <TextField
                      label="Notes"
                      value={colorwayDraft.notes}
                      onChange={(notes) => setColorwayDraft((d) => ({ ...d, notes }))}
                    />
                  </div>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <TextField
                    label={kind === 'trim' ? 'Trim code' : 'Material code'}
                    value={materialDraft.materialCode}
                    onChange={(materialCode) => setMaterialDraft((d) => ({ ...d, materialCode }))}
                  />
                  <TextField
                    label={kind === 'trim' ? 'Trim name' : 'Fabric name'}
                    value={materialDraft.materialName}
                    placeholder={
                      kind === 'trim' ? 'e.g. YKK #5 AquaGuard Zipper' : 'e.g. 420 GSM Heavyweight French Terry'
                    }
                    onChange={(materialName) => setMaterialDraft((d) => ({ ...d, materialName }))}
                  />
                  <TextField
                    label="Composition / material"
                    value={materialDraft.composition}
                    placeholder={kind === 'trim' ? 'e.g. Matte black alloy' : 'e.g. 100% Organic Cotton'}
                    onChange={(composition) => setMaterialDraft((d) => ({ ...d, composition }))}
                  />
                  {kind === 'fabric' && (
                    <TextField
                      label="Weight (GSM)"
                      value={materialDraft.weightGsm}
                      inputMode="decimal"
                      placeholder="e.g. 420"
                      onChange={(weightGsm) => setMaterialDraft((d) => ({ ...d, weightGsm }))}
                    />
                  )}
                  <TextField
                    label="Supplier / mill"
                    value={materialDraft.supplierRef}
                    placeholder="e.g. YKK Japan / Mill A"
                    onChange={(supplierRef) => setMaterialDraft((d) => ({ ...d, supplierRef }))}
                  />
                  <TextField
                    label="Supplier code"
                    value={materialDraft.supplierMaterialCode}
                    placeholder="e.g. YKK-5VG-BLK"
                    onChange={(supplierMaterialCode) => setMaterialDraft((d) => ({ ...d, supplierMaterialCode }))}
                  />
                  <TextField
                    label="Finish / treatment"
                    value={materialDraft.finishTreatment}
                    onChange={(finishTreatment) => setMaterialDraft((d) => ({ ...d, finishTreatment }))}
                  />
                  <TextField
                    label="Shrinkage note"
                    value={materialDraft.shrinkageNote}
                    placeholder="e.g. ±3% warp/weft"
                    onChange={(shrinkageNote) => setMaterialDraft((d) => ({ ...d, shrinkageNote }))}
                  />
                  <div className="sm:col-span-2">
                    <TextField
                      label="Notes"
                      value={materialDraft.notes}
                      onChange={(notes) => setMaterialDraft((d) => ({ ...d, notes }))}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  variant="primary"
                  isDisabled={saving}
                  data-testid="btn-save-library-form"
                  onPress={() => {
                    if (kind === 'colorway') void handleSaveColorwayForm();
                    else void handleSaveMaterialForm();
                  }}
                >
                  {saving ? 'Saving…' : editingMaterial || editingColorway ? 'Save new version' : 'Save to library'}
                </Button>
              </div>

              {/* Where-used summary & propagation confirmation */}
              {(editingMaterial || editingColorway) && (
                <div className="flex flex-col gap-3 border-t border-line pt-4" data-testid="library-where-used-panel">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-label font-bold">Where used ({whereUsed.length})</h4>
                      <p className="text-meta text-muted">
                        {eligibleDraftEntries.length} linked draft style(s) eligible for update
                        {nonDraftOrDetachedEntries.length > 0
                          ? ` · ${nonDraftOrDetachedEntries.length} skipped (submitted or detached)`
                          : ''}
                      </p>
                    </div>
                    {eligibleDraftEntries.length > 0 && (
                      <Button
                        size="small"
                        variant="primary"
                        isDisabled={propagating}
                        data-testid="btn-propagate-library-item"
                        onPress={() => {
                          if (editingMaterial) {
                            void handlePropagate(editingMaterial.id, 'material');
                          } else if (editingColorway) {
                            void handlePropagate(editingColorway.id, 'colorway');
                          }
                        }}
                      >
                        <RefreshCw aria-hidden className="size-4" />
                        {propagating
                          ? 'Updating drafts…'
                          : `Push update to ${eligibleDraftEntries.length} draft${
                              eligibleDraftEntries.length === 1 ? '' : 's'
                            }`}
                      </Button>
                    )}
                  </div>

                  {whereUsed.length === 0 ? (
                    <p className="text-compact text-muted">Not linked to any tech packs yet.</p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {whereUsed.map((entry) => (
                        <li
                          key={`${entry.projectId}_${entry.projectItemId}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-button bg-raised px-3 py-2 text-compact"
                        >
                          <div className="flex flex-col">
                            <span className="font-semibold">
                              <span className="font-mono">{entry.styleCode}</span> · {entry.styleName}
                            </span>
                            <span className="text-meta text-muted">
                              Item {entry.projectItemCode || entry.projectItemId} · linked v{entry.linkedVersion}
                            </span>
                          </div>
                          <StatusChip tone={entry.isDraftEligible ? 'done' : 'todo'}>
                            {entry.syncMode === 'detached'
                              ? 'Detached (skipped)'
                              : entry.isDraftEligible
                                ? `Draft (${entry.lifecycleState})`
                                : `${entry.lifecycleState} (protected)`}
                          </StatusChip>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Search & Controls */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[200px] flex-1">
                  <SearchField
                    label={`Search brand ${kind} library`}
                    hideLabel
                    value={search}
                    onChange={setSearch}
                    placeholder={`Search ${kind}s by code, name, or supplier…`}
                    inputTestId="library-search-input"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="small" variant="quiet" onPress={() => setShowArchived((v) => !v)}>
                    {showArchived ? 'Hide archived' : 'Show archived'}
                  </Button>
                  {!isReadOnly && (
                    <Button
                      size="small"
                      variant="primary"
                      data-testid="btn-new-library-item"
                      onPress={() => {
                        setError(null);
                        setStatusMessage(null);
                        if (kind === 'colorway') {
                          setColorwayDraft(emptyColorwayDraft());
                        } else {
                          setMaterialDraft(emptyMaterialDraft(kind));
                        }
                        setIsCreating(true);
                      }}
                    >
                      <Plus aria-hidden className="size-4" />
                      New library {kind}
                    </Button>
                  )}
                </div>
              </div>

              {/* Item List */}
              {loading ? (
                <p className="text-label text-muted">Loading brand library…</p>
              ) : kind === 'colorway' ? (
                colorways.length === 0 ? (
                  <div className="rounded-card bg-surface p-5 text-label text-muted">
                    <p className="font-semibold text-text">No colours in your brand library yet.</p>
                    <p className="mt-1">
                      Create one here or click “Save to library” inside any colour sheet to reuse it across styles.
                    </p>
                  </div>
                ) : (
                  <ul className="flex flex-col gap-3">
                    {colorways.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
                        data-testid={`library-colorway-${item.code}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <span
                              aria-hidden
                              className="mt-0.5 size-8 shrink-0 rounded-chip border border-line bg-wash"
                              style={item.hexPreview ? { backgroundColor: item.hexPreview } : undefined}
                            />
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-meta font-semibold">{item.code}</span>
                                <span className="rounded-chip bg-wash px-2 py-0.5 font-mono text-micro text-muted">
                                  v{item.version}
                                </span>
                                {item.isArchived && (
                                  <span className="rounded-chip bg-wash px-2 py-0.5 text-micro text-muted">
                                    Archived
                                  </span>
                                )}
                              </div>
                              <p className="font-semibold text-body">{item.name}</p>
                              <p className="text-compact text-muted">
                                {item.pantoneOrColorRef || 'No colour reference'} · Used in {item.whereUsedCount}{' '}
                                {item.whereUsedCount === 1 ? 'style' : 'styles'} ({item.linkedDraftCount} draft)
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {!isReadOnly && !item.isArchived && (
                              <>
                                <Button
                                  size="small"
                                  variant="primary"
                                  aria-label={formatLibraryActionLabel('Link to pack', item.code, item.name)}
                                  data-testid={`btn-link-library-${item.code}`}
                                  onPress={() => handleInsertColorway(item, 'linked')}
                                >
                                  <Link2 aria-hidden className="size-4" />
                                  Link to pack
                                </Button>
                                <Button
                                  size="small"
                                  aria-label={formatLibraryActionLabel('Copy detached', item.code, item.name)}
                                  data-testid={`btn-copy-library-${item.code}`}
                                  onPress={() => handleInsertColorway(item, 'detached')}
                                >
                                  <Copy aria-hidden className="size-4" />
                                  Copy detached
                                </Button>
                              </>
                            )}
                          </div>
                          {!isReadOnly && (
                            <div className="flex items-center gap-1">
                              <Button
                                size="small"
                                variant="quiet"
                                aria-label={formatLibraryActionLabel('Edit & sync', item.code, item.name)}
                                onPress={() => void openEditColorway(item)}
                              >
                                <Pencil aria-hidden className="size-4" />
                                Edit &amp; sync
                              </Button>
                              <Button
                                size="small"
                                variant="quiet"
                                aria-label={item.isArchived ? `Restore ${item.code}` : `Archive ${item.code}`}
                                onPress={() => void handleArchiveColorway(item)}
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
                      </li>
                    ))}
                  </ul>
                )
              ) : materials.length === 0 ? (
                <div className="rounded-card bg-surface p-5 text-label text-muted">
                  <p className="font-semibold text-text">
                    No {kind === 'trim' ? 'trims' : 'fabrics'} in your brand library yet.
                  </p>
                  <p className="mt-1">
                    Click “New library {kind}” above or open any {kind} in a tech pack and choose “Save to library”.
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col gap-3">
                  {materials.map((item) => {
                    const kindBadge =
                      item.materialClass === 'trim'
                        ? TRIM_SUBTYPE_LABELS[item.spec.trimSpecs?.subtype ?? 'hardware_other']
                        : GARMENT_LAYER_LABELS[item.spec.garmentLayer ?? 'outer_shell'];
                    const specSummary = [
                      item.spec.compositionSummary.value,
                      item.spec.weightSpec.value !== null
                        ? `${item.spec.weightSpec.value} ${item.spec.weightUnit}`
                        : null,
                      item.spec.supplierRef,
                      item.spec.supplierMaterialCode,
                    ]
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <li
                        key={item.id}
                        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
                        data-testid={`library-material-${item.materialCode}`}
                      >
                        <div className="flex flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-chip bg-wash px-2 py-0.5 text-micro font-semibold text-muted">
                              {kindBadge}
                            </span>
                            <span className="font-mono text-meta text-muted">{item.materialCode}</span>
                            <span className="rounded-chip bg-wash px-2 py-0.5 font-mono text-micro text-muted">
                              v{item.version}
                            </span>
                            {item.isArchived && (
                              <span className="rounded-chip bg-wash px-2 py-0.5 text-micro text-muted">Archived</span>
                            )}
                          </div>
                          <p className="font-semibold text-body">{item.materialName}</p>
                          {specSummary && <p className="text-compact text-muted">{specSummary}</p>}
                          <p className="text-meta text-muted">
                            <BookMarked aria-hidden className="mr-1 inline size-3.5" />
                            Used in {item.whereUsedCount} {item.whereUsedCount === 1 ? 'style' : 'styles'} (
                            {item.linkedDraftCount} draft)
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {!isReadOnly && !item.isArchived && (
                              <>
                                <Button
                                  size="small"
                                  variant="primary"
                                  aria-label={formatLibraryActionLabel(
                                    'Link to pack',
                                    item.materialCode,
                                    item.materialName,
                                  )}
                                  data-testid={`btn-link-library-${item.materialCode}`}
                                  onPress={() => handleInsertMaterial(item, 'linked')}
                                >
                                  <Link2 aria-hidden className="size-4" />
                                  Link to pack
                                </Button>
                                <Button
                                  size="small"
                                  aria-label={formatLibraryActionLabel(
                                    'Copy detached',
                                    item.materialCode,
                                    item.materialName,
                                  )}
                                  data-testid={`btn-copy-library-${item.materialCode}`}
                                  onPress={() => handleInsertMaterial(item, 'detached')}
                                >
                                  <Copy aria-hidden className="size-4" />
                                  Copy detached
                                </Button>
                              </>
                            )}
                          </div>
                          {!isReadOnly && (
                            <div className="flex items-center gap-1">
                              <Button
                                size="small"
                                variant="quiet"
                                aria-label={formatLibraryActionLabel(
                                  'Edit & sync',
                                  item.materialCode,
                                  item.materialName,
                                )}
                                data-testid={`btn-edit-library-${item.materialCode}`}
                                onPress={() => void openEditMaterial(item)}
                              >
                                <Pencil aria-hidden className="size-4" />
                                Edit &amp; sync
                              </Button>
                              <Button
                                size="small"
                                variant="quiet"
                                aria-label={
                                  item.isArchived ? `Restore ${item.materialCode}` : `Archive ${item.materialCode}`
                                }
                                onPress={() => void handleArchiveMaterial(item)}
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
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
