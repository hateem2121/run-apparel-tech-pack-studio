import { Check, Minus } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ProjectListEntry } from '../../services/contracts';
import { ScrollableRegion } from '../components/ScrollableRegion';
import { StatusChip } from '../components/StatusChip';
import { FavouriteMark, kindName, type PackActions, PackMenu, PackMetadata } from './PackCard';
import { packStatus, progressText } from './packStatus';

const changedOn = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The same packs and actions as the cards, in rows, for people who prefer a table. It scrolls inside itself. */
export function PackTable({
  entries,
  canChange,
  actions,
  selectedIds,
  onToggleSelect,
  onToggleSelectAllVisible,
}: {
  entries: ProjectListEntry[];
  canChange(entry: ProjectListEntry): boolean;
  actions: PackActions;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (entry: ProjectListEntry) => void;
  onToggleSelectAllVisible?: (entries: ProjectListEntry[]) => void;
}) {
  const showSelection = Boolean(selectedIds && onToggleSelect && onToggleSelectAllVisible);
  const selectedVisibleCount = showSelection && selectedIds ? entries.filter((e) => selectedIds.has(e.id)).length : 0;
  const allVisibleSelected = entries.length > 0 && selectedVisibleCount === entries.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;
  const selectAllRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  return (
    <ScrollableRegion aria-label="Tech packs as a table" className="rounded-card bg-surface">
      <table className="w-full min-w-[64rem] border-collapse text-left">
        <caption className="sr-only">Your tech packs</caption>
        <thead>
          <tr className="text-label text-muted">
            {showSelection && (
              <th scope="col" className="w-12 px-2 py-2">
                <label className="relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-button outline-hidden hover:bg-wash has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={() => onToggleSelectAllVisible?.(entries)}
                    aria-label={
                      allVisibleSelected ? 'Deselect all tech packs on this page' : 'Select all tech packs on this page'
                    }
                    data-testid="select-all-projects"
                    className="absolute inset-0 z-10 m-0 size-full cursor-pointer appearance-none border-0 bg-transparent outline-hidden"
                  />
                  <span
                    aria-hidden
                    className={`flex size-6 items-center justify-center rounded-chip border-2 ${
                      allVisibleSelected || someVisibleSelected
                        ? 'border-btn-bg bg-btn-bg'
                        : 'border-line-control bg-raised'
                    }`}
                  >
                    {allVisibleSelected ? (
                      <Check className="size-4 text-btn-text" strokeWidth={3} />
                    ) : someVisibleSelected ? (
                      <Minus className="size-4 text-btn-text" strokeWidth={3} />
                    ) : null}
                  </span>
                </label>
              </th>
            )}
            <th scope="col" className="px-4 py-3 font-semibold">
              Name
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Code
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Kind
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Collection
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Status
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Progress
            </th>
            <th scope="col" className="px-4 py-3 font-semibold">
              Changed
            </th>
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const mayChange = canChange(entry);
            const status = packStatus(entry, mayChange);
            const isSelected = Boolean(showSelection && selectedIds?.has(entry.id));
            return (
              <tr key={entry.id} className={`border-t border-line align-middle ${isSelected ? 'bg-wash/60' : ''}`}>
                {showSelection && (
                  <td className="w-12 px-2 py-2">
                    <label className="relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-button outline-hidden hover:bg-wash has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelect?.(entry)}
                        aria-label={`Select ${entry.style.styleName}`}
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
                  </td>
                )}
                <td className="px-4 py-2">
                  <button
                    type="button"
                    onClick={() => actions.onOpen(entry)}
                    data-testid={`open-project-${entry.id}`}
                    className="min-h-11 cursor-pointer rounded-button text-left font-semibold text-text underline decoration-line-control underline-offset-4 outline-hidden hover:decoration-text focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
                  >
                    {entry.style.styleName}
                  </button>
                  {entry.organization.isFavorite && (
                    <div>
                      <FavouriteMark />
                    </div>
                  )}
                </td>
                <td className="px-4 py-2 font-mono text-meta whitespace-nowrap text-muted">{entry.style.styleCode}</td>
                <td className="px-4 py-2 text-label text-muted">{kindName(entry)}</td>
                <td className="max-w-56 px-4 py-2">
                  <PackMetadata entry={entry} />
                </td>
                <td className="px-4 py-2 whitespace-nowrap">
                  <StatusChip tone={status.tone}>{status.label}</StatusChip>
                </td>
                <td className="px-4 py-2 text-label text-muted">{progressText(entry.counts)}</td>
                <td className="px-4 py-2 text-label whitespace-nowrap text-muted">{changedOn(entry.updatedAt)}</td>
                <td className="px-4 py-2 text-right">
                  <PackMenu entry={entry} canChange={mayChange} actions={actions} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollableRegion>
  );
}
