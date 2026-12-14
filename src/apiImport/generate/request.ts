import { isObj, type Obj } from '../object';
import type { ApiOperation, SchemaNode } from '../types';
import { sample } from './sample';
import type { ApiRequest } from './types';

/** A field a rule can vary: where it is, what it must be, and how to change it in a copy of the request. */
export interface Field {
  /** "query.limit", "body.customer.age". */
  id: string;
  name: string;
  where: 'query' | 'header' | 'body';
  schema: SchemaNode;
  required: boolean;
  set(request: ApiRequest, value: unknown): ApiRequest;
  remove(request: ApiRequest): ApiRequest;
}

/** The request every scenario starts from. */
export function buildBaseRequest(operation: ApiOperation): { base: ApiRequest; gaps: string[] } {
  const gaps: string[] = [];
  const base: ApiRequest = { pathValues: {}, query: {}, headers: {} };
  const places = { path: base.pathValues, query: base.query, header: base.headers, cookie: base.headers };
  for (const p of operation.parameters) {
    if (p.example !== undefined) places[p.in][p.name] = p.example;
    else if (p.required) places[p.in][p.name] = sample(p.schema, p.name, gaps);
  }
  const { body } = operation;
  if (body?.example !== undefined) base.body = body.example;
  else if (body) base.body = sample(body.schema, 'body', gaps);
  return { base, gaps };
}

/** A copy of `target` with the value at `path` replaced, or removed when `value` is undefined. */
function at(target: unknown, path: readonly string[], value: unknown): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return value;
  if (head === '0') {
    const array = Array.isArray(target) ? [...target] : [];
    array[0] = at(array[0], rest, value);
    return array;
  }
  const out: Obj = { ...(isObj(target) ? target : {}) };
  if (!rest.length && value === undefined) delete out[head];
  else out[head] = at(out[head], rest, value);
  return out;
}

function bodyFields(schema: SchemaNode, path: string[], required: boolean, out: Field[]): void {
  if (out.length > 500 || path.length > 12) return;
  const needed = new Set(schema.required ?? []);
  for (const [key, child] of Object.entries(schema.properties ?? {})) {
    if (child.readOnly || key === '__proto__') continue;
    const here = [...path, key];
    const mustHave = required && needed.has(key);
    out.push({
      id: `body.${here.map((s) => (s === '0' ? '[0]' : s)).join('.')}`,
      name: key,
      where: 'body',
      schema: child,
      required: needed.has(key),
      set: (r, value) => ({ ...r, body: at(r.body, here, value) }),
      remove: (r) => ({ ...r, body: at(r.body, here, undefined) }),
    });
    if (child.type === 'object') bodyFields(child, here, mustHave, out);
    if (child.type === 'array' && child.items?.type === 'object') bodyFields(child.items, [...here, '0'], mustHave, out);
  }
}

export function fieldsOf(operation: ApiOperation): Field[] {
  const fields: Field[] = [];
  for (const p of operation.parameters) {
    if (p.in !== 'query' && p.in !== 'header') continue;
    const key = p.in === 'query' ? 'query' : 'headers';
    fields.push({
      id: `${p.in}.${p.name}`,
      name: p.name,
      where: p.in,
      schema: p.schema,
      required: p.required,
      set: (r, value) => ({ ...r, [key]: { ...r[key], [p.name]: value } }),
      remove: (r) => ({ ...r, [key]: Object.fromEntries(Object.entries(r[key]).filter(([n]) => n !== p.name)) }),
    });
  }
  if (operation.body?.schema) bodyFields(operation.body.schema, [], true, fields);
  return fields;
}
