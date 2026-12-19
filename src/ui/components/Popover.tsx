import { Popover as AriaPopover, composeRenderProps, type PopoverProps } from 'react-aria-components';

/** A floating surface for menus and lists: a shadow, as the brand allows on floating things, and no line. */
export function Popover(props: PopoverProps) {
  return (
    <AriaPopover
      offset={6}
      {...props}
      className={composeRenderProps(
        props.className,
        extra =>
          `z-50 min-w-(--trigger-width) overflow-auto rounded-card bg-raised p-1 text-text shadow-xl outline-hidden ${extra ?? ''}`,
      )}
    />
  );
}
