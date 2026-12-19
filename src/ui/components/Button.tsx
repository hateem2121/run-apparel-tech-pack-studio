import { Button as AriaButton, composeRenderProps, type ButtonProps as AriaButtonProps } from 'react-aria-components';

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'link';

export type ButtonProps = AriaButtonProps & {
  variant?: ButtonVariant;
  /** "small" sets 15px text for bars like the header; both sizes stay 44px tall. */
  size?: 'regular' | 'small';
  /** Sets `aria-expanded` for disclosure buttons toggling an adjacent region. */
  isExpanded?: boolean;
};

const BASE =
  'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-button font-semibold ' +
  'outline-hidden transition-[background-color,transform] duration-(--ui) ease-ui ' +
  'data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-focus ' +
  'data-disabled:cursor-not-allowed data-disabled:opacity-50 motion-safe:data-pressed:scale-[0.96]';

const SIZES = {
  regular: 'px-5 text-body',
  small: 'px-3 text-[15px]',
};

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-btn-bg text-btn-text data-hovered:opacity-90',
  secondary: 'border border-line-control bg-raised text-text data-hovered:bg-wash',
  quiet: 'bg-transparent text-text data-hovered:bg-wash',
  /** Reads as a link: underlined, no side padding, still 44px tall. */
  link: 'bg-transparent text-text underline underline-offset-4 decoration-line-control data-hovered:decoration-text',
};

/**
 * At least 44 × 44px. Only "primary" is the screen's main action; use one per
 * screen. Extra classes should not set display or text size; wrap the button
 * to hide it, and use `size` for text.
 */
export function Button({ variant = 'secondary', size = 'regular', isExpanded, className, ...props }: ButtonProps) {
  return (
    <AriaButton
      aria-expanded={isExpanded}
      {...props}
      data-variant={variant}
      className={composeRenderProps(className, extra =>
        [BASE, variant === 'link' ? (size === 'small' ? 'text-[15px]' : 'text-body') : SIZES[size], VARIANTS[variant], extra].filter(Boolean).join(' '),
      )}
    />
  );
}
