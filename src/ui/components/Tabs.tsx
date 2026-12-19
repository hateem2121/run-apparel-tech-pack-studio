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

export function Tabs(props: TabsProps) {
  return (
    <AriaTabs
      {...props}
      className={composeRenderProps(props.className, (extra) => `flex flex-col gap-6 ${extra ?? ''}`)}
    />
  );
}

/** A soft band, not a line, holds the tabs. */
export function TabList<T extends object>(props: TabListProps<T>) {
  return (
    <AriaTabList
      {...props}
      className={composeRenderProps(
        props.className,
        (extra) => `flex w-fit max-w-full flex-wrap gap-1 rounded-button bg-wash p-1 ${extra ?? ''}`,
      )}
    />
  );
}

export function Tab(props: TabProps) {
  return (
    <AriaTab
      {...props}
      className={composeRenderProps(
        props.className,
        (extra) =>
          `flex min-h-11 cursor-pointer items-center rounded-button px-4 text-body text-muted outline-hidden transition-colors duration-(--ui) ease-ui data-hovered:text-text data-selected:bg-raised data-selected:font-semibold data-selected:text-text data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus ${extra ?? ''}`,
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
          `outline-hidden data-focus-visible:outline-3 data-focus-visible:outline-solid data-focus-visible:outline-focus ${extra ?? ''}`,
      )}
    />
  );
}
