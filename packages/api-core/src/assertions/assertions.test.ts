import { describe, expect, it } from 'vitest';
import {
  createAssertionRegistry,
  createDefaultAssertionRegistry,
  evaluateAssertions,
  extractValues,
  type AssertionResponse,
} from './index.ts';

const json = (value: unknown, over: Partial<AssertionResponse> = {}): AssertionResponse => ({
  status: 200,
  headers: [['content-type', 'application/json'], ['x-trace', 'a1'], ['x-trace', 'b2']],
  body: JSON.stringify(value),
  truncated: false,
  elapsedMs: 120,
  ...over,
});
const run = (spec: unknown, response = json({ id: 7, name: 'Ada', tags: ['a', 'b'], nested: { ok: true } })) =>
  evaluateAssertions([spec], response).results[0]!;

describe('status', () => {
  it('eq, in and range', () => {
    expect(run({ type: 'status', op: 'eq', value: 200 }).verdict).toBe('passed');
    expect(run({ type: 'status', op: 'eq', value: 201 }).verdict).toBe('failed');
    expect(run({ type: 'status', op: 'in', values: [200, 204] }).verdict).toBe('passed');
    expect(run({ type: 'status', op: 'range', min: 300, max: 399 }).verdict).toBe('failed');
    expect(run({ type: 'status', op: 'range', min: 200, max: 299 }).verdict).toBe('passed');
  });
  it('refuses a bad spec as not checked', () => {
    expect(run({ type: 'status', op: 'eq', value: 99 })).toMatchObject({ verdict: 'not_checked' });
    expect(run({ type: 'status', op: 'range', min: 400, max: 200 }).verdict).toBe('not_checked');
  });
});

describe('header', () => {
  it('matches names ignoring case and any repeated value', () => {
    expect(run({ type: 'header', name: 'Content-Type', op: 'exists' }).verdict).toBe('passed');
    expect(run({ type: 'header', name: 'x-missing', op: 'exists' }).verdict).toBe('failed');
    expect(run({ type: 'header', name: 'x-trace', op: 'eq', value: 'b2' }).verdict).toBe('passed');
    expect(run({ type: 'header', name: 'set-cookie', op: 'eq', value: 'b=2' }).verdict).toBe('not_checked');
    expect(run({ type: 'header', name: 'content-type', op: 'contains', value: 'json' }).verdict).toBe('passed');
    expect(run({ type: 'header', name: 'content-type', op: 'matches', value: '^application/.+' }).verdict).toBe('passed');
  });
  it('does not run a catastrophic pattern', () => {
    expect(run({ type: 'header', name: 'content-type', op: 'matches', value: '(a+)+$' })).toMatchObject({ verdict: 'not_checked' });
  });
});

describe('jsonPath', () => {
  it.each([
    [{ path: '$.id', op: 'eq', value: 7 }, 'passed'],
    [{ path: '$.id', op: 'eq', value: '7' }, 'failed'],
    [{ path: '$.name', op: 'contains', value: 'd' }, 'passed'],
    [{ path: '$.name', op: 'matches', value: '^A' }, 'passed'],
    [{ path: '$.id', op: 'gt', value: 5 }, 'passed'],
    [{ path: '$.id', op: 'lte', value: 6 }, 'failed'],
    [{ path: '$.tags', op: 'contains', value: 'b' }, 'passed'],
    [{ path: '$.nested.ok', op: 'eq', value: true }, 'passed'],
    [{ path: '$.missing', op: 'exists' }, 'failed'],
    [{ path: '$.tags[-1]', op: 'eq', value: 'b' }, 'passed'],
  ])('%j gives %s', (rest, verdict) => {
    expect(run({ type: 'jsonPath', ...rest }).verdict).toBe(verdict);
  });
  it('is not checked when it cannot be decided', () => {
    expect(run({ type: 'jsonPath', path: '$.tags[*]', op: 'eq', value: 'a' }).verdict).toBe('not_checked');
    expect(run({ type: 'jsonPath', path: '$.id', op: 'contains', value: 'x' }).verdict).toBe('not_checked');
    expect(run({ type: 'jsonPath', path: '$.id', op: 'gt', value: 'x' }).verdict).toBe('not_checked');
    expect(run({ type: 'jsonPath', path: '$[?(@.a)]', op: 'exists' }).verdict).toBe('not_checked');
  });
});

describe('not checked, never passed (WB-AST-03)', () => {
  const truncated = json({ id: 1 }, { truncated: true });
  it('a truncated body', () => {
    expect(run({ type: 'jsonPath', path: '$.id', op: 'exists' }, truncated)).toMatchObject({ verdict: 'not_checked', reason: expect.stringMatching(/truncated/) });
    expect(run({ type: 'bodyContains', text: 'id', caseSensitive: true }, truncated).verdict).toBe('not_checked');
    expect(run({ type: 'jsonSchema', schema: { type: 'object' } }, truncated).verdict).toBe('not_checked');
  });
  it('a body that is not JSON or is empty', () => {
    expect(run({ type: 'jsonPath', path: '$.id', op: 'exists' }, json(1, { body: '<html>' }))).toMatchObject({ verdict: 'not_checked', reason: expect.stringMatching(/not JSON/) });
    expect(run({ type: 'bodyContains', text: 'x', caseSensitive: true }, json(1, { body: '' })).verdict).toBe('not_checked');
  });
  it('response time the runner did not measure', () => {
    expect(run({ type: 'responseTime', maxMs: 500 }, json({}, { elapsedMs: null })).verdict).toBe('not_checked');
  });
  it('an unknown kind of check', () => {
    expect(run({ type: 'nope' }).verdict).toBe('not_checked');
    expect(run(null).verdict).toBe('not_checked');
  });
  it('a summary with one not checked needs attention and is never passed', () => {
    const { summary } = evaluateAssertions(
      [{ type: 'status', op: 'eq', value: 200 }, { type: 'jsonPath', path: '$.id', op: 'exists' }],
      json({ id: 1 }, { truncated: true }),
    );
    expect(summary).toEqual({ passed: 1, failed: 0, notChecked: 1, total: 2, verdict: 'needs_attention' });
  });
  it('failed beats needs attention; all passed is passed', () => {
    expect(evaluateAssertions([{ type: 'status', op: 'eq', value: 404 }, { type: 'nope' }], json({})).summary.verdict).toBe('failed');
    expect(evaluateAssertions([{ type: 'status', op: 'eq', value: 200 }], json({})).summary.verdict).toBe('passed');
    expect(evaluateAssertions([], json({})).summary.verdict).toBe('passed');
  });
});

describe('responseTime and bodyContains', () => {
  it('compares the measured time', () => {
    expect(run({ type: 'responseTime', maxMs: 200 }).verdict).toBe('passed');
    expect(run({ type: 'responseTime', maxMs: 100 }).verdict).toBe('failed');
  });
  it('respects case', () => {
    expect(run({ type: 'bodyContains', text: 'ada', caseSensitive: false }).verdict).toBe('passed');
    expect(run({ type: 'bodyContains', text: 'ada', caseSensitive: true }).verdict).toBe('failed');
  });
});

describe('jsonSchema', () => {
  it('passes and fails with a reason', () => {
    const schema = { type: 'object', required: ['id'], properties: { id: { type: 'integer', minimum: 1 }, name: { type: 'string', maxLength: 2 } } };
    const result = run({ type: 'jsonSchema', schema });
    expect(result.verdict).toBe('failed');
    expect(result.actual).toContain('$.name');
    expect(run({ type: 'jsonSchema', schema: { type: 'object', properties: { id: { type: 'integer' } } } }).verdict).toBe('passed');
  });
  it('is not checked for $ref, an unknown keyword or a hostile pattern', () => {
    expect(run({ type: 'jsonSchema', schema: { $ref: 'https://evil.test/s.json' } }).verdict).toBe('not_checked');
    expect(run({ type: 'jsonSchema', schema: { patternProperties: {} } }).verdict).toBe('not_checked');
    expect(run({ type: 'jsonSchema', schema: { properties: { name: { pattern: '(a+)+$' } } } }).verdict).toBe('not_checked');
  });
  it('supports combinators and enums', () => {
    expect(run({ type: 'jsonSchema', schema: { properties: { id: { oneOf: [{ type: 'string' }, { type: 'integer' }] } } } }).verdict).toBe('passed');
    expect(run({ type: 'jsonSchema', schema: { properties: { name: { enum: ['Bob'] } } } }).verdict).toBe('failed');
    expect(run({ type: 'jsonSchema', schema: { properties: { id: { not: { type: 'integer' } } } } }).verdict).toBe('failed');
    expect(run({ type: 'jsonSchema', schema: { additionalProperties: false, properties: { id: true } } }).verdict).toBe('failed');
  });
});

describe('registry (WB-EXT-04)', () => {
  it('lets another package register a type without changing the engine', () => {
    const registry = createDefaultAssertionRegistry();
    registry.register({
      type: 'leaksSecret',
      parse: (spec) => ({ ok: true, spec: spec as { needle: string } }),
      evaluate: (spec, { response }) => (response.body.includes(spec.needle) ? { verdict: 'failed', reason: 'leak' } : { verdict: 'passed' }),
    });
    const { results } = evaluateAssertions([{ type: 'leaksSecret', needle: 'Ada' }], json({ name: 'Ada' }), registry);
    expect(results[0]!.verdict).toBe('failed');
  });
  it('refuses a duplicate type and turns a throwing evaluator into not checked', () => {
    const registry = createAssertionRegistry();
    const boom = { type: 'boom', parse: (spec: unknown) => ({ ok: true as const, spec }), evaluate: () => { throw new Error('x'); } };
    registry.register(boom);
    expect(() => registry.register(boom)).toThrow(/already registered/);
    expect(evaluateAssertions([{ type: 'boom' }], json({}), registry).results[0]!.verdict).toBe('not_checked');
  });
});

describe('extraction', () => {
  const response = json({ access_token: 'tok-123', user: { id: 9 }, list: [1, 2], empty: null });
  it('takes values by JSON path, header and regex', () => {
    const { variables, results } = extractValues([
      { name: 'token', from: 'jsonPath', expr: '$.access_token' },
      { name: 'userId', from: 'jsonPath', expr: '$.user.id' },
      { name: 'type', from: 'header', expr: 'Content-Type' },
      { name: 'digits', from: 'regex', expr: 'tok-(\\d+)' },
    ], response);
    expect(variables).toEqual({ token: 'tok-123', userId: '9', type: 'application/json', digits: '123' });
    expect(results.find((r) => r.name === 'token')?.secret).toBe(true);
    expect(results.find((r) => r.name === 'userId')?.secret).toBe(false);
  });
  it('reports what it could not take and sets no variable', () => {
    const { variables, results } = extractValues([
      { name: 'a', from: 'jsonPath', expr: '$.nope' },
      { name: 'b', from: 'jsonPath', expr: '$.list[*]' },
      { name: 'c', from: 'jsonPath', expr: '$.empty' },
      { name: 'd', from: 'header', expr: 'x-none' },
      { name: 'e', from: 'regex', expr: '(a+)+$' },
    ], response);
    expect(variables).toEqual({});
    expect(results.map((r) => r.status)).toEqual(['not_found', 'not_checked', 'not_found', 'not_found', 'not_checked']);
  });
  it('does not extract from a truncated body or a value over 8 KB', () => {
    expect(extractValues([{ name: 'a', from: 'regex', expr: 'x' }], json({}, { truncated: true })).results[0]!.status).toBe('not_checked');
    const big = json({ v: 'x'.repeat(9000) });
    expect(extractValues([{ name: 'v', from: 'jsonPath', expr: '$.v' }], big).results[0]!.status).toBe('not_checked');
  });
  it('canary: a secret value appears in no assertion result', () => {
    const { results } = evaluateAssertions([{ type: 'header', name: 'content-type', op: 'eq', value: 'nope' }], json({}));
    expect(JSON.stringify(results)).not.toContain('tok-123');
  });
});
