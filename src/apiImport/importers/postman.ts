import { isObj, list, num, obj, str, type Obj } from '../object';
import { redactStrings, redactText, redactValue } from '../secrets';
import type { ApiAssertion, ApiBody, ApiExample, AuthScheme, ApiInventory, ApiOperation, ImportIssue } from '../types';
import { MAX_OPERATIONS } from './openapi';
import { readTestScript } from './postmanScripts';
import type { ApiSpecImporter } from './types';

interface Inherited {
  folder: string[];
  auth?: string;
  assertions: ApiAssertion[];
  notes: string[];
}

interface RequestParts {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  pathValues: Record<string, string>;
  body?: unknown;
  contentType?: string;
}

/** Enabled `{ key, value }` rows as a map. */
const pairs = (rows: unknown): Record<string, string> =>
  Object.fromEntries(
    list(rows)
      .map(obj)
      .filter((r) => r.disabled !== true && str(r.key))
      .map((r) => [str(r.key), String(r.value ?? '')]),
  );

/** `{{host}}/users/:id?x=1` (or the structured form) to a path template, query and path values. */
function readUrl(url: unknown): Pick<RequestParts, 'path' | 'query' | 'pathValues'> {
  const structured = obj(url);
  const raw = typeof url === 'string' ? url : str(structured.raw);
  const [beforeQuery = '', queryText = ''] = raw.split('#')[0]!.split(/\?(.*)/s);
  const segments = Array.isArray(structured.path)
    ? structured.path.map((s) => (typeof s === 'string' ? s : str(obj(s).value)))
    : beforeQuery.replace(/^[a-z]+:\/\/[^/]*/i, '').replace(/^(\{\{[^}]+\}\}|[^/{]*)(?=\/|$)/, '').split('/');
  const path = `/${segments.filter(Boolean).join('/')}`.replace(/(^|\/):([\w-]+)/g, '$1{$2}');
  const query = Array.isArray(structured.query)
    ? pairs(structured.query)
    : Object.fromEntries(queryText.split('&').filter(Boolean).map((part) => part.split(/=(.*)/s, 2) as [string, string?]).map(([k, v]) => [k, v ?? '']));
  return { path: redactText(path), query: redactStrings(query), pathValues: redactStrings(pairs(structured.variable)) };
}

function readBody(body: Obj, notes: string[]): Pick<RequestParts, 'body' | 'contentType'> {
  const mode = str(body.mode);
  if (!mode || body.disabled === true) return {};
  if (mode === 'urlencoded' || mode === 'formdata') {
    const rows = list(body[mode]).map(obj);
    if (rows.some((r) => r.type === 'file')) notes.push('The form uploads a file, which has to be attached by hand.');
    return {
      body: redactValue('body', pairs(rows.filter((r) => r.type !== 'file'))),
      contentType: mode === 'urlencoded' ? 'application/x-www-form-urlencoded' : 'multipart/form-data',
    };
  }
  if (mode !== 'raw') {
    notes.push(`A "${mode}" request body is not supported.`);
    return {};
  }
  const raw = str(body.raw);
  if (!raw.trim()) return {};
  // Postman allows a bare {{variable}} where JSON needs a value; quote it so the rest can be read.
  const quoted = raw.replace(/([:[,]\s*)(\{\{[^}]+\}\})(?=\s*[,\]}])/g, '$1"$2"');
  try {
    return { body: redactValue('body', JSON.parse(quoted)), contentType: 'application/json' };
  } catch {
    const language = str(obj(obj(body.options).raw).language);
    return { body: redactText(raw), contentType: language === 'xml' ? 'application/xml' : 'text/plain' };
  }
}

function readRequest(request: unknown, notes: string[]): RequestParts {
  if (typeof request === 'string') return { method: 'GET', headers: {}, ...readUrl(request) };
  const r = obj(request);
  return {
    method: (str(r.method) || 'GET').toUpperCase(),
    headers: redactStrings(pairs(r.header)),
    ...readUrl(r.url),
    ...readBody(obj(r.body), notes),
  };
}

function readExample(saved: Obj, index: number, fallback: RequestParts, notes: string[]): ApiExample {
  const request = saved.originalRequest === undefined ? fallback : readRequest(saved.originalRequest, notes);
  const contentType = list(saved.header).map(obj).find((h) => str(h.key).toLowerCase() === 'content-type');
  const status = num(saved.code);
  return {
    name: redactText(str(saved.name)) || `Example ${index + 1}`,
    query: request.query,
    headers: request.headers,
    pathValues: request.pathValues,
    ...(request.body !== undefined ? { body: request.body } : {}),
    ...(status ? { status } : {}),
    ...(contentType ? { contentType: str(contentType.value).split(';')[0]! } : {}),
  };
}

const authOf = (holder: Obj, inherited?: string): string | undefined => {
  const type = str(obj(holder.auth).type);
  return type === 'noauth' ? undefined : type || inherited;
};

function readEvents(holder: Obj, at: string, issues: ImportIssue[]): Pick<Inherited, 'assertions' | 'notes'> {
  const assertions: ApiAssertion[] = [];
  const notes: string[] = [];
  for (const event of list(holder.event).map(obj)) {
    const exec = obj(event.script).exec;
    const lines = typeof exec === 'string' ? exec.split('\n') : list(exec).map(str);
    if (!lines.some((l) => l.trim())) continue;
    if (event.listen !== 'test') {
      notes.push('A pre-request script sets things up before the call; check what it does.');
      issues.push({ kind: 'unsupported', location: `${at}.event.${str(event.listen)}`, reason: 'Pre-request scripts are never run.' });
      continue;
    }
    const read = readTestScript(lines);
    assertions.push(...read.assertions);
    notes.push(...read.unsupported);
    for (const reason of read.unsupported) issues.push({ kind: 'unsupported', location: `${at}.event.test`, reason });
  }
  return { assertions, notes };
}

/** Postman keeps the values beside the type; only the type is taken. */
function postmanScheme(type: string): AuthScheme[] {
  if (type === 'basic') return [{ type: 'basic' }];
  if (type === 'bearer') return [{ type: 'bearer' }];
  if (type === 'apikey') return [{ type: 'apiKey', name: 'x-api-key', in: 'header' }];
  return type === 'oauth2' ? [{ type: 'oauth2', flow: 'clientCredentials' }] : [];
}

export const postmanImporter: ApiSpecImporter = {
  accepts: (d) => Array.isArray(obj(d).item) && (/getpostman\.com|postman/i.test(str(obj(obj(d).info).schema)) || !!str(obj(obj(d).info).name)),

  read(document): ApiInventory {
    const root = obj(document);
    const info = obj(root.info);
    const title = redactText(str(info.name)) || 'Untitled collection';
    const issues: ImportIssue[] = [];
    const operations: ApiOperation[] = [];
    const seen = new Map<string, number>();

    const walk = (items: unknown[], parent: Inherited, at: string) => {
      items.forEach((raw, index) => {
        const item = obj(raw);
        const where = `${at}[${index}]`;
        const name = redactText(str(item.name)) || `Item ${index + 1}`;
        const events = readEvents(item, where, issues);
        const inherited: Inherited = {
          folder: parent.folder,
          auth: authOf(item, parent.auth),
          assertions: [...parent.assertions, ...events.assertions],
          notes: [...parent.notes, ...events.notes],
        };
        if (Array.isArray(item.item)) return walk(item.item, { ...inherited, folder: [...parent.folder, name] }, `${where}.item`);
        if (!isObj(item.request) && typeof item.request !== 'string') {
          issues.push({ kind: 'skipped', location: where, reason: `"${name}" has no request.` });
          return;
        }
        if (operations.length >= MAX_OPERATIONS) {
          issues.push({ kind: 'skipped', location: where, reason: `Only the first ${MAX_OPERATIONS} requests are imported.` });
          return;
        }
        const notes = [...inherited.notes];
        const request = readRequest(item.request, notes);
        const examples = list(item.response).map((saved, i) => readExample(obj(saved), i, request, notes));
        // Two saved requests may share method and path; folder and name keep them apart, and apart across re-imports.
        const identity = [...parent.folder, name, request.method, request.path].join(' / ');
        const copy = (seen.get(identity) ?? 0) + 1;
        seen.set(identity, copy);
        const body: ApiBody | undefined =
          request.body === undefined ? undefined : { contentType: request.contentType!, required: false, example: request.body };
        const auth = authOf(obj(item.request), inherited.auth);
        const names = new Set([...Object.keys(request.pathValues), ...[...request.path.matchAll(/(?<!\{)\{([\w-]+)\}(?!\})/g)].map((m) => m[1]!)]);
        operations.push({
          key: copy > 1 ? `${identity} #${copy}` : identity,
          name,
          method: request.method,
          path: request.path,
          folder: parent.folder,
          location: where,
          parameters: [
            ...[...names].map((n) => ({ name: n, in: 'path' as const, required: true, schema: {}, ...(request.pathValues[n] ? { example: request.pathValues[n] } : {}) })),
            ...Object.entries(request.query).map(([n, v]) => ({ name: n, in: 'query' as const, required: false, schema: {}, example: v })),
            ...Object.entries(request.headers).map(([n, v]) => ({ name: n, in: 'header' as const, required: false, schema: {}, example: v })),
          ],
          ...(body ? { body } : {}),
          responses: [],
          examples,
          assertions: inherited.assertions,
          reviewNotes: [...new Set(notes)],
          auth: auth ? [auth] : [],
        });
      });
    };

    const events = readEvents(root, 'collection', issues);
    walk(list(root.item), { folder: [], auth: authOf(root), ...events }, 'item');
    return {
      format: 'postman',
      formatLabel: 'Postman collection',
      title,
      sourceKey: `postman:${str(info._postman_id) || title}`,
      operations,
      issues,
      servers: [],
      authSchemes: [...new Set(operations.flatMap((o) => o.auth))].flatMap(postmanScheme),
    };
  },
};
