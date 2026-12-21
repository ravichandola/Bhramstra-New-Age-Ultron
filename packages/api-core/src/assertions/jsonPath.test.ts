import { describe, expect, it } from 'vitest';
import { parseJsonPath, queryJsonPath } from './jsonPath.ts';

const doc = { a: { b: [{ c: 1 }, { c: 2 }] }, 'x-y': 3, list: [10, 20, 30] };

describe('queryJsonPath', () => {
  it.each([
    ['$', [doc]],
    ['$.a.b[0].c', [1]],
    ["$['x-y']", [3]],
    ['$["x-y"]', [3]],
    ['$.list[-1]', [30]],
    ['$.list[*]', [10, 20, 30]],
    ['$.a.b[*].c', [1, 2]],
    ['$..c', [1, 2]],
    ['$.list[9]', []],
    ['$.nope.deeper', []],
  ])('%s', (path, values) => {
    expect(queryJsonPath(doc, path)).toEqual({ ok: true, values });
  });
  it('refuses filters, scripts and bad syntax', () => {
    for (const path of ['a.b', '$[?(@.c)]', '$[(1+1)]', '$.a[', '$..', '$.a b', "$[1:2]"]) {
      expect(parseJsonPath(path).ok, path).toBe(false);
    }
  });
  it('does not read inherited properties', () => {
    expect(queryJsonPath({}, '$.constructor')).toEqual({ ok: true, values: [] });
    expect(queryJsonPath({}, '$.__proto__')).toEqual({ ok: true, values: [] });
  });
  it('stops on a huge document instead of hanging', () => {
    const wide = Array.from({ length: 120_000 }, (_, i) => ({ v: i }));
    expect(queryJsonPath(wide, '$..v').ok).toBe(false);
  });
});
