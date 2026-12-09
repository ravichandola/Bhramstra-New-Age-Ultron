import type { DomainProfileId } from '../contracts';
import type { TargetProfile } from './types';

export const DEFAULT_FIXTURE_ORIGINS = [
  'http://127.0.0.1:4174',
  'http://localhost:4174',
];

export const LOCAL_FIXTURE_GENERIC_TARGET: TargetProfile = {
  id: 'local-fixture-generic',
  version: '1.0.0',
  label: 'QA Fixture · Generic',
  domainProfileId: 'generic',
  allowedOrigins: DEFAULT_FIXTURE_ORIGINS,
  approvedRoutes: [
    { pattern: '/', pageType: 'home', required: true },
    { pattern: '/about', pageType: 'info' },
    { pattern: '/spa', pageType: 'spa' },
    { pattern: '/spa/details', pageType: 'spa' },
    { pattern: '/delayed', pageType: 'delayed' },
    { pattern: '/missing-page', pageType: 'error-probe' },
    { pattern: '/server-error', pageType: 'error-probe', required: true },
    { pattern: '/soft-404', pageType: 'soft-404' },
    { pattern: '/public-redirect', pageType: 'redirect' },
    { pattern: '/private', pageType: 'auth-protected', isAuthGate: true },
    { pattern: '/login', pageType: 'auth-gate', isAuthGate: true },
    { pattern: '/auth-loop', pageType: 'auth-loop-probe' },
    { pattern: '/auth-loop-step', pageType: 'auth-loop-probe' },
    { pattern: '/runtime-error', pageType: 'runtime-error-probe' },
    { pattern: '/browser-issues', pageType: 'browser-issues-probe' },
    { pattern: '/network-issues', pageType: 'network-issues-probe' },
    { pattern: '/secure-headers', pageType: 'secure-headers-probe' },
    { pattern: '/a11y-issues', pageType: 'a11y-issues-probe' },
    { pattern: '/runtime-locations', pageType: 'runtime-locations-probe' },
    { pattern: '/layout-shift', pageType: 'layout-shift-probe' },
    { pattern: '/resilient', pageType: 'resilience-probe' },
    { pattern: '/fragile', pageType: 'resilience-probe' },
    { pattern: '/non-critical', pageType: 'resilience-probe' },
    { pattern: '/late-api', pageType: 'resilience-probe' },
    { pattern: '/heavy', pageType: 'throttle-probe' },
    { pattern: '/slow-spinner', pageType: 'throttle-probe' },
    { pattern: '/slow-document', pageType: 'throttle-probe' },
    { pattern: '/offline-fragile', pageType: 'offline-probe' },
    { pattern: '/offline-blank', pageType: 'offline-probe' },
    { pattern: '/offline-aware', pageType: 'offline-probe' },
    { pattern: '/slow-banner', pageType: 'throttle-probe' },
    { pattern: '/sensitive-leak', pageType: 'redaction-probe' },
    { pattern: '/bench/*', pageType: 'benchmark' },
  ],
  denyRoutePatterns: ['/admin/*', '/__fixture/*'],
  denyControlSelectors: [
    '[data-testid="banned-delete-link"]',
    '[data-testid="banned-signout-btn"]',
    '[data-testid="default-submit-btn"]',
    '[data-testid="external-submit-btn"]',
  ],
  authRedirectPaths: ['/login', '/signin'],
  allowedIdentityQueryKeys: ['page', 'view'],
  allowHashRoutes: false,
  readinessSelector: '[data-testid="app-ready"]',
  soft404Markers: {
    expectedMarkerSelectors: ['main', 'h1', '[data-testid="app-ready"]'],
    notFoundSelectors: ['[data-testid="app-not-found"]'],
    notFoundTextPatterns: ['page not found', '404 not found'],
  },
  requiredImagesByRoute: [],
  priceRulesByRoute: [],
  fixtureInteractions: [
    {
      id: 'open-help-dialog',
      routePattern: '/',
      controlSelector: '[data-testid="open-help-dialog"]',
      label: 'Open help dialog',
      kind: 'dialog',
      quickEligible: true,
      expectedEffect: { type: 'visible', selector: '[data-testid="help-dialog"]' },
      resetSelector: '[data-testid="close-help-dialog"]',
    },
    {
      id: 'dead-action-probe',
      routePattern: '/',
      controlSelector: '[data-testid="dead-action-btn"]',
      label: 'Dead action button check',
      kind: 'dead_button_probe',
      quickEligible: true,
      expectedEffect: { type: 'visible', selector: '[data-testid="dead-action-result"]' },
    },
    {
      id: 'duplicate-selector-probe',
      routePattern: '/',
      controlSelector: '.dup-action-btn',
      label: 'Duplicate selector control check',
      kind: 'tab',
      quickEligible: false,
      expectedEffect: { type: 'visible', selector: '[data-testid="dup-panel"]' },
    },
    {
      id: 'toggle-details-tab',
      routePattern: '/spa',
      controlSelector: '[data-testid="spa-tab-details"]',
      label: 'Switch SPA details tab',
      kind: 'tab',
      quickEligible: true,
      expectedEffect: {
        type: 'attribute',
        selector: '[data-testid="spa-tab-details"]',
        attr: 'aria-selected',
        value: 'true',
      },
    },
  ],
};

export const LOCAL_FIXTURE_ECOMMERCE_TARGET: TargetProfile = {
  id: 'local-fixture-ecommerce',
  version: '1.0.0',
  label: 'QA Fixture · E-commerce',
  domainProfileId: 'ecommerce',
  allowedOrigins: DEFAULT_FIXTURE_ORIGINS,
  approvedRoutes: [
    { pattern: '/ecommerce/catalog', pageType: 'catalog', required: true },
    { pattern: '/ecommerce/products/:slug', pageType: 'product', required: true },
    { pattern: '/ecommerce/search', pageType: 'search' },
    { pattern: '/ecommerce/cart', pageType: 'cart' },
    { pattern: '/about', pageType: 'info' },
  ],
  denyRoutePatterns: ['/ecommerce/checkout', '/ecommerce/payment', '/admin/*', '/__fixture/*'],
  denyControlSelectors: [
    '[data-testid="checkout-pay-btn"]',
    '[data-testid="delete-account-btn"]',
    '[data-testid="banned-signout-btn"]',
  ],
  authRedirectPaths: ['/login', '/signin'],
  allowedIdentityQueryKeys: ['q', 'category', 'page'],
  allowHashRoutes: false,
  readinessSelector: '[data-testid="app-ready"]',
  soft404Markers: {
    expectedMarkerSelectors: ['main', 'h1'],
    notFoundSelectors: ['[data-testid="app-not-found"]'],
    notFoundTextPatterns: ['page not found', 'product not found'],
  },
  requiredImagesByRoute: [
    {
      routePattern: '/ecommerce/products/:slug',
      selector: '[data-testid="product-image"]',
      description: 'Required product hero image',
    },
  ],
  priceRulesByRoute: [
    {
      routePattern: '/ecommerce/products/:slug',
      selector: '[data-testid="product-price"]',
    },
  ],
  searchFixture: {
    routePattern: '/ecommerce/catalog',
    searchUrl: '/ecommerce/search',
    queryParam: 'q',
    knownQuery: 'laptop',
    expectedResultSelector: '[data-testid="search-result-SKU-101"]',
    emptyQuery: 'no-match-xyz',
    emptyStateSelector: '[data-testid="search-empty-state"]',
  },
  fixtureInteractions: [
    {
      id: 'filter-in-stock',
      routePattern: '/ecommerce/catalog',
      controlSelector: '[data-testid="filter-instock-btn"]',
      label: 'Filter in-stock products',
      kind: 'filter',
      quickEligible: true,
      expectedEffect: {
        type: 'attribute',
        selector: '[data-testid="filter-instock-btn"]',
        attr: 'aria-pressed',
        value: 'true',
      },
    },
    {
      id: 'open-cart-drawer',
      routePattern: '/ecommerce/catalog',
      controlSelector: '[data-testid="open-cart-drawer"]',
      label: 'Open cart drawer',
      kind: 'cart_drawer',
      quickEligible: true,
      expectedEffect: { type: 'visible', selector: '[data-testid="cart-drawer"]' },
      resetSelector: '[data-testid="close-cart-drawer"]',
    },
    {
      id: 'add-to-cart-simulated',
      routePattern: '/ecommerce/products/:slug',
      controlSelector: '[data-testid="sim-add-to-cart"]',
      label: 'Add to simulated fixture cart',
      kind: 'add_to_cart_simulated',
      quickEligible: true,
      expectedEffect: {
        type: 'text_contains',
        selector: '[data-testid="cart-badge"]',
        text: '1',
      },
    },
  ],
};

export const LOCAL_FIXTURE_BANKING_TARGET: TargetProfile = {
  id: 'local-fixture-banking',
  version: '1.0.0',
  label: 'QA Fixture · Banking',
  domainProfileId: 'banking',
  allowedOrigins: DEFAULT_FIXTURE_ORIGINS,
  approvedRoutes: [
    { pattern: '/banking/overview', pageType: 'banking-public', required: true },
    { pattern: '/banking/policy', pageType: 'policy' },
    { pattern: '/banking/accounts', pageType: 'banking-authenticated', isAuthGate: true },
    { pattern: '/login', pageType: 'auth-gate', isAuthGate: true },
  ],
  denyRoutePatterns: ['/banking/transfer', '/banking/bill-pay', '/admin/*', '/__fixture/*'],
  denyControlSelectors: [
    '[data-testid="transfer-submit-btn"]',
    '[data-testid="billpay-submit-btn"]',
    '[data-testid="pin-submit-btn"]',
    '[data-testid="banned-signout-btn"]',
  ],
  authRedirectPaths: ['/login', '/signin'],
  allowedIdentityQueryKeys: ['tab'],
  allowHashRoutes: false,
  readinessSelector: '[data-testid="app-ready"]',
  soft404Markers: {
    expectedMarkerSelectors: ['main', 'h1'],
    notFoundSelectors: ['[data-testid="app-not-found"]'],
    notFoundTextPatterns: ['page not found'],
  },
  requiredImagesByRoute: [],
  priceRulesByRoute: [],
  fixtureInteractions: [
    {
      id: 'open-rate-disclosure',
      routePattern: '/banking/overview',
      controlSelector: '[data-testid="open-rate-disclosure"]',
      label: 'Open rate disclosure accordion',
      kind: 'accordion',
      quickEligible: true,
      expectedEffect: {
        type: 'visible',
        selector: '[data-testid="rate-disclosure-panel"]',
      },
    },
  ],
};

export const BUILTIN_TARGET_PROFILES: TargetProfile[] = [
  LOCAL_FIXTURE_GENERIC_TARGET,
  LOCAL_FIXTURE_ECOMMERCE_TARGET,
  LOCAL_FIXTURE_BANKING_TARGET,
];

export function cloneTargetWithOrigin(
  target: TargetProfile,
  extraOrigins: string[]
): TargetProfile {
  const merged = Array.from(new Set([...target.allowedOrigins, ...extraOrigins]));
  return {
    ...target,
    allowedOrigins: merged,
  };
}

export function getTargetProfile(
  targetId: string | undefined,
  extraOrigins: string[] = []
): TargetProfile | null {
  if (!targetId) return null;
  const found = BUILTIN_TARGET_PROFILES.find((t) => t.id === targetId) ?? null;
  if (!found) return null;
  return extraOrigins.length > 0 ? cloneTargetWithOrigin(found, extraOrigins) : found;
}

export function listTargetProfiles(domainProfileId?: DomainProfileId): TargetProfile[] {
  if (!domainProfileId) return BUILTIN_TARGET_PROFILES;
  return BUILTIN_TARGET_PROFILES.filter((t) => t.domainProfileId === domainProfileId);
}

export function matchesRoutePattern(pathname: string, pattern: string): boolean {
  const cleanPath =
    pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname || '/';
  const cleanPattern =
    pattern.length > 1 && pattern.endsWith('/') ? pattern.slice(0, -1) : pattern || '/';

  if (cleanPattern === cleanPath) return true;

  if (cleanPattern.endsWith('/*')) {
    const prefix = cleanPattern.slice(0, -2);
    return cleanPath === prefix || cleanPath.startsWith(`${prefix}/`);
  }

  if (cleanPattern.endsWith('*')) {
    const prefix = cleanPattern.slice(0, -1);
    return cleanPath.startsWith(prefix);
  }

  const pathParts = cleanPath.split('/');
  const patternParts = cleanPattern.split('/');
  if (pathParts.length !== patternParts.length) return false;

  for (let i = 0; i < patternParts.length; i += 1) {
    const pat = patternParts[i]!;
    const seg = pathParts[i]!;
    if (pat.startsWith(':')) {
      if (!seg) return false;
      continue;
    }
    if (pat !== seg) return false;
  }
  return true;
}

export function isDeniedRoute(pathname: string, target: TargetProfile): boolean {
  return target.denyRoutePatterns.some((pat) => matchesRoutePattern(pathname, pat));
}

export function matchApprovedRoute(
  pathname: string,
  target: TargetProfile
): TargetProfile['approvedRoutes'][number] | null {
  if (isDeniedRoute(pathname, target)) return null;
  return (
    target.approvedRoutes.find((r) => matchesRoutePattern(pathname, r.pattern)) ?? null
  );
}

export function isApprovedOrigin(origin: string, target: TargetProfile): boolean {
  return target.allowedOrigins.includes(origin);
}

export function matchTargetProfileForUrl(
  rawUrl: string,
  preferredDomainId?: DomainProfileId,
  extraOrigins: string[] = []
): TargetProfile | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const candidates = BUILTIN_TARGET_PROFILES.map((t) =>
    extraOrigins.length > 0 ? cloneTargetWithOrigin(t, extraOrigins) : t
  ).filter((t) => isApprovedOrigin(parsed.origin, t));

  if (candidates.length === 0) return null;

  if (preferredDomainId) {
    const domainExact = candidates.find(
      (t) =>
        t.domainProfileId === preferredDomainId &&
        matchApprovedRoute(parsed.pathname || '/', t) !== null
    );
    if (domainExact) return domainExact;
  }

  const routeExact = candidates.find(
    (t) => matchApprovedRoute(parsed.pathname || '/', t) !== null
  );
  if (routeExact) return routeExact;

  if (preferredDomainId) {
    const domainFallback = candidates.find((t) => t.domainProfileId === preferredDomainId);
    if (domainFallback) return domainFallback;
  }

  return candidates[0] ?? null;
}

export function findQuickEligibleFixtureRule(
  pathname: string,
  target: TargetProfile | null
) {
  if (!target) return null;
  if (isDeniedRoute(pathname, target)) return null;
  return (
    target.fixtureInteractions.find(
      (rule) =>
        rule.quickEligible &&
        matchesRoutePattern(pathname, rule.routePattern) &&
        !target.denyControlSelectors.includes(rule.controlSelector)
    ) ?? null
  );
}

export function createReadonlySeedTargetProfile(
  seedUrl: string,
  domainProfileId: DomainProfileId
): TargetProfile | null {
  let parsed: URL;
  try {
    parsed = new URL(seedUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  return {
    id: `readonly-seed-${domainProfileId}`,
    version: '1.0.0',
    label: `Read-only seed (${parsed.origin})`,
    domainProfileId,
    allowedOrigins: [parsed.origin],
    approvedRoutes: [
      { pattern: '/', pageType: 'seed', required: true },
      { pattern: '/*', pageType: 'public-readonly' },
    ],
    denyRoutePatterns: [
      '/checkout*',
      '/cart*',
      '/gp/cart*',
      '/gp/buy*',
      '/ap/*',
      '/pay*',
      '/payment*',
      '/login*',
      '/signin*',
      '/signout*',
      '/sign-out*',
      '/logout*',
      '/account*',
      '/admin*',
      '/transfer*',
      '/bill-pay*',
      '/billpay*',
      '/__fixture/*',
    ],
    denyControlSelectors: ['button[type="submit"]', 'input[type="submit"]', '[form]'],
    authRedirectPaths: ['/login', '/signin', '/ap/signin'],
    allowedIdentityQueryKeys: ['page', 'q', 'k', 'category'],
    allowHashRoutes: false,
    soft404Markers: {
      expectedMarkerSelectors: ['main', 'h1'],
      notFoundSelectors: ['[data-testid="app-not-found"]'],
      notFoundTextPatterns: ['page not found', '404 not found'],
    },
    requiredImagesByRoute: [],
    priceRulesByRoute: [],
    fixtureInteractions: [],
  };
}
