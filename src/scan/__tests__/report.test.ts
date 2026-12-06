import { describe, expect, it } from 'vitest';
import { SCAN_SCHEMA_VERSION, type ScanRun } from '../contracts';
import {
  buildScanReport,
  buildScanReportHtml,
  buildScanReportJson,
  buildScanReportMarkdown,
} from '../report';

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
    expect(report.summary.passedChecks).toBe(1);
    expect(report.summary.failedChecks).toBe(2);
    expect(report.summary.skippedChecks).toBe(1);
    expect(report.summary.restrictedChecks).toBe(1);
    // 1 / (1 + 2) = 33%
    expect(report.summary.passRatePct).toBe(33);

    // Sorted high before low
    expect(report.issues[0]?.severity).toBe('high');
    expect(report.issues[1]?.severity).toBe('low');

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
});
