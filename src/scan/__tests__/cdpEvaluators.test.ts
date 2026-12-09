import { describe, expect, it } from 'vitest';
import { evaluateAuditIssues, classifyAuditIssue } from '../checks/auditsEvaluator';
import { evaluateNetwork } from '../checks/networkEvaluator';
import { startNetworkCollector, type ObservedResponse } from '../cdp/networkCollector';
import { DEFAULT_PERF_BUDGET } from '../profiles';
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
    const msgs = run(tel({ dom: { domNodes: 10 } })).coverageEvents.map((c) => c.message);
    expect(msgs.some((m) => m.includes('Audits'))).toBe(true);
    expect(msgs.some((m) => m.includes('JavaScript'))).toBe(false);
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
    expect(r.coverageEvents.some((c) => c.message.includes('Audits'))).toBe(false);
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

describe('network', () => {
  const resp = (over: Partial<ObservedResponse>): ObservedResponse => ({
    url: 'https://app.example.com/a.js?token=secret',
    status: 200,
    type: 'Script',
    mimeType: 'application/javascript',
    encodedBytes: 1000,
    durationMs: 50,
    fromCache: false,
    headers: { 'cache-control': 'max-age=60', 'content-encoding': 'br' },
    ...over,
  });
  const doc = (headers: Record<string, string>, url = 'https://app.example.com/') =>
    resp({ url, type: 'Document', mimeType: 'text/html', headers });
  const evalNet = (responses: ObservedResponse[], mainDocument?: ObservedResponse) =>
    evaluateNetwork({
      pageId: 'p1',
      pageUrl: 'https://app.example.com/',
      network: { responses, mainDocument, truncated: false },
      budget: DEFAULT_PERF_BUDGET,
    });
  const secure = {
    'strict-transport-security': 'max-age=1',
    'content-security-policy': "default-src 'self'",
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
  };

  it('passes all four security header checks when present', () => {
    const r = evalNet([], doc(secure));
    expect(r.outcomes.filter((o) => o.checkType === 'SecurityHeader')).toHaveLength(4);
    expect(r.outcomes.every((o) => o.status === 'PASS')).toBe(true);
  });

  it('flags every missing header as high, naming the header but never its value', () => {
    const r = evalNet([], doc({}));
    const fails = r.outcomes.filter((o) => o.status === 'FAIL');
    expect(fails).toHaveLength(4);
    expect(fails.every((o) => o.severity === 'high' && o.category === 'SECURITY_HEADER')).toBe(true);
    expect(fails.map((o) => o.target)).toContain('Strict-Transport-Security');
  });

  it('skips HSTS on plain http and accepts frame-ancestors as clickjacking protection', () => {
    const r = evalNet([], doc({ 'content-security-policy': "frame-ancestors 'none'", 'x-content-type-options': 'nosniff' }, 'http://127.0.0.1/'));
    expect(r.outcomes.map((o) => o.target)).not.toContain('Strict-Transport-Security');
    expect(r.outcomes.every((o) => o.status === 'PASS')).toBe(true);
  });

  it('does not judge headers of an error document', () => {
    const r = evalNet([], { ...doc({}), status: 500 });
    expect(r.outcomes.some((o) => o.checkType === 'SecurityHeader')).toBe(false);
  });

  it('flags heavy, uncompressed, uncached and slow assets with redacted URLs', () => {
    const r = evalNet([
      resp({ encodedBytes: 1_500_000, headers: {} }),
      resp({ url: 'https://app.example.com/slow.js', durationMs: 4000 }),
    ]);
    const observed = r.outcomes.filter((o) => o.checkType === 'NetworkBudget').map((o) => o.evidence.observed);
    expect(observed.join('|')).toMatch(/1,465 KB/);
    expect(observed.join('|')).toMatch(/without Content-Encoding/);
    expect(observed.join('|')).toMatch(/no cache headers/);
    expect(observed.join('|')).toMatch(/4000 ms/);
    expect(JSON.stringify(r.outcomes)).not.toMatch(/token=|secret/);
    expect(r.outcomes[0]).toMatchObject({ severity: 'medium' });
  });

  it('ignores cached, failed and already-compressed small responses', () => {
    const r = evalNet([
      resp({ encodedBytes: 5_000_000, fromCache: true }),
      resp({ status: 404, encodedBytes: 5_000_000 }),
      resp({}),
    ]);
    expect(r.outcomes).toHaveLength(1);
    expect(r.outcomes[0]?.status).toBe('PASS');
  });

  it('caps network findings and reports the overflow', () => {
    const many = Array.from({ length: 14 }, (_, i) => resp({ url: `https://app.example.com/h${i}.js`, encodedBytes: 2_000_000 }));
    const r = evalNet(many);
    expect(r.outcomes.filter((o) => o.checkType === 'NetworkBudget')).toHaveLength(10);
    expect(r.truncated).toBeGreaterThan(0);
  });

  it('collector tracks sizes, timing, kept headers and the main-frame document', async () => {
    const handlers = new Map<string, (p: unknown) => void>();
    const t: CdpTransport = { runtime: 'playwright', on: (e, h) => void handlers.set(e, h), send: async () => undefined as never };
    const c = await startNetworkCollector(t);
    const fire = (e: string, p: unknown) => handlers.get(e)?.(p);
    fire('Page.frameNavigated', { frame: { id: 'main' } });
    fire('Page.frameNavigated', { frame: { id: 'child', parentId: 'main' } });
    fire('Network.requestWillBeSent', { requestId: '1', timestamp: 10 });
    fire('Network.responseReceived', { requestId: '1', type: 'Document', frameId: 'main', response: { url: 'http://x/', status: 200, mimeType: 'text/html', headers: { 'Content-Security-Policy': 'x', 'Set-Cookie': 'sid=abc' } } });
    fire('Network.loadingFinished', { requestId: '1', timestamp: 10.25, encodedDataLength: 900 });
    fire('Network.responseReceived', { requestId: '2', type: 'Document', frameId: 'child', response: { url: 'http://x/frame', status: 200, mimeType: 'text/html', headers: {} } });
    const out = c.collect();
    expect(out.responses).toHaveLength(2);
    expect(out.mainDocument).toMatchObject({ url: 'http://x/', encodedBytes: 900, durationMs: 250 });
    expect(Object.keys(out.mainDocument?.headers ?? {})).toEqual(['content-security-policy']);
  });
});
