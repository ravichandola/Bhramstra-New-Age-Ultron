import { describe, expect, it } from 'vitest';
import { SCAN_SCHEMA_VERSION, type CheckOutcome, type PageResult, type ScanRun } from '../contracts';
import {
  buildScanReport,
  describeIssuePages,
  mergeIssuesAcrossPages,
  buildScanReportHtml,
  buildScanReportJson,
  buildScanReportMarkdown,
} from '../report';
import { summarizeScanPageAttempts } from '../reportDetails';

describe('scan report aggregation and serialization', () => {
  it('computes pass rate from evaluated checks, sorts issues by severity, and escapes markdown/html output', () => {
    const run: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId: 'run-report-1',
      requestId: 'req-1',
      mode: 'deep',
      sanitizedTarget: 'http://127.0.0.1:4174/',
      origin: 'http://127.0.0.1:4174',
      domainProfileId: 'ecommerce',
      domainProfileVersion: '1.0.0',
      targetProfileId: 'local-fixture-ecommerce',
      targetProfileVersion: '1.0.0',
      status: 'partial',
      sequence: 5,
      startedAt: 1000,
      updatedAt: 5000,
      deadlineAt: 60_000,
      finishedAt: 5000,
      terminalReason: 'deadline_exceeded',
      progress: {
        attemptedPages: 3,
        maxPages: 5,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Stopped',
      },
      pages: [
        {
          pageId: 'page-1',
          displayUrl: 'http://127.0.0.1:4174/ecommerce/catalog',
          depth: 0,
          responseStatus: 200,
          inspectionScope: 'rendered_page',
          durationMs: 120,
          startedAt: 1000,
          outcomes: [
            {
              id: 'o1',
              ruleId: 'image-loaded',
              checkType: 'ImageLoaded',
              status: 'PASS',
              pageId: 'page-1',
              pageUrl: 'http://127.0.0.1:4174/ecommerce/catalog',
              target: '#ok-img',
              evidence: { observed: 'Loaded' },
              occurrenceCount: 1,
            },
            {
              id: 'o2',
              ruleId: 'image-loaded',
              checkType: 'ImageLoaded',
              status: 'FAIL',
              category: 'BROKEN_IMAGE',
              severity: 'low',
              pageId: 'page-1',
              pageUrl: 'http://127.0.0.1:4174/ecommerce/catalog',
              target: '#deco-img | <script>alert(1)</script>',
              evidence: {
                expected: 'Loaded image',
                observed: 'Broken *markdown* [link](http://evil.test?token=abc)',
              },
              occurrenceCount: 2,
            },
            {
              id: 'o3',
              ruleId: 'route-health',
              checkType: 'RouteHealth',
              status: 'FAIL',
              category: 'HTTP_ERROR',
              severity: 'high',
              pageId: 'page-1',
              pageUrl: 'http://127.0.0.1:4174/ecommerce/catalog',
              target: '/server-error',
              evidence: {
                expected: 'HTTP 200',
                observed: 'Returned 500',
              },
              occurrenceCount: 1,
            },
            {
              id: 'o4',
              ruleId: 'image-loaded',
              checkType: 'ImageLoaded',
              status: 'SKIPPED',
              pageId: 'page-1',
              pageUrl: 'http://127.0.0.1:4174/ecommerce/catalog',
              target: '#lazy-img',
              evidence: { observed: 'Lazy pending' },
              occurrenceCount: 1,
            },
            {
              id: 'o5',
              ruleId: 'expected-ui-state',
              checkType: 'ExpectedUiState',
              status: 'RESTRICTED',
              pageId: 'page-1',
              pageUrl: 'http://127.0.0.1:4174/ecommerce/catalog',
              target: '[data-testid="checkout-pay-btn"]',
              evidence: { observed: 'Restricted' },
              occurrenceCount: 1,
            },
          ],
          coverageEvents: [
            {
              code: 'lazy_image_pending',
              message: 'Pending lazy image',
              pageId: 'page-1',
              target: '#lazy-img',
              count: 1,
            },
          ],
        },
      ],
      coverageEvents: [
        {
          code: 'deadline_exceeded',
          message: 'Hit deadline',
          count: 1,
        },
      ],
    };

    const report = buildScanReport(run);
    expect(report.summary.completeness).toBe('partial');
    expect(report.summary.inspectedPages).toBe(1);
    expect(report.summary.attemptedPages).toBe(3);
    expect(report.summary.unrecordedPages).toBe(2);
    expect(report.pages[0]?.checkCounts).toEqual({ PASS: 1, FAIL: 2, SKIPPED: 1, RESTRICTED: 1 });
    expect(report.summary.passedChecks).toBe(1);
    expect(report.summary.failedChecks).toBe(2);
    expect(report.summary.skippedChecks).toBe(1);
    expect(report.summary.restrictedChecks).toBe(1);
    // 1 / (1 + 2) = 33%
    expect(report.summary.passRatePct).toBe(33);

    // Sorted high before low
    expect(report.issues[0]?.severity).toBe('high');
    expect(report.issues[1]?.severity).toBe('low');
    expect(report.coverageDetails).toEqual(expect.arrayContaining([
      expect.objectContaining({
        pageUrl: `${run.origin}/ecommerce/catalog`,
        status: 'SKIPPED',
        checkRuleId: 'image-loaded',
        target: '#lazy-img',
      }),
      expect.objectContaining({
        pageId: 'page-1',
        status: 'RESTRICTED',
        checkRuleId: 'expected-ui-state',
      }),
    ]));

    const json = buildScanReportJson(report);
    const md = buildScanReportMarkdown(report);
    const html = buildScanReportHtml(report);

    expect(JSON.parse(json).issues).toHaveLength(2);
    expect(json).not.toContain('token=abc');
    expect(md).toContain('## Working Summary');
    expect(md).toContain('## Issues Detected');
    expect(md).toContain('## Page Results');
    expect(md).toContain('| ImageLoaded | PASS |');
    expect(md).toContain('| ImageLoaded | SKIPPED |');
    expect(md).toContain('| RESTRICTED |');
    expect(md).toContain('**HTTP status:** 200');
    expect(md).toContain('\\|');
    expect(md).not.toContain('token=abc');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('<h2>Page Results</h2>');
    expect(html).toContain('Check: Image loading');
  });

  it('returns null passRatePct when zero checks passed or failed', () => {
    const emptyRun: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId: 'run-empty',
      requestId: 'req-empty',
      mode: 'quick',
      sanitizedTarget: 'http://127.0.0.1:4174/',
      origin: 'http://127.0.0.1:4174',
      domainProfileId: 'generic',
      domainProfileVersion: '1.0.0',
      status: 'completed',
      sequence: 2,
      startedAt: 1000,
      updatedAt: 1200,
      deadlineAt: 6000,
      finishedAt: 1200,
      progress: {
        attemptedPages: 1,
        maxPages: 1,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Done',
      },
      pages: [],
      coverageEvents: [],
    };
    const report = buildScanReport(emptyRun);
    expect(report.summary.passRatePct).toBeNull();
    expect(buildScanReportMarkdown(report)).toContain('| Pass rate | Unavailable |');
  });

  it('uses recorded page attempts for the breakdown and redacts URLs in both exports', () => {
    const origin = 'https://fixture.example.com';
    const page = (name: string, overrides: Partial<PageResult> = {}): PageResult => ({
      pageId: name,
      displayUrl: `${origin}/${name}`,
      depth: 1,
      responseStatus: 200,
      inspectionScope: 'rendered_page',
      durationMs: 42,
      startedAt: 1000,
      outcomes: [],
      coverageEvents: [],
      ...overrides,
    });

    const run: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId: 'report-attempts',
      requestId: 'request-attempts',
      mode: 'deep',
      sanitizedTarget: origin,
      origin,
      domainProfileId: 'generic',
      domainProfileVersion: '1.0.0',
      status: 'completed',
      sequence: 2,
      startedAt: 1000,
      updatedAt: 1500,
      deadlineAt: 6000,
      finishedAt: 1500,
      progress: {
        attemptedPages: 8,
        maxPages: 15,
        probedLinks: 1,
        maxLinkProbes: 0,
        currentCheck: 'Finished',
      },
      pages: [
        page('rendered', {
          displayUrl: 'https://fixture-user:fixture-password@fixture.example.com/rendered?token=rendered-secret',
          depth: 0,
          outcomes: [{
            id: 'broken-img',
            ruleId: 'image-loaded',
            checkType: 'ImageLoaded',
            status: 'FAIL',
            category: 'BROKEN_IMAGE',
            pageId: 'rendered',
            pageUrl: `${origin}/rendered?token=rendered-secret`,
            target: '#broken-img',
            evidence: { observed: 'Image was broken' },
            occurrenceCount: 4,
          }],
        }),
        page('signin', { requestedUrl: `${origin}/account?token=account-secret`, inspectionScope: 'restricted' }),
        page('destination', { requestedUrl: `${origin}/old?token=redirect-secret`, depth: 2, durationMs: 58 }),
        page('legacy-redirect', { responseStatus: 302, inspectionScope: 'skipped' }),
        page('server-error', { responseStatus: 500 }),
        page('probe', { inspectionScope: 'head_probe' }),
      ],
      coverageEvents: [],
    };

    const report = buildScanReport(run);
    const { attempts, summary } = summarizeScanPageAttempts(report.pages);
    expect(attempts.map(({ status, issueCount }) => [status, issueCount])).toEqual([
      ['Inspected', 1],
      ['Restricted', 0],
      ['Redirected', 0],
      ['Redirected', 0],
      ['Failed', 0],
    ]);
    const expectedSummary = '5 pages attempted · 1 inspected · 1 restricted · 3 redirected/failed';
    expect(summary).toBe(expectedSummary);

    const markdown = buildScanReportMarkdown(report);
    const html = buildScanReportHtml(report);
    expect(markdown).toContain('## Pages Attempted');
    expect(markdown).toContain(expectedSummary);
    expect(markdown).toContain(`| ${origin}/rendered | 0 | Inspected | 200 | 42 ms | 1 |`);
    expect(markdown).toContain(`| ${origin}/signin | 1 | Restricted | 200 | 42 ms | 0 |`);
    expect(markdown).toContain(`| ${origin}/destination | 2 | Redirected | 200 | 58 ms | 0 |`);
    expect(markdown).toContain(`| ${origin}/server\\-error | 1 | Failed | 500 | 42 ms | 0 |`);
    expect(html).toContain('<h2>Pages Attempted</h2>');
    expect(html).toContain(expectedSummary);
    expect(html).toContain(`<code>${origin}/destination</code></th><td>2</td><td>Redirected</td><td>200</td><td>58 ms</td><td>0</td>`);
    for (const output of [markdown, html]) {
      expect(output).not.toMatch(/fixture-user|fixture-password|rendered-secret|account-secret|redirect-secret/);
    }
  });

  it('distinguishes failed redirects, incomplete attempts, and live work', () => {
    const page = (pageId: string, overrides: Partial<PageResult>): PageResult => ({
      pageId,
      displayUrl: `https://fixture.example.com/${pageId}`,
      depth: 0,
      inspectionScope: 'skipped',
      durationMs: 0,
      startedAt: 1000,
      outcomes: [],
      coverageEvents: [],
      ...overrides,
    });
    const result = summarizeScanPageAttempts([
      page('loop', {
        responseStatus: 302,
        outcomes: [{
          id: 'page:redirect_loop',
          ruleId: 'route-health',
          checkType: 'RouteHealth',
          status: 'FAIL',
          category: 'HTTP_ERROR',
          pageId: 'loop',
          pageUrl: 'https://fixture.example.com/loop',
          target: '/loop',
          evidence: { observed: 'Redirect loop detected' },
          occurrenceCount: 1,
        }],
      }),
      page('cut-short', {}),
      page('active', { inspectionScope: 'pending' }),
    ]);
    expect(result.attempts.map(({ status }) => status)).toEqual(['Failed', 'Incomplete', 'In progress']);
    expect(result.summary).toBe('3 pages attempted · 0 inspected · 0 restricted · 1 redirected/failed · 1 incomplete · 1 in progress');
  });
});

describe('cross-page issue merging', () => {
  const fail = (pageId: string, over: Partial<CheckOutcome> = {}): CheckOutcome => ({
    id: `${pageId}:sec`,
    ruleId: 'security-header',
    checkType: 'SecurityHeader',
    status: 'FAIL',
    category: 'SECURITY_HEADER',
    severity: 'high',
    pageId,
    pageUrl: `http://x/${pageId}`,
    target: 'Content-Security-Policy',
    evidence: { expected: 'sends CSP', observed: 'Content-Security-Policy missing' },
    occurrenceCount: 1,
    ...over,
  });

  it('merges the same finding across pages into one issue that lists the pages', () => {
    const merged = mergeIssuesAcrossPages([fail('a'), fail('b'), fail('c')]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ pageUrl: 'http://x/a', occurrenceCount: 3, affectedPageCount: 3 });
    expect(merged[0]?.affectedPages).toEqual(['http://x/a', 'http://x/b', 'http://x/c']);
    expect(describeIssuePages(merged[0]!)).toBe('http://x/a (+2 more pages)');
  });

  it('keeps findings apart when target, observation, severity or category differ', () => {
    const merged = mergeIssuesAcrossPages([
      fail('a'),
      fail('b', { target: 'X-Content-Type-Options' }),
      fail('c', { evidence: { expected: 'sends CSP', observed: 'something else' } }),
      fail('d', { severity: 'low' }),
    ]);
    expect(merged).toHaveLength(4);
    expect(merged.every((m) => m.affectedPageCount === undefined)).toBe(true);
    expect(describeIssuePages(merged[0]!)).toBe('http://x/a');
  });

  it('does not inflate affected pages when the same page repeats a finding, and caps the listing', () => {
    expect(mergeIssuesAcrossPages([fail('a'), fail('a', { id: 'again' })])[0]?.affectedPageCount).toBeUndefined();
    const many = Array.from({ length: 30 }, (_, i) => fail(`p${String(i).padStart(2, '0')}`));
    const m = mergeIssuesAcrossPages(many)[0]!;
    expect(m.affectedPageCount).toBe(30);
    expect(m.affectedPages).toHaveLength(20);
  });

  it('shows the merged issue once in the report while per-page counts stay per outcome', () => {
    const page = (id: string): PageResult => ({
      pageId: id, displayUrl: `http://x/${id}`, depth: 0, responseStatus: 200,
      inspectionScope: 'rendered_page', durationMs: 1, startedAt: 1, coverageEvents: [], outcomes: [fail(id)],
    });
    const run: ScanRun = {
      schemaVersion: SCAN_SCHEMA_VERSION, runId: 'r', requestId: 'q', mode: 'deep', sanitizedTarget: 'http://x/', origin: 'http://x',
      domainProfileId: 'generic', domainProfileVersion: '1', status: 'completed', sequence: 1, startedAt: 1, updatedAt: 2,
      deadlineAt: 99, finishedAt: 2,
      progress: { attemptedPages: 3, maxPages: 5, probedLinks: 0, maxLinkProbes: 0, currentCheck: 'Done' },
      pages: [page('a'), page('b'), page('c')], coverageEvents: [],
    } as ScanRun;
    const report = buildScanReport(run);
    expect(report.issues).toHaveLength(1);
    expect(report.summary.failedChecks).toBe(3);
    expect(report.pages.every((p) => p.checkCounts.FAIL === 1)).toBe(true);
    expect(buildScanReportMarkdown(report)).toContain('http://x/a \\(\\+2 more pages\\)');
    expect(buildScanReportHtml(report)).toContain('(+2 more pages)');
    expect(JSON.parse(buildScanReportJson(report)).issues[0].affectedPageCount).toBe(3);
  });
});

describe('management HTML report', () => {
  const issue = (severity: 'high' | 'medium' | 'low', category: any, id: string): any => ({
    id, ruleId: id, checkType: 'X', status: 'FAIL', category, severity, pageId: 'p', pageUrl: 'https://s.test/', target: '/t',
    evidence: { expected: 'e', observed: 'o' }, occurrenceCount: 1,
  });
  const reportWith = (issues: any[], passed = 5, completeness: any = 'complete'): any => ({
    schemaVersion: 1, generatedAt: 0,
    run: { runId: 'run-abcdef12', mode: 'deep', sanitizedTarget: 'https://s.test/', origin: 'https://s.test', domainProfileId: 'generic', domainProfileVersion: '1', status: 'completed', completeness, startedAt: 0, finishedAt: 1500, durationMs: 1500 },
    summary: { attemptedPages: 1, maxPages: 5, inspectedPages: 1, restrictedPages: 0, incompletePages: 0, pendingPages: 0, unrecordedPages: 0, probedLinks: 0, reachableLinks: 0, passedChecks: passed, failedChecks: issues.length, skippedChecks: 0, restrictedChecks: 0, passRatePct: 50, completeness },
    pages: [], issues, coverageReasons: [], coverageDetails: [],
  });

  it('leads with a verdict that follows the worst severity, then lists priorities and a brand header', () => {
    const high = buildScanReportHtml(reportWith([issue('low', 'BROKEN_IMAGE', 'a'), issue('high', 'SECURITY_HEADER', 'b')]));
    expect(high).toContain('Action required');
    expect(high).toContain('Exploratory QA toolkit');
    expect(high).toContain('Priority issues');
    expect(high).toContain('Security headers');
    expect(high).toContain('Suggested next step');
    expect(buildScanReportHtml(reportWith([issue('medium', 'PERFORMANCE_BUDGET', 'c')]))).toContain('Needs attention');
    expect(buildScanReportHtml(reportWith([issue('low', 'BROKEN_IMAGE', 'd')]))).toContain('Minor issues only');
    expect(buildScanReportHtml(reportWith([]))).toContain('No issues found');
  });

  it('shows an overall risk level, why it was set, how far to trust it and a heatmap', () => {
    const html = buildScanReportHtml(reportWith([issue('high', 'SECURITY_HEADER', 'a'), issue('medium', 'PERFORMANCE_BUDGET', 'b'), issue('low', 'BROKEN_IMAGE', 'c')]));
    expect(html).toContain('Overall risk');
    expect(html).toContain('High risk');
    expect(html).toContain('Why this rating');
    expect(html).toContain('1 high-severity issue in security headers');
    expect(html).toContain('Confidence: high');
    expect(html).toContain('Risk heatmap');
    expect(buildScanReportHtml(reportWith([issue('medium', 'PERFORMANCE_BUDGET', 'b')]))).toContain('Medium risk');
    expect(buildScanReportHtml(reportWith([issue('low', 'BROKEN_IMAGE', 'c')]))).toContain('Low risk');
    expect(buildScanReportHtml(reportWith([]))).toContain('No risk found');
  });

  it('lowers confidence when the scan was partial, so a clean result is not overstated', () => {
    const html = buildScanReportHtml(reportWith([], 5, 'partial'));
    expect(html).toContain('Confidence: low');
    expect(html).toContain('part of the site was never checked');
  });

  it('never calls a partial or empty run clean', () => {
    const partial = buildScanReportHtml(reportWith([], 5, 'partial'));
    expect(partial).toContain('was partial');
    expect(buildScanReportHtml(reportWith([], 0))).toContain('Nothing evaluated');
  });
});

