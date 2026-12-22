/**
 * Pure RFC 6265 / 6265bis cookie jar for Workbench runners.
 * Uses a small bundled multi-label public suffix set (never calls the network).
 * Values are treated as secrets outside the jar viewer UI.
 */

export type CookieSameSite = 'Strict' | 'Lax' | 'None';

export interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: CookieSameSite;
  /** Epoch milliseconds; `null` for session cookies. */
  expiresAt: number | null;
  createdAt: number;
}

export interface CookieJarSnapshot {
  cookies: StoredCookie[];
}

export interface MatchCookieOptions {
  /** Optional site context: `cross-site` omits `Strict` and `Lax`; `cross-site-top-level-get` omits `Strict`. */
  site?: 'same-site' | 'cross-site-top-level-get' | 'cross-site';
}

const COOKIE_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// Exclude CTLs, `;`, and code points outside Latin-1 so Cookie headers always pass Fetch/HTTP validation.
const COOKIE_INVALID_VALUE_RE = /[^\x20-\x7e\x80-\xff]|;/;
const MAX_EPOCH_MS = 8_640_000_000_000_000;

const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'net.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.in', 'net.in', 'org.in', 'gen.in', 'firm.in', 'ind.in', 'gov.in', 'ac.in', 'edu.in',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp',
  'co.nz', 'net.nz', 'org.nz', 'co.kr',
  'com.br', 'net.br', 'org.br',
  'com.cn', 'net.cn', 'org.cn',
  'co.za', 'org.za', 'com.sg', 'com.mx', 'com.tr', 'com.ar',
  'github.io', 'pages.dev', 'vercel.app', 'amazonaws.com',
]);

/** Validates cookie name/value pairs so CTLs or `;` can never smuggle extra Cookie/HTTP headers. */
export function isSafeCookiePair(name: string, value: string): boolean {
  return COOKIE_NAME_RE.test(name) && !COOKIE_INVALID_VALUE_RE.test(value);
}

function isIpLiteral(host: string): boolean {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes(':');
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, '');
}

function isPublicSuffix(domain: string): boolean {
  const bare = normalizeHost(domain);
  if (!bare) return true;
  if (bare === 'localhost' || isIpLiteral(bare)) return false;
  const labels = bare.split('.');
  if (labels.length <= 1) return true;
  if (labels.length === 2 && MULTI_LABEL_PUBLIC_SUFFIXES.has(bare)) return true;
  return false;
}

function registrableDomain(host: string): string {
  const bare = normalizeHost(host);
  if (!bare) return '';
  if (bare === 'localhost' || isIpLiteral(bare)) return bare;
  const labels = bare.split('.');
  if (labels.length <= 1) return bare;
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_LABEL_PUBLIC_SUFFIXES.has(lastTwo)) {
    return labels.length <= 2 ? bare : labels.slice(-3).join('.');
  }
  return lastTwo;
}

/** Schemeful same-site check using the bundled public suffix list (RFC 6265bis). */
export function isSameSite(fromUrl: URL, toUrl: URL): boolean {
  if (fromUrl.protocol !== toUrl.protocol) return false;
  const fromSite = registrableDomain(fromUrl.hostname);
  const toSite = registrableDomain(toUrl.hostname);
  return fromSite !== '' && fromSite === toSite;
}

function domainMatches(host: string, domain: string, hostOnly: boolean): boolean {
  const h = normalizeHost(host);
  const d = normalizeHost(domain);
  if (h === d) return true;
  if (hostOnly || isIpLiteral(h)) return false;
  return h.endsWith(`.${d}`);
}

function defaultPath(urlPath: string): string {
  if (!urlPath || !urlPath.startsWith('/')) return '/';
  const lastSlash = urlPath.lastIndexOf('/');
  if (lastSlash <= 0) return '/';
  return urlPath.slice(0, lastSlash);
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  const reqPath = requestPath || '/';
  if (reqPath === cookiePath) return true;
  if (reqPath.startsWith(cookiePath)) {
    if (cookiePath.endsWith('/')) return true;
    return reqPath[cookiePath.length] === '/';
  }
  return false;
}

function cookieKey(c: Pick<StoredCookie, 'name' | 'domain' | 'path'>): string {
  return `${c.name}\0${c.domain}\0${c.path}`;
}

/** Parses one `Set-Cookie` header against the response URL. Returns null if invalid or rejected. */
export function parseSetCookie(
  header: string,
  responseUrl: URL,
  now = Date.now(),
): StoredCookie | null {
  if (/[\x00-\x1f\x7f]/.test(header)) return null;
  const parts = header.split(';');
  const first = parts.shift()?.trim() ?? '';
  const eq = first.indexOf('=');
  if (eq <= 0) return null;
  const name = first.slice(0, eq).trim();
  const value = first.slice(eq + 1).trim();
  if (!isSafeCookiePair(name, value)) return null;

  const isHttps = responseUrl.protocol === 'https:';
  const requestHost = normalizeHost(responseUrl.hostname);
  let domain = requestHost;
  let hostOnly = true;
  let path = defaultPath(responseUrl.pathname);
  let secure = false;
  let httpOnly = false;
  let sameSite: CookieSameSite = 'Lax';
  let expiresAt: number | null = null;
  let hasMaxAge = false;

  for (const rawAttr of parts) {
    const attr = rawAttr.trim();
    if (!attr) continue;
    const sep = attr.indexOf('=');
    const attrName = (sep === -1 ? attr : attr.slice(0, sep)).trim().toLowerCase();
    const attrVal = sep === -1 ? '' : attr.slice(sep + 1).trim();

    if (attrName === 'domain') {
      // RFC 6265 §5.2.3: strip at most one leading dot, and normalize trailing dot for PSL checks.
      const stripped = attrVal.startsWith('.') ? attrVal.slice(1) : attrVal;
      const normalized = normalizeHost(stripped);
      if (!normalized || !stripped || stripped.startsWith('.')) return null;
      if (isPublicSuffix(normalized)) {
        if (normalized !== requestHost) return null;
        domain = requestHost;
        hostOnly = true;
        continue;
      }
      if (!domainMatches(requestHost, normalized, false)) return null;
      domain = normalized;
      hostOnly = isIpLiteral(requestHost);
    } else if (attrName === 'path') {
      path = attrVal.startsWith('/') ? attrVal : defaultPath(responseUrl.pathname);
    } else if (attrName === 'secure') {
      secure = true;
    } else if (attrName === 'httponly') {
      httpOnly = true;
    } else if (attrName === 'samesite') {
      const mode = attrVal.toLowerCase();
      if (mode === 'strict') sameSite = 'Strict';
      else if (mode === 'lax') sameSite = 'Lax';
      else if (mode === 'none') sameSite = 'None';
    } else if (attrName === 'max-age') {
      if (/^-?\d+$/.test(attrVal)) {
        const seconds = Number(attrVal);
        hasMaxAge = true;
        if (seconds <= 0) {
          expiresAt = now - 1;
        } else {
          const candidate = now + seconds * 1000;
          expiresAt = Number.isFinite(candidate) ? Math.min(candidate, MAX_EPOCH_MS) : MAX_EPOCH_MS;
        }
      }
    } else if (attrName === 'expires' && !hasMaxAge) {
      const parsed = Date.parse(attrVal);
      if (Number.isFinite(parsed)) expiresAt = Math.min(Math.max(parsed, 0), MAX_EPOCH_MS);
    }
  }

  // RFC 6265bis: insecure origins cannot set Secure cookies; SameSite=None requires Secure.
  if (secure && !isHttps) return null;
  if (sameSite === 'None' && !secure) return null;
  // RFC 6265bis §4.1.3: __Secure- and __Host- cookie prefix invariants.
  if (name.startsWith('__Secure-') && !secure) return null;
  if (name.startsWith('__Host-') && (!secure || !hostOnly || path !== '/')) return null;

  return { name, value, domain, hostOnly, path, secure, httpOnly, sameSite, expiresAt, createdAt: now };
}

/** Applies a `Set-Cookie` header (or batch of them) to an immutable cookie array, pruning expired entries. */
export function applySetCookies(
  existing: readonly StoredCookie[],
  setCookieHeaders: readonly string[],
  responseUrl: URL,
  now = Date.now(),
): StoredCookie[] {
  const isHttps = responseUrl.protocol === 'https:';
  const map = new Map<string, StoredCookie>();
  for (const cookie of existing) {
    if (cookie.expiresAt === null || cookie.expiresAt > now) {
      map.set(cookieKey(cookie), cookie);
    }
  }
  for (const header of setCookieHeaders) {
    const parsed = parseSetCookie(header, responseUrl, now);
    if (!parsed) continue;
    const key = cookieKey(parsed);
    const prev = map.get(key);
    // RFC 6265bis: an insecure response cannot overwrite or delete an existing Secure cookie.
    if (prev?.secure && !isHttps) continue;
    if (parsed.expiresAt !== null && parsed.expiresAt <= now) {
      map.delete(key);
    } else {
      map.set(key, prev ? { ...parsed, createdAt: prev.createdAt } : parsed);
    }
  }
  return [...map.values()];
}

/** Returns cookies matching a request URL (sorted by longest path, then oldest creation time per RFC 6265). */
export function matchCookies(
  cookies: readonly StoredCookie[],
  requestUrl: URL,
  now = Date.now(),
  options: MatchCookieOptions = {},
): StoredCookie[] {
  const isHttps = requestUrl.protocol === 'https:';
  const site = options.site ?? 'same-site';
  return cookies
    .filter((cookie) => {
      if (!isSafeCookiePair(cookie.name, cookie.value)) return false;
      if (cookie.expiresAt !== null && cookie.expiresAt <= now) return false;
      if (cookie.secure && !isHttps) return false;
      if (site === 'cross-site' && (cookie.sameSite === 'Strict' || cookie.sameSite === 'Lax')) return false;
      if (site === 'cross-site-top-level-get' && cookie.sameSite === 'Strict') return false;
      if (!domainMatches(requestUrl.hostname, cookie.domain, cookie.hostOnly)) return false;
      if (!pathMatches(requestUrl.pathname, cookie.path)) return false;
      return true;
    })
    .sort((a, b) => (b.path.length - a.path.length) || (a.createdAt - b.createdAt));
}

/** Serializes matching cookies into a safe `Cookie` header value, or undefined when none match. */
export function serializeCookieHeader(
  cookies: readonly StoredCookie[],
  requestUrl: URL,
  now = Date.now(),
  options: MatchCookieOptions = {},
): string | undefined {
  const matched = matchCookies(cookies, requestUrl, now, options);
  if (matched.length === 0) return undefined;
  return matched.map((c) => `${c.name}=${c.value}`).join('; ');
}

/** Masks cookie values for logs, history, and "request as sent" views. */
export function redactCookieHeader(header: string): string {
  return header
    .split(';')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) return pair.trim();
      return `${pair.slice(0, eq).trim()}=[redacted]`;
    })
    .join('; ');
}

export function deleteCookie(
  cookies: readonly StoredCookie[],
  target: Pick<StoredCookie, 'name' | 'domain' | 'path'>,
): StoredCookie[] {
  const key = cookieKey(target);
  return cookies.filter((cookie) => cookieKey(cookie) !== key);
}
