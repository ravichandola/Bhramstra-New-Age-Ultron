import { describe, expect, it } from 'vitest';
import { hasTableCheck } from './capability';

describe('hasTableCheck', () => {
  it('finds a table checkpoint in a replay', () => {
    expect(hasTableCheck({ checkpoints: [{ kind: 'visible' }, { kind: 'table' }] })).toBe(true);
    expect(hasTableCheck({ checkpoints: [{ kind: 'visible' }] })).toBe(false);
  });
  it('finds a table step in a suite run', () => {
    expect(hasTableCheck({ items: [{ testCase: { steps: [{ assertion: null }, { assertion: 'table' }] } }] })).toBe(true);
    expect(hasTableCheck({ items: [{ testCase: { steps: [{ assertion: 'visible' }] } }] })).toBe(false);
  });
  it('is false for anything that is not a payload', () => {
    for (const v of [null, undefined, 'x', 3, {}, { items: [null, 4], checkpoints: 'no' }, { items: [{ testCase: {} }] }]) expect(hasTableCheck(v)).toBe(false);
  });
});
