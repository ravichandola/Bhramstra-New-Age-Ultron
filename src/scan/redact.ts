import type { PageVitalsRecord, VitalSample } from '../features/metrics/webVitalsTypes';
import type {
  CheckEvidence,
  CheckOutcome,
  CoverageEvent,
  PageResult,
  ScanRun,
} from './contracts';

const SENSITIVE_QUERY_KEY_PATTERN =
  /^(token|auth|secret|password|passwd|pwd|code|otp|pin|session|sid|key|api_key|apikey|signature|sig|jwt|bearer|access_token|refresh_token|csrf)$/i;

const TRACKING_QUERY_KEY_PATTERN =
  /^(dib|dib_tag|crid|sprefix|aref|sp_csd|ref|ref_|qid|sr|pf_rd_.*|pd_rd_.*|utm_.*|fbclid|gclid)$/i;

const SENSITIVE_PARENT_SEGMENT_PATTERN =
  /^(token|auth|reset|verify|session|account|accounts|customer|customers|user|users|card|cards|iban|profile|order|orders|invoice|invoices)$/i;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JWT_PATTERN = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?$/;
const LONG_HEX_OR_TOKEN_PATTERN = /^[A-Za-z0-9_-]{18,}$/;
const LONG_HEX_PATTERN = /^[0-9a-f]{16,}$/i;
const NUMERIC_ID_PATTERN = /^\d{5,}$/;
const PREFIXED_ID_PATTERN = /^[a-z]{1,6}[-_]\d{4,}$/i;
const BUILTIN_ERROR_CLASSES = new Set([
  'Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError',
  'URIError', 'AggregateError',
]);

export function sanitizeRuntimeErrorClass(name: string): string {
  return BUILTIN_ERROR_CLASSES.has(name) ? name : 'Error';
}

function redactPathname(pathname: string): string {
  const segments = pathname.split('/');
  const redacted = segments.map((segment, index) => {
    if (!segment) return '';
    let decoded = segment;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      decoded = segment;
    }

    if (decoded.includes('@')) return ':email';
    if (JWT_PATTERN.test(decoded)) return ':token';
    if (UUID_PATTERN.test(decoded)) return ':id';
    if (LONG_HEX_PATTERN.test(decoded)) return ':token';
    if (NUMERIC_ID_PATTERN.test(decoded)) return ':id';
    if (PREFIXED_ID_PATTERN.test(decoded)) return ':id';
    if (
      LONG_HEX_OR_TOKEN_PATTERN.test(decoded) &&
      /\d/.test(decoded) &&
      /[a-zA-Z]/.test(decoded)
    ) {
      return ':token';
    }

    const prev = index > 0 ? segments[index - 1] ?? '' : '';
    if (
      SENSITIVE_PARENT_SEGMENT_PATTERN.test(prev) &&
      (/^[\d]{3,}$/.test(decoded) ||
        (/^[A-Za-z0-9_-]{6,}$/.test(decoded) && /\d/.test(decoded)))
    ) {
      return ':id';
    }

    return segment;
  });

  const joined = redacted.join('/');
  return joined.startsWith('/') ? joined : `/${joined}`;
}

export function isSupportedHttpUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function hasEmbeddedCredentials(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return Boolean(parsed.username || parsed.password);
  } catch {
    return /:\/\/[^/@\s]+@/.test(rawUrl);
  }
}

export function sanitizeScanDisplayUrl(
  rawUrl: string,
  options?: { includeOrigin?: boolean }
): string {
  const includeOrigin = options?.includeOrigin ?? true;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '[unsupported-url]';
    }
    const cleanPath = redactPathname(parsed.pathname || '/');
    return includeOrigin ? `${parsed.origin}${cleanPath}` : cleanPath;
  } catch {
    if (rawUrl.startsWith('/')) {
      return redactPathname(rawUrl.split(/[?#]/)[0] || '/');
    }
    return '[redacted-url]';
  }
}

export interface RawSourceLocation {
  url: string;
  line: number;
  column: number;
}

/** First `http(s)://…:line:col` frame of a JavaScript stack trace (1-based line and column). */
export function parseFirstStackFrame(stack: string | undefined): RawSourceLocation | undefined {
  for (const raw of (stack ?? '').split('\n')) {
    const m = /^\s*at\s.*?\(?(https?:\/\/[^\s)]+?):(\d+):(\d+)\)?\s*$/.exec(raw);
    if (m) return { url: m[1]!, line: Number(m[2]), column: Number(m[3]) };
  }
  return undefined;
}

/**
 * Describes where a script error came from as `at /path/app.js:12:5`. Query strings, hashes and
 * identifier-like path segments are redacted; the origin appears only for third-party scripts.
 * Line and column must already be 1-based.
 */
export function sanitizeSourceLocation(
  loc: RawSourceLocation,
  pageOrigin?: string
): string | undefined {
  if (!Number.isInteger(loc.line) || !Number.isInteger(loc.column) || loc.line < 1 || loc.column < 1) {
    return undefined;
  }
  let sameOrigin = false;
  try {
    sameOrigin = !!pageOrigin && new URL(loc.url).origin === pageOrigin;
  } catch {
    return undefined;
  }
  const where = sanitizeScanDisplayUrl(loc.url, { includeOrigin: !sameOrigin });
  if (where.startsWith('[')) return undefined;
  return `at ${where}:${loc.line}:${loc.column}`;
}

const SAFE_SOURCE_LOCATION = /^at [^\s?#]+:\d+:\d+$/;

export function isSafeSourceLocation(text: string | undefined): text is string {
  return typeof text === 'string' && text.length <= 200 && SAFE_SOURCE_LOCATION.test(text);
}

export function sanitizeScanPath(rawUrlOrPath: string): string {
  return sanitizeScanDisplayUrl(rawUrlOrPath, { includeOrigin: false });
}

export function buildCanonicalCrawlKey(
  rawUrl: string,
  options?: { allowedQueryKeys?: string[]; allowHashRoutes?: boolean }
): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    parsed.username = '';
    parsed.password = '';

    const normalizedPath =
      parsed.pathname.length > 1 && parsed.pathname.endsWith('/')
        ? parsed.pathname.slice(0, -1)
        : parsed.pathname || '/';

    const allowedKeys = new Set(
      (options?.allowedQueryKeys ?? []).map((k) => k.toLowerCase())
    );
    const keptParams = new URLSearchParams();
    const entries = Array.from(parsed.searchParams.entries()).sort(([a], [b]) =>
      a.localeCompare(b)
    );
    for (const [key, value] of entries) {
      const lower = key.toLowerCase();
      if (
        SENSITIVE_QUERY_KEY_PATTERN.test(lower) ||
        TRACKING_QUERY_KEY_PATTERN.test(lower)
      ) {
        continue;
      }
      if (allowedKeys.has(lower)) {
        keptParams.append(key, value);
      }
    }

    const queryString = keptParams.toString();
    let hashPart = '';
    if (options?.allowHashRoutes && parsed.hash.startsWith('#/')) {
      hashPart = parsed.hash.split('?')[0] ?? '';
    }

    return `${parsed.origin}${normalizedPath}${queryString ? `?${queryString}` : ''}${hashPart}`;
  } catch {
    return null;
  }
}

export function sanitizeEvidenceText(text: string, maxLen = 160): string {
  if (!text) return '';

  let clean = text.replace(
    /https?:\/\/[^\s"'<>?#]+(?:\?[^\s"'<>#]*)?(?:#[^\s"'<>]*)?/gi,
    (match) => sanitizeScanDisplayUrl(match)
  );

  clean = clean
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [redacted]')
    .replace(
      /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]+)?\b/g,
      '[redacted-jwt]'
    )
    .replace(
      /\b(token|auth|secret|password|passwd|pwd|otp|pin|cookie|set-cookie|authorization|session|sid|api_?key)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[redacted]'
    )
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
    .replace(/\b\d{10,19}\b/g, '[redacted-number]')
    .replace(/\s+/g, ' ')
    .trim();

  if (clean.length > maxLen) {
    return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
  }
  return clean;
}

export function sanitizeSelector(selector: string): string {
  if (!selector) return '';
  let clean = selector
    .replace(
      /(\[(?:href|src|action|formaction)\s*=\s*["'])([^"']+)(["']\])/gi,
      (_m, prefix: string, urlVal: string, suffix: string) =>
        `${prefix}${sanitizeScanDisplayUrl(urlVal, {
          includeOrigin: /^https?:\/\//i.test(urlVal),
        })}${suffix}`
    )
    .replace(
      /(\[value\s*=\s*["'])([^"']*)(["']\])/gi,
      '$1[redacted]$3'
    );
  clean = sanitizeEvidenceText(clean, 160);
  return clean;
}

export function sanitizeCheckEvidence(evidence: CheckEvidence): CheckEvidence {
  const sanitized: CheckEvidence = {};
  if (typeof evidence.expected === 'string' && evidence.expected.length > 0) {
    sanitized.expected = sanitizeEvidenceText(evidence.expected, 140);
  }
  if (typeof evidence.observed === 'string' && evidence.observed.length > 0) {
    sanitized.observed = sanitizeEvidenceText(evidence.observed, 140);
  }
  if (typeof evidence.statusCode === 'number' && Number.isFinite(evidence.statusCode)) {
    sanitized.statusCode = Math.trunc(evidence.statusCode);
  }
  if (typeof evidence.errorClass === 'string' && evidence.errorClass.length > 0) {
    sanitized.errorClass = sanitizeEvidenceText(evidence.errorClass, 64);
  }
  if (typeof evidence.detail === 'string' && evidence.detail.length > 0) {
    sanitized.detail = sanitizeEvidenceText(evidence.detail, 140);
  }
  if (typeof evidence.method === 'string' && evidence.method.length > 0) {
    sanitized.method = sanitizeEvidenceText(evidence.method, 48);
  }
  return sanitized;
}

export function sanitizeCheckOutcome(outcome: CheckOutcome): CheckOutcome {
  let evidence = sanitizeCheckEvidence(outcome.evidence);
  if (outcome.checkType === 'RuntimeTelemetry' && outcome.category === 'CONSOLE_ERROR') {
    // Older scan records may contain page-provided exception or console messages.
    const isException = outcome.id.includes(':pageerror:');
    // Page-authored message text never survives; a strictly shaped source location may.
    const location = isSafeSourceLocation(outcome.evidence.detail)
      ? { detail: outcome.evidence.detail }
      : {};
    evidence = isException
      ? {
          expected: 'Zero uncaught page exceptions',
          observed: 'Uncaught page exception',
          errorClass: sanitizeRuntimeErrorClass(outcome.evidence.errorClass ?? ''),
          ...location,
        }
      : {
          expected: 'No console error events',
          observed: 'Browser reported a console error',
          ...location,
        };
  }
  return {
    id: outcome.id,
    ruleId: sanitizeEvidenceText(outcome.ruleId, 64),
    checkType: outcome.checkType,
    status: outcome.status,
    category: outcome.category,
    severity: outcome.severity,
    pageId: outcome.pageId,
    pageUrl: sanitizeScanDisplayUrl(outcome.pageUrl),
    target: outcome.target.startsWith('http')
      ? sanitizeScanDisplayUrl(outcome.target)
      : sanitizeSelector(outcome.target),
    evidence,
    occurrenceCount: Math.max(1, Math.trunc(outcome.occurrenceCount || 1)),
  };
}

export function sanitizeCoverageEvent(event: CoverageEvent): CoverageEvent {
  return {
    code: event.code,
    message: sanitizeEvidenceText(event.message, 160),
    pageId: event.pageId,
    target: event.target
      ? event.target.startsWith('http')
        ? sanitizeScanDisplayUrl(event.target)
        : sanitizeSelector(event.target)
      : undefined,
    count: Math.max(1, Math.trunc(event.count || 1)),
  };
}

function sanitizeVitalSample(sample: VitalSample | null | undefined): VitalSample | null | undefined {
  if (!sample) return sample;
  return {
    ...sample,
    value: Number.isFinite(sample.value) ? sample.value : 0,
    attribution: sample.attribution
      ? {
          ...sample.attribution,
          target: sample.attribution.target
            ? sanitizeSelector(sample.attribution.target)
            : undefined,
          largestShiftTarget: sample.attribution.largestShiftTarget
            ? sanitizeSelector(sample.attribution.largestShiftTarget)
            : undefined,
          navigationEntryName: sample.attribution.navigationEntryName
            ? sanitizeScanDisplayUrl(sample.attribution.navigationEntryName)
            : undefined,
        }
      : undefined,
  };
}

function sanitizeClientPerf(perf: PageVitalsRecord['clientPerf']): PageVitalsRecord['clientPerf'] {
  if (!perf) return undefined;
  if (!perf.cpuProfile) return perf;
  return {
    ...perf,
    cpuProfile: {
      ...perf.cpuProfile,
      ...(perf.cpuProfile.topScripts
        ? {
            topScripts: perf.cpuProfile.topScripts.slice(0, 6).map((script) => ({
              ...script,
              url: script.url ? sanitizeScanDisplayUrl(script.url) : '',
            })),
          }
        : {}),
      hotFunctions: perf.cpuProfile.hotFunctions.slice(0, 12).map((fn) => ({
        ...fn,
        functionName: sanitizeEvidenceText(fn.functionName, 100) || '(anonymous)',
        ...(fn.parentFunctionName
          ? { parentFunctionName: sanitizeEvidenceText(fn.parentFunctionName, 80) }
          : {}),
        url: fn.url ? sanitizeScanDisplayUrl(fn.url) : '',
      })),
    },
  };
}

function sanitizePageVitals(vitals: PageVitalsRecord | undefined): PageVitalsRecord | undefined {
  if (!vitals) return undefined;
  const sanitizedPerf = sanitizeClientPerf(vitals.clientPerf);
  return {
    ...vitals,
    pageUrl: sanitizeScanDisplayUrl(vitals.pageUrl),
    pathname: sanitizeScanPath(vitals.pathname),
    lcp: sanitizeVitalSample(vitals.lcp),
    inp: sanitizeVitalSample(vitals.inp),
    cls: sanitizeVitalSample(vitals.cls),
    fcp: sanitizeVitalSample(vitals.fcp),
    ttfb: sanitizeVitalSample(vitals.ttfb),
    ...(sanitizedPerf ? { clientPerf: sanitizedPerf } : {}),
  };
}

export function sanitizePageResult(page: PageResult): PageResult {
  const isDomSnapshot = page.inspectionScope === 'dom_snapshot';
  const outcomeLimit = 'Additional check outcomes exceeded the report limit';
  const eventLimit = 'Additional coverage events exceeded the report limit';
  const limitCounts = new Map<string, number>();
  const events = page.coverageEvents.filter((event) => {
    if (event.code !== 'collection_limit' || (event.message !== outcomeLimit && event.message !== eventLimit)) {
      return true;
    }
    limitCounts.set(event.message, event.count);
    return false;
  });
  const coverageEvents = events.slice(0, 40).map(sanitizeCoverageEvent);
  const overLimit = page.outcomes.length > 240;
  const outcomes = overLimit ? [
    ...page.outcomes.filter((outcome) => outcome.status !== 'PASS'),
    ...page.outcomes.filter((outcome) => outcome.status === 'PASS'),
  ].slice(0, 240) : page.outcomes;
  const limits: [string, number][] = [
    [outcomeLimit, Math.max(0, page.outcomes.length - outcomes.length)],
    [eventLimit, Math.max(0, events.length - coverageEvents.length)],
  ];
  for (const [message, newCount] of limits) {
    const count = newCount + (limitCounts.get(message) ?? 0);
    if (count > 0) coverageEvents.push({ code: 'collection_limit', pageId: page.pageId, message, count });
  }
  return {
    pageId: page.pageId,
    displayUrl: sanitizeScanDisplayUrl(page.displayUrl),
    requestedUrl: page.requestedUrl ? sanitizeScanDisplayUrl(page.requestedUrl) : undefined,
    kind: page.kind,
    depth: Math.max(0, Math.trunc(page.depth || 0)),
    sourcePageId: page.sourcePageId,
    responseStatus: isDomSnapshot
      ? null
      : typeof page.responseStatus === 'number' ? Math.trunc(page.responseStatus) : page.responseStatus,
    inspectionScope: page.inspectionScope,
    durationMs: Math.max(0, Math.round(page.durationMs || 0)),
    startedAt: page.startedAt,
    outcomes: outcomes.map((outcome) => {
      if (isDomSnapshot && outcome.ruleId === 'soft-404-check' && outcome.status === 'FAIL') {
        return sanitizeCheckOutcome({
          ...outcome,
          category: 'DOMAIN_RULE_VIOLATION',
          evidence: {
            expected: 'Rendered route content without not-found marker',
            observed: 'Not-found marker detected. Document HTTP status unavailable',
          },
        });
      }
      return sanitizeCheckOutcome(outcome);
    }),
    coverageEvents,
    ...(page.vitals ? { vitals: sanitizePageVitals(page.vitals) } : {}),
  };
}

export function sanitizeScanRun(run: ScanRun): ScanRun {
  const safeOrigin = (() => {
    try {
      const u = new URL(run.origin);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : '[invalid-origin]';
    } catch {
      return sanitizeEvidenceText(run.origin, 80);
    }
  })();

  return {
    schemaVersion: run.schemaVersion,
    runId: run.runId,
    requestId: run.requestId,
    windowId: run.windowId,
    tabId: run.tabId,
    mode: run.mode,
    ...(run.deepRunner ? { deepRunner: run.deepRunner } : {}),
    quickPreset: run.quickPreset,
    sanitizedTarget: sanitizeScanDisplayUrl(run.sanitizedTarget),
    origin: safeOrigin,
    domainProfileId: run.domainProfileId,
    domainProfileVersion: run.domainProfileVersion,
    targetProfileId: run.targetProfileId,
    targetProfileVersion: run.targetProfileVersion,
    status: run.status,
    sequence: Math.max(0, Math.trunc(run.sequence)),
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    deadlineAt: run.deadlineAt,
    finishedAt: run.finishedAt,
    progress: {
      attemptedPages: Math.max(0, Math.trunc(run.progress.attemptedPages)),
      maxPages: Math.max(1, Math.trunc(run.progress.maxPages)),
      probedLinks: Math.max(0, Math.trunc(run.progress.probedLinks)),
      maxLinkProbes: Math.max(0, Math.trunc(run.progress.maxLinkProbes)),
      currentCheck: sanitizeEvidenceText(run.progress.currentCheck, 80),
    },
    terminalReason: run.terminalReason
      ? sanitizeEvidenceText(run.terminalReason, 80)
      : undefined,
    errorMessage: run.errorMessage
      ? sanitizeEvidenceText(run.errorMessage, 160)
      : undefined,
    pages: run.pages.slice(0, 30).map(sanitizePageResult),
    coverageEvents: run.coverageEvents.slice(0, 80).map(sanitizeCoverageEvent),
  };
}
