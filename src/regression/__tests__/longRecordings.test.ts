import { describe, expect, it } from 'vitest';
import { needsLongRecordings, stepCapFor } from '../longRecordings';

const items = (n: number, extra = {}) => Array.from({ length: n }, () => ({ ...extra }));

describe('needsLongRecordings', () => {
  it('is false up to the old limits', () => {
    expect(needsLongRecordings({ actions: items(300), checkpoints: items(200) })).toBe(false);
    expect(needsLongRecordings(null)).toBe(false);
  });
  it('is true past 500 items, or for a value over 20,000 characters', () => {
    expect(needsLongRecordings({ actions: items(300), checkpoints: items(201) })).toBe(true);
    expect(needsLongRecordings({ actions: [{ inputValue: 'x'.repeat(20_001) }], checkpoints: [] })).toBe(true);
  });
  it('reads the test cases of a suite', () => {
    const tc = (steps: number, actions = 0) => ({ items: [{ testCase: { steps: items(steps), recording: { actions: items(actions), checkpoints: [] } } }] });
    expect(needsLongRecordings(tc(500))).toBe(false);
    expect(needsLongRecordings(tc(501))).toBe(true);
    expect(needsLongRecordings(tc(10, 501))).toBe(true);
  });
});

describe('stepCapFor', () => {
  it('is 2,000 with the capability and 500 without', () => {
    expect(stepCapFor(['long-recordings'])).toBe(2000);
    expect(stepCapFor(['table-checks'])).toBe(500);
    expect(stepCapFor(undefined)).toBe(500);
  });
});
