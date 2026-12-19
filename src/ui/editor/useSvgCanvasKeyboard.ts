import { useCallback, useState, type KeyboardEvent } from 'react';

export type CanvasKeyAction =
  | { type: 'activate' }
  | { type: 'nudge'; dx: number; dy: number }
  | { type: 'delete' };

export type ResolveCanvasKeyOptions = {
  step: number;
  fineStep?: number;
  allowNudge?: boolean;
  allowDelete?: boolean;
};

/**
 * Resolves a keyboard event on an interactive SVG canvas element into a
 * semantic action: activate (Enter/Space), nudge (Arrow keys, Shift for fine
 * step), or delete (Delete/Backspace).
 */
export function resolveCanvasKeyAction(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey'>,
  options: ResolveCanvasKeyOptions,
): CanvasKeyAction | null {
  const { key, shiftKey } = event;
  if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
    return { type: 'activate' };
  }
  if (options.allowDelete && (key === 'Delete' || key === 'Backspace')) {
    return { type: 'delete' };
  }
  if (options.allowNudge) {
    const delta = shiftKey ? (options.fineStep ?? 2) : Math.max(1, options.step);
    if (key === 'ArrowLeft') return { type: 'nudge', dx: -delta, dy: 0 };
    if (key === 'ArrowRight') return { type: 'nudge', dx: delta, dy: 0 };
    if (key === 'ArrowUp') return { type: 'nudge', dx: 0, dy: -delta };
    if (key === 'ArrowDown') return { type: 'nudge', dx: 0, dy: delta };
  }
  return null;
}

export function clampArtboardPoint(x: number, y: number, width: number, height: number): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(width, Math.round(x))),
    y: Math.max(0, Math.min(height, Math.round(y))),
  };
}

export type InteractiveSvgItemConfig = {
  label: string;
  pressed?: boolean;
  step?: number;
  fineStep?: number;
  onActivate?: () => void;
  onNudge?: (dx: number, dy: number) => void;
  onDelete?: () => void;
};

/**
 * Shared keyboard & focus helper for interactive SVG groups in DrawingCanvas
 * and MeasurementDiagramPanel. Tracks the currently focused item key so each
 * component can render a consistent high-contrast SVG focus ring via
 * `var(--color-focus)`.
 */
export function useSvgCanvasKeyboard() {
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const clearFocusedKey = useCallback((key: string) => {
    setFocusedKey(prev => (prev === key ? null : prev));
  }, []);

  const getInteractiveProps = useCallback(
    (key: string, config: InteractiveSvgItemConfig) => ({
      role: 'button' as const,
      tabIndex: 0,
      'aria-label': config.label,
      ...(config.pressed !== undefined ? { 'aria-pressed': config.pressed } : {}),
      onFocus: () => setFocusedKey(key),
      onBlur: () => clearFocusedKey(key),
      onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
        const action = resolveCanvasKeyAction(event, {
          step: config.step ?? 20,
          fineStep: config.fineStep ?? 2,
          allowNudge: Boolean(config.onNudge),
          allowDelete: Boolean(config.onDelete),
        });
        if (!action) return;
        event.preventDefault();
        event.stopPropagation();
        if (action.type === 'activate') {
          config.onActivate?.();
        } else if (action.type === 'nudge') {
          config.onNudge?.(action.dx, action.dy);
        } else if (action.type === 'delete') {
          config.onDelete?.();
        }
      },
    }),
    [clearFocusedKey],
  );

  return {
    focusedKey,
    setFocusedKey,
    clearFocusedKey,
    isFocused: (key: string) => focusedKey === key,
    getInteractiveProps,
  };
}
