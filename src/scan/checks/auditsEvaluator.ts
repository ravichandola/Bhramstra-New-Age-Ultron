import type { RawAuditIssue } from '../cdp/auditsCollector';
import type { CheckOutcome, IssueSeverity } from '../contracts';
import { sanitizeEvidenceText, sanitizeScanDisplayUrl } from '../redact';

const MAX_FINDINGS_PER_PAGE = 10;

interface Classified {
  key: string;
  severity: IssueSeverity;
  expected: string;
  observed: string;
}

function safeUrl(url: string | undefined): string {
  return url ? sanitizeScanDisplayUrl(url) : 'unknown resource';
}

function list(values: string[] | undefined): string {
  return values && values.length > 0 ? values.slice(0, 3).join(', ') : 'unspecified';
}

/** Maps one Chrome-reported issue to a severity and a redacted, human-readable description. */
export function classifyAuditIssue(issue: RawAuditIssue): Classified {
  const d = issue.details ?? {};
  switch (issue.code) {
    case 'MixedContentIssue': {
      const m = d.mixedContentIssueDetails;
      return {
        key: `mixed:${safeUrl(m?.insecureURL)}`,
        severity: 'high',
        expected: 'No insecure (HTTP) resources on a secure page',
        observed: `Mixed content: ${m?.resourceType ?? 'resource'} ${safeUrl(m?.insecureURL)} (${m?.resolutionStatus ?? 'status unknown'})`,
      };
    }
    case 'ContentSecurityPolicyIssue': {
      const c = d.contentSecurityPolicyIssueDetails;
      const reportOnly = c?.isReportOnly === true;
      return {
        key: `csp:${c?.violatedDirective ?? ''}:${c?.blockedURL ? safeUrl(c.blockedURL) : 'inline'}`,
        severity: reportOnly ? 'low' : 'high',
        expected: 'No Content-Security-Policy violations',
        observed: `${reportOnly ? 'Report-only ' : ''}CSP violation of ${c?.violatedDirective ?? 'a directive'}: blocked ${c?.blockedURL ? safeUrl(c.blockedURL) : 'inline content'}`,
      };
    }
    case 'CookieIssue': {
      const c = d.cookieIssueDetails;
      const reasons = [...(c?.cookieWarningReasons ?? []), ...(c?.cookieExclusionReasons ?? [])];
      return {
        key: `cookie:${reasons.join('|')}`,
        severity: 'medium',
        expected: 'Cookies set with attributes Chrome accepts (SameSite, Secure)',
        observed: `Cookie problem: ${list(reasons)}`,
      };
    }
    case 'CorsIssue': {
      const c = d.corsIssueDetails;
      return {
        key: `cors:${c?.corsErrorStatus?.corsError ?? ''}`,
        severity: c?.isWarning ? 'low' : 'medium',
        expected: 'Cross-origin requests allowed by CORS policy',
        observed: `CORS ${c?.isWarning ? 'warning' : 'error'}: ${c?.corsErrorStatus?.corsError ?? 'unspecified'}`,
      };
    }
    case 'GenericIssue': {
      const errorType = d.genericIssueDetails?.errorType ?? 'unspecified';
      return {
        key: `generic:${errorType}`,
        severity: 'low',
        expected: 'No browser-reported issues',
        observed: `Browser issue: ${errorType}`,
      };
    }
    case 'DeprecationIssue':
      return {
        key: `deprecation:${d.deprecationIssueDetails?.type ?? ''}`,
        severity: 'low',
        expected: 'No deprecated browser features in use',
        observed: `Deprecated feature: ${d.deprecationIssueDetails?.type ?? 'unspecified'}`,
      };
    default:
      return {
        key: `other:${issue.code ?? ''}`,
        severity: 'low',
        expected: 'No browser-reported issues',
        observed: `Browser issue: ${issue.code ?? 'unspecified'}`,
      };
  }
}

/**
 * Chrome marks a history entry "skippable" when a tab is navigated without a user gesture, which is
 * exactly how the in-browser crawler moves between pages. It says nothing about the site under test.
 */
export function isScannerInducedIssue(issue: RawAuditIssue): boolean {
  return (
    issue.code === 'GenericIssue' &&
    issue.details?.genericIssueDetails?.errorType === 'NavigationEntryMarkedSkippable'
  );
}

export interface AuditEvaluationInput {
  pageId: string;
  pageUrl: string;
  issues: RawAuditIssue[];
}

export interface AuditEvaluationResult {
  outcomes: CheckOutcome[];
  /** Findings dropped by the per-page cap. */
  truncated: number;
}

/** Pure mapping of browser-reported issues to check outcomes; dedupes by issue key and caps volume. */
export function evaluateAuditIssues(input: AuditEvaluationInput): AuditEvaluationResult {
  const pageUrl = sanitizeScanDisplayUrl(input.pageUrl);
  const base = {
    ruleId: 'browser-audit-issue',
    checkType: 'BrowserIssue' as const,
    pageId: input.pageId,
    pageUrl,
  };

  const issues = input.issues.filter((issue) => !isScannerInducedIssue(issue));

  if (issues.length === 0) {
    return {
      truncated: 0,
      outcomes: [
        {
          ...base,
          id: `${input.pageId}:browser-audit-issue:clear`,
          status: 'PASS',
          target: 'document',
          evidence: {
            expected: 'No browser-reported issues',
            observed: 'Chrome reported no issues for this page',
          },
          occurrenceCount: 1,
        },
      ],
    };
  }

  const grouped = new Map<string, { c: Classified; count: number }>();
  for (const issue of issues) {
    const c = classifyAuditIssue(issue);
    const hit = grouped.get(c.key);
    if (hit) hit.count += 1;
    else grouped.set(c.key, { c, count: 1 });
  }

  const entries = [...grouped.values()];
  const rank = { high: 0, medium: 1, low: 2 } as const;
  entries.sort((a, b) => rank[a.c.severity] - rank[b.c.severity]);
  const kept = entries.slice(0, MAX_FINDINGS_PER_PAGE);

  return {
    truncated: entries.length - kept.length,
    outcomes: kept.map(({ c, count }, i) => ({
      ...base,
      id: `${input.pageId}:browser-audit-issue:${i}`,
      status: 'FAIL' as const,
      category: 'BROWSER_ISSUE' as const,
      severity: c.severity,
      target: 'document',
      evidence: {
        expected: c.expected,
        observed: sanitizeEvidenceText(c.observed, 160),
      },
      occurrenceCount: count,
    })),
  };
}
