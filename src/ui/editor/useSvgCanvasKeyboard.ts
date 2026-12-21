import type { KeyboardEvent } from 'react';

export type CanvasKeyAction = { type: 'activate' } | { type: 'nudge'; dx: number; dy: number } | { type: 'delete' };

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
 * @testonly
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
