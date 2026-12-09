import { describe, expect, it, vi } from 'vitest';
import { evaluateOfflineRun, type OfflineRun } from '../checks/offlineEvaluator';
import { getDomainProfile } from '../profiles';
import { MIN_OFFLINE_BUDGET_MS, runOfflineLoop } from '../offlineLoop';
import { OFFLINE_MAX_PAGES, OFFLINE_EXTRA_DEADLINE_MS, DEEP_DEFAULT_DEADLINE_MS, clampScanBudgets, type ScanRequest } from '../contracts';
import { validateScanRequest } from '../validate';

const probe = (over: Partial<OfflineRun['before']> = {}) => ({ textLength: 1000, interactiveCount: 10, errorUiCount: 0, busyCount: 0, ...over });
const run = (over: Partial<OfflineRun> = {}): OfflineRun => ({ before: probe(), after: probe(), newExceptions: [], ...over });
const evaluate = (r: OfflineRun) =>
  evaluateOfflineRun({ pageId: 'p1', pageUrl: 'http://127.0.0.1:1/page?token=abc', run: r, failSeverity: 'medium' });

describe('evaluateOfflineRun', () => {
  it('passes a page that stays usable, even if it says nothing', () => {
    const r = evaluate(run());
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]).toMatchObject({ status: 'PASS', ruleId: 'offline-handled', checkType: 'ConnectionLoss' });
    expect(r.outcomes[0]!.evidence.observed).toContain('stayed usable');
    expect(r.outcomes[0]!.severity).toBeUndefined();
  });

  it('passes and says so when the page showed an offline or error message', () => {
    const r = evaluate(run({ after: probe({ errorUiCount: 1 }) }));
    expect(r.outcomes[0]).toMatchObject({ status: 'PASS', ruleId: 'offline-handled' });
    expect(r.outcomes[0]!.evidence.observed).toContain('offline or error message');
  });

  it('fails on a new uncaught exception at the profile severity and names where it came from', () => {
    const r = evaluate(run({ newExceptions: [{ errorClass: 'TypeError', where: 'at /assets/app.js:12:5' }] }));
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'offline-exception', category: 'OFFLINE_HANDLING', severity: 'medium' });
    const observed = r.outcomes[0]!.evidence.observed ?? '';
    expect(observed).toBe('When the connection is lost: possible problem, uncaught TypeError at /assets/app.js:12:5');
    expect(observed.length).toBeLessThanOrEqual(140);
  });

  it('caps the exceptions it reports and gives each its own id', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ errorClass: 'Error', where: `at /a.js:${i + 1}:1` }));
    const r = evaluate(run({ newExceptions: many }));
    expect(r.outcomes).toHaveLength(3);
    expect(new Set(r.outcomes.map((o) => o.id)).size).toBe(3);
  });

  it('fails on content loss without any message, high when almost everything is gone', () => {
    const half = evaluate(run({ after: probe({ textLength: 400 }) }));
    expect(half.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'offline-content-loss', severity: 'medium' });
    expect(half.outcomes[0]!.evidence.observed).toContain('60%');
    expect(evaluate(run({ after: probe({ textLength: 20 }) })).outcomes[0]).toMatchObject({ severity: 'high' });
  });

  it('does not call it content loss when a message appeared, or the baseline was tiny', () => {
    expect(evaluate(run({ after: probe({ textLength: 100, errorUiCount: 1 }) })).outcomes[0]!.ruleId).toBe('offline-handled');
    expect(evaluate(run({ before: probe({ textLength: 100 }), after: probe({ textLength: 0 }) })).outcomes[0]!.ruleId).toBe('offline-handled');
  });

  it('reports a coverage gap, not a result, when the page could not be inspected afterwards', () => {
    const r = evaluate(run({ after: null }));
    expect(r.outcomes).toEqual([]);
    expect(r.coverageEvents[0]).toMatchObject({ code: 'offline_skipped', pageId: 'p1' });
    expect(r.coverageEvents[0]!.target).not.toContain('token');
  });
});

describe('runOfflineLoop', () => {
  const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ pageId: `page-${i + 1}`, navigateUrl: `http://x/p${i + 1}` }));
  const base = () => ({ domainProfile: getDomainProfile('generic'), deadlineAt: Date.now() + 60_000, isCancelled: () => false, onProgress: vi.fn() });

  it('files each verdict under its page and caps the page count', async () => {
    const checkOnce = vi.fn(async () => run({ newExceptions: [{ errorClass: 'Error' }] }));
    const result = await runOfflineLoop({ ...base(), candidates: pages(OFFLINE_MAX_PAGES + 2), checkOnce });
    expect(result.pages).toBe(OFFLINE_MAX_PAGES);
    expect(checkOnce).toHaveBeenCalledTimes(OFFLINE_MAX_PAGES);
    expect(result.outcomesByPage.get('page-1')![0]).toMatchObject({ status: 'FAIL', ruleId: 'offline-exception' });
  });

  it('reports a coverage gap when the page could not be loaded', async () => {
    const result = await runOfflineLoop({ ...base(), candidates: pages(1), checkOnce: async () => null });
    expect(result.outcomesByPage.get('page-1')).toEqual([]);
    expect(result.coverageByPage.get('page-1')![0]).toMatchObject({ code: 'offline_skipped' });
  });

  it('stops and says so when the time budget is nearly used up, and when cancelled', async () => {
    const checkOnce = vi.fn(async () => run());
    const tight = await runOfflineLoop({ ...base(), deadlineAt: Date.now() + MIN_OFFLINE_BUDGET_MS - 1, candidates: pages(2), checkOnce });
    expect(checkOnce).not.toHaveBeenCalled();
    expect(tight.runCoverage[0]!.message).toContain('time budget');
    const cancelled = await runOfflineLoop({ ...base(), isCancelled: () => true, candidates: pages(2), checkOnce });
    expect(cancelled.pages).toBe(0);
    expect(cancelled.runCoverage).toEqual([]);
  });
});

describe('connection-loss request handling', () => {
  const req = (checkOffline: unknown) =>
    validateScanRequest({ requestId: 'r', mode: 'deep', targetUrl: 'http://x/', domainProfileId: 'generic', checkOffline });

  it('turns on only for a literal true', () => {
    expect(req(true)?.checkOffline).toBe(true);
    expect(req('true')?.checkOffline).toBe(false);
    expect(req(1)?.checkOffline).toBe(false);
    expect(req(undefined)?.checkOffline).toBe(false);
  });

  it('gives a Deep scan extra time only when it is on', () => {
    const deep: ScanRequest = { requestId: 'r', mode: 'deep', targetUrl: 'http://x/', domainProfileId: 'generic' };
    expect(clampScanBudgets(deep).deadlineMs).toBe(DEEP_DEFAULT_DEADLINE_MS);
    expect(clampScanBudgets({ ...deep, checkOffline: true }).deadlineMs).toBe(DEEP_DEFAULT_DEADLINE_MS + OFFLINE_EXTRA_DEADLINE_MS);
    expect(clampScanBudgets({ ...deep, checkOffline: false }).deadlineMs).toBe(DEEP_DEFAULT_DEADLINE_MS);
  });
});
