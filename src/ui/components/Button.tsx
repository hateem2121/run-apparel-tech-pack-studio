import type { Ref } from 'react';
import {
  Button as AriaButton,
  type ButtonProps as AriaButtonProps,
  ToggleButton as AriaToggleButton,
  type ToggleButtonProps as AriaToggleButtonProps,
  composeRenderProps,
} from 'react-aria-components';

type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'link' | 'danger';

export type ButtonProps = AriaButtonProps & {
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  /** "small" sets 15px text for bars like the header; "compact" sets 13px text for dense toolbars; all sizes stay 44px tall. */
  size?: 'regular' | 'small' | 'compact';
  /** Sets `aria-expanded` for disclosure buttons toggling an adjacent region. */
  isExpanded?: boolean;
};

export type ToggleButtonProps = AriaToggleButtonProps & {
  variant?: ButtonVariant;
  /** "small" sets 15px text for bars like the header; "compact" sets 13px text for dense toolbars; all sizes stay 44px tall. */
  size?: 'regular' | 'small' | 'compact';
};

const BASE =
  'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-button font-semibold ' +
  'outline-hidden transition-[background-color,opacity,transform] duration-(--ui) ease-ui ' +
  'data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-offset-2 data-focus-visible:outline-focus ' +
  'data-disabled:cursor-not-allowed data-disabled:opacity-50 ' +
  'data-disabled:forced-colors:border-[GrayText] data-disabled:forced-colors:text-[GrayText] data-disabled:forced-colors:opacity-100 ' +
  'motion-safe:data-pressed:scale-[0.96]';

const SIZES = {
  regular: 'gap-2 px-5 text-body',
  small: 'gap-2 px-3 text-label',
  compact: 'gap-1.5 px-2.5 text-meta whitespace-nowrap',
};

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border border-transparent bg-btn-bg text-btn-text data-hovered:opacity-90 forced-colors:border-[ButtonBorder]',
  secondary: 'border border-line-control bg-raised text-text data-hovered:bg-wash forced-colors:border-[ButtonBorder]',
  quiet: 'border border-transparent bg-transparent text-text data-hovered:bg-wash forced-colors:border-[ButtonBorder]',
  /** Reads as a link: underlined, no side padding, still 44px tall. */
  link: 'bg-transparent text-text underline underline-offset-4 decoration-line-control data-hovered:decoration-text',
  danger: 'border border-danger bg-raised text-danger data-hovered:bg-wash forced-colors:border-[ButtonBorder]',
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
      className={composeRenderProps(className, (extra) =>
        [
          BASE,
          variant === 'link' ? (size === 'small' ? 'text-label' : 'text-body') : SIZES[size],
          VARIANTS[variant],
          extra,
        ]
          .filter(Boolean)
          .join(' '),
      )}
    />
  );
}

/**
 * Accessible toggle button exposing `aria-pressed` semantics via react-aria-components.
 */
export function ToggleButton({ variant = 'secondary', size = 'regular', className, ...props }: ToggleButtonProps) {
  return (
    <AriaToggleButton
      {...props}
      data-variant={variant}
      className={composeRenderProps(className, (extra) =>
        [
          BASE,
          variant === 'link' ? (size === 'small' ? 'text-label' : 'text-body') : SIZES[size],
          VARIANTS[variant],
          extra,
        ]
          .filter(Boolean)
          .join(' '),
      )}
    />
  );
}
