import { describe, expect, it } from 'vitest';
import { coverageSummary, filterCoverage, toSpecOperation, type CoverageRow, type KeptOperation } from './evidence';

const row = (o: Partial<CoverageRow>): CoverageRow => ({ operationId: 'x', specKey: 'shop', method: 'GET', pathTemplate: '/a', linkCount: 0, stepRefs: [], ...o });
const rows = [row({ operationId: '1', pathTemplate: '/orders', method: 'POST', linkCount: 2 }), row({ operationId: '2', pathTemplate: '/cart' }), row({ operationId: '3', pathTemplate: '/admin' })];

describe('coverage', () => {
  it('lists operations without a link first', () => {
    expect(filterCoverage(rows, '', false).map((r) => r.operationId)).toEqual(['3', '2', '1']);
  });
  it('filters by text and by uncovered only', () => {
    expect(filterCoverage(rows, 'post /ord', false).map((r) => r.operationId)).toEqual(['1']);
    expect(filterCoverage(rows, '', true).map((r) => r.operationId)).toEqual(['3', '2']);
  });
  it('summarises, with no division by zero', () => {
    expect(coverageSummary(rows)).toEqual({ total: 3, covered: 1, percent: 33 });
    expect(coverageSummary([])).toEqual({ total: 0, covered: 0, percent: 0 });
  });
});

describe('toSpecOperation', () => {
  it('fills the matcher defaults from kept details', () => {
    const kept: KeptOperation = {
      id: 'o', specRevisionId: 'r', specKey: 'k', specTitle: 'K', method: 'POST', pathTemplate: '/orders', operationId: null,
      summary: null, tags: [], details: {},
    };
    expect(toSpecOperation(kept)).toEqual({ id: 'o', method: 'POST', pathTemplate: '/orders', tags: [], bodyKeys: [], statuses: [] });
  });
});
