import { describe, expect, it } from 'vitest';
import { evaluateAssertions, extractValues, safeRegex, validateJsonSchema, type AssertionResponse } from './index.ts';

const res = (body: unknown): AssertionResponse => ({ status: 200, headers: [['set-cookie', 'sid=1']], body: JSON.stringify(body), truncated: false, elapsedMs: 5 });

describe('safeRegex refuses slow shapes', () => {
  it.each(['(a+)+$', '((a+))+', '(a|aa)*', '(a{1,9})+', '(a*)*', '(?=a)b', '(?<n>a)\\k<n>', '(a)\\1', '.*.*.*.*x', '(?<name>a)', '([a-z]+)*'])('%s', (p) => {
    expect(safeRegex(p).ok, p).toBe(false);
  });
  it.each(['^[A-Z]{3}-\\d+$', 'tok-(\\d+)', '^application/.+', '(?:foo)', '[a-z]+@[a-z]+\\.com', '\\(literal\\)+', '[(]+', 'a{2,5}b?', '(abc)?'])('allows %s', (p) => {
    expect(safeRegex(p).ok, p).toBe(true);
  });
  it('a refused pattern in the engine is not checked, not failed', () => {
    const { results } = evaluateAssertions([{ type: 'jsonPath', path: '$.a', op: 'matches', value: '(a|aa)*' }], res({ a: 'aaaa' }));
    expect(results[0]!.verdict).toBe('not_checked');
  });
  it('refuses input over 16 KB instead of matching it', () => {
    const { results } = evaluateAssertions([{ type: 'jsonPath', path: '$.a', op: 'matches', value: '^a' }], res({ a: 'a'.repeat(17_000) }));
    expect(results[0]!.verdict).toBe('not_checked');
  });
});

describe('JSON Schema gives no false pass', () => {
  it.each([
    { minLength: '3' }, { required: 'id' }, { properties: [] }, { enum: {} }, { minItems: '1' }, { pattern: 3 }, { nullable: 'yes' },
  ])('wrong keyword type %j is unsupported', (schema) => {
    expect(validateJsonSchema('x', schema).kind).toBe('unsupported');
  });
  it('counts code points, not UTF-16 units', () => {
    expect(validateJsonSchema('😀', { minLength: 1, maxLength: 1 }).kind).toBe('valid');
    expect(validateJsonSchema('😀', { minLength: 2 }).kind).toBe('invalid');
  });
  it('compares enum and const by value, not key order', () => {
    expect(validateJsonSchema({ a: 1, b: 2 }, { const: { b: 2, a: 1 } }).kind).toBe('valid');
    expect(validateJsonSchema({ a: 1 }, { enum: [{ a: 2 }, { a: 1 }] }).kind).toBe('valid');
    expect(validateJsonSchema({ a: 1 }, { const: { a: 1, b: 2 } }).kind).toBe('invalid');
  });
  it('stops a schema that grows exponentially', () => {
    let schema: Record<string, unknown> = { type: 'integer' };
    for (let i = 0; i < 14; i += 1) schema = { anyOf: [schema, schema, schema, schema] };
    expect(validateJsonSchema('not a number', schema).kind).toBe('unsupported');
  });
});

describe('extraction and summary', () => {
  it('an unknown source is not checked, not treated as a regex', () => {
    const { results, variables } = extractValues([{ name: 'a', from: 'cookie', expr: 'x' }], res({}));
    expect(results[0]).toMatchObject({ status: 'not_checked' });
    expect(variables).toEqual({});
  });
  it('a value is secret when its source looks like a credential, whatever the variable is called', () => {
    const { results } = extractValues([
      { name: 'x', from: 'jsonPath', expr: '$.access_token' },
      { name: 'y', from: 'header', expr: 'Set-Cookie' },
      { name: 'z', from: 'jsonPath', expr: '$.id' },
    ], res({ access_token: 'T', id: 1 }));
    expect(results.map((r) => r.secret)).toEqual([true, true, false]);
  });
  it('summary tells no checks from a pass', () => {
    expect(evaluateAssertions([], res({})).summary).toMatchObject({ total: 0, verdict: 'passed' });
    expect(evaluateAssertions([{ type: 'status', op: 'eq', value: 200 }], res({})).summary).toMatchObject({ total: 1 });
  });
});

describe('extraction of a value the runner already hid', () => {
  it('is not kept as a variable', () => {
    const hidden: AssertionResponse = { ...res({}), headers: [['x-auth-token', '[redacted]']] };
    const { results, variables } = extractValues([{ name: 'tok', from: 'header', expr: 'x-auth-token' }], hidden);
    expect(results[0]).toMatchObject({ status: 'not_checked' });
    expect(variables).toEqual({});
  });
});
