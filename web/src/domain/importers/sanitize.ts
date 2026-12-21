import {
  BRIDGE_LIMITS,
  SAVED_REQUEST_LIMITS,
  SECRET_NAME_PATTERN,
  bridgeAuthSchema,
  savedRequestContentSchema,
  type BridgeAuth,
  type SavedRequestContent,
} from '@bhramastra/api-contracts';
import { isCredentialName, oauthEndpointsOk } from '@bhramastra/api-core';
import { IMPORT_LIMITS } from './types';

export const DEFAULT_TIMEOUTS = {
  connectMs: 5_000,
  headersMs: 15_000,
  totalMs: 30_000,
} as const;

const TEMPLATE_ONLY = /^(?:[A-Za-z][A-Za-z-]*\s+)?\{\{[^{}]+\}\}$/;
const URL_USERINFO = /^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i;
const KEY_LIKE_USERNAME = /^(?:sk|rk|pk|ghp|gho|ghs|xox[a-z]|AKIA|AIza)[_-]?[A-Za-z0-9]|^[A-Za-z0-9_-]{32,}$/;
const HTTP_METHOD_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function cleanText(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n\0]+/g, ' ').slice(0, BRIDGE_LIMITS.valueChars);
}

export function isValidMethod(method: string): boolean {
  return HTTP_METHOD_RE.test(method);
}

/** Converts an arbitrary scheme name into a valid `SECRET_NAME_PATTERN` identifier. */
export function toSecretName(raw: string, fallback: string): string {
  const normalized = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const prefixed = !normalized ? fallback : /^[0-9_]/.test(normalized) ? `s_${normalized}` : normalized;
  const clipped = prefixed.slice(0, 40).replace(/_+$/g, '');
  return SECRET_NAME_PATTERN.test(clipped) ? clipped : fallback;
}

export function isKeyLikeUsername(username: string): boolean {
  const trimmed = username.trim();
  return trimmed !== '' && !/\{\{[^{}]+\}\}/.test(trimmed) && KEY_LIKE_USERNAME.test(trimmed);
}

/** Strips userinfo (`user:pass@`) and blanks literal credential-named query or fragment values inside a URL string. */
export function sanitizeUrl(rawUrl: string, warnings: string[]): string {
  let url = rawUrl.trim();
  if (URL_USERINFO.test(url)) {
    url = url.replace(URL_USERINFO, '$1');
    warnings.push('Credentials in the URL were removed. Set them under Authentication.');
  }

  const hashIndex = url.indexOf('#');
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const rawHash = hashIndex >= 0 ? url.slice(hashIndex + 1) : '';
  const queryIndex = beforeHash.indexOf('?');

  const scrubPairs = (encoded: string, message: string): string => {
    const params = encoded.split('&');
    const safeParts: string[] = [];
    let stripped = false;
    for (const part of params) {
      if (!part) continue;
      const eq = part.indexOf('=');
      if (eq < 0) {
        safeParts.push(part);
        continue;
      }
      const rawKey = part.slice(0, eq);
      const rawVal = part.slice(eq + 1);
      let decodedKey = rawKey;
      let decodedVal = rawVal;
      try {
        decodedKey = decodeURIComponent(rawKey.replace(/\+/g, ' '));
        decodedVal = decodeURIComponent(rawVal.replace(/\+/g, ' '));
      } catch {
        // Leave raw key/value when percent-encoding is malformed or templated.
      }
      if (isCredentialName(decodedKey) && decodedVal.trim() !== '' && !TEMPLATE_ONLY.test(decodedVal.trim())) {
        safeParts.push(`${rawKey}=`);
        stripped = true;
      } else {
        safeParts.push(part);
      }
    }
    if (stripped) warnings.push(message);
    return safeParts.join('&');
  };

  const base = queryIndex >= 0 ? beforeHash.slice(0, queryIndex) : beforeHash;
  const safeQuery = queryIndex >= 0 ? scrubPairs(beforeHash.slice(queryIndex + 1), 'Example credential value in query string was cleared.') : '';
  const safeHash = rawHash && rawHash.includes('=')
    ? scrubPairs(rawHash, 'Example credential value in URL fragment was cleared.')
    : rawHash;

  return `${base}${safeQuery ? `?${safeQuery}` : ''}${safeHash ? `#${safeHash}` : ''}`.slice(0, BRIDGE_LIMITS.urlChars);
}

/** Empties any literal value whose name looks like a credential without echoing the removed value. */
export function sanitizePairValue(key: string, value: string, kind: 'header' | 'query' | 'variable', warnings: string[]): string {
  const trimmed = value.trim();
  if (!trimmed || !isCredentialName(key.trim())) return value;
  if (kind !== 'variable' && TEMPLATE_ONLY.test(trimmed)) return value;
  warnings.push(`Example value for credential ${kind} "${key.trim()}" was cleared.`);
  return '';
}

function clearCredentialValue(entry: unknown, warnings: string[], depth: number, seen: WeakSet<object>): unknown {
  if (typeof entry === 'string') {
    if (entry.trim() !== '' && !TEMPLATE_ONLY.test(entry.trim())) {
      warnings.push('Example credential values in the request body were cleared.');
      return '';
    }
    return entry;
  }
  if (typeof entry === 'number' || typeof entry === 'boolean') {
    warnings.push('Example credential values in the request body were cleared.');
    return null;
  }
  if (entry === null || typeof entry !== 'object') return entry;
  if (depth > IMPORT_LIMITS.maxExampleDepth || seen.has(entry)) {
    warnings.push('Deeply nested request body value was omitted.');
    return null;
  }
  seen.add(entry);
  try {
    if (Array.isArray(entry)) {
      return entry.map((item) => clearCredentialValue(item, warnings, depth + 1, seen));
    }
    return sanitizeJsonValue(entry, warnings, depth + 1, seen);
  } finally {
    seen.delete(entry);
  }
}

/** Recursively clears literal values under credential-named keys inside JSON examples (never returns unredacted deep subtrees). */
export function sanitizeJsonValue(value: unknown, warnings: string[], depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (depth > IMPORT_LIMITS.maxExampleDepth) {
    warnings.push('Deeply nested request body content was omitted.');
    return null;
  }
  if (seen.has(value)) return null;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeJsonValue(item, warnings, depth + 1, seen));
    }
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      if (isCredentialName(key)) {
        out[key] = clearCredentialValue(entry, warnings, depth + 1, seen);
      } else {
        out[key] = sanitizeJsonValue(entry, warnings, depth + 1, seen);
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Redacts literal JSON or form-encoded credential values inside raw body text without failing parsing. */
export function sanitizeRawBodyText(text: string, mime: string, warnings: string[]): string {
  const trimmed = text.trim();
  if (!trimmed) return text;
  const lowerMime = mime.toLowerCase();
  if (lowerMime.includes('json') || /^[{[]/.test(trimmed)) {
    try {
      return JSON.stringify(sanitizeJsonValue(JSON.parse(trimmed), warnings), null, 2);
    } catch {
      warnings.push('Request body was cleared because it could not be safely parsed as JSON.');
      return '';
    }
  }
  const looksFormEncoded = lowerMime.includes('x-www-form-urlencoded') || (/^[^=\s]+=[^&]*(&[^=\s]+=[^&]*)+$/.test(trimmed));
  if (looksFormEncoded) {
    const params = new URLSearchParams(trimmed);
    const out = new URLSearchParams();
    let changed = false;
    for (const [k, v] of params) {
      const safe = sanitizePairValue(k, v, 'query', warnings);
      if (safe !== v) changed = true;
      out.append(k, safe);
    }
    return changed ? out.toString() : text;
  }
  return text;
}

/** Returns unique secret names referenced by a saved request's auth config. */
export function secretNamesOf(content: SavedRequestContent): string[] {
  const { auth } = content.definition;
  if (auth.type === 'bearer') return [auth.values.token.secret];
  if (auth.type === 'api_key') return [auth.values.value.secret];
  if (auth.type === 'basic') return [auth.values.password.secret];
  if (auth.type === 'oauth2') return auth.values.clientSecret ? [auth.values.clientSecret.secret] : [];
  return [];
}

export function validateSavedContent(candidate: unknown): { ok: true; content: SavedRequestContent } | { ok: false; error: string } {
  const parsed = savedRequestContentSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, content: parsed.data };
  const tooLarge = parsed.error.issues.some((issue) => issue.message === 'The saved request is too large.');
  if (tooLarge) return { ok: false, error: `Request exceeds the ${Math.round(SAVED_REQUEST_LIMITS.contentBytes / 1024)} KiB saved limit.` };
  return { ok: false, error: 'Request could not be converted into a valid saved request.' };
}

export function uniqueWarnings(warnings: readonly string[]): string[] {
  return [...new Set(warnings)];
}

/** Sanitizes a list of folder segment names and clips them to the max allowed depth. */
export function sanitizeFolderPath(segments: readonly string[], maxDepth: number = SAVED_REQUEST_LIMITS.folderDepth - 1): string[] {
  return segments
    .map((segment) => cleanText(segment, SAVED_REQUEST_LIMITS.nameChars))
    .filter(Boolean)
    .slice(0, Math.max(0, maxDepth));
}

/**
 * OAuth 2.0 settings found in a spec or collection, or null when they cannot be used (relative or plain http
 * addresses, a missing token URL, or settings the contract refuses). The client ID is a variable the person fills in.
 * No client secret value is ever read: only its name is set.
 */
export function oauthAuthFrom(input: {
  grant: 'client_credentials' | 'authorization_code';
  tokenUrl: unknown;
  authUrl?: unknown;
  clientId?: string;
  scopes?: readonly string[];
  secretName: string;
  clientAuth?: 'basic' | 'body';
}): BridgeAuth | null {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const tokenUrl = text(input.tokenUrl);
  const authUrl = input.grant === 'authorization_code' ? text(input.authUrl) : '';
  const scopes = (input.scopes ?? []).filter((scope) => /^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope)).join(' ');
  const parsed = bridgeAuthSchema.safeParse({
    type: 'oauth2',
    values: {
      grant: input.grant, tokenUrl, authUrl, clientId: input.clientId ?? '{{client_id}}', scopes, audience: '',
      clientAuth: input.clientAuth ?? 'basic', clientSecret: { secret: input.secretName },
    },
  });
  if (!parsed.success || parsed.data.type !== 'oauth2') return null;
  const hasTemplate = (value: string) => value.includes('{{');
  // Templates cannot be checked here; a complete address must be https (or loopback) like the extension requires.
  if (!hasTemplate(tokenUrl) && !hasTemplate(authUrl) && !oauthEndpointsOk(parsed.data.values).ok) return null;
  return parsed.data;
}
