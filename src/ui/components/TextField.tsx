import type { AriaRole, KeyboardEventHandler, MouseEventHandler, ReactEventHandler, Ref } from 'react';
import {
  TextField as AriaTextField,
  type TextFieldProps as AriaTextFieldProps,
  FieldError,
  Input,
  Label,
  Text,
  TextArea,
} from 'react-aria-components';

export type TextFieldProps = Omit<AriaTextFieldProps, 'children' | 'className' | 'onKeyDown'> & {
  label: string;
  description?: string;
  errorMessage?: string | null;
  placeholder?: string;
  /** A few lines of text, such as a short summary. */
  multiline?: boolean;
  inputTestId?: string;
  inputRef?: Ref<HTMLTextAreaElement>;
  role?: AriaRole;
  'aria-autocomplete'?: 'none' | 'inline' | 'list' | 'both';
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
  'aria-activedescendant'?: string;
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>;
  onKeyUp?: KeyboardEventHandler<HTMLTextAreaElement>;
  onSelect?: ReactEventHandler<HTMLTextAreaElement>;
  onInputClick?: MouseEventHandler<HTMLTextAreaElement>;
  inputLang?: string;
  inputDir?: 'ltr' | 'rtl' | 'auto';
};

/** One line of text: a 48px box with 17px text, plain help below, and a message when something is wrong. */
export function TextField({
  label,
  description,
  errorMessage,
  placeholder,
  multiline,
  inputTestId,
  inputRef,
  role,
  'aria-autocomplete': ariaAutocomplete,
  'aria-expanded': ariaExpanded,
  'aria-controls': ariaControls,
  'aria-activedescendant': ariaActiveDescendant,
  onKeyDown,
  onKeyUp,
  onSelect,
  onInputClick,
  inputLang,
  inputDir,
  ...props
}: TextFieldProps) {
  return (
    <AriaTextField
      validationBehavior="aria"
      {...props}
      isInvalid={props.isInvalid ?? Boolean(errorMessage)}
      className="flex flex-col gap-2"
    >
      <Label className="text-body font-semibold text-text">{label}</Label>
      {multiline ? (
        <TextArea
          ref={inputRef}
          data-ui
          data-testid={inputTestId}
          rows={3}
          placeholder={placeholder}
          lang={inputLang}
          dir={inputDir}
          role={role}
          aria-autocomplete={ariaAutocomplete}
          aria-expanded={ariaExpanded}
          aria-controls={ariaControls}
          aria-activedescendant={ariaActiveDescendant}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onSelect={onSelect}
          onClick={onInputClick}
          className="min-h-24 w-full resize-y rounded-button border border-line-control bg-raised px-4 py-3 text-body text-text outline-hidden placeholder:text-muted data-focused:outline-3 data-focused:outline-solid data-focused:outline-offset-2 data-focused:outline-focus data-invalid:border-danger"
        />
      ) : (
        <Input
          data-ui
          data-testid={inputTestId}
          placeholder={placeholder}
          lang={inputLang}
          dir={inputDir}
          className="h-12 w-full rounded-button border border-line-control bg-raised px-4 text-body text-text outline-hidden placeholder:text-muted data-focused:outline-3 data-focused:outline-solid data-focused:outline-offset-2 data-focused:outline-focus data-invalid:border-danger"
        />
      )}
      {description && (
        <Text slot="description" className="text-label text-muted">
          {description}
        </Text>
      )}
      <FieldError className="text-label text-danger">{errorMessage}</FieldError>
    </AriaTextField>
  );
}
