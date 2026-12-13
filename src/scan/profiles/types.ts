import type {
  DomainProfileId,
  FixtureActionRule,
  IssueCategory,
  IssueSeverity,
} from '../contracts';

export type CheckRuleId =
  | 'route-health'
  | 'image-loaded'
  | 'form-input-labelled'
  | 'ecommerce-price-valid'
  | 'ecommerce-search-expectation'
  | 'soft-404-check'
  | 'banking-auth-telemetry'
  | 'expected-ui-state'
  | 'runtime-console-error'
  | 'runtime-http-error'
  | 'link-probe'
  | 'perf-dom-size'
  | 'perf-event-listeners'
  | 'perf-unused-js'
  | 'perf-unused-css'
  | 'perf-layout-shift'
  | 'browser-audit-issue'
  | 'network-asset-budget'
  | 'security-header'
  | 'ax-name'
  | 'ax-image-alt'
  | 'ax-heading'
  | 'ax-landmark'
  | 'fault-exception'
  | 'fault-content-loss'
  | 'fault-handled'
  | 'slow-load'
  | 'slow-stuck'
  | 'slow-layout-shift'
  | 'slow-ok'
  | 'offline-exception'
  | 'offline-content-loss'
  | 'offline-handled';

/** Thresholds for CDP-derived performance checks. `warn` yields a low finding, `fail` a domain-severity finding. */
export interface PerfBudget {
  domNodes: { warn: number; fail: number };
  jsEventListeners: { fail: number };
  /** Percent (0-100) of unused bytes; only evaluated when total bytes >= minBytes. */
  unusedJsPercent: { fail: number; minBytes: number };
  unusedCssPercent: { fail: number; minBytes: number };
  /** Transfer size above which a single response is flagged as heavy. */
  heavyAssetBytes: number;
  /** Text responses at least this large must be compressed. */
  uncompressedTextBytes: number;
  /** Static assets at least this large must carry cache headers. */
  uncachedStaticBytes: number;
  /** Cumulative Layout Shift: warn at the "needs improvement" line, fail at "poor". */
  cumulativeLayoutShift: { warn: number; fail: number };
  /** Request duration (start to finish) above which a response is flagged slow. */
  slowRequestMs: number;
}

export interface DomainProfile {
  id: DomainProfileId;
  version: string;
  label: string;
  description: string;
  checkIds: CheckRuleId[];
  severityDefaults: Record<IssueCategory, IssueSeverity>;
  blockedConcepts: string[];
  requireFormLabels: boolean;
  perfBudget: PerfBudget;
}

export interface RouteRule {
  pattern: string;
  pageType: string;
  required?: boolean;
  isAuthGate?: boolean;
}

export interface RequiredImageRule {
  routePattern: string;
  selector: string;
  description: string;
}

export interface PriceRule {
  routePattern: string;
  selector: string;
}

export interface SearchFixtureRule {
  routePattern: string;
  searchUrl: string;
  queryParam: string;
  knownQuery: string;
  expectedResultSelector: string;
  emptyQuery: string;
  emptyStateSelector: string;
}

export interface TargetProfile {
  id: string;
  version: string;
  label: string;
  domainProfileId: DomainProfileId;
  allowedOrigins: string[];
  /** Origins the pages may read data from (GET and HEAD) without being crawled themselves. */
  apiOrigins?: string[];
  approvedRoutes: RouteRule[];
  denyRoutePatterns: string[];
  denyControlSelectors: string[];
  authRedirectPaths: string[];
  allowedIdentityQueryKeys: string[];
  allowHashRoutes: boolean;
  readinessSelector?: string;
  soft404Markers: {
    expectedMarkerSelectors: string[];
    notFoundSelectors: string[];
    notFoundTextPatterns: string[];
  };
  requiredImagesByRoute: RequiredImageRule[];
  priceRulesByRoute: PriceRule[];
  searchFixture?: SearchFixtureRule;
  fixtureInteractions: FixtureActionRule[];
}
