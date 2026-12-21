import { Check, MoreHorizontal, Star } from 'lucide-react';
import type { Key } from 'react-aria-components';
import type { ProjectListEntry } from '../../services/contracts';
import { GarmentPicture } from '../art/garments';
import { Button } from '../components/Button';
import { Menu, MenuItem } from '../components/Menu';
import { StatusChip } from '../components/StatusChip';
import { KIND_NAMES } from '../copy/terms';
import { boardColumnId, canEditStage, packStatus, progressText } from './packStatus';

export type PackActions = {
  onOpen(entry: ProjectListEntry): void;
  onRename(entry: ProjectListEntry): void;
  onDuplicate(entry: ProjectListEntry): void;
  onDownload(entry: ProjectListEntry): void;
  onArchive(entry: ProjectListEntry): void;
  onRestore(entry: ProjectListEntry): void;
  onDelete?(entry: ProjectListEntry): void;
  onToggleFavourite(entry: ProjectListEntry): void;
  onMoveToFolder?(entry: ProjectListEntry): void;
  onMoveStage?(entry: ProjectListEntry, targetStage: 'draft' | 'in_progress'): void;
};

export function kindName(entry: ProjectListEntry): string {
  if (entry.style.categoryId === 'custom_category' && entry.style.customCategoryName)
    return entry.style.customCategoryName;
  return KIND_NAMES[entry.style.categoryId] ?? KIND_NAMES.custom_category;
}

/** Rename, duplicate, download, archive or restore, and favourite: one menu, the same in cards and the table. */
export function PackMenu({
  entry,
  canChange,
  actions,
}: {
  entry: ProjectListEntry;
  canChange: boolean;
  actions: PackActions;
}) {
  const name = entry.style.styleName;
  const isArchived = entry.lifecycleState === 'archived';
  const stageEditable = canEditStage(entry, canChange);
  const currentCol = boardColumnId(entry);
  const run = (key: Key) => {
    if (key === 'rename') actions.onRename(entry);
    if (key === 'move-folder') actions.onMoveToFolder?.(entry);
    if (key === 'stage-in-progress') actions.onMoveStage?.(entry, 'in_progress');
    if (key === 'stage-draft') actions.onMoveStage?.(entry, 'draft');
    if (key === 'duplicate') actions.onDuplicate(entry);
    if (key === 'download') actions.onDownload(entry);
    if (key === 'archive') actions.onArchive(entry);
    if (key === 'restore') actions.onRestore(entry);
    if (key === 'delete') actions.onDelete?.(entry);
    if (key === 'favourite') actions.onToggleFavourite(entry);
  };
  return (
    <Menu
      label={`More for ${name}`}
      onAction={run}
      trigger={
        <Button variant="quiet" aria-label={`More for ${name}`} className="px-0">
          <MoreHorizontal aria-hidden className="size-6" />
        </Button>
      }
    >
      {canChange && <MenuItem id="rename">Rename</MenuItem>}
      {canChange && actions.onMoveToFolder && <MenuItem id="move-folder">Move to folder</MenuItem>}
      {stageEditable && actions.onMoveStage && currentCol === 'draft' && (
        <MenuItem id="stage-in-progress">Move to In progress</MenuItem>
      )}
      {stageEditable && actions.onMoveStage && currentCol === 'in_progress' && (
        <MenuItem id="stage-draft">Move to Draft</MenuItem>
      )}
      {canChange && <MenuItem id="duplicate">Duplicate</MenuItem>}
      <MenuItem id="download">Download a copy</MenuItem>
      {canChange && (
        <MenuItem id="favourite">
          {entry.organization.isFavorite ? 'Remove from favourites' : 'Add to favourites'}
        </MenuItem>
      )}
      {canChange &&
        (isArchived ? <MenuItem id="restore">Restore</MenuItem> : <MenuItem id="archive">Archive</MenuItem>)}
      {canChange && !entry.latestSubmission && actions.onDelete && (
        <MenuItem id="delete">Delete draft permanently</MenuItem>
      )}
    </Menu>
  );
}

export function FavouriteMark() {
  return (
    <span className="inline-flex items-center gap-1.5 text-label text-muted">
      <Star aria-hidden className="size-4 fill-current" />
      Favourite
    </span>
  );
}

/** Season, folder, and up to three tag chips shared across Cards, Table, and Board views. */
export function PackMetadata({ entry }: { entry: ProjectListEntry }) {
  const season = entry.style.seasonOrCollection.trim();
  const folder = entry.organization.folder.trim();
  const line = [season, folder].filter(Boolean).join(' · ');
  const tags = entry.organization.tags;
  const visibleTags = tags.slice(0, 3);
  const extraCount = Math.max(0, tags.length - visibleTags.length);

  if (!line && visibleTags.length === 0) return null;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {line && <p className="truncate text-meta text-muted">{line}</p>}
      {visibleTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {visibleTags.map((tag) => (
            <span key={tag} className="max-w-full truncate rounded-chip bg-wash px-2 py-0.5 text-meta text-muted">
              {tag}
            </span>
          ))}
          {extraCount > 0 && (
            <span className="rounded-chip bg-wash px-2 py-0.5 text-meta text-muted">+{extraCount}</span>
          )}
        </div>
      )}
    </div>
  );
}

/** One pack: its picture, name, code, status in words, how far it has got, and the one thing to do next. */
export function PackCard({
  entry,
  canChange,
  actions,
  isSelected = false,
  onToggleSelect,
}: {
  entry: ProjectListEntry;
  canChange: boolean;
  actions: PackActions;
  isSelected?: boolean;
  onToggleSelect?: (entry: ProjectListEntry) => void;
}) {
  const status = packStatus(entry, canChange);
  const name = entry.style.styleName;
  return (
    <article
      className={`flex min-w-0 flex-col gap-4 rounded-card bg-surface p-5 transition-shadow ${
        isSelected ? 'ring-2 ring-text' : ''
      }`}
    >
      <div className="flex items-start gap-3">
        <GarmentPicture categoryId={entry.style.categoryId} decorative className="size-16 shrink-0 text-text" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 className="text-body font-semibold break-words text-text">{name}</h2>
          <p className="font-mono text-meta break-all text-muted">{entry.style.styleCode}</p>
          <p className="text-label text-muted">{kindName(entry)}</p>
        </div>
        {onToggleSelect && (
          <label className="relative -mt-1.5 -mr-1.5 flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-button outline-hidden hover:bg-wash has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => onToggleSelect(entry)}
              aria-label={`Select ${name}`}
              data-testid={`select-project-${entry.id}`}
              className="absolute inset-0 z-10 m-0 size-full cursor-pointer appearance-none border-0 bg-transparent outline-hidden"
            />
            <span
              aria-hidden
              className={`flex size-6 items-center justify-center rounded-chip border-2 ${
                isSelected ? 'border-btn-bg bg-btn-bg' : 'border-line-control bg-raised'
              }`}
            >
              {isSelected && <Check className="size-4 text-btn-text" strokeWidth={3} />}
            </span>
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <StatusChip tone={status.tone}>{status.label}</StatusChip>
        {entry.organization.isFavorite && <FavouriteMark />}
      </div>
      <PackMetadata entry={entry} />
      <p className="text-label text-muted">{progressText(entry.counts)}</p>
      <div className="mt-auto flex items-center justify-between gap-2">
        <Button
          aria-label={`${status.nextAction} ${name}`}
          data-testid={`open-project-${entry.id}`}
          onPress={() => actions.onOpen(entry)}
        >
          {status.nextAction}
        </Button>
        <PackMenu entry={entry} canChange={canChange} actions={actions} />
      </div>
    </article>
  );
}
