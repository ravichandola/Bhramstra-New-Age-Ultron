/**
 * Learning what a response should look like from real answers, and comparing later ones with it. A value is only
 * required to be exact when a person says so: from two answers alone, "same" cannot be told from "not yet changed".
 */
import { isSecretName } from '../apiImport/secrets';
import type { SchemaNode } from '../apiImport/types';
import type { CheckResult, FieldRule } from './types';

const MAX_PATHS = 5000;
const MAX_VALUES = 500;

export const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** Every leaf of a JSON value by its path pattern; all items of an array share one pattern. */
export function flatten(value: unknown, path = '', out = new Map<string, unknown[]>(), depth = 0): Map<string, unknown[]> {
  if (depth > 40 || out.size > MAX_PATHS) return out;
  if (Array.isArray(value) && value.length) {
    for (const item of value) flatten(item, `${path}[*]`, out, depth + 1);
  } else if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) flatten(child, path ? `${path}.${key}` : key, out, depth + 1);
  } else {
    const seen = out.get(path) ?? [];
    if (seen.length < MAX_VALUES) seen.push(value);
    out.set(path, seen);
  }
  return out;
}

const FORMATS: [string, RegExp][] = [
  ['uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i],
  ['date-time', /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/],
  ['date', /^\d{4}-\d{2}-\d{2}$/],
  ['email', /^[^@\s]+@[^@\s]+\.[^@\s]+$/],
  ['url', /^https?:\/\/\S+$/],
];
const formatOf = (values: unknown[]): string | undefined =>
  FORMATS.find(([, pattern]) => values.every((v) => typeof v === 'string' && pattern.test(v)))?.[0];

function schemaAt(schema: SchemaNode | undefined, path: string): SchemaNode | undefined {
  let current = schema;
  for (const part of path.split(/\.|(\[\*\])/).filter(Boolean)) current = part === '[*]' ? current?.items : current?.properties?.[part];
  return current;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const lastKey = (path: string) => path.replace(/(\[\*\])+$/, '').split('.').at(-1) ?? path;

/** One rule per field, from one or two answers to the same request. */
export function learn(samples: readonly unknown[], sent: unknown, schema?: SchemaNode): FieldRule[] {
  const [first, second] = samples.map((s) => flatten(s));
  const request = new Map([...flatten(sent)].map(([path, values]) => [lastKey(path), values]));
  return [...first!].map(([path, values]) => {
    const later = second?.get(path);
    const types = [...new Set(values.map(typeOf))];
    const rule = (mode: FieldRule['mode'], reason: string, extra: Partial<FieldRule> = {}): FieldRule => ({ path, mode, type: types.length === 1 ? types[0]! : 'mixed', reason, ...extra });
    if (isSecretName(lastKey(path))) return rule('exists', 'A credential: only its presence is checked.');
    if (types.length > 1 || types[0] === 'null') return rule('exists', 'The type varies or is empty.');
    const echoed = request.get(lastKey(path));
    if (echoed && values.every((v) => echoed.some((e) => same(e, v)))) return rule('echo', 'The value that was sent comes back.');
    const declared = schemaAt(schema, path);
    if (declared?.enum && values.every((v) => declared.enum!.includes(v))) return rule('oneOf', 'The file lists the allowed values.', { values: declared.enum });
    const format = declared?.format ?? formatOf(values);
    if (format && formatOf(values)) return rule('format', `It is a ${format}.`, { format: formatOf(values)! });
    if (later && !same(values, later)) return rule('type', 'It changed between two calls, so it is dynamic.');
    const constant = later && values.every((v) => same(v, values[0])) && !/(^id$|id$|_at$|At$|time|date|count|total)/i.test(lastKey(path));
    return rule('type', 'Only the type is checked.', constant ? { maybeStatic: values[0] } : {});
  });
}

/** What the answer breaks, one line per field. Fields the baseline does not know are not failures. */
export function compare(rules: readonly FieldRule[], answer: unknown, sent: unknown): CheckResult[] {
  const fields = flatten(answer);
  const request = new Map([...flatten(sent)].map(([path, values]) => [lastKey(path), values]));
  const problems: string[] = [];
  let checked = 0;
  for (const rule of rules) {
    if (rule.mode === 'ignore') continue;
    const values = fields.get(rule.path);
    // An empty list today has no items to look at, which is not a missing field.
    if (!values) {
      const list = rule.path.lastIndexOf('[*]');
      if (list < 0 || !fields.has(rule.path.slice(0, list))) problems.push(`${rule.path} is missing`);
      continue;
    }
    checked += 1;
    if (rule.mode === 'exists') continue;
    const wrongType = values.find((v) => typeOf(v) !== rule.type);
    if (wrongType !== undefined) problems.push(`${rule.path} was ${rule.type}, is ${typeOf(wrongType)}`);
    else if (rule.mode === 'exact' || rule.mode === 'oneOf') {
      const bad = values.find((v) => !rule.values!.some((e) => String(e) === String(v)));
      if (bad !== undefined) problems.push(`${rule.path} is ${JSON.stringify(bad)?.slice(0, 40)}, expected ${rule.values!.map((v) => JSON.stringify(v)).join(' or ').slice(0, 60)}`);
    } else if (rule.mode === 'format') {
      const pattern = FORMATS.find(([name]) => name === rule.format)?.[1];
      if (pattern && values.some((v) => !pattern.test(String(v)))) problems.push(`${rule.path} is not a ${rule.format}`);
    } else if (rule.mode === 'echo') {
      const echoed = request.get(lastKey(rule.path));
      if (echoed && values.some((v) => !echoed.some((e) => String(e) === String(v)))) problems.push(`${rule.path} is not the value that was sent`);
    }
  }
  const label = `Response matches the baseline (${checked} fields)`;
  return problems.length
    ? [{ label, verdict: 'failed', detail: `${problems.slice(0, 20).join('; ')}${problems.length > 20 ? `; and ${problems.length - 20} more` : ''}` }]
    : [{ label, verdict: 'passed' }];
}
