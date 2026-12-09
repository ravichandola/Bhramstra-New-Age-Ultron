import type { DomainProfileId } from '../contracts';
import type { DomainProfile, PerfBudget } from './types';

export const DEFAULT_PERF_BUDGET: PerfBudget = {
  domNodes: { warn: 1500, fail: 3000 },
  jsEventListeners: { fail: 1000 },
  unusedJsPercent: { fail: 60, minBytes: 100_000 },
  unusedCssPercent: { fail: 70, minBytes: 50_000 },
  heavyAssetBytes: 1_000_000,
  uncompressedTextBytes: 20_000,
  uncachedStaticBytes: 50_000,
  slowRequestMs: 3_000,
  cumulativeLayoutShift: { warn: 0.1, fail: 0.25 },
};

export const GENERIC_DOMAIN_PROFILE: DomainProfile = {
  id: 'generic',
  version: '1.0.0',
  label: 'Generic',
  description:
    'Route and image health, visible controls, labelled inputs, and approved UI-only transitions.',
  checkIds: [
    'route-health',
    'image-loaded',
    'form-input-labelled',
    'soft-404-check',
    'expected-ui-state',
    'runtime-console-error',
    'runtime-http-error',
    'link-probe',
  ],
  severityDefaults: {
    HTTP_ERROR: 'high',
    CONSOLE_ERROR: 'medium',
    BROKEN_IMAGE: 'low',
    DEAD_BUTTON: 'medium',
    DOMAIN_RULE_VIOLATION: 'medium',
    PERFORMANCE_BUDGET: 'medium',
    BROWSER_ISSUE: 'medium',
    NETWORK_BUDGET: 'low',
    SECURITY_HEADER: 'high',
    A11Y_VIOLATION: 'medium',
    FAULT_HANDLING: 'medium',
    SLOW_NETWORK: 'medium',
    OFFLINE_HANDLING: 'medium',
  },
  blockedConcepts: [
    'sign-out',
    'sign out',
    'signout',
    'logout',
    'log out',
    'delete-account',
    'delete account',
    'remove account',
    'download',
    'submit',
  ],
  requireFormLabels: true,
  perfBudget: DEFAULT_PERF_BUDGET,
};

export const ECOMMERCE_DOMAIN_PROFILE: DomainProfile = {
  id: 'ecommerce',
  version: '1.0.0',
  label: 'E-commerce',
  description:
    'Category and product pages, required product images, valid price tokens, and search fixtures.',
  checkIds: [
    'route-health',
    'image-loaded',
    'form-input-labelled',
    'ecommerce-price-valid',
    'ecommerce-search-expectation',
    'soft-404-check',
    'expected-ui-state',
    'runtime-console-error',
    'runtime-http-error',
    'link-probe',
  ],
  severityDefaults: {
    HTTP_ERROR: 'high',
    CONSOLE_ERROR: 'medium',
    BROKEN_IMAGE: 'medium',
    DEAD_BUTTON: 'medium',
    DOMAIN_RULE_VIOLATION: 'medium',
    PERFORMANCE_BUDGET: 'medium',
    BROWSER_ISSUE: 'medium',
    NETWORK_BUDGET: 'low',
    SECURITY_HEADER: 'high',
    A11Y_VIOLATION: 'medium',
    FAULT_HANDLING: 'medium',
    SLOW_NETWORK: 'medium',
    OFFLINE_HANDLING: 'medium',
  },
  blockedConcepts: [
    'checkout',
    'payment',
    'pay now',
    'place order',
    'place-order',
    'order-submit',
    'delete-account',
    'delete account',
    'delete-address',
    'delete address',
    'sign-out',
    'sign out',
    'logout',
  ],
  requireFormLabels: true,
  perfBudget: DEFAULT_PERF_BUDGET,
};

export const BANKING_DOMAIN_PROFILE: DomainProfile = {
  id: 'banking',
  version: '1.0.0',
  label: 'Banking',
  description:
    'Public pages, strict form label checks, policy links, auth redirects, and unexpected API errors.',
  checkIds: [
    'route-health',
    'image-loaded',
    'form-input-labelled',
    'banking-auth-telemetry',
    'soft-404-check',
    'expected-ui-state',
    'runtime-console-error',
    'runtime-http-error',
    'link-probe',
  ],
  severityDefaults: {
    HTTP_ERROR: 'high',
    CONSOLE_ERROR: 'high',
    BROKEN_IMAGE: 'low',
    DEAD_BUTTON: 'medium',
    DOMAIN_RULE_VIOLATION: 'medium',
    PERFORMANCE_BUDGET: 'medium',
    BROWSER_ISSUE: 'medium',
    NETWORK_BUDGET: 'low',
    SECURITY_HEADER: 'high',
    A11Y_VIOLATION: 'medium',
    FAULT_HANDLING: 'medium',
    SLOW_NETWORK: 'medium',
    OFFLINE_HANDLING: 'medium',
  },
  blockedConcepts: [
    'transfer',
    'wire',
    'bill pay',
    'bill-pay',
    'billpay',
    'beneficiary',
    'payee',
    'mandate',
    'approve mandate',
    'pin',
    'credential',
    'password',
    'otp',
    'sign-out',
    'sign out',
    'logout',
  ],
  requireFormLabels: true,
  perfBudget: DEFAULT_PERF_BUDGET,
};

export const DOMAIN_PROFILES: Record<DomainProfileId, DomainProfile> = {
  generic: GENERIC_DOMAIN_PROFILE,
  ecommerce: ECOMMERCE_DOMAIN_PROFILE,
  banking: BANKING_DOMAIN_PROFILE,
};

export function getDomainProfile(id: DomainProfileId): DomainProfile {
  return DOMAIN_PROFILES[id] ?? GENERIC_DOMAIN_PROFILE;
}

export function listDomainProfiles(): DomainProfile[] {
  return [
    GENERIC_DOMAIN_PROFILE,
    ECOMMERCE_DOMAIN_PROFILE,
    BANKING_DOMAIN_PROFILE,
  ];
}
