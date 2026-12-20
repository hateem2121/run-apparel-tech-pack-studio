import { Popover as AriaPopover, composeRenderProps, type PopoverProps } from 'react-aria-components';

/** A floating surface for menus and lists: a shadow, as the brand allows on floating things, and no line. */
export function Popover(props: PopoverProps) {
  return (
    <AriaPopover
      offset={6}
      {...props}
      className={composeRenderProps(
        props.className,
        (extra) =>
          `z-50 min-w-(--trigger-width) overflow-auto rounded-card bg-raised p-1 text-text shadow-xl outline-hidden data-[placement=bottom]:origin-top data-[placement=bottom]:[--popover-enter-transform:translateY(-4px)_scale(0.98)] data-[placement=top]:origin-bottom data-[placement=top]:[--popover-enter-transform:translateY(4px)_scale(0.98)] data-[placement=left]:origin-right data-[placement=left]:[--popover-enter-transform:translateX(4px)_scale(0.98)] data-[placement=right]:origin-left data-[placement=right]:[--popover-enter-transform:translateX(-4px)_scale(0.98)] motion-safe:data-entering:animate-popover-in motion-safe:data-exiting:animate-popover-out ${extra ?? ''}`,
      )}
    />
  );
}
