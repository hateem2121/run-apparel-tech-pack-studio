export const DEFAULT_SUPPORT_EMAIL = 'support@runapparel.com';
export const DEFAULT_SUPPORT_URL = `mailto:${DEFAULT_SUPPORT_EMAIL}?subject=Tech%20Pack%20Studio%20Support`;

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

/**
 * Extracts a plain display email address from a `mailto:` support URL.
 * Returns `null` when the configured support URL is an external `http(s)` portal
 * or does not contain a valid recipient address.
 */
export function getSupportEmail(configuredUrl?: string): string | null {
  const url = getSupportUrl(configuredUrl);
  if (!/^mailto:/i.test(url)) return null;
  const recipient = url.slice('mailto:'.length).split('?')[0]?.trim() ?? '';
  if (!recipient) return null;
  try {
    const decoded = decodeURIComponent(recipient).trim();
    return decoded.includes('@') ? decoded : null;
  } catch {
    return recipient.includes('@') ? recipient : null;
  }
}

/**
 * Copies plain text to the clipboard when supported by the browser.
 * Returns `false` if clipboard access is unavailable or blocked so callers
 * can show a selectable manual-copy fallback field.
 */
export async function copyTextToClipboard(
  text: string,
  clipboard: { writeText?: (value: string) => Promise<void> } | undefined = typeof navigator !== 'undefined'
    ? navigator.clipboard
    : undefined,
): Promise<boolean> {
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    return false;
  }
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
