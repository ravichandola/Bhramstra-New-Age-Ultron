import type { PageVitalsRecord } from '../features/metrics/webVitalsTypes';

export const SCAN_SCHEMA_VERSION = 1;

export type ScanMode = 'quick' | 'deep';

export type QuickPreset = 'current_page' | 'page_plus_links';

export type DomainProfileId = 'generic' | 'ecommerce' | 'banking';

export type DeepPageBudget = 5 | 15;

export type ScanRunStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'cancelled'
  | 'failed'
  | 'interrupted';

export type CheckStatus = 'PASS' | 'FAIL' | 'SKIPPED' | 'RESTRICTED';

export type CheckType =
  | 'RouteHealth'
  | 'ImageLoaded'
  | 'ElementLabelled'
  | 'TextMatches'
  | 'ExpectedUiState'
  | 'RuntimeTelemetry'
  | 'PerformanceBudget'
  | 'BrowserIssue'
  | 'NetworkBudget'
  | 'SecurityHeader'
  | 'Accessibility'
  | 'FaultInjection'
  | 'Throttling'
  | 'ConnectionLoss'
  | 'LinkProbe';

export type IssueSeverity = 'high' | 'medium' | 'low';

export type IssueCategory =
  | 'HTTP_ERROR'
  | 'CONSOLE_ERROR'
  | 'BROKEN_IMAGE'
  | 'DEAD_BUTTON'
  | 'DOMAIN_RULE_VIOLATION'
  | 'PERFORMANCE_BUDGET'
  | 'BROWSER_ISSUE'
  | 'NETWORK_BUDGET'
  | 'SECURITY_HEADER'
  | 'A11Y_VIOLATION'
  | 'FAULT_HANDLING'
  | 'SLOW_NETWORK'
  | 'OFFLINE_HANDLING';

export type CoverageReasonCode =
  | 'unsupported_tab'
  | 'missing_host_permission'
  | 'tab_navigated'
  | 'tab_closed'
  | 'frame_mismatch'
  | 'deadline_exceeded'
  | 'inspection_incomplete'
  | 'dom_checks_skipped'
  | 'readiness_not_observed'
  | 'collection_limit'
  | 'page_limit_reached'
  | 'user_cancelled'
  | 'runner_unavailable'
  | 'runner_restarted'
  | 'recording_active_conflict'
  | 'iframe_not_covered'
  | 'shadow_dom_not_covered'
  | 'lazy_image_pending'
  | 'image_load_pending'
  | 'placeholder_image'
  | 'external_origin'
  | 'auth_redirect'
  | 'restricted_operation'
  | 'unconfigured_control'
  | 'ambiguous_selector'
  | 'detached_element'
  | 'blocked_request'
  | 'probe_head_fallback_disabled'
  | 'probe_restricted'
  | 'missing_target_rule'
  | 'cdp_unavailable'
  | 'cdp_domain_unsupported'
  | 'resilience_skipped'
  | 'resilience_unavailable'
  | 'throttling_skipped'
  | 'throttling_unavailable'
  | 'offline_skipped'
  | 'offline_unavailable';

/**
 * Browser diagnostics that Deep scan can add on top of the DOM and HTTP checks. Each flag turns off
 * one group of CDP-based checks (and their data collection). Console and exception findings are
 * always on. Omitted flags default to enabled so older requests keep working.
 */
export interface ScanDiagnostics {
  /** DOM size, event listeners and unused JS/CSS budgets. */
  performance: boolean;
  /** Issues Chrome itself reports: CSP, mixed content, cookies, CORS, deprecations. */
  browserIssues: boolean;
  /** Security response headers and heavy, uncompressed, uncached or slow responses. */
  network: boolean;
  /** Accessibility tree: names, alt text, headings and landmarks. */
  accessibility: boolean;
}

export const DEFAULT_SCAN_DIAGNOSTICS: ScanDiagnostics = {
  performance: true,
  browserIssues: true,
  network: true,
  accessibility: true,
};

export function resolveScanDiagnostics(input?: Partial<ScanDiagnostics> | null): ScanDiagnostics {
  return {
    performance: input?.performance !== false,
    browserIssues: input?.browserIssues !== false,
    network: input?.network !== false,
    accessibility: input?.accessibility !== false,
  };
}

/**
 * Failures the Deep scan can simulate for a first-party API request while reloading a page.
 * Both work without a real response, so nothing reaches the server and the GET/HEAD-only
 * network policy is untouched. `empty_body` answers HTTP 200 with nothing, which breaks code that
 * parses JSON without checking. A timeout kind was considered and left out: a request that hangs
 * and then fails is the same to the page as `network_error`.
 */
export type FaultKind = 'http_500' | 'network_error' | 'empty_body';

export const FAULT_KINDS: readonly FaultKind[] = ['http_500', 'network_error', 'empty_body'];

/** Opt-in resilience testing. Absent or an empty `faults` list means it is off. */
export interface ScanResilience {
  faults: FaultKind[];
}

/** Extra time a Deep scan gets when resilience testing is on: it reloads pages with simulated failures. */
export const RESILIENCE_EXTRA_DEADLINE_MS = 30_000;

/**
 * Slow-connection profiles the Deep scan can reload pages under. Numbers live in one table so a
 * profile can be tuned or added without touching the pass itself.
 */
export type ThrottleProfileId = 'slow_4g';

export const THROTTLE_PROFILE_IDS: readonly ThrottleProfileId[] = ['slow_4g'];

export interface ThrottleProfile {
  /** Added round-trip delay in milliseconds. */
  latencyMs: number;
  /** Bytes per second, both directions. */
  throughputBytesPerSecond: number;
  /** CPU slowdown factor; 4 means four times slower. */
  cpuSlowdown: number;
}

export const THROTTLE_PROFILES: Record<ThrottleProfileId, ThrottleProfile> = {
  // Lighthouse's "Slow 4G": 150 ms round trip, 1.6 Mbit/s (200 KB/s), CPU 4x slower.
  slow_4g: { latencyMs: 150, throughputBytesPerSecond: 200_000, cpuSlowdown: 4 },
};

/** Opt-in slow-network testing. Absent or an empty `profiles` list means it is off. */
export interface ScanThrottling {
  profiles: ThrottleProfileId[];
}

/** Extra time a Deep scan gets when slow-network testing is on: it reloads pages under throttling. */
export const THROTTLE_EXTRA_DEADLINE_MS = 30_000;

/**
 * Longest a throttled page load may take before the scan stops waiting. A page that has still not
 * started to load by then is reported as a slow page, not skipped.
 */
export const THROTTLE_LOAD_LIMIT_MS = 15_000;

/** Pages (in crawl order) that get a throttled reload, to keep the cost bounded. */
export const THROTTLE_MAX_PAGES = 5;

/** Extra time a Deep scan gets when the connection-loss test is on: it loads pages once more and waits. */
export const OFFLINE_EXTRA_DEADLINE_MS = 30_000;

/** Pages (in crawl order) that get a connection-loss check, to keep the cost bounded. */
export const OFFLINE_MAX_PAGES = 5;

/** How long the page is watched after the connection is cut. */
export const OFFLINE_OBSERVE_MS = 3000;

export interface ScanRequest {
  requestId: string;
  mode: ScanMode;
  targetUrl: string;
  domainProfileId: DomainProfileId;
  targetProfileId?: string;
  quickPreset?: QuickPreset;
  maxLinkProbes?: number;
  checkFixtureControl?: boolean;
  maxPages?: number;
  maxDepth?: number;
  checkInteractions?: boolean;
  diagnostics?: Partial<ScanDiagnostics>;
  resilience?: ScanResilience;
  throttling?: ScanThrottling;
  /** Opt-in: cut the connection after a page has loaded and watch what the page does. */
  checkOffline?: boolean;
  windowId?: number;
  /** Deep scan: start signed in with the login saved for this site, if there is one. */
  useSavedLogin?: boolean;
  /** Deep scan: other origins the app reads its data from. GET and HEAD only; never crawled. */
  apiOrigins?: string[];
  /** Deep scan: pages of the site to inspect even when no link leads to them. */
  extraPaths?: string[];
}

export interface NormalizedScanBudgets {
  maxPages: number;
  maxDepth: number;
  maxLinkProbes: number;
  deadlineMs: number;
}

export interface CheckEvidence {
  expected?: string;
  observed?: string;
  statusCode?: number;
  errorClass?: string;
  detail?: string;
  method?: string;
}

export interface CheckOutcome {
  id: string;
  ruleId: string;
  checkType: CheckType;
  status: CheckStatus;
  category?: IssueCategory;
  severity?: IssueSeverity;
  pageId: string;
  pageUrl: string;
  target: string;
  evidence: CheckEvidence;
  occurrenceCount: number;
}

export interface CoverageEvent {
  code: CoverageReasonCode;
  message: string;
  pageId?: string;
  target?: string;
  count: number;
}

export type PageInspectionScope =
  | 'pending'
  | 'dom_snapshot'
  | 'rendered_page'
  | 'head_probe'
  | 'get_probe'
  | 'skipped'
  | 'restricted';

export type ScanPageKind = 'page' | 'link_probe';

export interface PageResult {
  pageId: string;
  displayUrl: string;
  requestedUrl?: string;
  kind?: ScanPageKind;
  depth: number;
  sourcePageId?: string;
  responseStatus?: number | null;
  inspectionScope: PageInspectionScope;
  durationMs: number;
  startedAt: number;
  outcomes: CheckOutcome[];
  coverageEvents: CoverageEvent[];
  vitals?: PageVitalsRecord;
}

export interface ScanProgress {
  attemptedPages: number;
  maxPages: number;
  probedLinks: number;
  maxLinkProbes: number;
  currentCheck: string;
}

export interface ScanRun {
  schemaVersion: number;
  runId: string;
  requestId: string;
  windowId?: number;
  tabId?: number;
  mode: ScanMode;
  deepRunner?: 'playwright' | 'browser';
  quickPreset?: QuickPreset;
  sanitizedTarget: string;
  origin: string;
  domainProfileId: DomainProfileId;
  domainProfileVersion: string;
  targetProfileId?: string;
  targetProfileVersion?: string;
  status: ScanRunStatus;
  sequence: number;
  startedAt: number;
  updatedAt: number;
  deadlineAt: number;
  finishedAt: number | null;
  progress: ScanProgress;
  terminalReason?: string;
  errorMessage?: string;
  pages: PageResult[];
  coverageEvents: CoverageEvent[];
}

export type ScanCompleteness = 'complete' | 'partial' | 'failed';

export interface ScanSummary {
  attemptedPages: number;
  maxPages: number;
  inspectedPages: number;
  restrictedPages: number;
  incompletePages: number;
  pendingPages: number;
  unrecordedPages: number;
  probedLinks: number;
  reachableLinks: number;
  passedChecks: number;
  failedChecks: number;
  skippedChecks: number;
  restrictedChecks: number;
  passRatePct: number | null;
  completeness: ScanCompleteness;
}

export interface ScanReportPage extends PageResult {
  kind: ScanPageKind;
  sourcePageUrl?: string;
  checkCounts: Record<CheckStatus, number>;
}

export interface ScanCoverageDetail {
  pageId?: string;
  pageUrl?: string;
  target?: string;
  reasonCode?: CoverageReasonCode;
  checkRuleId?: string;
  status: 'SKIPPED' | 'RESTRICTED' | 'LIMIT';
  expected?: string;
  observed: string;
  count: number;
}

/**
 * A report-level issue. When the same finding (same category, rule, target, expectation and
 * observation) occurs on several pages, those occurrences are merged into one issue.
 * `pageUrl` is the first affected page; per-page outcomes still hold every occurrence.
 */
export interface ScanIssue extends CheckOutcome {
  /** Distinct affected page URLs (capped), present only when more than one page is affected. */
  affectedPages?: string[];
  /** Total number of distinct affected pages, present only when more than one is affected. */
  affectedPageCount?: number;
}

export interface ScanReport {
  schemaVersion: number;
  generatedAt: number;
  run: {
    runId: string;
    mode: ScanMode;
    quickPreset?: QuickPreset;
    sanitizedTarget: string;
    origin: string;
    domainProfileId: DomainProfileId;
    domainProfileVersion: string;
    targetProfileId?: string;
    targetProfileVersion?: string;
    status: ScanRunStatus;
    completeness: ScanCompleteness;
    terminalReason?: string;
    startedAt: number;
    finishedAt: number | null;
    durationMs: number;
  };
  summary: ScanSummary;
  pages: ScanReportPage[];
  issues: ScanIssue[];
  coverageReasons: CoverageEvent[];
  coverageDetails: ScanCoverageDetail[];
}

// DOM Snapshot observations shared between extension content script and Playwright page.evaluate

export interface SnapshotLink {
  displayUrl: string;
  pathname: string;
  origin: string;
  sameOrigin: boolean;
  text: string;
  selector: string;
  isDownloadOrAction: boolean;
  hasCredentials: boolean;
  unsupportedScheme: boolean;
}

export interface SnapshotImage {
  selector: string;
  alt: string;
  hasSrc: boolean;
  srcSanitized: string;
  visible: boolean;
  complete: boolean;
  naturalWidth: number;
  loadingAttr: string;
  isLazyPending: boolean;
  loadFailed: boolean;
  role: string | null;
}

export interface SnapshotFormControl {
  selector: string;
  tagName: string;
  inputType: string;
  role: string | null;
  visible: boolean;
  disabled: boolean;
  required: boolean;
  ariaRequired: boolean;
  hasAssociatedLabel: boolean;
  hasAriaLabel: boolean;
  hasAriaLabelledByResolved: boolean;
  hasPlaceholderOnly: boolean;
  accessibleName: string;
  validationMessageVisible: string | null;
  autocomplete: string | null;
}

export interface SnapshotInteractiveControl {
  selector: string;
  tagName: string;
  role: string | null;
  effectiveType: string;
  accessibleName: string;
  ariaLabel: string | null;
  dataAction: string | null;
  formId: string | null;
  formAction: string | null;
  hrefPathname: string | null;
  hasHref: boolean;
  visible: boolean;
  enabled: boolean;
  uniqueSelector: boolean;
  matchCount: number;
  isFormSubmitCandidate: boolean;
}

export interface SnapshotTextMarker {
  selector: string;
  text: string;
  visible: boolean;
}

export interface DomSnapshot {
  schemaVersion: number;
  capturedAt: number;
  isTopFrame: boolean;
  documentUrl: string;
  origin: string;
  pathname: string;
  title: string;
  iframeCount: number;
  shadowRootCount: number;
  links: SnapshotLink[];
  images: SnapshotImage[];
  formControls: SnapshotFormControl[];
  interactiveControls: SnapshotInteractiveControl[];
  markers: SnapshotTextMarker[];
  truncated: {
    links: boolean;
    images: boolean;
    formControls: boolean;
    interactiveControls: boolean;
  };
  timedOutInCollector: boolean;
  linkProbeCandidates?: string[];
}

export interface SnapshotCollectorOptions {
  budgetMs?: number;
  maxLinks?: number;
  maxImages?: number;
  maxFormControls?: number;
  maxInteractiveControls?: number;
  maxMarkers?: number;
  markerSelectors?: string[];
  allowedQueryKeys?: string[];
  allowHashRoutes?: boolean;
}

export type ExpectedUiEffect =
  | { type: 'visible'; selector: string }
  | { type: 'attribute'; selector: string; attr: string; value: string }
  | { type: 'text_contains'; selector: string; text: string }
  | { type: 'route'; pathname: string };

export interface FixtureActionRule {
  id: string;
  routePattern: string;
  controlSelector: string;
  label: string;
  kind:
    | 'dialog'
    | 'tab'
    | 'accordion'
    | 'filter'
    | 'cart_drawer'
    | 'add_to_cart_simulated'
    | 'navigation'
    | 'dead_button_probe';
  quickEligible: boolean;
  expectedEffect: ExpectedUiEffect;
  resetSelector?: string;
  fillInputSelector?: string;
  fillInputValue?: string;
}

export interface FixtureActionExecutionResult {
  executed: boolean;
  passed: boolean;
  status: CheckStatus;
  reasonCode?: CoverageReasonCode;
  method: 'DOM activation' | 'Browser interaction';
  observed: string;
  expected: string;
  sanitizedTarget: string;
}

export interface ActiveTabInfo {
  supported: boolean;
  tabId?: number;
  windowId?: number;
  documentId?: string;
  url?: string;
  sanitizedUrl?: string;
  origin?: string;
  pathname?: string;
  reason?: string;
}

export interface CompanionHealth {
  ok: boolean;
  protocolVersion: number;
  status: 'ready' | 'unavailable';
  baseUrl?: string;
  autoStarted?: boolean;
  installCommand?: string;
  allowedOrigins?: string[];
  allowPublicReadonly?: boolean;
  /** What this companion can run beyond the basics, for example `table-checks`. Absent on older companions. */
  capabilities?: string[];
  error?: string;
}

export interface CompanionSettings {
  baseUrl: string;
  pairingToken: string;
}

export const TERMINAL_SCAN_STATUSES: ReadonlySet<ScanRunStatus> = new Set([
  'completed',
  'partial',
  'cancelled',
  'failed',
  'interrupted',
]);

export function isTerminalScanStatus(status: ScanRunStatus): boolean {
  return TERMINAL_SCAN_STATUSES.has(status);
}

export const QUICK_DEFAULT_DEADLINE_MS = 5_000;
export const DEEP_DEFAULT_DEADLINE_MS = 55_000;
export const DEFAULT_COMPANION_URL = 'http://127.0.0.1:4179';

export function clampScanBudgets(request: ScanRequest): NormalizedScanBudgets {
  if (request.mode === 'quick') {
    const requestedProbes =
      request.quickPreset === 'page_plus_links'
        ? (request.maxLinkProbes ?? 4)
        : 0;
    return {
      maxPages: 1,
      maxDepth: 0,
      maxLinkProbes: Math.max(0, Math.min(4, Math.floor(requestedProbes))),
      deadlineMs: QUICK_DEFAULT_DEADLINE_MS,
    };
  }

  const rawMaxPages = request.maxPages ?? 5;
  const maxPages = Math.max(1, Math.min(15, Math.floor(rawMaxPages)));
  const rawMaxDepth = request.maxDepth ?? 3;
  const maxDepth = Math.max(0, Math.min(4, Math.floor(rawMaxDepth)));
  return {
    maxPages,
    maxDepth,
    maxLinkProbes: 0,
    deadlineMs:
      DEEP_DEFAULT_DEADLINE_MS +
      ((request.resilience?.faults.length ?? 0) > 0 ? RESILIENCE_EXTRA_DEADLINE_MS : 0) +
      ((request.throttling?.profiles.length ?? 0) > 0 ? THROTTLE_EXTRA_DEADLINE_MS : 0) +
      (request.checkOffline === true ? OFFLINE_EXTRA_DEADLINE_MS : 0),
  };
}
