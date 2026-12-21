import { compileRequest } from '@bhramastra/api-core';
import { draftRequest, type Draft } from './draftRequest';

export type JsonTokenKind = 'key' | 'string' | 'number' | 'boolean' | 'null' | 'plain';

export interface JsonToken {
  kind: JsonTokenKind;
  text: string;
}

const METHOD_TEXT: Record<string, string> = {
  GET: 'text-wb-method-get',
  POST: 'text-wb-method-post',
  PUT: 'text-wb-method-put',
  PATCH: 'text-wb-method-patch',
  DELETE: 'text-wb-method-delete',
  HEAD: 'text-wb-muted',
  OPTIONS: 'text-wb-muted',
};

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-wb-method-get/12 text-wb-method-get',
  POST: 'bg-wb-method-post/12 text-wb-method-post',
  PUT: 'bg-wb-method-put/12 text-wb-method-put',
  PATCH: 'bg-wb-method-patch/12 text-wb-method-patch',
  DELETE: 'bg-wb-method-delete/12 text-wb-method-delete',
  HEAD: 'bg-wb-elevated text-wb-muted',
  OPTIONS: 'bg-wb-elevated text-wb-muted',
};

/** Text colour utility for an HTTP method select or inline label. */
/** Generated names already include the verb that would be shown by the method badge. */
export function requestNameIncludesMethod(name: string, method: string): boolean {
  return name.startsWith(`${method.toUpperCase()} /`);
}

export function methodTextClass(method: string): string {
  return METHOD_TEXT[method.toUpperCase()] ?? 'text-wb-muted';
}

/** Tinted pill utilities for an HTTP method badge in lists and command palettes. */
export function methodBadgeClass(method: string): string {
  return METHOD_BADGE[method.toUpperCase()] ?? 'bg-wb-elevated text-wb-muted';
}

/** Single-quote a value safely for POSIX shells (`'` becomes `'\''`). */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Strip CR/LF so header lines can never split a generated cURL command. */
const singleLine = (value: string): string => value.replace(/[\r\n]+/g, ' ');

/**
 * Generates a shell-safe cURL preview for the current draft.
 * Uses the compiled request when valid, or falls back to a best-effort variable substitution.
 */
export function buildCurlCommand(draft: Draft, extraVars: Record<string, string> = {}): string {
  const built = draftRequest(draft, extraVars);
  if (!('error' in built)) {
    const compiled = compileRequest(built.definition, { profile: 'native', scopes: { local: built.variables } });
    if (compiled.ok) {
      const { method, headers, body } = compiled.request;
      let { url } = compiled.request;
      const lines: string[] = [];
      const secretHint = (name: string) => `<secret "${name}" is set in the extension>`;
      const auth = draft.auth;
      if (auth.type === 'api_key' && auth.location === 'query') {
        url += `${url.includes('?') ? '&' : '?'}${encodeURIComponent(auth.name.trim())}=${secretHint(auth.secret)}`;
      }
      // HEAD needs -I: `-X HEAD` makes curl wait for a body that never comes.
      lines.push(method === 'HEAD' ? `curl -I ${shellQuote(url)}` : `curl -X ${method} ${shellQuote(url)}`);
      for (const [name, value] of headers) {
        lines.push(`  -H ${shellQuote(`${singleLine(name)}: ${singleLine(value)}`)}`);
      }
      // The extension adds the credential when it sends, so the copied command shows where it goes, never the value.
      if (auth.type === 'bearer') lines.push(`  -H ${shellQuote(`Authorization: Bearer ${secretHint(auth.secret)}`)}`);
      if (auth.type === 'basic') lines.push(`  -u ${shellQuote(`${singleLine(auth.username)}:${secretHint(auth.secret)}`)}`);
      if (auth.type === 'api_key' && auth.location === 'header') lines.push(`  -H ${shellQuote(`${singleLine(auth.name.trim())}: ${secretHint(auth.secret)}`)}`);
      if (body?.kind === 'raw' && method !== 'GET' && method !== 'HEAD') {
        if (body.mime.trim() && !headers.some(([name]) => name.toLowerCase() === 'content-type')) {
          lines.push(`  -H ${shellQuote(`Content-Type: ${singleLine(body.mime.trim())}`)}`);
        }
        lines.push(`  -d ${shellQuote(body.text)}`);
      }
      return lines.join(' \\\n');
    }
  }

  const method = draft.method.toUpperCase();
  const url = resolveInlineUrl(draft, extraVars);
  const lines = [`curl -X ${method} ${shellQuote(url || 'https://example.com')}`];
  for (const row of draft.headers) {
    if (!row.enabled || !row.key.trim()) continue;
    lines.push(`  -H ${shellQuote(`${singleLine(row.key.trim())}: ${singleLine(substituteVars(row.value, draft, extraVars))}`)}`);
  }
  if (draft.bodyKind === 'raw' && draft.text && method !== 'GET' && method !== 'HEAD') {
    if (draft.mime.trim() && !draft.headers.some((h) => h.enabled && h.key.trim().toLowerCase() === 'content-type')) {
      lines.push(`  -H ${shellQuote(`Content-Type: ${singleLine(draft.mime.trim())}`)}`);
    }
    lines.push(`  -d ${shellQuote(draft.text)}`);
  }
  return lines.join(' \\\n');
}

function substituteVars(value: string, draft: Draft, extraVars: Record<string, string> = {}): string {
  const vars = new Map<string, string>(Object.entries(extraVars));
  for (const row of draft.variables) {
    const name = row.key.trim();
    if (name && (row.value !== '' || !vars.has(name))) vars.set(name, row.value);
  }
  return value.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (match, name: string) => vars.get(name) ?? match);
}

/** Shows the resolved URL hint under the floating request bar without rejecting partial drafts. */
export function resolveInlineUrl(draft: Draft, extraVars: Record<string, string> = {}): string {
  const base = substituteVars(draft.url.trim(), draft, extraVars);
  if (!base) return '';
  const activeQuery = draft.query.filter((row) => row.enabled && row.key.trim());
  if (activeQuery.length === 0) return base;
  const qs = activeQuery
    .map((row) => `${encodeURIComponent(substituteVars(row.key.trim(), draft, extraVars))}=${encodeURIComponent(substituteVars(row.value, draft, extraVars))}`)
    .join('&');
  return base.includes('?') ? `${base}&${qs}` : `${base}?${qs}`;
}

/** Prettifies valid JSON text; returns an error message when the input is not valid JSON. */
export function prettyJson(text: string): { ok: true; text: string } | { ok: false; error: string } {
  try {
    return { ok: true, text: JSON.stringify(JSON.parse(text), null, 2) };
  } catch {
    return { ok: false, error: 'Enter valid JSON before prettifying.' };
  }
}

const JSON_TOKEN_RE = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;

/**
 * Splits a JSON string into syntax-highlighted lines of plain text tokens.
 * Concatenating every token in a line always reproduces the original line verbatim, so HTML can never execute.
 */
export function tokenizeJsonLines(text: string): JsonToken[][] {
  return text.split('\n').map((line) => {
    const tokens: JsonToken[] = [];
    let cursor = 0;
    for (const match of line.matchAll(JSON_TOKEN_RE)) {
      const start = match.index ?? 0;
      const value = match[0];
      if (start > cursor) tokens.push({ kind: 'plain', text: line.slice(cursor, start) });
      let kind: JsonTokenKind = 'number';
      if (value.startsWith('"')) kind = value.endsWith(':') ? 'key' : 'string';
      else if (value === 'true' || value === 'false') kind = 'boolean';
      else if (value === 'null') kind = 'null';
      tokens.push({ kind, text: value });
      cursor = start + value.length;
    }
    if (cursor < line.length) tokens.push({ kind: 'plain', text: line.slice(cursor) });
    if (tokens.length === 0) tokens.push({ kind: 'plain', text: '' });
    return tokens;
  });
}

/** Formats byte length compactly for metric pills (`42 B` or `1.50 KB`). */
export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 2 : 1)} KB`;
}
