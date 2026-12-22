import type { AuthProfile } from '@bhramastra/api-contracts';
import { compileRequest, isCredentialName, secretEnvName, shellQuote, shellQuoteFor, toCurl, type CurlShell } from '@bhramastra/api-core';
import { draftRequest, type Draft } from './draftRequest';

export { shellQuote, shellQuoteFor };
export type { CurlShell };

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

/** Strips a redundant leading `"METHOD "` prefix when the name already starts with `"METHOD /"`, so the colored method pill is shown once. */
export function stripLeadingMethodPrefix(name: string, method: string): string {
  const prefix = `${method.toUpperCase()} `;
  return requestNameIncludesMethod(name, method) ? name.slice(prefix.length) : name;
}

export function methodTextClass(method: string): string {
  return METHOD_TEXT[method.toUpperCase()] ?? 'text-wb-muted';
}

/** Tinted pill utilities for an HTTP method badge in lists and command palettes. */
export function methodBadgeClass(method: string): string {
  return METHOD_BADGE[method.toUpperCase()] ?? 'bg-wb-elevated text-wb-muted';
}

/** Strip CR/LF so header lines can never split a generated cURL command. */
const singleLine = (value: string): string => value.replace(/[\r\n]+/g, ' ');

/**
 * Generates a shell-safe cURL command for the current draft.
 * Delegates to the pure `toCurl` exporter when compiled, using env var placeholders (`$TOKEN`, `$env:TOKEN`, `%TOKEN%`)
 * for secrets, or falls back to a best-effort variable substitution for incomplete drafts.
 */
export function buildCurlCommand(
  draft: Draft,
  extraVars: Record<string, string> = {},
  shell: CurlShell = 'posix',
  authProfiles?: Readonly<Record<string, AuthProfile>>,
): string {
  const built = draftRequest(draft, extraVars, authProfiles);
  if (!('error' in built)) {
    const compiled = compileRequest(built.definition, { profile: 'native', scopes: { local: built.variables } });
    if (compiled.ok) return toCurl(compiled.request, { shell });
  }

  const method = draft.method.toUpperCase();
  const url = resolveInlineUrl(draft, extraVars);
  const envVars: string[] = [];
  const placeholder = (raw: string) => {
    const env = secretEnvName(raw);
    if (!envVars.includes(env)) envVars.push(env);
    if (shell === 'powershell') return `$env:${env}`;
    if (shell === 'cmd') return `%${env}%`;
    return `$${env}`;
  };
  const sep = shell === 'powershell' ? ' `\n  ' : shell === 'cmd' ? ' ^\n  ' : ' \\\n  ';
  const lines = [method === 'HEAD' ? `curl -I ${shellQuoteFor(url || 'https://example.com', shell)}` : `curl -X ${method} ${shellQuoteFor(url || 'https://example.com', shell)}`];
  for (const row of draft.headers) {
    if (!row.enabled || !row.key.trim()) continue;
    if (draft.bodyKind === 'multipart' && row.key.trim().toLowerCase() === 'content-type') continue;
    const val = isCredentialName(row.key.trim()) ? placeholder(row.key) : substituteVars(row.value, draft, extraVars);
    lines.push(`-H ${shellQuoteFor(`${singleLine(row.key.trim())}: ${singleLine(val)}`, shell)}`);
  }
  if (draft.bodyKind === 'raw' && draft.text && method !== 'GET' && method !== 'HEAD') {
    if (draft.mime.trim() && !draft.headers.some((h) => h.enabled && h.key.trim().toLowerCase() === 'content-type')) {
      lines.push(`-H ${shellQuoteFor(`Content-Type: ${singleLine(draft.mime.trim())}`, shell)}`);
    }
    lines.push(`-d ${shellQuoteFor(draft.text, shell)}`);
  } else if (draft.bodyKind === 'multipart' && method !== 'GET' && method !== 'HEAD') {
    for (const part of draft.multipartParts) {
      if (!part.enabled) continue;
      if (part.kind === 'file') {
        const ref = (part.file?.name || part.fileRef || 'file').trim();
        const typeSuffix = part.contentType.trim() ? `;type=${singleLine(part.contentType.trim())}` : '';
        lines.push(`-F ${shellQuoteFor(`${singleLine(part.key)}=@${singleLine(ref)}${typeSuffix}`, shell)}`);
      } else {
        const safeValue = isCredentialName(part.key.trim()) ? placeholder(part.key) : substituteVars(part.value, draft, extraVars);
        lines.push(`--form-string ${shellQuoteFor(`${singleLine(part.key)}=${safeValue}`, shell)}`);
      }
    }
  } else if (draft.bodyKind === 'binary' && method !== 'GET' && method !== 'HEAD') {
    const ref = (draft.binaryFile?.name || draft.binaryFileRef || 'file').trim();
    const mime = draft.binaryContentType.trim() || draft.binaryFile?.type || 'application/octet-stream';
    if (!draft.headers.some((h) => h.enabled && h.key.trim().toLowerCase() === 'content-type')) {
      lines.push(`-H ${shellQuoteFor(`Content-Type: ${singleLine(mime)}`, shell)}`);
    }
    lines.push(`--data-binary ${shellQuoteFor(`@${singleLine(ref)}`, shell)}`);
  }
  const command = lines.join(sep);
  if (envVars.length === 0) return command;
  const list = envVars.map((env) => (shell === 'powershell' ? `$env:${env}` : shell === 'cmd' ? `%${env}%` : `$${env}`)).join(', ');
  const comment = shell === 'cmd' ? `REM Set environment variables before running: ${list}` : `# Set environment variables before running: ${list}`;
  return `${comment}\n${command}`;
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

/** Formats byte length compactly for metric pills (`42 B`, `1.50 KB`, or `2.4 MB`). */
export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 1)} MB`;
  return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 2 : 1)} KB`;
}
