import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay, type ModalOverlayProps } from 'react-aria-components';
import { Button } from './Button';
import { SkeletonFocusRestorer } from './Skeleton';

export type ResponsiveDialogProps = Omit<ModalOverlayProps, 'children'> & {
  /** Every dialog says what it is about; screen readers read this first. */
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** "wide" fits a step flow with picture cards (Plan 2, Task 7). */
  size?: 'regular' | 'wide';
};

const SIZES = { regular: 'sm:max-w-lg', wide: 'sm:max-w-3xl' };

/**
 * A single modal container styled purely with CSS breakpoints: a full-height
 * right-edge sheet below 640px and a centred rounded dialog at 640px and above.
 * Keeping one ModalOverlay/Modal/Dialog tree ensures crossing 640px never
 * unmounts inner wizard state, form inputs, focus, or scroll position.
 */
export function ResponsiveDialog({
  title,
  children,
  size = 'regular',
  isDismissable = true,
  ...overlayProps
}: ResponsiveDialogProps) {
  return (
    <ModalOverlay
      {...overlayProps}
      isDismissable={isDismissable}
      className="fixed inset-0 z-50 flex justify-end bg-scrim sm:items-center sm:justify-center sm:p-4 short:p-2 motion-safe:data-entering:animate-backdrop-in motion-safe:data-exiting:animate-backdrop-out"
    >
      <Modal
        className={`flex w-full flex-col overflow-hidden bg-raised text-text shadow-2xl max-sm:h-dvh max-sm:motion-safe:data-entering:animate-sheet-in max-sm:motion-safe:data-exiting:animate-sheet-out sm:max-h-[calc(100dvh-2rem)] sm:rounded-panel sm:motion-safe:data-entering:animate-dialog-in sm:motion-safe:data-exiting:animate-dialog-out short:max-h-[92dvh] ${SIZES[size]}`}
      >
        <AriaDialog className="flex min-h-0 flex-1 flex-col outline-hidden">
          {({ close }) => (
            <>
              <SkeletonFocusRestorer />
              <div className="flex shrink-0 items-center justify-between gap-4 px-safe-6 pt-safe-4 pb-2 sm:px-8 sm:pt-8 sm:pb-2 short:px-safe-5 short:pt-safe-3 short:pb-1">
                <Heading slot="title" className="font-display text-title font-bold short:text-subhead">
                  {title}
                </Heading>
                <Button variant="quiet" aria-label="Close" onPress={close} className="px-0 sm:hidden">
                  <X aria-hidden className="size-6" />
                </Button>
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-safe-6 pt-2 sm:px-8 short:px-safe-5 short:pt-1">
                {typeof children === 'function' ? children(close) : children}
              </div>
            </>
          )}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
