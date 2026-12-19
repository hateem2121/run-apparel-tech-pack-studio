import type { ReactNode } from 'react';
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay, type ModalOverlayProps } from 'react-aria-components';

export type DialogProps = Omit<ModalOverlayProps, 'children'> & {
  /** Every dialog says what it is about; screen readers read this first. */
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** "wide" fits a step flow with picture cards (Plan 2, Task 7). */
  size?: 'regular' | 'wide';
};

const SIZES = { regular: 'max-w-lg', wide: 'max-w-3xl' };

/**
 * A floating window: the one place a shadow is used. Escape closes it and
 * focus goes back to the button that opened it. Put it inside a
 * DialogTrigger, or control it with isOpen and onOpenChange. On a short
 * screen its content scrolls inside it.
 */
export function Dialog({ title, children, size = 'regular', ...overlayProps }: DialogProps) {
  return (
    <ModalOverlay
      {...overlayProps}
      className="fixed inset-0 z-50 flex items-center justify-center bg-text/40 p-4 motion-safe:data-entering:animate-backdrop-in motion-safe:data-exiting:animate-backdrop-out"
    >
      <Modal className={`flex max-h-[calc(100dvh-2rem)] w-full flex-col rounded-panel bg-raised text-text shadow-2xl motion-safe:data-entering:animate-dialog-in motion-safe:data-exiting:animate-dialog-out ${SIZES[size]}`}>
        <AriaDialog className="flex min-h-0 flex-col gap-4 overflow-y-auto p-8 outline-hidden">
          {({ close }) => (
            <>
              <Heading slot="title" className="font-display text-[22px] font-bold">
                {title}
              </Heading>
              {typeof children === 'function' ? children(close) : children}
            </>
          )}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
