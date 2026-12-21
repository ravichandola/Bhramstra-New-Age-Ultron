import type { TransportRequest } from './auth.ts';

const mask = '[redacted]';
const credentialName = /(?:^|[-_.])(?:auth|authorization|cookie|credentials?|password|passwd|pwd|secret|token|api[-_]?key|key|signature|sig|jwt|bearer|session|sid|otp|pin)(?:$|[-_.])/i;

function isCredentialName(name: string): boolean {
  const separated = name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([A-Z])([A-Z][a-z])/g, '$1-$2');
  return credentialName.test(separated);
}

function collectHeaderValues(values: Set<string>, name: string, value: string) {
  if (!isCredentialName(name)) return;
  values.add(value);
  values.add(value.trim());

  const lowerName = name.toLowerCase();
  if (lowerName === 'cookie' || lowerName === 'set-cookie') {
    // A Set-Cookie row carries one cookie, followed by attributes such as Path and SameSite.
    const pairs = lowerName === 'set-cookie' ? value.split(';', 1) : value.split(';');
    for (const pair of pairs) {
      const separator = pair.indexOf('=');
      if (separator >= 0) values.add(pair.slice(separator + 1).trim().replace(/^"(.*)"$/, '$1'));
    }
  }
  if (lowerName === 'authorization' || lowerName === 'proxy-authorization') {
    const [, scheme, credential] = /^(Basic|Bearer)\s+(\S+)$/i.exec(value.trim()) ?? [];
    if (!credential) return;
    values.add(credential);
    if (scheme?.toLowerCase() !== 'basic') return;

    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(atob(credential), (character) => character.charCodeAt(0)),
      );
      const separator = decoded.indexOf(':');
      if (separator >= 0) {
        values.add(decoded);
        values.add(decoded.slice(separator + 1));
      }
    } catch {
      // The original Basic value and its opaque payload are still covered.
    }
  }
}

function collectQueryValues(values: Set<string>, url: string) {
  for (const part of new URL(url).search.slice(1).split('&')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    for (const [name, value] of new URLSearchParams(part)) {
      if (!isCredentialName(name) && name.toLowerCase() !== 'code') continue;
      values.add(value);
      values.add(part.slice(separator + 1));
    }
  }
}

function getVariants(secret: string): string[] {
  const uri = encodeURIComponent(secret.toWellFormed());
  const form = new URLSearchParams([['', secret]]).toString().slice(1);
  const lowerEscapes = (value: string) => value.replace(/%[0-9A-F]{2}/g, (escape) => escape.toLowerCase());
  return [secret, uri, form, lowerEscapes(uri), lowerEscapes(form), JSON.stringify(secret).slice(1, -1)];
}

// Find the longest incomplete credential at the end without rescanning the suffix for every prefix length.
function trailingPrefixLength(text: string, secret: string): number {
  const limit = Math.min(text.length, secret.length - 1);
  if (limit === 0) return 0;

  const fallback = new Uint32Array(limit);
  for (let index = 1, length = 0; index < limit; index++) {
    while (length > 0 && secret[index] !== secret[length]) length = fallback[length - 1] ?? 0;
    if (secret[index] === secret[length]) length++;
    fallback[index] = length;
  }

  let length = 0;
  for (let index = text.length - limit; index < text.length; index++) {
    while (length > 0 && text[index] !== secret[length]) length = fallback[length - 1] ?? 0;
    if (text[index] === secret[length]) length++;
  }
  return length;
}

/** Masks known request credentials before response data leaves runner memory. */
export function createResponseRedactor(
  request: Pick<TransportRequest, 'url' | 'headers'>,
  resolvedSecrets: readonly string[],
  responseHeaders: readonly (readonly [string, string])[] = [],
) {
  const values = new Set(resolvedSecrets);
  for (const [name, value] of request.headers) collectHeaderValues(values, name, value);
  collectQueryValues(values, request.url);
  for (const [name, value] of responseHeaders) collectHeaderValues(values, name, value);

  const secrets = [...new Set([...values].filter(Boolean).flatMap(getVariants))].sort((a, b) => b.length - a.length);
  const pattern = secrets.length > 0
    ? new RegExp(`(?=(${secrets.map((value) => value.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')).join('|')}))`, 'g')
    : undefined;

  function text(value: string, truncated = false): string {
    if (!pattern) return value;
    const trailing = truncated
      ? secrets.reduce((longest, secret) => Math.max(longest, trailingPrefixLength(value, secret)), 0)
      : 0;
    const cutoff = value.length - trailing;
    let result = '';
    let copied = 0;
    let end = 0;

    // Lookahead finds overlaps so one match cannot expose a different credential's remaining characters.
    for (const match of value.matchAll(pattern)) {
      const start = match.index;
      if (start >= cutoff) break;
      if (start >= end) {
        result += value.slice(copied, start) + mask;
      }
      end = Math.max(end, start + (match[1]?.length ?? 0));
      copied = end;
    }
    return copied > cutoff ? result : result + value.slice(copied, cutoff) + (trailing > 0 ? mask : '');
  }

  function headers(rows: readonly (readonly [string, string])[]): [string, string][] {
    return rows.map(([name, value]) => [text(name), isCredentialName(name) ? mask : text(value)]);
  }

  return { text, headers };
}
