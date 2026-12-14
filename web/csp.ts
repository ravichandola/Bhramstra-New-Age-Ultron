/**
 * The Admin Console's Content-Security-Policy. Scripts and fonts come only from the site itself. Styles may also
 * be inline, because reports are shown in sandboxed frames that inherit this policy and carry their own styles. The
 * only server it talks to is the Supabase project (https for data and auth, wss for live updates). Pictures
 * may come from any https address, because sign-in providers host profile pictures on their own domains.
 */
export function contentSecurityPolicy(supabaseUrl: string | undefined): string {
  const connect = ["'self'"];
  const origin = supabaseOrigin(supabaseUrl);
  if (origin) connect.push(origin, origin.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'));
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** "https://abc.supabase.co" from the configured URL, or null when it is missing or not http(s). */
export function supabaseOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin;
  } catch {
    return null;
  }
}
