import { Search, X } from 'lucide-react';
import { SearchField as AriaSearchField, Button, Input, Label } from 'react-aria-components';

export type SearchFieldProps = {
  label: string;
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  /** Keeps the label for screen readers only, for a bar where the box explains itself. */
  hideLabel?: boolean;
  inputTestId?: string;
};

/** A search box 44px tall with 17px text. The clear button shows once there is text. Escape also clears. */
export function SearchField({ label, value, onChange, placeholder, hideLabel, inputTestId }: SearchFieldProps) {
  return (
    <AriaSearchField value={value} onChange={onChange} className="group flex flex-col gap-2">
      <Label className={hideLabel ? 'sr-only' : 'text-body font-semibold text-text'}>{label}</Label>
      <div className="relative flex items-center">
        <Search aria-hidden className="pointer-events-none absolute left-3 size-5 text-muted" />
        <Input
          data-ui
          data-testid={inputTestId}
          placeholder={placeholder}
          className={`h-12 w-full rounded-button border border-line-control bg-raised pl-10 text-body text-text outline-hidden placeholder:text-muted data-focused:outline-3 data-focused:outline-solid data-focused:outline-offset-2 data-focused:outline-focus [&::-webkit-search-cancel-button]:appearance-none ${
            value ? 'pr-12' : 'pr-4'
          }`}
        />
        <Button
          aria-label="Clear search"
          className="absolute right-0.5 flex size-11 cursor-pointer items-center justify-center rounded-button text-muted outline-hidden group-data-empty:hidden data-hovered:text-text data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus"
        >
          <X aria-hidden className="size-5" />
        </Button>
      </div>
    </AriaSearchField>
  );
}
