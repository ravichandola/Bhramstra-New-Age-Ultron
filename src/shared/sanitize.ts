/**
 * QA-103 data protection helpers for QA-101:
 * - Strip query strings and fragments from URLs by default.
 * - Sanitize diagnostic/gap messages so no raw URLs with query/fragment leak.
 */

export function sanitizeRoute(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.pathname || '/';
  } catch {
    return '/';
  }
}

const SENSITIVE_QUERY_KEY_PATTERN =
  /^(token|auth|secret|password|passwd|pwd|code|otp|pin|session|sid|key|api_key|apikey|signature|sig|jwt|bearer)$/i;

const TRACKING_QUERY_KEY_PATTERN =
  /^(dib|dib_tag|crid|sprefix|aref|sp_csd|ref|ref_|qid|sr|pf_rd_.*|pd_rd_.*|utm_.*|fbclid|gclid)$/i;

export function formatNavigationRoute(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname || '/';
    const safeParams = new URLSearchParams();
    parsed.searchParams.forEach((val, key) => {
      if (TRACKING_QUERY_KEY_PATTERN.test(key)) return;
      safeParams.set(
        key,
        SENSITIVE_QUERY_KEY_PATTERN.test(key) ? 'REDACTED' : val
      );
    });
    const query = safeParams.toString();
    return query ? `${pathname}?${query}` : pathname;
  } catch {
    return '/';
  }
}

export function isSupportedPageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function sanitizeDiagnosticText(text: string): string {
  // Strip any query strings or fragments from embedded URLs
  return text.replace(/https?:\/\/[^\s?#]+(\?[^\s#]*)?(#[^\s]*)?/gi, (match) => {
    try {
      const u = new URL(match);
      return `${u.origin}${u.pathname}`;
    } catch {
      return '[redacted-url]';
    }
  });
}
