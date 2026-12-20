import { X } from 'lucide-react';
import { type ReactNode, useLayoutEffect } from 'react';
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay, type ModalOverlayProps } from 'react-aria-components';
import { Button } from './Button';
import { consumeSkeletonFocusRestoreTarget } from './Skeleton';

export type SheetProps = Omit<ModalOverlayProps, 'children'> & {
  /** Every drawer says what it is about; screen readers read this first. */
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** "wide" fits a three-step flow; "narrow" fits a list such as alerts. */
  width?: 'narrow' | 'wide';
};

const WIDTHS = { narrow: 'sm:max-w-md', wide: 'sm:max-w-xl' };

/**
 * A drawer from the right edge, full width on phones. Escape or "Close" shuts
 * it and focus goes back to the button that opened it. Put it inside a
 * DialogTrigger, or control it with isOpen and onOpenChange.
 */
export function Sheet({ title, children, width = 'narrow', ...overlayProps }: SheetProps) {
  const isOpen = overlayProps.isOpen !== false;

  useLayoutEffect(() => {
    if (!isOpen) return;
    const target = consumeSkeletonFocusRestoreTarget();
    if (!target) return;
    return () => {
      window.requestAnimationFrame(() => {
        if (target.isConnected && (!document.activeElement || document.activeElement === document.body)) {
          target.focus({ preventScroll: true });
        }
      });
    };
  }, [isOpen]);

  return (
    <ModalOverlay
      {...overlayProps}
      isDismissable
      className="fixed inset-0 z-50 flex justify-end bg-scrim motion-safe:data-entering:animate-backdrop-in motion-safe:data-exiting:animate-backdrop-out"
    >
      <Modal
        className={`flex h-dvh w-full flex-col bg-raised text-text shadow-2xl motion-safe:data-entering:animate-sheet-in motion-safe:data-exiting:animate-sheet-out ${WIDTHS[width]}`}
      >
        <AriaDialog className="flex min-h-0 flex-1 flex-col outline-hidden">
          {({ close }) => (
            <>
              <div className="flex items-center justify-between gap-4 px-safe-6 pt-safe-4 pb-2 short:px-safe-4 short:pt-safe-2 short:pb-2">
                <Heading slot="title" className="font-display text-title font-bold short:text-subhead">
                  {title}
                </Heading>
                <Button variant="quiet" aria-label="Close" onPress={close} className="px-0">
                  <X aria-hidden className="size-6" />
                </Button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-safe-6 pt-2 pb-safe-8 short:gap-3 short:px-safe-4 short:pb-safe-3">
                {typeof children === 'function' ? children(close) : children}
              </div>
            </>
          )}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
