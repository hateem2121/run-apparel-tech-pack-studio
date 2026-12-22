import {
  Archive,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  Rows3,
  Share,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Disclosure, type Key, ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { useMediaQuery } from '../../components/useMediaQuery';
import { canCreatePack, canMutatePack } from '../../services/actorCapabilities';
import { techPackApiClient } from '../../services/apiClient';
import { downloadBlob } from '../../services/browserDownload';
import type { ActorIdentity, ProjectListEntry, ProjectListFilter } from '../../services/contracts';
import { loadWorkspacePreferences, saveWorkspacePreferences } from '../../services/workspacePreferences';
import { GarmentPicture } from '../art/garments';
import { Button } from '../components/Button';
import { CheckboxRow } from '../components/CheckboxRow';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { Menu, MenuItem } from '../components/Menu';
import { SearchField } from '../components/SearchField';
import { Select, SelectItem } from '../components/Select';
import { SkeletonCardGrid, SkeletonTableRows } from '../components/Skeleton';
import { TextField } from '../components/TextField';
import { HOME } from '../copy/terms';
import { HomeFilters, type StatusChoice } from './HomeFilters';
import { filterIsSet, isFirstVisit as firstVisit } from './HomeTitle';
import { type PackActions, PackCard } from './PackCard';
import { PackTable } from './PackTable';

const MAX_BATCH_STYLES = 25;

export type ProjectsHomeProps = {
  projects: ProjectListEntry[];
  isLoading: boolean;
  error: string | null;
  filter: ProjectListFilter;
  onFilterChange(next: ProjectListFilter): void;
  onOpenProject(projectId: string, openChanges?: boolean): void;
  /** Present for everyone allowed to start a pack (not factory accounts). */
  onNewPack?: () => void;
  onImportPack?: () => void;
  onOpenRenameModal(project: ProjectListEntry): void;
  onDuplicateProject(projectId: string): Promise<void>;
  onArchiveProject(projectId: string): Promise<void>;
  onRestoreProject(projectId: string): Promise<void>;
  onDeleteDraftProject?(projectId: string): Promise<void>;
  onToggleFavorite(project: ProjectListEntry): Promise<void>;
  onExportBackup(projectId: string): Promise<void>;
  onImportBackupFile(rawJson: string): Promise<void>;
  activeActor: ActorIdentity;
  availableFixtures: Array<ActorIdentity & { key: string }>;
  activeFixtureKey: string;
  onSwitchFixture(key: string): void;
  onRetryLoad(): void;
};

const CLEARED: ProjectListFilter = {
  searchQuery: '',
  categoryId: 'all',
  lifecycleState: 'all_active',
  folder: 'all',
  onlyFavorites: false,
  sortBy: 'updated_desc',
};

/**
 * The Projects home (Plan 2, Task 6): what to do next for each pack, in plain
 * words. Search is always there; the rest waits under "Filter and sort". It
 * renders inside App's HomeFrame, under HomeTitle, which holds "New tech pack":
 * the home owns that button (Hateem, 4 Dec 2026), so App hides the header's copy here.
 */
export function ProjectsHome(props: ProjectsHomeProps) {
  const { projects, isLoading, error, filter, onFilterChange, activeActor, onNewPack, onImportPack } = props;
  const phone = useMediaQuery('(max-width: 639px)');
  const shortViewport = useMediaQuery('(max-height: 480px)');
  // The table is a desktop choice: below 1024px it would scroll sideways inside itself, and its switch did not fit the row (gate 2).
  const tableFits = useMediaQuery('(min-width: 1024px)');
  const [savedView, setSavedView] = useState(() => loadWorkspacePreferences().dashboardViewMode);
  const view = tableFits ? savedView : 'cards';
  const [status, setStatus] = useState<StatusChoice>(filter.lifecycleState ?? 'all_active');
  const [pendingArchive, setPendingArchive] = useState<ProjectListEntry | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ProjectListEntry | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [lineSheetDialogOpen, setLineSheetDialogOpen] = useState(false);
  const [lineSheetLayout, setLineSheetLayout] = useState<'grid' | 'list'>('grid');
  const [lineSheetTitle, setLineSheetTitle] = useState('');
  const [batchZipDialogOpen, setBatchZipDialogOpen] = useState(false);
  const [batchZipIncludePdfs, setBatchZipIncludePdfs] = useState(true);
  const [batchZipTitle, setBatchZipTitle] = useState('');
  const [batchExporting, setBatchExporting] = useState<'line-sheet' | 'summary-xlsx' | 'batch-zip' | null>(null);
  const [batchFeedback, setBatchFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [page, setPage] = useState(1);
  const fileInput = useRef<HTMLInputElement>(null);
  const countLine = useRef<HTMLParagraphElement>(null);

  // Prune any selected IDs that are no longer in the loaded projects list
  useEffect(() => {
    const validIds = new Set(projects.map((p) => p.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [projects]);

  const toggleSelectEntry = (entry: ProjectListEntry) => {
    setBatchFeedback(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(entry.id)) next.delete(entry.id);
      else next.add(entry.id);
      return next;
    });
  };

  const toggleSelectAllVisible = (entries: ProjectListEntry[]) => {
    setBatchFeedback(null);
    setSelectedIds((prev) => {
      const allSelected = entries.length > 0 && entries.every((e) => prev.has(e.id));
      const next = new Set(prev);
      if (allSelected) {
        for (const e of entries) next.delete(e.id);
      } else {
        for (const e of entries) next.add(e.id);
      }
      return next;
    });
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    setBatchFeedback(null);
  };

  const orderedSelectedIds = useMemo(
    () => projects.filter((p) => selectedIds.has(p.id)).map((p) => p.id),
    [projects, selectedIds],
  );
  const overBatchLimit = orderedSelectedIds.length > MAX_BATCH_STYLES;
  const defaultCollectionTitle = filter.folder && filter.folder !== 'all' ? filter.folder : 'Seasonal Collection';

  const handleDownloadLineSheetPdf = async () => {
    if (batchExporting || orderedSelectedIds.length === 0 || overBatchLimit) return;
    setBatchExporting('line-sheet');
    setBatchFeedback(null);
    try {
      const result = await techPackApiClient.downloadBatchLineSheetPdf({
        projectIds: orderedSelectedIds,
        layout: lineSheetLayout,
        title: lineSheetTitle.trim() || defaultCollectionTitle,
      });
      downloadBlob(result.blob, result.fileName);
      setLineSheetDialogOpen(false);
      setBatchFeedback({ tone: 'ok', text: `Downloaded ${result.fileName}.` });
    } catch (err) {
      setBatchFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not generate the line sheet PDF.',
      });
    } finally {
      setBatchExporting(null);
    }
  };

  const handleDownloadCollectionExcel = async () => {
    if (batchExporting || orderedSelectedIds.length === 0 || overBatchLimit) return;
    setBatchExporting('summary-xlsx');
    setBatchFeedback(null);
    try {
      const result = await techPackApiClient.downloadBatchCollectionExcel({
        projectIds: orderedSelectedIds,
        title: defaultCollectionTitle,
      });
      downloadBlob(result.blob, result.fileName);
      setBatchFeedback({ tone: 'ok', text: `Downloaded ${result.fileName}.` });
    } catch (err) {
      setBatchFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not generate the collection Excel summary.',
      });
    } finally {
      setBatchExporting(null);
    }
  };

  const handleDownloadBatchZip = async () => {
    if (batchExporting || orderedSelectedIds.length === 0 || overBatchLimit) return;
    setBatchExporting('batch-zip');
    setBatchFeedback(null);
    try {
      const result = await techPackApiClient.downloadBatchExportZip({
        projectIds: orderedSelectedIds,
        includeFactoryPdfs: batchZipIncludePdfs,
        title: batchZipTitle.trim() || defaultCollectionTitle,
      });
      downloadBlob(result.blob, result.fileName);
      setBatchZipDialogOpen(false);
      setBatchFeedback({ tone: 'ok', text: `Downloaded ${result.fileName}.` });
    } catch (err) {
      setBatchFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Could not prepare the batch ZIP export.',
      });
    } finally {
      setBatchExporting(null);
    }
  };

  // Status filters other than "Changes requested" live in the server filter.
  useEffect(() => {
    setStatus((current) => (current === 'changes_requested' ? current : (filter.lifecycleState ?? 'all_active')));
  }, [filter.lifecycleState]);

  const shown = useMemo(() => {
    let list =
      status === 'changes_requested'
        ? projects.filter(
            (entry) => entry.latestSubmission?.state === 'revision_requested' && entry.lifecycleState !== 'archived',
          )
        : projects;
    if (filter.categoryId && filter.categoryId !== 'all') {
      list = list.filter((entry) => entry.style.categoryId === filter.categoryId);
    }
    return list;
  }, [projects, status, filter.categoryId]);
  const pageSize = phone ? 12 : 30;
  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = shown.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const hasActiveFilters = filterIsSet(filter) || status !== 'all_active';
  const isFirstVisit = firstVisit(projects, isLoading, error, filter) && status === 'all_active';
  const folders = Array.from(
    new Set([
      'General Development',
      ...projects.map((entry) => entry.organization.folder),
      ...(filter.folder && filter.folder !== 'all' ? [filter.folder] : []),
    ]),
  );

  const changeFilter = (next: ProjectListFilter) => {
    setPage(1);
    onFilterChange(next);
  };
  const changeStatus = (next: StatusChoice) => {
    setStatus(next);
    changeFilter({ ...filter, lifecycleState: next === 'changes_requested' ? 'all_active' : next });
  };
  const clearAll = () => {
    setStatus('all_active');
    changeFilter(CLEARED);
  };
  const chooseView = (keys: Set<Key>) => {
    const next = [...keys][0] === 'table' ? 'table' : 'cards';
    setSavedView(next);
    saveWorkspacePreferences({ ...loadWorkspacePreferences(), dashboardViewMode: next });
  };
  const goToPage = (next: number) => {
    setPage(next);
    requestAnimationFrame(() => countLine.current?.focus());
  };
  const restoreBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    await props.onImportBackupFile(await file.text());
    event.target.value = '';
  };

  const canChange = (entry: ProjectListEntry) => canMutatePack(activeActor, entry);
  const canRestoreBackup = canCreatePack(activeActor);
  const actions: PackActions = {
    onOpen: (entry) =>
      props.onOpenProject(entry.id, entry.latestSubmission?.state === 'revision_requested' && canChange(entry)),
    onRename: (entry) => props.onOpenRenameModal(entry),
    onDuplicate: (entry) => void props.onDuplicateProject(entry.id),
    onDownload: (entry) => void props.onExportBackup(entry.id),
    onArchive: (entry) => setPendingArchive(entry),
    onRestore: (entry) => void props.onRestoreProject(entry.id),
    onDelete: props.onDeleteDraftProject ? (entry) => setPendingDelete(entry) : undefined,
    onToggleFavourite: (entry) => void props.onToggleFavorite(entry),
  };

  const openLineSheetDialog = () => {
    setLineSheetTitle((prev) => prev || defaultCollectionTitle);
    setLineSheetDialogOpen(true);
  };
  const openBatchZipDialog = () => {
    setBatchZipTitle((prev) => prev || defaultCollectionTitle);
    setBatchZipDialogOpen(true);
  };
  const exportTriggerLabel =
    batchExporting === 'line-sheet'
      ? 'Building PDF…'
      : batchExporting === 'summary-xlsx'
        ? 'Preparing…'
        : batchExporting === 'batch-zip'
          ? 'Packaging ZIP…'
          : 'Export';

  const countText = `${shown.length} ${shown.length === 1 ? 'tech pack' : 'tech packs'}`;

  return (
    <>
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-4 rounded-card bg-wash px-5 py-4">
          <p>
            <span className="font-semibold text-danger">Your tech packs did not load.</span> {error}
          </p>
          <Button onPress={props.onRetryLoad}>Try again</Button>
        </div>
      )}

      {isFirstVisit ? (
        onNewPack ? (
          <EmptyState
            testId="home-empty"
            picture={<GarmentPicture categoryId="hoodies_sweatshirts" decorative className="size-28" />}
            pictureLabel="A hoodie drawn in thin lines"
            message={HOME.emptyMessage}
            actionLabel={HOME.emptyAction}
            onAction={onNewPack}
            secondaryActionLabel={onImportPack ? HOME.importPack : undefined}
            onSecondaryAction={onImportPack}
          >
            <ol className="flex list-inside list-decimal flex-col gap-1 text-left text-muted">
              {HOME.emptySteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </EmptyState>
        ) : (
          <p data-testid="home-empty" className="rounded-panel bg-surface px-6 py-12 text-center">
            {HOME.nothingShared}
          </p>
        )
      ) : (
        <Disclosure className="flex flex-col data-expanded:gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1 basis-64">
              <SearchField
                label="Search your tech packs"
                hideLabel
                placeholder="Search by name or code"
                value={filter.searchQuery ?? ''}
                onChange={(searchQuery) => changeFilter({ ...filter, searchQuery })}
              />
            </div>
            <Button slot="trigger">
              <SlidersHorizontal aria-hidden className="size-5" />
              Filter and sort{hasActiveFilters ? ' (on)' : ''}
            </Button>
            {tableFits && (
              <ToggleButtonGroup
                aria-label="Show packs as"
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[view]}
                onSelectionChange={chooseView}
                className="flex gap-1 rounded-button bg-wash p-1"
              >
                {(['cards', 'table'] as const).map((id) => (
                  <ToggleButton
                    key={id}
                    id={id}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-button px-3 text-label text-muted outline-hidden data-hovered:text-text data-selected:bg-raised data-selected:font-semibold data-selected:text-text data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
                  >
                    {id === 'cards' ? (
                      <LayoutGrid aria-hidden className="size-4" />
                    ) : (
                      <Rows3 aria-hidden className="size-4" />
                    )}
                    {id === 'cards' ? 'Cards' : 'Table'}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            )}
            {(onImportPack || canRestoreBackup) && (
              <>
                <Menu
                  label="More for your tech packs"
                  onAction={(key) => {
                    if (key === 'import-pack') onImportPack?.();
                    if (key === 'restore-backup') fileInput.current?.click();
                  }}
                  trigger={<Button variant="quiet">More</Button>}
                >
                  {onImportPack && <MenuItem id="import-pack">{HOME.importPack}</MenuItem>}
                  {canRestoreBackup && <MenuItem id="restore-backup">Restore a backup</MenuItem>}
                </Menu>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".json,.runpack.json"
                  hidden
                  onChange={restoreBackup}
                  aria-label="Backup file"
                />
              </>
            )}
          </div>
          <HomeFilters
            filter={filter}
            status={status}
            folders={folders}
            onStatusChange={changeStatus}
            onFilterChange={changeFilter}
            onClear={clearAll}
            hasActiveFilters={hasActiveFilters}
          />
        </Disclosure>
      )}

      {!isFirstVisit && (
        <>
          <p ref={countLine} tabIndex={-1} aria-live="polite" className="text-label text-muted outline-hidden">
            {isLoading
              ? 'Loading your tech packs…'
              : pageCount > 1
                ? `${countText} · page ${currentPage} of ${pageCount}`
                : countText}
          </p>

          {orderedSelectedIds.length > 0 && (
            <section
              aria-label="Bulk export actions"
              data-testid="bulk-export-bar"
              className={`${shortViewport ? '' : 'sticky top-2 z-20 '}rounded-card border border-line-control bg-raised shadow-sm ${
                phone
                  ? 'flex flex-col gap-1.5 px-3 py-2'
                  : 'flex flex-wrap items-center justify-between gap-3 px-4 py-3'
              }`}
            >
              {phone ? (
                <>
                  <div className="flex flex-nowrap items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center">
                      <span
                        className="truncate whitespace-nowrap text-label font-semibold text-text"
                        data-testid="bulk-selected-count"
                      >
                        {orderedSelectedIds.length} {orderedSelectedIds.length === 1 ? 'style' : 'styles'} selected
                      </span>
                      <Button
                        size="small"
                        variant="quiet"
                        aria-label="Clear selection"
                        className="min-h-11 min-w-11 shrink-0 px-0"
                        onPress={clearSelection}
                        data-testid="btn-clear-selection"
                      >
                        <X aria-hidden className="size-4" />
                      </Button>
                    </div>
                    <Menu
                      label="Bulk export actions"
                      onAction={(key) => {
                        if (key === 'line-sheet') openLineSheetDialog();
                        if (key === 'summary-xlsx') void handleDownloadCollectionExcel();
                        if (key === 'batch-zip') openBatchZipDialog();
                      }}
                      trigger={
                        <Button
                          size="small"
                          variant="primary"
                          isDisabled={batchExporting !== null || overBatchLimit}
                          className="shrink-0 gap-1.5 px-2.5"
                          data-testid="btn-bulk-export-menu"
                        >
                          <Share aria-hidden className="size-4 shrink-0" />
                          <span>{exportTriggerLabel}</span>
                          <ChevronDown aria-hidden className="size-4 shrink-0" />
                        </Button>
                      }
                    >
                      <MenuItem id="line-sheet" textValue="Line sheet PDF">
                        <FileText aria-hidden className="size-4 shrink-0" />
                        Line sheet PDF
                      </MenuItem>
                      <MenuItem id="summary-xlsx" textValue="Collection Excel">
                        <FileSpreadsheet aria-hidden className="size-4 shrink-0" />
                        Collection Excel
                      </MenuItem>
                      <MenuItem id="batch-zip" textValue="Batch ZIP export">
                        <Archive aria-hidden className="size-4 shrink-0" />
                        Batch ZIP export
                      </MenuItem>
                    </Menu>
                  </div>
                  {overBatchLimit && (
                    <span role="alert" className="text-compact font-semibold text-danger">
                      Select up to {MAX_BATCH_STYLES} styles per batch export.
                    </span>
                  )}
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-label font-semibold text-text" data-testid="bulk-selected-count">
                      {orderedSelectedIds.length} {orderedSelectedIds.length === 1 ? 'style' : 'styles'} selected
                    </span>
                    {overBatchLimit && (
                      <span role="alert" className="text-compact font-semibold text-danger">
                        Select up to {MAX_BATCH_STYLES} styles per batch export.
                      </span>
                    )}
                    <Button size="small" variant="quiet" onPress={clearSelection} data-testid="btn-clear-selection">
                      <X aria-hidden className="size-4" />
                      Clear
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="small"
                      isDisabled={batchExporting !== null || overBatchLimit}
                      data-testid="btn-open-line-sheet"
                      onPress={openLineSheetDialog}
                    >
                      <FileText aria-hidden className="size-4" />
                      {batchExporting === 'line-sheet' ? 'Building PDF…' : 'Line sheet PDF'}
                    </Button>
                    <Button
                      size="small"
                      isDisabled={batchExporting !== null || overBatchLimit}
                      data-testid="btn-export-collection-excel"
                      onPress={() => void handleDownloadCollectionExcel()}
                    >
                      <FileSpreadsheet aria-hidden className="size-4" />
                      {batchExporting === 'summary-xlsx' ? 'Preparing…' : 'Collection Excel'}
                    </Button>
                    <Button
                      size="small"
                      variant="primary"
                      isDisabled={batchExporting !== null || overBatchLimit}
                      data-testid="btn-open-batch-zip"
                      onPress={openBatchZipDialog}
                    >
                      <Archive aria-hidden className="size-4" />
                      {batchExporting === 'batch-zip' ? 'Packaging ZIP…' : 'Batch ZIP export'}
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}

          {batchFeedback && (
            <div
              role={batchFeedback.tone === 'err' ? 'alert' : 'status'}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-card px-4 py-3 text-label ${
                batchFeedback.tone === 'err' ? 'bg-wash text-danger font-semibold' : 'bg-wash text-text'
              }`}
            >
              <span>{batchFeedback.text}</span>
              <Button size="small" variant="quiet" onPress={() => setBatchFeedback(null)}>
                Dismiss
              </Button>
            </div>
          )}

          {!isLoading && shown.length === 0 && (
            <div className="flex flex-col items-start gap-4 rounded-panel bg-surface px-6 py-10">
              <p className="font-semibold">{HOME.noMatches}</p>
              {hasActiveFilters && <Button onPress={clearAll}>Clear filters</Button>}
            </div>
          )}

          {isLoading ? (
            <div aria-busy="true">{view === 'table' ? <SkeletonTableRows /> : <SkeletonCardGrid />}</div>
          ) : (
            visible.length > 0 &&
            (view === 'table' ? (
              <PackTable
                entries={visible}
                canChange={canChange}
                actions={actions}
                selectedIds={selectedIds}
                onToggleSelect={toggleSelectEntry}
                onToggleSelectAllVisible={toggleSelectAllVisible}
              />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {visible.map((entry) => (
                  <PackCard
                    key={entry.id}
                    entry={entry}
                    canChange={canChange(entry)}
                    actions={actions}
                    isSelected={selectedIds.has(entry.id)}
                    onToggleSelect={toggleSelectEntry}
                  />
                ))}
              </div>
            ))
          )}

          {pageCount > 1 && (
            <nav aria-label="Pages of tech packs" className="flex items-center justify-between gap-3">
              <Button isDisabled={currentPage === 1 || isLoading} onPress={() => goToPage(currentPage - 1)}>
                Previous page
              </Button>
              <Button isDisabled={currentPage === pageCount || isLoading} onPress={() => goToPage(currentPage + 1)}>
                Next page
              </Button>
            </nav>
          )}
        </>
      )}

      {props.availableFixtures.length > 0 && (
        <section aria-label="Sample accounts" className="flex flex-col gap-3 rounded-card bg-wash p-5">
          <p className="font-mono text-meta text-muted">[ Development only ]</p>
          <div className="max-w-sm">
            <Select
              label="Sample account"
              value={props.activeFixtureKey}
              onChange={(key) => key && props.onSwitchFixture(String(key))}
            >
              {props.availableFixtures.map((fixture) => (
                <SelectItem key={fixture.key} id={fixture.key}>
                  {fixture.displayName}
                </SelectItem>
              ))}
            </Select>
          </div>
        </section>
      )}

      <Dialog
        title="Download visual line sheet PDF"
        isOpen={lineSheetDialogOpen}
        onOpenChange={(open) => {
          if (!batchExporting) setLineSheetDialogOpen(open);
        }}
      >
        {(close) => (
          <>
            <p className="text-label text-muted">
              Generates one formatted PDF for {orderedSelectedIds.length}{' '}
              {orderedSelectedIds.length === 1 ? 'selected style' : 'selected styles'} with thumbnails, colourways, size
              ranges, main fabrics, and status.
            </p>
            <TextField
              label="Line sheet title"
              value={lineSheetTitle}
              onChange={setLineSheetTitle}
              placeholder="e.g. AW26 Outerwear Line Sheet"
              inputTestId="input-line-sheet-title"
            />
            <div className="flex flex-col gap-2">
              <span className="text-body font-semibold text-text">Layout</span>
              <ToggleButtonGroup
                aria-label="Line sheet layout"
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={[lineSheetLayout]}
                onSelectionChange={(keys) => {
                  const chosen = [...keys][0];
                  setLineSheetLayout(chosen === 'list' ? 'list' : 'grid');
                }}
                className="grid grid-cols-2 gap-2"
              >
                <ToggleButton
                  id="grid"
                  data-testid="layout-option-grid"
                  className="flex min-h-11 cursor-pointer flex-col items-start gap-0.5 rounded-card border border-line-control bg-surface p-3 text-left outline-hidden data-selected:border-text data-selected:bg-wash data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
                >
                  <span className="text-label font-semibold text-text">Compact grid</span>
                  <span className="text-meta text-muted">6 styles per page (2 × 3)</span>
                </ToggleButton>
                <ToggleButton
                  id="list"
                  data-testid="layout-option-list"
                  className="flex min-h-11 cursor-pointer flex-col items-start gap-0.5 rounded-card border border-line-control bg-surface p-3 text-left outline-hidden data-selected:border-text data-selected:bg-wash data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
                >
                  <span className="text-label font-semibold text-text">Detailed list</span>
                  <span className="text-meta text-muted">4 styles per page with specs</span>
                </ToggleButton>
              </ToggleButtonGroup>
            </div>
            <div className="flex flex-wrap justify-end gap-3 pt-2">
              <Button isDisabled={batchExporting !== null} onPress={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isDisabled={batchExporting !== null || overBatchLimit}
                data-testid="btn-confirm-line-sheet"
                onPress={() => void handleDownloadLineSheetPdf()}
              >
                {batchExporting === 'line-sheet' ? 'Building PDF…' : 'Download PDF'}
              </Button>
            </div>
          </>
        )}
      </Dialog>

      <Dialog
        title="Batch export ZIP archive"
        isOpen={batchZipDialogOpen}
        onOpenChange={(open) => {
          if (!batchExporting) setBatchZipDialogOpen(open);
        }}
      >
        {(close) => (
          <>
            <p className="text-label text-muted">
              Packages {orderedSelectedIds.length}{' '}
              {orderedSelectedIds.length === 1 ? 'selected style' : 'selected styles'} into a single ZIP archive with a
              top-level Collection Summary workbook and one subfolder per style.
            </p>
            <TextField
              label="Archive title"
              value={batchZipTitle}
              onChange={setBatchZipTitle}
              placeholder="e.g. AW26 Factory Handoff"
              inputTestId="input-batch-zip-title"
            />
            <CheckboxRow
              label="Include factory tech pack PDFs"
              description="Adds a formatted factory PDF alongside the 7-sheet Excel workbook in each style folder."
              isSelected={batchZipIncludePdfs}
              onChange={setBatchZipIncludePdfs}
              inputTestId="checkbox-batch-include-pdfs"
            />
            <div className="flex flex-wrap justify-end gap-3 pt-2">
              <Button isDisabled={batchExporting !== null} onPress={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isDisabled={batchExporting !== null || overBatchLimit}
                data-testid="btn-confirm-batch-zip"
                onPress={() => void handleDownloadBatchZip()}
              >
                {batchExporting === 'batch-zip' ? 'Packaging ZIP…' : 'Download ZIP'}
              </Button>
            </div>
          </>
        )}
      </Dialog>

      <Dialog
        title={pendingArchive ? `Archive ${pendingArchive.style.styleName}?` : 'Archive this pack?'}
        isOpen={pendingArchive !== null}
        isDismissable={!isArchiving}
        isKeyboardDismissDisabled={isArchiving}
        onOpenChange={(open) => {
          if (!open && !isArchiving) setPendingArchive(null);
        }}
      >
        {(close) => (
          <>
            <p>It leaves your list. Nothing is deleted. To bring it back, open Filter and sort and pick Archived.</p>
            <div className="flex flex-wrap justify-end gap-3">
              <Button isDisabled={isArchiving} onPress={close}>
                Keep it
              </Button>
              <Button
                variant="primary"
                isDisabled={isArchiving}
                onPress={async () => {
                  const target = pendingArchive;
                  if (!target || isArchiving) return;
                  setIsArchiving(true);
                  try {
                    await props.onArchiveProject(target.id);
                  } finally {
                    setIsArchiving(false);
                    setPendingArchive(null);
                  }
                }}
              >
                {isArchiving ? 'Archiving…' : 'Archive'}
              </Button>
            </div>
          </>
        )}
      </Dialog>

      <Dialog
        title={pendingDelete ? `Delete ${pendingDelete.style.styleName} permanently?` : 'Delete draft pack?'}
        isOpen={pendingDelete !== null}
        isDismissable={!isDeleting}
        isKeyboardDismissDisabled={isDeleting}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setPendingDelete(null);
        }}
      >
        {(close) => (
          <>
            <p>This permanently deletes this unsubmitted draft and its uploaded files. This cannot be undone.</p>
            <div className="flex flex-wrap justify-end gap-3">
              <Button isDisabled={isDeleting} onPress={close}>
                Keep draft
              </Button>
              <Button
                variant="primary"
                isDisabled={isDeleting}
                onPress={async () => {
                  const target = pendingDelete;
                  if (!target || !props.onDeleteDraftProject || isDeleting) return;
                  setIsDeleting(true);
                  try {
                    await props.onDeleteDraftProject(target.id);
                  } finally {
                    setIsDeleting(false);
                    setPendingDelete(null);
                  }
                }}
              >
                {isDeleting ? 'Deleting…' : 'Delete permanently'}
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
