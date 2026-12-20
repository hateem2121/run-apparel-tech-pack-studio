import { type ReactNode, useLayoutEffect } from 'react';
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay, type ModalOverlayProps } from 'react-aria-components';
import { consumeSkeletonFocusRestoreTarget } from './Skeleton';

export type DialogProps = Omit<ModalOverlayProps, 'children'> & {
  /** Every dialog says what it is about; screen readers read this first. */
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  /** "wide" fits a step flow with picture cards (Plan 2, Task 7); "xl" fits multi-section modals. */
  size?: 'regular' | 'wide' | 'xl';
  /** Optional custom header rendered instead of the default Heading (should include `<Heading slot="title">`). */
  header?: ReactNode | ((close: () => void) => ReactNode);
  /** Optional id of the element describing the dialog for assistive technology. */
  'aria-describedby'?: string;
  /** Optional className overriding the inner AriaDialog layout/padding. */
  dialogClassName?: string;
  /** Optional test id placed on the modal container. */
  'data-testid'?: string;
};

const SIZES = { regular: 'max-w-lg', wide: 'max-w-3xl', xl: 'max-w-4xl' };

/**
 * A floating window: the one place a shadow is used. Escape closes it and
 * focus goes back to the button that opened it. Put it inside a
 * DialogTrigger, or control it with isOpen and onOpenChange. On a short
 * screen its content scrolls inside it.
 */
export function Dialog({
  title,
  children,
  size = 'regular',
  header,
  'aria-describedby': ariaDescribedBy,
  dialogClassName,
  'data-testid': dataTestId,
  ...overlayProps
}: DialogProps) {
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-2 sm:p-4 short:p-2 motion-safe:data-entering:animate-backdrop-in motion-safe:data-exiting:animate-backdrop-out"
    >
      <Modal
        data-testid={dataTestId}
        className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-panel bg-raised text-text shadow-2xl motion-safe:data-entering:animate-dialog-in motion-safe:data-exiting:animate-dialog-out ${SIZES[size]}`}
      >
        <AriaDialog
          aria-describedby={ariaDescribedBy}
          className={
            dialogClassName ??
            'flex min-h-0 flex-1 flex-col gap-4 p-4 outline-hidden sm:p-8 short:gap-2 short:px-5 short:py-3'
          }
        >
          {({ close }) => {
            const content = typeof children === 'function' ? children(close) : children;
            return (
              <>
                {header !== undefined ? (
                  typeof header === 'function' ? (
                    header(close)
                  ) : (
                    header
                  )
                ) : (
                  <Heading slot="title" className="shrink-0 font-display text-title font-bold short:text-subhead">
                    {title}
                  </Heading>
                )}
                {dialogClassName !== undefined ? (
                  content
                ) : (
                  <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1 short:gap-2">
                    {content}
                  </div>
                )}
              </>
            );
          }}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
