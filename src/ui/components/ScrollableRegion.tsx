import { type ComponentPropsWithRef, useCallback, useEffect, useRef, useState } from 'react';

export type ScrollableRegionProps = Omit<ComponentPropsWithRef<'section'>, 'role' | 'tabIndex' | 'aria-label'> & {
  'aria-label': string;
  /**
   * Optional CSS selector for a sticky leading column (e.g. `"th.sticky"`).
   * When provided, its rendered width is measured with `ResizeObserver` and
   * applied as inline `scroll-padding-inline-start` plus `--scroll-offset-gap`
   * (WCAG 2.2 SC 2.4.11, Technique C43), falling back to
   * `calc(var(--sticky-table-col) + var(--scroll-offset-gap))`.
   */
  stickyStartSelector?: string;
};

const FALLBACK_STICKY_START_PADDING = 'calc(var(--sticky-table-col) + var(--scroll-offset-gap))';

/**
 * Keyboard-accessible scrollable viewport (WCAG 2.2 SC 2.1.1 G202 & SC 1.3.1 ARIA20).
 * Adds `tabIndex={0}` only when content actually overflows horizontally or vertically,
 * avoiding unnecessary Tab stops when everything fits, and supports four-way arrow panning.
 */
export function ScrollableRegion({
  ref,
  className,
  style,
  stickyStartSelector,
  onKeyDown,
  children,
  ...props
}: ScrollableRegionProps) {
  const regionRef = useRef<HTMLElement | null>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [stickyPadding, setStickyPadding] = useState(FALLBACK_STICKY_START_PADDING);

  const assignRef = useCallback(
    (node: HTMLElement | null) => {
      regionRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  useEffect(() => {
    const region = regionRef.current;
    if (!region) return;

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            measure();
          })
        : null;

    const measure = () => {
      const overflowing = region.scrollWidth > region.clientWidth + 1 || region.scrollHeight > region.clientHeight + 1;
      setIsOverflowing((prev) => (prev === overflowing ? prev : overflowing));

      if (stickyStartSelector) {
        if (!resizeObserver) {
          setStickyPadding((prev) => (prev === FALLBACK_STICKY_START_PADDING ? prev : FALLBACK_STICKY_START_PADDING));
          return;
        }
        const stickyEl = region.querySelector(stickyStartSelector);
        const measuredWidth = stickyEl ? Math.ceil(stickyEl.getBoundingClientRect().width) : 0;
        const nextPadding =
          measuredWidth > 0 ? `calc(${measuredWidth}px + var(--scroll-offset-gap))` : FALLBACK_STICKY_START_PADDING;
        setStickyPadding((prev) => (prev === nextPadding ? prev : nextPadding));
      }
    };

    const observeChildren = () => {
      if (!resizeObserver) return;
      resizeObserver.disconnect();
      resizeObserver.observe(region);
      for (const child of Array.from(region.children)) {
        resizeObserver.observe(child);
      }
      if (stickyStartSelector) {
        const stickyEl = region.querySelector(stickyStartSelector);
        if (stickyEl) {
          resizeObserver.observe(stickyEl);
        }
      }
    };

    observeChildren();
    measure();

    const mutationObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            observeChildren();
            measure();
          })
        : null;

    mutationObserver?.observe(region, { childList: true });

    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [stickyStartSelector]);

  const mergedStyle = stickyStartSelector ? { scrollPaddingInlineStart: stickyPadding, ...style } : style;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: landmark <section> receives tabIndex={0} only when overflowing and supports WCAG 2.2 SC 2.1.1 G202 arrow-key scrolling
    <section
      {...props}
      ref={assignRef}
      data-scrollable-region=""
      style={mergedStyle}
      tabIndex={isOverflowing ? 0 : undefined}
      className={[
        'overflow-auto outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || !isOverflowing || event.target !== event.currentTarget) {
          return;
        }
        const region = event.currentTarget;
        const stepX = Math.max(40, Math.round(region.clientWidth / 4));
        const stepY = Math.max(40, Math.round(region.clientHeight / 4));
        switch (event.key) {
          case 'ArrowLeft':
            if (region.scrollWidth > region.clientWidth + 1) {
              event.preventDefault();
              region.scrollLeft -= stepX;
            }
            break;
          case 'ArrowRight':
            if (region.scrollWidth > region.clientWidth + 1) {
              event.preventDefault();
              region.scrollLeft += stepX;
            }
            break;
          case 'ArrowUp':
            if (region.scrollHeight > region.clientHeight + 1) {
              event.preventDefault();
              region.scrollTop -= stepY;
            }
            break;
          case 'ArrowDown':
            if (region.scrollHeight > region.clientHeight + 1) {
              event.preventDefault();
              region.scrollTop += stepY;
            }
            break;
        }
      }}
    >
      {children}
    </section>
  );
}
