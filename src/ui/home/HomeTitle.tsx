import type { ReactNode } from 'react';
import type { ProjectListEntry, ProjectListFilter } from '../../services/contracts';
import { Button } from '../components/Button';
import { HOME } from '../copy/terms';

/**
 * The home's ground and title, small enough to ship with the start-up code
 * (Plan 2, Task 6). App draws them and keeps them while the rest of the home
 * (ProjectsHome) loads and renders inside, so the heading paints with the
 * first screen and is never replaced: a phone speed check counts a replaced
 * heading as a new, later "largest paint" (measured 4 Dec 2026).
 */
export function HomeFrame({ children }: { children: ReactNode }) {
  // The home paints its own ground: the old page around it keeps a fixed light colour until every screen is rebuilt.
  return (
    <div
      data-testid="projects-home"
      className="mx-auto flex w-full max-w-6xl flex-col gap-8 rounded-panel bg-bg p-4 font-display text-body text-text sm:p-8"
    >
      {children}
    </div>
  );
}

export function HomeTitle({
  organizationName,
  onNewPack,
  onImportPack,
}: {
  organizationName: string;
  onNewPack?: () => void;
  onImportPack?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        <p className="font-mono text-meta text-muted">{organizationName}</p>
        <h1 className="text-display font-bold">{HOME.title}</h1>
      </div>
      {(onNewPack || onImportPack) && (
        <div className="flex flex-wrap items-center gap-3">
          {onImportPack && <Button onPress={onImportPack}>{HOME.importPack}</Button>}
          {onNewPack && (
            <Button variant="primary" onPress={onNewPack}>
              {HOME.newPack}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Any filter other than "active packs, newest first, no search". */
export function filterIsSet(filter: ProjectListFilter): boolean {
  return Boolean(
    filter.searchQuery ||
      (filter.categoryId && filter.categoryId !== 'all') ||
      (filter.lifecycleState && filter.lifecycleState !== 'all_active') ||
      (filter.folder && filter.folder !== 'all') ||
      (filter.season && filter.season !== 'all') ||
      (filter.tag && filter.tag !== 'all') ||
      filter.onlyFavorites ||
      (filter.sortBy && filter.sortBy !== 'updated_desc'),
  );
}

/** A first visit: nothing to list and nothing filtered. The empty state then owns the main button. */
export function isFirstVisit(
  projects: ProjectListEntry[],
  isLoading: boolean,
  error: string | null,
  filter: ProjectListFilter,
): boolean {
  return !isLoading && !error && projects.length === 0 && !filterIsSet(filter);
}
