import { BRIDGE_LIMITS, SAVED_REQUEST_LIMITS, parseHttpUrl, type BridgeAuth } from '@bhramastra/api-contracts';
import { isCredentialName } from '@bhramastra/api-core';
import { parseSpecDocument } from './parseDocument';
import {
  cleanText,
  DEFAULT_TIMEOUTS,
  isValidMethod,
  oauthAuthFrom,
  sanitizeFolderPath,
  sanitizeHeaderValue,
  sanitizeJsonValue,
  sanitizePairValue,
  sanitizeRawBodyText,
  sanitizeUrl,
  secretNamesOf,
  toSecretName,
  uniqueWarnings,
  validateSavedContent,
} from './sanitize';
import { IMPORT_LIMITS, type ImportedRequestItem, type ImportParseResult, type ImportSeverity } from './types';

type Obj = Record<string, unknown>;

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o: Obj, key: string) => Object.prototype.hasOwnProperty.call(o, key);

function unescapePointer(segment: string): string {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep raw segment if percent-encoding is malformed.
  }
  return decoded.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** Resolves only local `#/...` JSON pointers. External `$ref`s are refused and reported. */
function resolveLocalRef(root: Obj, value: unknown, warnings: string[], depth = 0, seen = new Set<string>()): unknown {
  if (!isObj(value) || typeof value.$ref !== 'string') return value;
  const ref = value.$ref.trim();
  if (!ref.startsWith('#/')) {
    warnings.push(`External $ref "${ref}" was skipped.`);
    return undefined;
  }
  if (depth >= IMPORT_LIMITS.maxRefDepth || seen.has(ref)) {
    warnings.push(`Circular or deeply nested $ref "${ref}" was skipped.`);
    return undefined;
  }
  let cursor: unknown = root;
  for (const part of ref.slice(2).split('/').map(unescapePointer)) {
    if (Array.isArray(cursor)) {
      const idx = /^\d+$/.test(part) ? Number(part) : -1;
      if (idx < 0 || idx >= cursor.length) {
        warnings.push(`Unresolved local $ref "${ref}" was skipped.`);
        return undefined;
      }
      cursor = cursor[idx];
    } else if (isObj(cursor) && hasOwn(cursor, part)) {
      cursor = cursor[part];
    } else {
      warnings.push(`Unresolved local $ref "${ref}" was skipped.`);
      return undefined;
    }
  }
  const nextSeen = new Set(seen);
  nextSeen.add(ref);
  return resolveLocalRef(root, cursor, warnings, depth + 1, nextSeen);
}

function resolveRelativeServerUrl(url: string, sourceUrl: URL | undefined, warnings: string[]): string {
  if (!sourceUrl) {
    warnings.push('The server URL is relative. Set baseUrl to the full API URL before sending.');
    // A network-path reference can include userinfo. Without a scheme, leave it for the user to replace.
    return url.startsWith('//') ? '' : sanitizeUrl(url.replace(/\/+$/, ''), warnings);
  }
  try {
    const resolved = new URL(url, sourceUrl);
    if (resolved.username || resolved.password) warnings.push('Credentials in the server URL were removed. Set them under Authentication.');
    if (resolved.search || resolved.hash) warnings.push('The server URL query or fragment was omitted. Add any needed query parameters to the request.');
    return sanitizeUrl(`${resolved.origin}${resolved.pathname.replace(/\/+$/, '')}`, warnings);
  } catch {
    warnings.push('The relative server URL could not be resolved. Set baseUrl to the full API URL before sending.');
    return '';
  }
}

function resolveServerUrl(doc: Obj, pathItem: Obj, op: Obj, isSwagger2: boolean, sourceUrl: URL | undefined, warnings: string[]): { baseUrl: string; vars: Array<{ key: string; value: string }> } {
  if (isSwagger2) {
    const host = (typeof doc.host === 'string' ? doc.host.trim() : '') || sourceUrl?.host;
    const schemes = Array.isArray(op.schemes) && op.schemes.length
      ? op.schemes
      : Array.isArray(doc.schemes) && doc.schemes.length ? doc.schemes : undefined;
    const scheme = schemes
      ? (schemes.includes('https') ? 'https' : schemes.includes('http') ? 'http' : undefined)
      : sourceUrl?.protocol.slice(0, -1) ?? 'https';
    if (!scheme) {
      warnings.push('The Swagger 2.0 operation has no HTTP or HTTPS scheme. Set baseUrl before sending.');
      return { baseUrl: '', vars: [] };
    }
    const rawBasePath = typeof doc.basePath === 'string' ? doc.basePath.trim() : '';
    const basePath = !rawBasePath || rawBasePath === '/' ? '' : rawBasePath.startsWith('/') ? rawBasePath : `/${rawBasePath}`;
    if (!host) {
      warnings.push('No host defined in Swagger 2.0 spec. Set the baseUrl variable before sending.');
      return { baseUrl: '', vars: [] };
    }
    const raw = `${scheme}://${host}${basePath}`.replace(/\/+$/, '');
    return { baseUrl: sanitizeUrl(raw, warnings), vars: [] };
  }

  const servers = (Array.isArray(op.servers) && op.servers.length > 0 ? op.servers : undefined)
    ?? (Array.isArray(pathItem.servers) && pathItem.servers.length > 0 ? pathItem.servers : undefined)
    ?? (Array.isArray(doc.servers) && doc.servers.length > 0 ? doc.servers : undefined);
  const first = servers && isObj(servers[0]) ? servers[0] : null;
  if (!servers) return { baseUrl: sourceUrl?.origin ?? '', vars: [] };
  if (!first || typeof first.url !== 'string' || !first.url.trim()) return { baseUrl: '', vars: [] };

  let url = first.url.trim();
  const vars: Array<{ key: string; value: string }> = [];
  if (isObj(first.variables)) {
    for (const [varName, def] of Object.entries(first.variables)) {
      if (!isObj(def)) continue;
      const safeVarName = varName.startsWith('$') ? `p_${varName.slice(1)}` : varName;
      const defaultValue = typeof def.default === 'string' ? def.default : '';
      if (url.includes(`{${varName}}`)) {
        if (defaultValue && !isCredentialName(varName)) {
          url = url.replaceAll(`{${varName}}`, defaultValue);
        } else {
          if (defaultValue && isCredentialName(varName)) {
            warnings.push(`Default value for credential server variable "${varName}" was cleared.`);
          }
          url = url.replaceAll(`{${varName}}`, `{{${safeVarName}}}`);
          vars.push({ key: safeVarName, value: '' });
        }
      }
    }
  }
  // Request compilation is single-pass. A template inside the baseUrl value would reach Fetch as literal text.
  if (/[{}]/.test(url)) {
    warnings.push('The server URL has an unresolved variable. Set baseUrl to the full API URL before sending.');
    return { baseUrl: '', vars };
  }
  if (/^https?:\/\//i.test(url)) return { baseUrl: sanitizeUrl(url.replace(/\/+$/, ''), warnings), vars };
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || /[\\\u0000-\u001f\u007f]/.test(url)) {
    warnings.push('The server URL is not a valid HTTP or HTTPS address. Set baseUrl before sending.');
    return { baseUrl: '', vars };
  }
  return { baseUrl: resolveRelativeServerUrl(url, sourceUrl, warnings), vars };
}

function formatExamplePrimitive(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return '';
  }
}

function paramExample(param: Obj, root: Obj, warnings: string[]): string {
  if (param.example !== undefined) return formatExamplePrimitive(param.example);
  if (isObj(param.examples)) {
    for (const entry of Object.values(param.examples)) {
      const resolved = resolveLocalRef(root, entry, warnings);
      if (isObj(resolved) && resolved.value !== undefined) return formatExamplePrimitive(resolved.value);
    }
  }
  const schema = resolveLocalRef(root, param.schema, warnings);
  if (isObj(schema)) {
    if (schema.example !== undefined) return formatExamplePrimitive(schema.example);
    if (Array.isArray(schema.examples) && schema.examples.length > 0) return formatExamplePrimitive(schema.examples[0]);
    if (schema.default !== undefined) return formatExamplePrimitive(schema.default);
    if (Array.isArray(schema.enum) && schema.enum.length > 0) return formatExamplePrimitive(schema.enum[0]);
  }
  if (param.default !== undefined) return formatExamplePrimitive(param.default);
  if (Array.isArray(param.enum) && param.enum.length > 0) return formatExamplePrimitive(param.enum[0]);
  return '';
}

function synthesizeExample(
  root: Obj,
  schemaInput: unknown,
  warnings: string[],
  budget: { nodes: number },
  depth = 0,
): unknown {
  if (depth >= IMPORT_LIMITS.maxExampleDepth || budget.nodes >= IMPORT_LIMITS.maxSchemaNodes) return undefined;
  budget.nodes++;
  const schema = resolveLocalRef(root, schemaInput, warnings);
  if (!isObj(schema)) return undefined;

  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];

  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    const merged: Obj = {};
    let hasObj = false;
    for (const branch of schema.allOf) {
      const sample = synthesizeExample(root, branch, warnings, budget, depth + 1);
      if (isObj(sample)) {
        Object.assign(merged, sample);
        hasObj = true;
      }
    }
    if (hasObj) return merged;
  }
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    return synthesizeExample(root, schema.oneOf[0], warnings, budget, depth + 1);
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    return synthesizeExample(root, schema.anyOf[0], warnings, budget, depth + 1);
  }

  const rawType = Array.isArray(schema.type)
    ? schema.type.find((t) => t !== 'null') ?? schema.type[0]
    : schema.type;
  const type = typeof rawType === 'string' ? rawType : isObj(schema.properties) ? 'object' : isObj(schema.items) ? 'array' : undefined;

  if (type === 'object' || isObj(schema.properties)) {
    const obj: Obj = {};
    if (isObj(schema.properties)) {
      for (const [propKey, propSchema] of Object.entries(schema.properties)) {
        if (propKey === '__proto__' || propKey === 'constructor' || propKey === 'prototype') continue;
        if (budget.nodes >= IMPORT_LIMITS.maxSchemaNodes) break;
        const val = synthesizeExample(root, propSchema, warnings, budget, depth + 1);
        obj[propKey] = val === undefined ? '' : val;
      }
    }
    return obj;
  }
  if (type === 'array') {
    const item = schema.items ? synthesizeExample(root, schema.items, warnings, budget, depth + 1) : undefined;
    return item === undefined ? [] : [item];
  }
  if (type === 'integer' || type === 'number') return 0;
  if (type === 'boolean') return false;
  if (type === 'string') {
    if (schema.format === 'email') return 'user@example.com';
    if (schema.format === 'uri' || schema.format === 'url') return 'https://example.com';
    if (schema.format === 'date-time') return '2026-01-01T00:00:00Z';
    if (schema.format === 'date') return '2026-01-01';
    if (schema.format === 'uuid') return '00000000-0000-0000-0000-000000000000';
    return 'string';
  }
  return undefined;
}

/** The OAuth 2.0 settings of one security scheme: the client credentials or authorization code flow, if it has one. */
function oauthFlowOf(
  scheme: Obj,
  requiredScopes: unknown,
  schemeKey: string,
  isSwagger2: boolean,
): { auth: BridgeAuth; grant: 'client_credentials' | 'authorization_code' } | null {
  const candidates: Array<{ grant: 'client_credentials' | 'authorization_code'; flow: Obj }> = [];
  if (isSwagger2) {
    if (scheme.flow === 'application') candidates.push({ grant: 'client_credentials', flow: scheme });
    if (scheme.flow === 'accessCode') candidates.push({ grant: 'authorization_code', flow: scheme });
  } else if (isObj(scheme.flows)) {
    if (isObj(scheme.flows.clientCredentials)) candidates.push({ grant: 'client_credentials', flow: scheme.flows.clientCredentials });
    if (isObj(scheme.flows.authorizationCode)) candidates.push({ grant: 'authorization_code', flow: scheme.flows.authorizationCode });
  }
  const scopes = Array.isArray(requiredScopes) ? requiredScopes.filter((scope): scope is string => typeof scope === 'string') : [];
  for (const { grant, flow } of candidates) {
    const auth = oauthAuthFrom({
      grant, tokenUrl: flow.tokenUrl, authUrl: flow.authorizationUrl, scopes,
      secretName: toSecretName(`${schemeKey}_client_secret`, 'client_secret'),
    });
    if (auth) return { auth, grant };
  }
  return null;
}

function resolveSecurity(
  root: Obj,
  op: Obj,
  isSwagger2: boolean,
  warnings: string[],
): { auth: BridgeAuth; severity: ImportSeverity } {
  const security = Array.isArray(op.security)
    ? op.security
    : Array.isArray(root.security)
      ? root.security
      : [];
  if (security.length === 0) return { auth: { type: 'none' }, severity: 'supported' };

  const schemes = isSwagger2
    ? (isObj(root.securityDefinitions) ? root.securityDefinitions : {})
    : (isObj(root.components) && isObj(root.components.securitySchemes) ? root.components.securitySchemes : {});

  let manualReason: string | null = null;
  let oauthFallback: string | null = null;
  let partialAuth: { auth: BridgeAuth; schemeKey: string } | null = null;
  for (const requirement of security) {
    if (!isObj(requirement)) continue;
    const keys = Object.keys(requirement);
    if (keys.length === 0) return { auth: { type: 'none' }, severity: 'supported' };

    for (const schemeKey of keys) {
      if (!hasOwn(schemes, schemeKey)) continue;
      const resolved = resolveLocalRef(root, schemes[schemeKey], warnings);
      if (!isObj(resolved) || typeof resolved.type !== 'string') continue;

      const lowerType = resolved.type.toLowerCase();
      let auth: BridgeAuth | null = null;

      if (isSwagger2 && lowerType === 'basic') {
        auth = { type: 'basic', values: { username: '', password: { secret: toSecretName(schemeKey, 'password') } } };
      } else if (lowerType === 'http' && typeof resolved.scheme === 'string') {
        const httpScheme = resolved.scheme.toLowerCase();
        if (httpScheme === 'bearer') {
          auth = { type: 'bearer', values: { token: { secret: toSecretName(schemeKey, 'token') } } };
        } else if (httpScheme === 'basic') {
          auth = { type: 'basic', values: { username: '', password: { secret: toSecretName(schemeKey, 'password') } } };
        }
      } else if (lowerType === 'apikey') {
        const location = resolved.in === 'header' || resolved.in === 'query' ? resolved.in : null;
        const headerOrParam = typeof resolved.name === 'string' ? resolved.name.trim() : '';
        if (location && headerOrParam) {
          auth = {
            type: 'api_key',
            values: {
              location,
              name: headerOrParam.slice(0, BRIDGE_LIMITS.keyChars),
              value: { secret: toSecretName(schemeKey, 'api_key') },
            },
          };
        } else if (resolved.in === 'cookie') {
          manualReason = `Cookie API key "${schemeKey}" needs manual setup.`;
        }
      } else if (lowerType === 'oauth2') {
        const flow = oauthFlowOf(resolved, requirement[schemeKey], schemeKey, isSwagger2);
        if (flow && keys.length === 1) {
          warnings.push(`OAuth 2.0 scheme "${schemeKey}" was imported with its token URL${flow.grant === 'authorization_code' ? ' and sign-in URL' : ''}. Fill in the "client_id" variable and set the client secret in Authentication.`);
          return { auth: flow.auth, severity: 'warning' };
        }
        if (keys.length === 1) oauthFallback ??= schemeKey;
        else manualReason = `Security scheme "${schemeKey}" (${resolved.type}) needs manual setup.`;
      } else if (lowerType === 'openidconnect') {
        manualReason = `Security scheme "${schemeKey}" (${resolved.type}) needs manual setup.`;
      }

      if (auth) {
        if (keys.length > 1) {
          partialAuth ??= { auth, schemeKey };
          continue;
        }
        return { auth, severity: 'supported' };
      }
    }
  }

  if (oauthFallback !== null) {
    const secret = toSecretName(oauthFallback, 'token');
    warnings.push(`OAuth2 scheme "${oauthFallback}" was imported as Bearer authentication. Set the access token in Authentication. Obtain and refresh it outside Workbench.`);
    return { auth: { type: 'bearer', values: { token: { secret } } }, severity: 'warning' };
  }
  if (partialAuth) {
    warnings.push(`Multiple security schemes required; imported "${partialAuth.schemeKey}" only.`);
    return { auth: partialAuth.auth, severity: 'manual' };
  }
  if (manualReason) {
    warnings.push(manualReason);
    return { auth: { type: 'none' }, severity: 'manual' };
  }
  return { auth: { type: 'none' }, severity: 'supported' };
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

function buildMultipartFromSchema(
  root: Obj,
  media: Obj,
  warnings: string[],
): { body: ImportedBody; severity: ImportSeverity } {
  const schema = resolveLocalRef(root, media.schema, warnings);
  if (!isObj(schema) || !isObj(schema.properties)) {
    warnings.push('Multipart body has no documented fields; add parts before sending.');
    return { body: { kind: 'multipart', parts: [] }, severity: 'warning' };
  }
  const encoding = isObj(media.encoding) ? media.encoding : undefined;
  const required = Array.isArray(schema.required) ? new Set(schema.required.filter((x): x is string => typeof x === 'string')) : null;
  const parts: Extract<ImportedBody, { kind: 'multipart' }>['parts'] = [];
  let hasFile = false;
  for (const [rawKey, rawProp] of Object.entries(schema.properties)) {
    if (parts.length >= BRIDGE_LIMITS.rows) {
      warnings.push(`Multipart body trimmed to ${BRIDGE_LIMITS.rows} parts.`);
      break;
    }
    const key = cleanText(rawKey, BRIDGE_LIMITS.keyChars);
    if (!key) continue;
    const prop = resolveLocalRef(root, rawProp, warnings);
    const enc = encoding && isObj(encoding[rawKey]) ? encoding[rawKey] : undefined;
    const rawCt = enc && typeof enc.contentType === 'string' ? cleanText(enc.contentType.split(/[,;]/)[0] ?? enc.contentType, BRIDGE_LIMITS.keyChars) : '';
    const ct = rawCt && /^[\t\x20-\x7e\x80-\xff]+$/.test(rawCt) ? rawCt : undefined;
    const propTypes = isObj(prop) ? (Array.isArray(prop.type) ? prop.type : [prop.type]) : [];
    const itemSchema = isObj(prop) && propTypes.includes('array') && isObj(prop.items)
      ? resolveLocalRef(root, prop.items, warnings)
      : undefined;
    const isFileProp = isObj(prop) && (
      (propTypes.includes('string') && (prop.format === 'binary' || prop.format === 'base64' || typeof prop.contentMediaType === 'string'))
      || (isObj(itemSchema) && itemSchema.format === 'binary')
    );
    const enabled = required ? required.has(rawKey) : true;
    if (isFileProp) {
      hasFile = true;
      parts.push({ kind: 'file', key, fileRef: key, enabled, ...(ct ? { contentType: ct } : {}) });
    } else {
      const sample = synthesizeExample(root, rawProp, warnings, { nodes: 0 });
      const text = sample === undefined
        ? ''
        : typeof sample === 'string'
          ? sanitizeRawBodyText(sample, ct ?? '', warnings)
          : JSON.stringify(sanitizeJsonValue(sample, warnings));
      const safe = sanitizePairValue(key, text, 'query', warnings).slice(0, BRIDGE_LIMITS.valueChars);
      parts.push({ kind: 'text', key, value: safe, enabled, ...(ct ? { contentType: ct } : {}) });
    }
  }
  if (hasFile) warnings.push('File parts need a file chosen before sending.');
  return { body: { kind: 'multipart', parts }, severity: hasFile ? 'warning' : 'supported' };
}

function buildBodyFromMedia(
  root: Obj,
  content: Obj,
  warnings: string[],
): { body: ImportedBody; severity: ImportSeverity } {
  const entries = Object.entries(content).filter((entry): entry is [string, Obj] => isObj(entry[1]));
  if (entries.length === 0) return { body: { kind: 'none' }, severity: 'supported' };

  const picked =
    entries.find(([mime]) => mime.toLowerCase().startsWith('application/json'))
    ?? entries.find(([mime]) => mime.toLowerCase().includes('+json'))
    ?? entries.find(([mime]) => mime.toLowerCase().startsWith('application/x-www-form-urlencoded'))
    ?? entries.find(([mime]) => mime.toLowerCase().startsWith('multipart/'))
    ?? entries.find(([mime]) => mime.toLowerCase().startsWith('application/octet-stream'))
    ?? entries.find(([mime]) => mime.toLowerCase().startsWith('text/plain'))
    ?? entries[0]!;

  const [rawMime, media] = picked;
  const mime = cleanText(rawMime.split(';')[0] ?? rawMime, BRIDGE_LIMITS.keyChars) || 'application/json';
  const lower = mime.toLowerCase();

  if (lower.startsWith('multipart/')) {
    return buildMultipartFromSchema(root, media, warnings);
  }
  if (lower === 'application/octet-stream') {
    warnings.push('Binary body needs a file chosen before sending.');
    return { body: { kind: 'binary', fileRef: 'file', contentType: mime }, severity: 'warning' };
  }

  let sample: unknown;
  if (media.example !== undefined) {
    sample = media.example;
  } else if (isObj(media.examples)) {
    for (const ex of Object.values(media.examples)) {
      const resolved = resolveLocalRef(root, ex, warnings);
      if (isObj(resolved) && resolved.value !== undefined) {
        sample = resolved.value;
        break;
      }
    }
  }
  if (sample === undefined && media.schema !== undefined) {
    sample = synthesizeExample(root, media.schema, warnings, { nodes: 0 });
  }

  if (lower.includes('json')) {
    const clean = sample === undefined
      ? {}
      : typeof sample === 'string'
        ? sanitizeRawBodyText(sample, mime, warnings)
        : sanitizeJsonValue(sample, warnings);
    const text = typeof clean === 'string' ? clean : JSON.stringify(clean, null, 2);
    return {
      body: { kind: 'raw', mime, text: text.slice(0, BRIDGE_LIMITS.bodyChars) },
      severity: 'supported',
    };
  }
  if (lower.startsWith('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams();
    if (isObj(sample)) {
      for (const [k, v] of Object.entries(sample)) {
        const safeNested = v !== null && typeof v === 'object' ? sanitizeJsonValue(v, warnings) : v;
        params.append(k, sanitizePairValue(k, formatExamplePrimitive(safeNested), 'query', warnings));
      }
    } else if (typeof sample === 'string') {
      for (const [k, v] of new URLSearchParams(sample)) {
        params.append(k, sanitizePairValue(k, v, 'query', warnings));
      }
    }
    return { body: { kind: 'raw', mime, text: params.toString().slice(0, BRIDGE_LIMITS.bodyChars) }, severity: 'supported' };
  }
  const text = typeof sample === 'string'
    ? sanitizeRawBodyText(sample, mime, warnings)
    : sample === undefined
      ? ''
      : JSON.stringify(sanitizeJsonValue(sample, warnings), null, 2);
  return { body: { kind: 'raw', mime, text: text.slice(0, BRIDGE_LIMITS.bodyChars) }, severity: 'supported' };
}

function mergeParameters(root: Obj, pathItem: Obj, op: Obj, warnings: string[]): Obj[] {
  const combined = new Map<string, Obj>();
  const addList = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const resolved = resolveLocalRef(root, raw, warnings);
      if (!isObj(resolved) || typeof resolved.name !== 'string' || typeof resolved.in !== 'string') continue;
      const keyName = resolved.in === 'header' ? resolved.name.toLowerCase() : resolved.name;
      combined.set(`${resolved.in}:${keyName}`, resolved);
    }
  };
  addList(pathItem.parameters);
  addList(op.parameters);
  return [...combined.values()];
}

function bumpSeverity(current: ImportSeverity, next: ImportSeverity): ImportSeverity {
  if (current === 'manual' || next === 'manual') return 'manual';
  if (current === 'warning' || next === 'warning') return 'warning';
  return 'supported';
}

function operationName(method: string, pathKey: string): string {
  const label = `${method} ${pathKey}`.trim();
  const limit = SAVED_REQUEST_LIMITS.nameChars;
  if (label.length <= limit) return label;

  // A stable suffix keeps long paths with the same prefix distinct in the saved list.
  let checksum = 0x811c9dc5;
  for (let index = 0; index < label.length; index++) {
    checksum = Math.imul(checksum ^ label.charCodeAt(index), 0x01000193);
  }
  const suffix = `…${(checksum >>> 0).toString(36)}`;
  return label.slice(0, limit - suffix.length) + suffix;
}

function legacyOperationName(method: string, pathKey: string, op: Obj): string {
  const candidate = typeof op.summary === 'string' && op.summary.trim()
    ? op.summary.trim()
    : typeof op.operationId === 'string' && op.operationId.trim()
      ? op.operationId.trim()
      : `${method} ${pathKey}`;
  return cleanText(candidate, SAVED_REQUEST_LIMITS.nameChars);
}

/** Parses a Swagger 2.0 or OpenAPI 3.0/3.1 JSON/YAML document into a preview-only ImportPlan. */
export function parseOpenApiImport(raw: string, specUrl?: string): ImportParseResult {
  const parsed = parseSpecDocument(raw);
  if (!parsed.ok) return parsed;
  const doc = parsed.data;

  const swaggerVersion = typeof doc.swagger === 'string' ? doc.swagger.trim() : '';
  const openApiVersion = typeof doc.openapi === 'string' ? doc.openapi.trim() : '';
  const isSwagger2 = swaggerVersion === '2.0';
  const isOpenApi3 = /^3\.[01]\b/.test(openApiVersion);

  if (!isSwagger2 && !isOpenApi3) {
    return { ok: false, error: 'Unsupported document. Expected Swagger 2.0 or OpenAPI 3.0 / 3.1.' };
  }
  if (!isObj(doc.paths)) {
    return { ok: false, error: 'This OpenAPI/Swagger document has no paths section.' };
  }

  const docWarnings: string[] = [];
  const specVersion = isSwagger2 ? 'Swagger 2.0' : `OpenAPI ${openApiVersion}`;
  const info = isObj(doc.info) ? doc.info : {};
  const title = typeof info.title === 'string' && info.title.trim()
    ? cleanText(info.title, SAVED_REQUEST_LIMITS.nameChars)
    : 'Imported API';

  const sourceUrl = specUrl ? parseHttpUrl(specUrl.trim()) : undefined;
  const rootBase = resolveServerUrl(doc, {}, {}, isSwagger2, sourceUrl, docWarnings).baseUrl;
  const items: ImportedRequestItem[] = [];
  let skippedForCap = 0;

  for (const [pathKey, rawPathItem] of Object.entries(doc.paths)) {
    const pathItem = resolveLocalRef(doc, rawPathItem, docWarnings);
    if (!isObj(pathItem)) continue;

    for (const methodKey of HTTP_METHODS) {
      const rawOp = pathItem[methodKey];
      if (!isObj(rawOp)) continue;

      if (items.length >= IMPORT_LIMITS.maxEndpoints) {
        skippedForCap++;
        continue;
      }

      const method = methodKey.toUpperCase();
      if (!isValidMethod(method)) continue;

      const warnings: string[] = [];
      let severity: ImportSeverity = 'supported';
      const server = resolveServerUrl(doc, pathItem, rawOp, isSwagger2, sourceUrl, warnings);
      const { auth, severity: authSeverity } = resolveSecurity(doc, rawOp, isSwagger2, warnings);
      severity = bumpSeverity(severity, authSeverity);

      const query: Array<{ key: string; value: string; enabled: boolean }> = [];
      const headers: Array<{ key: string; value: string; enabled: boolean }> = [];
      const variables = new Map<string, string>();
      if (server.baseUrl) variables.set('baseUrl', server.baseUrl);
      if (auth.type === 'oauth2' && auth.values.clientId.includes('{{client_id}}')) variables.set('client_id', '');
      for (const sv of server.vars) if (!variables.has(sv.key)) variables.set(sv.key, sv.value);

      const params = mergeParameters(doc, pathItem, rawOp, warnings);
      const formFields: Array<{ key: string; value: string; enabled: boolean }> = [];
      const swaggerMultipartParts: Extract<ImportedBody, { kind: 'multipart' }>['parts'] = [];
      let bodyParam: Obj | undefined;
      let hasFileForm = false;

      for (const param of params) {
        const paramName = (param.name as string).trim();
        const location = param.in as string;
        const required = Boolean(param.required);
        const rawExample = paramExample(param, doc, warnings);

        if (location === 'query') {
          if (auth.type === 'api_key' && auth.values.location === 'query' && auth.values.name.toLowerCase() === paramName.toLowerCase()) continue;
          if (query.length >= BRIDGE_LIMITS.rows) {
            warnings.push('Some query parameters were skipped (limit reached).');
            continue;
          }
          const value = sanitizePairValue(paramName, rawExample, 'query', warnings).slice(0, BRIDGE_LIMITS.valueChars);
          query.push({ key: paramName.slice(0, BRIDGE_LIMITS.keyChars), value, enabled: required || value !== '' });
        } else if (location === 'header') {
          const lowerName = paramName.toLowerCase();
          if (lowerName === 'authorization' && (auth.type === 'bearer' || auth.type === 'basic')) continue;
          if (auth.type === 'api_key' && auth.values.location === 'header' && auth.values.name.toLowerCase() === lowerName) continue;
          if (lowerName === 'content-type') continue;
          if (headers.length >= BRIDGE_LIMITS.rows) {
            warnings.push('Some headers were skipped (limit reached).');
            continue;
          }
          const value = sanitizeHeaderValue(sanitizePairValue(paramName, rawExample, 'header', warnings));
          headers.push({ key: paramName.slice(0, BRIDGE_LIMITS.keyChars), value, enabled: required || value !== '' });
        } else if (location === 'path') {
          const safeName = paramName.startsWith('$') ? `p_${paramName.slice(1)}` : paramName;
          const value = sanitizePairValue(safeName, rawExample, 'variable', warnings);
          if (!variables.has(safeName)) variables.set(safeName, value);
        } else if (location === 'cookie') {
          warnings.push(`Cookie parameter "${paramName}" needs manual setup.`);
          severity = bumpSeverity(severity, 'manual');
        } else if (isSwagger2 && location === 'body') {
          bodyParam = param;
        } else if (isSwagger2 && location === 'formData') {
          if (param.type === 'file') {
            hasFileForm = true;
            const fileKey = cleanText(paramName, BRIDGE_LIMITS.keyChars);
            if (fileKey && swaggerMultipartParts.length < BRIDGE_LIMITS.rows) {
              swaggerMultipartParts.push({ kind: 'file', key: fileKey, fileRef: fileKey, enabled: required });
            }
          } else {
            const rawSafe = sanitizeRawBodyText(rawExample, '', warnings);
            const safeValue = sanitizePairValue(paramName, rawSafe, 'query', warnings).slice(0, BRIDGE_LIMITS.valueChars);
            formFields.push({ key: paramName, value: safeValue, enabled: true });
            if (swaggerMultipartParts.length < BRIDGE_LIMITS.rows) {
              swaggerMultipartParts.push({ kind: 'text', key: paramName.slice(0, BRIDGE_LIMITS.keyChars), value: safeValue, enabled: true });
            } else {
              warnings.push(`Multipart body trimmed to ${BRIDGE_LIMITS.rows} parts.`);
            }
          }
        }
      }

      // Build URL using {{baseUrl}} and convert OpenAPI {param} path segments to {{param}}.
      const convertedPath = pathKey.replace(/\{([^}\s]+)\}/g, (_match, rawParam: string) => {
        const clean = rawParam.startsWith('$') ? `p_${rawParam.slice(1)}` : rawParam;
        if (!variables.has(clean)) variables.set(clean, '');
        return `{{${clean}}}`;
      });
      const normalizedPath = convertedPath.startsWith('/') ? convertedPath : `/${convertedPath}`;
      const displayUrl = sanitizeUrl(`{{baseUrl}}${normalizedPath}`, warnings);

      // Build request body.
      let body: ImportedBody = { kind: 'none' };
      if (method !== 'GET' && method !== 'HEAD') {
        if (isSwagger2) {
          const consumes = Array.isArray(rawOp.consumes) ? rawOp.consumes : Array.isArray(doc.consumes) ? doc.consumes : [];
          const primaryConsume = typeof consumes[0] === 'string' && consumes[0].trim()
            ? cleanText(consumes[0].split(';')[0] ?? consumes[0], BRIDGE_LIMITS.keyChars)
            : 'application/json';
          const isMultipart = consumes.some((c) => typeof c === 'string' && c.toLowerCase().startsWith('multipart/'));
          if (bodyParam) {
            const sample = synthesizeExample(doc, bodyParam.schema, warnings, { nodes: 0 });
            const text = primaryConsume.toLowerCase().includes('json')
              ? JSON.stringify(sample === undefined ? {} : sanitizeJsonValue(sample, warnings), null, 2)
              : typeof sample === 'string'
                ? sanitizeRawBodyText(sample, primaryConsume, warnings)
                : JSON.stringify(sample === undefined ? {} : sanitizeJsonValue(sample, warnings), null, 2);
            body = { kind: 'raw', mime: primaryConsume, text: text.slice(0, BRIDGE_LIMITS.bodyChars) };
          } else if (hasFileForm || isMultipart) {
            body = { kind: 'multipart', parts: swaggerMultipartParts };
            if (hasFileForm) {
              warnings.push('File parts need a file chosen before sending.');
              severity = bumpSeverity(severity, 'warning');
            } else if (swaggerMultipartParts.length === 0) {
              warnings.push('Multipart body has no documented fields; add parts before sending.');
              severity = bumpSeverity(severity, 'warning');
            }
          } else if (formFields.length > 0) {
            const paramsOut = new URLSearchParams();
            for (const f of formFields) paramsOut.append(f.key, f.value);
            body = { kind: 'raw', mime: 'application/x-www-form-urlencoded', text: paramsOut.toString().slice(0, BRIDGE_LIMITS.bodyChars) };
          }
        } else if (rawOp.requestBody !== undefined) {
          const reqBody = resolveLocalRef(doc, rawOp.requestBody, warnings);
          if (isObj(reqBody) && isObj(reqBody.content)) {
            const builtBody = buildBodyFromMedia(doc, reqBody.content, warnings);
            body = builtBody.body;
            severity = bumpSeverity(severity, builtBody.severity);
          }
        }
      }

      const variableRows = [...variables.entries()]
        .slice(0, SAVED_REQUEST_LIMITS.variables)
        .map(([key, value]) => ({
          key: key.slice(0, BRIDGE_LIMITS.keyChars),
          value: isCredentialName(key) ? '' : value,
        }));

      const rawTag = Array.isArray(rawOp.tags) && typeof rawOp.tags[0] === 'string' ? [rawOp.tags[0]] : [];
      const folderPath = sanitizeFolderPath(rawTag);
      const name = operationName(method, pathKey);
      const legacyName = legacyOperationName(method, pathKey, rawOp);

      const candidate = {
        format: 1 as const,
        definition: {
          method,
          url: displayUrl,
          query,
          headers,
          auth,
          body,
          settings: { followRedirects: false, maxRedirects: 0, timeouts: DEFAULT_TIMEOUTS },
          source: {
            kind: 'openapi' as const,
            ref: cleanText(typeof rawOp.operationId === 'string' && rawOp.operationId.trim() ? rawOp.operationId : `${method} ${pathKey}`, 200),
          },
        },
        variables: variableRows,
      };

      const validated = validateSavedContent(candidate);
      if (!validated.ok) {
        docWarnings.push(`Skipped "${name}" (${method} ${pathKey}): ${validated.error}`);
        continue;
      }

      const dedupedWarnings = uniqueWarnings(warnings);
      if (dedupedWarnings.length > 0 && severity === 'supported') severity = 'warning';

      items.push({
        id: `oa:${items.length}:${method}:${pathKey}`,
        folderPath,
        name,
        ...(legacyName !== name ? { legacyName } : {}),
        method,
        url: displayUrl,
        content: validated.content,
        status: severity,
        action: 'add',
        warnings: dedupedWarnings,
        missingSecrets: secretNamesOf(validated.content),
      });
    }
  }

  if (skippedForCap > 0) {
    docWarnings.push(`Only the first ${IMPORT_LIMITS.maxEndpoints} endpoints were loaded (${skippedForCap} more skipped).`);
  }
  if (items.length === 0) {
    return { ok: false, error: 'No supported HTTP operations were found in this Swagger/OpenAPI document.' };
  }

  const missingSecrets = [...new Set(items.flatMap((item) => item.missingSecrets))];
  return {
    ok: true,
    plan: {
      source: 'openapi',
      title,
      specVersion,
      baseUrl: rootBase || undefined,
      items,
      warnings: uniqueWarnings(docWarnings),
      missingSecrets,
    },
  };
}
