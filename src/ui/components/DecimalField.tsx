import { type ClipboardEvent, useEffect, useState } from 'react';
import { parseMeasureInput } from './measureInput';
import { TextField } from './TextField';

export type DecimalFieldProps = {
  label: string;
  value: number | null | undefined;
  onCommit(value: number | null): void;
  placeholder?: string;
  description?: string;
  isReadOnly?: boolean;
  allowNegative?: boolean;
  allowZero?: boolean;
  max?: number;
};

/**
 * Buffered decimal TextField: keeps intermediate strings like "1." or "0."
 * while typing, validates gently on blur, and commits valid numbers smoothly.
 */
export function DecimalField({
  label,
  value,
  onCommit,
  placeholder,
  description,
  isReadOnly,
  allowNegative = false,
  allowZero = true,
  max,
}: DecimalFieldProps) {
  const formatted = value === null || value === undefined ? '' : String(value);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    void formatted;
    setDraft(null);
    setError(undefined);
  }, [formatted]);

  const tryCommit = (raw: string, showError: boolean) => {
    if (raw.trim() === '') {
      setError(undefined);
      onCommit(null);
      return;
    }
    const parsed = parseMeasureInput(raw, { allowNegative, allowZero });
    if ('error' in parsed) {
      if (showError) setError(parsed.error);
      return;
    }
    if (max !== undefined && parsed.value !== null && parsed.value > max) {
      if (showError) setError(`Enter a value of ${max} or less.`);
      return;
    }
    setError(undefined);
    onCommit(parsed.value);
  };

  return (
    <TextField
      label={label}
      placeholder={placeholder}
      description={description}
      errorMessage={error}
      inputMode="decimal"
      isReadOnly={isReadOnly}
      value={draft ?? formatted}
      onChange={(raw) => {
        setDraft(raw);
        if (error) setError(undefined);
        // Only commit immediately if it is not a partial trailing-decimal draft like "1." or "-"
        if (!/[.,-]$/.test(raw.trim())) {
          tryCommit(raw, false);
        }
      }}
      onBlur={() => {
        if (draft !== null) {
          tryCommit(draft, true);
          setDraft(null);
        }
      }}
    />
  );
}

export type DecimalCellInputProps = {
  value: number | null | undefined;
  onCommit(value: number | null): void;
  ariaLabel: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  allowNegative?: boolean;
  allowZero?: boolean;
  max?: number;
  onPaste?: (event: ClipboardEvent<HTMLInputElement>) => void;
};

/** Compact table-cell decimal input that never swallows trailing "." while typing. */
export function DecimalCellInput({
  value,
  onCommit,
  ariaLabel,
  placeholder,
  disabled,
  className,
  allowNegative = false,
  allowZero = true,
  max,
  onPaste,
}: DecimalCellInputProps) {
  const formatted = value === null || value === undefined ? '' : String(value);
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => {
    void formatted;
    setDraft(null);
  }, [formatted]);

  const commit = (raw: string) => {
    if (raw.trim() === '') {
      onCommit(null);
      return;
    }
    const parsed = parseMeasureInput(raw, { allowNegative, allowZero });
    if ('error' in parsed) return;
    if (max !== undefined && parsed.value !== null && parsed.value > max) return;
    onCommit(parsed.value);
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      disabled={disabled}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={draft ?? formatted}
      className={className}
      onPaste={onPaste}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (!/[.,-]$/.test(raw.trim())) commit(raw);
      }}
      onBlur={() => {
        if (draft !== null) {
          commit(draft);
          setDraft(null);
        }
      }}
    />
  );
}
