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
  | 'link-probe';

export interface DomainProfile {
  id: DomainProfileId;
  version: string;
  label: string;
  description: string;
  checkIds: CheckRuleId[];
  severityDefaults: Record<IssueCategory, IssueSeverity>;
  blockedConcepts: string[];
  requireFormLabels: boolean;
}

export interface RouteRule {
  pattern: string;
  pageType: string;
  required?: boolean;
  isAuthGate?: boolean;
  allowProbeGetFallback?: boolean;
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
