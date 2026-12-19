import { useLayoutEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

function focusableChildren(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled') &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden',
  );
}

export function useModalFocus(open: boolean, onClose: () => void, initialSelector?: string) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scroll = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const initial = initialSelector ? dialog.querySelector<HTMLElement>(initialSelector) : null;
    (initial ?? dialog).focus({ preventScroll: true });

    function keepFocus(event: FocusEvent) {
      if (dialog && event.target instanceof Node && !dialog.contains(event.target)) {
        (focusableChildren(dialog)[0] ?? dialog).focus();
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const elements = focusableChildren(dialog);
      const index = elements.indexOf(document.activeElement as HTMLElement);
      const destination = event.shiftKey
        ? index <= 0
          ? elements.at(-1)
          : elements[index - 1]
        : index === elements.length - 1
          ? elements[0]
          : elements[index + 1];
      event.preventDefault();
      (destination ?? dialog).focus();
    }

    document.addEventListener('focusin', keepFocus);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('focusin', keepFocus);
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = scroll;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, initialSelector]);
  return dialogRef;
}
