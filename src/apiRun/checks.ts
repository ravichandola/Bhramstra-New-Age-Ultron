/** One evaluator per kind of check. To add a kind, add an evaluator to the list. */
import type { SchemaNode } from '../apiImport/types';
import { compare } from './baseline';
import type { HttpResponse } from './http';
import type { ApiExpect, CheckResult } from './types';

interface Evaluator {
  evaluate(expect: ApiExpect, response: HttpResponse, json: unknown, sent: unknown): CheckResult[];
}

const result = (label: string, ok: boolean, detail?: string): CheckResult => ({ label, verdict: ok ? 'passed' : 'failed', ...(!ok && detail ? { detail } : {}) });

/** "200", "2XX" or a list such as "401,403". */
export const statusMatches = (expected: string, status: number): boolean =>
  expected.split(',').some((e) => (/^\dXX$/i.test(e.trim()) ? String(status)[0] === e.trim()[0] : String(status) === e.trim()));

const status: Evaluator = {
  evaluate(expect, response) {
    if (expect.robust) return [result('The server does not fail', response.status < 500, `got ${response.status}`)];
    if (expect.status) return [result(`Status is ${expect.status}`, statusMatches(expect.status, response.status), `got ${response.status}`)];
    // A server error is a fault whatever was expected; anything else is for a person to judge.
    if (response.status >= 500) return [result('No server error', false, `got ${response.status}`)];
    return [{ label: 'Status is not documented', verdict: 'review', detail: `got ${response.status}` }];
  },
};

const contentType: Evaluator = {
  evaluate: (expect, response) =>
    expect.contentType ? [result(`Content type is ${expect.contentType}`, (response.headers['content-type'] ?? '').startsWith(expect.contentType), `got ${response.headers['content-type'] ?? 'none'}`)] : [],
};

const headers: Evaluator = {
  evaluate: (expect, response) => (expect.headers ?? []).map((name) => result(`Has header ${name}`, response.headers[name.toLowerCase()] !== undefined)),
};

const time: Evaluator = {
  evaluate: (expect, response) => (expect.maxMs ? [result(`Answers within ${expect.maxMs} ms`, response.ms <= expect.maxMs, `took ${response.ms} ms`)] : []),
};

export const fieldAt = (json: unknown, path: string): { found: boolean; value?: unknown } => {
  let current = json;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, key)) return { found: false };
    current = (current as Record<string, unknown>)[key];
  }
  return { found: true, value: current };
};

const fields: Evaluator = {
  evaluate: (expect, _response, json) =>
    (expect.fields ?? []).map(({ path, equals }) => {
      const found = fieldAt(json, path);
      if (equals === undefined) return result(`Field ${path} exists`, found.found);
      // A value typed in the panel is text, so 5 and "5" are the same here.
      return result(`Field ${path} equals ${String(equals)}`, found.found && String(found.value) === String(equals), found.found ? `got ${JSON.stringify(found.value)?.slice(0, 60)}` : 'the field is missing');
    }),
};

const TYPE_OF: Record<string, (v: unknown) => boolean> = {
  string: (v) => typeof v === 'string',
  number: (v) => typeof v === 'number',
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === 'boolean',
  array: Array.isArray,
  object: (v) => !!v && typeof v === 'object' && !Array.isArray(v),
};

const MAX_ITEMS = 1000;

/** Types and required fields, as far as the schema says. Null is accepted: nullability is not tracked. */
export function schemaProblems(schema: SchemaNode, value: unknown, at = 'body', out: string[] = [], depth = 0): string[] {
  if (out.length >= 20 || depth > 40 || value === null || schema.unsupported || schema.unresolved) return out;
  if (schema.type && !TYPE_OF[schema.type]!(value)) {
    out.push(`${at} should be ${schema.type}`);
    return out;
  }
  if (Array.isArray(value)) {
    if (schema.items) value.slice(0, MAX_ITEMS).forEach((v, i) => schemaProblems(schema.items!, v, `${at}.${i}`, out, depth + 1));
  } else if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    for (const name of schema.required ?? []) if (!Object.hasOwn(object, name)) out.push(`${at}.${name} is missing`);
    for (const [name, child] of Object.entries(schema.properties ?? {})) if (Object.hasOwn(object, name)) schemaProblems(child, object[name], `${at}.${name}`, out, depth + 1);
  }
  return out;
}

const schema: Evaluator = {
  evaluate(expect, _response, json) {
    if (!expect.schema?.type) return [];
    if (json === undefined) return [result('Body matches the schema', false, 'the body is not JSON')];
    const problems = schemaProblems(expect.schema, json);
    return [result('Body matches the schema', problems.length === 0, problems.join('; '))];
  },
};

const baseline: Evaluator = {
  evaluate: (expect, response, json, sent) => (expect.rules?.length && response.status < 300 ? compare(expect.rules, json, sent) : []),
};

const EVALUATORS: readonly Evaluator[] = [status, contentType, headers, time, fields, schema, baseline];

export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

export const evaluate = (expect: ApiExpect, response: HttpResponse, sent?: unknown): CheckResult[] => {
  const json = parseJson(response.body);
  return EVALUATORS.flatMap((e) => e.evaluate(expect, response, json, sent));
};
