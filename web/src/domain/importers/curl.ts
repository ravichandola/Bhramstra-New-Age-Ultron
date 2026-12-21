import { BRIDGE_LIMITS, SAVED_REQUEST_LIMITS, type BridgeAuth } from '@bhramastra/api-contracts';
import {
  cleanText,
  DEFAULT_TIMEOUTS,
  isKeyLikeUsername,
  isValidMethod,
  sanitizeHeaderValue,
  sanitizePairValue,
  sanitizeRawBodyText,
  sanitizeUrl,
  secretNamesOf,
  uniqueWarnings,
  utf8Bytes,
  validateSavedContent,
} from './sanitize';
import { IMPORT_LIMITS, type ImportParseResult, type ImportSeverity } from './types';

const TEMPLATE_ONLY = /^(?:[A-Za-z][A-Za-z-]*\s+)?\{\{[^{}]+\}\}$/;

/** Flags whose next token is a value that must be skipped without leaking into URLs or warnings. */
const SKIP_VALUE_FLAGS = new Set([
  '--proxy-user', '-U', '--cacert', '--capath', '--cert', '--key', '--pass', '--proxy', '-x',
  '--output', '-o', '--resolve', '--connect-timeout', '-m', '--max-time', '--referer', '-e', '--user-agent', '-A',
]);

/** Tokenizes a shell-style cURL command (single quotes, double quotes, `$'...'`, line continuations, escapes). */
export function tokenizeCurl(input: string): string[] | { error: string } {
  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let quote: "'" | '"' | "$'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      continue;
    }
    if (quote === "$'") {
      if (ch === "'") {
        quote = null;
      } else if (ch === '\\' && i + 1 < input.length) {
        const next = input[++i]!;
        if (next === 'n') current += '\n';
        else if (next === 'r') current += '\r';
        else if (next === 't') current += '\t';
        else current += next;
      } else {
        current += ch;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === '\\' && i + 1 < input.length) {
        const next = input[i + 1]!;
        if (next === '\n' || next === '\r') {
          if (next === '\r' && input[i + 2] === '\n') i++;
          i++;
        } else if (next === '"' || next === '\\' || next === '$' || next === '`') {
          current += next;
          i++;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '\\' && i + 1 < input.length) {
      const next = input[i + 1]!;
      if (next === '\n') {
        i++;
        continue;
      }
      if (next === '\r' && input[i + 2] === '\n') {
        i += 2;
        continue;
      }
      inToken = true;
      current += next;
      i++;
      continue;
    }
    if (ch === '$' && input[i + 1] === "'") {
      inToken = true;
      quote = "$'";
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inToken = true;
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    inToken = true;
    current += ch;
  }

  if (quote) return { error: `Unclosed ${quote === '"' ? 'double' : 'single'} quote in cURL command.` };
  if (inToken) tokens.push(current);
  return tokens;
}

function splitUrlQuery(rawUrl: string, warnings: string[]): { base: string; query: Array<{ key: string; value: string; enabled: boolean }> } {
  const cleaned = sanitizeUrl(rawUrl, warnings);
  const withoutHash = cleaned.split('#')[0] ?? cleaned;
  const qIdx = withoutHash.indexOf('?');
  if (qIdx < 0) return { base: withoutHash, query: [] };

  const base = withoutHash.slice(0, qIdx);
  const rawQuery = withoutHash.slice(qIdx + 1);
  const query: Array<{ key: string; value: string; enabled: boolean }> = [];
  for (const part of rawQuery.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const rawKey = eq >= 0 ? part.slice(0, eq) : part;
    const rawVal = eq >= 0 ? part.slice(eq + 1) : '';
    let key = rawKey;
    let val = rawVal;
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
    } catch {
      // Keep raw tokens if malformed/templated.
    }
    if (query.length < BRIDGE_LIMITS.rows) {
      query.push({ key: key.slice(0, BRIDGE_LIMITS.keyChars), value: sanitizePairValue(key, val, 'query', warnings).slice(0, BRIDGE_LIMITS.valueChars), enabled: true });
    } else {
      warnings.push('Some query parameters were skipped (limit reached).');
    }
  }
  return { base, query };
}

function defaultRequestName(method: string, url: string): string {
  try {
    const parsed = new URL(url);
    return cleanText(`${method} ${parsed.pathname === '/' ? parsed.host : parsed.pathname}`, SAVED_REQUEST_LIMITS.nameChars);
  } catch {
    return cleanText(`${method} ${url}`, SAVED_REQUEST_LIMITS.nameChars);
  }
}

/** Splits `--flag=value` and attached short flags (`-Hval`, `-XPOST`, `-d@file`) without echoing values in warnings. */
function splitFlag(tok: string): { flag: string; inlineValue?: string } {
  if (tok.startsWith('--')) {
    const eq = tok.indexOf('=');
    return eq > 0 ? { flag: tok.slice(0, eq), inlineValue: tok.slice(eq + 1) } : { flag: tok };
  }
  if (/^-[XHduFbxUeoAm]/.test(tok) && tok.length > 2) {
    return { flag: tok.slice(0, 2), inlineValue: tok.slice(2) };
  }
  return { flag: tok };
}

/** Parses a pasted cURL command into a single preview-only ImportPlan item. */
export function parseCurlImport(raw: string): ImportParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Paste a cURL command first.' };
  if (utf8Bytes(raw) > IMPORT_LIMITS.maxBytes) {
    return { ok: false, error: `Command is too large. Maximum size is ${Math.round(IMPORT_LIMITS.maxBytes / (1024 * 1024))} MB.` };
  }

  const tokens = tokenizeCurl(trimmed);
  if (!Array.isArray(tokens)) return { ok: false, error: tokens.error };
  if (tokens.length === 0) return { ok: false, error: 'Paste a cURL command first.' };

  let start = 0;
  if (/^curl(?:\.exe)?$/i.test(tokens[0]!)) start = 1;

  let explicitMethod: string | null = null;
  let url = '';
  let useGet = false;
  let contentType: string | null = null;
  let auth: BridgeAuth = { type: 'none' };
  let severity: ImportSeverity = 'supported';
  const warnings: string[] = [];
  const rawHeaders: Array<{ key: string; value: string }> = [];
  const dataParts: string[] = [];
  const urlencodedParts: string[] = [];
  let hasMultipart = false;
  let endOfFlags = false;

  const takeValue = (i: number, flag: string, inlineValue?: string): { value: string; next: number } | { error: string } => {
    if (inlineValue !== undefined) return { value: inlineValue, next: i };
    if (i + 1 >= tokens.length) return { error: `Flag "${flag}" is missing its value.` };
    return { value: tokens[i + 1]!, next: i + 1 };
  };

  const applyData = (flag: string, value: string) => {
    if (value.startsWith('@') && flag !== '--data-raw') {
      warnings.push('File body (@file) is not supported in the browser; paste the body manually.');
      severity = 'manual';
      return;
    }
    if (flag === '--data-urlencode') urlencodedParts.push(value);
    else dataParts.push(value);
  };

  for (let i = start; i < tokens.length; i++) {
    const tok = tokens[i]!;
    if (!endOfFlags && tok === '--') {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && tok.startsWith('-') && tok !== '-') {
      const { flag, inlineValue } = splitFlag(tok);

      if (flag === '-X' || flag === '--request') {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        explicitMethod = res.value.toUpperCase();
        i = res.next;
      } else if (flag === '--url') {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        url = res.value;
        i = res.next;
      } else if (flag === '-H' || flag === '--header') {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        const colon = res.value.indexOf(':');
        if (colon > 0) {
          rawHeaders.push({ key: res.value.slice(0, colon).trim(), value: res.value.slice(colon + 1).trim() });
        } else {
          warnings.push('Ignored malformed header.');
        }
        i = res.next;
      } else if (flag === '-d' || flag === '--data' || flag === '--data-raw' || flag === '--data-binary' || flag === '--data-ascii' || flag === '--data-urlencode') {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        applyData(flag, res.value);
        i = res.next;
      } else if (flag === '-u' || flag === '--user') {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        const colon = res.value.indexOf(':');
        const user = colon >= 0 ? res.value.slice(0, colon) : res.value;
        const safeUser = isKeyLikeUsername(user) ? '' : user.slice(0, BRIDGE_LIMITS.keyChars);
        if (isKeyLikeUsername(user)) warnings.push('Basic user name looked like a key and was cleared.');
        auth = { type: 'basic', values: { username: safeUser, password: { secret: 'password' } } };
        warnings.push('Basic password was not imported. Set the "password" secret in the extension.');
        i = res.next;
      } else if (flag === '--oauth2-bearer') {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        auth = { type: 'bearer', values: { token: { secret: 'token' } } };
        warnings.push('Bearer token was not imported. Set the "token" secret in the extension.');
        i = res.next;
      } else if (flag === '-F' || flag === '--form') {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        hasMultipart = true;
        warnings.push('Multipart form data (-F) needs manual setup in the browser runner.');
        severity = 'manual';
        i = res.next;
      } else if (flag === '-b' || flag === '--cookie') {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        warnings.push('Cookies (-b) were skipped because the browser runner omits cookies.');
        i = res.next;
      } else if (SKIP_VALUE_FLAGS.has(flag)) {
        const res = takeValue(i, flag, inlineValue);
        if ('error' in res) return { ok: false, error: res.error };
        warnings.push(`Unsupported cURL flag "${flag}" was ignored.`);
        i = res.next;
      } else if (flag === '-G' || flag === '--get') {
        useGet = true;
      } else if (flag === '-I' || flag === '--head') {
        explicitMethod = 'HEAD';
      } else if (flag === '-L' || flag === '--location') {
        warnings.push('Redirects (-L) are not followed by the browser runner.');
      } else if (flag === '-k' || flag === '--insecure') {
        warnings.push('Insecure TLS flag (-k) is ignored in the browser runner.');
      } else if (flag === '--compressed' || flag === '-s' || flag === '--silent' || flag === '-S' || flag === '--show-error' || flag === '-v' || flag === '--verbose' || flag === '-i' || flag === '--include') {
        // Known flags that do not affect the request definition.
      } else if (/^-[GsSvVikIL]+$/.test(flag)) {
        if (flag.includes('G')) useGet = true;
        if (flag.includes('I')) explicitMethod = 'HEAD';
        if (flag.includes('L')) warnings.push('Redirects (-L) are not followed by the browser runner.');
        if (flag.includes('k')) warnings.push('Insecure TLS flag (-k) is ignored in the browser runner.');
      } else {
        // Never echo `inlineValue` or the full token, which may hold a secret (`--token=secret`).
        warnings.push(`Unsupported cURL flag "${flag}" was ignored.`);
      }
      continue;
    }

    if (!url) url = tok;
    else warnings.push('Ignored extra argument in cURL command.');
  }

  if (!url) return { ok: false, error: 'No URL found in the cURL command.' };
  const { base: cleanBase, query } = splitUrlQuery(url, warnings);
  if (!/^https?:\/\//i.test(cleanBase) && !/^\{\{/.test(cleanBase)) {
    return { ok: false, error: 'Expected an http:// or https:// URL in the cURL command.' };
  }

  const hasBodyInput = dataParts.length > 0 || urlencodedParts.length > 0;
  const method = explicitMethod ?? (useGet ? 'GET' : hasBodyInput || hasMultipart ? 'POST' : 'GET');
  if (!isValidMethod(method)) return { ok: false, error: `Invalid HTTP method "${method}".` };

  const headers: Array<{ key: string; value: string; enabled: boolean }> = [];
  for (const h of rawHeaders) {
    const lower = h.key.toLowerCase();
    if (lower === 'authorization') {
      if (TEMPLATE_ONLY.test(h.value.trim()) && auth.type === 'none') {
        headers.push({ key: 'Authorization', value: sanitizeHeaderValue(h.value), enabled: true });
        continue;
      }
      if (/^bearer\s+/i.test(h.value)) {
        if (auth.type !== 'none') warnings.push('Authorization header replaced earlier authentication flag.');
        auth = { type: 'bearer', values: { token: { secret: 'token' } } };
        warnings.push('Bearer token was not imported. Set the "token" secret in the extension.');
      } else if (/^basic\s+/i.test(h.value)) {
        if (auth.type !== 'none') warnings.push('Authorization header replaced earlier authentication flag.');
        auth = { type: 'basic', values: { username: '', password: { secret: 'password' } } };
        warnings.push('Basic credentials were not imported. Set the "password" secret in the extension.');
      } else if (auth.type === 'none') {
        warnings.push('Authorization header value was cleared.');
        headers.push({ key: 'Authorization', value: '', enabled: true });
      } else {
        warnings.push('Authorization header was dropped because another authentication option is set.');
      }
      continue;
    }
    if (lower === 'content-type') {
      contentType = cleanText(h.value.split(';')[0] ?? h.value, BRIDGE_LIMITS.keyChars) || null;
      continue;
    }
    if (headers.length >= BRIDGE_LIMITS.rows) {
      warnings.push('Some headers were skipped (limit reached).');
      continue;
    }
    const safeVal = sanitizeHeaderValue(sanitizePairValue(h.key, h.value, 'header', warnings));
    headers.push({ key: h.key.slice(0, BRIDGE_LIMITS.keyChars), value: safeVal, enabled: true });
  }

  // Handle -G with data -> append sanitized query rows.
  if (useGet && (dataParts.length > 0 || urlencodedParts.length > 0)) {
    for (const part of [...dataParts, ...urlencodedParts]) {
      for (const [k, v] of new URLSearchParams(part)) {
        if (query.length < BRIDGE_LIMITS.rows) {
          query.push({ key: k.slice(0, BRIDGE_LIMITS.keyChars), value: sanitizePairValue(k, v, 'query', warnings).slice(0, BRIDGE_LIMITS.valueChars), enabled: true });
        } else {
          warnings.push('Some query parameters were skipped (limit reached).');
        }
      }
    }
  }

  let body: { kind: 'none' } | { kind: 'raw'; mime: string; text: string } = { kind: 'none' };
  if (!useGet && method !== 'GET' && method !== 'HEAD') {
    if (urlencodedParts.length > 0) {
      const params = new URLSearchParams();
      for (const part of dataParts) {
        for (const [k, v] of new URLSearchParams(part)) {
          params.append(k, sanitizePairValue(k, v, 'query', warnings));
        }
      }
      for (const part of urlencodedParts) {
        const eq = part.indexOf('=');
        if (eq >= 0) {
          const k = part.slice(0, eq);
          const v = part.slice(eq + 1);
          params.append(k, sanitizePairValue(k, v, 'query', warnings));
        } else {
          params.append(part, '');
        }
      }
      body = { kind: 'raw', mime: contentType ?? 'application/x-www-form-urlencoded', text: params.toString().slice(0, BRIDGE_LIMITS.bodyChars) };
    } else if (dataParts.length > 0) {
      const joined = dataParts.join('&');
      const looksJson = (contentType?.toLowerCase().includes('json') ?? false) || /^[\s]*[{[]/.test(joined);
      if (looksJson) {
        const mime = contentType ?? 'application/json';
        body = { kind: 'raw', mime, text: sanitizeRawBodyText(joined, mime, warnings).slice(0, BRIDGE_LIMITS.bodyChars) };
      } else if ((contentType?.toLowerCase().includes('x-www-form-urlencoded') ?? false) || (!contentType && joined.includes('='))) {
        const params = new URLSearchParams();
        for (const [k, v] of new URLSearchParams(joined)) {
          params.append(k, sanitizePairValue(k, v, 'query', warnings));
        }
        body = { kind: 'raw', mime: contentType ?? 'application/x-www-form-urlencoded', text: params.toString().slice(0, BRIDGE_LIMITS.bodyChars) };
      } else {
        body = { kind: 'raw', mime: contentType ?? 'text/plain', text: joined.slice(0, BRIDGE_LIMITS.bodyChars) };
      }
    }
  } else if (hasBodyInput && !useGet) {
    warnings.push(`Body ignored for ${method} request.`);
  }

  const candidate = {
    format: 1 as const,
    definition: {
      method,
      url: cleanBase,
      query,
      headers,
      auth,
      body,
      settings: { followRedirects: false, maxRedirects: 0, timeouts: DEFAULT_TIMEOUTS },
      source: { kind: 'curl' as const },
    },
    variables: [],
  };

  const validated = validateSavedContent(candidate);
  if (!validated.ok) return { ok: false, error: validated.error };

  const dedupedWarnings = uniqueWarnings(warnings);
  if (dedupedWarnings.length > 0 && severity === 'supported') severity = 'warning';
  const missingSecrets = secretNamesOf(validated.content);
  const name = defaultRequestName(method, cleanBase);

  return {
    ok: true,
    plan: {
      source: 'curl',
      title: 'Imported cURL',
      items: [{
        id: 'curl:0',
        folderPath: [],
        name,
        method,
        url: cleanBase,
        content: validated.content,
        status: severity,
        action: 'add',
        warnings: dedupedWarnings,
        missingSecrets,
      }],
      warnings: [],
      missingSecrets,
    },
  };
}
