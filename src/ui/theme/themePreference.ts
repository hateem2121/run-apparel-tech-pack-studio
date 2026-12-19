import { useCallback, useEffect, useState } from 'react';
import { THEME } from '../copy/terms';

export type ThemeChoice = 'system' | 'light' | 'dark' | 'high-contrast';

export const THEME_STORAGE_KEY = 'run_techpack_theme';

const THEME_CHANGE_EVENT = 'run-techpack-theme-change';

export const THEME_OPTIONS: readonly { id: ThemeChoice; label: string }[] = [
  { id: 'system', label: THEME.system },
  { id: 'light', label: THEME.light },
  { id: 'dark', label: THEME.dark },
  { id: 'high-contrast', label: THEME.highContrast },
];

export function parseThemeChoice(raw: string | null | undefined): ThemeChoice {
  if (raw === 'light' || raw === 'dark' || raw === 'high-contrast') return raw;
  return 'system';
}

export function readThemeChoice(): ThemeChoice {
  if (typeof window === 'undefined') return 'system';
  try {
    return parseThemeChoice(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function applyThemeChoice(choice: ThemeChoice): void {
  if (typeof document !== 'undefined') {
    if (choice === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = choice;
  }
  if (typeof window !== 'undefined') {
    try {
      if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
      else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
    } catch {
      // Ignore private-mode storage denials; the live DOM theme still updates.
    }
    try {
      window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
    } catch {
      // Non-browser test environments without Event constructor.
    }
  }
}

/**
 * Keeps the user's saved theme choice synced across the header menu, the
 * Account page, and other browser tabs. Does not overwrite `dataset.theme` on
 * passive re-renders so automated tests can preview themes directly.
 */
export function useThemeChoice(): [ThemeChoice, (next: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(() => readThemeChoice());

  useEffect(() => {
    const sync = () => setChoice(readThemeChoice());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === THEME_STORAGE_KEY) {
        const next = readThemeChoice();
        setChoice(next);
        if (typeof document !== 'undefined') {
          if (next === 'system') delete document.documentElement.dataset.theme;
          else document.documentElement.dataset.theme = next;
        }
      }
    };
    window.addEventListener(THEME_CHANGE_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = useCallback((next: ThemeChoice) => {
    applyThemeChoice(next);
    setChoice(next);
  }, []);

  return [choice, update];
}
