import { useRef } from 'react';

/**
 * Remembers the most recent non-null value across renders.
 * Keeps entity-backed Sheet and Dialog content rendered while React Aria runs
 * its 160ms exit animation after the live prop transitions to null.
 */
export function useLastNonNull<T>(value: T | null): T | null {
  const lastRef = useRef<T | null>(value);
  if (value !== null) {
    lastRef.current = value;
  }
  return value ?? lastRef.current;
}
