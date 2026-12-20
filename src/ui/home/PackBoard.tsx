import { Check, Lock } from 'lucide-react';
import { type DragEvent, useMemo, useState } from 'react';
import type { ProjectListEntry } from '../../services/contracts';
import { GarmentPicture } from '../art/garments';
import { ScrollableRegion } from '../components/ScrollableRegion';
import { type PackActions, PackMenu, PackMetadata } from './PackCard';
import {
  ARCHIVED_BOARD_COLUMN,
  BOARD_COLUMNS,
  type BoardColumnDefinition,
  type BoardColumnId,
  boardColumnId,
  canEditStage,
  progressText,
} from './packStatus';

export type PackBoardProps = {
  entries: ProjectListEntry[];
  canChange(entry: ProjectListEntry): boolean;
  actions: PackActions;
  selectedIds: ReadonlySet<string>;
  onToggleSelect(entry: ProjectListEntry): void;
  movingProjectId?: string | null;
};

/**
 * Desktop Kanban stage board grouping styles by workflow stage.
 * Draft and In progress support pointer drag-and-drop and keyboard menu moves;
 * submission-governed columns stay read-only with accessible status feedback.
 */
export function PackBoard({
  entries,
  canChange,
  actions,
  selectedIds,
  onToggleSelect,
  movingProjectId,
}: PackBoardProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<BoardColumnId | null>(null);
  const [boardMessage, setBoardMessage] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<BoardColumnId, ProjectListEntry[]>();
    for (const col of BOARD_COLUMNS) map.set(col.id, []);
    map.set('archived', []);
    for (const entry of entries) {
      const col = boardColumnId(entry);
      map.get(col)?.push(entry);
    }
    return map;
  }, [entries]);

  const columns: BoardColumnDefinition[] = useMemo(() => {
    const archivedItems = grouped.get('archived') ?? [];
    return archivedItems.length > 0 ? [...BOARD_COLUMNS, ARCHIVED_BOARD_COLUMN] : [...BOARD_COLUMNS];
  }, [grouped]);

  const entryById = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);

  const handleDragStart = (event: DragEvent<HTMLElement>, entry: ProjectListEntry) => {
    setBoardMessage(null);
    setDraggingId(entry.id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', entry.id);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDragOverCol(null);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>, column: BoardColumnDefinition) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dragOverCol !== column.id) {
      setDragOverCol(column.id);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>, column: BoardColumnDefinition) => {
    event.preventDefault();
    const droppedId = event.dataTransfer.getData('text/plain') || draggingId;
    setDraggingId(null);
    setDragOverCol(null);
    if (!droppedId) return;

    const entry = entryById.get(droppedId);
    if (!entry) return;

    const currentCol = boardColumnId(entry);
    if (currentCol === column.id) return;

    if (!column.editable || (column.id !== 'draft' && column.id !== 'in_progress')) {
      setBoardMessage(
        `${entry.style.styleName} cannot be dropped into ${column.label}. Styles enter ${column.label} through the review workflow.`,
      );
      return;
    }

    if (!canEditStage(entry, canChange(entry))) {
      setBoardMessage(`${entry.style.styleName} cannot change stage while it is in review or read-only.`);
      return;
    }

    setBoardMessage(`Moving ${entry.style.styleName} to ${column.label}…`);
    actions.onMoveStage?.(entry, column.id);
  };

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="pack-board">
      {boardMessage && (
        <p
          role="status"
          aria-live="polite"
          data-testid="board-status-message"
          className="rounded-card bg-wash px-4 py-3 text-label text-text"
        >
          {boardMessage}
        </p>
      )}
      <ScrollableRegion aria-label="Tech packs stage board" className="w-full max-w-full min-w-0 pb-2">
        <div className="flex min-w-[64rem] items-start gap-3">
          {columns.map((column) => {
            const items = grouped.get(column.id) ?? [];
            const isDropHighlight = dragOverCol === column.id;
            return (
              <section
                key={column.id}
                aria-label={`${column.label}, ${items.length} ${items.length === 1 ? 'style' : 'styles'}`}
                data-testid={`board-column-${column.id}`}
                data-editable={column.editable ? 'true' : 'false'}
                onDragOver={(e) => handleDragOver(e, column)}
                onDragLeave={() => {
                  if (dragOverCol === column.id) setDragOverCol(null);
                }}
                onDrop={(e) => handleDrop(e, column)}
                className={`flex min-h-40 min-w-48 flex-1 flex-col gap-3 rounded-card bg-surface p-3 transition-shadow ${
                  isDropHighlight ? (column.editable ? 'ring-2 ring-focus' : 'ring-2 ring-danger') : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2 px-1">
                  <h2 className="truncate text-body font-semibold text-text">
                    {column.label} · {items.length}
                  </h2>
                  {!column.editable && (
                    <span
                      title="Controlled by RUN APPAREL review workflow"
                      className="inline-flex shrink-0 items-center text-muted"
                    >
                      <Lock aria-hidden className="size-4" />
                      <span className="sr-only">Read-only review stage</span>
                    </span>
                  )}
                </div>

                {items.length === 0 ? (
                  <p className="rounded-card bg-wash/60 px-3 py-6 text-center text-meta text-muted">
                    {column.editable ? 'Drop a style here' : 'No styles in this stage'}
                  </p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {items.map((entry) => {
                      const mayChange = canChange(entry);
                      const draggable = canEditStage(entry, mayChange) && movingProjectId !== entry.id;
                      const isSelected = selectedIds.has(entry.id);
                      const isDragging = draggingId === entry.id;
                      const name = entry.style.styleName;
                      return (
                        <article
                          key={entry.id}
                          draggable={draggable}
                          onDragStart={draggable ? (e) => handleDragStart(e, entry) : undefined}
                          onDragEnd={draggable ? handleDragEnd : undefined}
                          data-testid={`board-card-${entry.id}`}
                          className={`flex min-w-0 flex-col gap-2.5 rounded-card bg-raised p-3.5 transition-shadow ${
                            draggable ? 'cursor-grab active:cursor-grabbing' : ''
                          } ${isSelected ? 'ring-2 ring-text' : ''} ${isDragging ? 'opacity-60' : ''}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <GarmentPicture
                              categoryId={entry.style.categoryId}
                              decorative
                              className="size-10 shrink-0 text-text"
                            />
                            <div className="flex shrink-0 items-center">
                              <label className="relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-button outline-hidden hover:bg-wash has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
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
                              <PackMenu entry={entry} canChange={mayChange} actions={actions} />
                            </div>
                          </div>
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <button
                              type="button"
                              onClick={() => actions.onOpen(entry)}
                              data-testid={`open-project-${entry.id}`}
                              className="min-h-11 w-full cursor-pointer rounded-button text-left text-label font-semibold break-words text-text underline decoration-line-control underline-offset-4 outline-hidden hover:decoration-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                            >
                              {name}
                            </button>
                            <span className="truncate font-mono text-meta text-muted">{entry.style.styleCode}</span>
                          </div>
                          <PackMetadata entry={entry} />
                          <p className="border-t border-line pt-2 text-meta text-muted">{progressText(entry.counts)}</p>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </ScrollableRegion>
    </div>
  );
}
