import { cloneElement, type ReactElement, type ReactNode, useEffect, useState } from 'react';
import type { Key, Selection, SelectionMode } from 'react-aria-components';

type MenuModule = typeof import('./Menu');
let menuModule: Promise<MenuModule> | null = null;
const loadMenu = () => (menuModule ??= import('./Menu'));

type DeferredMenuItem = { id: string; textValue: string; content: ReactNode };

export type DeferredMenuProps = {
  /** The button that opens the menu; it is shown at once. */
  trigger: ReactElement<{ onPress?: () => void }>;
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
 * A Menu whose code is asked for once the browser is idle after the first
 * paint, or at the first press, whichever comes first. The editor's first
 * screen then does not wait for the menu and popover code (Plan 3, Task 2:
 * the phone speed check charged that code to the largest paint).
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

  useEffect(() => {
    if (menu) return;
    let current = true;
    const start = () =>
      loadMenu().then(
        (module) => {
          if (current) setMenu(module);
        },
        () => undefined,
      );
    const idle =
      typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback(start, { timeout: 300 })
        : undefined;
    const timer = idle === undefined ? window.setTimeout(start, 50) : undefined;
    return () => {
      current = false;
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [menu]);

  if (!menu) {
    return cloneElement(trigger, {
      onPress: () => {
        setOpenWhenReady(true);
        void loadMenu().then(
          (module) => setMenu(module),
          () => undefined,
        );
      },
    });
  }

  const { Menu, MenuItem } = menu;
  return (
    <Menu
      trigger={trigger}
      label={label}
      onAction={onAction}
      disabledKeys={disabledKeys}
      selectionMode={selectionMode}
      selectedKeys={selectedKeys}
      onSelectionChange={onSelectionChange}
      disallowEmptySelection={disallowEmptySelection}
      defaultOpen={openWhenReady}
    >
      {items.map((item) => (
        <MenuItem key={item.id} id={item.id} textValue={item.textValue}>
          {item.content}
        </MenuItem>
      ))}
    </Menu>
  );
}
