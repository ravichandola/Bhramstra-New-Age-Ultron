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

const OPAQUE_VALUE = /^[A-Za-z0-9_%.-]{20,}$/;

/**
 * A route as a person wants to read it in a title or a step: the path, plus a few short query values. Long,
 * opaque values (search session ids, signatures, tokens) are dropped and replaced by "…". This is for display
 * only; the full route stays in the assertion value, so the replay still checks the real URL.
 */
export function readableRoute(route: string, max = 56): string {
  const at = route.indexOf('?');
  if (at === -1) return route.length > max ? `${route.slice(0, max - 1)}…` : route;
  const path = route.slice(0, at);
  const kept: string[] = [];
  let dropped = false;
  new URLSearchParams(route.slice(at + 1)).forEach((value, key) => {
    if (kept.length >= 2 || value.length > 24 || OPAQUE_VALUE.test(value)) dropped = true;
    else kept.push(`${key}=${value}`);
  });
  const text = `${path}${kept.length ? `?${kept.join('&')}` : ''}${dropped ? '…' : ''}`;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Replaces every long route inside a sentence ("Navigate to /search?q=…&sxsrf=…") with its readable form. */
export function readableRoutesIn(text: string): string {
  return text.replace(/\/[^\s"')]*\?[^\s"')]*/g, (route) => readableRoute(route));
}
