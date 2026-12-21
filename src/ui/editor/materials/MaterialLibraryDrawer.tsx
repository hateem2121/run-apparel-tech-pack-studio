import { Archive, ArchiveRestore, BookMarked, Copy, Link2, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  LibraryColorwayRecord,
  LibraryMaterialRecord,
  LibraryWhereUsedEntry,
} from '../../../domain/materialLibrarySchemas';
import { instantiateColorwayFromLibrary, instantiateMaterialFromLibrary } from '../../../domain/materialLibrarySync';
import {
  GARMENT_LAYER_LABELS,
  type LibrarySyncMode,
  type TechPackProject,
  TRIM_SUBTYPE_LABELS,
} from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { SearchField } from '../../components/SearchField';
import { Sheet } from '../../components/Sheet';
import { StatusChip } from '../../components/StatusChip';
import { StatusMessage } from '../../components/StatusMessage';
import {
  type ArchiveTarget,
  LibraryArchiveConfirmDialog,
  LibraryColorwayForm,
  LibraryMaterialForm,
} from './LibraryAuthoringForm';
import {
  buildColorwaySpecFromDraft,
  buildMaterialSpecFromDraft,
  type ColorwayFormDraft,
  draftFromColorwayRecord,
  draftFromMaterialRecord,
  emptyColorwayDraft,
  emptyMaterialDraft,
  type MaterialFormDraft,
} from './libraryAuthoring';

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

const SEARCH_DEBOUNCE_MS = 275;
const now = () => new Date().toISOString();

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
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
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
  const [pendingArchiveTarget, setPendingArchiveTarget] = useState<ArchiveTarget | null>(null);
  const [archiving, setArchiving] = useState(false);

  const isFormOpen = isCreating || editingMaterial !== null || editingColorway !== null;
  const isFormOpenRef = useRef(isFormOpen);
  isFormOpenRef.current = isFormOpen;
  const loadRequestSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [search]);

  const loadLibrary = useCallback(
    async (searchTerm: string, options?: { announce?: boolean }) => {
      const shouldAnnounce = (options?.announce ?? true) && !isFormOpenRef.current;
      const seq = ++loadRequestSeqRef.current;
      setLoading(true);
      setError(null);
      if (shouldAnnounce) {
        setListStatus((prev) => ({ message: 'Loading brand library…', key: prev.key + 1 }));
      }
      try {
        if (kind === 'colorway') {
          const res = await techPackApiClient.listLibraryColorways({
            search: searchTerm,
            includeArchived: showArchived,
          });
          if (seq !== loadRequestSeqRef.current) return;
          setColorways(res.colorways);
          setHasLoaded(true);
          if (shouldAnnounce && !isFormOpenRef.current) {
            setListStatus((prev) => ({
              message: formatLibraryListStatus(kind, res.colorways.length, searchTerm),
              key: prev.key + 1,
            }));
          }
        } else {
          const res = await techPackApiClient.listLibraryMaterials({
            materialClass: kind,
            search: searchTerm,
            includeArchived: showArchived,
          });
          if (seq !== loadRequestSeqRef.current) return;
          setMaterials(res.materials);
          setHasLoaded(true);
          if (shouldAnnounce && !isFormOpenRef.current) {
            setListStatus((prev) => ({
              message: formatLibraryListStatus(kind, res.materials.length, searchTerm),
              key: prev.key + 1,
            }));
          }
        }
      } catch (err) {
        if (seq !== loadRequestSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Could not load brand library.');
        setListStatus((prev) => ({ message: null, key: prev.key }));
      } finally {
        if (seq === loadRequestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [kind, showArchived],
  );

  // Reset editor/view state when drawer opens or switches kind
  useEffect(() => {
    if (!isOpen) {
      loadRequestSeqRef.current += 1;
      setHasLoaded(false);
      setPendingArchiveTarget(null);
      setListStatus((prev) => ({ message: null, key: prev.key }));
      return;
    }
    setIsCreating(false);
    setEditingMaterial(null);
    setEditingColorway(null);
    setMaterialDraft(emptyMaterialDraft(kind === 'trim' ? 'trim' : 'fabric'));
    setWhereUsed([]);
    setStatusMessage(null);
    setError(null);
    setHasLoaded(false);
    setPendingArchiveTarget(null);
    isFormOpenRef.current = false;
  }, [isOpen, kind]);

  // Fetch when open, kind/showArchived changes, or debouncedSearch settles
  useEffect(() => {
    if (!isOpen) return;
    void loadLibrary(debouncedSearch);
  }, [isOpen, debouncedSearch, loadLibrary]);

  if (!isOpen) return null;

  const title =
    kind === 'fabric'
      ? 'Brand Fabric Library'
      : kind === 'trim'
        ? 'Brand Trim & Hardware Library'
        : 'Brand Colour Library';

  const searchPlaceholder =
    kind === 'colorway' ? 'Search colours by code, name, or Pantone…' : `Search ${kind}s by code, name, or supplier…`;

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
      setMaterialDraft(draftFromMaterialRecord(detail.material));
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
      setColorwayDraft(draftFromColorwayRecord(detail.colorway));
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
      await loadLibrary(debouncedSearch, { announce: false });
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
      await loadLibrary(debouncedSearch, { announce: false });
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
        const detail = await techPackApiClient.getLibraryMaterial(itemId);
        setEditingMaterial(detail.material);
        setWhereUsed(detail.material.whereUsed ?? []);
      } else {
        const detail = await techPackApiClient.getLibraryColorway(itemId);
        setEditingColorway(detail.colorway);
        setWhereUsed(detail.colorway.whereUsed ?? []);
      }
      await loadLibrary(debouncedSearch, { announce: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not push library update.');
    } finally {
      setPropagating(false);
    }
  };

  const executeArchive = async (itemType: 'material' | 'colorway', id: string, code: string, archived: boolean) => {
    setArchiving(true);
    setError(null);
    try {
      if (itemType === 'material') {
        await techPackApiClient.archiveLibraryMaterial(id, archived);
      } else {
        await techPackApiClient.archiveLibraryColorway(id, archived);
      }
      setPendingArchiveTarget(null);
      await loadLibrary(debouncedSearch, { announce: false });
      setStatusMessage(archived ? `Archived ${code}.` : `Restored ${code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update archive status.');
    } finally {
      setArchiving(false);
    }
  };

  const handleArchiveMaterial = (item: LibraryMaterialRecord) => {
    if (item.isArchived) {
      void executeArchive('material', item.id, item.materialCode, false);
      return;
    }
    setPendingArchiveTarget({
      id: item.id,
      itemType: 'material',
      kindLabel: item.materialClass === 'trim' ? 'trim' : 'fabric',
      code: item.materialCode,
      name: item.materialName,
      whereUsedCount: item.whereUsedCount,
      linkedDraftCount: item.linkedDraftCount,
    });
  };

  const handleArchiveColorway = (item: LibraryColorwayRecord) => {
    if (item.isArchived) {
      void executeArchive('colorway', item.id, item.code, false);
      return;
    }
    setPendingArchiveTarget({
      id: item.id,
      itemType: 'colorway',
      kindLabel: 'colour',
      code: item.code,
      name: item.name,
      whereUsedCount: item.whereUsedCount,
      linkedDraftCount: item.linkedDraftCount,
    });
  };

  const eligibleDraftEntries = whereUsed.filter((w) => w.isDraftEligible);
  const nonDraftOrDetachedEntries = whereUsed.filter((w) => !w.isDraftEligible);

  return (
    <>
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
                        : `New brand library ${kind === 'colorway' ? 'colour' : kind}`}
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
                  <LibraryColorwayForm draft={colorwayDraft} onChange={setColorwayDraft} />
                ) : (
                  <LibraryMaterialForm kind={kind} draft={materialDraft} onChange={setMaterialDraft} />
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
                            className="flex flex-wrap items-center justify-between gap-2 rounded-button bg-wash px-3 py-2 text-compact"
                          >
                            <div className="flex flex-col">
                              <span className="font-semibold text-text">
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
                {/* Search on its own full-width row so placeholder text never clips */}
                <div className="flex flex-col gap-3">
                  <div className="w-full">
                    <SearchField
                      label={`Search brand ${kind === 'colorway' ? 'colour' : kind} library`}
                      hideLabel
                      value={search}
                      onChange={setSearch}
                      placeholder={searchPlaceholder}
                      inputTestId="library-search-input"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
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
                        New library {kind === 'colorway' ? 'colour' : kind}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Item List */}
                {loading && !hasLoaded ? (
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
                                  onPress={() => handleArchiveColorway(item)}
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
                                  onPress={() => handleArchiveMaterial(item)}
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

      <LibraryArchiveConfirmDialog
        target={pendingArchiveTarget}
        isPending={archiving}
        onCancel={() => setPendingArchiveTarget(null)}
        onConfirm={() => {
          if (!pendingArchiveTarget) return;
          void executeArchive(pendingArchiveTarget.itemType, pendingArchiveTarget.id, pendingArchiveTarget.code, true);
        }}
      />
    </>
  );
}
