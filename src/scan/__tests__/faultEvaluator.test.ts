import { describe, expect, it } from 'vitest';
import { evaluateFaultRun, type FaultRun } from '../checks/faultEvaluator';
import { FAULT_KINDS, RESILIENCE_EXTRA_DEADLINE_MS, DEEP_DEFAULT_DEADLINE_MS, clampScanBudgets, type ScanRequest } from '../contracts';
import { parseFaults } from '../../../server/scan/cli';
import { validateScanRequest } from '../validate';

const probe = (over: Partial<FaultRun['baseline']> = {}) => ({ textLength: 1000, interactiveCount: 10, errorUiCount: 0, busyCount: 0, ...over });
const run = (over: Partial<FaultRun> = {}): FaultRun => ({
  kind: 'http_500', endpoint: 'GET /api/products', baseline: probe(), faulted: probe(), newExceptions: [], faultedRequests: 1, ...over,
});
const evalRun = (r: FaultRun) => evaluateFaultRun({ pageId: 'p1', pageUrl: 'http://x/shop', run: r, failSeverity: 'medium' });

describe('evaluateFaultRun', () => {
  it('passes a page that keeps its content and throws nothing, even without an error message', () => {
    const r = evalRun(run());
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]).toMatchObject({ status: 'PASS', ruleId: 'fault-handled', target: 'GET /api/products' });
    expect(r.outcomes[0]?.evidence.observed).toContain('the page stayed usable');
  });

  it('passes and says so when an error message appeared', () => {
    const r = evalRun(run({ faulted: probe({ textLength: 300, errorUiCount: 1 }) }));
    expect(r.outcomes[0]).toMatchObject({ status: 'PASS' });
    expect(r.outcomes[0]?.evidence.observed).toContain('showed an error message');
  });

  it('fails on a new uncaught exception at the profile severity and names where it came from', () => {
    const r = evalRun(run({ newExceptions: [{ errorClass: 'TypeError', where: 'at /assets/app.js:12:5' }] }));
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'fault-exception', category: 'FAULT_HANDLING', severity: 'medium' });
    expect(r.outcomes[0]?.evidence.observed).toBe('When GET /api/products returns HTTP 500: possible problem, uncaught TypeError at /assets/app.js:12:5');
  });

  it('caps exceptions per run', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ errorClass: 'Error', where: `at /a.js:${i + 1}:1` }));
    expect(evalRun(run({ newExceptions: many })).outcomes).toHaveLength(3);
  });

  it('grades content loss: none below half, medium from half, high from ninety percent', () => {
    expect(evalRun(run({ faulted: probe({ textLength: 600 }) })).outcomes[0]?.status).toBe('PASS');
    const medium = evalRun(run({ faulted: probe({ textLength: 400 }) })).outcomes[0];
    expect(medium).toMatchObject({ status: 'FAIL', ruleId: 'fault-content-loss', severity: 'medium' });
    expect(medium?.evidence.observed).toContain('60% of the visible content disappeared');
    expect(evalRun(run({ faulted: probe({ textLength: 50 }) })).outcomes[0]).toMatchObject({ severity: 'high' });
  });

  it('does not call content loss when an error message explains it', () => {
    const r = evalRun(run({ faulted: probe({ textLength: 10, errorUiCount: 2 }) }));
    expect(r.outcomes.map((o) => [o.ruleId, o.status])).toEqual([['fault-handled', 'PASS']]);
  });

  it('skips the content comparison when the baseline page has too little text', () => {
    const r = evalRun(run({ baseline: probe({ textLength: 120 }), faulted: probe({ textLength: 0 }) }));
    expect(r.outcomes[0]?.status).toBe('PASS');
  });

  it('can fail both ways at once', () => {
    const r = evalRun(run({ faulted: probe({ textLength: 0 }), newExceptions: [{ errorClass: 'Error' }] }));
    expect(r.outcomes.map((o) => o.ruleId).sort()).toEqual(['fault-content-loss', 'fault-exception']);
  });

  it('describes a network error fault, and reports coverage instead of a verdict when the page was not inspected', () => {
    expect(evalRun(run({ kind: 'network_error' })).outcomes[0]?.evidence.observed).toContain('fails with a network error');
    const r = evalRun(run({ faulted: null }));
    expect(r.outcomes).toEqual([]);
    expect(r.coverageEvents[0]).toMatchObject({ code: 'resilience_skipped' });
  });

  it('reports coverage, not a pass, when the page never made the request that was set to fail', () => {
    const r = evalRun(run({ faultedRequests: 0 }));
    expect(r.outcomes).toEqual([]);
    expect(r.coverageEvents).toEqual([
      expect.objectContaining({ code: 'resilience_skipped', message: expect.stringContaining('never requested GET /api/products') }),
    ]);
  });

  it('does not blame an exception on a fault that never fired', () => {
    const r = evalRun(run({ faultedRequests: 0, faulted: probe({ textLength: 0 }), newExceptions: [{ errorClass: 'TypeError' }] }));
    expect(r.outcomes).toEqual([]);
  });
});

describe('resilience request handling', () => {
  const req = (resilience: unknown) =>
    validateScanRequest({ requestId: 'r', mode: 'deep', targetUrl: 'http://x/', domainProfileId: 'generic', resilience });

  it('keeps only known fault kinds, once each, and treats nothing usable as off', () => {
    expect(FAULT_KINDS).toEqual(['http_500', 'network_error', 'empty_body']);
    expect(req({ faults: ['network_error', 'http_500', 'http_500', 'bogus'] })?.resilience).toEqual({ faults: ['http_500', 'network_error'] });
    expect(req({ faults: ['bogus'] })?.resilience).toBeUndefined();
    expect(req({ faults: [] })?.resilience).toBeUndefined();
    expect(req({ faults: 'http_500' })?.resilience).toBeUndefined();
    expect(req(undefined)?.resilience).toBeUndefined();
  });

  it('gives a Deep scan extra time only when resilience testing is on', () => {
    const deep: ScanRequest = { requestId: 'r', mode: 'deep', targetUrl: 'http://x/', domainProfileId: 'generic' };
    expect(clampScanBudgets(deep).deadlineMs).toBe(DEEP_DEFAULT_DEADLINE_MS);
    expect(clampScanBudgets({ ...deep, resilience: { faults: ['http_500'] } }).deadlineMs).toBe(DEEP_DEFAULT_DEADLINE_MS + RESILIENCE_EXTRA_DEADLINE_MS);
    expect(clampScanBudgets({ ...deep, resilience: { faults: [] } }).deadlineMs).toBe(DEEP_DEFAULT_DEADLINE_MS);
  });
});

describe('empty response', () => {
  const fail = (over: Partial<FaultRun> = {}) => evaluateFaultRun({ pageId: 'p1', pageUrl: 'http://x/', failSeverity: 'medium', run: run({ kind: 'empty_body', ...over }) });

  it('names the empty response and fails on an exception it caused', () => {
    const r = fail({ newExceptions: [{ errorClass: 'SyntaxError', where: 'at /assets/app.js:3:9' }] });
    expect(r.outcomes[0]).toMatchObject({ status: 'FAIL', ruleId: 'fault-exception' });
    expect(r.outcomes[0]!.evidence.observed).toBe('When GET /api/products returns an empty response: possible problem, uncaught SyntaxError at /assets/app.js:3:9');
  });

  it('passes a page that shows an error message', () => {
    const r = fail({ faulted: probe({ errorUiCount: 1 }) });
    expect(r.outcomes[0]).toMatchObject({ status: 'PASS', ruleId: 'fault-handled' });
    expect(r.outcomes[0]!.evidence.observed).toContain('returns an empty response');
  });
});

describe('--faults parsing', () => {
  it('maps names, accepts all, dedupes and reports unknown names', () => {
    expect(parseFaults('http_500').faults).toEqual(['http_500']);
    expect(parseFaults('network_error, http_500,http_500').faults).toEqual(['http_500', 'network_error']);
    expect(parseFaults('all').faults).toEqual(['http_500', 'network_error', 'empty_body']);
    expect(parseFaults('http_500,slow')).toEqual({ faults: ['http_500'], unknown: ['slow'] });
    expect(parseFaults(undefined)).toEqual({ faults: [], unknown: [] });
    expect(parseFaults(true)).toEqual({ faults: [], unknown: [] });
  });
});
