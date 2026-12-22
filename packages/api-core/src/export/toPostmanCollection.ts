import type { SavedRequestContent } from '@bhramastra/api-contracts';
import { isCredentialName } from '../credentialNames.ts';

export const POSTMAN_V2_1_SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

export interface PostmanExportFolder {
  id: string;
  parentId: string | null;
  name: string;
}

export interface PostmanExportRequest {
  id: string;
  folderId: string;
  name: string;
  content: SavedRequestContent;
}

export interface PostmanExportInput {
  name: string;
  description?: string;
  /** When set, exports this folder/collection and everything nested beneath it. */
  rootFolderId?: string;
  folders: readonly PostmanExportFolder[];
  requests: readonly PostmanExportRequest[];
}

export interface PostmanKv {
  key: string;
  value: string;
  type?: 'text' | 'file' | 'string';
  disabled?: boolean;
  contentType?: string;
  src?: string;
}

export interface PostmanUrl {
  raw: string;
  protocol?: string;
  host?: string[];
  port?: string;
  path?: string[];
  query?: PostmanKv[];
}

export interface PostmanRequestItem {
  name: string;
  request: {
    method: string;
    header: PostmanKv[];
    auth?: Record<string, unknown>;
    body?: Record<string, unknown>;
    url: PostmanUrl;
  };
}

export interface PostmanFolderItem {
  name: string;
  item: Array<PostmanFolderItem | PostmanRequestItem>;
}

export interface PostmanCollectionV21 {
  info: {
    name: string;
    schema: typeof POSTMAN_V2_1_SCHEMA;
    description?: string;
  };
  item: Array<PostmanFolderItem | PostmanRequestItem>;
  variable: Array<{ key: string; value: string; type: 'string' }>;
}

const TEMPLATE_ONLY = /^(?:[A-Za-z][A-Za-z-]*\s+)?\{\{[^{}]+\}\}$/;
const VAR_RE = /\{\{\s*([^{}\s]+)\s*\}\}/g;

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name);

function collectVars(text: string, out: Set<string>): void {
  for (const match of text.matchAll(VAR_RE)) {
    const name = match[1]?.trim() ?? '';
    if (name && !name.startsWith('$')) out.add(name);
  }
}

function collectCredentialVars(content: SavedRequestContent, out: Set<string>): void {
  const def = content.definition;
  for (const h of def.headers) if (isCredentialName(h.key.trim())) collectVars(h.value, out);
  for (const q of def.query) if (isCredentialName(q.key.trim())) collectVars(q.value, out);
  if (def.auth.type === 'basic') collectVars(def.auth.values.username, out);
  if (def.auth.type === 'api_key') collectVars(def.auth.values.name, out);
  if (def.body.kind === 'multipart') {
    for (const part of def.body.parts) {
      if (part.kind === 'text' && isCredentialName(part.key.trim())) collectVars(part.value, out);
    }
  }
  const inlineQuery = def.url.split('#')[0]?.split('?')[1];
  if (inlineQuery) {
    for (const [k, v] of new URLSearchParams(inlineQuery)) {
      if (isCredentialName(k)) collectVars(v, out);
    }
  }
}

function safePairValue(key: string, value: string): string {
  if (!isCredentialName(key.trim())) return value;
  const trimmed = value.trim();
  return trimmed === '' || TEMPLATE_ONLY.test(trimmed) ? value : '';
}

function rawLanguage(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('json')) return 'json';
  if (lower.includes('xml')) return 'xml';
  if (lower.includes('html')) return 'html';
  if (lower.includes('javascript')) return 'javascript';
  return 'text';
}

function sanitizeBasename(fileRef: string): string {
  const base = fileRef.split(/[\\/]/).pop()?.replace(/[\r\n\0]/g, '').trim() ?? '';
  return base && base !== '.' && base !== '..' ? base : 'file';
}

function toPostmanUrl(rawBaseUrl: string, queryRows: SavedRequestContent['definition']['query']): PostmanUrl {
  const enabledQuery = queryRows.filter((q) => q.enabled);
  const queryString = enabledQuery
    .map((q) => `${encodeURIComponent(q.key)}=${encodeURIComponent(safePairValue(q.key, q.value))}`)
    .join('&');
  const raw = queryString ? `${rawBaseUrl}${rawBaseUrl.includes('?') ? '&' : '?'}${queryString}` : rawBaseUrl;
  const query: PostmanKv[] = queryRows.map((q) => ({
    key: q.key,
    value: safePairValue(q.key, q.value),
    ...(q.enabled ? {} : { disabled: true }),
  }));

  const parsed: PostmanUrl = { raw, ...(query.length > 0 ? { query } : {}) };
  const withoutHash = rawBaseUrl.split('#')[0] ?? rawBaseUrl;
  const withoutQuery = withoutHash.split('?')[0] ?? withoutHash;
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\/([^/]+)(\/.*)?$/i.exec(withoutQuery);
  if (!schemeMatch) {
    // Relative or templated base URL (e.g. `{{baseUrl}}/items`).
    const parts = withoutQuery.split('/').filter(Boolean);
    if (parts.length > 0) {
      parsed.host = [parts[0]!];
      if (parts.length > 1) parsed.path = parts.slice(1);
    }
    return parsed;
  }

  parsed.protocol = schemeMatch[1]!.toLowerCase();
  const authority = schemeMatch[2]!;
  const portMatch = /^(.*):(\d+)$/.exec(authority);
  const hostText = portMatch ? portMatch[1]! : authority;
  if (portMatch) parsed.port = portMatch[2]!;
  parsed.host = hostText.split('.').filter(Boolean);
  const pathText = schemeMatch[3] ?? '';
  parsed.path = pathText.split('/').filter(Boolean);
  return parsed;
}

function toPostmanAuth(auth: SavedRequestContent['definition']['auth'], secretVars: Set<string>): Record<string, unknown> | undefined {
  switch (auth.type) {
    case 'none':
    case 'profile':
      return undefined;
    case 'bearer': {
      secretVars.add(auth.values.token.secret);
      return {
        type: 'bearer',
        bearer: [{ key: 'token', value: `{{${auth.values.token.secret}}}`, type: 'string' }],
      };
    }
    case 'basic': {
      secretVars.add(auth.values.password.secret);
      return {
        type: 'basic',
        basic: [
          { key: 'username', value: auth.values.username, type: 'string' },
          { key: 'password', value: `{{${auth.values.password.secret}}}`, type: 'string' },
        ],
      };
    }
    case 'api_key': {
      secretVars.add(auth.values.value.secret);
      return {
        type: 'apikey',
        apikey: [
          { key: 'in', value: auth.values.location, type: 'string' },
          { key: 'key', value: auth.values.name, type: 'string' },
          { key: 'value', value: `{{${auth.values.value.secret}}}`, type: 'string' },
        ],
      };
    }
    case 'oauth2': {
      if (auth.values.clientSecret) secretVars.add(auth.values.clientSecret.secret);
      const entries: Array<{ key: string; value: string; type: 'string' }> = [
        { key: 'grant_type', value: auth.values.grant === 'authorization_code' ? 'authorization_code_with_pkce' : 'client_credentials', type: 'string' },
        { key: 'accessTokenUrl', value: auth.values.tokenUrl, type: 'string' },
        ...(auth.values.authUrl ? [{ key: 'authUrl', value: auth.values.authUrl, type: 'string' as const }] : []),
        { key: 'clientId', value: auth.values.clientId, type: 'string' },
        ...(auth.values.scopes ? [{ key: 'scope', value: auth.values.scopes, type: 'string' as const }] : []),
        { key: 'client_authentication', value: auth.values.clientAuth === 'body' ? 'body' : 'header', type: 'string' },
        ...(auth.values.clientSecret
          ? [{ key: 'clientSecret', value: `{{${auth.values.clientSecret.secret}}}`, type: 'string' as const }]
          : []),
      ];
      return { type: 'oauth2', oauth2: entries };
    }
  }
}

function toPostmanRequest(req: PostmanExportRequest, allVars: Map<string, string>, secretVars: Set<string>): PostmanRequestItem {
  const { definition, variables } = req.content;
  const auth = toPostmanAuth(definition.auth, secretVars);

  const referencedVars = new Set<string>();
  collectVars(definition.url, referencedVars);
  for (const q of definition.query) { collectVars(q.key, referencedVars); collectVars(q.value, referencedVars); }
  for (const h of definition.headers) { collectVars(h.key, referencedVars); collectVars(h.value, referencedVars); }
  if (definition.auth.type === 'api_key') collectVars(definition.auth.values.name, referencedVars);
  if (definition.auth.type === 'basic') collectVars(definition.auth.values.username, referencedVars);
  if (definition.auth.type === 'oauth2') {
    for (const v of [definition.auth.values.tokenUrl, definition.auth.values.authUrl, definition.auth.values.clientId, definition.auth.values.scopes]) {
      collectVars(v, referencedVars);
    }
  }
  if (definition.body.kind === 'raw') {
    collectVars(definition.body.mime, referencedVars);
    collectVars(definition.body.text, referencedVars);
  } else if (definition.body.kind === 'urlencoded') {
    for (const f of definition.body.fields) { collectVars(f.key, referencedVars); collectVars(f.value, referencedVars); }
  } else if (definition.body.kind === 'multipart') {
    for (const p of definition.body.parts) {
      collectVars(p.key, referencedVars);
      if (p.kind === 'text') collectVars(p.value, referencedVars);
      if (p.contentType) collectVars(p.contentType, referencedVars);
    }
  } else if (definition.body.kind === 'binary' && definition.body.contentType) {
    collectVars(definition.body.contentType, referencedVars);
  }

  collectCredentialVars(req.content, secretVars);
  for (const name of referencedVars) {
    if (!allVars.has(name)) allVars.set(name, '');
  }
  for (const v of variables) {
    if (isCredentialName(v.key) || secretVars.has(v.key)) {
      allVars.set(v.key, '');
      continue;
    }
    const existing = allVars.get(v.key);
    if (!existing) allVars.set(v.key, v.value);
  }

  const header: PostmanKv[] = [];
  let hasContentType = false;
  for (const h of definition.headers) {
    const lower = h.key.trim().toLowerCase();
    if (definition.auth.type !== 'none' && lower === 'authorization') continue;
    if (definition.body.kind === 'multipart' && lower === 'content-type') continue;
    if (lower === 'content-type' && h.enabled) hasContentType = true;
    header.push({
      key: h.key,
      value: safePairValue(h.key, h.value),
      ...(h.enabled ? {} : { disabled: true }),
    });
  }

  let body: Record<string, unknown> | undefined;
  const defBody = definition.body;
  if (defBody.kind === 'raw') {
    if (!hasContentType && defBody.mime.trim()) {
      header.push({ key: 'Content-Type', value: defBody.mime.trim() });
    }
    body = {
      mode: 'raw',
      raw: defBody.text,
      options: { raw: { language: rawLanguage(defBody.mime) } },
    };
  } else if (defBody.kind === 'urlencoded') {
    body = {
      mode: 'urlencoded',
      urlencoded: defBody.fields.map((f) => ({
        key: f.key,
        value: safePairValue(f.key, f.value),
        type: 'text',
        ...(f.enabled ? {} : { disabled: true }),
      })),
    };
  } else if (defBody.kind === 'multipart') {
    body = {
      mode: 'formdata',
      formdata: defBody.parts.map((part) => (
        part.kind === 'file'
          ? {
            key: part.key,
            type: 'file',
            src: sanitizeBasename(part.fileRef),
            ...(part.contentType ? { contentType: part.contentType } : {}),
            ...(part.enabled ? {} : { disabled: true }),
          }
          : {
            key: part.key,
            value: safePairValue(part.key, part.value),
            type: 'text',
            ...(part.contentType ? { contentType: part.contentType } : {}),
            ...(part.enabled ? {} : { disabled: true }),
          }
      )),
    };
  } else if (defBody.kind === 'binary') {
    if (!hasContentType && defBody.contentType?.trim()) {
      header.push({ key: 'Content-Type', value: defBody.contentType.trim() });
    }
    body = {
      mode: 'file',
      file: { src: sanitizeBasename(defBody.fileRef) },
    };
  }

  return {
    name: req.name,
    request: {
      method: definition.method.toUpperCase(),
      header,
      ...(auth ? { auth } : {}),
      ...(body ? { body } : {}),
      url: toPostmanUrl(definition.url, definition.query),
    },
  };
}

/**
 * Converts a saved folder/request tree into a Postman Collection v2.1 JSON object.
 * Secret references become `{{name}}` placeholders with empty collection variables; no secret value is ever emitted.
 */
export function toPostmanCollection(input: PostmanExportInput): PostmanCollectionV21 {
  const folderById = new Map<string, PostmanExportFolder>(input.folders.map((f) => [f.id, f]));
  const childFolders = new Map<string | null, PostmanExportFolder[]>();
  for (const folder of input.folders) {
    const key = folder.parentId !== null && folderById.has(folder.parentId) ? folder.parentId : null;
    const list = childFolders.get(key) ?? [];
    list.push(folder);
    childFolders.set(key, list);
  }
  const reqsByFolder = new Map<string, PostmanExportRequest[]>();
  for (const req of input.requests) {
    const list = reqsByFolder.get(req.folderId) ?? [];
    list.push(req);
    reqsByFolder.set(req.folderId, list);
  }

  const allVars = new Map<string, string>();
  const secretVars = new Set<string>();

  const buildItems = (folderId: string): Array<PostmanFolderItem | PostmanRequestItem> => {
    const subfolders = [...(childFolders.get(folderId) ?? [])].sort(byName).map<PostmanFolderItem>((folder) => ({
      name: folder.name,
      item: buildItems(folder.id),
    }));
    const reqItems = [...(reqsByFolder.get(folderId) ?? [])].sort(byName).map((req) => toPostmanRequest(req, allVars, secretVars));
    return [...subfolders, ...reqItems];
  };

  let items: Array<PostmanFolderItem | PostmanRequestItem>;
  if (input.rootFolderId !== undefined && folderById.has(input.rootFolderId)) {
    items = buildItems(input.rootFolderId);
  } else {
    items = [...(childFolders.get(null) ?? [])].sort(byName).map<PostmanFolderItem>((folder) => ({
      name: folder.name,
      item: buildItems(folder.id),
    }));
  }

  for (const secret of secretVars) {
    allVars.set(secret, '');
  }
  const variable = [...allVars.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({
      key,
      value: isCredentialName(key) || secretVars.has(key) ? '' : value,
      type: 'string' as const,
    }));

  return {
    info: {
      name: input.name.trim() || 'Workbench export',
      schema: POSTMAN_V2_1_SCHEMA,
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    },
    item: items,
    variable,
  };
}
