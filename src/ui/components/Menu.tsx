import { useState, type ReactNode } from 'react';
import {
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  MenuTrigger,
  composeRenderProps,
  type Key,
  type MenuItemProps,
} from 'react-aria-components';
import { Popover } from './Popover';

export type MenuProps = {
  /** The button that opens the menu, usually a Button saying "More". */
  trigger: ReactNode;
  /** Names the list for screen readers, such as "More for Trail hoodie". */
  label: string;
  onAction(key: Key): void;
  children: ReactNode;
  disabledKeys?: Iterable<Key>;
  /** Opens as soon as it appears, for a menu whose code arrived after its button was pressed. */
  defaultOpen?: boolean;
};

/**
 * A short list of actions behind one button. Arrow keys move, Enter chooses,
 * Escape closes and focus goes back to the button.
 */
export function Menu({ trigger, label, onAction, children, disabledKeys, defaultOpen }: MenuProps) {
  const [isOpen, setIsOpen] = useState(Boolean(defaultOpen));
  return (
    <MenuTrigger isOpen={isOpen} onOpenChange={setIsOpen}>
      {trigger}
      <Popover placement="bottom end">
        <AriaMenu aria-label={label} onAction={onAction} disabledKeys={disabledKeys} className="flex min-w-56 flex-col outline-hidden">
          {isOpen ? children : null}
        </AriaMenu>
      </Popover>
    </MenuTrigger>
  );
}

/** One action, at least 44px tall. */
export function MenuItem(props: MenuItemProps) {
  return (
    <AriaMenuItem
      {...props}
      className={composeRenderProps(
        props.className,
        extra =>
          `flex min-h-11 cursor-pointer items-center gap-3 rounded-button px-3 text-body text-text outline-hidden data-focused:bg-wash data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:-outline-offset-2 data-focus-visible:outline-focus data-disabled:cursor-not-allowed data-disabled:opacity-50 ${extra ?? ''}`,
      )}
    />
  );
}
