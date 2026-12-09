import { buildPageVitalsFromSnapshot } from '../collector/stepVitalsWindow';
import { capturePageVitalsInTab } from './browserDeepCrawl';
import {
  clampScanBudgets,
  isTerminalScanStatus,
  SCAN_SCHEMA_VERSION,
  type ActiveTabInfo,
  type CheckOutcome,
  type CoverageEvent,
  type DomSnapshot,
  type FixtureActionExecutionResult,
  type PageResult,
  type ScanRequest,
  type ScanRun,
} from './contracts';
import {
  buildOutcomeFromFixtureAction,
  evaluateDomSnapshotChecks,
  mergeDuplicateOutcomes,
} from './checks/evaluators';
import {
  createReadonlySeedTargetProfile,
  findQuickEligibleFixtureRule,
  getDomainProfile,
  getTargetProfile,
  isApprovedOrigin,
  matchApprovedRoute,
  matchTargetProfileForUrl,
  type TargetProfile,
} from './profiles';
import {
  hasEmbeddedCredentials,
  isSupportedHttpUrl,
  sanitizeCoverageEvent,
  sanitizeScanDisplayUrl,
  sanitizeScanPath,
} from './redact';
import {
  getScanRun,
  updateScanRunMonotonic,
} from '../storage/scanStore';

/**
 * The target a Quick run uses: an explicit or matching built-in profile, else, only when the tester asked for
 * link checks, a read-only profile for the open tab's origin (deny routes such as /logout and /checkout still apply).
 */
function resolveQuickTarget(request: ScanRequest, tabUrl: string | undefined): TargetProfile | null {
  const known =
    getTargetProfile(request.targetProfileId) ??
    (tabUrl ? matchTargetProfileForUrl(tabUrl, request.domainProfileId) : null);
  if (known) return known;
  if (request.quickPreset === 'page_plus_links' && tabUrl) {
    return createReadonlySeedTargetProfile(tabUrl, request.domainProfileId);
  }
  return null;
}

const LIVE_CAPTURE_KEY = 'bhramastra:liveCapture';

export interface ActiveQuickController {
  runId: string;
  cancel: () => void;
}

const activeQuickRuns = new Map<string, ActiveQuickController>();

export function cancelActiveQuickRun(runId: string): boolean {
  const controller = activeQuickRuns.get(runId);
  if (!controller) return false;
  controller.cancel();
  return true;
}

export async function resolveActiveTabForScan(
  windowId?: number
): Promise<ActiveTabInfo> {
  let tabs: chrome.tabs.Tab[] = [];
  if (typeof windowId === 'number') {
    tabs = await chrome.tabs.query({ active: true, windowId }).catch(() => []);
  }
  if (tabs.length === 0) {
    tabs = await chrome.tabs
      .query({ active: true, lastFocusedWindow: true })
      .catch(() => []);
  }
  const activeTab = tabs[0];
  if (!activeTab || typeof activeTab.id !== 'number') {
    return {
      supported: false,
      reason: 'No active browser tab found in the current window.',
    };
  }

  const rawUrl = activeTab.url;
  if (!isSupportedHttpUrl(rawUrl)) {
    return {
      supported: false,
      tabId: activeTab.id,
      windowId: activeTab.windowId,
      reason:
        'Active tab URL is not supported for Quick scan. Open an http or https webpage tab.',
    };
  }

  const parsed = new URL(rawUrl!);
  let documentId: string | undefined;
  if (chrome.webNavigation?.getFrame) {
    try {
      const frame = await chrome.webNavigation.getFrame({
        tabId: activeTab.id,
        frameId: 0,
      });
      if (frame && 'documentId' in frame && typeof frame.documentId === 'string') {
        documentId = frame.documentId;
      }
    } catch {
      // Optional documentId lookup
    }
  }

  return {
    supported: true,
    tabId: activeTab.id,
    windowId: activeTab.windowId,
    documentId,
    url: rawUrl,
    sanitizedUrl: sanitizeScanDisplayUrl(rawUrl!),
    origin: parsed.origin,
    pathname: sanitizeScanPath(parsed.pathname),
  };
}

async function isTabBoundToActiveRecording(tabId: number): Promise<boolean> {
  try {
    const res = await chrome.storage.local.get(LIVE_CAPTURE_KEY);
    const binding = res[LIVE_CAPTURE_KEY] as
      | { tabId?: number; sessionTabIds?: number[]; status?: string }
      | undefined;
    if (!binding || (binding.status !== 'recording' && binding.status !== 'paused')) {
      return false;
    }
    return (
      binding.tabId === tabId ||
      (Array.isArray(binding.sessionTabIds) && binding.sessionTabIds.includes(tabId))
    );
  } catch {
    return false;
  }
}

async function sendMessageToTopFrame<T>(
  tabId: number,
  message: unknown,
  documentId?: string
): Promise<T> {
  const options: chrome.tabs.MessageSendOptions = documentId
    ? { frameId: 0, documentId }
    : { frameId: 0 };

  try {
    return (await chrome.tabs.sendMessage(tabId, message, options)) as T;
  } catch (err) {
    // Retry without documentId if Chrome throws on stale or unsupported option, unless missing receiver
    const msgText = err instanceof Error ? err.message : String(err);
    if (
      documentId &&
      !/Receiving end does not exist|Could not establish connection/i.test(msgText)
    ) {
      return (await chrome.tabs.sendMessage(tabId, message, { frameId: 0 })) as T;
    }
    throw err;
  }
}

async function requestTopFrameSnapshot(
  tabId: number,
  documentId: string | undefined,
  runId: string,
  requestId: string,
  budgetMs: number,
  markerSelectors: string[]
): Promise<{
  ok: boolean;
  snapshot?: DomSnapshot;
  missingPermission?: boolean;
  error?: string;
}> {
  const message = {
    type: 'BHRAMASTRA_SCAN_SNAPSHOT',
    runId,
    requestId,
    options: {
      budgetMs,
      markerSelectors,
    },
  };

  try {
    const res = await sendMessageToTopFrame<{
      ok?: boolean;
      isTopFrame?: boolean;
      snapshot?: DomSnapshot;
    }>(tabId, message, documentId);
    if (res?.ok && res.snapshot) {
      return { ok: true, snapshot: res.snapshot };
    }
    if (res?.isTopFrame === false) {
      return { ok: false, error: 'Snapshot response originated from subframe' };
    }
  } catch {
    // Attempt top-frame-only programmatic injection for tabs opened before extension load
    if (!chrome.scripting?.executeScript) {
      return {
        ok: false,
        missingPermission: true,
        error: 'Extension scripting permission unavailable for this tab.',
      };
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] },
        files: ['content-scripts/content.js'],
      });
      const retryRes = await sendMessageToTopFrame<{
        ok?: boolean;
        isTopFrame?: boolean;
        snapshot?: DomSnapshot;
      }>(tabId, message, documentId);
      if (retryRes?.ok && retryRes.snapshot) {
        return { ok: true, snapshot: retryRes.snapshot };
      }
      return { ok: false, error: 'Top-frame snapshot collector did not respond cleanly.' };
    } catch (injectErr) {
      const msg = injectErr instanceof Error ? injectErr.message : String(injectErr);
      const isPerm = /Cannot access|permission|host|extensions gallery|chrome:\/\//i.test(
        msg
      );
      return {
        ok: false,
        missingPermission: isPerm,
        error: isPerm
          ? 'Missing host access for the active tab. Allow site access and try again.'
          : 'Unable to inject snapshot collector into active tab.',
      };
    }
  }

  return { ok: false, error: 'Empty snapshot response from active tab.' };
}

async function probeQuickLinks(
  candidates: string[],
  boundOrigin: string,
  targetProfile: TargetProfile,
  maxProbes: number,
  deadlineAt: number,
  abortSignal: AbortSignal
): Promise<{
  pageResults: PageResult[];
  probedCount: number;
  coverageEvents: CoverageEvent[];
}> {
  const pageResults: PageResult[] = [];
  const coverageEvents: CoverageEvent[] = [];
  const seen = new Set<string>();
  const approvedCandidates: string[] = [];

  for (const rawCandidate of candidates) {
    if (approvedCandidates.length >= maxProbes) break;
    if (!isSupportedHttpUrl(rawCandidate) || hasEmbeddedCredentials(rawCandidate)) {
      continue;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawCandidate);
    } catch {
      continue;
    }
    if (parsed.origin !== boundOrigin) continue;
    const cleanUrl = `${parsed.origin}${parsed.pathname || '/'}`;
    if (seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);

    if (matchApprovedRoute(parsed.pathname || '/', targetProfile)) {
      approvedCandidates.push(cleanUrl);
    }
  }

  let probedCount = 0;
  for (let i = 0; i < approvedCandidates.length; i += 1) {
    if (abortSignal.aborted) break;
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs < 150) {
      coverageEvents.push(
        sanitizeCoverageEvent({
          code: 'deadline_exceeded',
          message: 'Quick link probe stopped early to preserve scan deadline',
          count: approvedCandidates.length - i,
        })
      );
      break;
    }

    const candidate = approvedCandidates[i]!;
    const pageId = `probe-${i + 1}`;
    const displayUrl = sanitizeScanDisplayUrl(candidate);
    const probeStartedAt = Date.now();
    probedCount += 1;

    const perProbeController = new AbortController();
    const onParentAbort = () => perProbeController.abort();
    abortSignal.addEventListener('abort', onParentAbort, { once: true });
    const timeoutId = setTimeout(
      () => perProbeController.abort(),
      Math.min(1200, Math.max(150, remainingMs - 80))
    );

    let scope: PageResult['inspectionScope'] = 'head_probe';
    let outcome: CheckOutcome;
    let responseStatus: number | null = null;
    const pageCoverage: CoverageEvent[] = [];

    try {
      const res = await fetch(candidate, {
        method: 'HEAD',
        credentials: 'omit',
        redirect: 'manual',
        signal: perProbeController.signal,
      });

      responseStatus = res.status || null;

      if (
        res.type === 'opaqueredirect' ||
        (res.status >= 300 && res.status < 400) ||
        res.status === 401 ||
        res.status === 403
      ) {
        scope = 'restricted';
        const reasonCode =
          res.status === 401 || res.status === 403 ? 'auth_redirect' : 'probe_restricted';
        outcome = {
          id: `${pageId}:link-probe`,
          ruleId: 'link-probe',
          checkType: 'LinkProbe',
          status: 'RESTRICTED',
          pageId,
          pageUrl: displayUrl,
          target: displayUrl,
          evidence: {
            statusCode: res.status || undefined,
            method: 'HEAD',
            observed:
              res.type === 'opaqueredirect'
                ? 'Opaque redirect prevented anonymous verification'
                : `Restricted probe response (${res.status})`,
          },
          occurrenceCount: 1,
        };
        pageCoverage.push(
          sanitizeCoverageEvent({
            code: reasonCode,
            message: outcome.evidence.observed ?? 'Link probe restricted',
            pageId,
            target: displayUrl,
            count: 1,
          })
        );
      } else if (res.status === 405 || res.status === 501) {
        const message = 'Route does not support an anonymous HEAD probe';
        outcome = {
          id: `${pageId}:link-probe`,
          ruleId: 'link-probe',
          checkType: 'LinkProbe',
          status: 'SKIPPED',
          pageId,
          pageUrl: displayUrl,
          target: displayUrl,
          evidence: { statusCode: res.status, method: 'HEAD', observed: message },
          occurrenceCount: 1,
        };
        pageCoverage.push({
          code: 'probe_head_fallback_disabled',
          message,
          pageId,
          target: displayUrl,
          count: 1,
        });
      } else if (res.status >= 200 && res.status < 300) {
        outcome = {
          id: `${pageId}:link-probe`,
          ruleId: 'link-probe',
          checkType: 'LinkProbe',
          status: 'PASS',
          pageId,
          pageUrl: displayUrl,
          target: displayUrl,
          evidence: {
            statusCode: res.status,
            method: 'HEAD',
            observed: `HTTP ${res.status} reachable`,
          },
          occurrenceCount: 1,
        };
      } else {
        outcome = {
          id: `${pageId}:link-probe`,
          ruleId: 'link-probe',
          checkType: 'LinkProbe',
          status: 'FAIL',
          category: 'HTTP_ERROR',
          severity: 'medium',
          pageId,
          pageUrl: displayUrl,
          target: displayUrl,
          evidence: {
            statusCode: res.status,
            method: 'HEAD',
            expected: 'HTTP 2xx response',
            observed: `Probe returned HTTP ${res.status}`,
          },
          occurrenceCount: 1,
        };
      }
    } catch (err) {
      const interrupted = abortSignal.aborted;
      if (interrupted) {
        scope = 'skipped';
        pageCoverage.push({
          code: 'inspection_incomplete',
          message: 'This link probe was stopped before a response arrived',
          pageId,
          target: displayUrl,
          count: 1,
        });
      }
      outcome = {
        id: `${pageId}:link-probe`,
        ruleId: 'link-probe',
        checkType: 'LinkProbe',
        status: interrupted ? 'SKIPPED' : 'FAIL',
        category: interrupted ? undefined : 'HTTP_ERROR',
        severity: interrupted ? undefined : 'medium',
        pageId,
        pageUrl: displayUrl,
        target: displayUrl,
        evidence: {
          method: 'HEAD',
          expected: 'HTTP 2xx response',
          observed: interrupted
            ? 'Probe stopped before a response arrived'
            : perProbeController.signal.aborted
              ? 'Link probe timed out'
              : `Network error (${err instanceof Error ? err.name : 'FetchError'})`,
        },
        occurrenceCount: 1,
      };
    } finally {
      clearTimeout(timeoutId);
      abortSignal.removeEventListener('abort', onParentAbort);
    }

    pageResults.push({
      pageId,
      kind: 'link_probe',
      displayUrl,
      depth: 1,
      sourcePageId: 'page-1',
      responseStatus,
      inspectionScope: scope,
      durationMs: Math.max(0, Date.now() - probeStartedAt),
      startedAt: probeStartedAt,
      outcomes: [outcome],
      coverageEvents: pageCoverage,
    });
  }

  return { pageResults, probedCount, coverageEvents };
}

export async function runQuickScan(
  runId: string,
  request: ScanRequest,
  tabInfo: ActiveTabInfo
): Promise<void> {
  const budgets = clampScanBudgets(request);
  const domainProfile = getDomainProfile(request.domainProfileId);
  const targetProfile = resolveQuickTarget(request, tabInfo.url);

  const tabId = tabInfo.tabId!;
  const boundOrigin = tabInfo.origin!;
  const boundPathname = tabInfo.pathname ?? '/';
  const boundDocumentId = tabInfo.documentId;

  const abortController = new AbortController();
  let cancelled = false;
  let tabClosed = false;
  let navigatedAway = false;
  let raceReason: string | null = null;

  const controller: ActiveQuickController = {
    runId,
    cancel: () => {
      cancelled = true;
      abortController.abort();
    },
  };
  activeQuickRuns.set(runId, controller);

  const onTabRemoved = (removedTabId: number) => {
    if (removedTabId === tabId) {
      tabClosed = true;
      raceReason = 'Target tab was closed during Quick scan.';
      abortController.abort();
    }
  };
  const onTabUpdated = (
    updatedTabId: number,
    changeInfo: chrome.tabs.TabChangeInfo
  ) => {
    if (updatedTabId !== tabId || !changeInfo.url) return;
    if (!isSupportedHttpUrl(changeInfo.url)) {
      navigatedAway = true;
      raceReason = 'Target tab navigated to an unsupported URL during Quick scan.';
      abortController.abort();
      return;
    }
    const next = new URL(changeInfo.url);
    if (
      next.origin !== boundOrigin ||
      sanitizeScanPath(next.pathname) !== boundPathname
    ) {
      navigatedAway = true;
      raceReason = 'Target tab navigated to another page during Quick scan.';
      abortController.abort();
    }
  };
  const onCommitted = (details: chrome.webNavigation.WebNavigationFramedCallbackDetails) => {
    if (details.tabId !== tabId || details.frameId !== 0) return;
    navigatedAway = true;
    raceReason = 'Target document navigated during Quick scan.';
    abortController.abort();
  };
  const onHistory = (details: chrome.webNavigation.WebNavigationTransitionCallbackDetails) => {
    if (details.tabId !== tabId || details.frameId !== 0) return;
    const nextPath = isSupportedHttpUrl(details.url)
      ? sanitizeScanPath(new URL(details.url).pathname)
      : '';
    if (nextPath !== boundPathname) {
      navigatedAway = true;
      raceReason = 'SPA navigation changed route during Quick scan.';
      abortController.abort();
    }
  };

  chrome.tabs?.onRemoved?.addListener(onTabRemoved);
  chrome.tabs?.onUpdated?.addListener(onTabUpdated);
  chrome.webNavigation?.onCommitted?.addListener(onCommitted);
  chrome.webNavigation?.onHistoryStateUpdated?.addListener(onHistory);

  const initialRun = await getScanRun(runId);
  const deadlineAt = initialRun?.deadlineAt ?? Date.now() + budgets.deadlineMs;
  const deadlineTimer = setTimeout(() => {
    abortController.abort();
  }, Math.max(50, deadlineAt - Date.now()));

  const pageId = 'page-1';
  const pageStartedAt = Date.now();
  const attemptedPage: PageResult = {
    pageId,
    kind: 'page',
    displayUrl: tabInfo.sanitizedUrl ?? sanitizeScanDisplayUrl(tabInfo.url ?? request.targetUrl),
    depth: 0,
    responseStatus: null,
    inspectionScope: 'pending',
    startedAt: pageStartedAt,
    durationMs: 0,
    outcomes: [],
    coverageEvents: [],
  };

  const stopBeforeSnapshot = async (
    status: 'cancelled' | 'partial' | 'failed',
    code: CoverageEvent['code'],
    message: string
  ) => {
    const now = Date.now();
    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status,
      updatedAt: now,
      finishedAt: now,
      terminalReason: code,
      errorMessage: status === 'cancelled' ? undefined : message,
      progress: { ...cur.progress, currentCheck: message },
      pages: [{
        ...attemptedPage,
        inspectionScope: 'skipped',
        durationMs: Math.max(0, now - pageStartedAt),
        coverageEvents: [{ code, message, pageId, count: 1 }],
      }],
    }));
  };

  try {
    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status: 'running',
      updatedAt: Date.now(),
      pages: [attemptedPage],
      progress: {
        ...cur.progress,
        attemptedPages: 1,
        currentCheck: 'Collecting top-frame DOM snapshot',
      },
    }));

    const markerSelectors: string[] = [
      ...(targetProfile?.soft404Markers.expectedMarkerSelectors ?? []),
      ...(targetProfile?.soft404Markers.notFoundSelectors ?? []),
      ...(targetProfile?.priceRulesByRoute.map((r) => r.selector) ?? []),
      ...(targetProfile?.requiredImagesByRoute.map((r) => r.selector) ?? []),
    ];

    const snapshotBudgetMs = Math.min(
      2400,
      Math.max(400, deadlineAt - Date.now() - 800)
    );

    const snapshotPromise = requestTopFrameSnapshot(
      tabId,
      boundDocumentId,
      runId,
      request.requestId,
      snapshotBudgetMs,
      markerSelectors
    );

    const abortPromise = new Promise<never>((_resolve, reject) => {
      if (abortController.signal.aborted) {
        reject(new Error('aborted'));
        return;
      }
      abortController.signal.addEventListener(
        'abort',
        () => reject(new Error('aborted')),
        { once: true }
      );
    });

    let snapshotRes: Awaited<ReturnType<typeof requestTopFrameSnapshot>>;
    try {
      snapshotRes = await Promise.race([snapshotPromise, abortPromise]);
    } catch {
      const reasonCode = cancelled
        ? 'user_cancelled'
        : tabClosed
          ? 'tab_closed'
          : navigatedAway
            ? 'tab_navigated'
            : 'deadline_exceeded';
      await stopBeforeSnapshot(
        cancelled ? 'cancelled' : 'partial',
        reasonCode,
        raceReason ?? (cancelled
          ? 'Quick scan was cancelled before the page snapshot completed'
          : 'Quick scan exceeded its deadline before the page snapshot completed')
      );
      return;
    }

    if (cancelled || Date.now() > deadlineAt) {
      await stopBeforeSnapshot(
        cancelled ? 'cancelled' : 'partial',
        cancelled ? 'user_cancelled' : 'deadline_exceeded',
        cancelled ? 'Quick scan was cancelled' : 'Quick scan exceeded its deadline'
      );
      return;
    }

    if (!snapshotRes.ok || !snapshotRes.snapshot) {
      await stopBeforeSnapshot(
        'failed',
        snapshotRes.missingPermission ? 'missing_host_permission' : 'unsupported_tab',
        snapshotRes.error ?? 'Failed to collect the active page snapshot.'
      );
      return;
    }

    const snapshot = snapshotRes.snapshot;

    // Verify top-frame & bound URL consistency (including same-document SPA check)
    const liveTabAfter = await chrome.tabs.get(tabId).catch(() => null);
    const liveUrlAfter = liveTabAfter?.url;
    const livePathAfter = isSupportedHttpUrl(liveUrlAfter)
      ? sanitizeScanPath(new URL(liveUrlAfter!).pathname)
      : '';

    if (
      !snapshot.isTopFrame ||
      snapshot.origin !== boundOrigin ||
      snapshot.pathname !== boundPathname ||
      (liveTabAfter && (!liveUrlAfter || livePathAfter !== boundPathname))
    ) {
      await stopBeforeSnapshot(
        'partial',
        !snapshot.isTopFrame ? 'frame_mismatch' : 'tab_navigated',
        !snapshot.isTopFrame
          ? 'The snapshot response came from outside the top frame'
          : 'The bound tab changed its URL while Quick scan was collecting the snapshot'
      );
      return;
    }

    const evalRes = evaluateDomSnapshotChecks({
      pageId,
      snapshot,
      domainProfile,
      targetProfile,
      responseStatus: null,
    });

    const pageOutcomes = [...evalRes.outcomes];
    const pageCoverage = [...evalRes.coverageEvents];
    const topCoverage: CoverageEvent[] = [];

    // Optional Quick fixture control check (DOM activation)
    if (request.checkFixtureControl) {
      const recordingBound = await isTabBoundToActiveRecording(tabId);
      if (recordingBound) {
        pageCoverage.push(
          sanitizeCoverageEvent({
            code: 'recording_active_conflict',
            message:
              'Skipped Quick fixture control check because a recording session is bound to this tab',
            pageId,
            count: 1,
          })
        );
      } else if (
        targetProfile &&
        isApprovedOrigin(boundOrigin, targetProfile)
      ) {
        const fixtureRule = findQuickEligibleFixtureRule(
          boundPathname,
          targetProfile
        );
        if (!fixtureRule) {
          pageCoverage.push(
            sanitizeCoverageEvent({
              code: 'missing_target_rule',
              message: 'No Quick-eligible fixture interaction rule configured for this route',
              pageId,
              count: 1,
            })
          );
        } else if (Date.now() + 250 < deadlineAt && !abortController.signal.aborted) {
          await updateScanRunMonotonic(runId, (cur) => ({
            ...cur,
            updatedAt: Date.now(),
            progress: {
              ...cur.progress,
              currentCheck: `Checking fixture control: ${fixtureRule.label}`,
            },
          }));

          try {
            if (abortController.signal.aborted) throw new Error('Quick scan stopped');
            const actionPromise = sendMessageToTopFrame<{
              ok?: boolean;
              result?: FixtureActionExecutionResult;
            }>(
              tabId,
              {
                type: 'BHRAMASTRA_SCAN_FIXTURE_ACTION',
                runId,
                rule: fixtureRule,
                expectedPathname: boundPathname,
                blockedConcepts: domainProfile.blockedConcepts,
                denySelectors: targetProfile.denyControlSelectors,
                budgetMs: Math.min(800, Math.max(200, deadlineAt - Date.now() - 200)),
              },
              boundDocumentId
            );
            const actionRes = await Promise.race([actionPromise, abortPromise]);
            if (!abortController.signal.aborted && actionRes?.ok && actionRes.result && !navigatedAway && !cancelled) {
              const mapped = buildOutcomeFromFixtureAction(
                pageId,
                snapshot.documentUrl,
                fixtureRule.id,
                actionRes.result,
                domainProfile
              );
              pageOutcomes.push(mapped.outcome);
              if (mapped.coverageEvent) {
                pageCoverage.push(mapped.coverageEvent);
              }
            }
          } catch {
            if (!abortController.signal.aborted) {
              pageCoverage.push({
                code: 'tab_navigated',
                message: 'Quick fixture control check could not complete on bound tab',
                pageId,
                count: 1,
              });
            }
          }
        }
      } else {
        pageCoverage.push(
          sanitizeCoverageEvent({
            code: 'missing_target_rule',
            message: 'Quick fixture control requires a matching configured test target',
            pageId,
            count: 1,
          })
        );
      }
    }

    const vitalsSnapshot = await capturePageVitalsInTab(tabId);
    const pageVitals = buildPageVitalsFromSnapshot(
      pageId,
      snapshot.documentUrl,
      vitalsSnapshot
    );

    const primaryPage: PageResult = {
      ...attemptedPage,
      displayUrl: snapshot.documentUrl,
      inspectionScope: 'dom_snapshot',
      durationMs: Math.max(0, Date.now() - pageStartedAt),
      startedAt: pageStartedAt,
      outcomes: mergeDuplicateOutcomes(pageOutcomes),
      coverageEvents: pageCoverage,
      ...(pageVitals ? { vitals: pageVitals } : {}),
    };

    const pages: PageResult[] = [primaryPage];
    let probedLinks = 0;

    // Persist DOM snapshot stage before link probes
    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      updatedAt: Date.now(),
      pages,
      progress: {
        ...cur.progress,
        attemptedPages: 1,
        currentCheck:
          budgets.maxLinkProbes > 0 && targetProfile
            ? 'Probing approved same-origin links'
            : 'Finalizing report',
      },
    }));

    // Optional Quick link check preset
    if (
      request.quickPreset === 'page_plus_links' &&
      budgets.maxLinkProbes > 0 &&
      !abortController.signal.aborted
    ) {
      if (!targetProfile || !isApprovedOrigin(boundOrigin, targetProfile)) {
        topCoverage.push(
          sanitizeCoverageEvent({
            code: 'missing_target_rule',
            message:
              'Link probe preset requires a configured target profile for this origin',
            count: 1,
          })
        );
      } else {
        const probeRes = await probeQuickLinks(
          snapshot.linkProbeCandidates ?? [],
          boundOrigin,
          targetProfile,
          budgets.maxLinkProbes,
          deadlineAt,
          abortController.signal
        );
        pages.push(...probeRes.pageResults);
        probedLinks = probeRes.probedCount;
        topCoverage.push(...probeRes.coverageEvents);
      }
    }

    const now = Date.now();
    const hitDeadline = now > deadlineAt || snapshot.timedOutInCollector;
    const isPartial = cancelled || navigatedAway || tabClosed || hitDeadline;
    const terminalStatus = cancelled ? 'cancelled' : isPartial ? 'partial' : 'completed';
    const terminalReason = cancelled
      ? 'user_cancelled'
      : tabClosed
        ? 'tab_closed'
        : navigatedAway
          ? 'tab_navigated'
          : hitDeadline
            ? 'deadline_exceeded'
            : undefined;

    if (terminalReason && !topCoverage.some((event) => event.code === terminalReason)) {
      topCoverage.push({
        code: terminalReason,
        message: raceReason ?? (cancelled ? 'Quick scan cancelled by user' : 'Quick scan reached its deadline'),
        count: 1,
      });
    }

    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status: terminalStatus,
      updatedAt: now,
      finishedAt: now,
      terminalReason,
      errorMessage: raceReason ?? cur.errorMessage,
      pages,
      coverageEvents: [...cur.coverageEvents, ...topCoverage],
      progress: {
        ...cur.progress,
        attemptedPages: 1,
        probedLinks,
        currentCheck:
          terminalStatus === 'completed'
            ? 'Scan complete'
            : `Stopped (${terminalReason ?? terminalStatus})`,
      },
    }));
  } finally {
    clearTimeout(deadlineTimer);
    activeQuickRuns.delete(runId);
    chrome.tabs?.onRemoved?.removeListener(onTabRemoved);
    chrome.tabs?.onUpdated?.removeListener(onTabUpdated);
    chrome.webNavigation?.onCommitted?.removeListener(onCommitted);
    chrome.webNavigation?.onHistoryStateUpdated?.removeListener(onHistory);
  }
}

export function createInitialQuickRun(
  runId: string,
  request: ScanRequest,
  tabInfo: ActiveTabInfo,
  now = Date.now()
): ScanRun {
  const budgets = clampScanBudgets(request);
  const domainProfile = getDomainProfile(request.domainProfileId);
  const targetProfile = resolveQuickTarget(request, tabInfo.url);

  return {
    schemaVersion: SCAN_SCHEMA_VERSION,
    runId,
    requestId: request.requestId,
    windowId: tabInfo.windowId ?? request.windowId,
    tabId: tabInfo.tabId,
    mode: 'quick',
    quickPreset: request.quickPreset ?? 'current_page',
    sanitizedTarget: tabInfo.sanitizedUrl ?? sanitizeScanDisplayUrl(request.targetUrl),
    origin: tabInfo.origin ?? '',
    domainProfileId: domainProfile.id,
    domainProfileVersion: domainProfile.version,
    targetProfileId: targetProfile?.id,
    targetProfileVersion: targetProfile?.version,
    status: 'queued',
    sequence: 1,
    startedAt: now,
    updatedAt: now,
    deadlineAt: now + budgets.deadlineMs,
    finishedAt: null,
    progress: {
      attemptedPages: 0,
      maxPages: 1,
      probedLinks: 0,
      maxLinkProbes: budgets.maxLinkProbes,
      currentCheck: 'Binding active tab',
    },
    pages: [],
    coverageEvents: [],
  };
}

export function isQuickRunTerminal(run: ScanRun): boolean {
  return isTerminalScanStatus(run.status);
}
