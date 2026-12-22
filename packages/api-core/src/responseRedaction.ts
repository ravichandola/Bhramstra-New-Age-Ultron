import type { TransportRequest } from './auth.ts';
import { isCredentialName } from './credentialNames.ts';

const mask = '[redacted]';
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
  let search = '';
  try {
    search = new URL(url).search;
  } catch {
    return;
  }
  for (const part of search.slice(1).split('&')) {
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

export interface Redactor {
  addSecret(value: string): void;
  addRequestContext(url: string, headers: readonly (readonly [string, string])[]): void;
  addResponseHeaders(headers: readonly (readonly [string, string])[]): void;
  text(value: string, truncated?: boolean): string;
  headers(rows: readonly (readonly [string, string])[]): [string, string][];
}

/** Mutable secret redactor that accepts late-learned values obtained mid-run. */
export function createRedactor(initialSecrets: readonly string[] = []): Redactor {
  const values = new Set<string>();
  let secrets: string[] = [];
  let pattern: RegExp | undefined;
  let dirty = false;

  function addSecret(value: string): void {
    if (!value || values.has(value)) return;
    values.add(value);
    dirty = true;
  }

  for (const secret of initialSecrets) addSecret(secret);

  function addRequestContext(url: string, rows: readonly (readonly [string, string])[]): void {
    const collected = new Set<string>();
    for (const [name, value] of rows) collectHeaderValues(collected, name, value);
    collectQueryValues(collected, url);
    for (const value of collected) addSecret(value);
  }

  function addResponseHeaders(rows: readonly (readonly [string, string])[]): void {
    const collected = new Set<string>();
    for (const [name, value] of rows) collectHeaderValues(collected, name, value);
    for (const value of collected) addSecret(value);
  }

  function compile(): void {
    if (!dirty) return;
    dirty = false;
    secrets = [...new Set([...values].filter(Boolean).flatMap(getVariants))].sort((a, b) => b.length - a.length);
    pattern = secrets.length > 0
      ? new RegExp(`(?=(${secrets.map((value) => value.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')).join('|')}))`, 'g')
      : undefined;
  }

  function text(value: string, truncated = false): string {
    compile();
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

  return { addSecret, addRequestContext, addResponseHeaders, text, headers };
}

/** Masks known request credentials before response data leaves runner memory. */
export function createResponseRedactor(
  request: Pick<TransportRequest, 'url' | 'headers'>,
  resolvedSecrets: readonly string[],
  responseHeaders: readonly (readonly [string, string])[] = [],
) {
  const redactor = createRedactor(resolvedSecrets);
  redactor.addRequestContext(request.url, request.headers);
  redactor.addResponseHeaders(responseHeaders);
  return { addSecret: redactor.addSecret, text: redactor.text, headers: redactor.headers };
}
