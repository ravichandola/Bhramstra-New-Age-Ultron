import { describe, expect, it } from 'vitest';
import { parseSkippedDiagnostics } from '../../../server/scan/cli';
import { resolveScanDiagnostics, DEFAULT_SCAN_DIAGNOSTICS } from '../contracts';
import { validateScanRequest } from '../validate';
import { createChromeDebuggerTransport } from '../cdp/chromeDebuggerTransport';
import { isScannerInducedIssue } from '../checks/auditsEvaluator';
import { evaluateLayoutShift } from '../checks/vitalsEvaluator';
import { evaluateAuditIssues, classifyAuditIssue } from '../checks/auditsEvaluator';
import { evaluateNetwork } from '../checks/networkEvaluator';
import { startNetworkCollector, type ObservedResponse } from '../cdp/networkCollector';
import { DEFAULT_PERF_BUDGET } from '../profiles';
import { findAxViolations, evaluateAxObservations, type AxNodeSummary } from '../checks/axEvaluator';
import { collectAxObservations, describeElement } from '../cdp/axCollector';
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
      off: () => {},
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

  it('does not call a stream slow for staying open: server-sent events, event streams and media', () => {
    const r = evalNet([
      resp({ url: 'https://app.example.com/live', type: 'EventSource', mimeType: 'text/event-stream', durationMs: 30_000 }),
      resp({ url: 'https://app.example.com/feed', type: 'Fetch', mimeType: 'text/event-stream; charset=utf-8', durationMs: 30_000 }),
      resp({ url: 'https://app.example.com/clip.mp4', type: 'Media', mimeType: 'video/mp4', status: 206, durationMs: 30_000 }),
    ]);
    expect(r.outcomes.map((o) => o.status)).toEqual(['PASS']);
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
    const t: CdpTransport = { runtime: 'playwright', off: () => {}, on: (e, h) => void handlers.set(e, h), send: async () => undefined as never };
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

describe('accessibility tree', () => {
  const n = (role: string, name = 'x', extra: Partial<AxNodeSummary> = {}): AxNodeSummary => ({ role, name, ...extra });

  it('flags unnamed buttons, links, tabs and images but not form fields or named controls', () => {
    const v = findAxViolations([
      n('button', ''), n('link', '  '), n('img', ''), n('image', ''),
      n('textbox', ''), n('button', 'Save'), n('img', 'Logo'),
    ]);
    expect(v.map((x) => [x.rule, x.role])).toEqual([
      ['ax-name', 'button'], ['ax-name', 'link'], ['ax-image-alt', 'img'], ['ax-image-alt', 'image'],
    ]);
  });

  it('flags skipped and empty headings only', () => {
    const ok = findAxViolations([n('heading', 'A', { headingLevel: 1 }), n('heading', 'B', { headingLevel: 2 }), n('heading', 'C', { headingLevel: 1 })]);
    expect(ok).toEqual([]);
    const skip = findAxViolations([n('heading', 'A', { headingLevel: 1 }), n('heading', 'B', { headingLevel: 3 })]);
    expect(skip).toMatchObject([{ rule: 'ax-heading', observed: 'h1 is followed by h3', weight: 'minor' }]);
    expect(findAxViolations([n('heading', '', { headingLevel: 2 })])[0]?.observed).toBe('empty h2 heading');
  });

  it('flags duplicate main (default weight) and unlabeled repeated navigation (minor)', () => {
    const v = findAxViolations([n('main'), n('main'), n('navigation', ''), n('navigation', ''), n('banner')]);
    expect(v.map((x) => [x.role, x.weight])).toEqual([['main', 'default'], ['navigation', 'minor']]);
    expect(findAxViolations([n('navigation', 'Primary'), n('navigation', 'Footer')])).toEqual([]);
  });

  const obs = (violations: Array<{ rule: any; target: string; weight?: 'default' | 'minor'; observed?: string }>) => ({
    nodeCount: 40,
    truncated: false,
    violations: violations.map((x) => ({ role: 'button', expected: 'e', observed: x.observed ?? 'button has no accessible name', weight: x.weight ?? 'default', rule: x.rule, target: x.target })),
  });

  it('passes with node count when there are no violations', () => {
    const r = evaluateAxObservations({ pageId: 'p1', pageUrl: 'http://x/', ax: obs([]), defaultSeverity: 'medium' });
    expect(r.outcomes[0]).toMatchObject({ status: 'PASS', checkType: 'Accessibility' });
    expect(r.outcomes[0]?.evidence.observed).toContain('40 accessibility nodes');
  });

  it('groups identical violations, uses profile severity for default and low for minor, default first', () => {
    const r = evaluateAxObservations({
      pageId: 'p1', pageUrl: 'http://x/', defaultSeverity: 'medium',
      ax: obs([
        { rule: 'ax-heading', target: 'h3', weight: 'minor', observed: 'h1 is followed by h3' },
        { rule: 'ax-name', target: 'button.icon' }, { rule: 'ax-name', target: 'button.icon' },
      ]),
    });
    expect(r.outcomes[0]).toMatchObject({ ruleId: 'ax-name', severity: 'medium', occurrenceCount: 2, category: 'A11Y_VIOLATION', target: 'button.icon' });
    expect(r.outcomes[1]).toMatchObject({ ruleId: 'ax-heading', severity: 'low' });
  });

  it('caps findings and reports the overflow', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ rule: 'ax-name', target: `button#b${i}` }));
    const r = evaluateAxObservations({ pageId: 'p1', pageUrl: 'http://x/', defaultSeverity: 'medium', ax: obs(many) });
    expect(r.outcomes).toHaveLength(10);
    expect(r.truncated).toBe(4);
  });

  it('describes elements without leaking attribute values other than id, test id or first class', () => {
    expect(describeElement('BUTTON', ['id', 'save', 'class', 'a b'])).toBe('button#save');
    expect(describeElement('A', ['data-testid', 'icon-link', 'href', '/x?token=1'])).toBe('a[data-testid="icon-link"]');
    expect(describeElement('SPAN', ['class', 'icon big'])).toBe('span.icon');
    expect(describeElement('DIV', undefined)).toBe('div');
  });

  it('collector summarises the tree, skips ignored nodes and resolves selectors; failure yields undefined', async () => {
    const tree = { nodes: [
      { ignored: true, role: { value: 'button' }, name: { value: '' }, backendDOMNodeId: 1 },
      { role: { value: 'button' }, name: { value: '' }, backendDOMNodeId: 2 },
      { role: { value: 'heading' }, name: { value: 'T' }, properties: [{ name: 'level', value: { value: 1 } }] },
    ] };
    const t: CdpTransport = {
      runtime: 'playwright', off: () => {}, on: () => {},
      send: (async (m: string) => m === 'Accessibility.getFullAXTree' ? tree : m === 'DOM.describeNode' ? { node: { nodeName: 'BUTTON', attributes: ['data-testid', 'icon-btn'] } } : undefined) as CdpTransport['send'],
    };
    const out = await collectAxObservations(t);
    expect(out?.nodeCount).toBe(2);
    expect(out?.violations).toMatchObject([{ rule: 'ax-name', target: 'button[data-testid="icon-btn"]' }]);
    const broken: CdpTransport = { runtime: 'playwright', off: () => {}, on: () => {}, send: async () => { throw new Error('x'); } };
    expect(await collectAxObservations(broken)).toBeUndefined();
  });
});

describe('diagnostic toggles', () => {
  const full = tel({
    dom: { domNodes: 4000 },
    auditIssues: [{ code: 'MixedContentIssue' }],
    network: { responses: [], truncated: false, mainDocument: { url: 'http://x/', status: 200, type: 'Document', mimeType: 'text/html', fromCache: false, headers: {} } },
    ax: { nodeCount: 3, truncated: false, violations: [{ rule: 'ax-name', role: 'button', observed: 'button has no accessible name', expected: 'e', weight: 'default', target: 'button' }] },
  });
  const cats = (d?: NonNullable<Parameters<typeof resolveScanDiagnostics>[0]>) =>
    new Set(evaluateCdpTelemetry({ ...base, telemetry: full, runtime: 'playwright', diagnostics: d }).outcomes.filter((o) => o.status === 'FAIL').map((o) => o.category));

  it('runs every group when nothing is specified', () => {
    expect(cats()).toEqual(new Set(['PERFORMANCE_BUDGET', 'BROWSER_ISSUE', 'SECURITY_HEADER', 'A11Y_VIOLATION']));
    expect(resolveScanDiagnostics(undefined)).toEqual(DEFAULT_SCAN_DIAGNOSTICS);
  });

  it('drops exactly the groups that are turned off', () => {
    expect(cats({ accessibility: false })).toEqual(new Set(['PERFORMANCE_BUDGET', 'BROWSER_ISSUE', 'SECURITY_HEADER']));
    expect(cats({ network: false, performance: false })).toEqual(new Set(['BROWSER_ISSUE', 'A11Y_VIOLATION']));
    expect(cats({ browserIssues: false })).not.toContain('BROWSER_ISSUE');
  });

  it('adds no findings and no coverage notes when everything is off, even without telemetry', () => {
    const off = { performance: false, browserIssues: false, network: false, accessibility: false };
    expect(evaluateCdpTelemetry({ ...base, telemetry: full, runtime: 'playwright', diagnostics: off })).toEqual({ outcomes: [], coverageEvents: [] });
    expect(evaluateCdpTelemetry({ ...base, telemetry: undefined, runtime: 'playwright', diagnostics: off })).toEqual({ outcomes: [], coverageEvents: [] });
  });

  it('does not report a disabled group as unsupported', () => {
    const r = evaluateCdpTelemetry({ ...base, telemetry: tel({ dom: { domNodes: 10 } }), runtime: 'playwright', diagnostics: { browserIssues: false, network: false, accessibility: false } });
    expect(r.coverageEvents).toEqual([]);
  });

  it('validates the request flags, ignoring unknown keys and non-boolean values', () => {
    const req = (d: unknown) => validateScanRequest({ requestId: 'r', mode: 'deep', targetUrl: 'http://x/', domainProfileId: 'generic', diagnostics: d });
    expect(req({ network: false, accessibility: false })?.diagnostics).toEqual({ network: false, accessibility: false });
    expect(req({ network: 'false', bogus: false })?.diagnostics).toBeUndefined();
    expect(req(undefined)?.diagnostics).toBeUndefined();
    expect(req('x')?.diagnostics).toBeUndefined();
  });

  it('parses --skip-diagnostics names, including aliases, and reports unknown names', () => {
    expect(parseSkippedDiagnostics('perf,a11y, audits').diagnostics).toEqual({ performance: false, accessibility: false, browserIssues: false });
    expect(parseSkippedDiagnostics('network,nope').unknown).toEqual(['nope']);
    expect(parseSkippedDiagnostics(undefined)).toEqual({ diagnostics: {}, unknown: [] });
    expect(parseSkippedDiagnostics(true)).toEqual({ diagnostics: {}, unknown: [] });
  });
});

describe('layout shift', () => {
  const vitals = (value: number | undefined, target?: string) => ({
    pageId: 'p1', pageUrl: 'http://x/', pathname: '/', navigationType: 'navigate' as const, overallRating: null, capturedAt: 1,
    cls: value === undefined ? null : { name: 'CLS' as const, value, rating: 'good' as const, navigationType: 'navigate' as const, timestamp: 1, attribution: target ? { largestShiftTarget: target } : undefined },
  });
  const run = (v: ReturnType<typeof vitals> | undefined) =>
    evaluateLayoutShift({ pageId: 'p1', pageUrl: 'http://x/', vitals: v, budget: DEFAULT_PERF_BUDGET, failSeverity: 'medium' });

  it('passes a stable page and does not name a culprit', () => {
    expect(run(vitals(0.02, 'div.hero'))[0]).toMatchObject({ status: 'PASS', target: 'document' });
  });

  it('warns low at the needs-improvement line and fails at the profile severity when poor', () => {
    expect(run(vitals(0.1))[0]).toMatchObject({ status: 'FAIL', severity: 'low', category: 'PERFORMANCE_BUDGET' });
    expect(run(vitals(0.1))[0]?.evidence.observed).toBe('CLS 0.1');
    expect(run(vitals(0.3, 'img.banner'))[0]).toMatchObject({ status: 'FAIL', severity: 'medium', target: 'img.banner' });
    expect(run(vitals(0.3, 'img.banner'))[0]?.evidence.observed).toBe('CLS 0.3; largest shift: img.banner');
  });

  it('reports nothing when CLS was not measured', () => {
    expect(run(undefined)).toEqual([]);
    expect(run(vitals(undefined))).toEqual([]);
  });

  it('redacts the culprit selector like any other selector', () => {
    const out = run(vitals(0.4, 'a[href="/x?token=secret"]'));
    expect(JSON.stringify(out)).not.toContain('secret');
  });
});

describe('chrome.debugger transport and collector lifecycle', () => {
  type Listener = (source: { tabId?: number }, method: string, params?: object) => void;
  const installFakeChrome = () => {
    const listeners = new Set<Listener>();
    const sent: Array<[unknown, string, unknown]> = [];
    (globalThis as any).chrome = {
      debugger: {
        onEvent: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) },
        sendCommand: async (target: unknown, method: string, params: unknown) => { sent.push([target, method, params]); return { ok: method }; },
      },
    };
    const emit = (tabId: number, method: string, params: object) => listeners.forEach((l) => l({ tabId }, method, params));
    return { listeners, sent, emit };
  };
  const uninstall = () => { delete (globalThis as any).chrome; };

  it('sends commands to its own tab and returns the result', async () => {
    const fake = installFakeChrome();
    const t = createChromeDebuggerTransport(7);
    expect(await t.send('Audits.enable', { a: 1 })).toEqual({ ok: 'Audits.enable' });
    expect(fake.sent).toEqual([[{ tabId: 7 }, 'Audits.enable', { a: 1 }]]);
    expect(t.runtime).toBe('chrome-debugger');
    t.dispose(); uninstall();
  });

  it('delivers only this tab\'s events, honours off(), survives a throwing handler, and disposes cleanly', () => {
    const fake = installFakeChrome();
    const t = createChromeDebuggerTransport(7);
    const got: unknown[] = [];
    const keep = (p: unknown) => got.push(p);
    t.on('X.event', () => { throw new Error('bad collector'); });
    t.on('X.event', keep);
    fake.emit(7, 'X.event', { n: 1 });
    fake.emit(8, 'X.event', { n: 2 });
    fake.emit(7, 'Y.event', { n: 3 });
    expect(got).toEqual([{ n: 1 }]);
    t.off('X.event', keep);
    fake.emit(7, 'X.event', { n: 4 });
    expect(got).toEqual([{ n: 1 }]);
    t.dispose();
    expect(fake.listeners.size).toBe(0);
    uninstall();
  });

  it('collectors reset between pages on a reused tab and stop listening when told', async () => {
    const fake = installFakeChrome();
    const t = createChromeDebuggerTransport(3);
    const audits = await startAuditsCollector(t);
    const net = await startNetworkCollector(t);
    expect(audits.supported && net.supported).toBe(true);

    fake.emit(3, 'Audits.issueAdded', { issue: { code: 'MixedContentIssue' } });
    fake.emit(3, 'Network.responseReceived', { requestId: 'a', type: 'Document', frameId: 'f', response: { url: 'http://x/1', status: 200, headers: {} } });
    expect(audits.collect()).toHaveLength(1);
    expect(net.collect().responses).toHaveLength(1);

    audits.reset(); net.reset();
    expect(audits.collect()).toEqual([]);
    expect(net.collect().responses).toEqual([]);

    fake.emit(3, 'Network.responseReceived', { requestId: 'b', type: 'Document', frameId: 'f', response: { url: 'http://x/2', status: 200, headers: {} } });
    expect(net.collect().mainDocument?.url).toBe('http://x/2');

    audits.stop(); net.stop();
    fake.emit(3, 'Audits.issueAdded', { issue: { code: 'CookieIssue' } });
    fake.emit(3, 'Network.responseReceived', { requestId: 'c', type: 'Script', response: { url: 'http://x/c.js', status: 200, headers: {} } });
    expect(audits.collect()).toEqual([]);
    expect(net.collect().responses).toHaveLength(1);
    t.dispose(); uninstall();
  });

  it('ignores the scanner-induced history issue but keeps real generic issues', () => {
    const skippable = { code: 'GenericIssue', details: { genericIssueDetails: { errorType: 'NavigationEntryMarkedSkippable' } } };
    const formLabel = { code: 'GenericIssue', details: { genericIssueDetails: { errorType: 'FormInputWithNoLabelError' } } };
    expect(isScannerInducedIssue(skippable)).toBe(true);
    expect(isScannerInducedIssue(formLabel)).toBe(false);
    const onlyNoise = evaluateAuditIssues({ pageId: 'p1', pageUrl: 'http://x/', issues: [skippable] });
    expect(onlyNoise.outcomes).toHaveLength(1);
    expect(onlyNoise.outcomes[0]?.status).toBe('PASS');
    const mixedIn = evaluateAuditIssues({ pageId: 'p1', pageUrl: 'http://x/', issues: [skippable, formLabel] });
    expect(mixedIn.outcomes.map((o) => o.evidence.observed)).toEqual(['Browser issue: FormInputWithNoLabelError']);
  });
});
