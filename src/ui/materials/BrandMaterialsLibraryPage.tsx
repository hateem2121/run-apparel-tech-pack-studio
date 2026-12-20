import { Archive, ArchiveRestore, ArrowLeft, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Key } from 'react-aria-components';
import { useMediaQuery } from '../../components/useMediaQuery';
import type {
  LibraryColorwayRecord,
  LibraryMaterialRecord,
  LibraryWhereUsedEntry,
} from '../../domain/materialLibrarySchemas';
import { GARMENT_LAYER_LABELS, TRIM_SUBTYPE_LABELS } from '../../domain/schemas';
import { techPackApiClient } from '../../services/apiClient';
import type { ActorIdentity } from '../../services/contracts';
import { Button } from '../components/Button';
import { SearchField } from '../components/SearchField';
import { Tab, TabList, TabPanel, Tabs } from '../components/Tabs';
import {
  type ArchiveTarget,
  LibraryArchiveConfirmDialog,
  LibraryColorwayForm,
  LibraryMaterialForm,
  LibraryWhereUsedPanel,
} from '../editor/materials/LibraryAuthoringForm';
import {
  buildColorwaySpecFromDraft,
  buildMaterialSpecFromDraft,
  type ColorwayFormDraft,
  draftFromColorwayRecord,
  draftFromMaterialRecord,
  emptyColorwayDraft,
  emptyMaterialDraft,
  type MaterialFormDraft,
} from '../editor/materials/libraryAuthoring';

export type BrandMaterialsLibraryPageProps = {
  activeActor: ActorIdentity;
};

type CatalogTab = 'fabric' | 'trim' | 'colorway';

const SEARCH_DEBOUNCE_MS = 275;

function tabNoun(tab: CatalogTab): 'fabric' | 'trim' | 'colour' {
  if (tab === 'trim') return 'trim';
  if (tab === 'colorway') return 'colour';
  return 'fabric';
}

function searchPlaceholderForTab(tab: CatalogTab): string {
  if (tab === 'trim') return 'Search trims by code, name, or supplier…';
  if (tab === 'colorway') return 'Search colours by code, name, or Pantone…';
  return 'Search fabrics by code, name, or supplier…';
}

export function BrandMaterialsLibraryPage({ activeActor }: BrandMaterialsLibraryPageProps) {
  const compact = useMediaQuery('(max-width: 1023px)');

  const [activeTab, setActiveTab] = useState<CatalogTab>('fabric');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [materials, setMaterials] = useState<LibraryMaterialRecord[]>([]);
  const [colorways, setColorways] = useState<LibraryColorwayRecord[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const [isCreating, setIsCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedMaterial, setSelectedMaterial] = useState<LibraryMaterialRecord | null>(null);
  const [selectedColorway, setSelectedColorway] = useState<LibraryColorwayRecord | null>(null);
  const [materialDraft, setMaterialDraft] = useState<MaterialFormDraft>(() => emptyMaterialDraft('fabric'));
  const [colorwayDraft, setColorwayDraft] = useState<ColorwayFormDraft>(() => emptyColorwayDraft());
  const [whereUsed, setWhereUsed] = useState<LibraryWhereUsedEntry[]>([]);

  const [saving, setSaving] = useState(false);
  const [propagating, setPropagating] = useState(false);
  const [pendingArchiveTarget, setPendingArchiveTarget] = useState<ArchiveTarget | null>(null);
  const [archiving, setArchiving] = useState(false);

  const listRequestIdRef = useRef(0);
  const detailRequestIdRef = useRef(0);
  const detailRegionRef = useRef<HTMLElement>(null);

  // Debounce search text without delaying tab/filter switches
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [search]);

  const loadCatalog = useCallback(async (tab: CatalogTab, searchTerm: string, includeArchived: boolean) => {
    const requestId = ++listRequestIdRef.current;
    setLoading(true);
    setErrorBanner(null);
    try {
      if (tab === 'colorway') {
        const res = await techPackApiClient.listLibraryColorways({
          search: searchTerm,
          includeArchived,
        });
        if (requestId !== listRequestIdRef.current) return;
        setColorways(res.colorways);
      } else {
        const res = await techPackApiClient.listLibraryMaterials({
          materialClass: tab,
          search: searchTerm,
          includeArchived,
        });
        if (requestId !== listRequestIdRef.current) return;
        setMaterials(res.materials);
      }
      setHasLoaded(true);
    } catch (err) {
      if (requestId !== listRequestIdRef.current) return;
      setErrorBanner(err instanceof Error ? err.message : 'Could not load brand material library.');
    } finally {
      if (requestId === listRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadCatalog(activeTab, debouncedSearch, showArchived);
  }, [activeTab, debouncedSearch, showArchived, loadCatalog]);

  const loadDetail = useCallback(async (tab: CatalogTab, id: string) => {
    const requestId = ++detailRequestIdRef.current;
    try {
      if (tab === 'colorway') {
        const res = await techPackApiClient.getLibraryColorway(id);
        if (requestId !== detailRequestIdRef.current) return;
        setSelectedColorway(res.colorway);
        setSelectedMaterial(null);
        setColorwayDraft(draftFromColorwayRecord(res.colorway));
        setWhereUsed(res.colorway.whereUsed ?? []);
      } else {
        const res = await techPackApiClient.getLibraryMaterial(id);
        if (requestId !== detailRequestIdRef.current) return;
        setSelectedMaterial(res.material);
        setSelectedColorway(null);
        setMaterialDraft(draftFromMaterialRecord(res.material));
        setWhereUsed(res.material.whereUsed ?? []);
      }
    } catch (err) {
      if (requestId !== detailRequestIdRef.current) return;
      setErrorBanner(err instanceof Error ? err.message : 'Could not load item details.');
    }
  }, []);

  // Auto-select first visible item on desktop when not creating
  useEffect(() => {
    if (compact || isCreating || !hasLoaded) return;
    const ids = activeTab === 'colorway' ? colorways.map((c) => c.id) : materials.map((m) => m.id);
    if (ids.length === 0) {
      if (selectedId !== null) {
        setSelectedId(null);
        setSelectedMaterial(null);
        setSelectedColorway(null);
        setWhereUsed([]);
      }
      return;
    }
    if (!selectedId || !ids.includes(selectedId)) {
      const nextId = ids[0];
      setSelectedId(nextId);
      if (activeTab === 'colorway') {
        const item = colorways.find((c) => c.id === nextId);
        if (item) {
          setSelectedColorway(item);
          setSelectedMaterial(null);
          setColorwayDraft(draftFromColorwayRecord(item));
        }
      } else {
        const item = materials.find((m) => m.id === nextId);
        if (item) {
          setSelectedMaterial(item);
          setSelectedColorway(null);
          setMaterialDraft(draftFromMaterialRecord(item));
        }
      }
      void loadDetail(activeTab, nextId);
    }
  }, [compact, isCreating, hasLoaded, activeTab, materials, colorways, selectedId, loadDetail]);

  const handleTabChange = (key: Key) => {
    const nextTab = key as CatalogTab;
    if (nextTab === activeTab) return;
    listRequestIdRef.current += 1;
    detailRequestIdRef.current += 1;
    setActiveTab(nextTab);
    setHasLoaded(false);
    setIsCreating(false);
    setSelectedId(null);
    setSelectedMaterial(null);
    setSelectedColorway(null);
    setWhereUsed([]);
    setStatusBanner(null);
    setErrorBanner(null);
  };

  const handleSelectMaterial = (item: LibraryMaterialRecord) => {
    setIsCreating(false);
    setStatusBanner(null);
    setErrorBanner(null);
    setSelectedId(item.id);
    setSelectedMaterial(item);
    setSelectedColorway(null);
    setMaterialDraft(draftFromMaterialRecord(item));
    setWhereUsed(item.whereUsed ?? []);
    void loadDetail(activeTab, item.id);
    if (compact) {
      requestAnimationFrame(() => detailRegionRef.current?.focus());
    }
  };

  const handleSelectColorway = (item: LibraryColorwayRecord) => {
    setIsCreating(false);
    setStatusBanner(null);
    setErrorBanner(null);
    setSelectedId(item.id);
    setSelectedColorway(item);
    setSelectedMaterial(null);
    setColorwayDraft(draftFromColorwayRecord(item));
    setWhereUsed(item.whereUsed ?? []);
    void loadDetail('colorway', item.id);
    if (compact) {
      requestAnimationFrame(() => detailRegionRef.current?.focus());
    }
  };

  const handleStartCreate = () => {
    detailRequestIdRef.current += 1;
    setErrorBanner(null);
    setStatusBanner(null);
    setIsCreating(true);
    setSelectedId(null);
    setSelectedMaterial(null);
    setSelectedColorway(null);
    setWhereUsed([]);
    if (activeTab === 'colorway') {
      setColorwayDraft(emptyColorwayDraft());
    } else {
      setMaterialDraft(emptyMaterialDraft(activeTab));
    }
    if (compact) {
      requestAnimationFrame(() => detailRegionRef.current?.focus());
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      if (activeTab === 'colorway') {
        const spec = buildColorwaySpecFromDraft(colorwayDraft, activeActor.userId, selectedColorway?.spec);
        if (!isCreating && selectedColorway) {
          const { colorway } = await techPackApiClient.updateLibraryColorway(selectedColorway.id, spec);
          setSelectedId(colorway.id);
          setSelectedColorway(colorway);
          setColorwayDraft(draftFromColorwayRecord(colorway));
          setWhereUsed(colorway.whereUsed ?? []);
          setStatusBanner(
            `Saved ${colorway.code} (v${colorway.version}). ${
              colorway.linkedDraftCount > 0
                ? `Push update below to sync ${colorway.linkedDraftCount} linked draft style(s).`
                : 'No linked draft styles need updating.'
            }`,
          );
        } else {
          const { colorway } = await techPackApiClient.createLibraryColorway(spec);
          setIsCreating(false);
          setSelectedId(colorway.id);
          setSelectedColorway(colorway);
          setColorwayDraft(draftFromColorwayRecord(colorway));
          setWhereUsed(colorway.whereUsed ?? []);
          setStatusBanner(`Added ${colorway.code} to brand colour library.`);
        }
      } else {
        const spec = buildMaterialSpecFromDraft(materialDraft, activeTab, activeActor.userId, selectedMaterial?.spec);
        if (!isCreating && selectedMaterial) {
          const { material } = await techPackApiClient.updateLibraryMaterial(selectedMaterial.id, spec);
          setSelectedId(material.id);
          setSelectedMaterial(material);
          setMaterialDraft(draftFromMaterialRecord(material));
          setWhereUsed(material.whereUsed ?? []);
          setStatusBanner(
            `Saved ${material.materialCode} (v${material.version}). ${
              material.linkedDraftCount > 0
                ? `Push update below to sync ${material.linkedDraftCount} linked draft style(s).`
                : 'No linked draft styles need updating.'
            }`,
          );
        } else {
          const { material } = await techPackApiClient.createLibraryMaterial(spec);
          setIsCreating(false);
          setSelectedId(material.id);
          setSelectedMaterial(material);
          setMaterialDraft(draftFromMaterialRecord(material));
          setWhereUsed(material.whereUsed ?? []);
          setStatusBanner(`Added ${material.materialCode} to brand library.`);
        }
      }
      await loadCatalog(activeTab, debouncedSearch, showArchived);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not save library item.');
    } finally {
      setSaving(false);
    }
  };

  const handlePropagate = async () => {
    const itemId = activeTab === 'colorway' ? selectedColorway?.id : selectedMaterial?.id;
    const itemType = activeTab === 'colorway' ? 'colorway' : 'material';
    if (!itemId) return;
    setPropagating(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const { result } = await techPackApiClient.propagateLibraryItem(itemId, { itemType });
      const skippedCount = result.skippedProjects.length;
      setStatusBanner(
        `Pushed v${result.libraryVersion} to ${result.updatedProjectIds.length} draft style(s)${
          skippedCount > 0 ? ` (${skippedCount} skipped — submitted or detached)` : ''
        }.`,
      );
      await loadDetail(activeTab, itemId);
      await loadCatalog(activeTab, debouncedSearch, showArchived);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not push library update.');
    } finally {
      setPropagating(false);
    }
  };

  const executeArchive = async (itemType: 'material' | 'colorway', id: string, code: string, archived: boolean) => {
    setArchiving(true);
    setErrorBanner(null);
    try {
      if (itemType === 'material') {
        const res = await techPackApiClient.archiveLibraryMaterial(id, archived);
        if (selectedMaterial?.id === id) {
          setSelectedMaterial(res.material);
        }
      } else {
        const res = await techPackApiClient.archiveLibraryColorway(id, archived);
        if (selectedColorway?.id === id) {
          setSelectedColorway(res.colorway);
        }
      }
      setPendingArchiveTarget(null);
      setStatusBanner(archived ? `Archived ${code}.` : `Restored ${code}.`);
      await loadCatalog(activeTab, debouncedSearch, showArchived);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not update archive status.');
    } finally {
      setArchiving(false);
    }
  };

  const requestArchiveSelected = () => {
    if (activeTab === 'colorway' && selectedColorway) {
      if (selectedColorway.isArchived) {
        void executeArchive('colorway', selectedColorway.id, selectedColorway.code, false);
        return;
      }
      setPendingArchiveTarget({
        id: selectedColorway.id,
        itemType: 'colorway',
        kindLabel: 'colour',
        code: selectedColorway.code,
        name: selectedColorway.name,
        whereUsedCount: selectedColorway.whereUsedCount,
        linkedDraftCount: selectedColorway.linkedDraftCount,
      });
    } else if (activeTab !== 'colorway' && selectedMaterial) {
      if (selectedMaterial.isArchived) {
        void executeArchive('material', selectedMaterial.id, selectedMaterial.materialCode, false);
        return;
      }
      setPendingArchiveTarget({
        id: selectedMaterial.id,
        itemType: 'material',
        kindLabel: selectedMaterial.materialClass === 'trim' ? 'trim' : 'fabric',
        code: selectedMaterial.materialCode,
        name: selectedMaterial.materialName,
        whereUsedCount: selectedMaterial.whereUsedCount,
        linkedDraftCount: selectedMaterial.linkedDraftCount,
      });
    }
  };

  const noun = tabNoun(activeTab);
  const currentListCount = activeTab === 'colorway' ? colorways.length : materials.length;
  const showingDetailOnCompact = compact && (isCreating || selectedId !== null);
  const hasActiveDetail =
    isCreating || (activeTab === 'colorway' ? selectedColorway !== null : selectedMaterial !== null);
  const activeItemIsArchived =
    activeTab === 'colorway' ? Boolean(selectedColorway?.isArchived) : Boolean(selectedMaterial?.isArchived);

  return (
    <>
      <Tabs
        selectedKey={activeTab}
        onSelectionChange={handleTabChange}
        compact={compact}
        className="mx-auto flex w-full max-w-[1360px] flex-col gap-6 font-display text-body text-text"
        data-testid="brand-materials-library-page"
      >
        {/* Header & Filter Card */}
        <section
          className={
            showingDetailOnCompact
              ? 'hidden'
              : 'rounded-panel bg-raised p-6 shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] dark:bg-surface sm:p-7'
          }
        >
          <div>
            <h1 className="text-[1.5rem] leading-tight font-bold tracking-tight text-text">Brand Material Library</h1>
            <p className="mt-1 text-label text-muted">
              Manage approved fabrics, trims, and colours across your brand&apos;s styles.
            </p>
          </div>

          <TabList aria-label="Material categories" compact={compact} className="mt-5">
            <Tab id="fabric" compact={compact} data-testid="materials-tab-fabric">
              Fabrics
            </Tab>
            <Tab id="trim" compact={compact} data-testid="materials-tab-trim">
              Trims &amp; hardware
            </Tab>
            <Tab id="colorway" compact={compact} data-testid="materials-tab-colorway">
              Colours
            </Tab>
          </TabList>

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <SearchField
                label={`Search brand ${noun} library`}
                hideLabel
                value={search}
                onChange={setSearch}
                placeholder={searchPlaceholderForTab(activeTab)}
                inputTestId="materials-page-search-input"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="small"
                variant="secondary"
                data-testid="btn-toggle-archived"
                onPress={() => setShowArchived((v) => !v)}
              >
                {showArchived ? 'Hide archived' : 'Show archived'}
              </Button>
              <Button
                size="small"
                variant="primary"
                data-testid="btn-new-workspace-library-item"
                onPress={handleStartCreate}
              >
                <Plus aria-hidden className="size-4" />
                New library {noun}
              </Button>
            </div>
          </div>
        </section>

        {errorBanner && (
          <div role="alert" className="rounded-card bg-wash px-5 py-4 text-label font-medium text-danger">
            {errorBanner}
          </div>
        )}

        {statusBanner && (
          <div role="status" className="rounded-card bg-wash px-5 py-4 text-label font-medium text-done">
            {statusBanner}
          </div>
        )}

        {/* Master-Detail Split Workspace */}
        {(['fabric', 'trim', 'colorway'] as const).map((tabId) => (
          <TabPanel key={tabId} id={tabId} className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Left Column: Catalog List (5 cols) */}
            <section
              aria-label={`Brand ${noun}s list`}
              className={
                showingDetailOnCompact
                  ? 'hidden'
                  : 'space-y-3.5 lg:col-span-5 lg:max-h-[860px] lg:overflow-y-auto lg:p-1'
              }
            >
              {loading && !hasLoaded ? (
                <div className="rounded-panel bg-raised p-6 text-center text-label text-muted dark:bg-surface">
                  Loading brand library…
                </div>
              ) : currentListCount === 0 ? (
                <div
                  className="rounded-panel bg-raised p-6 text-label text-muted shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] dark:bg-surface"
                  data-testid="materials-empty-state"
                >
                  <p className="font-semibold text-text">
                    No {activeTab === 'trim' ? 'trims' : activeTab === 'colorway' ? 'colours' : 'fabrics'} found.
                  </p>
                  <p className="mt-1">
                    {search.trim()
                      ? 'Try a different search term or toggle archived items.'
                      : `Create your first brand library ${noun} to reuse across styles.`}
                  </p>
                  <div className="mt-4">
                    <Button size="small" variant="primary" onPress={handleStartCreate}>
                      <Plus aria-hidden className="size-4" />
                      New library {noun}
                    </Button>
                  </div>
                </div>
              ) : activeTab === 'colorway' ? (
                colorways.map((item) => {
                  const isSelected = !isCreating && item.id === selectedId;
                  return (
                    <article
                      key={item.id}
                      data-testid={`workspace-library-colorway-${item.code}`}
                      className={`relative rounded-panel p-5 transition-shadow ${
                        isSelected
                          ? 'bg-raised ring-2 ring-accent shadow-[0_1px_3px_rgb(29_31_26/0.06),0_8px_20px_rgb(29_31_26/0.05)] dark:bg-surface'
                          : 'bg-raised shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] hover:ring-1 hover:ring-line dark:bg-surface'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2">
                          <span
                            aria-hidden
                            className="size-5 shrink-0 rounded-chip border border-line bg-wash"
                            style={item.hexPreview ? { backgroundColor: item.hexPreview } : undefined}
                          />
                          {item.isArchived && (
                            <span className="rounded-chip bg-wash px-2 py-0.5 text-micro font-medium text-muted">
                              Archived
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-meta text-muted">{item.code}</span>
                          <span className="rounded-chip bg-wash px-2 py-0.5 font-mono text-micro font-semibold text-muted">
                            v{item.version}
                          </span>
                        </div>
                      </div>
                      <h2 className="mt-2.5 text-base leading-snug font-semibold text-text">
                        <button
                          type="button"
                          onClick={() => handleSelectColorway(item)}
                          aria-controls="selected-library-item-details"
                          aria-pressed={isSelected}
                          className="cursor-pointer text-left outline-hidden after:absolute after:inset-0 after:rounded-panel focus-visible:after:outline-3 focus-visible:after:outline-solid focus-visible:after:outline-focus"
                        >
                          {item.name}
                        </button>
                      </h2>
                      <p className="mt-1 text-compact text-muted">{item.pantoneOrColorRef || 'No colour reference'}</p>
                      <p className={`mt-3 text-meta font-medium ${isSelected ? 'text-accent' : 'text-muted'}`}>
                        Used in {item.whereUsedCount} {item.whereUsedCount === 1 ? 'style' : 'styles'} (
                        {item.linkedDraftCount} draft)
                      </p>
                    </article>
                  );
                })
              ) : (
                materials.map((item) => {
                  const isSelected = !isCreating && item.id === selectedId;
                  const badgeLabel =
                    item.materialClass === 'trim'
                      ? TRIM_SUBTYPE_LABELS[item.spec.trimSpecs?.subtype ?? 'hardware_other']
                      : GARMENT_LAYER_LABELS[item.spec.garmentLayer ?? 'outer_shell'];
                  const specSummary = [
                    item.spec.compositionSummary.value,
                    item.spec.weightSpec.value !== null
                      ? `${item.spec.weightSpec.value} ${item.spec.weightUnit}`
                      : null,
                    item.spec.supplierRef,
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <article
                      key={item.id}
                      data-testid={`workspace-library-material-${item.materialCode}`}
                      className={`relative rounded-panel p-5 transition-shadow ${
                        isSelected
                          ? 'bg-raised ring-2 ring-accent shadow-[0_1px_3px_rgb(29_31_26/0.06),0_8px_20px_rgb(29_31_26/0.05)] dark:bg-surface'
                          : 'bg-raised shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] hover:ring-1 hover:ring-line dark:bg-surface'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-chip px-2.5 py-0.5 text-micro font-medium ${
                              isSelected ? 'bg-accent/15 text-accent' : 'bg-wash text-muted'
                            }`}
                          >
                            {badgeLabel}
                          </span>
                          {item.isArchived && (
                            <span className="rounded-chip bg-wash px-2 py-0.5 text-micro font-medium text-muted">
                              Archived
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-meta text-muted">{item.materialCode}</span>
                          <span className="rounded-chip bg-wash px-2 py-0.5 font-mono text-micro font-semibold text-muted">
                            v{item.version}
                          </span>
                        </div>
                      </div>
                      <h2 className="mt-2.5 text-base leading-snug font-semibold text-text">
                        <button
                          type="button"
                          onClick={() => handleSelectMaterial(item)}
                          aria-controls="selected-library-item-details"
                          aria-pressed={isSelected}
                          className="cursor-pointer text-left outline-hidden after:absolute after:inset-0 after:rounded-panel focus-visible:after:outline-3 focus-visible:after:outline-solid focus-visible:after:outline-focus"
                        >
                          {item.materialName}
                        </button>
                      </h2>
                      {specSummary && <p className="mt-1 text-compact text-muted">{specSummary}</p>}
                      <p className={`mt-3 text-meta font-medium ${isSelected ? 'text-accent' : 'text-muted'}`}>
                        Used in {item.whereUsedCount} {item.whereUsedCount === 1 ? 'style' : 'styles'} (
                        {item.linkedDraftCount} draft)
                      </p>
                    </article>
                  );
                })
              )}
            </section>

            {/* Right Column: Detail Editor & Where-Used Propagation Pane (7 cols) */}
            <section
              id="selected-library-item-details"
              ref={detailRegionRef}
              aria-label="Selected library item editor"
              tabIndex={-1}
              className={
                compact && !showingDetailOnCompact ? 'hidden' : 'min-w-0 space-y-4 outline-hidden lg:col-span-7'
              }
            >
              {compact && showingDetailOnCompact && (
                <Button
                  variant="secondary"
                  size="small"
                  onPress={() => {
                    setIsCreating(false);
                    setSelectedId(null);
                  }}
                >
                  <ArrowLeft aria-hidden className="size-4" />
                  Back to list
                </Button>
              )}

              {!hasActiveDetail ? (
                <div className="rounded-panel bg-raised p-8 text-center text-label text-muted shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] dark:bg-surface">
                  Select a {noun} from the list to edit or create a new brand library {noun}.
                </div>
              ) : (
                <div
                  className="flex flex-col gap-6 rounded-panel bg-raised p-6 shadow-[0_1px_3px_rgb(29_31_26/0.04),0_6px_18px_rgb(29_31_26/0.03)] dark:bg-surface sm:p-7"
                  data-testid="workspace-library-detail-pane"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-subhead font-bold text-text">
                      {isCreating
                        ? `New brand library ${noun}`
                        : activeTab === 'colorway' && selectedColorway
                          ? `Edit ${selectedColorway.code} (v${selectedColorway.version})`
                          : selectedMaterial
                            ? `Edit ${selectedMaterial.materialCode} (v${selectedMaterial.version})`
                            : `Edit library ${noun}`}
                    </h2>
                    {!isCreating && (
                      <Button
                        size="small"
                        variant="secondary"
                        data-testid="btn-detail-archive-toggle"
                        onPress={requestArchiveSelected}
                      >
                        {activeItemIsArchived ? (
                          <>
                            <ArchiveRestore aria-hidden className="size-4" />
                            Restore
                          </>
                        ) : (
                          <>
                            <Archive aria-hidden className="size-4" />
                            Archive
                          </>
                        )}
                      </Button>
                    )}
                  </div>

                  {activeTab === 'colorway' ? (
                    <LibraryColorwayForm draft={colorwayDraft} onChange={setColorwayDraft} />
                  ) : (
                    <LibraryMaterialForm kind={activeTab} draft={materialDraft} onChange={setMaterialDraft} />
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      variant="primary"
                      isDisabled={saving}
                      data-testid="btn-save-workspace-library-form"
                      onPress={() => void handleSave()}
                    >
                      {saving ? 'Saving…' : isCreating ? 'Save to library' : 'Save new version'}
                    </Button>
                    {isCreating && (
                      <Button
                        variant="quiet"
                        onPress={() => {
                          setIsCreating(false);
                        }}
                      >
                        Cancel
                      </Button>
                    )}
                  </div>

                  {!isCreating && (
                    <LibraryWhereUsedPanel
                      whereUsed={whereUsed}
                      propagating={propagating}
                      onPropagate={() => void handlePropagate()}
                    />
                  )}
                </div>
              )}
            </section>
          </TabPanel>
        ))}
      </Tabs>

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
