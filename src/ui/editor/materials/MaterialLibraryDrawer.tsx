import { Archive, ArchiveRestore, BookMarked, Copy, Link2, Pencil } from 'lucide-react';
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
import { StatusMessage } from '../../components/StatusMessage';
import { getPrimarySwatchAssetId, resolveSwatchAssetUrl } from '../../materials/SwatchUploader';
import {
  formatLibraryActionLabel,
  formatLibraryListStatus,
  LibraryCardTitle,
  LibraryDrawerShell,
} from '../library/LibraryDrawerShell';
import { LibrarySearchToolbar } from '../library/LibrarySearchToolbar';
import { LibraryWhereUsedPanel } from '../library/LibraryWhereUsedPanel';
import { useLibraryListLoader } from '../library/useLibraryListLoader';
import { useLibraryPropagation } from '../library/useLibraryPropagation';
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

type MaterialLibraryFetchResult =
  { kind: 'colorway'; items: LibraryColorwayRecord[] } | { kind: 'fabric' | 'trim'; items: LibraryMaterialRecord[] };

type MaterialLibraryItemTarget =
  { itemType: 'material'; item: LibraryMaterialRecord } | { itemType: 'colorway'; item: LibraryColorwayRecord };

type MaterialLibraryItemActionsProps = {
  code: string;
  name: string;
  isArchived: boolean;
  isReadOnly: boolean;
  editTestId?: string;
  editFocusKey: string;
  onLink: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onToggleArchive: () => void;
};

function formatSavedLibraryStatus(code: string, version: number, linkedDraftCount: number): string {
  return `Saved ${code} (v${version}). ${
    linkedDraftCount > 0
      ? `Push update below to sync ${linkedDraftCount} linked draft style(s).`
      : 'No linked draft styles need updating.'
  }`;
}

function MaterialLibraryItemActions({
  code,
  name,
  isArchived,
  isReadOnly,
  editTestId,
  editFocusKey,
  onLink,
  onCopy,
  onEdit,
  onToggleArchive,
}: MaterialLibraryItemActionsProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {!isReadOnly && !isArchived && (
          <>
            <Button
              size="small"
              variant="primary"
              aria-label={formatLibraryActionLabel('Link to pack', code, name)}
              data-testid={`btn-link-library-${code}`}
              onPress={onLink}
            >
              <Link2 aria-hidden className="size-4" />
              Link to pack
            </Button>
            <Button
              size="small"
              aria-label={formatLibraryActionLabel('Copy detached', code, name)}
              data-testid={`btn-copy-library-${code}`}
              onPress={onCopy}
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
            aria-label={formatLibraryActionLabel('Edit & sync', code, name)}
            data-testid={editTestId}
            data-library-focus-key={editFocusKey}
            onPress={onEdit}
          >
            <Pencil aria-hidden className="size-4" />
            Edit &amp; sync
          </Button>
          <Button
            size="small"
            variant="quiet"
            aria-label={formatLibraryActionLabel(isArchived ? 'Restore' : 'Archive', code, name)}
            onPress={onToggleArchive}
          >
            {isArchived ? (
              <ArchiveRestore aria-hidden className="size-4" />
            ) : (
              <Archive aria-hidden className="size-4" />
            )}
          </Button>
        </div>
      )}
    </div>
  );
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
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [materials, setMaterials] = useState<LibraryMaterialRecord[]>([]);
  const [colorways, setColorways] = useState<LibraryColorwayRecord[]>([]);

  // Create / Edit state
  const [isCreating, setIsCreating] = useState(false);
  const [editingMaterial, setEditingMaterial] = useState<LibraryMaterialRecord | null>(null);
  const [editingColorway, setEditingColorway] = useState<LibraryColorwayRecord | null>(null);
  const [returnFocusKey, setReturnFocusKey] = useState<string | null>(null);
  const [materialDraft, setMaterialDraft] = useState<MaterialFormDraft>(() =>
    emptyMaterialDraft(kind === 'trim' ? 'trim' : 'fabric'),
  );
  const [colorwayDraft, setColorwayDraft] = useState<ColorwayFormDraft>(() => emptyColorwayDraft());
  const [whereUsed, setWhereUsed] = useState<LibraryWhereUsedEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<ArchiveTarget | null>(null);
  const [archiving, setArchiving] = useState(false);

  const isFormOpen = isCreating || editingMaterial !== null || editingColorway !== null;
  const lastRequestedFilterRef = useRef<MaterialLibraryListFilter | null>(null);

  const fetchItems = useCallback(
    async (signal: AbortSignal): Promise<MaterialLibraryFetchResult> => {
      lastRequestedFilterRef.current = { kind, search, showArchived };
      if (kind === 'colorway') {
        const res = await techPackApiClient.listLibraryColorways(
          {
            search,
            includeArchived: showArchived,
          },
          signal,
        );
        return { kind: 'colorway', items: res.colorways };
      }
      const res = await techPackApiClient.listLibraryMaterials(
        {
          materialClass: kind,
          search,
          includeArchived: showArchived,
        },
        signal,
      );
      return { kind, items: res.materials };
    },
    [kind, search, showArchived],
  );

  const { loading, listStatus, loadLibrary, scheduleLoad, cancelPendingLoad } =
    useLibraryListLoader<MaterialLibraryFetchResult>({
      isFormOpen,
      loadingMessage: 'Loading brand library…',
      errorFallbackMessage: 'Could not load brand library.',
      fetchItems,
      onLoaded: (res) => {
        if (res.kind === 'colorway') {
          setColorways(res.items);
        } else {
          setMaterials(res.items);
        }
      },
      formatSettledStatus: (res) => formatLibraryListStatus(res.kind, res.items.length, search),
      onError: setError,
    });

  const refreshItemDetail = useCallback(async (itemId: string, itemType: 'material' | 'colorway') => {
    if (itemType === 'material') {
      const detail = await techPackApiClient.getLibraryMaterial(itemId);
      setEditingMaterial(detail.material);
      setMaterialDraft(draftFromMaterialRecord(detail.material));
      setWhereUsed(detail.material.whereUsed ?? []);
    } else {
      const detail = await techPackApiClient.getLibraryColorway(itemId);
      setEditingColorway(detail.colorway);
      setColorwayDraft(draftFromColorwayRecord(detail.colorway));
      setWhereUsed(detail.colorway.whereUsed ?? []);
    }
  }, []);

  const reloadListSilently = useCallback(() => loadLibrary({ announce: false }), [loadLibrary]);

  const { propagating, propagate: handlePropagate } = useLibraryPropagation<'material' | 'colorway'>({
    projectId: project.id,
    onReloadProject,
    onAnnouncement,
    onStatusMessage: setStatusMessage,
    onError: setError,
    refreshItemDetail,
    reloadList: reloadListSilently,
  });

  const lastKindRef = useRef(kind);
  useEffect(() => {
    if (!isOpen) return;
    lastKindRef.current = kind;
    setIsCreating(false);
    setEditingMaterial(null);
    setEditingColorway(null);
    setReturnFocusKey(null);
    setWhereUsed([]);
    setStatusMessage(null);
  }, [isOpen, kind]);

  useEffect(() => {
    if (!isOpen) {
      lastRequestedFilterRef.current = null;
      setArchiveTarget(null);
      cancelPendingLoad();
      return;
    }

    const prevFilter = lastRequestedFilterRef.current;
    const nextFilter: MaterialLibraryListFilter = { kind, search, showArchived };
    if (isTypingMaterialSearchOnly(prevFilter, nextFilter)) {
      scheduleLoad(MATERIAL_LIBRARY_SEARCH_DEBOUNCE_MS);
      return;
    }

    const isOpeningOrKindSwitch = prevFilter === null || prevFilter.kind !== kind;
    void loadLibrary({ forceAnnounce: isOpeningOrKindSwitch });
  }, [isOpen, kind, search, showArchived, loadLibrary, scheduleLoad, cancelPendingLoad]);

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

  const openEditItem = async (target: MaterialLibraryItemTarget) => {
    setError(null);
    setStatusMessage(null);
    setIsCreating(false);
    setReturnFocusKey(target.item.id);
    if (target.itemType === 'material') {
      setEditingColorway(null);
      setEditingMaterial(target.item);
      setMaterialDraft(draftFromMaterialRecord(target.item));
    } else {
      setEditingMaterial(null);
      setEditingColorway(target.item);
      setColorwayDraft(draftFromColorwayRecord(target.item));
    }
    try {
      await refreshItemDetail(target.item.id, target.itemType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load where-used details.');
    }
  };

  const handleSaveForm = async () => {
    setSaving(true);
    setError(null);
    setStatusMessage(null);
    try {
      if (kind === 'colorway') {
        const spec = buildColorwaySpecFromDraft(colorwayDraft, actorId, editingColorway?.spec);
        if (editingColorway) {
          const { colorway } = await techPackApiClient.updateLibraryColorway(editingColorway.id, spec);
          setEditingColorway(colorway);
          setColorwayDraft(draftFromColorwayRecord(colorway));
          setWhereUsed(colorway.whereUsed ?? []);
          setStatusMessage(formatSavedLibraryStatus(colorway.code, colorway.version, colorway.linkedDraftCount));
        } else {
          const { colorway } = await techPackApiClient.createLibraryColorway(spec);
          setIsCreating(false);
          setStatusMessage(`Added ${colorway.code} to brand colour library.`);
        }
      } else {
        const spec = buildMaterialSpecFromDraft(materialDraft, kind, actorId, editingMaterial?.spec);
        if (editingMaterial) {
          const { material } = await techPackApiClient.updateLibraryMaterial(editingMaterial.id, spec);
          setEditingMaterial(material);
          setMaterialDraft(draftFromMaterialRecord(material));
          setWhereUsed(material.whereUsed ?? []);
          setStatusMessage(
            formatSavedLibraryStatus(material.materialCode, material.version, material.linkedDraftCount),
          );
        } else {
          const { material } = await techPackApiClient.createLibraryMaterial(spec);
          setIsCreating(false);
          setStatusMessage(`Added ${material.materialCode} to brand library.`);
        }
      }
      await loadLibrary({ announce: false });
    } catch (err) {
      const fallback = kind === 'colorway' ? 'Could not save library colour.' : 'Could not save library material.';
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveItem = async (target: MaterialLibraryItemTarget) => {
    if (!target.item.isArchived) {
      if (target.itemType === 'material') {
        setArchiveTarget({
          id: target.item.id,
          itemType: 'material',
          kindLabel: target.item.materialClass === 'trim' ? 'trim' : 'fabric',
          code: target.item.materialCode,
          name: target.item.materialName,
          whereUsedCount: target.item.whereUsedCount,
          linkedDraftCount: target.item.linkedDraftCount,
        });
      } else {
        setArchiveTarget({
          id: target.item.id,
          itemType: 'colorway',
          kindLabel: 'colour',
          code: target.item.code,
          name: target.item.name,
          whereUsedCount: target.item.whereUsedCount,
          linkedDraftCount: target.item.linkedDraftCount,
        });
      }
      return;
    }

    setError(null);
    try {
      const code = target.itemType === 'material' ? target.item.materialCode : target.item.code;
      if (target.itemType === 'material') {
        await techPackApiClient.archiveLibraryMaterial(target.item.id, false);
      } else {
        await techPackApiClient.archiveLibraryColorway(target.item.id, false);
      }
      await loadLibrary({ announce: false });
      setStatusMessage(`Restored ${code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update archive status.');
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    setArchiving(true);
    setError(null);
    try {
      if (archiveTarget.itemType === 'material') {
        await techPackApiClient.archiveLibraryMaterial(archiveTarget.id, true);
      } else {
        await techPackApiClient.archiveLibraryColorway(archiveTarget.id, true);
      }
      const code = archiveTarget.code;
      setArchiveTarget(null);
      await loadLibrary({ announce: false });
      setStatusMessage(`Archived ${code}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive library item.');
    } finally {
      setArchiving(false);
    }
  };

  const editorTitle = editingMaterial
    ? `Edit ${editingMaterial.materialCode} (v${editingMaterial.version})`
    : editingColorway
      ? `Edit ${editingColorway.code} (v${editingColorway.version})`
      : `New brand library ${kind}`;

  return (
    <>
      <LibraryDrawerShell
        title={title}
        description="Reuse approved specs across your brand’s styles. Linked items stay connected so future updates can push to draft tech packs without altering submitted snapshots."
        isOpen={isOpen}
        onClose={onClose}
        drawerTestId="material-library-drawer"
        editorTestId="library-item-editor"
        listStatusTestId="library-list-status"
        listStatus={listStatus}
        isFormOpen={isFormOpen}
        editorTitle={editorTitle}
        returnFocusKey={returnFocusKey}
        resetKey={kind}
        onBackToList={() => {
          setIsCreating(false);
          setEditingMaterial(null);
          setEditingColorway(null);
          setWhereUsed([]);
        }}
        banners={
          <StatusMessage
            message={error ?? statusMessage}
            tone={error ? 'error' : 'info'}
            className={
              error
                ? 'rounded-card border border-danger/40 bg-danger/10 p-3 text-compact text-danger'
                : 'rounded-card border border-accent/30 bg-wash p-3 text-compact text-text'
            }
          />
        }
        editorContent={
          <>
            {kind === 'colorway' ? (
              <LibraryColorwayForm
                draft={colorwayDraft}
                isReadOnly={isReadOnly}
                compactSwatch
                onChange={setColorwayDraft}
              />
            ) : (
              <LibraryMaterialForm
                kind={kind}
                draft={materialDraft}
                isReadOnly={isReadOnly}
                compactSwatch
                onChange={setMaterialDraft}
              />
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="primary"
                isDisabled={saving}
                data-testid="btn-save-library-form"
                onPress={() => void handleSaveForm()}
              >
                {saving ? 'Saving…' : editingMaterial || editingColorway ? 'Save new version' : 'Save to library'}
              </Button>
            </div>

            {/* Where-used summary & propagation confirmation */}
            {(editingMaterial || editingColorway) && (
              <LibraryWhereUsedPanel
                whereUsed={whereUsed}
                propagating={propagating}
                itemLabelPrefix="Item"
                panelTestId="library-where-used-panel"
                propagateButtonTestId="btn-propagate-library-item"
                onPropagate={() => {
                  if (editingMaterial) {
                    void handlePropagate(editingMaterial.id, 'material');
                  } else if (editingColorway) {
                    void handlePropagate(editingColorway.id, 'colorway');
                  }
                }}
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
              searchLabel={`Search brand ${kind} library`}
              searchPlaceholder={`Search ${kind}s by code, name, or supplier…`}
              searchInputTestId="library-search-input"
              showArchived={showArchived}
              onToggleShowArchived={() => setShowArchived((v) => !v)}
              isReadOnly={isReadOnly}
              createButtonLabel={`New library ${kind}`}
              createButtonTestId="btn-new-library-item"
              createButtonFocusKey="new"
              onCreate={() => {
                setError(null);
                setStatusMessage(null);
                setReturnFocusKey('new');
                if (kind === 'colorway') {
                  setColorwayDraft(emptyColorwayDraft());
                } else {
                  setMaterialDraft(emptyMaterialDraft(kind));
                }
                setIsCreating(true);
              }}
            />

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
                  {colorways.map((item) => {
                    const cwSwatchId = getPrimarySwatchAssetId(item.spec.supportingAssetIds);
                    return (
                      <li
                        key={item.id}
                        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
                        data-testid={`library-colorway-${item.code}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3">
                            {cwSwatchId ? (
                              <img
                                src={resolveSwatchAssetUrl(cwSwatchId)}
                                alt={`${item.name} swatch`}
                                className="mt-0.5 size-12 shrink-0 rounded-chip border border-line object-cover"
                              />
                            ) : (
                              <span
                                aria-hidden
                                className="mt-0.5 size-10 shrink-0 rounded-chip border border-line bg-wash"
                                style={item.hexPreview ? { backgroundColor: item.hexPreview } : undefined}
                              />
                            )}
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
                              <LibraryCardTitle className="font-semibold text-body">{item.name}</LibraryCardTitle>
                              <p className="text-compact text-muted">
                                {item.pantoneOrColorRef || 'No colour reference'} · Used in {item.whereUsedCount}{' '}
                                {item.whereUsedCount === 1 ? 'style' : 'styles'} ({item.linkedDraftCount} draft)
                              </p>
                            </div>
                          </div>
                        </div>

                        <MaterialLibraryItemActions
                          code={item.code}
                          name={item.name}
                          isArchived={item.isArchived}
                          isReadOnly={isReadOnly}
                          editFocusKey={item.id}
                          onLink={() => handleInsertColorway(item, 'linked')}
                          onCopy={() => handleInsertColorway(item, 'detached')}
                          onEdit={() => void openEditItem({ itemType: 'colorway', item })}
                          onToggleArchive={() => void handleArchiveItem({ itemType: 'colorway', item })}
                        />
                      </li>
                    );
                  })}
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
                  const swatchId = getPrimarySwatchAssetId(item.spec.supportingAssetIds);
                  const sourcingSummary = [
                    item.spec.defaultUnitCost !== undefined
                      ? `${item.spec.currency ?? 'USD'} ${item.spec.defaultUnitCost.toFixed(2)}`
                      : null,
                    item.spec.moq ? `MOQ ${item.spec.moq}` : null,
                    item.spec.leadTimeDays !== undefined ? `${item.spec.leadTimeDays}d lead` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <li
                      key={item.id}
                      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"
                      data-testid={`library-material-${item.materialCode}`}
                    >
                      <div className="flex items-start gap-3">
                        {swatchId && (
                          <img
                            src={resolveSwatchAssetUrl(swatchId)}
                            alt={`${item.materialName} swatch`}
                            className="size-16 shrink-0 rounded-button border border-line object-cover"
                          />
                        )}
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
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
                          <LibraryCardTitle className="font-semibold text-body">{item.materialName}</LibraryCardTitle>
                          {specSummary && <p className="text-compact text-muted">{specSummary}</p>}
                          {sourcingSummary && <p className="font-mono text-micro text-muted">{sourcingSummary}</p>}
                          <p className="text-meta text-muted">
                            <BookMarked aria-hidden className="mr-1 inline size-3.5" />
                            Used in {item.whereUsedCount} {item.whereUsedCount === 1 ? 'style' : 'styles'} (
                            {item.linkedDraftCount} draft)
                          </p>
                        </div>
                      </div>

                      <MaterialLibraryItemActions
                        code={item.materialCode}
                        name={item.materialName}
                        isArchived={item.isArchived}
                        isReadOnly={isReadOnly}
                        editTestId={`btn-edit-library-${item.materialCode}`}
                        editFocusKey={item.id}
                        onLink={() => handleInsertMaterial(item, 'linked')}
                        onCopy={() => handleInsertMaterial(item, 'detached')}
                        onEdit={() => void openEditItem({ itemType: 'material', item })}
                        onToggleArchive={() => void handleArchiveItem({ itemType: 'material', item })}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        }
      />
      <LibraryArchiveConfirmDialog
        target={archiveTarget}
        isPending={archiving}
        onConfirm={() => void handleConfirmArchive()}
        onCancel={() => setArchiveTarget(null)}
      />
    </>
  );
}
