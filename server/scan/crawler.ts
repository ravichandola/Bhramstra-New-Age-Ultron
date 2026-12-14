import { channelOptions } from './browserChannel.ts';
import { chromium, type BrowserContext, type Page, type Request, type Response } from 'playwright';
import {
  clampScanBudgets,
  resolveScanDiagnostics,
  SCAN_SCHEMA_VERSION,
  OFFLINE_MAX_PAGES,
  THROTTLE_MAX_PAGES,
  type CheckOutcome,
  type CoverageEvent,
  type ExpectedUiEffect,
  type FixtureActionRule,
  type PageResult,
  type ScanRequest,
  type ScanRun,
} from '../../src/scan/contracts.ts';
import {
  buildOutcomeFromFixtureAction,
  evaluateDomSnapshotChecks,
  mergeDuplicateOutcomes,
} from '../../src/scan/checks/evaluators.ts';
import { evaluateCdpTelemetry } from '../../src/scan/checks/cdpEvaluators.ts';
import { evaluateLayoutShift } from '../../src/scan/checks/vitalsEvaluator.ts';
import { collectResilienceProbe } from '../../src/scan/resilienceProbe.ts';
import { describeException, runFaultPass, type FaultCandidate } from './faultInjection.ts';
import { runThrottlePass, type ThrottleCandidate } from './throttlePass.ts';
import { runOfflinePass, type OfflineCandidate } from './offlinePass.ts';
import { collectDomSnapshotInPage } from '../../src/scan/domSnapshotCollector.ts';
import {
  createReadonlySeedTargetProfile,
  getDomainProfile,
  getTargetProfile,
  isApprovedOrigin,
  isDeniedRoute,
  matchApprovedRoute,
  matchesRoutePattern,
  matchTargetProfileForUrl,
  type DomainProfile,
  type TargetProfile,
} from '../../src/scan/profiles/index.ts';
import {
  buildCanonicalCrawlKey,
  hasEmbeddedCredentials,
  isSupportedHttpUrl,
  sanitizeCheckOutcome,
  sanitizeCoverageEvent,
  sanitizeEvidenceText,
  sanitizeRuntimeErrorClass,
  sanitizeScanDisplayUrl,
  sanitizeScanPath,
  sanitizeScanRun,
  sanitizeSourceLocation,
} from '../../src/scan/redact.ts';
import { finalizeDomSnapshot } from '../../src/scan/snapshot.ts';
import { PlaywrightCollectorInjector } from '../../src/collector/playwrightInjector.ts';
import { buildPageVitalsFromSnapshot } from '../../src/collector/stepVitalsWindow.ts';
import {
  buildVitalsCollectorScript,
  VITALS_COLLECTOR_SNAPSHOT_KEY,
  type VitalsPageSnapshot,
} from '../../src/collector/vitalsCollector.ts';
import { attachCdpTelemetry, type CdpTelemetrySession } from './cdpTelemetry.ts';
import { installCrawlNetwork, startBlockedNetworkProxy } from './crawlNetwork.ts';

export interface DeepCrawlOptions {
  runId?: string;
  extraAllowedOrigins?: string[];
  allowReadonlySeedTarget?: boolean;
  storageStatePath?: string;
  headless?: boolean;
  deadlineMs?: number;
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (snapshot: ScanRun) => void;
}

interface QueueEntry {
  url: string;
  canonicalKey: string;
  depth: number;
  sourcePageId?: string;
}

const MAX_QUEUE_SIZE = 100;
/** Longest a page may wait for a late first-party API call to show up when failure simulation is on. */
const RESILIENCE_DISCOVERY_WAIT_MS = 2500;
/** Time kept free for the rest of the crawl and the failure pass itself. */
const RESILIENCE_RESERVE_MS = 8000;
const MAX_OBSERVED_REQUESTS_PER_PAGE = 100;
const MAX_INTERACTIONS_PER_PAGE = 10;

async function waitForExpectedEffect(
  page: Page,
  effect: ExpectedUiEffect,
  timeoutMs: number
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (effect.type === 'route') {
        const curPath = sanitizeScanPath(new URL(page.url()).pathname);
        if (curPath === effect.pathname) return true;
      } else if (effect.type === 'visible') {
        const loc = page.locator(effect.selector).first();
        if ((await loc.count()) > 0 && (await loc.isVisible())) return true;
      } else if (effect.type === 'attribute') {
        const val = await page
          .locator(effect.selector)
          .first()
          .getAttribute(effect.attr);
        if (val === effect.value) return true;
      } else if (effect.type === 'text_contains') {
        const txt = await page.locator(effect.selector).first().textContent();
        if (txt && txt.includes(effect.text)) return true;
      }
    } catch {
      // Element may still be transitioning
    }
    await new Promise((r) => setTimeout(r, 45));
  }
  return false;
}

async function runBrowserInteractionRule(
  page: Page,
  pageId: string,
  pageUrl: string,
  expectedPathname: string,
  rule: FixtureActionRule,
  domainProfile: DomainProfile,
  targetProfile: TargetProfile,
  deadlineAt: number
): Promise<{ outcome: CheckOutcome; coverageEvent?: CoverageEvent }> {
  const expectedText =
    rule.expectedEffect.type === 'visible'
      ? `Element ${rule.expectedEffect.selector} becomes visible`
      : rule.expectedEffect.type === 'attribute'
        ? `${rule.expectedEffect.selector}[${rule.expectedEffect.attr}="${rule.expectedEffect.value}"]`
        : rule.expectedEffect.type === 'text_contains'
          ? `${rule.expectedEffect.selector} contains "${rule.expectedEffect.text}"`
          : `Route changes to ${rule.expectedEffect.pathname}`;

  const curPathname = sanitizeScanPath(new URL(page.url()).pathname);
  if (curPathname !== expectedPathname) {
    return buildOutcomeFromFixtureAction(
      pageId,
      pageUrl,
      rule.id,
      {
        executed: false,
        passed: false,
        status: 'SKIPPED',
        reasonCode: 'tab_navigated',
        method: 'Browser interaction',
        expected: expectedText,
        observed: 'Page route changed before fixture interaction',
        sanitizedTarget: rule.controlSelector,
      },
      domainProfile
    );
  }

  if (targetProfile.denyControlSelectors.includes(rule.controlSelector)) {
    return buildOutcomeFromFixtureAction(
      pageId,
      pageUrl,
      rule.id,
      {
        executed: false,
        passed: false,
        status: 'RESTRICTED',
        reasonCode: 'restricted_operation',
        method: 'Browser interaction',
        expected: expectedText,
        observed: 'Control matched target deny list',
        sanitizedTarget: rule.controlSelector,
      },
      domainProfile
    );
  }

  const locator = page.locator(rule.controlSelector);
  const count = await locator.count();
  if (count === 0) {
    return buildOutcomeFromFixtureAction(
      pageId,
      pageUrl,
      rule.id,
      {
        executed: false,
        passed: false,
        status: 'SKIPPED',
        reasonCode: 'detached_element',
        method: 'Browser interaction',
        expected: expectedText,
        observed: 'Target control not found on page',
        sanitizedTarget: rule.controlSelector,
      },
      domainProfile
    );
  }
  if (count !== 1) {
    return buildOutcomeFromFixtureAction(
      pageId,
      pageUrl,
      rule.id,
      {
        executed: false,
        passed: false,
        status: 'SKIPPED',
        reasonCode: 'ambiguous_selector',
        method: 'Browser interaction',
        expected: expectedText,
        observed: `Selector matched ${count} elements (expected unique match)`,
        sanitizedTarget: rule.controlSelector,
      },
      domainProfile
    );
  }

  const visible = await locator.isVisible();
  const enabled = await locator.isEnabled();
  if (!visible || !enabled) {
    return buildOutcomeFromFixtureAction(
      pageId,
      pageUrl,
      rule.id,
      {
        executed: false,
        passed: false,
        status: 'SKIPPED',
        reasonCode: 'detached_element',
        method: 'Browser interaction',
        expected: expectedText,
        observed: !visible ? 'Control is hidden' : 'Control is disabled',
        sanitizedTarget: rule.controlSelector,
      },
      domainProfile
    );
  }

  // Revalidate DOM metadata (form association, effective button type, deny concepts) immediately before click
  const meta = await locator.evaluate((el) => {
    const tag = el.tagName.toLowerCase();
    const effectiveType =
      tag === 'button'
        ? (el.getAttribute('type') || 'submit').toLowerCase()
        : tag === 'input'
          ? ((el as HTMLInputElement).type || 'text').toLowerCase()
          : el.getAttribute('role') || tag;
    const formAttr = el.getAttribute('form');
    const hasAssociatedForm = Boolean(
      (el as HTMLButtonElement).form ||
        el.closest('form') ||
        (formAttr ? document.getElementById(formAttr) : null) ||
        formAttr
    );
    const isFormSubmit =
      (tag === 'button' && effectiveType === 'submit' && hasAssociatedForm) ||
      (tag === 'input' &&
        (effectiveType === 'submit' || effectiveType === 'image') &&
        hasAssociatedForm) ||
      el.hasAttribute('formaction');
    const fingerprint = [
      el.getAttribute('aria-label') || '',
      el.textContent || '',
      el.getAttribute('data-action') || '',
      el.getAttribute('formaction') || '',
      el.getAttribute('href') || '',
    ]
      .join(' ')
      .toLowerCase();
    return { isFormSubmit, fingerprint };
  });

  const matchedBlocked = domainProfile.blockedConcepts.find((kw) =>
    meta.fingerprint.includes(kw.toLowerCase())
  );
  if (meta.isFormSubmit || matchedBlocked) {
    return buildOutcomeFromFixtureAction(
      pageId,
      pageUrl,
      rule.id,
      {
        executed: false,
        passed: false,
        status: 'RESTRICTED',
        reasonCode: 'restricted_operation',
        method: 'Browser interaction',
        expected: expectedText,
        observed: meta.isFormSubmit
          ? 'Blocked form-submitting control'
          : `Blocked restricted domain concept (${matchedBlocked})`,
        sanitizedTarget: rule.controlSelector,
      },
      domainProfile
    );
  }

  const remainingMs = Math.max(150, Math.min(850, deadlineAt - Date.now()));
  try {
    await locator.click({ timeout: Math.min(2000, remainingMs + 400) });
  } catch (err) {
    return buildOutcomeFromFixtureAction(
      pageId,
      pageUrl,
      rule.id,
      {
        executed: false,
        passed: false,
        status: 'SKIPPED',
        reasonCode: 'detached_element',
        method: 'Browser interaction',
        expected: expectedText,
        observed: `Click could not complete (${err instanceof Error ? err.name : 'PlaywrightError'})`,
        sanitizedTarget: rule.controlSelector,
      },
      domainProfile
    );
  }

  const matched = await waitForExpectedEffect(
    page,
    rule.expectedEffect,
    Math.min(700, Math.max(180, deadlineAt - Date.now()))
  );

  if (matched && rule.resetSelector) {
    try {
      const resetLoc = page.locator(rule.resetSelector).first();
      if ((await resetLoc.count()) > 0 && (await resetLoc.isVisible())) {
        await resetLoc.click({ timeout: 800 });
      }
    } catch {
      // Best-effort fixture reset
    }
  }

  return buildOutcomeFromFixtureAction(
    pageId,
    pageUrl,
    rule.id,
    {
      executed: true,
      passed: matched,
      status: matched ? 'PASS' : 'FAIL',
      method: 'Browser interaction',
      expected: expectedText,
      observed: matched
        ? 'Expected UI transition occurred'
        : 'Control clicked but expected UI transition did not appear',
      sanitizedTarget: rule.controlSelector,
    },
    domainProfile
  );
}

async function runEcommerceSearchFixture(
  context: BrowserContext,
  navigate: Awaited<ReturnType<typeof installCrawlNetwork>>['navigate'],
  origin: string,
  pageId: string,
  targetProfile: TargetProfile,
  deadlineAt: number
): Promise<CheckOutcome[]> {
  const sf = targetProfile.searchFixture;
  if (!sf) return [];
  const outcomes: CheckOutcome[] = [];
  const page = await context.newPage();

  try {
    const knownUrl = `${origin}${sf.searchUrl}?${encodeURIComponent(sf.queryParam)}=${encodeURIComponent(sf.knownQuery)}`;
    if ((await navigate(page, knownUrl, 4000)).kind !== 'loaded') return outcomes;
    const knownFound =
      (await page.locator(sf.expectedResultSelector).count()) > 0 &&
      (await page.locator(sf.expectedResultSelector).first().isVisible());

    outcomes.push(
      sanitizeCheckOutcome({
        id: `${pageId}:ecommerce-search-known`,
        ruleId: 'ecommerce-search-expectation',
        checkType: 'TextMatches',
        status: knownFound ? 'PASS' : 'FAIL',
        category: knownFound ? undefined : 'DOMAIN_RULE_VIOLATION',
        severity: knownFound ? undefined : 'medium',
        pageId,
        pageUrl: sanitizeScanDisplayUrl(knownUrl),
        target: sf.expectedResultSelector,
        evidence: {
          expected: 'Expected product result visible for known test query',
          observed: knownFound
            ? 'Expected product result rendered'
            : 'Expected product result missing for known query',
        },
        occurrenceCount: 1,
      })
    );

    if (Date.now() + 300 < deadlineAt) {
      const emptyUrl = `${origin}${sf.searchUrl}?${encodeURIComponent(sf.queryParam)}=${encodeURIComponent(sf.emptyQuery)}`;
      if ((await navigate(page, emptyUrl, 4000)).kind !== 'loaded') return outcomes;
      const emptyFound =
        (await page.locator(sf.emptyStateSelector).count()) > 0 &&
        (await page.locator(sf.emptyStateSelector).first().isVisible());

      outcomes.push(
        sanitizeCheckOutcome({
          id: `${pageId}:ecommerce-search-empty`,
          ruleId: 'ecommerce-search-expectation',
          checkType: 'TextMatches',
          status: emptyFound ? 'PASS' : 'FAIL',
          category: emptyFound ? undefined : 'DOMAIN_RULE_VIOLATION',
          severity: emptyFound ? undefined : 'medium',
          pageId,
          pageUrl: sanitizeScanDisplayUrl(emptyUrl),
          target: sf.emptyStateSelector,
          evidence: {
            expected: 'Explicit empty-state indicator rendered for unmatched query',
            observed: emptyFound
              ? 'Expected empty-state rendered cleanly'
              : 'Empty-state indicator missing for unmatched query',
          },
          occurrenceCount: 1,
        })
      );
    }
  } finally {
    await page.close().catch(() => {});
  }

  return outcomes;
}

export async function runDeepCrawl(
  request: ScanRequest,
  options: DeepCrawlOptions = {}
): Promise<ScanRun> {
  const extraOrigins = options.extraAllowedOrigins ?? [];
  const budgets = clampScanBudgets(request);
  const effectiveDeadlineMs = options.deadlineMs ?? budgets.deadlineMs;
  const startedAt = Date.now();
  const deadlineAt = startedAt + effectiveDeadlineMs;

  const domainProfile = getDomainProfile(request.domainProfileId);
  const matchedProfile =
    getTargetProfile(request.targetProfileId, extraOrigins) ??
    // A read-only seed run must not borrow the demo app's route list just because its site was allowed.
    matchTargetProfileForUrl(request.targetUrl, request.domainProfileId, options.allowReadonlySeedTarget ? [] : extraOrigins);
  const usingReadonlyFallback = Boolean(
    !matchedProfile &&
      !request.targetProfileId &&
      options.allowReadonlySeedTarget
  );
  const baseProfile = usingReadonlyFallback
    ? createReadonlySeedTargetProfile(request.targetUrl, request.domainProfileId)
    : matchedProfile;
  const targetProfile = baseProfile && request.apiOrigins?.length ? { ...baseProfile, apiOrigins: request.apiOrigins } : baseProfile;
  const effectiveCheckInteractions = usingReadonlyFallback
    ? false
    : request.checkInteractions !== false;

  const runId =
    options.runId ??
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `deep-${startedAt}`);

  const buildRunSnapshot = (
    overrides: Partial<ScanRun> & { sequence: number; status: ScanRun['status'] }
  ): ScanRun =>
    sanitizeScanRun({
      schemaVersion: SCAN_SCHEMA_VERSION,
      runId,
      requestId: request.requestId,
      windowId: request.windowId,
      mode: 'deep',
      sanitizedTarget: sanitizeScanDisplayUrl(request.targetUrl),
      origin: isSupportedHttpUrl(request.targetUrl)
        ? new URL(request.targetUrl).origin
        : '',
      domainProfileId: domainProfile.id,
      domainProfileVersion: domainProfile.version,
      targetProfileId: targetProfile?.id,
      targetProfileVersion: targetProfile?.version,
      startedAt,
      updatedAt: Date.now(),
      deadlineAt,
      finishedAt: null,
      progress: {
        attemptedPages: 0,
        maxPages: budgets.maxPages,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck: 'Initializing Playwright runner',
      },
      pages: [],
      coverageEvents: [],
      ...overrides,
    });

  if (!isSupportedHttpUrl(request.targetUrl) || hasEmbeddedCredentials(request.targetUrl)) {
    const failed = buildRunSnapshot({
      sequence: 2,
      status: 'failed',
      finishedAt: Date.now(),
      terminalReason: 'invalid_target',
      errorMessage: 'Seed URL must be an http or https URL without embedded credentials.',
    });
    options.onProgress?.(failed);
    return failed;
  }

  const seedParsed = new URL(request.targetUrl);
  if (!targetProfile) {
    const failed = buildRunSnapshot({
      sequence: 2,
      status: 'failed',
      finishedAt: Date.now(),
      terminalReason: 'missing_target_rule',
      errorMessage: `No configured target profile matches ${seedParsed.origin}.`,
    });
    options.onProgress?.(failed);
    return failed;
  }

  if (!isApprovedOrigin(seedParsed.origin, targetProfile)) {
    const failed = buildRunSnapshot({
      sequence: 2,
      status: 'failed',
      finishedAt: Date.now(),
      terminalReason: 'external_origin',
      errorMessage: `Origin ${seedParsed.origin} is not allowed by target profile "${targetProfile.label}".`,
    });
    options.onProgress?.(failed);
    return failed;
  }

  const seedPathname = sanitizeScanPath(seedParsed.pathname);
  if (!matchApprovedRoute(seedPathname, targetProfile)) {
    const failed = buildRunSnapshot({
      sequence: 2,
      status: 'failed',
      finishedAt: Date.now(),
      terminalReason: 'missing_target_rule',
      errorMessage: `Seed route ${seedPathname} is not in approved target routes.`,
    });
    options.onProgress?.(failed);
    return failed;
  }

  const seedKey = buildCanonicalCrawlKey(request.targetUrl, {
    allowedQueryKeys: targetProfile.allowedIdentityQueryKeys,
    allowHashRoutes: targetProfile.allowHashRoutes,
  });
  if (!seedKey) {
    const failed = buildRunSnapshot({
      sequence: 2,
      status: 'failed',
      finishedAt: Date.now(),
      terminalReason: 'invalid_target',
      errorMessage: 'Unable to normalize seed URL.',
    });
    options.onProgress?.(failed);
    return failed;
  }

  let sequence = 1;
  const recordedPages: PageResult[] = [];
  const topCoverageEvents: CoverageEvent[] = [];
  const queuedOrVisited = new Set<string>([seedKey]);
  const queue: QueueEntry[] = [
    { url: request.targetUrl, canonicalKey: seedKey, depth: 0 },
  ];
  // Pages the person listed come right after the first one; the same route rules apply to them.
  for (const path of request.extraPaths ?? []) {
    const url = new URL(path, seedParsed.origin);
    const key = buildCanonicalCrawlKey(url.href, { allowedQueryKeys: targetProfile.allowedIdentityQueryKeys, allowHashRoutes: targetProfile.allowHashRoutes });
    if (url.origin !== seedParsed.origin || !key || queuedOrVisited.has(key)) continue;
    if (!matchApprovedRoute(sanitizeScanPath(url.pathname), targetProfile)) {
      topCoverageEvents.push(sanitizeCoverageEvent({ code: 'blocked_request', message: 'This listed page is restricted by the scan policy', target: sanitizeScanDisplayUrl(url.href), count: 1 }));
      continue;
    }
    queuedOrVisited.add(key);
    queue.push({ url: url.href, canonicalKey: key, depth: Math.min(1, budgets.maxDepth) });
  }
  let attemptedPages = 0;
  let cancelled = Boolean(options.signal?.aborted);
  let deadlineReached = false;

  const emitProgress = (currentCheck: string) => {
    sequence += 1;
    options.onProgress?.(
      buildRunSnapshot({
        sequence,
        status: 'running',
        pages: [...recordedPages],
        coverageEvents: [...topCoverageEvents],
        progress: {
          attemptedPages,
          maxPages: budgets.maxPages,
          probedLinks: 0,
          maxLinkProbes: 0,
          currentCheck,
        },
      })
    );
  };

  emitProgress('Launching isolated Chromium context');

  if (cancelled || options.signal?.aborted) {
    const now = Date.now();
    const earlyCancelled = buildRunSnapshot({
      sequence: sequence + 1,
      status: 'cancelled',
      finishedAt: now,
      terminalReason: 'user_cancelled',
      coverageEvents: [
        sanitizeCoverageEvent({
          code: 'user_cancelled',
          message: 'Deep crawl cancelled before browser launch',
          count: 1,
        }),
      ],
    });
    options.onProgress?.(earlyCancelled);
    return earlyCancelled;
  }

  const browserNetwork = await startBlockedNetworkProxy();
  const browser = await chromium.launch({
    ...channelOptions(),
    headless: options.headless ?? true,
    // Browser traffic that bypasses routing reaches a proxy that never forwards requests.
    // The single-hop requests made through Playwright's Node API use the route policy below.
    args: [
      `--proxy-server=${browserNetwork.url}`,
      '--proxy-bypass-list=<-loopback>',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    ],
  }).catch(async (error: unknown) => {
    await browserNetwork.close();
    throw error;
  });
  const scannerAbortedRequests = new WeakSet<Request>();
  const pageRecords = new WeakMap<Page, PageResult>();
  let context: BrowserContext | null = null;
  const resilienceFaults = request.resilience?.faults ?? [];
  const resilienceOn = resilienceFaults.length > 0;
  const faultCandidates: FaultCandidate[] = [];
  const throttleProfiles = request.throttling?.profiles ?? [];
  const throttleOn = throttleProfiles.length > 0;
  const throttleCandidates: ThrottleCandidate[] = [];
  const offlineOn = request.checkOffline === true;
  const offlineCandidates: OfflineCandidate[] = [];
  const serialInteractionPages: Array<{
    url: string;
    pageId: string;
    pathname: string;
  }> = [];

  try {
    if (cancelled || options.signal?.aborted) {
      cancelled = true;
    }

    context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      storageState: options.storageStatePath || undefined,
      serviceWorkers: 'block',
    });

    const vitalsInjector = new PlaywrightCollectorInjector(context);
    await vitalsInjector.injectBeforeLoad(buildVitalsCollectorScript());

    const { navigate, setNetworkShaping, setOffline } = await installCrawlNetwork(context, targetProfile, deadlineAt, (req, reason) => {
      scannerAbortedRequests.add(req);
      let record: PageResult | undefined;
      try {
        record = pageRecords.get(req.frame().page());
      } catch {
        // Some requests have no associated browser frame.
      }
      const events = record?.coverageEvents ?? topCoverageEvents;
      if (events.length < MAX_QUEUE_SIZE) {
        events.push({
          code: 'blocked_request',
          message: reason,
          pageId: record?.pageId,
          target: sanitizeScanDisplayUrl(req.url()),
          count: 1,
        });
      }
    });

    const onAbort = () => {
      cancelled = true;
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const inspectQueueEntry = async (entry: QueueEntry): Promise<void> => {
      if (cancelled || Date.now() >= deadlineAt) {
        if (Date.now() >= deadlineAt) deadlineReached = true;
        return;
      }

      attemptedPages += 1;
      const pageId = `page-${attemptedPages}`;
      const pageStartedAt = Date.now();
      const displayUrl = sanitizeScanDisplayUrl(entry.url);
      const entryPath = sanitizeScanPath(new URL(entry.url).pathname);
      const pageOutcomes: CheckOutcome[] = [];
      const pageCoverage: CoverageEvent[] = [];
      const record: PageResult = {
        pageId,
        kind: 'page',
        displayUrl,
        depth: entry.depth,
        sourcePageId: entry.sourcePageId,
        responseStatus: null,
        inspectionScope: 'pending',
        durationMs: 0,
        startedAt: pageStartedAt,
        outcomes: pageOutcomes,
        coverageEvents: pageCoverage,
      };
      recordedPages.push(record);
      emitProgress(`Inspecting ${entryPath}`);

      let openedPage: Page | undefined;
      let cdpTelemetry: CdpTelemetrySession | undefined;
      let observedRequestCount = 0;
      let docResponseStatus: number | null = null;
      let initialNavComplete = false;
      let sawPageError = false;

      try {
        const page = await context!.newPage();
        openedPage = page;
        pageRecords.set(page, record);
        cdpTelemetry = await attachCdpTelemetry(page, request.diagnostics).catch(() => undefined);

        // Runtime findings are keyed by kind and source location. A noisy page can repeat one
        // error endlessly (merged by count) or raise many distinct ones (capped here). Console noise
        // and uncaught exceptions have separate caps so a console flood cannot hide an exception.
        // For the optional failure simulation: what this page's baseline visit did.
        const endpointUrls: string[] = [];
        const baselineExceptionKeys = new Set<string>();
        const MAX_RUNTIME_FINDINGS_PER_KIND = 10;
        const runtimeKeys = { console: new Set<string>(), exception: new Set<string>() };
        let runtimeOverflow = 0;
        const admitRuntimeFinding = (kind: 'console' | 'exception', key: string): boolean => {
          const seen = runtimeKeys[kind];
          if (seen.has(key)) return true;
          if (seen.size >= MAX_RUNTIME_FINDINGS_PER_KIND) {
            runtimeOverflow += 1;
            return false;
          }
          seen.add(key);
          return true;
        };
        const pageOrigin = (() => {
          try {
            return new URL(displayUrl).origin;
          } catch {
            return undefined;
          }
        })();

        // Register Playwright listeners BEFORE calling page.goto
        page.on('pageerror', (err) => {
          sawPageError = true;
          const described = describeException(err, pageOrigin);
          baselineExceptionKeys.add(described.key);
          const where = described.where;
          if (!admitRuntimeFinding('exception', described.key)) return;
          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:pageerror:${pageOutcomes.length}`,
              ruleId: 'runtime-console-error',
              checkType: 'RuntimeTelemetry',
              status: 'FAIL',
              category: 'CONSOLE_ERROR',
              severity: initialNavComplete ? 'medium' : 'high',
              pageId,
              pageUrl: displayUrl,
              target: entryPath,
              evidence: {
                errorClass: sanitizeRuntimeErrorClass(err.name),
                expected: 'Zero uncaught page exceptions',
                observed: 'Uncaught page exception',
                ...(where ? { detail: where } : {}),
              },
              occurrenceCount: 1,
            })
          );
        });

        page.on('console', (msg) => {
          if (msg.type() !== 'error') return;
          const text = msg.text();
          // Avoid duplicating Chromium's generic resource-load mirror when response/requestfailed already records exact endpoint
          if (/^Failed to load resource:/i.test(text)) return;
          const loc = msg.location();
          // Playwright reports console locations 0-based; stack frames are 1-based.
          const where = loc?.url
            ? sanitizeSourceLocation(
                { url: loc.url, line: loc.lineNumber + 1, column: loc.columnNumber + 1 },
                pageOrigin
              )
            : undefined;
          if (!admitRuntimeFinding('console', where ?? '')) return;
          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:console-error:${pageOutcomes.length}`,
              ruleId: 'runtime-console-error',
              checkType: 'RuntimeTelemetry',
              status: 'FAIL',
              category: 'CONSOLE_ERROR',
              severity: domainProfile.severityDefaults.CONSOLE_ERROR,
              pageId,
              pageUrl: displayUrl,
              target: entryPath,
              evidence: {
                expected: 'No console error events',
                observed: 'Browser reported a console error',
                ...(where ? { detail: where } : {}),
              },
              occurrenceCount: 1,
            })
          );
        });

        page.on('response', (res: Response) => {
          if (observedRequestCount >= MAX_OBSERVED_REQUESTS_PER_PAGE) return;
          observedRequestCount += 1;
          const req = res.request();
          const resType = req.resourceType();
          if (resType !== 'xhr' && resType !== 'fetch') return;

          let resParsed: URL;
          try {
            resParsed = new URL(res.url());
          } catch {
            return;
          }
          if (!isApprovedOrigin(resParsed.origin, targetProfile)) return;

          const status = res.status();
          const endpointDisplay = sanitizeScanDisplayUrl(res.url());
          if (status >= 200 && status < 300) {
            if (resilienceOn && req.method() === 'GET') endpointUrls.push(res.url());
            pageOutcomes.push({
              id: `${pageId}:xhr-http:${pageOutcomes.length}`,
              ruleId: 'runtime-http-error',
              checkType: 'RuntimeTelemetry',
              status: 'PASS',
              pageId,
              pageUrl: displayUrl,
              target: endpointDisplay,
              evidence: {
                statusCode: status,
                expected: 'First-party API HTTP 2xx response',
                observed: `First-party ${resType} request returned HTTP ${status}`,
              },
              occurrenceCount: 1,
            });
          }
          if (status < 400) return;

          const isAuthStatus = status === 401 || status === 403;
          const isExpectedAuthEndpoint =
            isAuthStatus &&
            targetProfile.approvedRoutes.some(
              (r) =>
                r.isAuthGate &&
                matchesRoutePattern(resParsed.pathname || '/', r.pattern)
            );

          if (isExpectedAuthEndpoint) {
            pageOutcomes.push(
              sanitizeCheckOutcome({
                id: `${pageId}:xhr-auth:${pageOutcomes.length}`,
                ruleId: 'banking-auth-telemetry',
                checkType: 'RuntimeTelemetry',
                status: 'RESTRICTED',
                pageId,
                pageUrl: displayUrl,
                target: endpointDisplay,
                evidence: {
                  statusCode: status,
                  observed: `Expected auth restriction (${status}) on gated endpoint`,
                },
                occurrenceCount: 1,
              })
            );
            pageCoverage.push(
              sanitizeCoverageEvent({
                code: 'auth_redirect',
                message: `Expected HTTP ${status} on auth-gated endpoint`,
                pageId,
                target: endpointDisplay,
                count: 1,
              })
            );
            return;
          }

          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:xhr-http:${pageOutcomes.length}`,
              ruleId: 'runtime-http-error',
              checkType: 'RuntimeTelemetry',
              status: 'FAIL',
              category: 'HTTP_ERROR',
              severity: status >= 500 || domainProfile.id === 'banking' ? 'high' : 'medium',
              pageId,
              pageUrl: displayUrl,
              target: endpointDisplay,
              evidence: {
                statusCode: status,
                expected: 'First-party API HTTP 2xx response',
                observed: `First-party ${resType} request returned HTTP ${status}`,
              },
              occurrenceCount: 1,
            })
          );
        });

        page.on('requestfailed', (req: Request) => {
          if (scannerAbortedRequests.has(req)) return;
          const resType = req.resourceType();
          if (resType !== 'xhr' && resType !== 'fetch' && resType !== 'document') return;

          let reqOrigin = '';
          try {
            reqOrigin = new URL(req.url()).origin;
          } catch {
            return;
          }
          if (!isApprovedOrigin(reqOrigin, targetProfile)) return;

          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:reqfailed:${pageOutcomes.length}`,
              ruleId: 'runtime-http-error',
              checkType: 'RuntimeTelemetry',
              status: 'FAIL',
              category: 'HTTP_ERROR',
              severity: 'high',
              pageId,
              pageUrl: displayUrl,
              target: sanitizeScanDisplayUrl(req.url()),
              evidence: {
                expected: 'Network transport succeeds',
                observed: 'Transport failure while requesting a first-party endpoint',
              },
              occurrenceCount: 1,
            })
          );
        });

        let redirectIssue: 'redirect_loop' | 'redirect_limit' | undefined;
        let restrictedRedirect = false;

        try {
          const navigation = await navigate(page, entry.url, 8000);
          if (navigation.kind === 'loaded') {
            // A signed-in app fetches its data after the document loads: let that finish before looking.
            if (request.useSavedLogin || request.apiOrigins?.length) await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
            docResponseStatus = navigation.response?.status() ?? null;
          } else {
            docResponseStatus = navigation.status;
            if (navigation.kind === 'restricted') restrictedRedirect = true;
            else redirectIssue = navigation.kind;
          }
        } catch {
          if (cancelled || Date.now() >= deadlineAt) {
            if (Date.now() >= deadlineAt) deadlineReached = true;
            return;
          }
          const observed = 'Navigation failed before the document finished loading';
          pageOutcomes.push({
            id: `${pageId}:goto-fail`,
            ruleId: 'route-health',
            checkType: 'RouteHealth',
            status: 'FAIL',
            category: 'HTTP_ERROR',
            severity: 'high',
            pageId,
            pageUrl: displayUrl,
            target: entryPath,
            evidence: { expected: 'Document loads successfully', observed },
            occurrenceCount: 1,
          });
          pageCoverage.push({
            code: 'inspection_incomplete',
            message: observed,
            pageId,
            target: entryPath,
            count: 1,
          });
          record.inspectionScope = 'skipped';
          return;
        }

        if (redirectIssue) {
          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:${redirectIssue}`,
              ruleId: 'route-health',
              checkType: 'RouteHealth',
              status: 'FAIL',
              category: 'HTTP_ERROR',
              severity: 'high',
              pageId,
              pageUrl: displayUrl,
              target: entryPath,
              evidence: {
                expected: 'Single-pass route resolution',
                statusCode: docResponseStatus ?? undefined,
                observed: redirectIssue === 'redirect_loop'
                  ? 'Redirect loop detected'
                  : 'Redirect chain exceeded the allowed number of hops',
              },
              occurrenceCount: 1,
            })
          );
          record.inspectionScope = 'skipped';
          pageCoverage.push({
            code: 'inspection_incomplete',
            message: 'Document inspection ended before a final page was reached',
            pageId,
            target: entryPath,
            count: 1,
          });
          return;
        }

        const finalUrl = page.url();
        const finalParsed = isSupportedHttpUrl(finalUrl) ? new URL(finalUrl) : null;
        const finalPath = finalParsed ? sanitizeScanPath(finalParsed.pathname) : entryPath;
        const finalDisplayUrl = finalParsed ? sanitizeScanDisplayUrl(finalUrl) : displayUrl;

        if (restrictedRedirect || !finalParsed || !isApprovedOrigin(finalParsed.origin, targetProfile)) {
          pageOutcomes.push({
            id: `${pageId}:redirect-restricted`,
            ruleId: 'route-health',
            checkType: 'RouteHealth',
            status: 'RESTRICTED',
            pageId,
            pageUrl: displayUrl,
            target: entryPath,
            evidence: {
              observed: 'Navigation did not reach an approved target route',
              statusCode: docResponseStatus ?? undefined,
            },
            occurrenceCount: 1,
          });
          pageCoverage.push(
            sanitizeCoverageEvent({
              code: restrictedRedirect ? 'blocked_request' : 'external_origin',
              message: 'Navigation did not reach an approved target route',
              pageId,
              target: entryPath,
              count: 1,
            })
          );
          record.inspectionScope = 'restricted';
          return;
        }

        // Known sign-in redirect classification
        const isAuthRedirect =
          targetProfile.authRedirectPaths.includes(finalPath) &&
          !targetProfile.authRedirectPaths.includes(entryPath);

        if (isAuthRedirect) {
          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:auth-redirect`,
              ruleId: 'route-health',
              checkType: 'RouteHealth',
              status: 'RESTRICTED',
              pageId,
              pageUrl: displayUrl,
              target: entryPath,
              evidence: {
                statusCode: docResponseStatus ?? 302,
                observed: `Redirected to authentication gate ${finalPath}`,
              },
              occurrenceCount: 1,
            })
          );
          pageCoverage.push(
            sanitizeCoverageEvent({
              code: 'auth_redirect',
              message: `Authentication required (${entryPath} redirected to ${finalPath})`,
              pageId,
              target: entryPath,
              count: 1,
            })
          );
          record.inspectionScope = 'restricted';
          record.requestedUrl = displayUrl;
          record.displayUrl = finalDisplayUrl;
          return;
        }

        if (finalDisplayUrl !== displayUrl) {
          record.requestedUrl = displayUrl;
          record.displayUrl = finalDisplayUrl;
        }
        if (docResponseStatus !== null && docResponseStatus >= 400) {
          const isRequired = matchApprovedRoute(entryPath, targetProfile)?.required;
          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:doc-http`,
              ruleId: 'route-health',
              checkType: 'RouteHealth',
              status: 'FAIL',
              category: 'HTTP_ERROR',
              severity:
                docResponseStatus >= 500 || isRequired ? 'high' : 'medium',
              pageId,
              pageUrl: finalDisplayUrl,
              target: entryPath,
              evidence: {
                statusCode: docResponseStatus,
                expected: 'HTTP 200 route response',
                observed: `Document returned HTTP ${docResponseStatus}`,
              },
              occurrenceCount: 1,
            })
          );
        }

        if (docResponseStatus != null && docResponseStatus >= 200 && docResponseStatus < 300) {
          pageOutcomes.push({
            id: `${pageId}:doc-http`,
            ruleId: 'route-health',
            checkType: 'RouteHealth',
            status: 'PASS',
            pageId,
            pageUrl: finalDisplayUrl,
            target: finalPath,
            evidence: {
              statusCode: docResponseStatus,
              expected: 'Successful document response',
              observed: `Document returned HTTP ${docResponseStatus}`,
            },
            occurrenceCount: 1,
          });
        }

        // Wait boundedly for app-readiness marker and delayed async telemetry/images
        if (targetProfile.readinessSelector && docResponseStatus === 200) {
          const ready = await page
            .locator(targetProfile.readinessSelector)
            .first()
            .waitFor({
              state: 'visible',
              timeout: Math.min(800, Math.max(150, deadlineAt - Date.now())),
            })
            .then(() => true, () => false);
          const observed = ready
            ? 'The configured readiness indicator was visible'
            : 'The readiness indicator did not become visible within the observation window';
          pageOutcomes.push({
            id: `${pageId}:app-readiness`,
            ruleId: 'app-readiness',
            checkType: 'ExpectedUiState',
            status: ready ? 'PASS' : 'SKIPPED',
            pageId,
            pageUrl: finalDisplayUrl,
            target: targetProfile.readinessSelector,
            evidence: { expected: 'Configured readiness indicator becomes visible', observed },
            occurrenceCount: 1,
          });
          if (!ready) {
            pageCoverage.push({
              code: 'readiness_not_observed',
              message: observed,
              pageId,
              target: targetProfile.readinessSelector,
              count: 1,
            });
          }
        }
        initialNavComplete = true;

        const settleMs = Math.min(240, Math.max(40, deadlineAt - Date.now()));
        if (settleMs > 40) {
          await new Promise((r) => setTimeout(r, settleMs));
        }

        // Collect DOM snapshot using self-contained function
        const markerSelectors = [
          ...targetProfile.soft404Markers.expectedMarkerSelectors,
          ...targetProfile.soft404Markers.notFoundSelectors,
          ...targetProfile.priceRulesByRoute.map((r) => r.selector),
          ...targetProfile.requiredImagesByRoute.map((r) => r.selector),
        ];

        const rawSnapshot = await page.evaluate(collectDomSnapshotInPage, {
          budgetMs: Math.min(2000, Math.max(300, deadlineAt - Date.now())),
          markerSelectors,
          allowedQueryKeys: targetProfile.allowedIdentityQueryKeys,
          allowHashRoutes: targetProfile.allowHashRoutes,
        });
        const snapshot = finalizeDomSnapshot(rawSnapshot);

        // Escalate pageerror severity if app readiness marker was missing
        if (sawPageError && targetProfile.readinessSelector) {
          const hasReady = snapshot.markers.some(
            (m) => m.selector === targetProfile.readinessSelector && m.visible
          );
          if (!hasReady) {
            for (const o of pageOutcomes) {
              if (o.category === 'CONSOLE_ERROR') o.severity = 'high';
            }
          }
        }

        if (docResponseStatus === 200) {
          const evalRes = evaluateDomSnapshotChecks({
            pageId,
            snapshot,
            domainProfile,
            targetProfile,
            responseStatus: docResponseStatus,
          });
          pageOutcomes.push(...evalRes.outcomes);
          pageCoverage.push(...evalRes.coverageEvents);
        } else {
          const observed = docResponseStatus == null
            ? 'Document HTTP status was unavailable'
            : `Document returned HTTP ${docResponseStatus}`;
          pageOutcomes.push({
            id: `${pageId}:dom-inspection`,
            ruleId: 'dom-inspection',
            checkType: 'RouteHealth',
            status: 'SKIPPED',
            pageId,
            pageUrl: finalDisplayUrl,
            target: finalPath,
            evidence: { expected: 'HTTP 200 document for DOM checks', observed },
            occurrenceCount: 1,
          });
          pageCoverage.push({
            code: 'dom_checks_skipped',
            message: observed,
            pageId,
            target: finalPath,
            count: 1,
          });
        }

        // Enqueue newly discovered approved same-origin links in bounded BFS order
        if (entry.depth < budgets.maxDepth) {
          for (const rawLink of rawSnapshot.links) {
            if (queuedOrVisited.size >= budgets.maxPages + MAX_QUEUE_SIZE) break;
            if (queue.length >= MAX_QUEUE_SIZE) break;
            if (rawLink.isDownloadOrAction || hasEmbeddedCredentials(rawLink.href)) {
              continue;
            }
            let resolved: URL;
            try {
              resolved = new URL(rawLink.href, rawSnapshot.baseURI || entry.url);
            } catch {
              continue;
            }
            if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
              continue;
            }
            if (!isApprovedOrigin(resolved.origin, targetProfile)) continue;
            const linkPath = sanitizeScanPath(resolved.pathname);
            if (isDeniedRoute(linkPath, targetProfile)) continue;
            if (!matchApprovedRoute(linkPath, targetProfile)) continue;

            const key = buildCanonicalCrawlKey(resolved.href, {
              allowedQueryKeys: targetProfile.allowedIdentityQueryKeys,
              allowHashRoutes: targetProfile.allowHashRoutes,
            });
            if (!key || queuedOrVisited.has(key)) continue;

            queuedOrVisited.add(key);
            queue.push({
              url: resolved.href,
              canonicalKey: key,
              depth: entry.depth + 1,
              sourcePageId: pageId,
            });
          }
        }

        const hasRouteInteractions =
          effectiveCheckInteractions &&
          docResponseStatus === 200 &&
          targetProfile.fixtureInteractions.some((r) =>
            matchesRoutePattern(finalPath, r.routePattern)
          );
        if (hasRouteInteractions) {
          serialInteractionPages.push({
            url: finalUrl,
            pageId,
            pathname: finalPath,
          });
        }

        // Single-page apps call their API only after their script has run, which is usually after the
        // normal observation window. If none was seen yet, wait (bounded) for the network to go quiet.
        if (resilienceOn && endpointUrls.length === 0 && docResponseStatus !== null && docResponseStatus >= 200 && docResponseStatus < 300) {
          const spare = deadlineAt - Date.now() - RESILIENCE_RESERVE_MS;
          if (spare > 300) {
            await page.waitForLoadState('networkidle', { timeout: Math.min(RESILIENCE_DISCOVERY_WAIT_MS, spare) }).catch(() => {});
          }
        }

        if (
          throttleOn &&
          throttleCandidates.length < THROTTLE_MAX_PAGES &&
          docResponseStatus !== null &&
          docResponseStatus >= 200 &&
          docResponseStatus < 300
        ) {
          throttleCandidates.push({ pageId, navigateUrl: finalUrl });
        }

        if (
          offlineOn &&
          offlineCandidates.length < OFFLINE_MAX_PAGES &&
          docResponseStatus !== null &&
          docResponseStatus >= 200 &&
          docResponseStatus < 300
        ) {
          offlineCandidates.push({ pageId, navigateUrl: finalUrl });
        }

        if (resilienceOn && docResponseStatus !== null && docResponseStatus >= 200 && docResponseStatus < 300 && endpointUrls.length > 0) {
          const baseline = await page.evaluate(collectResilienceProbe).catch(() => null);
          if (baseline) {
            faultCandidates.push({
              pageId,
              navigateUrl: finalUrl,
              endpointUrls: [...endpointUrls],
              baseline,
              baselineExceptionKeys: new Set(baselineExceptionKeys),
            });
          }
        }

        if (!pageOutcomes.some((outcome) => outcome.category === 'CONSOLE_ERROR')) {
          pageOutcomes.push({
            id: `${pageId}:console-clear`,
            ruleId: 'runtime-console-error',
            checkType: 'RuntimeTelemetry',
            status: 'PASS',
            pageId,
            pageUrl: finalDisplayUrl,
            target: finalPath,
            evidence: {
              expected: 'No console errors or uncaught exceptions during observation',
              observed: 'No console errors or uncaught exceptions observed',
            },
            occurrenceCount: 1,
          });
        }
        const vitalsSnapshot = (await page
          .evaluate((key: string) => {
            const win = window as unknown as Record<string, unknown>;
            const flusher = win.__bhramastraFlushVitals;
            if (typeof flusher === 'function') {
              return (flusher as () => unknown)();
            }
            return win[key] ?? null;
          }, VITALS_COLLECTOR_SNAPSHOT_KEY)
          .catch(() => null)) as VitalsPageSnapshot | null;
        const cdpCollected = cdpTelemetry
          ? await cdpTelemetry.collect().catch(() => undefined)
          : undefined;
        const cdpEval = evaluateCdpTelemetry({
          pageId,
          pageUrl: finalDisplayUrl,
          domainProfile,
          telemetry: cdpCollected,
          runtime: 'playwright',
          diagnostics: request.diagnostics,
        });
        pageOutcomes.push(...cdpEval.outcomes);
        pageCoverage.push(...cdpEval.coverageEvents);
        const pageVitals = buildPageVitalsFromSnapshot(
          pageId,
          finalDisplayUrl,
          vitalsSnapshot,
          cdpCollected
        );
        if (pageVitals) {
          record.vitals = pageVitals;
        }
        if (resolveScanDiagnostics(request.diagnostics).performance) {
          pageOutcomes.push(
            ...evaluateLayoutShift({
              pageId,
              pageUrl: finalDisplayUrl,
              vitals: pageVitals ?? undefined,
              budget: domainProfile.perfBudget,
              failSeverity: domainProfile.severityDefaults.PERFORMANCE_BUDGET,
            })
          );
        }
        if (runtimeOverflow > 0) {
          pageCoverage.push({
            code: 'collection_limit',
            message: `${runtimeOverflow} further console or exception events were not listed`,
            pageId,
            target: finalDisplayUrl,
            count: runtimeOverflow,
          });
        }
        record.inspectionScope = 'rendered_page';
      } catch {
        // Keep the attempt and any observations collected before the browser stopped.
      } finally {
        if (record.inspectionScope === 'pending') {
          const expired = Date.now() >= deadlineAt;
          if (expired) deadlineReached = true;
          record.inspectionScope = 'skipped';
          pageCoverage.push({
            code: cancelled ? 'user_cancelled' : expired ? 'deadline_exceeded' : 'inspection_incomplete',
            message: cancelled
              ? 'Scan was cancelled before page inspection finished'
              : expired
                ? 'The scan deadline arrived before page inspection finished'
                : 'Page inspection ended before its DOM snapshot was saved',
            pageId,
            target: record.displayUrl,
            count: 1,
          });
        }
        record.responseStatus = docResponseStatus;
        record.durationMs = Math.max(0, Date.now() - pageStartedAt);
        record.outcomes = mergeDuplicateOutcomes(pageOutcomes);
        await cdpTelemetry?.dispose().catch(() => {});
        await openedPage?.close().catch(() => {});
      }
    };

    // Phase 1: Bounded BFS read-only crawl with 2 concurrent page slots
    const concurrency = Math.max(
      1,
      Math.min(2, options.concurrency ?? (budgets.maxPages > 1 ? 2 : 1))
    );

    const workerLoop = async () => {
      while (true) {
        if (cancelled || Date.now() >= deadlineAt) {
          if (Date.now() >= deadlineAt) deadlineReached = true;
          return;
        }
        if (attemptedPages >= budgets.maxPages) return;
        const next = queue.shift();
        if (!next) return;

        await inspectQueueEntry(next);
        emitProgress(`Finished attempt for ${sanitizeScanPath(next.url)}`);
      }
    };

    // Seed page is visited first so initial links populate queue before second slot drains
    if (queue.length > 0 && attemptedPages < budgets.maxPages && !cancelled && Date.now() < deadlineAt) {
      const first = queue.shift()!;
      await inspectQueueEntry(first);
      emitProgress('Finished inspecting the seed route');
    }

    if (queue.length > 0 && attemptedPages < budgets.maxPages && !cancelled && Date.now() < deadlineAt) {
      await Promise.all(
        Array.from({ length: concurrency }, () => workerLoop())
      );
    }

    // Phase 2: Serial fixture interaction checks & E-commerce search expectation checks
    if (
      effectiveCheckInteractions &&
      !cancelled &&
      Date.now() + 200 < deadlineAt
    ) {
      const visitedSearchRoutes = new Set<string>();

      for (const item of serialInteractionPages) {
        if (cancelled || Date.now() + 200 >= deadlineAt) {
          if (Date.now() + 200 >= deadlineAt) deadlineReached = true;
          break;
        }

        const targetPageResult = recordedPages.find((p) => p.pageId === item.pageId);
        if (!targetPageResult) continue;

        const matchingRules = targetProfile.fixtureInteractions
          .filter((r) => matchesRoutePattern(item.pathname, r.routePattern))
          .slice(0, MAX_INTERACTIONS_PER_PAGE);

        if (matchingRules.length > 0) {
          const intPage = await context.newPage();
          pageRecords.set(intPage, targetPageResult);
          try {
            if ((await navigate(intPage, item.url, 4000)).kind !== 'loaded') continue;
            for (const rule of matchingRules) {
              if (cancelled || Date.now() + 150 >= deadlineAt) break;
              emitProgress(`Checking interaction: ${rule.label}`);
              const res = await runBrowserInteractionRule(
                intPage,
                item.pageId,
                item.url,
                item.pathname,
                rule,
                domainProfile,
                targetProfile,
                deadlineAt
              );
              targetPageResult.outcomes.push(res.outcome);
              if (res.coverageEvent) {
                targetPageResult.coverageEvents.push(res.coverageEvent);
              }
            }
          } finally {
            await intPage.close().catch(() => {});
          }
        }

        if (
          domainProfile.id === 'ecommerce' &&
          targetProfile.searchFixture &&
          matchesRoutePattern(item.pathname, targetProfile.searchFixture.routePattern) &&
          !visitedSearchRoutes.has(targetProfile.searchFixture.searchUrl) &&
          Date.now() + 400 < deadlineAt
        ) {
          visitedSearchRoutes.add(targetProfile.searchFixture.searchUrl);
          emitProgress('Verifying E-commerce search fixture');
          const searchOutcomes = await runEcommerceSearchFixture(
            context,
            navigate,
            seedParsed.origin,
            item.pageId,
            targetProfile,
            deadlineAt
          );
          targetPageResult.outcomes.push(...searchOutcomes);
        }

        targetPageResult.outcomes = mergeDuplicateOutcomes(targetPageResult.outcomes);
      }
    }

    // Phase 3 (opt-in): reload pages with one first-party API failing at a time.
    if (resilienceOn && !cancelled) {
      if (faultCandidates.length === 0) {
        topCoverageEvents.push({
          code: 'resilience_skipped',
          message: 'No first-party API requests were observed on the inspected pages, so there was nothing to fail',
          count: 1,
        });
      } else {
        const faultResult = await runFaultPass({
          context,
          navigate,
          candidates: faultCandidates,
          faults: resilienceFaults,
          domainProfile,
          deadlineAt,
          isCancelled: () => cancelled,
          onPageOpened: (faultPage, pageId) => {
            const owner = recordedPages.find((p) => p.pageId === pageId);
            if (owner) pageRecords.set(faultPage, owner);
          },
          onProgress: emitProgress,
        });
        for (const [pageId, outcomes] of faultResult.outcomesByPage) {
          const owner = recordedPages.find((p) => p.pageId === pageId);
          if (owner) owner.outcomes = mergeDuplicateOutcomes([...owner.outcomes, ...outcomes]);
        }
        for (const [pageId, events] of faultResult.coverageByPage) {
          recordedPages.find((p) => p.pageId === pageId)?.coverageEvents.push(...events);
        }
        topCoverageEvents.push(...faultResult.runCoverage);
      }
    }

    // Phase 4 (opt-in): reload pages on a slow connection and compare with a normal load.
    if (throttleOn && !cancelled) {
      if (throttleCandidates.length === 0) {
        topCoverageEvents.push({
          code: 'throttling_skipped',
          message: 'No page loaded successfully, so there was nothing to test on a slow connection',
          count: 1,
        });
      } else {
        const throttleResult = await runThrottlePass({
          context,
          navigate,
          setNetworkShaping,
          candidates: throttleCandidates,
          profiles: throttleProfiles,
          domainProfile,
          deadlineAt,
          isCancelled: () => cancelled,
          onPageOpened: (throttlePage, pageId) => {
            const owner = recordedPages.find((p) => p.pageId === pageId);
            if (owner) pageRecords.set(throttlePage, owner);
          },
          onProgress: emitProgress,
        });
        for (const [pageId, outcomes] of throttleResult.outcomesByPage) {
          const owner = recordedPages.find((p) => p.pageId === pageId);
          if (owner) owner.outcomes = mergeDuplicateOutcomes([...owner.outcomes, ...outcomes]);
        }
        for (const [pageId, events] of throttleResult.coverageByPage) {
          recordedPages.find((p) => p.pageId === pageId)?.coverageEvents.push(...events);
        }
        topCoverageEvents.push(...throttleResult.runCoverage);
      }
    }

    // Phase 5 (opt-in): cut the connection on a loaded page and watch what it does.
    if (offlineOn && !cancelled) {
      if (offlineCandidates.length === 0) {
        topCoverageEvents.push({
          code: 'offline_skipped',
          message: 'No page loaded successfully, so there was nothing to test with a lost connection',
          count: 1,
        });
      } else {
        const offlineResult = await runOfflinePass({
          context,
          navigate,
          setOffline,
          candidates: offlineCandidates,
          domainProfile,
          deadlineAt,
          isCancelled: () => cancelled,
          onPageOpened: (offlinePage, pageId) => {
            const owner = recordedPages.find((p) => p.pageId === pageId);
            if (owner) pageRecords.set(offlinePage, owner);
          },
          onProgress: emitProgress,
        });
        for (const [pageId, outcomes] of offlineResult.outcomesByPage) {
          const owner = recordedPages.find((p) => p.pageId === pageId);
          if (owner) owner.outcomes = mergeDuplicateOutcomes([...owner.outcomes, ...outcomes]);
        }
        for (const [pageId, events] of offlineResult.coverageByPage) {
          recordedPages.find((p) => p.pageId === pageId)?.coverageEvents.push(...events);
        }
        topCoverageEvents.push(...offlineResult.runCoverage);
      }
    }

    if (!cancelled && attemptedPages >= budgets.maxPages && queue.length > 0) {
      topCoverageEvents.push({
        code: 'page_limit_reached',
        message: 'The page limit was reached with eligible routes still queued',
        count: queue.length,
      });
    }

    if (cancelled) {
      topCoverageEvents.push(
        sanitizeCoverageEvent({
          code: 'user_cancelled',
          message: 'Deep crawl cancelled by user',
          count: 1,
        })
      );
    } else if (deadlineReached || Date.now() >= deadlineAt) {
      deadlineReached = true;
      topCoverageEvents.push(
        sanitizeCoverageEvent({
          code: 'deadline_exceeded',
          message: 'Deep crawl reached wall-clock deadline; returning completed observations',
          count: 1,
        })
      );
    }

    const finishedAt = Date.now();
    const finalStatus: ScanRun['status'] = cancelled
      ? 'cancelled'
      : deadlineReached
        ? 'partial'
        : 'completed';
    const terminalReason = cancelled
      ? 'user_cancelled'
      : deadlineReached
        ? 'deadline_exceeded'
        : undefined;

    sequence += 1;
    const finalRun = buildRunSnapshot({
      sequence,
      status: finalStatus,
      finishedAt,
      terminalReason,
      pages: recordedPages,
      coverageEvents: topCoverageEvents,
      progress: {
        attemptedPages,
        maxPages: budgets.maxPages,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck:
          finalStatus === 'completed'
            ? 'Deep scan complete'
            : `Stopped (${terminalReason})`,
      },
    });
    options.onProgress?.(finalRun);
    return finalRun;
  } finally {
    if (context) {
      await context.close().catch(() => {});
    }
    await browser.close().catch(() => {});
    await browserNetwork.close();
  }
}
