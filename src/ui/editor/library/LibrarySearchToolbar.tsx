import { Plus } from 'lucide-react';
import { Button } from '../../components/Button';
import { SearchField } from '../../components/SearchField';

type LibrarySearchToolbarProps = {
  search: string;
  onSearchChange: (value: string) => void;
  searchLabel: string;
  searchPlaceholder: string;
  searchInputTestId: string;
  showArchived: boolean;
  onToggleShowArchived: () => void;
  isReadOnly: boolean;
  createButtonLabel: string;
  createButtonTestId: string;
  createButtonFocusKey?: string;
  onCreate: () => void;
};

export function LibrarySearchToolbar({
  search,
  onSearchChange,
  searchLabel,
  searchPlaceholder,
  searchInputTestId,
  showArchived,
  onToggleShowArchived,
  isReadOnly,
  createButtonLabel,
  createButtonTestId,
  createButtonFocusKey,
  onCreate,
}: LibrarySearchToolbarProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="w-full">
        <SearchField
          label={searchLabel}
          hideLabel
          value={search}
          onChange={onSearchChange}
          placeholder={searchPlaceholder}
          inputTestId={searchInputTestId}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="small" variant="quiet" onPress={onToggleShowArchived}>
          {showArchived ? 'Hide archived' : 'Show archived'}
        </Button>
        {!isReadOnly && (
          <Button
            size="small"
            variant="primary"
            data-testid={createButtonTestId}
            data-library-focus-key={createButtonFocusKey}
            onPress={onCreate}
          >
            <Plus aria-hidden className="size-4" />
            {createButtonLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
