import { sanitizeDiagnosticText } from '../shared/sanitize';
import type { IssueReportPayload } from '../issues/tracker';
import type { BugReport } from './report';

/** What makes two failures the same one, so a second report finds the first issue. */
export type FailureIdentity =
  | { kind: 'testCase'; testCaseId: string; failedStep: string; error: string }
  | { kind: 'session'; origin: string; path: string; expectationOrStep: string; error: string };

export function bugIssuePayload(report: BugReport): IssueReportPayload {
  return {
    summary: report.title,
    expected: report.expected,
    actual: report.actual,
    steps: report.steps,
    environment: [...report.environment, ...report.details.map((d): [string, string] => ['Detail', d])],
    error: report.error,
  };
}

/** A failed test of a regression run. Typed values are left out: only step titles travel. */
export function runIssuePayload(result: {
  title: string;
  failedStep?: string;
  error?: string;
  steps?: ReadonlyArray<{ title: string }>;
}, baseUrl?: string): IssueReportPayload {
  const error = sanitizeDiagnosticText((result.error ?? '').replace(/\u001b\[[0-9;]*m/g, '')).trim();
  return {
    summary: `${result.title}: ${result.failedStep || 'test failed'}`,
    actual: error.split('\n')[0] || 'The test failed without an error message.',
    steps: (result.steps ?? []).map((s) => sanitizeDiagnosticText(s.title)),
    environment: baseUrl ? [['App', sanitizeDiagnosticText(baseUrl)]] : [],
    error: error || undefined,
  };
}
