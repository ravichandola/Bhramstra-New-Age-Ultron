/** A failed API result as a Jira issue. Query values and response bodies stay here: they can hold secrets. */
import type { ApiItemResult, ApiSuite } from '../../apiRun/types';
import type { FailureIdentity } from '../../bugreport/issuePayload';
import type { IssueReportPayload } from '../../issues/tracker';
import { sanitizeDiagnosticText } from '../../shared/sanitize';

export function apiIssue(suite: ApiSuite, result: ApiItemResult): { failure: FailureIdentity; report: IssueReportPayload } {
  const request = result.request.replace(/\?\S*/g, '');
  const [, url = ''] = request.split(' ');
  let origin = suite.name;
  let path = url;
  try {
    ({ origin, pathname: path } = new URL(url));
  } catch {
    // A skipped or unsent request shows only its path.
  }
  const failed = result.checks.filter((c) => c.verdict === 'failed');
  const error = sanitizeDiagnosticText(failed.map((c) => `${c.label}${c.detail ? ` (${c.detail})` : ''}`).join('\n') || result.note || 'The request failed.');
  return {
    failure: { kind: 'session', origin, path, expectationOrStep: result.title, error: error.split('\n')[0]! },
    report: {
      summary: `API: ${result.title}`,
      actual: error.split('\n')[0]!,
      steps: [sanitizeDiagnosticText(request)],
      environment: [['Suite', suite.name], ...(result.status ? [['Status', String(result.status)] as [string, string]] : [])],
      error,
    },
  };
}
