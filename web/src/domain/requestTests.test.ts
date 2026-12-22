import { describe, expect, it } from 'vitest';
import {
  blankTest,
  extractionRowToSpec,
  rowToSpec,
  rowsToSpecs,
  specToExtractionRow,
  specToRow,
  testErrors,
  type ExtractionRow,
  type TestRow,
} from './requestTests';

const row = (over: Partial<TestRow>): TestRow => ({ id: 1, type: 'status', op: 'eq', target: '', expected: '200', ...over });

describe('rowToSpec', () => {
  it.each([
    [row({}), { type: 'status', op: 'eq', value: 200 }],
    [row({ op: 'in', expected: '200, 204' }), { type: 'status', op: 'in', values: [200, 204] }],
    [row({ op: 'range', expected: '200-299' }), { type: 'status', op: 'range', min: 200, max: 299 }],
    [row({ type: 'header', op: 'exists', target: ' ETag ', expected: '' }), { type: 'header', name: 'ETag', op: 'exists' }],
    [row({ type: 'header', op: 'eq', target: 'x-a', expected: 'v' }), { type: 'header', name: 'x-a', op: 'eq', value: 'v' }],
    [row({ type: 'jsonPath', op: 'eq', target: '$.id', expected: '7' }), { type: 'jsonPath', path: '$.id', op: 'eq', value: 7 }],
    [row({ type: 'jsonPath', op: 'eq', target: '$.id', expected: '"7"' }), { type: 'jsonPath', path: '$.id', op: 'eq', value: '7' }],
    [row({ type: 'jsonPath', op: 'eq', target: '$.ok', expected: 'true' }), { type: 'jsonPath', path: '$.ok', op: 'eq', value: true }],
    [row({ type: 'jsonPath', op: 'eq', target: '$.n', expected: 'null' }), { type: 'jsonPath', path: '$.n', op: 'eq', value: null }],
    [row({ type: 'jsonPath', op: 'eq', target: '$.n', expected: 'Ada' }), { type: 'jsonPath', path: '$.n', op: 'eq', value: 'Ada' }],
    [row({ type: 'jsonPath', op: 'matches', target: '$.n', expected: '7' }), { type: 'jsonPath', path: '$.n', op: 'matches', value: '7' }],
    [row({ type: 'jsonPath', op: 'gte', target: '$.n', expected: '3' }), { type: 'jsonPath', path: '$.n', op: 'gte', value: 3 }],
    [row({ type: 'jsonPath', op: 'exists', target: '$.n', expected: '' }), { type: 'jsonPath', path: '$.n', op: 'exists' }],
    [row({ type: 'jsonSchema', op: 'valid', expected: '{"type":"object"}' }), { type: 'jsonSchema', schema: { type: 'object' } }],
    [row({ type: 'responseTime', op: 'max', expected: '500' }), { type: 'responseTime', maxMs: 500 }],
    [row({ type: 'bodyContains', op: 'insensitive', expected: 'ok' }), { type: 'bodyContains', text: 'ok', caseSensitive: false }],
  ])('%#', (input, spec) => {
    expect(rowToSpec(input)).toEqual({ ok: true, spec });
  });

  it.each([
    [row({ expected: 'abc' }), /status code/],
    [row({ op: 'in', expected: '200, x' }), /separated by commas/],
    [row({ op: 'range', expected: '200' }), /range/],
    [row({ op: 'range', expected: '300-200' }), /first code/],
    [row({ type: 'header', target: '', op: 'exists' }), /header name/],
    [row({ type: 'header', target: 'a', op: 'eq', expected: '' }), /value/],
    [row({ type: 'jsonPath', target: 'id', op: 'exists' }), /starts with \$/],
    [row({ type: 'jsonPath', target: '$.a', op: 'gt', expected: 'x' }), /number/],
    [row({ type: 'jsonSchema', op: 'valid', expected: '{' }), /not valid JSON/],
    [row({ type: 'jsonSchema', op: 'valid', expected: '[]' }), /object/],
    [row({ type: 'responseTime', op: 'max', expected: '0' }), /milliseconds/],
    [row({ type: 'bodyContains', op: 'sensitive', expected: '' }), /text/],
    [row({ type: 'bodyContains', op: 'sensitive', expected: 'Bearer abcdefgh12345678' }), /credential/],
    [row({ type: 'header', target: 'Authorization', op: 'eq', expected: 'x' }), /not set up|credential/],
  ])('refuses %#', (input, message) => {
    const result = rowToSpec(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(message);
  });

  it('a spec opens as a row that gives the same spec back', () => {
    const rows = [
      row({}), row({ op: 'in', expected: '200, 204' }), row({ op: 'range', expected: '200-299' }),
      row({ type: 'header', op: 'contains', target: 'x-a', expected: 'v' }),
      row({ type: 'jsonPath', op: 'eq', target: '$.id', expected: '"7"' }),
      row({ type: 'jsonPath', op: 'eq', target: '$.id', expected: '7' }),
      row({ type: 'jsonPath', op: 'neq', target: '$.id', expected: 'null' }),
      row({ type: 'jsonPath', op: 'eq', target: '$.t', expected: 'true' }),
      row({ type: 'jsonPath', op: 'eq', target: '$.t', expected: '"true"' }),
      row({ type: 'jsonPath', op: 'contains', target: '$.t', expected: '7' }),
      row({ type: 'jsonSchema', op: 'valid', expected: '{"type":"object"}' }),
      row({ type: 'responseTime', op: 'max', expected: '500' }),
      row({ type: 'bodyContains', op: 'sensitive', expected: 'ok' }),
    ];
    for (const input of rows) {
      const first = rowToSpec(input);
      if (!first.ok) throw new Error(first.error);
      const again = rowToSpec(specToRow(first.spec, 9));
      expect(again, JSON.stringify(input)).toEqual(first);
    }
  });

  it('every blank row of every type is a row the editor can show', () => {
    for (const type of ['status', 'header', 'jsonPath', 'jsonSchema', 'responseTime', 'bodyContains'] as const) {
      expect(blankTest(1, type).type).toBe(type);
    }
    expect(rowToSpec(blankTest(1)).ok).toBe(true);
  });
});

describe('extractions', () => {
  const ex = (over: Partial<ExtractionRow>): ExtractionRow => ({ id: 1, name: 'token', from: 'jsonPath', expr: '$.access_token', ...over });
  it('round trips and refuses bad names', () => {
    const ok = extractionRowToSpec(ex({}));
    expect(ok).toEqual({ ok: true, spec: { name: 'token', from: 'jsonPath', expr: '$.access_token' } });
    if (ok.ok) expect(specToExtractionRow(ok.spec, 3)).toEqual({ id: 3, ...ok.spec });
    expect(extractionRowToSpec(ex({ name: '' })).ok).toBe(false);
    expect(extractionRowToSpec(ex({ name: '1a' })).ok).toBe(false);
    expect(extractionRowToSpec(ex({ expr: '' })).ok).toBe(false);
  });
  it('reports duplicate names and invalid rows by id', () => {
    const errors = testErrors([row({ expected: 'x' })], [ex({ id: 1 }), ex({ id: 2 })]);
    expect([...errors.keys()]).toEqual(['test-1', 'extraction-2']);
    expect(testErrors([row({})], [ex({})]).size).toBe(0);
  });
  it('rowsToSpecs keeps only valid rows', () => {
    const out = rowsToSpecs([row({}), row({ id: 2, expected: 'x' })], [ex({})]);
    expect(out.assertions).toHaveLength(1);
    expect(out.extractions).toHaveLength(1);
  });
});
