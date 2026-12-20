export const DEFAULT_SUPPORT_URL = 'mailto:support@runapparel.com?subject=Tech%20Pack%20Studio%20Support';

/**
 * Resolves the configured Help & Support URL from `VITE_SUPPORT_URL`, falling back
 * to the default support email link when unset or using an unsupported scheme.
 */
export function getSupportUrl(configuredUrl?: string): string {
  const envUrl =
    configuredUrl !== undefined
      ? configuredUrl
      : typeof import.meta !== 'undefined' && import.meta.env
        ? (import.meta.env.VITE_SUPPORT_URL as string | undefined)
        : undefined;
  const trimmed = (envUrl ?? '').trim();
  if (!trimmed) return DEFAULT_SUPPORT_URL;
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  return DEFAULT_SUPPORT_URL;
}

export function isExternalSupportUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}
