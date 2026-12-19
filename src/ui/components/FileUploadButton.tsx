import { useRef, type ReactNode } from 'react';
import { Button, type ButtonProps } from './Button';

export type FileUploadButtonProps = Omit<ButtonProps, 'onPress' | 'children'> & {
  accept?: string;
  multiple?: boolean;
  onFilesSelected(files: File[]): void;
  children: ReactNode;
};

/**
 * Accessible file-upload trigger pairing the shared React Aria `Button` (with its
 * 3px `--color-focus` outline) with a hidden `<input type="file">`. Triggers the
 * native picker synchronously inside `onPress` to preserve browser user activation.
 */
export function FileUploadButton({
  accept,
  multiple,
  isDisabled,
  onFilesSelected,
  children,
  ...buttonProps
}: FileUploadButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={isDisabled}
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
        onChange={event => {
          const files = event.target.files ? Array.from(event.target.files) : [];
          event.target.value = '';
          if (files.length > 0) {
            onFilesSelected(files);
          }
        }}
      />
      <Button
        {...buttonProps}
        isDisabled={isDisabled}
        onPress={() => inputRef.current?.click()}
      >
        {children}
      </Button>
    </>
  );
}
