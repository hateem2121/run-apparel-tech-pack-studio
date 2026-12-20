import { type ComponentPropsWithRef, useCallback, useEffect, useRef, useState } from 'react';

export type ScrollableRegionProps = Omit<ComponentPropsWithRef<'section'>, 'role' | 'tabIndex' | 'aria-label'> & {
  'aria-label': string;
};

/**
 * Keyboard-accessible scrollable viewport (WCAG 2.2 SC 2.1.1 G202 & SC 1.3.1 ARIA20).
 * Adds `tabIndex={0}` only when content actually overflows horizontally or vertically,
 * avoiding unnecessary Tab stops when everything fits, and supports four-way arrow panning.
 */
export function ScrollableRegion({ ref, className, onKeyDown, children, ...props }: ScrollableRegionProps) {
  const regionRef = useRef<HTMLElement | null>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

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

    const measure = () => {
      const overflowing = region.scrollWidth > region.clientWidth + 1 || region.scrollHeight > region.clientHeight + 1;
      setIsOverflowing((prev) => (prev === overflowing ? prev : overflowing));
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;

    const observeChildren = () => {
      if (!resizeObserver) return;
      resizeObserver.disconnect();
      resizeObserver.observe(region);
      for (const child of Array.from(region.children)) {
        resizeObserver.observe(child);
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
  }, []);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: landmark <section> receives tabIndex={0} only when overflowing and supports WCAG 2.2 SC 2.1.1 G202 arrow-key scrolling
    <section
      {...props}
      ref={assignRef}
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
