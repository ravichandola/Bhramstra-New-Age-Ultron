import { MAX_API_ORIGINS, MAX_EXTRA_PATHS } from './deepAccess.ts';
import {
  FAULT_KINDS,
  THROTTLE_PROFILE_IDS,
  type DomainProfileId,
  type FaultKind,
  type ScanDiagnostics,
  type ScanMode,
  type ScanRequest,
  type ScanResilience,
  type ScanThrottling,
  type ThrottleProfileId,
} from './contracts';

const VALID_MODES = new Set<ScanMode>(['quick', 'deep']);
const VALID_DOMAINS = new Set<DomainProfileId>(['generic', 'ecommerce', 'banking']);

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

const DIAGNOSTIC_KEYS: Array<keyof ScanDiagnostics> = [
  'performance',
  'browserIssues',
  'network',
  'accessibility',
];

/** Keeps only known boolean flags; anything else is ignored so a bad value cannot disable checks by accident. */
function parseDiagnostics(raw: unknown): Partial<ScanDiagnostics> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: Partial<ScanDiagnostics> = {};
  for (const key of DIAGNOSTIC_KEYS) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key] as boolean;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Keeps only known fault kinds, once each. An empty result means resilience testing stays off. */
function parseResilience(raw: unknown): ScanResilience | undefined {
  if (!isPlainObject(raw) || !Array.isArray(raw.faults)) return undefined;
  const faults = FAULT_KINDS.filter((kind: FaultKind) => (raw.faults as unknown[]).includes(kind));
  return faults.length > 0 ? { faults } : undefined;
}

/** Keeps only known throttle profiles, once each. An empty result means slow-network testing stays off. */
function parseThrottling(raw: unknown): ScanThrottling | undefined {
  if (!isPlainObject(raw) || !Array.isArray(raw.profiles)) return undefined;
  const profiles = THROTTLE_PROFILE_IDS.filter((id: ThrottleProfileId) => (raw.profiles as unknown[]).includes(id));
  return profiles.length > 0 ? { profiles } : undefined;
}

const stringList = (raw: unknown, max: number, ok: (value: string) => boolean): string[] =>
  Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.length <= 500 && ok(v)).slice(0, max) : [];

export function validateScanRequest(raw: unknown): ScanRequest | null {
  if (!isPlainObject(raw)) return null;
  const requestId = typeof raw.requestId === 'string' ? raw.requestId.trim() : '';
  const mode = raw.mode as ScanMode;
  const targetUrl = typeof raw.targetUrl === 'string' ? raw.targetUrl.trim() : '';
  const domainProfileId = raw.domainProfileId as DomainProfileId;

  if (!requestId || requestId.length > 120) return null;
  if (!VALID_MODES.has(mode)) return null;
  if (!VALID_DOMAINS.has(domainProfileId)) return null;
  if (mode === 'deep' && !targetUrl) return null;

  const targetProfileId =
    typeof raw.targetProfileId === 'string' && raw.targetProfileId.trim().length > 0
      ? raw.targetProfileId.trim().slice(0, 80)
      : undefined;

  const quickPreset =
    raw.quickPreset === 'current_page' || raw.quickPreset === 'page_plus_links'
      ? raw.quickPreset
      : undefined;

  const maxLinkProbes =
    typeof raw.maxLinkProbes === 'number' && Number.isFinite(raw.maxLinkProbes)
      ? Math.max(0, Math.min(4, Math.floor(raw.maxLinkProbes)))
      : undefined;

  const maxPages =
    typeof raw.maxPages === 'number' && Number.isFinite(raw.maxPages)
      ? Math.max(1, Math.min(15, Math.floor(raw.maxPages)))
      : undefined;

  const maxDepth =
    typeof raw.maxDepth === 'number' && Number.isFinite(raw.maxDepth)
      ? Math.max(0, Math.min(4, Math.floor(raw.maxDepth)))
      : undefined;

  const windowId =
    typeof raw.windowId === 'number' && Number.isInteger(raw.windowId)
      ? raw.windowId
      : undefined;

  return {
    requestId,
    mode,
    targetUrl,
    domainProfileId,
    targetProfileId,
    quickPreset,
    maxLinkProbes,
    checkFixtureControl: raw.checkFixtureControl === true,
    maxPages,
    maxDepth,
    checkInteractions: raw.checkInteractions === true,
    diagnostics: parseDiagnostics(raw.diagnostics),
    resilience: parseResilience(raw.resilience),
    throttling: parseThrottling(raw.throttling),
    checkOffline: raw.checkOffline === true,
    windowId,
    useSavedLogin: raw.useSavedLogin === true,
    apiOrigins: stringList(raw.apiOrigins, MAX_API_ORIGINS, (v) => /^https?:\/\/[^/\s@?#]+$/i.test(v)),
    extraPaths: stringList(raw.extraPaths, MAX_EXTRA_PATHS, (v) => /^\/(?![/\\])[^\s]*$/.test(v)),
  };
}
