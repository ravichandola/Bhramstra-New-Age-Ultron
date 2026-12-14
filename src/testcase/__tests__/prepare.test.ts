import { describe, expect, it } from 'vitest';
import { asStored, pipeline } from '../prepare';
import type { TestCase } from '../types';

const tc = (id: string) => ({ id, title: id }) as TestCase;

describe('pipeline', () => {
  it('runs every test case as stored when there are no stages', () => {
    const input = [tc('a'), tc('b')];
    expect(pipeline()(input)).toEqual(input);
    expect(asStored(input)).toEqual(input);
    expect(asStored(input)).not.toBe(input);
  });

  it('applies stages in order and lets a stage fan one test case out to several, keeping suite order', () => {
    const rename = (t: TestCase) => ({ ...t, title: `${t.title}!` });
    const perRow = (t: TestCase) => [1, 2].map((n) => ({ ...t, id: `${t.id}#${n}`, title: `${t.title} [${n}]` }));
    const out = pipeline(rename, perRow)([tc('a'), tc('b')]);
    expect(out.map((t) => [t.id, t.title])).toEqual([
      ['a#1', 'a! [1]'], ['a#2', 'a! [2]'], ['b#1', 'b! [1]'], ['b#2', 'b! [2]'],
    ]);
  });

  it('does not change the stored test cases', () => {
    const input = [tc('a')];
    pipeline((t) => ({ ...t, title: 'x' }))(input);
    expect(input[0]?.title).toBe('a');
  });
});
