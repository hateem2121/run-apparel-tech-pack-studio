import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Select as AriaSelect,
  Button,
  type Key,
  Label,
  ListBox,
  ListBoxItem,
  type ListBoxItemProps,
  SelectValue,
  Text,
} from 'react-aria-components';
import { Popover } from './Popover';

export type SelectProps = {
  label: string;
  value: Key | null;
  onChange(value: Key | null): void;
  children: ReactNode;
  description?: string;
  isDisabled?: boolean;
  buttonTestId?: string;
  /** Hides the visible stacked label and applies `label` as `aria-label` for compact toolbars. */
  hideLabel?: boolean;
  /** Uses tighter horizontal padding and 15px text while preserving the 44px touch target. */
  compact?: boolean;
};

/** Choose one from a short list. The button and every option are at least 44px tall. */
export function Select({
  label,
  value,
  onChange,
  children,
  description,
  isDisabled,
  buttonTestId,
  hideLabel,
  compact,
}: SelectProps) {
  return (
    <AriaSelect
      aria-label={hideLabel ? label : undefined}
      value={value}
      onChange={onChange}
      isDisabled={isDisabled}
      className={hideLabel ? 'group flex min-w-0 flex-col' : 'group flex flex-col gap-2'}
    >
      {!hideLabel && <Label className="text-body font-semibold text-text">{label}</Label>}
      <Button
        data-testid={buttonTestId}
        className={`flex min-h-11 w-full cursor-pointer items-center justify-between rounded-button border border-line-control bg-raised text-left text-text outline-hidden data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-focus data-disabled:cursor-not-allowed data-disabled:opacity-50 ${
          compact ? 'gap-2 px-3 text-label' : 'gap-3 px-4 text-body'
        }`}
      >
        <SelectValue className="truncate data-placeholder:text-muted" />
        <ChevronDown
          aria-hidden
          className={`${compact ? 'size-4' : 'size-5'} shrink-0 text-muted transition-transform duration-(--ui) ease-ui group-data-open:rotate-180`}
        />
      </Button>
      {description && (
        <Text slot="description" className="text-label text-muted">
          {description}
        </Text>
      )}
      <Popover>
        <ListBox className="flex flex-col outline-hidden">{children}</ListBox>
      </Popover>
    </AriaSelect>
  );
}

export function SelectItem({
  lang,
  dir,
  children,
  ...props
}: ListBoxItemProps & { children: string; lang?: string; dir?: 'ltr' | 'rtl' | 'auto' }) {
  return (
    <ListBoxItem
      textValue={children}
      {...props}
      className="group flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-button px-3 text-body text-text outline-hidden data-disabled:cursor-not-allowed data-disabled:opacity-50 data-focused:bg-wash data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:-outline-offset-2 data-focus-visible:outline-focus data-selected:font-semibold"
    >
      <span lang={lang} dir={dir}>
        {children}
      </span>
      <Check aria-hidden className="hidden size-5 text-accent group-data-selected:block" />
    </ListBoxItem>
  );
}
