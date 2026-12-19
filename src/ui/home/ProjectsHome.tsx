import { LayoutGrid, Rows3, SlidersHorizontal } from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Disclosure, type Key, ToggleButton, ToggleButtonGroup } from 'react-aria-components';
import { useMediaQuery } from '../../components/useMediaQuery';
import type { ActorIdentity, ProjectListEntry, ProjectListFilter } from '../../services/contracts';
import { draftRecoveryService } from '../../services/draftRecoveryService';
import { GarmentPicture } from '../art/garments';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { Menu, MenuItem } from '../components/Menu';
import { SearchField } from '../components/SearchField';
import { Select, SelectItem } from '../components/Select';
import { SkeletonCardGrid, SkeletonTableRows } from '../components/Skeleton';
import { HOME } from '../copy/terms';
import { HomeFilters, type StatusChoice } from './HomeFilters';
import { filterIsSet, isFirstVisit as firstVisit } from './HomeTitle';
import { type PackActions, PackCard } from './PackCard';
import { PackTable } from './PackTable';

export type ProjectsHomeProps = {
  projects: ProjectListEntry[];
  isLoading: boolean;
  error: string | null;
  filter: ProjectListFilter;
  onFilterChange(next: ProjectListFilter): void;
  onOpenProject(projectId: string, openChanges?: boolean): void;
  /** Present for everyone allowed to start a pack (not factory accounts). */
  onNewPack?: () => void;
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
  const { projects, isLoading, error, filter, onFilterChange, activeActor, onNewPack } = props;
  const phone = useMediaQuery('(max-width: 639px)');
  // The table is a desktop choice: below 1024px it would scroll sideways inside itself, and its switch did not fit the row (gate 2).
  const tableFits = useMediaQuery('(min-width: 1024px)');
  const [savedView, setSavedView] = useState(() => draftRecoveryService.loadWorkspacePreferences().dashboardViewMode);
  const view = tableFits ? savedView : 'cards';
  const [status, setStatus] = useState<StatusChoice>(filter.lifecycleState ?? 'all_active');
  const [pendingArchive, setPendingArchive] = useState<ProjectListEntry | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ProjectListEntry | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [page, setPage] = useState(1);
  const fileInput = useRef<HTMLInputElement>(null);
  const countLine = useRef<HTMLParagraphElement>(null);

  // Status filters other than "Changes requested" live in the server filter.
  useEffect(() => {
    setStatus((prev) => (prev === 'changes_requested' ? prev : (filter.lifecycleState ?? 'all_active')));
  }, [filter.lifecycleState]);

  const shown = useMemo(
    () =>
      status === 'changes_requested'
        ? projects.filter(
            (entry) => entry.latestSubmission?.state === 'revision_requested' && entry.lifecycleState !== 'archived',
          )
        : projects,
    [projects, status],
  );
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
    draftRecoveryService.saveWorkspacePreferences({
      ...draftRecoveryService.loadWorkspacePreferences(),
      dashboardViewMode: next,
    });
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

  const canChange = (entry: ProjectListEntry) => entry.organizationId === activeActor.organizationId;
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
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-button px-3 text-[15px] text-muted outline-hidden data-hovered:text-text data-selected:bg-raised data-selected:font-semibold data-selected:text-text data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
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
            <Menu
              label="More for your tech packs"
              onAction={(key) => {
                if (key === 'restore-backup') fileInput.current?.click();
              }}
              trigger={<Button variant="quiet">More</Button>}
            >
              <MenuItem id="restore-backup">Restore a backup</MenuItem>
            </Menu>
            <input
              ref={fileInput}
              type="file"
              accept=".json,.runpack.json"
              hidden
              onChange={restoreBackup}
              aria-label="Backup file"
            />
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
          <p ref={countLine} tabIndex={-1} aria-live="polite" className="text-[15px] text-muted outline-hidden">
            {isLoading
              ? 'Loading your tech packs…'
              : pageCount > 1
                ? `${countText} · page ${currentPage} of ${pageCount}`
                : countText}
          </p>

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
              <PackTable entries={visible} canChange={canChange} actions={actions} />
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {visible.map((entry) => (
                  <PackCard key={entry.id} entry={entry} canChange={canChange(entry)} actions={actions} />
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
          <p className="font-mono text-[13px] text-muted">[ Development only ]</p>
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
