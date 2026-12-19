import { Select, SelectItem } from './Select';
import { TextField } from './TextField';

export const CUSTOM_OPTION_LABEL = 'Not listed — type your own…';

export type SelectWithCustomOption = {
  id: string;
  label: string;
};

export type SelectWithCustomProps = {
  label: string;
  description?: string;
  options: readonly SelectWithCustomOption[];
  /** Which option id triggers the inline custom text field (default: 'other'). */
  customOptionId?: string;
  selectedKey: string;
  customValue?: string;
  customFieldLabel?: string;
  customPlaceholder?: string;
  maxLength?: number;
  isDisabled?: boolean;
  onSelectChange(nextKey: string): void;
  onCustomChange(nextCustom: string): void;
};

/**
 * Unified dropdown with an explicit "Not listed — type your own…" option.
 * Selecting the custom option immediately reveals an inline text field so
 * users can specify exactly what they mean without leaving the form.
 */
export function SelectWithCustom({
  label,
  description,
  options,
  customOptionId = 'other',
  selectedKey,
  customValue = '',
  customFieldLabel = 'Specify your own',
  customPlaceholder = 'Type what you need…',
  maxLength = 120,
  isDisabled = false,
  onSelectChange,
  onCustomChange,
}: SelectWithCustomProps) {
  const isCustomSelected = selectedKey === customOptionId;
  const renderedOptions = options.map((opt) =>
    opt.id === customOptionId ? { id: opt.id, label: CUSTOM_OPTION_LABEL } : opt,
  );
  if (!renderedOptions.some((opt) => opt.id === customOptionId)) {
    renderedOptions.push({ id: customOptionId, label: CUSTOM_OPTION_LABEL });
  }

  return (
    <div className="flex flex-col gap-3">
      <Select
        label={label}
        description={description}
        value={selectedKey}
        isDisabled={isDisabled}
        onChange={(key) => {
          if (key !== null) onSelectChange(String(key));
        }}
      >
        {renderedOptions.map((opt) => (
          <SelectItem key={opt.id} id={opt.id}>
            {opt.label}
          </SelectItem>
        ))}
      </Select>
      {isCustomSelected && (
        <TextField
          label={customFieldLabel}
          placeholder={customPlaceholder}
          value={customValue}
          maxLength={maxLength}
          isReadOnly={isDisabled}
          onChange={onCustomChange}
        />
      )}
    </div>
  );
}
