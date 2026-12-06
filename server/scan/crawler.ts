import { chromium, type BrowserContext, type Page, type Request, type Response } from 'playwright';
import {
  clampScanBudgets,
  SCAN_SCHEMA_VERSION,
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
  sanitizeScanDisplayUrl,
  sanitizeScanPath,
  sanitizeScanRun,
} from '../../src/scan/redact.ts';
import { finalizeDomSnapshot } from '../../src/scan/snapshot.ts';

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
const MAX_REDIRECTS = 6;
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
    await page.goto(knownUrl, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(4000, Math.max(500, deadlineAt - Date.now())),
    });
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
      await page.goto(emptyUrl, {
        waitUntil: 'domcontentloaded',
        timeout: Math.min(4000, Math.max(500, deadlineAt - Date.now())),
      });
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
    matchTargetProfileForUrl(request.targetUrl, request.domainProfileId, extraOrigins);
  const usingReadonlyFallback = Boolean(
    !matchedProfile &&
      !request.targetProfileId &&
      options.allowReadonlySeedTarget
  );
  const targetProfile = usingReadonlyFallback
    ? createReadonlySeedTargetProfile(request.targetUrl, request.domainProfileId)
    : matchedProfile;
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
  const completedPages: PageResult[] = [];
  const topCoverageEvents: CoverageEvent[] = [];
  const queuedOrVisited = new Set<string>([seedKey]);
  const queue: QueueEntry[] = [
    { url: request.targetUrl, canonicalKey: seedKey, depth: 0 },
  ];
  let attemptedPages = 0;
  let pageCounter = 0;
  let cancelled = Boolean(options.signal?.aborted);
  let deadlineReached = false;

  const emitProgress = (currentCheck: string) => {
    sequence += 1;
    options.onProgress?.(
      buildRunSnapshot({
        sequence,
        status: 'running',
        pages: [...completedPages],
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

  const browser = await chromium.launch({
    headless: options.headless ?? true,
  });

  const scannerAbortedRequests = new WeakSet<Request>();
  let context: BrowserContext | null = null;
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
    });

    // Enforce strict origin & route/method boundaries at browser context layer
    await context.route('**/*', async (route) => {
      const req = route.request();
      const rawUrl = req.url();
      if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
        await route.continue();
        return;
      }

      if (!isSupportedHttpUrl(rawUrl)) {
        scannerAbortedRequests.add(req);
        topCoverageEvents.push(
          sanitizeCoverageEvent({
            code: 'blocked_request',
            message: 'Blocked unsupported URL scheme in runner',
            count: 1,
          })
        );
        await route.abort('blockedbyclient');
        return;
      }

      const parsed = new URL(rawUrl);
      if (!isApprovedOrigin(parsed.origin, targetProfile)) {
        scannerAbortedRequests.add(req);
        topCoverageEvents.push(
          sanitizeCoverageEvent({
            code: 'blocked_request',
            message: `Blocked request to unapproved origin ${parsed.origin}`,
            count: 1,
          })
        );
        await route.abort('blockedbyclient');
        return;
      }

      const path = parsed.pathname || '/';
      const method = req.method().toUpperCase();
      if (isDeniedRoute(path, targetProfile) || (method !== 'GET' && method !== 'HEAD')) {
        scannerAbortedRequests.add(req);
        topCoverageEvents.push(
          sanitizeCoverageEvent({
            code: 'blocked_request',
            message: `Blocked ${method} request to restricted route ${sanitizeScanPath(path)}`,
            count: 1,
          })
        );
        await route.abort('blockedbyclient');
        return;
      }

      await route.continue();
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

      pageCounter += 1;
      const pageId = `page-${pageCounter}`;
      const pageStartedAt = Date.now();
      const displayUrl = sanitizeScanDisplayUrl(entry.url);
      const entryPath = sanitizeScanPath(new URL(entry.url).pathname);

      emitProgress(`Inspecting ${entryPath}`);

      const page = await context!.newPage();
      const pageOutcomes: CheckOutcome[] = [];
      const pageCoverage: CoverageEvent[] = [];
      let observedRequestCount = 0;
      let docResponseStatus: number | null = null;
      let initialNavComplete = false;
      let sawPageError = false;

      // Register Playwright listeners BEFORE calling page.goto
      page.on('pageerror', (err) => {
        sawPageError = true;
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
              errorClass: err.name || 'Error',
              expected: 'Zero uncaught page exceptions',
              observed: `Uncaught ${err.name || 'Error'}: ${err.message}`,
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
              observed: `Console error: ${text}`,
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
        if (status < 400) return;

        const endpointDisplay = sanitizeScanDisplayUrl(res.url());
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
              observed: `Transport failure: ${req.failure()?.errorText || 'Network error'}`,
            },
            occurrenceCount: 1,
          })
        );
      });

      try {
        const navTimeout = Math.min(8000, Math.max(800, deadlineAt - Date.now()));
        let gotoRes: Response | null = null;
        let redirectLoopDetected = false;

        try {
          gotoRes = await page.goto(entry.url, {
            waitUntil: 'domcontentloaded',
            timeout: navTimeout,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/ERR_TOO_MANY_REDIRECTS|redirect/i.test(msg)) {
            redirectLoopDetected = true;
          } else if (cancelled || Date.now() >= deadlineAt) {
            if (Date.now() >= deadlineAt) deadlineReached = true;
            return;
          } else {
            pageOutcomes.push(
              sanitizeCheckOutcome({
                id: `${pageId}:goto-fail`,
                ruleId: 'route-health',
                checkType: 'RouteHealth',
                status: 'FAIL',
                category: 'HTTP_ERROR',
                severity: 'high',
                pageId,
                pageUrl: displayUrl,
                target: entryPath,
                evidence: {
                  expected: 'HTTP 200 document load',
                  observed: `Navigation failed: ${msg}`,
                },
                occurrenceCount: 1,
              })
            );
          }
        }

        if (redirectLoopDetected) {
          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:redirect-loop`,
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
                observed: 'Redirect loop detected (ERR_TOO_MANY_REDIRECTS)',
              },
              occurrenceCount: 1,
            })
          );
          completedPages.push({
            pageId,
            displayUrl,
            depth: entry.depth,
            sourcePageId: entry.sourcePageId,
            responseStatus: 302,
            inspectionScope: 'rendered_page',
            durationMs: Math.max(0, Date.now() - pageStartedAt),
            startedAt: pageStartedAt,
            outcomes: mergeDuplicateOutcomes(pageOutcomes),
            coverageEvents: pageCoverage,
          });
          return;
        }

        docResponseStatus = gotoRes ? gotoRes.status() : null;

        // Inspect redirect chain length and destinations
        const redirectChain: string[] = [];
        let curReq: Request | null = gotoRes?.request() ?? null;
        while (curReq) {
          const prev = curReq.redirectedFrom();
          if (prev) {
            redirectChain.unshift(sanitizeScanPath(new URL(prev.url()).pathname));
          }
          curReq = prev;
        }

        const finalUrl = page.url();
        const finalParsed = isSupportedHttpUrl(finalUrl) ? new URL(finalUrl) : null;
        const finalPath = finalParsed ? sanitizeScanPath(finalParsed.pathname) : entryPath;
        const finalDisplayUrl = finalParsed ? sanitizeScanDisplayUrl(finalUrl) : displayUrl;

        if (redirectChain.length > MAX_REDIRECTS) {
          pageOutcomes.push(
            sanitizeCheckOutcome({
              id: `${pageId}:redirect-limit`,
              ruleId: 'route-health',
              checkType: 'RouteHealth',
              status: 'FAIL',
              category: 'HTTP_ERROR',
              severity: 'high',
              pageId,
              pageUrl: finalDisplayUrl,
              target: entryPath,
              evidence: {
                expected: `<= ${MAX_REDIRECTS} redirects`,
                observed: `Excessive redirects (${redirectChain.length})`,
              },
              occurrenceCount: 1,
            })
          );
        }

        if (!finalParsed || !isApprovedOrigin(finalParsed.origin, targetProfile)) {
          pageCoverage.push(
            sanitizeCoverageEvent({
              code: 'external_origin',
              message: 'Navigation redirected outside approved target origin',
              pageId,
              target: entryPath,
              count: 1,
            })
          );
          completedPages.push({
            pageId,
            displayUrl,
            depth: entry.depth,
            sourcePageId: entry.sourcePageId,
            responseStatus: docResponseStatus,
            inspectionScope: 'restricted',
            durationMs: Math.max(0, Date.now() - pageStartedAt),
            startedAt: pageStartedAt,
            outcomes: mergeDuplicateOutcomes(pageOutcomes),
            coverageEvents: pageCoverage,
          });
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
          completedPages.push({
            pageId,
            displayUrl,
            depth: entry.depth,
            sourcePageId: entry.sourcePageId,
            responseStatus: docResponseStatus,
            inspectionScope: 'restricted',
            durationMs: Math.max(0, Date.now() - pageStartedAt),
            startedAt: pageStartedAt,
            outcomes: mergeDuplicateOutcomes(pageOutcomes),
            coverageEvents: pageCoverage,
          });
          return;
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

        // Wait boundedly for app-readiness marker and delayed async telemetry/images
        if (targetProfile.readinessSelector) {
          await page
            .locator(targetProfile.readinessSelector)
            .first()
            .waitFor({
              state: 'visible',
              timeout: Math.min(800, Math.max(150, deadlineAt - Date.now())),
            })
            .catch(() => {});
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

        completedPages.push({
          pageId,
          displayUrl: finalDisplayUrl,
          depth: entry.depth,
          sourcePageId: entry.sourcePageId,
          responseStatus: docResponseStatus,
          inspectionScope: 'rendered_page',
          durationMs: Math.max(0, Date.now() - pageStartedAt),
          startedAt: pageStartedAt,
          outcomes: mergeDuplicateOutcomes(pageOutcomes),
          coverageEvents: pageCoverage,
        });
      } finally {
        await page.close().catch(() => {});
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

        attemptedPages += 1;
        await inspectQueueEntry(next);
        emitProgress(`Inspected ${completedPages.length} / ${budgets.maxPages} pages`);
      }
    };

    // Seed page is visited first so initial links populate queue before second slot drains
    if (queue.length > 0 && attemptedPages < budgets.maxPages && !cancelled && Date.now() < deadlineAt) {
      const first = queue.shift()!;
      attemptedPages += 1;
      await inspectQueueEntry(first);
      emitProgress(`Inspected ${completedPages.length} / ${budgets.maxPages} pages`);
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

        const targetPageResult = completedPages.find((p) => p.pageId === item.pageId);
        if (!targetPageResult) continue;

        const matchingRules = targetProfile.fixtureInteractions
          .filter((r) => matchesRoutePattern(item.pathname, r.routePattern))
          .slice(0, MAX_INTERACTIONS_PER_PAGE);

        if (matchingRules.length > 0) {
          const intPage = await context.newPage();
          try {
            await intPage.goto(item.url, {
              waitUntil: 'domcontentloaded',
              timeout: Math.min(4000, Math.max(500, deadlineAt - Date.now())),
            });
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
      pages: completedPages,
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
  }
}
