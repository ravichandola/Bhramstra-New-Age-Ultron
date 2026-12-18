import { describe, expect, it } from 'vitest';
import { hasPdfCheck } from './capability';

describe('hasPdfCheck', () => {
  it('finds a PDF checkpoint in a replay', () => {
    expect(hasPdfCheck({ checkpoints: [{ kind: 'visible' }, { kind: 'pdf' }] })).toBe(true);
    expect(hasPdfCheck({ checkpoints: [{ kind: 'table' }] })).toBe(false);
  });
  it('finds a PDF step in a suite run', () => {
    expect(hasPdfCheck({ items: [{ testCase: { steps: [{ assertion: null }, { assertion: 'pdf' }] } }] })).toBe(true);
    expect(hasPdfCheck({ items: [{ testCase: { steps: [{ assertion: 'visible' }] } }] })).toBe(false);
  });
  it('is false for anything that is not a payload', () => {
    for (const v of [null, undefined, 'x', 3, {}, { items: [null, 4], checkpoints: 'no' }, { items: [{ testCase: {} }] }]) expect(hasPdfCheck(v)).toBe(false);
  });
});
