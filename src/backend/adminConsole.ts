/**
 * Where the Admin Console is hosted, from the optional build-time value WXT_ADMIN_URL (see docs/admin-console.md).
 * Only https addresses, or http on localhost for development, are used; anything else is ignored.
 */
export function adminConsoleUrl(): string | null {
  const raw = (import.meta.env as Record<string, string | undefined>).WXT_ADMIN_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol === 'https:' || (url.protocol === 'http:' && local)) return url.toString();
  } catch {
    // Not a URL.
  }
  return null;
}

/** Opens the Admin Console in a new tab. */
export function openAdminConsole(url: string): void {
  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    void chrome.tabs.create({ url });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
