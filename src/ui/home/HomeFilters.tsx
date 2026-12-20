import { DisclosurePanel } from 'react-aria-components';
import type { ProjectListFilter } from '../../services/contracts';
import { Button } from '../components/Button';
import { CheckboxRow } from '../components/CheckboxRow';
import { Select, SelectItem } from '../components/Select';
import { KIND_NAMES } from '../copy/terms';

/** "Changes requested" is worked out here from each pack's latest submission; the rest go to the server as before. */
export type StatusChoice = NonNullable<ProjectListFilter['lifecycleState']> | 'changes_requested';

const STATUS_CHOICES: { id: StatusChoice; label: string }[] = [
  { id: 'all_active', label: 'Active' },
  { id: 'changes_requested', label: 'Changes requested' },
  { id: 'draft', label: 'Draft' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'submitted', label: 'Sent to RUN APPAREL' },
  { id: 'reviewed', label: 'Reviewed by RUN APPAREL' },
  { id: 'archived', label: 'Archived' },
  { id: 'all', label: 'Everything' },
];

const SORTS: { id: NonNullable<ProjectListFilter['sortBy']>; label: string }[] = [
  { id: 'updated_desc', label: 'Last changed' },
  { id: 'updated_asc', label: 'Oldest first' },
  { id: 'name_asc', label: 'Name, A to Z' },
  { id: 'code_asc', label: 'Code, A to Z' },
  { id: 'season_asc', label: 'Season, A to Z' },
  { id: 'status_asc', label: 'Status' },
];

export type HomeFiltersProps = {
  filter: ProjectListFilter;
  status: StatusChoice;
  folders: string[];
  seasons: string[];
  tags: string[];
  onStatusChange(status: StatusChoice): void;
  onFilterChange(filter: ProjectListFilter): void;
  onClear(): void;
  hasActiveFilters: boolean;
};

/** The panel under "Filter and sort". It sits in a React Aria Disclosure that the home owns. */
export function HomeFilters({
  filter,
  status,
  folders,
  seasons,
  tags,
  onStatusChange,
  onFilterChange,
  onClear,
  hasActiveFilters,
}: HomeFiltersProps) {
  return (
    <DisclosurePanel className="rounded-card bg-surface">
      <div className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
        <Select label="Status" value={status} onChange={(key) => onStatusChange((key ?? 'all_active') as StatusChoice)}>
          {STATUS_CHOICES.map((choice) => (
            <SelectItem key={choice.id} id={choice.id}>
              {choice.label}
            </SelectItem>
          ))}
        </Select>
        <Select
          label="Kind of product"
          value={filter.categoryId ?? 'all'}
          onChange={(key) =>
            onFilterChange({ ...filter, categoryId: (key ?? 'all') as ProjectListFilter['categoryId'] })
          }
        >
          {[
            <SelectItem key="all" id="all">
              All kinds
            </SelectItem>,
          ].concat(
            Object.entries(KIND_NAMES).map(([id, name]) => (
              <SelectItem key={id} id={id}>
                {name}
              </SelectItem>
            )),
          )}
        </Select>
        <Select
          label="Folder"
          value={filter.folder ?? 'all'}
          onChange={(key) => onFilterChange({ ...filter, folder: String(key ?? 'all') })}
        >
          {[
            <SelectItem key="all" id="all">
              All folders
            </SelectItem>,
          ].concat(
            folders.map((folder) => (
              <SelectItem key={folder} id={folder}>
                {folder}
              </SelectItem>
            )),
          )}
        </Select>
        <Select
          label="Season"
          value={filter.season ?? 'all'}
          onChange={(key) => onFilterChange({ ...filter, season: String(key ?? 'all') })}
        >
          {[
            <SelectItem key="all" id="all">
              All seasons
            </SelectItem>,
          ].concat(
            seasons.map((season) => (
              <SelectItem key={season} id={season}>
                {season}
              </SelectItem>
            )),
          )}
        </Select>
        <Select
          label="Tag"
          value={filter.tag ?? 'all'}
          onChange={(key) => onFilterChange({ ...filter, tag: String(key ?? 'all') })}
        >
          {[
            <SelectItem key="all" id="all">
              All tags
            </SelectItem>,
          ].concat(
            tags.map((tag) => (
              <SelectItem key={tag} id={tag}>
                {tag}
              </SelectItem>
            )),
          )}
        </Select>
        <Select
          label="Sort by"
          value={filter.sortBy ?? 'updated_desc'}
          onChange={(key) =>
            onFilterChange({ ...filter, sortBy: (key ?? 'updated_desc') as ProjectListFilter['sortBy'] })
          }
        >
          {SORTS.map((sort) => (
            <SelectItem key={sort.id} id={sort.id}>
              {sort.label}
            </SelectItem>
          ))}
        </Select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-5">
        <div className="min-w-56">
          <CheckboxRow
            label="Favourites only"
            isSelected={Boolean(filter.onlyFavorites)}
            onChange={(onlyFavorites) => onFilterChange({ ...filter, onlyFavorites })}
          />
        </div>
        {hasActiveFilters && <Button onPress={onClear}>Clear filters</Button>}
      </div>
    </DisclosurePanel>
  );
}
