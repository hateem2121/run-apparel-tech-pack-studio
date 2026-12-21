import { Button } from './Button';
import { Dialog } from './Dialog';

export type ConfirmDialogProps = {
  isOpen: boolean;
  title: string;
  itemName?: string;
  warningText: string;
  isPending?: boolean;
  confirmLabel?: string;
  pendingLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'danger' | 'primary';
  onConfirm(): void;
  onCancel(): void;
};

/**
 * Shared destructive confirmation dialog built on top of the accessible React Aria Dialog.
 * Escape cancels when not pending, and focus returns to the triggering control on close.
 */
export function ConfirmDialog({
  isOpen,
  title,
  itemName,
  warningText,
  isPending = false,
  confirmLabel = 'Remove permanently',
  pendingLabel = 'Removing…',
  cancelLabel = 'Cancel',
  confirmVariant = 'danger',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Dialog
      title={title}
      isOpen={isOpen}
      isDismissable={!isPending}
      isKeyboardDismissDisabled={isPending}
      onOpenChange={(open) => {
        if (!open && !isPending) {
          onCancel();
        }
      }}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 text-label text-muted">
          {itemName && (
            <p className="m-0">
              <strong className="font-semibold text-text [overflow-wrap:anywhere]">{itemName}</strong>
            </p>
          )}
          <p className="m-0">{warningText}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" autoFocus isDisabled={isPending} onPress={onCancel}>
            {cancelLabel}
          </Button>
          <Button variant={confirmVariant} isDisabled={isPending} onPress={onConfirm}>
            {isPending ? pendingLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
