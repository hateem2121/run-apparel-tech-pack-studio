import {
  cloneElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Key, Selection, SelectionMode } from 'react-aria-components';

type MenuModule = typeof import('./Menu');
let menuModule: Promise<MenuModule> | null = null;
const loadMenu = () =>
  (menuModule ??= import('./Menu').catch((error) => {
    menuModule = null;
    throw error;
  }));

type DeferredMenuItem = { id: string; textValue: string; content: ReactNode };

export type DeferredMenuProps = {
  /** The button that opens the menu; it is shown at once. */
  trigger: ReactElement<{
    onPress?: () => void;
    onFocus?: () => void;
    onHoverStart?: () => void;
    ref?: Ref<HTMLButtonElement>;
    'aria-haspopup'?: 'menu';
    'aria-expanded'?: boolean;
  }>;
  label: string;
  items: DeferredMenuItem[];
  onAction?(key: Key): void;
  disabledKeys?: Iterable<Key>;
  selectionMode?: SelectionMode;
  selectedKeys?: 'all' | Iterable<Key>;
  onSelectionChange?: (keys: Selection) => void;
  disallowEmptySelection?: boolean;
};

/**
 * A Menu whose code is loaded on first focus, hover, or press of its trigger.
 * The editor's first screen does not download or evaluate the menu and popover
 * code until the user interacts with a menu trigger.
 */
export function DeferredMenu({
  trigger,
  label,
  items,
  onAction,
  disabledKeys,
  selectionMode,
  selectedKeys,
  onSelectionChange,
  disallowEmptySelection,
}: DeferredMenuProps) {
  const [menu, setMenu] = useState<MenuModule | null>(null);
  const [openWhenReady, setOpenWhenReady] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const restoreFocusRef = useRef(false);
  const restorePassiveFocusRef = useRef(false);
  const openWhenReadyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (!menu || !restorePassiveFocusRef.current) return;
    restorePassiveFocusRef.current = false;
    if (!openWhenReadyRef.current) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [menu]);

  const hydrateMenu = () => {
    void loadMenu().then(
      (module) => {
        if (!mountedRef.current) return;
        restorePassiveFocusRef.current = triggerRef.current !== null && document.activeElement === triggerRef.current;
        setMenu(module);
      },
      () => undefined,
    );
  };

  if (!menu) {
    return cloneElement(trigger, {
      ref: triggerRef,
      'aria-haspopup': 'menu',
      'aria-expanded': false,
      onFocus: () => {
        hydrateMenu();
      },
      onHoverStart: () => {
        hydrateMenu();
      },
      onPress: () => {
        restoreFocusRef.current = true;
        openWhenReadyRef.current = true;
        setOpenWhenReady(true);
        hydrateMenu();
      },
    });
  }

  const { Menu, MenuItem } = menu;
  return (
    <Menu
      trigger={cloneElement(trigger, { ref: triggerRef })}
      label={label}
      onAction={onAction}
      disabledKeys={disabledKeys}
      selectionMode={selectionMode}
      selectedKeys={selectedKeys}
      onSelectionChange={onSelectionChange}
      disallowEmptySelection={disallowEmptySelection}
      defaultOpen={openWhenReady}
      onCloseComplete={() => {
        if (!restoreFocusRef.current) return;
        restoreFocusRef.current = false;
        openWhenReadyRef.current = false;
        // The placeholder trigger unmounted when the real Menu loaded, so restore focus after Popover unmounts.
        window.requestAnimationFrame(() => {
          if (
            triggerRef.current?.isConnected &&
            (!document.activeElement || document.activeElement === document.body)
          ) {
            triggerRef.current.focus({ preventScroll: true });
          }
        });
      }}
    >
      {items.map((item) => (
        <MenuItem key={item.id} id={item.id} textValue={item.textValue}>
          {item.content}
        </MenuItem>
      ))}
    </Menu>
  );
}
