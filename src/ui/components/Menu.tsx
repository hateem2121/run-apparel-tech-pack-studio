import { Check } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import {
  Menu as AriaMenu,
  MenuItem as AriaMenuItem,
  composeRenderProps,
  type Key,
  type MenuItemProps,
  MenuTrigger,
  type Selection,
  type SelectionMode,
} from 'react-aria-components';
import { Popover } from './Popover';

export type MenuProps = {
  /** The button that opens the menu, usually a Button saying "More". */
  trigger: ReactNode;
  /** Names the list for screen readers, such as "More for Trail hoodie". */
  label: string;
  onAction?: (key: Key) => void;
  children: ReactNode;
  disabledKeys?: Iterable<Key>;
  selectionMode?: SelectionMode;
  selectedKeys?: 'all' | Iterable<Key>;
  onSelectionChange?: (keys: Selection) => void;
  disallowEmptySelection?: boolean;
  /** Opens as soon as it appears, for a menu whose code arrived after its button was pressed. */
  defaultOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  /** Fires after the Popover finishes its exit animation and unmounts. */
  onCloseComplete?: () => void;
  /** Optional compact header shown above menu items inside the popover. */
  header?: ReactNode;
  /** Optional short note shown below menu items inside the popover. */
  footer?: ReactNode;
};

function PopoverUnmountNotifier({ onUnmount }: { onUnmount: () => void }) {
  const callbackRef = useRef(onUnmount);
  callbackRef.current = onUnmount;
  useEffect(() => () => callbackRef.current(), []);
  return null;
}

/**
 * A short list of actions behind one button. Arrow keys move, Enter chooses,
 * Escape closes and focus goes back to the button.
 */
export function Menu({
  trigger,
  label,
  onAction,
  children,
  disabledKeys,
  selectionMode,
  selectedKeys,
  onSelectionChange,
  disallowEmptySelection,
  defaultOpen,
  onOpenChange,
  onCloseComplete,
  header,
  footer,
}: MenuProps) {
  return (
    <MenuTrigger defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {trigger}
      <Popover placement="bottom end">
        {onCloseComplete ? <PopoverUnmountNotifier onUnmount={onCloseComplete} /> : null}
        {header ? (
          <div className="border-b border-line px-3 py-1.5 text-meta font-medium text-muted">{header}</div>
        ) : null}
        <AriaMenu
          aria-label={label}
          onAction={onAction}
          disabledKeys={disabledKeys}
          selectionMode={selectionMode}
          selectedKeys={selectedKeys}
          onSelectionChange={onSelectionChange}
          disallowEmptySelection={disallowEmptySelection}
          className="flex min-w-56 flex-col outline-hidden"
        >
          {children}
        </AriaMenu>
        {footer ? <div className="border-t border-line px-3 py-2 text-meta text-muted">{footer}</div> : null}
      </Popover>
    </MenuTrigger>
  );
}

/** One action, at least 44px tall. */
export function MenuItem({ children, ...props }: MenuItemProps) {
  return (
    <AriaMenuItem
      {...props}
      className={composeRenderProps(
        props.className,
        (extra) =>
          `flex min-h-11 cursor-pointer items-center gap-3 rounded-button px-3 text-body text-text outline-hidden data-focused:bg-wash data-focus-visible:outline-2 data-focus-visible:outline-solid data-focus-visible:-outline-offset-2 data-focus-visible:outline-focus data-disabled:cursor-not-allowed data-disabled:opacity-50 ${extra ?? ''}`,
      )}
    >
      {composeRenderProps(children, (content, { isSelected }) => (
        <>
          {content}
          {isSelected && <Check aria-hidden className="ml-auto size-4 shrink-0 text-accent" />}
        </>
      ))}
    </AriaMenuItem>
  );
}
