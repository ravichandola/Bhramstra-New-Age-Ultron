import { BRIDGE_LIMITS, SAVED_REQUEST_LIMITS, type BridgeAuth } from '@bhramastra/api-contracts';
import { isCredentialName } from '@bhramastra/api-core';
import { parseSpecDocument } from './parseDocument';
import {
  cleanText,
  DEFAULT_TIMEOUTS,
  isKeyLikeUsername,
  isValidMethod,
  sanitizeFolderPath,
  sanitizeHeaderValue,
  sanitizePairValue,
  sanitizeRawBodyText,
  sanitizeUrl,
  oauthAuthFrom,
  secretNamesOf,
  toSecretName,
  uniqueWarnings,
  validateSavedContent,
} from './sanitize';
import { IMPORT_LIMITS, type ImportedRequestItem, type ImportParseResult, type ImportSeverity } from './types';

type Obj = Record<string, unknown>;
type KvRow = { key: string; value: string; enabled: boolean };

const TEMPLATE_ONLY = /^(?:[A-Za-z][A-Za-z-]*\s+)?\{\{[^{}]+\}\}$/;
const VAR_RE = /\{\{([^{}]+)\}\}/g;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function bumpSeverity(current: ImportSeverity, next: ImportSeverity): ImportSeverity {
  if (current === 'manual' || next === 'manual') return 'manual';
  if (current === 'warning' || next === 'warning') return 'warning';
  return 'supported';
}

function collectUsedVars(texts: readonly string[]): Set<string> {
  const used = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(VAR_RE)) {
      const name = match[1]?.trim() ?? '';
      if (name && !name.startsWith('$')) used.add(name);
    }
  }
  return used;
}

type ImportedBody =
  | { kind: 'none' }
  | { kind: 'raw'; mime: string; text: string }
  | {
    kind: 'multipart';
    parts: Array<
      | { kind: 'text'; key: string; value: string; enabled: boolean; contentType?: string }
      | { kind: 'file'; key: string; fileRef: string; enabled: boolean; contentType?: string }
    >;
  }
  | { kind: 'binary'; fileRef: string; contentType?: string };

/** Extracts only the base file name hint from a Postman `src` path so local directories are never saved. */
function basenameHint(src: unknown, fallback: string): string {
  const raw = typeof src === 'string'
    ? src
    : Array.isArray(src) && typeof src[0] === 'string'
      ? src[0]
      : '';
  const base = raw.split(/[\\/]/).pop()?.replace(/[\r\n\0]/g, '').trim() ?? '';
  const safeBase = base && base !== '.' && base !== '..' ? base : '';
  return cleanText(safeBase || fallback || 'file', BRIDGE_LIMITS.keyChars) || 'file';
}

function collectStructuredCredentialVars(text: string, mime: string, addFrom: (value: string) => void): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  if (mime.toLowerCase().includes('json') || /^[{[]/.test(trimmed)) {
    const walk = (v: unknown, depth = 0) => {
      if (depth > IMPORT_LIMITS.maxExampleDepth || !v || typeof v !== 'object') return;
      if (Array.isArray(v)) {
        for (const entry of v) walk(entry, depth + 1);
        return;
      }
      for (const [k, entry] of Object.entries(v as Record<string, unknown>)) {
        if (isCredentialName(k) && typeof entry === 'string') addFrom(entry);
        else walk(entry, depth + 1);
      }
    };
    try {
      walk(JSON.parse(trimmed));
    } catch {
      // Invalid JSON is already cleared by sanitizeRawBodyText.
    }
  } else if (mime.toLowerCase().includes('x-www-form-urlencoded') || /^[^=\s]+=[^&]*(&[^=\s]+=[^&]*)+$/.test(trimmed)) {
    for (const [k, v] of new URLSearchParams(trimmed)) {
      if (isCredentialName(k)) addFrom(v);
    }
  }
}

function collectCredentialTemplateVars(
  rawHeaders: readonly KvRow[],
  rawQuery: readonly KvRow[],
  auth: BridgeAuth,
  body: ImportedBody,
): Set<string> {
  const secretVars = new Set<string>();
  const addFrom = (text: string) => {
    for (const match of text.matchAll(VAR_RE)) {
      const name = match[1]?.trim() ?? '';
      if (name && !name.startsWith('$')) secretVars.add(name);
    }
  };
  for (const row of rawHeaders) if (isCredentialName(row.key.trim())) addFrom(row.value);
  for (const row of rawQuery) if (isCredentialName(row.key.trim())) addFrom(row.value);
  if (auth.type === 'basic') addFrom(auth.values.username);
  if (auth.type === 'api_key') addFrom(auth.values.name);
  if (body.kind === 'multipart') {
    for (const part of body.parts) {
      if (part.kind !== 'text') continue;
      if (isCredentialName(part.key.trim())) addFrom(part.value);
      collectStructuredCredentialVars(part.value, part.contentType ?? '', addFrom);
    }
  } else if (body.kind === 'raw') {
    collectStructuredCredentialVars(body.text, body.mime, addFrom);
  }
  return secretVars;
}

function sanitizeVariableValue(key: string, rawVal: string, warnings: string[]): string {
  const pairSafe = sanitizePairValue(key, rawVal, 'variable', warnings);
  if (!pairSafe) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(pairSafe.trim())) {
    return sanitizeUrl(pairSafe, warnings);
  }
  return pairSafe;
}

function postmanKeyValueMap(authObj: Obj, keyName: string): Map<string, string> {
  const map = new Map<string, string>();
  const list = authObj[keyName];
  if (!Array.isArray(list)) return map;
  for (const entry of list) {
    if (!isObj(entry) || typeof entry.key !== 'string') continue;
    const value = typeof entry.value === 'string' ? entry.value : entry.value === undefined || entry.value === null ? '' : String(entry.value);
    map.set(entry.key, value);
  }
  return map;
}

function resolvePostmanAuth(authInput: unknown, warnings: string[]): { auth: BridgeAuth; severity: ImportSeverity } | null {
  if (!isObj(authInput) || typeof authInput.type !== 'string') return null;
  const kind = authInput.type.toLowerCase();
  if (kind === 'noauth') return { auth: { type: 'none' }, severity: 'supported' };

  if (kind === 'bearer') {
    const kv = postmanKeyValueMap(authInput, 'bearer');
    const rawToken = kv.get('token') ?? '';
    if (rawToken.trim()) warnings.push('Bearer token value was not imported. Set the "token" secret in the extension.');
    return { auth: { type: 'bearer', values: { token: { secret: 'token' } } }, severity: 'supported' };
  }

  if (kind === 'basic') {
    const kv = postmanKeyValueMap(authInput, 'basic');
    const rawUser = kv.get('username') ?? '';
    const safeUser = isKeyLikeUsername(rawUser) ? '' : rawUser.slice(0, BRIDGE_LIMITS.keyChars);
    if (isKeyLikeUsername(rawUser)) warnings.push('Basic user name looked like a key and was cleared.');
    if ((kv.get('password') ?? '').trim()) warnings.push('Basic password value was not imported. Set the "password" secret in the extension.');
    return { auth: { type: 'basic', values: { username: safeUser, password: { secret: 'password' } } }, severity: 'supported' };
  }

  if (kind === 'apikey') {
    const kv = postmanKeyValueMap(authInput, 'apikey');
    const rawIn = (kv.get('in') ?? 'header').trim().toLowerCase();
    if (rawIn !== 'header' && rawIn !== 'query') {
      warnings.push(`API key location "${rawIn.slice(0, 40)}" needs manual setup.`);
      return { auth: { type: 'none' }, severity: 'manual' };
    }
    const keyName = (kv.get('key') ?? 'X-Api-Key').trim().slice(0, BRIDGE_LIMITS.keyChars) || 'X-Api-Key';
    if ((kv.get('value') ?? '').trim()) warnings.push(`API key value for "${keyName}" was not imported. Set the secret in the extension.`);
    return {
      auth: {
        type: 'api_key',
        values: {
          location: rawIn,
          name: keyName,
          value: { secret: toSecretName(keyName, 'api_key') },
        },
      },
      severity: 'supported',
    };
  }

  if (kind === 'oauth2') {
    const kv = postmanKeyValueMap(authInput, 'oauth2');
    const grantType = (kv.get('grant_type') ?? 'authorization_code').trim().toLowerCase();
    const grant = grantType === 'client_credentials' ? 'client_credentials'
      : grantType === 'authorization_code' || grantType === 'authorization_code_with_pkce' ? 'authorization_code' : null;
    if (!grant) {
      warnings.push(`OAuth 2.0 grant type "${cleanText(grantType, 40)}" needs manual setup.`);
      return { auth: { type: 'none' }, severity: 'manual' };
    }
    if (grant === 'authorization_code' && grantType !== 'authorization_code_with_pkce') {
      warnings.push('OAuth 2.0 authorization code is imported with PKCE, which the extension always uses. Check your provider allows it.');
    }
    const clientId = (kv.get('clientId') ?? '').trim();
    const authType = (kv.get('client_authentication') ?? 'header').trim().toLowerCase();
    const auth = oauthAuthFrom({
      grant,
      tokenUrl: kv.get('accessTokenUrl'),
      authUrl: kv.get('authUrl'),
      clientId: clientId || undefined,
      scopes: (kv.get('scope') ?? '').split(/\s+/).filter(Boolean),
      secretName: 'client_secret',
      clientAuth: authType === 'body' ? 'body' : 'basic',
    });
    if (!auth) {
      warnings.push('OAuth 2.0 needs manual setup: the token URL must be a complete https address.');
      return { auth: { type: 'none' }, severity: 'manual' };
    }
    if ((kv.get('clientSecret') ?? '').trim()) warnings.push('The OAuth 2.0 client secret value was not imported. Set the "client_secret" secret in the extension.');
    return { auth, severity: 'warning' };
  }

  warnings.push(`Authentication type "${cleanText(authInput.type, 40)}" needs manual setup.`);
  return { auth: { type: 'none' }, severity: 'manual' };
}

function parseCollectionVariables(list: unknown, warnings: string[]): Map<string, string> {
  const vars = new Map<string, string>();
  if (!Array.isArray(list)) return vars;
  for (const entry of list) {
    if (!isObj(entry) || typeof entry.key !== 'string') continue;
    const key = entry.key.trim();
    if (!key || key.startsWith('$') || entry.disabled === true) continue;
    const rawVal = typeof entry.value === 'string' ? entry.value : entry.value === undefined || entry.value === null ? '' : String(entry.value);
    vars.set(key, sanitizeVariableValue(key, rawVal, warnings));
  }
  return vars;
}

function extractUrl(rawUrl: unknown, warnings: string[]): { url: string; query: KvRow[]; pathVars: Map<string, string>; pathParamNames: string[] } {
  const query: KvRow[] = [];
  const pathVars = new Map<string, string>();
  const pathParamNames: string[] = [];
  let url = '';

  if (typeof rawUrl === 'string') {
    url = rawUrl.trim();
  } else if (isObj(rawUrl)) {
    if (typeof rawUrl.raw === 'string' && rawUrl.raw.trim()) {
      url = rawUrl.raw.trim();
    } else {
      const protocol = typeof rawUrl.protocol === 'string' && rawUrl.protocol.trim() ? `${rawUrl.protocol.trim()}://` : 'https://';
      const host = Array.isArray(rawUrl.host) ? rawUrl.host.join('.') : typeof rawUrl.host === 'string' ? rawUrl.host : '';
      const port = typeof rawUrl.port === 'string' && rawUrl.port.trim() ? `:${rawUrl.port.trim()}` : '';
      const path = Array.isArray(rawUrl.path) ? `/${rawUrl.path.join('/')}` : typeof rawUrl.path === 'string' ? rawUrl.path : '';
      url = `${protocol}${host}${port}${path}`;
    }

    if (Array.isArray(rawUrl.query)) {
      for (const entry of rawUrl.query) {
        if (!isObj(entry) || typeof entry.key !== 'string') continue;
        if (query.length >= BRIDGE_LIMITS.rows) {
          warnings.push('Some query parameters were skipped (limit reached).');
          break;
        }
        const key = entry.key.slice(0, BRIDGE_LIMITS.keyChars);
        const val = typeof entry.value === 'string' ? entry.value : entry.value === undefined || entry.value === null ? '' : String(entry.value);
        query.push({
          key,
          value: sanitizePairValue(key, val, 'query', warnings).slice(0, BRIDGE_LIMITS.valueChars),
          enabled: entry.disabled !== true,
        });
      }
    }

    if (Array.isArray(rawUrl.variable)) {
      for (const entry of rawUrl.variable) {
        if (!isObj(entry) || typeof entry.key !== 'string' || entry.disabled === true) continue;
        const key = entry.key.trim();
        if (!key || key.startsWith('$')) continue;
        const val = typeof entry.value === 'string' ? entry.value : entry.value === undefined || entry.value === null ? '' : String(entry.value);
        pathVars.set(key, sanitizeVariableValue(key, val, warnings));
      }
    }
  }

  url = sanitizeUrl(url, warnings);

  // Split query string into query rows only when structured query rows were not already provided.
  const withoutHash = url.split('#')[0] ?? url;
  const qIdx = withoutHash.indexOf('?');
  if (qIdx >= 0) {
    const rawQuery = withoutHash.slice(qIdx + 1);
    url = withoutHash.slice(0, qIdx);
    if (query.length === 0 && rawQuery) {
      for (const part of rawQuery.split('&')) {
        if (!part) continue;
        if (query.length >= BRIDGE_LIMITS.rows) {
          warnings.push('Some query parameters were skipped (limit reached).');
          break;
        }
        const eq = part.indexOf('=');
        const rawKey = eq >= 0 ? part.slice(0, eq) : part;
        const rawVal = eq >= 0 ? part.slice(eq + 1) : '';
        let key = rawKey;
        let val = rawVal;
        try {
          key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
          val = decodeURIComponent(rawVal.replace(/\+/g, ' '));
        } catch {
          // Leave raw key/value when templated.
        }
        query.push({
          key: key.slice(0, BRIDGE_LIMITS.keyChars),
          value: sanitizePairValue(key, val, 'query', warnings).slice(0, BRIDGE_LIMITS.valueChars),
          enabled: true,
        });
      }
    }
  }

  // Convert Postman `:param` path variables to `{{param}}` syntax (handles `https://...`, `{{scheme}}://{{host}}/...`, and `{{baseUrl}}/...`).
  const schemeEnd = url.indexOf('://');
  const pathStart = schemeEnd >= 0 ? url.indexOf('/', schemeEnd + 3) : url.indexOf('/');
  if (pathStart >= 0) {
    const origin = url.slice(0, pathStart);
    const path = url.slice(pathStart).replace(/\/:([A-Za-z_][A-Za-z0-9_]*)/g, (_m, name: string) => {
      pathParamNames.push(name);
      return `/{{${name}}}`;
    });
    url = `${origin}${path}`;
  }

  return { url, query, pathVars, pathParamNames };
}

function rawMimeForLanguage(language: unknown, headerMime: string | null): string {
  if (headerMime) return sanitizeHeaderValue(headerMime);
  if (language === 'json') return 'application/json';
  if (language === 'xml') return 'application/xml';
  if (language === 'html') return 'text/html';
  if (language === 'javascript') return 'application/javascript';
  return 'text/plain';
}

function hasScripts(events: unknown): boolean {
  if (!Array.isArray(events)) return false;
  return events.some((ev) => {
    if (!isObj(ev) || !isObj(ev.script)) return false;
    const exec = ev.script.exec;
    if (typeof exec === 'string') return exec.trim() !== '';
    if (Array.isArray(exec)) return exec.some((line) => typeof line === 'string' && line.trim() !== '');
    return false;
  });
}

function isPostmanCollection(doc: Obj): boolean {
  if (!Array.isArray(doc.item)) return false;
  const info = isObj(doc.info) ? doc.info : null;
  if (!info) return false;
  if (typeof info.schema === 'string' && /getpostman\.com\/json\/collection\/v2\.(0|1)/i.test(info.schema)) return true;
  if (typeof info._postman_id === 'string') return true;
  return typeof info.name === 'string' && info.name.trim().length > 0 && doc.swagger === undefined && doc.openapi === undefined;
}

/** Parses a Postman Collection v2.0/v2.1 JSON document into a preview-only ImportPlan. */
export function parsePostmanImport(raw: string): ImportParseResult {
  const parsed = parseSpecDocument(raw, 'Postman Collection v2.1 JSON');
  if (!parsed.ok) return parsed;
  const doc = parsed.data;

  if (!isPostmanCollection(doc)) {
    return { ok: false, error: 'Unsupported document. Expected a Postman Collection v2.1 JSON export.' };
  }

  const info = doc.info as Obj;
  const title = typeof info.name === 'string' && info.name.trim()
    ? cleanText(info.name, SAVED_REQUEST_LIMITS.nameChars)
    : 'Imported Postman Collection';

  const docWarnings: string[] = [];
  const collectionVars = parseCollectionVariables(doc.variable, docWarnings);
  if (hasScripts(doc.event)) {
    docWarnings.push('Collection pre-request/test scripts are not run or imported yet.');
  }

  const rootAuth = doc.auth;
  const items: ImportedRequestItem[] = [];
  let skippedForCap = 0;
  let flattenedFolders = false;

  const walk = (nodes: unknown[], folderPath: string[], inheritedAuth: unknown, inheritedScripts: boolean) => {
    for (const rawNode of nodes) {
      if (!isObj(rawNode)) continue;

      if (Array.isArray(rawNode.item)) {
        const name = typeof rawNode.name === 'string' && rawNode.name.trim()
          ? cleanText(rawNode.name, SAVED_REQUEST_LIMITS.nameChars)
          : 'Folder';
        const nextPath = [...folderPath, name];
        if (nextPath.length > SAVED_REQUEST_LIMITS.folderDepth - 1) flattenedFolders = true;
        // Postman emits `"auth": null` for "inherit auth from parent".
        const folderAuth = rawNode.auth != null ? rawNode.auth : inheritedAuth;
        walk(rawNode.item, nextPath, folderAuth, inheritedScripts || hasScripts(rawNode.event));
        continue;
      }

      if (!isObj(rawNode.request)) continue;
      if (items.length >= IMPORT_LIMITS.maxEndpoints) {
        skippedForCap++;
        continue;
      }

      const req = rawNode.request;
      const warnings: string[] = [];
      let severity: ImportSeverity = 'supported';
      const method = (typeof req.method === 'string' ? req.method.trim().toUpperCase() : 'GET') || 'GET';
      if (!isValidMethod(method)) {
        docWarnings.push(`Skipped "${typeof rawNode.name === 'string' ? rawNode.name : 'request'}": invalid HTTP method "${method}".`);
        continue;
      }

      const name = cleanText(
        typeof rawNode.name === 'string' && rawNode.name.trim() ? rawNode.name : `${method} request`,
        SAVED_REQUEST_LIMITS.nameChars,
      );

      if (inheritedScripts || hasScripts(rawNode.event)) {
        warnings.push('Pre-request/test scripts are not run or imported yet.');
      }

      const authSource = req.auth != null ? req.auth : inheritedAuth;
      const resolvedAuth = resolvePostmanAuth(authSource, warnings);
      let auth: BridgeAuth = resolvedAuth?.auth ?? { type: 'none' };
      if (resolvedAuth) severity = bumpSeverity(severity, resolvedAuth.severity);

      const { url, query, pathVars, pathParamNames } = extractUrl(req.url, warnings);
      if (!url) {
        docWarnings.push(`Skipped "${name}": request has no URL.`);
        continue;
      }

      const headers: KvRow[] = [];
      let contentType: string | null = null;
      if (Array.isArray(req.header)) {
        for (const h of req.header) {
          if (!isObj(h) || typeof h.key !== 'string' || !h.key.trim()) continue;
          const hKey = h.key.trim();
          const hVal = typeof h.value === 'string' ? h.value : '';
          const enabled = h.disabled !== true;
          const lower = hKey.toLowerCase();
          if (lower === 'content-type') {
            if (enabled) contentType = sanitizeHeaderValue(cleanText(hVal.split(';')[0] ?? hVal, BRIDGE_LIMITS.keyChars)) || null;
            continue;
          }
          if (lower === 'authorization') {
            if (!enabled) continue;
            if (TEMPLATE_ONLY.test(hVal.trim()) && auth.type === 'none') {
              headers.push({ key: 'Authorization', value: sanitizeHeaderValue(hVal), enabled: true });
              continue;
            }
            if (auth.type !== 'none') {
              warnings.push('Authorization header was dropped because another authentication option is set.');
              continue;
            }
            if (/^bearer\s+/i.test(hVal)) {
              auth = { type: 'bearer', values: { token: { secret: 'token' } } };
              warnings.push('Bearer token value was not imported. Set the "token" secret in the extension.');
              continue;
            }
            if (/^basic\s+/i.test(hVal)) {
              auth = { type: 'basic', values: { username: '', password: { secret: 'password' } } };
              warnings.push('Basic credentials were not imported. Set the "password" secret in the extension.');
              continue;
            }
            headers.push({ key: 'Authorization', value: '', enabled: true });
            warnings.push('Authorization header value was cleared.');
            continue;
          }
          if (auth.type === 'api_key' && auth.values.location === 'header' && auth.values.name.toLowerCase() === lower) {
            continue;
          }
          if (headers.length >= BRIDGE_LIMITS.rows) {
            warnings.push('Some headers were skipped (limit reached).');
            break;
          }
          const safeVal = sanitizeHeaderValue(sanitizePairValue(hKey, hVal, 'header', warnings));
          headers.push({ key: hKey.slice(0, BRIDGE_LIMITS.keyChars), value: safeVal, enabled });
        }
      }

      const filteredQuery = auth.type === 'api_key' && auth.values.location === 'query'
        ? query.filter((q) => q.key.toLowerCase() !== auth.values.name.toLowerCase())
        : query;

      let body: ImportedBody = { kind: 'none' };
      if (method !== 'GET' && method !== 'HEAD' && isObj(req.body) && req.body.disabled !== true) {
        const mode = req.body.mode;
        if (mode === 'raw' && typeof req.body.raw === 'string') {
          const lang = isObj(req.body.options) && isObj(req.body.options.raw) ? req.body.options.raw.language : undefined;
          const mime = rawMimeForLanguage(lang, contentType);
          body = { kind: 'raw', mime, text: sanitizeRawBodyText(req.body.raw, mime, warnings).slice(0, BRIDGE_LIMITS.bodyChars) };
        } else if (mode === 'urlencoded' && Array.isArray(req.body.urlencoded)) {
          const params = new URLSearchParams();
          for (const entry of req.body.urlencoded) {
            if (!isObj(entry) || entry.disabled === true || typeof entry.key !== 'string') continue;
            const val = typeof entry.value === 'string' ? entry.value : '';
            params.append(entry.key, sanitizePairValue(entry.key, val, 'query', warnings));
          }
          body = { kind: 'raw', mime: contentType ?? 'application/x-www-form-urlencoded', text: params.toString().slice(0, BRIDGE_LIMITS.bodyChars) };
        } else if (mode === 'formdata' && Array.isArray(req.body.formdata)) {
          const parts: Extract<ImportedBody, { kind: 'multipart' }>['parts'] = [];
          let hasFile = false;
          for (const entry of req.body.formdata) {
            if (parts.length >= BRIDGE_LIMITS.rows) {
              warnings.push(`Multipart body trimmed to ${BRIDGE_LIMITS.rows} parts.`);
              break;
            }
            if (!isObj(entry) || typeof entry.key !== 'string') continue;
            const key = cleanText(entry.key.replace(/[\r\n\0]/g, ''), BRIDGE_LIMITS.keyChars);
            if (!key) continue;
            const enabled = entry.disabled !== true;
            const rawCt = typeof entry.contentType === 'string' ? cleanText(entry.contentType.split(/[,;]/)[0] ?? entry.contentType, BRIDGE_LIMITS.keyChars) : '';
            const ct = rawCt && /^[\t\x20-\x7e\x80-\xff]+$/.test(rawCt) ? rawCt : undefined;
            if (entry.type === 'file') {
              hasFile = true;
              parts.push({ kind: 'file', key, fileRef: basenameHint(entry.src, key), enabled, ...(ct ? { contentType: ct } : {}) });
            } else {
              const rawVal = typeof entry.value === 'string' ? entry.value : '';
              const nestedClean = sanitizeRawBodyText(rawVal, ct ?? '', warnings);
              const safeVal = sanitizePairValue(key, nestedClean, 'query', warnings).slice(0, BRIDGE_LIMITS.valueChars);
              parts.push({ kind: 'text', key, value: safeVal, enabled, ...(ct ? { contentType: ct } : {}) });
            }
          }
          body = { kind: 'multipart', parts };
          if (hasFile) {
            warnings.push('File parts need a file chosen before sending.');
            severity = bumpSeverity(severity, 'warning');
          } else if (parts.length === 0) {
            warnings.push('Multipart body has no fields; add parts before sending.');
            severity = bumpSeverity(severity, 'warning');
          }
        } else if (mode === 'file') {
          const fileObj = isObj(req.body.file) ? req.body.file : undefined;
          const fileRef = basenameHint(fileObj?.src, 'file');
          const ct = contentType && /^[\t\x20-\x7e\x80-\xff]+$/.test(contentType) ? contentType.slice(0, BRIDGE_LIMITS.keyChars) : undefined;
          body = { kind: 'binary', fileRef, ...(ct ? { contentType: ct } : {}) };
          warnings.push('Binary body needs a file chosen before sending.');
          severity = bumpSeverity(severity, 'warning');
        } else if (mode === 'graphql') {
          warnings.push(`Body mode "${mode}" needs manual setup in the browser runner.`);
          severity = bumpSeverity(severity, 'manual');
        }
      }

      // Attach path variables and collection variables referenced by this request.
      const used = collectUsedVars([
        url,
        ...filteredQuery.flatMap((q) => [q.key, q.value]),
        ...headers.flatMap((h) => [h.key, h.value]),
        auth.type === 'api_key' ? auth.values.name : auth.type === 'basic' ? auth.values.username : '',
        ...(auth.type === 'oauth2' ? [auth.values.tokenUrl, auth.values.authUrl, auth.values.clientId, auth.values.scopes] : []),
        body.kind === 'raw' ? body.mime : '',
        body.kind === 'raw' ? body.text : '',
        ...(body.kind === 'multipart' ? body.parts.flatMap((p) => [p.key, p.kind === 'text' ? p.value : '', p.contentType ?? '']) : []),
        ...(body.kind === 'binary' ? [body.contentType ?? ''] : []),
      ]);
      const varMap = new Map<string, string>();
      for (const [k, v] of pathVars.entries()) varMap.set(k, v);
      for (const name of used) {
        if (!varMap.has(name) && collectionVars.has(name)) {
          varMap.set(name, collectionVars.get(name)!);
        }
      }
      if (auth.type === 'oauth2' && auth.values.clientId.includes('{{client_id}}') && !varMap.has('client_id')) varMap.set('client_id', '');
      for (const paramName of pathParamNames) {
        if (!varMap.has(paramName)) varMap.set(paramName, '');
      }

      // Never save a literal value in any variable referenced inside a credential position (even if non-credential-named).
      const credentialVars = collectCredentialTemplateVars(headers, filteredQuery, auth, body);
      const variableRows = [...varMap.entries()]
        .slice(0, SAVED_REQUEST_LIMITS.variables)
        .map(([key, value]) => ({
          key: key.slice(0, BRIDGE_LIMITS.keyChars),
          value: isCredentialName(key) || credentialVars.has(key) ? '' : value,
        }));

      const itemRef = typeof rawNode.id === 'string' && rawNode.id.trim() ? cleanText(rawNode.id, 200) : undefined;
      const candidate = {
        format: 1 as const,
        definition: {
          method,
          url,
          query: filteredQuery,
          headers,
          auth,
          body,
          settings: { followRedirects: false, maxRedirects: 0, timeouts: DEFAULT_TIMEOUTS },
          source: itemRef ? { kind: 'postman' as const, ref: itemRef } : { kind: 'postman' as const },
        },
        variables: variableRows,
      };

      const validated = validateSavedContent(candidate);
      if (!validated.ok) {
        docWarnings.push(`Skipped "${name}": ${validated.error}`);
        continue;
      }

      const dedupedWarnings = uniqueWarnings(warnings);
      if (dedupedWarnings.length > 0 && severity === 'supported') severity = 'warning';

      items.push({
        id: `pm:${items.length}:${itemRef ?? name}`,
        folderPath: sanitizeFolderPath(folderPath),
        name,
        method,
        url,
        content: validated.content,
        status: severity,
        action: 'add',
        warnings: dedupedWarnings,
        missingSecrets: secretNamesOf(validated.content),
      });
    }
  };

  walk(doc.item as unknown[], [], rootAuth, false);

  if (flattenedFolders) {
    docWarnings.push(`Nested folders deeper than ${SAVED_REQUEST_LIMITS.folderDepth - 1} levels were flattened to fit workspace limits.`);
  }
  if (skippedForCap > 0) {
    docWarnings.push(`Only the first ${IMPORT_LIMITS.maxEndpoints} requests were loaded (${skippedForCap} more skipped).`);
  }
  if (items.length === 0) {
    return { ok: false, error: 'No requests were found in this Postman collection.' };
  }

  const missingSecrets = [...new Set(items.flatMap((item) => item.missingSecrets))];
  return {
    ok: true,
    plan: {
      source: 'postman',
      title,
      specVersion: 'Postman v2.1',
      baseUrl: collectionVars.get('baseUrl') || undefined,
      items,
      warnings: uniqueWarnings(docWarnings),
      missingSecrets,
    },
  };
}
