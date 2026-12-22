import {
  bodyContainsAssertionSchema,
  headerAssertionSchema,
  jsonPathAssertionSchema,
  jsonSchemaAssertionSchema,
  responseTimeAssertionSchema,
  statusAssertionSchema,
  type AssertionSpec,
} from '@bhramastra/api-contracts';
import { queryJsonPath } from './jsonPath.ts';
import { validateJsonSchema } from './jsonSchema.ts';
import { createAssertionRegistry, type AssertionOutcome, type AssertionRegistry, type AssertionType, type ParseResult } from './registry.ts';
import { regexInputOk, safeRegex } from './safeRegex.ts';

type Of<T extends AssertionSpec['type']> = Extract<AssertionSpec, { type: T }>;

interface Parser { safeParse(value: unknown): { success: true; data: unknown } | { success: false } }

function parserFor<S>(schema: Parser, label: string): (spec: unknown) => ParseResult<S> {
  return (spec) => {
    const result = schema.safeParse(spec);
    return result.success ? { ok: true, spec: result.data as S } : { ok: false, reason: `This ${label} check is not set up correctly.` };
  };
}

const clip = (value: unknown, max = 200): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
};
const pass = (actual?: string): AssertionOutcome => ({ verdict: 'passed', ...(actual !== undefined ? { actual } : {}) });
const fail = (actual: string, reason?: string): AssertionOutcome => ({ verdict: 'failed', actual, ...(reason ? { reason } : {}) });
const unchecked = (reason: string): AssertionOutcome => ({ verdict: 'not_checked', reason });

const status: AssertionType<Of<'status'>> = {
  type: 'status',
  parse: parserFor(statusAssertionSchema, 'status'),
  evaluate(spec, { response }) {
    const seen = String(response.status);
    const ok = spec.op === 'eq' ? response.status === spec.value
      : spec.op === 'in' ? spec.values.includes(response.status)
      : response.status >= spec.min && response.status <= spec.max;
    return ok ? pass(seen) : fail(seen);
  },
};

const header: AssertionType<Of<'header'>> = {
  type: 'header',
  parse: parserFor(headerAssertionSchema, 'header'),
  evaluate(spec, { response }) {
    const name = spec.name.toLowerCase();
    const values = response.headers.filter(([key]) => key.toLowerCase() === name).map(([, value]) => value);
    if (spec.op === 'exists') return values.length > 0 ? pass() : fail('absent');
    if (values.length === 0) return fail('absent');
    if (spec.op === 'eq') return values.includes(spec.value) ? pass(clip(values[0])) : fail(clip(values.join(', ')));
    if (spec.op === 'contains') return values.some((value) => value.includes(spec.value)) ? pass(clip(values[0])) : fail(clip(values.join(', ')));
    const built = safeRegex(spec.value);
    if (!built.ok) return unchecked(built.reason);
    if (values.some((value) => !regexInputOk(value))) return unchecked('A header value is too long to match.');
    return values.some((value) => built.regex.test(value)) ? pass(clip(values[0])) : fail(clip(values.join(', ')));
  },
};

function compare(op: string, actual: unknown, expected: string | number | boolean | null): AssertionOutcome {
  const shown = clip(actual);
  switch (op) {
    case 'eq': return actual === expected ? pass(shown) : fail(shown);
    case 'neq': return actual !== expected ? pass(shown) : fail(shown);
    case 'contains':
      if (typeof actual === 'string' && typeof expected === 'string') return actual.includes(expected) ? pass(shown) : fail(shown);
      if (Array.isArray(actual)) return actual.some((item) => item === expected) ? pass(shown) : fail(shown);
      return unchecked('"contains" needs a text or a list value.');
    case 'matches': {
      if (typeof actual !== 'string' || typeof expected !== 'string') return unchecked('"matches" needs a text value.');
      const built = safeRegex(expected);
      if (!built.ok) return unchecked(built.reason);
      if (!regexInputOk(actual)) return unchecked('The value is too long to match.');
      return built.regex.test(actual) ? pass(shown) : fail(shown);
    }
    default: {
      if (typeof actual !== 'number' || typeof expected !== 'number') return unchecked(`"${op}" needs a number.`);
      const ok = op === 'gt' ? actual > expected : op === 'gte' ? actual >= expected : op === 'lt' ? actual < expected : actual <= expected;
      return ok ? pass(shown) : fail(shown);
    }
  }
}

const jsonPath: AssertionType<Of<'jsonPath'>> = {
  type: 'jsonPath',
  parse: parserFor(jsonPathAssertionSchema, 'JSON path'),
  evaluate(spec, context) {
    const doc = context.json();
    if (!doc.ok) return unchecked(doc.reason);
    const found = queryJsonPath(doc.value, spec.path);
    if (!found.ok) return unchecked(found.reason);
    if (spec.op === 'exists') return found.values.length > 0 ? pass(clip(found.values[0])) : fail('no match');
    if (found.values.length === 0) return fail('no match');
    if (found.values.length > 1) return unchecked('The path matches more than one value. Point it at one value.');
    return compare(spec.op, found.values[0], spec.value);
  },
};

const jsonSchema: AssertionType<Of<'jsonSchema'>> = {
  type: 'jsonSchema',
  parse: parserFor(jsonSchemaAssertionSchema, 'JSON Schema'),
  evaluate(spec, context) {
    const doc = context.json();
    if (!doc.ok) return unchecked(doc.reason);
    const outcome = validateJsonSchema(doc.value, spec.schema);
    if (outcome.kind === 'unsupported') return unchecked(outcome.reason);
    return outcome.kind === 'valid' ? pass() : fail(clip(outcome.errors.join('; '), 400));
  },
};

const responseTime: AssertionType<Of<'responseTime'>> = {
  type: 'responseTime',
  parse: parserFor(responseTimeAssertionSchema, 'response time'),
  evaluate(spec, { response }) {
    if (response.elapsedMs === null) return unchecked('The runner did not measure the time.');
    const seen = `${Math.round(response.elapsedMs)} ms`;
    return response.elapsedMs <= spec.maxMs ? pass(seen) : fail(seen);
  },
};

const bodyContains: AssertionType<Of<'bodyContains'>> = {
  type: 'bodyContains',
  parse: parserFor(bodyContainsAssertionSchema, 'body'),
  evaluate(spec, { response }) {
    if (response.truncated) return unchecked('The response body was truncated.');
    if (response.body === '') return unchecked('The response has no body.');
    const found = spec.caseSensitive ? response.body.includes(spec.text) : response.body.toLowerCase().includes(spec.text.toLowerCase());
    return found ? pass() : fail('text not found');
  },
};

export function createDefaultAssertionRegistry(): AssertionRegistry {
  const registry = createAssertionRegistry();
  for (const type of [status, header, jsonPath, jsonSchema, responseTime, bodyContains]) registry.register(type as AssertionType<unknown>);
  return registry;
}
