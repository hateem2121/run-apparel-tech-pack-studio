import type { ReactNode } from 'react';
import { Button } from './Button';

export type EmptyStateProps = {
  /** A drawing; it gets role="img" and this name. */
  picture: ReactNode;
  pictureLabel: string;
  /** One sentence that says where the person is. */
  message: string;
  actionLabel: string;
  onAction(): void;
  secondaryActionLabel?: string;
  onSecondaryAction?(): void;
  /** Optional short extra, such as the three steps of a new pack. */
  children?: ReactNode;
  testId?: string;
};

/** For a place with nothing in it yet: a picture, one sentence and the one thing to do. */
export function EmptyState({
  picture,
  pictureLabel,
  message,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  children,
  testId,
}: EmptyStateProps) {
  return (
    <section data-testid={testId} className="flex flex-col items-center gap-6 rounded-panel bg-surface px-6 py-12 text-center">
      <div role="img" aria-label={pictureLabel} className="flex size-28 items-center justify-center text-text">
        {picture}
      </div>
      <h2 className="max-w-md font-display text-[22px] font-bold text-text">{message}</h2>
      {children}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button variant="primary" onPress={onAction}>
          {actionLabel}
        </Button>
        {secondaryActionLabel && onSecondaryAction && (
          <Button onPress={onSecondaryAction}>
            {secondaryActionLabel}
          </Button>
        )}
      </div>
    </section>
  );
}
