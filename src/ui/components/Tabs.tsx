import {
  Tab as AriaTab,
  TabList as AriaTabList,
  TabPanel as AriaTabPanel,
  Tabs as AriaTabs,
  composeRenderProps,
  type TabListProps,
  type TabPanelProps,
  type TabProps,
  type TabsProps,
} from 'react-aria-components';

export function Tabs({ compact, ...props }: TabsProps & { compact?: boolean }) {
  return (
    <AriaTabs
      {...props}
      className={composeRenderProps(
        props.className,
        (extra) => `flex flex-col ${compact ? 'gap-3' : 'gap-6'} ${extra ?? ''}`,
      )}
    />
  );
}

/** A soft band, not a line, holds the tabs. */
export function TabList<T extends object>({ compact, ...props }: TabListProps<T> & { compact?: boolean }) {
  return (
    <AriaTabList
      {...props}
      className={composeRenderProps(
        props.className,
        (extra) =>
          `flex max-w-full gap-1 rounded-button bg-wash p-1 forced-colors:border forced-colors:border-[ButtonBorder] ${
            compact ? 'w-full flex-nowrap' : 'w-fit flex-wrap'
          } ${extra ?? ''}`,
      )}
    />
  );
}

export function Tab({ compact, ...props }: TabProps & { compact?: boolean }) {
  return (
    <AriaTab
      {...props}
      className={composeRenderProps(
        props.className,
        (extra) =>
          `flex min-h-11 cursor-pointer items-center rounded-button text-muted outline-hidden transition-colors duration-(--ui) ease-ui data-hovered:text-text data-selected:bg-raised data-selected:font-semibold data-selected:text-text data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus forced-colors:border forced-colors:border-transparent data-selected:forced-colors:forced-color-adjust-none data-selected:forced-colors:border-[Highlight] data-selected:forced-colors:bg-[SelectedItem] data-selected:forced-colors:text-[SelectedItemText] data-disabled:forced-colors:text-[GrayText] ${
            compact ? 'flex-1 justify-center whitespace-nowrap px-2 text-label' : 'px-4 text-body'
          } ${extra ?? ''}`,
      )}
    />
  );
}

export function TabPanel(props: TabPanelProps) {
  return (
    <AriaTabPanel
      {...props}
      className={composeRenderProps(
        props.className,
        (extra) =>
          `outline-hidden motion-safe:animate-step-in data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus ${extra ?? ''}`,
      )}
    />
  );
}
