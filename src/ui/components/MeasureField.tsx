import { useEffect, useState } from 'react';
import { FieldError, Input, Label, Text, TextField } from 'react-aria-components';
import { formatImperialFraction } from '../../domain/measurementEngine';
import type { MeasurementUnit } from '../../domain/schemas';
import { parseMeasureInput } from './measureInput';

export type MeasureFieldProps = {
  label: string;
  value: number | null;
  unit: MeasurementUnit;
  onChange(value: number | null): void;
  description?: string;
  /** A message from outside, such as "Needed before sending". */
  errorMessage?: string;
  isReadOnly?: boolean;
  allowNegative?: boolean;
  allowZero?: boolean;
  /** Names the unit and box for tests: `${id}-unit`. */
  id?: string;
};

/**
 * One measurement: a box at least 72px wide and 56px tall, the unit after the
 * number, plain help below. "52.5" and "52,5" both mean 52.5; the value is
 * sent when the person leaves the box.
 */
export function MeasureField({
  label,
  value,
  unit,
  onChange,
  description,
  errorMessage,
  isReadOnly,
  allowNegative,
  allowZero = true,
  id,
}: MeasureFieldProps) {
  const shown = value === null ? '' : String(value);
  const [text, setText] = useState(shown);
  const [isEditing, setIsEditing] = useState(false);
  const [typingError, setTypingError] = useState<string | null>(null);

  useEffect(() => {
    if (!isEditing) setText(shown);
  }, [shown, isEditing]);

  const commit = () => {
    setIsEditing(false);
    const result = parseMeasureInput(text, { allowNegative, allowZero });
    if ('error' in result) {
      setTypingError(result.error);
      return;
    }
    setTypingError(null);
    setText(result.value === null ? '' : String(result.value));
    if (result.value !== value) onChange(result.value);
  };

  const error = typingError ?? errorMessage ?? null;
  const parsedPreview = parseMeasureInput(text, { allowNegative, allowZero });
  const liveNumeric = 'error' in parsedPreview ? value : parsedPreview.value;
  const fractionBadge =
    unit === 'in' && liveNumeric !== null && Number.isFinite(liveNumeric)
      ? formatImperialFraction(liveNumeric)
      : null;
  const effectiveDescription =
    unit === 'in' && !isReadOnly
      ? `${description ? `${description} ` : ''}Tip: you can type fractions like 20 1/2 or decimals like 20.5.`
      : description;

  return (
    <TextField
      id={id}
      value={text}
      onChange={next => {
        setIsEditing(true);
        setText(next);
        if (typingError) setTypingError(null);
      }}
      onBlur={commit}
      onKeyDown={event => {
        if (event.key === 'Enter') {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          commit();
        }
      }}
      isReadOnly={isReadOnly}
      isInvalid={error !== null}
      validationBehavior="aria"
      className="flex flex-col gap-2"
    >
      <Label className="text-body font-semibold text-text">{label}</Label>
      <div className="flex flex-wrap items-center gap-3">
        <Input
          data-ui
          inputMode="decimal"
          autoComplete="off"
          className="h-14 w-28 rounded-button border border-line-control bg-raised px-4 font-mono text-[22px] text-text tabular-nums outline-hidden data-focused:outline-3 data-focused:outline-solid data-focused:outline-offset-2 data-focused:outline-focus data-invalid:border-danger"
        />
        <span data-testid={id ? `${id}-unit` : undefined} className="font-mono text-body text-muted">
          {unit}
        </span>
        {fractionBadge && (
          <span
            data-testid={id ? `${id}-fraction` : undefined}
            className="rounded-chip bg-wash px-2.5 py-1 font-mono text-[14px] font-semibold text-text tabular-nums"
          >
            {fractionBadge}
          </span>
        )}
      </div>
      {effectiveDescription && (
        <Text slot="description" className="text-[15px] text-muted">
          {effectiveDescription}
        </Text>
      )}
      <FieldError className="text-[15px] text-danger">{error}</FieldError>
    </TextField>
  );
}
