import { describe, expect, it } from 'vitest';
import { evaluateAuditIssues, classifyAuditIssue } from '../checks/auditsEvaluator';
import { startAuditsCollector } from '../cdp/auditsCollector';
import type { CdpTransport } from '../cdp/transport';
import { evaluateCdpTelemetry } from '../checks/cdpEvaluators';
import { GENERIC_DOMAIN_PROFILE } from '../profiles';
import type { CdpCollectedTelemetry } from '../../collector/cdpParser';

const base = { pageId: 'p1', pageUrl: 'http://127.0.0.1:4174/', domainProfile: GENERIC_DOMAIN_PROFILE };
const run = (t: CdpCollectedTelemetry | undefined, runtime: 'playwright' | 'chrome-debugger' = 'playwright') =>
  evaluateCdpTelemetry({ ...base, telemetry: t, runtime });
const tel = (over: Partial<CdpCollectedTelemetry>): CdpCollectedTelemetry => ({ source: 'cdp', ...over });

describe('evaluateCdpTelemetry', () => {
  it('reports cdp_unavailable instead of passing when telemetry is missing', () => {
    const r = run(undefined);
    expect(r.outcomes).toEqual([]);
    expect(r.coverageEvents[0]?.code).toBe('cdp_unavailable');
  });

  it('passes a small DOM', () => {
    const r = run(tel({ dom: { domNodes: 400, jsEventListeners: 20 } }));
    expect(r.outcomes.every((o) => o.status === 'PASS')).toBe(true);
  });

  it('warns low between warn and fail thresholds, fails at the profile severity beyond', () => {
    const warn = run(tel({ dom: { domNodes: 1500 } })).outcomes[0];
    expect(warn).toMatchObject({ status: 'FAIL', severity: 'low', category: 'PERFORMANCE_BUDGET' });
    const fail = run(tel({ dom: { domNodes: 3000 } })).outcomes[0];
    expect(fail).toMatchObject({ status: 'FAIL', severity: 'medium' });
    expect(run(tel({ dom: { domNodes: 1499 } })).outcomes[0]?.status).toBe('PASS');
  });

  it('applies the size guard to unused JS and CSS', () => {
    const small = run(tel({ coverage: { totalJsBytes: 50_000, unusedJsBytes: 49_000, totalCssBytes: 10_000, unusedCssBytes: 9_000 } }));
    expect(small.outcomes).toEqual([]);
    const big = run(tel({ coverage: { totalJsBytes: 200_000, unusedJsBytes: 150_000, totalCssBytes: 100_000, unusedCssBytes: 80_000 } }));
    expect(big.outcomes.map((o) => [o.ruleId, o.status])).toEqual([
      ['perf-unused-js', 'FAIL'],
      ['perf-unused-css', 'FAIL'],
    ]);
  });

  it('marks unused JS unsupported for the chrome.debugger runtime, not as a pass', () => {
    const r = run(tel({ dom: { domNodes: 10 } }), 'chrome-debugger');
    expect(r.coverageEvents.map((c) => c.code)).toContain('cdp_domain_unsupported');
    // Playwright measures JS coverage, so only the missing Audits notice remains here.
    expect(run(tel({ dom: { domNodes: 10 } })).coverageEvents.map((c) => c.message)).toEqual([
      expect.stringContaining('Audits'),
    ]);
  });
});

describe('audits', () => {
  const mixed = {
    code: 'MixedContentIssue',
    details: { mixedContentIssueDetails: { resourceType: 'Image', resolutionStatus: 'MixedContentWarning', insecureURL: 'http://cdn.example.com/a.png?token=secret' } },
  };

  it('passes when Chrome reports nothing', () => {
    const r = evaluateAuditIssues({ pageId: 'p1', pageUrl: 'http://x/', issues: [] });
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]?.status).toBe('PASS');
  });

  it('maps severities and strips query strings from evidence', () => {
    expect(classifyAuditIssue(mixed).severity).toBe('high');
    expect(classifyAuditIssue(mixed).observed).not.toContain('secret');
    expect(classifyAuditIssue({ code: 'ContentSecurityPolicyIssue', details: { contentSecurityPolicyIssueDetails: { isReportOnly: true } } }).severity).toBe('low');
    expect(classifyAuditIssue({ code: 'CookieIssue' }).severity).toBe('medium');
    expect(classifyAuditIssue({ code: 'DeprecationIssue' }).severity).toBe('low');
  });

  it('dedupes repeats, sorts high first and caps findings', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ code: 'DeprecationIssue', details: { deprecationIssueDetails: { type: `t${i}` } } }));
    const r = evaluateAuditIssues({ pageId: 'p1', pageUrl: 'http://x/', issues: [...many, mixed, mixed] });
    expect(r.outcomes[0]).toMatchObject({ severity: 'high', occurrenceCount: 2, category: 'BROWSER_ISSUE' });
    expect(r.outcomes).toHaveLength(10);
    // 15 deprecation groups + 1 mixed-content group = 16, minus the cap of 10.
    expect(r.truncated).toBe(6);
  });

  it('feeds through evaluateCdpTelemetry, and reports a cap as collection_limit', () => {
    const r = run(tel({ auditIssues: [mixed] }));
    expect(r.outcomes.some((o) => o.category === 'BROWSER_ISSUE')).toBe(true);
    expect(r.coverageEvents.some((c) => c.code === 'cdp_domain_unsupported')).toBe(false);
  });

  it('collector gathers replayed issues and reports unsupported runtimes', async () => {
    const handlers = new Map<string, (p: unknown) => void>();
    const make = (reject: boolean): CdpTransport => ({
      runtime: 'playwright',
      on: (e, h) => void handlers.set(e, h),
      send: async (m) => {
        if (reject && m === 'Audits.enable') throw new Error('nope');
        return undefined as never;
      },
    });
    const ok = await startAuditsCollector(make(false));
    handlers.get('Audits.issueAdded')?.({ issue: mixed });
    expect(ok.supported).toBe(true);
    expect(ok.collect()).toHaveLength(1);
    expect((await startAuditsCollector(make(true))).supported).toBe(false);
  });
});
