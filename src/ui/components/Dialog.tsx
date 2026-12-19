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
      className="fixed inset-0 z-50 flex items-center justify-center bg-text/40 p-2 sm:p-4 short:p-2 motion-safe:data-entering:animate-backdrop-in motion-safe:data-exiting:animate-backdrop-out"
    >
      <Modal className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-panel bg-raised text-text shadow-2xl motion-safe:data-entering:animate-dialog-in motion-safe:data-exiting:animate-dialog-out ${SIZES[size]}`}>
        <AriaDialog className="flex min-h-0 flex-1 flex-col gap-4 p-4 outline-hidden sm:p-8 short:gap-2 short:px-5 short:py-3">
          {({ close }) => (
            <>
              <Heading slot="title" className="shrink-0 font-display text-[22px] font-bold short:text-[18px]">
                {title}
              </Heading>
              <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 short:gap-2">
                {typeof children === 'function' ? children(close) : children}
              </div>
            </>
          )}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
