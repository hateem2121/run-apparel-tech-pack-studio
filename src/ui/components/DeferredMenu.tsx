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
let resolvedMenuModule: MenuModule | null = null;
const loadMenu = () =>
  (menuModule ??= import('./Menu')
    .then((module) => {
      resolvedMenuModule = module;
      return module;
    })
    .catch((error) => {
      menuModule = null;
      throw error;
    }));

type DeferredMenuItem = { id: string; textValue: string; content: ReactNode };

export type DeferredMenuProps = {
  /** The button that opens the menu; it is shown at once. */
  trigger: ReactElement<{
    onPress?: () => void;
    onPressStart?: () => void;
    onPressEnd?: () => void;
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
  header?: ReactNode;
  footer?: ReactNode;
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
  header,
  footer,
}: DeferredMenuProps) {
  const [menu, setMenu] = useState<MenuModule | null>(() => resolvedMenuModule);
  const [openWhenReady, setOpenWhenReady] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const restoreFocusRef = useRef(false);
  const restorePassiveFocusRef = useRef(false);
  const openWhenReadyRef = useRef(false);
  const pressingRef = useRef(false);
  const pendingModuleRef = useRef<MenuModule | null>(null);
  const pressEndTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pressEndTimerRef.current !== null) {
        window.clearTimeout(pressEndTimerRef.current);
        pressEndTimerRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!menu || !restorePassiveFocusRef.current) return;
    restorePassiveFocusRef.current = false;
    if (!openWhenReadyRef.current) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [menu]);

  const commitMenu = (module: MenuModule) => {
    if (!mountedRef.current) return;
    pendingModuleRef.current = null;
    restorePassiveFocusRef.current = triggerRef.current !== null && document.activeElement === triggerRef.current;
    setMenu(module);
  };

  const hydrateMenu = () => {
    void loadMenu().then(
      (module) => {
        if (!mountedRef.current) return;
        // Avoid unmounting the placeholder trigger between pointerdown and click/onPress.
        if (pressingRef.current && !openWhenReadyRef.current) {
          pendingModuleRef.current = module;
          return;
        }
        commitMenu(module);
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
        // Warm the Menu chunk on hover without swapping the placeholder button mid-click.
        void loadMenu().catch(() => undefined);
      },
      onPressStart: () => {
        if (pressEndTimerRef.current !== null) {
          window.clearTimeout(pressEndTimerRef.current);
          pressEndTimerRef.current = null;
        }
        pressingRef.current = true;
        hydrateMenu();
      },
      onPressEnd: () => {
        pressingRef.current = false;
        if (pendingModuleRef.current && !openWhenReadyRef.current) {
          pressEndTimerRef.current = window.setTimeout(() => {
            pressEndTimerRef.current = null;
            if (!mountedRef.current || pressingRef.current || openWhenReadyRef.current) return;
            const pending = pendingModuleRef.current;
            if (pending) {
              commitMenu(pending);
            }
          }, 0);
        }
      },
      onPress: () => {
        if (pressEndTimerRef.current !== null) {
          window.clearTimeout(pressEndTimerRef.current);
          pressEndTimerRef.current = null;
        }
        pressingRef.current = false;
        restoreFocusRef.current = true;
        openWhenReadyRef.current = true;
        setOpenWhenReady(true);
        if (pendingModuleRef.current) {
          commitMenu(pendingModuleRef.current);
        } else {
          hydrateMenu();
        }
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
      header={header}
      footer={footer}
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
