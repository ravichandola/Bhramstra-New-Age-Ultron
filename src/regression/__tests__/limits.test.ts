import { describe, expect, it } from 'vitest';
import { BASE_BUDGET_MS, FREE_STEPS, levelOf, limitStatus, MAX_BUDGET_MS, MAX_RECORDING_ITEMS, runBudgetMs, tooManyItemsMessage, tooManyStepsMessage } from '../limits';

const steps = (n: number, extra = {}) => Array.from({ length: n }, () => ({ ...extra }));

describe('runBudgetMs', () => {
  it('is the base for a short test', () => {
    expect(runBudgetMs([])).toBe(BASE_BUDGET_MS);
    expect(runBudgetMs(steps(FREE_STEPS))).toBe(BASE_BUDGET_MS);
  });
  it('adds 2 s for each step past the free ones', () => {
    expect(runBudgetMs(steps(FREE_STEPS + 1))).toBe(BASE_BUDGET_MS + 2000);
    expect(runBudgetMs(steps(120))).toBe(BASE_BUDGET_MS + 100 * 2000);
  });
  it('adds the steps own waits', () => {
    expect(runBudgetMs([{ timeoutSec: 30 }, { pauseSec: 10 }])).toBe(BASE_BUDGET_MS + 40_000);
  });
  it('counts only real, non-negative numbers from a stored recording', () => {
    const bad = [{ timeoutSec: '100' }, { pauseSec: -5 }, { timeoutSec: NaN }, { pauseSec: Infinity }] as never;
    expect(runBudgetMs(bad)).toBe(BASE_BUDGET_MS);
  });
  it('is capped at 30 minutes', () => {
    expect(runBudgetMs(steps(2000))).toBe(MAX_BUDGET_MS);
    expect(runBudgetMs([{ pauseSec: 99_999 }])).toBe(MAX_BUDGET_MS);
  });
});

describe('limitStatus', () => {
  it('is ok at 79 percent, near at 80 and over only past the maximum', () => {
    expect(levelOf(1579, 2000)).toBe('ok');
    expect(levelOf(1600, 2000)).toBe('near');
    expect(levelOf(2000, 2000)).toBe('near');
    expect(levelOf(2001, 2000)).toBe('over');
  });
  it('reports each count it is given, against the companion step cap when one is given', () => {
    expect(limitStatus({})).toEqual([]);
    expect(limitStatus({ steps: 1700, items: 1600 })).toEqual([
      { limit: 'steps', used: 1700, max: 2000, level: 'near' },
      { limit: 'items', used: 1600, max: MAX_RECORDING_ITEMS, level: 'near' },
    ]);
    expect(limitStatus({ steps: 400, maxSteps: 500 })[0]).toMatchObject({ max: 500, level: 'near' });
  });
});

describe('messages', () => {
  it('name the limit and the count', () => {
    expect(tooManyStepsMessage('Checkout', 2001)).toContain('2001 steps');
    expect(tooManyStepsMessage('Checkout', 2001)).toContain('up to 2000');
    expect(tooManyItemsMessage('Checkout', 2001)).toContain('2001');
    expect(tooManyItemsMessage('Checkout', 2001)).toContain('2000');
  });
});
