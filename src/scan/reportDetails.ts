import type {
  CheckOutcome,
  CoverageEvent,
  CoverageReasonCode,
  PageInspectionScope,
  PageResult,
  ScanCoverageDetail,
  ScanPageKind,
} from './contracts';
import { sanitizeScanDisplayUrl } from './redact';

const CHECK_LABELS: Record<string, string> = {
  'route-health': 'Document navigation',
  'app-readiness': 'Application readiness',
  'dom-inspection': 'DOM checks',
  'link-probe': 'HTTP link reachability',
  'image-loaded': 'Image loading',
  'form-input-labelled': 'Form field label',
  'soft-404-check': 'Not-found page markers',
  'ecommerce-price-valid': 'Product price format',
  'ecommerce-search-expectation': 'Search results',
  'runtime-console-error': 'Console and JavaScript errors',
  'runtime-http-error': 'First-party request health',
  'banking-auth-telemetry': 'Expected endpoint authorization',
  'expected-ui-state': 'Expected UI behavior',
  'perf-dom-size': 'DOM size budget',
  'perf-event-listeners': 'Event listener budget',
  'perf-unused-js': 'Unused JavaScript',
  'perf-unused-css': 'Unused CSS',
  'perf-layout-shift': 'Layout stability (CLS)',
  'browser-audit-issue': 'Browser-reported issues',
  'network-asset-budget': 'Network asset budget',
  'security-header': 'Security response headers',
  'ax-name': 'Accessible names of controls',
  'ax-image-alt': 'Image text alternatives',
  'ax-heading': 'Heading structure',
  'ax-landmark': 'Page landmarks',
  'fault-exception': 'Uncaught error when an API fails',
  'fault-content-loss': 'Content lost when an API fails',
  'fault-handled': 'Handling of a failing API',
  'slow-load': 'Load time on a slow connection',
  'slow-stuck': 'Content missing on a slow connection',
  'slow-layout-shift': 'Layout shift on a slow connection',
  'slow-ok': 'Behaviour on a slow connection',
  'offline-exception': 'Uncaught error when the connection is lost',
  'offline-content-loss': 'Content lost when the connection is lost',
  'offline-handled': 'Handling of a lost connection',
};

const COVERAGE_LABELS: Record<CoverageReasonCode, string> = {
  unsupported_tab: 'Page unavailable to the scan',
  missing_host_permission: 'Chrome site access needed',
  tab_navigated: 'The tab changed pages',
  tab_closed: 'The tab was closed',
  frame_mismatch: 'The page snapshot came from a different frame',
  inspection_incomplete: 'Page check did not finish',
  collection_limit: 'Scan collection limit reached',
  user_cancelled: 'Scan was cancelled',
  runner_unavailable: 'Local scan companion disconnected',
  runner_restarted: 'Local scan companion restarted',
  auth_redirect: 'Authorization required',
  blocked_request: 'Request blocked by scan policy',
  external_origin: 'Outside approved origins',
  iframe_not_covered: 'Content inside embedded frames',
  shadow_dom_not_covered: 'Content inside web components',
  lazy_image_pending: 'Lazy image still loading',
  image_load_pending: 'Image still loading',
  placeholder_image: 'Image has no source',
  probe_head_fallback_disabled: 'Link does not support the lightweight check',
  probe_restricted: 'Link probe restricted',
  recording_active_conflict: 'Fixture control skipped during recording',
  missing_target_rule: 'Missing configured target rule',
  deadline_exceeded: 'Scan time limit reached',
  page_limit_reached: 'Page limit reached',
  dom_checks_skipped: 'Page content checks skipped',
  readiness_not_observed: 'Page readiness could not be confirmed',
  restricted_operation: 'Action blocked by the scan policy',
  unconfigured_control: 'Control check could not run',
  ambiguous_selector: 'More than one element matched',
  detached_element: 'The element was removed during the check',
  cdp_unavailable: 'Browser diagnostics unavailable',
  cdp_domain_unsupported: 'Some browser diagnostics unsupported here',
  resilience_skipped: 'Failure simulation did not cover everything',
  resilience_unavailable: 'Failure simulation unavailable in this browser',
  throttling_skipped: 'Slow-network test did not cover everything',
  throttling_unavailable: 'Slow-network test unavailable in this browser',
  offline_skipped: 'Connection-loss test did not cover everything',
  offline_unavailable: 'Connection-loss test unavailable in this browser',
};

const RESTRICTION_REASONS = new Set<CoverageReasonCode>([
  'external_origin',
  'auth_redirect',
  'restricted_operation',
  'blocked_request',
  'probe_restricted',
]);

function readableLabel(identifier: string): string {
  const words = identifier.replace(/[-_]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function scanCheckLabel(ruleId: string): string {
  const [rule, fixture] = ruleId.split(':', 2);
  if (rule === 'expected-ui-state' && fixture) return readableLabel(fixture);
  return CHECK_LABELS[ruleId] ?? readableLabel(ruleId);
}

export function scanCoverageLabel(reason: CoverageReasonCode): string {
  return COVERAGE_LABELS[reason] ?? readableLabel(reason);
}

export function describeScanCoverage(entry: Pick<ScanCoverageDetail, 'reasonCode' | 'count' | 'observed'>): string {
  switch (entry.reasonCode) {
    case 'iframe_not_covered':
      return entry.count === 1
        ? 'The page contains one embedded frame. The scan checked the main page. Content inside the frame was outside this scan’s coverage.'
        : `The page contains ${entry.count} embedded frames. The scan checked the main page. Content inside those frames was outside this scan’s coverage.`;
    case 'shadow_dom_not_covered':
      return 'The page uses web components with their own internal content. The scan checked the main page. The elements inside those components were outside this scan’s coverage.';
    case 'lazy_image_pending':
      return 'This image was set to load later or was still outside the visible area. The scan ended before its load could be verified.';
    case 'image_load_pending':
      return 'This image was still loading when the scan stopped watching it. Its final load status is unknown.';
    case 'placeholder_image':
      return 'The image element had no source to load when the scan inspected it.';
    case 'probe_head_fallback_disabled':
      return 'The link rejected the lightweight HTTP HEAD request, so the scan could not confirm reachability from this check.';
    case 'frame_mismatch':
      return 'The snapshot came from an embedded frame or from a different page than expected. The scan set aside that snapshot.';
    default:
      return entry.observed;
  }
}

export function formatScanCoverageForCopy(entry: ScanCoverageDetail): string {
  const title = entry.reasonCode
    ? scanCoverageLabel(entry.reasonCode)
    : scanCheckLabel(entry.checkRuleId ?? 'Check outcome');
  return [
    `Scan coverage: ${title}`,
    `Result: ${entry.status === 'LIMIT' ? 'Coverage limit' : entry.status}`,
    `Page: ${entry.pageUrl ?? 'Run-level event'}`,
    entry.checkRuleId && `Check: ${scanCheckLabel(entry.checkRuleId)}`,
    entry.target && `Target: ${entry.target}`,
    entry.expected && `Expected: ${entry.expected}`,
    `Observed: ${describeScanCoverage(entry)}`,
    `Count: ${entry.count}`,
    entry.reasonCode && `Technical code: ${entry.reasonCode}`,
  ].filter(Boolean).join('\n');
}

export function formatScanIssueForCopy(outcome: CheckOutcome & { affectedPages?: string[]; affectedPageCount?: number }): string {
  return [
    `Scan issue: ${scanCheckLabel(outcome.ruleId)}`,
    `Result: ${outcome.status}`,
    outcome.category && `Category: ${outcome.category}`,
    outcome.severity && `Severity: ${outcome.severity}`,
    `Page: ${outcome.pageUrl}`,
    outcome.affectedPageCount && outcome.affectedPageCount > 1 &&
      `Also on ${outcome.affectedPageCount - 1} other page(s): ${(outcome.affectedPages ?? []).filter((u) => u !== outcome.pageUrl).join(', ')}`,
    `Target: ${outcome.target}`,
    outcome.evidence.expected && `Expected: ${outcome.evidence.expected}`,
    outcome.evidence.observed && `Observed: ${outcome.evidence.observed}`,
    outcome.evidence.statusCode !== undefined && `HTTP status: ${outcome.evidence.statusCode}`,
    outcome.evidence.method && `Method: ${outcome.evidence.method}`,
    outcome.evidence.errorClass && `Error type: ${outcome.evidence.errorClass}`,
    outcome.evidence.detail && `Details: ${outcome.evidence.detail}`,
    `Occurrences: ${outcome.occurrenceCount}`,
    `Rule: ${outcome.ruleId}`,
  ].filter(Boolean).join('\n');
}

export const INSPECTION_LABELS: Record<PageInspectionScope, string> = {
  pending: 'In progress',
  dom_snapshot: 'Active page inspected',
  rendered_page: 'Page inspected',
  head_probe: 'HEAD probe',
  get_probe: 'GET probe',
  skipped: 'Inspection incomplete',
  restricted: 'Restricted',
};

export function scanPageKind(page: PageResult): ScanPageKind {
  if (page.kind) return page.kind;
  const isProbe = page.inspectionScope === 'head_probe' ||
    page.inspectionScope === 'get_probe' ||
    page.outcomes.some((outcome) => outcome.checkType === 'LinkProbe');
  return isProbe ? 'link_probe' : 'page';
}

type PageAttemptStatus = 'Inspected' | 'Restricted' | 'Redirected' | 'Failed' | 'Incomplete' | 'In progress';

function pageAttemptStatus(page: PageResult, changedUrl: boolean): PageAttemptStatus {
  const navigation = page.outcomes.filter((outcome) => outcome.checkType === 'RouteHealth');
  if (page.inspectionScope === 'restricted' || navigation.some((check) => check.status === 'RESTRICTED')) {
    return 'Restricted';
  }
  if (
    (page.responseStatus != null && page.responseStatus >= 400) ||
    navigation.some((check) => check.status === 'FAIL') ||
    page.outcomes.some((check) =>
      check.ruleId === 'soft-404-check' && check.status === 'FAIL' && check.category === 'HTTP_ERROR'
    )
  ) {
    return 'Failed';
  }
  if (page.inspectionScope === 'pending') return 'In progress';
  if (
    changedUrl ||
    (page.responseStatus != null && [301, 302, 303, 307, 308].includes(page.responseStatus))
  ) {
    return 'Redirected';
  }
  if (page.inspectionScope === 'rendered_page' || page.inspectionScope === 'dom_snapshot') {
    return 'Inspected';
  }
  return 'Incomplete';
}

export function summarizeScanPageAttempts(pages: PageResult[]) {
  const counts: Record<PageAttemptStatus, number> = {
    Inspected: 0,
    Restricted: 0,
    Redirected: 0,
    Failed: 0,
    Incomplete: 0,
    'In progress': 0,
  };
  const attempts = pages.filter((page) => scanPageKind(page) === 'page').map((page) => {
    const displayUrl = sanitizeScanDisplayUrl(page.displayUrl);
    const requestedUrl = page.requestedUrl ? sanitizeScanDisplayUrl(page.requestedUrl) : displayUrl;
    const status = pageAttemptStatus(page, requestedUrl !== displayUrl);
    counts[status] += 1;
    return {
      pageId: page.pageId,
      displayUrl,
      depth: page.depth,
      status,
      responseStatus: page.responseStatus,
      durationMs: page.durationMs,
      issueCount: page.outcomes.filter((outcome) => outcome.status === 'FAIL').length,
    };
  });

  const summary = [
    `${attempts.length} ${attempts.length === 1 ? 'page' : 'pages'} attempted`,
    `${counts.Inspected} inspected`,
    `${counts.Restricted} restricted`,
    `${counts.Redirected + counts.Failed} redirected/failed`,
    counts.Incomplete > 0 && `${counts.Incomplete} incomplete`,
    counts['In progress'] > 0 && `${counts['In progress']} in progress`,
  ].filter(Boolean).join(' · ');

  return { attempts, counts, summary };
}

export function buildCoverageDetails(
  pages: PageResult[],
  runEvents: CoverageEvent[]
): ScanCoverageDetail[] {
  const byPageId = new Map(pages.map((page) => [page.pageId, page]));
  const coveredChecks = new Set<string>();
  const details = new Map<string, ScanCoverageDetail>();

  const add = (detail: ScanCoverageDetail) => {
    const { count, ...context } = detail;
    const key = JSON.stringify(context);
    const existing = details.get(key);
    if (existing) existing.count += count;
    else details.set(key, detail);
  };

  const addEvent = (event: CoverageEvent, page?: PageResult) => {
    const restriction = RESTRICTION_REASONS.has(event.code);
    const matching = event.target ? page?.outcomes.filter((outcome) =>
      outcome.target === event.target &&
      outcome.status === (restriction ? 'RESTRICTED' : 'SKIPPED')
    ) : undefined;
    const outcome = matching?.length === 1 ? matching[0] : undefined;
    if (outcome) coveredChecks.add(outcome.id);
    add({
      pageId: page?.pageId ?? event.pageId,
      pageUrl: page?.displayUrl,
      target: event.target,
      reasonCode: event.code,
      status: outcome?.status === 'SKIPPED' ? 'SKIPPED' : restriction ? 'RESTRICTED' : 'LIMIT',
      checkRuleId: outcome?.ruleId,
      expected: outcome?.evidence.expected,
      observed: event.message,
      count: event.count,
    });
  };

  for (const page of pages) {
    for (const event of page.coverageEvents) addEvent(event, page);
  }
  for (const event of runEvents) addEvent(event, event.pageId ? byPageId.get(event.pageId) : undefined);

  for (const page of pages) {
    for (const outcome of page.outcomes) {
      if (coveredChecks.has(outcome.id) ||
          (outcome.status !== 'SKIPPED' && outcome.status !== 'RESTRICTED')) continue;
      add({
        pageId: page.pageId,
        pageUrl: outcome.pageUrl,
        target: outcome.target,
        checkRuleId: outcome.ruleId,
        status: outcome.status,
        expected: outcome.evidence.expected,
        observed: outcome.evidence.observed ?? 'No observation was saved for this check.',
        count: outcome.occurrenceCount,
      });
    }
  }
  return Array.from(details.values());
}
