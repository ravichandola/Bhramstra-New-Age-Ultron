import { describe, expect, it, vi } from 'vitest';
import type { LoadSample } from '../checks/throttleEvaluator';
import { THROTTLE_MAX_PAGES } from '../contracts';
import { getDomainProfile } from '../profiles';
import { MIN_PAIR_BUDGET_MS, runThrottleLoop, type ThrottleSampled } from '../throttleLoop';

const sample = (over: Partial<LoadSample> = {}): LoadSample => ({
  loadMs: 500,
  probe: { textLength: 1000, interactiveCount: 10, errorUiCount: 0, busyCount: 0 },
  cls: 0,
  ...over,
});
const ok = (over: Partial<LoadSample> = {}): ThrottleSampled => ({ sample: sample(over) });
const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ pageId: `page-${i + 1}`, navigateUrl: `http://x/p${i + 1}` }));

const base = () => ({
  profiles: ['slow_4g' as const],
  domainProfile: getDomainProfile('generic'),
  deadlineAt: Date.now() + 60_000,
  isCancelled: () => false,
  onProgress: vi.fn(),
});

describe('runThrottleLoop', () => {
  it('loads each page normally then on the profile, and files the verdict under the page', async () => {
    const calls: Array<[string, string | null]> = [];
    const result = await runThrottleLoop({
      ...base(),
      candidates: pages(2),
      loadOnce: async (c, profile) => {
        calls.push([c.pageId, profile]);
        return profile ? ok({ loadMs: 12_000 }) : ok();
      },
    });
    expect(calls).toEqual([
      ['page-1', null],
      ['page-1', 'slow_4g'],
      ['page-2', null],
      ['page-2', 'slow_4g'],
    ]);
    expect(result.pages).toBe(2);
    expect(result.outcomesByPage.get('page-1')![0]).toMatchObject({ status: 'FAIL', ruleId: 'slow-load' });
    expect(result.outcomesByPage.get('page-2')![0]).toMatchObject({ status: 'FAIL', ruleId: 'slow-load' });
    expect(result.runCoverage).toEqual([]);
  });

  it('passes a page that is only a little slower', async () => {
    const result = await runThrottleLoop({
      ...base(),
      candidates: pages(1),
      loadOnce: async (_c, profile) => (profile ? ok({ loadMs: 2000 }) : ok()),
    });
    expect(result.outcomesByPage.get('page-1')![0]).toMatchObject({ status: 'PASS', ruleId: 'slow-ok' });
  });

  it('reports a coverage gap when the throttled load could not be inspected', async () => {
    const result = await runThrottleLoop({
      ...base(),
      candidates: pages(1),
      loadOnce: async (_c, profile) => (profile ? null : ok()),
    });
    expect(result.outcomesByPage.get('page-1')).toEqual([]);
    expect(result.coverageByPage.get('page-1')![0]).toMatchObject({ code: 'throttling_skipped', pageId: 'page-1' });
  });

  it('files a slow-load finding when the slow load timed out, instead of a coverage gap', async () => {
    const result = await runThrottleLoop({
      ...base(),
      candidates: pages(1),
      loadOnce: async (_c, profile) =>
        profile ? { timedOutAfterMs: 15_000, slowest: { url: 'http://x/big.js', unfinished: true } } : ok(),
    });
    expect(result.outcomesByPage.get('page-1')![0]).toMatchObject({ status: 'FAIL', ruleId: 'slow-load' });
    expect(result.coverageByPage.get('page-1')).toBeUndefined();
  });

  it('does not accept a timeout as the normal load', async () => {
    const loadOnce = vi.fn(async () => ({ timedOutAfterMs: 5000 }));
    const result = await runThrottleLoop({ ...base(), candidates: pages(1), loadOnce });
    expect(loadOnce).toHaveBeenCalledTimes(1);
    expect(result.coverageByPage.get('page-1')![0]).toMatchObject({ code: 'throttling_skipped' });
  });

  it('does not try the slow load when the normal load failed', async () => {
    const loadOnce = vi.fn(async () => null);
    const result = await runThrottleLoop({ ...base(), candidates: pages(1), loadOnce });
    expect(loadOnce).toHaveBeenCalledTimes(1);
    expect(result.coverageByPage.get('page-1')![0]).toMatchObject({ code: 'throttling_skipped' });
  });

  it('caps the number of pages', async () => {
    const loadOnce = vi.fn(async () => ok());
    const result = await runThrottleLoop({ ...base(), candidates: pages(THROTTLE_MAX_PAGES + 3), loadOnce });
    expect(result.pages).toBe(THROTTLE_MAX_PAGES);
    expect(loadOnce).toHaveBeenCalledTimes(THROTTLE_MAX_PAGES * 2);
  });

  it('stops and says so when the time budget is nearly used up', async () => {
    const loadOnce = vi.fn(async () => ok());
    const result = await runThrottleLoop({
      ...base(),
      deadlineAt: Date.now() + MIN_PAIR_BUDGET_MS - 1,
      candidates: pages(2),
      loadOnce,
    });
    expect(loadOnce).not.toHaveBeenCalled();
    expect(result.runCoverage[0]).toMatchObject({ code: 'throttling_skipped' });
    expect(result.runCoverage[0]!.message).toContain('time budget');
  });

  it('stops when cancelled', async () => {
    const loadOnce = vi.fn(async () => ok());
    const result = await runThrottleLoop({ ...base(), isCancelled: () => true, candidates: pages(2), loadOnce });
    expect(loadOnce).not.toHaveBeenCalled();
    expect(result.pages).toBe(0);
    expect(result.runCoverage).toEqual([]);
  });
});
