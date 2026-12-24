import { type ComponentPropsWithRef, useCallback, useEffect, useRef, useState } from 'react';

type ScrollFadeSurface = 'surface' | 'wash' | 'bg';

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
  /** Surface color the edge fades blend into. Defaults to 'surface'. */
  fadeSurface?: ScrollFadeSurface;
  /** Show a subtle right-aligned scroll hint above the region when horizontal overflow exists. */
  showScrollHint?: boolean;
  /** Custom copy for the horizontal scroll hint. */
  scrollHintText?: string;
};

type ScrollMetricsSnapshot = {
  isOverflowing: boolean;
  overflowsX: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
};

export function measureScrollState(
  region: Pick<HTMLElement, 'scrollLeft' | 'scrollWidth' | 'clientWidth' | 'scrollHeight' | 'clientHeight'>,
): ScrollMetricsSnapshot {
  const overflowsX = region.scrollWidth > region.clientWidth + 1;
  const overflowsY = region.scrollHeight > region.clientHeight + 1;
  const canScrollLeft = overflowsX && region.scrollLeft > 1;
  const canScrollRight = overflowsX && region.scrollLeft + region.clientWidth < region.scrollWidth - 1;
  return {
    isOverflowing: overflowsX || overflowsY,
    overflowsX,
    canScrollLeft,
    canScrollRight,
  };
}

export function computeArrowPanStep(viewportSize: number): number {
  return Math.max(40, Math.round(viewportSize / 4));
}

const INITIAL_SCROLL_STATE: ScrollMetricsSnapshot = {
  isOverflowing: false,
  overflowsX: false,
  canScrollLeft: false,
  canScrollRight: false,
};

const FALLBACK_STICKY_START_PADDING = 'calc(var(--sticky-table-col) + var(--scroll-offset-gap))';

/**
 * Keyboard-accessible scrollable viewport (WCAG 2.2 SC 2.1.1 G202 & SC 1.3.1 ARIA20).
 * Adds `tabIndex={0}` only when content actually overflows horizontally or vertically,
 * avoiding unnecessary Tab stops when everything fits, supports four-way arrow panning,
 * and renders theme-aware edge-fade cues when horizontal overflow is present.
 */
export function ScrollableRegion({
  ref,
  className,
  style,
  stickyStartSelector,
  fadeSurface = 'surface',
  showScrollHint = false,
  scrollHintText = 'Scroll for more columns →',
  onKeyDown,
  children,
  ...props
}: ScrollableRegionProps) {
  const regionRef = useRef<HTMLElement | null>(null);
  const [scrollState, setScrollState] = useState<ScrollMetricsSnapshot>(INITIAL_SCROLL_STATE);
  const [leftFadeOffset, setLeftFadeOffset] = useState(0);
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

  const syncScrollMetrics = useCallback(
    (region: HTMLElement) => {
      const next = measureScrollState(region);
      setScrollState((prev) =>
        prev.isOverflowing === next.isOverflowing &&
        prev.overflowsX === next.overflowsX &&
        prev.canScrollLeft === next.canScrollLeft &&
        prev.canScrollRight === next.canScrollRight
          ? prev
          : next,
      );
      const stickyCell = region.querySelector<HTMLElement>(stickyStartSelector || '[data-sticky-col]');
      const measuredWidth = stickyCell ? Math.ceil(stickyCell.getBoundingClientRect().width) : 0;
      const nextOffset = stickyCell ? Math.round(stickyCell.offsetWidth || measuredWidth) : 0;
      setLeftFadeOffset((prev) => (prev === nextOffset ? prev : nextOffset));
      if (stickyStartSelector) {
        const nextPadding =
          measuredWidth > 0 ? `calc(${measuredWidth}px + var(--scroll-offset-gap))` : FALLBACK_STICKY_START_PADDING;
        setStickyPadding((prev) => (prev === nextPadding ? prev : nextPadding));
      }
    },
    [stickyStartSelector],
  );

  useEffect(() => {
    const region = regionRef.current;
    if (!region) return;

    const measure = () => syncScrollMetrics(region);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            measure();
          })
        : null;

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

    region.addEventListener('scroll', measure, { passive: true });

    const mutationObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
            observeChildren();
            measure();
          })
        : null;

    mutationObserver?.observe(region, { childList: true });

    return () => {
      region.removeEventListener('scroll', measure);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [stickyStartSelector, syncScrollMetrics]);

  const mergedStyle = stickyStartSelector
    ? { scrollPaddingInlineStart: stickyPadding, ...style }
    : leftFadeOffset > 0 && style?.scrollPaddingLeft === undefined
      ? { ...style, scrollPaddingLeft: `${leftFadeOffset + 12}px` }
      : style;

  return (
    <div data-scroll-region-wrapper="" data-fade-surface={fadeSurface} className="flex min-w-0 flex-col">
      {showScrollHint && scrollState.overflowsX && (
        <div className="mb-1.5 flex justify-end">
          <span aria-hidden="true" data-scroll-hint="" className="text-micro text-muted">
            {scrollHintText}
          </span>
        </div>
      )}
      <div className="relative isolate min-w-0">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: landmark <section> receives tabIndex={0} only when overflowing and supports WCAG 2.2 SC 2.1.1 G202 arrow-key scrolling */}
        <section
          {...props}
          ref={assignRef}
          data-scrollable-region=""
          style={mergedStyle}
          tabIndex={scrollState.isOverflowing ? 0 : undefined}
          className={[
            'overflow-auto outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-focus',
            className,
          ]
            .filter(Boolean)
            .join(' ')}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.defaultPrevented || !scrollState.isOverflowing || event.target !== event.currentTarget) {
              return;
            }
            const region = event.currentTarget;
            const stepX = computeArrowPanStep(region.clientWidth);
            const stepY = computeArrowPanStep(region.clientHeight);
            switch (event.key) {
              case 'ArrowLeft':
                if (region.scrollWidth > region.clientWidth + 1) {
                  event.preventDefault();
                  region.scrollLeft -= stepX;
                  syncScrollMetrics(region);
                }
                break;
              case 'ArrowRight':
                if (region.scrollWidth > region.clientWidth + 1) {
                  event.preventDefault();
                  region.scrollLeft += stepX;
                  syncScrollMetrics(region);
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
        <div
          aria-hidden="true"
          data-scroll-fade="left"
          data-visible={scrollState.canScrollLeft ? 'true' : 'false'}
          style={leftFadeOffset > 0 ? { left: `${leftFadeOffset}px` } : undefined}
          className={`pointer-events-none absolute inset-y-0 left-0 z-20 ${
            scrollState.canScrollLeft ? 'opacity-100' : 'opacity-0'
          }`}
        />
        <div
          aria-hidden="true"
          data-scroll-fade="right"
          data-visible={scrollState.canScrollRight ? 'true' : 'false'}
          className={`pointer-events-none absolute inset-y-0 right-0 z-20 ${
            scrollState.canScrollRight ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    </div>
  );
}
