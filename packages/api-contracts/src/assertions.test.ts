import { describe, expect, it } from 'vitest';
import { assertionSpecSchema, assertionsSchema, extractionsSchema } from './assertions.ts';

describe('assertion contracts', () => {
  it('accepts every built-in kind', () => {
    for (const spec of [
      { type: 'status', op: 'eq', value: 200 },
      { type: 'status', op: 'in', values: [200, 201] },
      { type: 'status', op: 'range', min: 200, max: 299 },
      { type: 'header', name: 'etag', op: 'exists' },
      { type: 'header', name: 'etag', op: 'eq', value: 'x' },
      { type: 'jsonPath', path: '$.id', op: 'exists' },
      { type: 'jsonPath', path: '$.id', op: 'gt', value: 1 },
      { type: 'jsonSchema', schema: { type: 'object' } },
      { type: 'responseTime', maxMs: 100 },
      { type: 'bodyContains', text: 'ok', caseSensitive: false },
    ]) expect(assertionSpecSchema.safeParse(spec).success, JSON.stringify(spec)).toBe(true);
  });
  it('refuses extra keys, a missing value and a wrong shape', () => {
    for (const spec of [
      { type: 'status', op: 'eq', value: 200, extra: 1 },
      { type: 'status', op: 'eq' },
      { type: 'status', op: 'range', min: 300, max: 200 },
      { type: 'header', name: 'bad name', op: 'exists' },
      { type: 'header', name: 'etag', op: 'eq' },
      { type: 'jsonPath', path: '', op: 'exists' },
      { type: 'jsonPath', path: '$.a', op: 'exists', value: 1 },
      { type: 'responseTime', maxMs: 0 },
      { type: 'unknown' },
    ]) expect(assertionSpecSchema.safeParse(spec).success, JSON.stringify(spec)).toBe(false);
  });
  it('caps the schema, the list sizes and duplicate extraction names', () => {
    expect(assertionSpecSchema.safeParse({ type: 'jsonSchema', schema: { d: 'x'.repeat(70_000) } }).success).toBe(false);
    expect(assertionsSchema.safeParse(Array(51).fill({ type: 'responseTime', maxMs: 5 })).success).toBe(false);
    const one = { name: 'a', from: 'header', expr: 'x' };
    expect(extractionsSchema.safeParse([one, one]).success).toBe(false);
    expect(extractionsSchema.safeParse([{ ...one, name: '1bad' }]).success).toBe(false);
  });
});

describe('credentials in checks', () => {
  it('a credential header can only be checked for existing', () => {
    expect(assertionSpecSchema.safeParse({ type: 'header', name: 'Authorization', op: 'exists' }).success).toBe(true);
    expect(assertionSpecSchema.safeParse({ type: 'header', name: 'Set-Cookie', op: 'eq', value: 'a=1' }).success).toBe(false);
    expect(assertionSpecSchema.safeParse({ type: 'header', name: 'X-Api-Key', op: 'contains', value: 'a' }).success).toBe(false);
    expect(assertionSpecSchema.safeParse({ type: 'header', name: 'etag', op: 'eq', value: 'a' }).success).toBe(true);
  });
  it('refuses a pasted credential in a header value, a JSON value or body text, but allows a reference', () => {
    const bearer = 'Bearer abcdefgh12345678';
    expect(assertionSpecSchema.safeParse({ type: 'header', name: 'x-note', op: 'eq', value: bearer }).success).toBe(false);
    expect(assertionSpecSchema.safeParse({ type: 'jsonPath', path: '$.a', op: 'eq', value: bearer }).success).toBe(false);
    expect(assertionSpecSchema.safeParse({ type: 'bodyContains', text: bearer, caseSensitive: true }).success).toBe(false);
    expect(assertionSpecSchema.safeParse({ type: 'bodyContains', text: 'Bearer {{token}}', caseSensitive: true }).success).toBe(true);
  });
});
