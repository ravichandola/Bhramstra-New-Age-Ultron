import { buildPageVitalsFromSnapshot } from '../collector/stepVitalsWindow';
import {
  installVitalsCollectorInPage,
  VITALS_COLLECTOR_CHANNEL,
  VITALS_COLLECTOR_SNAPSHOT_KEY,
  type VitalsPageSnapshot,
} from '../collector/vitalsCollector';
import { updateScanRunMonotonic } from '../storage/scanStore';
import { attachBrowserCdpSession, type BrowserCdpSession } from './browserCdpTelemetry';
import { runBrowserFaultPass } from './browserFaultPass';
import { runBrowserOfflinePass } from './browserOfflinePass';
import type { FaultCandidate } from './faultLoop';
import { runBrowserThrottlePass } from './browserThrottlePass';
import type { OfflineCandidate } from './offlineLoop';
import type { ThrottleCandidate } from './throttleLoop';
import { evaluateDomSnapshotChecks, mergeDuplicateOutcomes } from './checks/evaluators';
import { evaluateCdpTelemetry } from './checks/cdpEvaluators';
import { evaluateLayoutShift } from './checks/vitalsEvaluator';
import {
  clampScanBudgets,
  resolveScanDiagnostics,
  SCAN_SCHEMA_VERSION,
  OFFLINE_MAX_PAGES,
  THROTTLE_MAX_PAGES,
  type CheckOutcome,
  type CoverageEvent,
  type PageResult,
  type ScanRequest,
  type ScanRun,
} from './contracts';
import { collectDomSnapshotInPage, type RawDomSnapshot } from './domSnapshotCollector';
import {
  createReadonlySeedTargetProfile,
  getDomainProfile,
  getTargetProfile,
  isApprovedOrigin,
  isDeniedRoute,
  matchApprovedRoute,
  matchTargetProfileForUrl,
} from './profiles';
import {
  buildCanonicalCrawlKey,
  hasEmbeddedCredentials,
  isSupportedHttpUrl,
  sanitizeCoverageEvent,
  sanitizeScanDisplayUrl,
  sanitizeScanPath,
  sanitizeScanRun,
} from './redact';
import { finalizeDomSnapshot } from './snapshot';

interface ActiveBrowserDeepController {
  runId: string;
  cancel: () => void;
}

const activeBrowserDeepRuns = new Map<string, ActiveBrowserDeepController>();

export function cancelBrowserDeepCrawl(runId: string): boolean {
  const controller = activeBrowserDeepRuns.get(runId);
  if (!controller) return false;
  controller.cancel();
  return true;
}

export function createInitialBrowserDeepRun(
  runId: string,
  request: ScanRequest,
  now = Date.now()
): ScanRun {
  const budgets = clampScanBudgets(request);
  const domainProfile = getDomainProfile(request.domainProfileId);
  const explicitTarget = getTargetProfile(request.targetProfileId);
  const targetProfile =
    explicitTarget ?? matchTargetProfileForUrl(request.targetUrl, request.domainProfileId);
  const origin = isSupportedHttpUrl(request.targetUrl)
    ? new URL(request.targetUrl).origin
    : '';

  return sanitizeScanRun({
    schemaVersion: SCAN_SCHEMA_VERSION,
    runId,
    requestId: request.requestId,
    windowId: request.windowId,
    mode: 'deep',
    deepRunner: 'browser',
    sanitizedTarget: sanitizeScanDisplayUrl(request.targetUrl),
    origin,
    domainProfileId: domainProfile.id,
    domainProfileVersion: domainProfile.version,
    targetProfileId: targetProfile?.id,
    targetProfileVersion: targetProfile?.version,
    status: 'running',
    sequence: 1,
    startedAt: now,
    updatedAt: now,
    deadlineAt: now + budgets.deadlineMs,
    finishedAt: null,
    progress: {
      attemptedPages: 0,
      maxPages: budgets.maxPages,
      probedLinks: 0,
      maxLinkProbes: 0,
      currentCheck: 'Opening background crawler tab',
    },
    pages: [],
    coverageEvents: [],
  });
}

async function waitForTabLoad(
  tabId: number,
  targetUrl: string,
  timeoutMs: number,
  signal: AbortSignal
): Promise<'loaded' | 'timeout' | 'cancelled'> {
  if (signal.aborted) return 'cancelled';

  return new Promise<'loaded' | 'timeout' | 'cancelled'>((resolve) => {
    let done = false;
    let sawLoading = false;

    const finish = (outcome: 'loaded' | 'timeout' | 'cancelled') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(pollTimer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };

    const onAbort = () => finish('cancelled');
    const onUpdated = (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      tab: chrome.tabs.Tab
    ) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === 'loading') {
        sawLoading = true;
      }
      if (
        changeInfo.status === 'complete' &&
        (sawLoading || (tab.url && tab.url !== 'about:blank'))
      ) {
        finish('loaded');
      }
    };

    const timer = setTimeout(() => finish('timeout'), Math.max(400, timeoutMs));
    const pollTimer = setInterval(() => {
      void chrome.tabs
        .get(tabId)
        .then((tab) => {
          if (
            !done &&
            tab.status === 'complete' &&
            tab.url &&
            tab.url !== 'about:blank' &&
            sawLoading
          ) {
            finish('loaded');
          }
        })
        .catch(() => {});
    }, 150);

    chrome.tabs.onUpdated.addListener(onUpdated);
    signal.addEventListener('abort', onAbort, { once: true });

    void chrome.tabs.update(tabId, { url: targetUrl }).catch(() => {
      finish('timeout');
    });
  });
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function capturePageVitalsInTab(tabId: number): Promise<VitalsPageSnapshot | null> {
  if (!chrome.scripting?.executeScript) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'MAIN',
      func: (
        channel: string,
        snapshotKey: string,
        fallbackInstallerSource: string
      ) => {
        const win = window as unknown as Record<string, unknown>;
        if (!win.__bhramastraVitalsInstalled) {
          try {
            // Only runs if document_start vitals.content.ts didn't attach (e.g. non-standard frame)
            // eslint-disable-next-line @typescript-eslint/no-implied-eval
            (0, eval)(`(${fallbackInstallerSource})(${JSON.stringify(channel)})`);
          } catch {
            // CSP may block eval; static vitals.content.ts handles normal http/https pages
          }
        }
        const flusher = win.__bhramastraFlushVitals;
        if (typeof flusher === 'function') {
          return (flusher as () => unknown)();
        }
        return win[snapshotKey] ?? null;
      },
      args: [
        VITALS_COLLECTOR_CHANNEL,
        VITALS_COLLECTOR_SNAPSHOT_KEY,
        installVitalsCollectorInPage.toString(),
      ],
    });
    return (results?.[0]?.result as VitalsPageSnapshot | null | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function runBrowserDeepCrawl(
  runId: string,
  request: ScanRequest
): Promise<void> {
  const abortController = new AbortController();
  let cancelled = false;
  activeBrowserDeepRuns.set(runId, {
    runId,
    cancel: () => {
      cancelled = true;
      abortController.abort();
    },
  });

  const budgets = clampScanBudgets(request);
  const domainProfile = getDomainProfile(request.domainProfileId);
  const explicitTarget = getTargetProfile(request.targetProfileId);
  const matchedTarget =
    explicitTarget ?? matchTargetProfileForUrl(request.targetUrl, request.domainProfileId);
  const targetProfile =
    matchedTarget ?? createReadonlySeedTargetProfile(request.targetUrl, domainProfile.id);

  if (!targetProfile || !isSupportedHttpUrl(request.targetUrl)) {
    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status: 'failed',
      updatedAt: Date.now(),
      finishedAt: Date.now(),
      terminalReason: 'invalid_target',
      errorMessage: 'Enter a valid http or https seed URL for Deep scan.',
    }));
    activeBrowserDeepRuns.delete(runId);
    return;
  }

  const seedKey = buildCanonicalCrawlKey(request.targetUrl, {
    allowedQueryKeys: targetProfile.allowedIdentityQueryKeys,
    allowHashRoutes: targetProfile.allowHashRoutes,
  });

  if (!seedKey) {
    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status: 'failed',
      updatedAt: Date.now(),
      finishedAt: Date.now(),
      terminalReason: 'invalid_target',
      errorMessage: 'Enter a valid http or https seed URL for Deep scan.',
    }));
    activeBrowserDeepRuns.delete(runId);
    return;
  }

  const deadlineAt = Date.now() + budgets.deadlineMs;
  const recordedPages: PageResult[] = [];
  const topCoverageEvents: CoverageEvent[] = [];
  const resilienceFaults = request.resilience?.faults ?? [];
  const faultCandidates: FaultCandidate[] = [];
  const throttleProfiles = request.throttling?.profiles ?? [];
  const throttleCandidates: ThrottleCandidate[] = [];
  const offlineOn = request.checkOffline === true;
  const offlineCandidates: OfflineCandidate[] = [];
  const queuedOrVisited = new Set<string>([seedKey]);
  const queue: Array<{ url: string; canonicalKey: string; depth: number; sourcePageId?: string }> =
    [{ url: request.targetUrl, canonicalKey: seedKey, depth: 0 }];

  let attemptedPages = 0;
  let crawlerWindowId: number | undefined;
  let crawlerTabId: number | undefined;
  let browserCdp: BrowserCdpSession | undefined;

  const persistProgress = async (currentCheck: string) => {
    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status: 'running',
      updatedAt: Date.now(),
      pages: [...recordedPages],
      coverageEvents: [...topCoverageEvents],
      progress: {
        attemptedPages,
        maxPages: budgets.maxPages,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck,
      },
    }));
  };

  try {
    if (chrome.windows?.create) {
      // Unfocused normal window allows Chromium to paint FCP & LCP (unlike minimized/hidden tabs)
      const win = await chrome.windows
        .create({
          url: 'about:blank',
          focused: false,
          type: 'normal',
          width: 1280,
          height: 800,
        })
        .catch(() => undefined);
      crawlerWindowId = win?.id;
      crawlerTabId = win?.tabs?.[0]?.id;
    }

    if (typeof crawlerTabId !== 'number' && chrome.tabs?.create) {
      const tab = await chrome.tabs
        .create({ url: 'about:blank', active: false })
        .catch(() => undefined);
      crawlerTabId = tab?.id;
    }

    if (typeof crawlerTabId !== 'number') {
      throw new Error('Unable to open background crawler tab in Chrome.');
    }

    browserCdp = await attachBrowserCdpSession(crawlerTabId, request.diagnostics).catch(() => undefined);

    while (queue.length > 0 && attemptedPages < budgets.maxPages) {
      if (cancelled || Date.now() >= deadlineAt) break;

      const entry = queue.shift()!;
      attemptedPages += 1;
      const pageId = `page-${attemptedPages}`;
      const pageStartedAt = Date.now();
      const displayUrl = sanitizeScanDisplayUrl(entry.url);
      const entryPath = sanitizeScanPath(new URL(entry.url).pathname);

      const record: PageResult = {
        pageId,
        displayUrl,
        requestedUrl: displayUrl,
        kind: 'page',
        depth: entry.depth,
        sourcePageId: entry.sourcePageId,
        responseStatus: null,
        inspectionScope: 'pending',
        durationMs: 0,
        startedAt: pageStartedAt,
        outcomes: [],
        coverageEvents: [],
      };
      recordedPages.push(record);
      await persistProgress(`Crawling ${entryPath}`);

      await browserCdp?.prepareForNavigation().catch(() => {});

      const loadOutcome = await waitForTabLoad(
        crawlerTabId,
        entry.url,
        Math.min(9000, Math.max(800, deadlineAt - Date.now())),
        abortController.signal
      );

      if (loadOutcome === 'cancelled') {
        record.inspectionScope = 'skipped';
        record.durationMs = Math.max(0, Date.now() - pageStartedAt);
        record.coverageEvents.push(
          sanitizeCoverageEvent({
            code: 'user_cancelled',
            message: 'Deep scan cancelled before page load finished',
            pageId,
            target: displayUrl,
            count: 1,
          })
        );
        break;
      }

      await sleep(Math.min(400, Math.max(0, deadlineAt - Date.now())), abortController.signal);

      const tabInfo = await chrome.tabs.get(crawlerTabId).catch(() => null);
      const finalUrl = tabInfo?.url && isSupportedHttpUrl(tabInfo.url) ? tabInfo.url : entry.url;
      const finalDisplayUrl = sanitizeScanDisplayUrl(finalUrl);
      const finalParsed = new URL(finalUrl);
      const finalPath = sanitizeScanPath(finalParsed.pathname);
      record.displayUrl = finalDisplayUrl;

      if (!isApprovedOrigin(finalParsed.origin, targetProfile)) {
        record.inspectionScope = 'restricted';
        record.durationMs = Math.max(0, Date.now() - pageStartedAt);
        record.coverageEvents.push(
          sanitizeCoverageEvent({
            code: 'external_origin',
            message: `Redirected outside approved origin to ${finalDisplayUrl}`,
            pageId,
            target: finalDisplayUrl,
            count: 1,
          })
        );
        continue;
      }

      if (isDeniedRoute(finalPath, targetProfile)) {
        record.inspectionScope = 'restricted';
        record.durationMs = Math.max(0, Date.now() - pageStartedAt);
        record.coverageEvents.push(
          sanitizeCoverageEvent({
            code: 'restricted_operation',
            message: `Route ${finalPath} is restricted by target policy`,
            pageId,
            target: finalPath,
            count: 1,
          })
        );
        continue;
      }

      // Collect DOM snapshot + Web Vitals in parallel
      const markerSelectors = [
        ...targetProfile.soft404Markers.expectedMarkerSelectors,
        ...targetProfile.soft404Markers.notFoundSelectors,
        ...targetProfile.priceRulesByRoute.map((r) => r.selector),
        ...targetProfile.requiredImagesByRoute.map((r) => r.selector),
      ];

      let rawSnapshot: RawDomSnapshot | null = null;
      try {
        const snapResults = await chrome.scripting.executeScript({
          target: { tabId: crawlerTabId, frameIds: [0] },
          func: collectDomSnapshotInPage,
          args: [
            {
              budgetMs: Math.min(2000, Math.max(400, deadlineAt - Date.now())),
              markerSelectors,
              allowedQueryKeys: targetProfile.allowedIdentityQueryKeys,
              allowHashRoutes: targetProfile.allowHashRoutes,
            },
          ],
        });
        rawSnapshot = (snapResults?.[0]?.result as RawDomSnapshot | undefined) ?? null;
      } catch {
        rawSnapshot = null;
      }

      const vitalsSnapshot = await capturePageVitalsInTab(crawlerTabId);
      const cdpCollected = await browserCdp?.collect().catch(() => undefined);
      const pageVitals = buildPageVitalsFromSnapshot(
        pageId,
        finalDisplayUrl,
        vitalsSnapshot,
        cdpCollected
      );
      if (pageVitals) {
        record.vitals = pageVitals;
      }

      if (!rawSnapshot) {
        record.inspectionScope = 'skipped';
        record.durationMs = Math.max(0, Date.now() - pageStartedAt);
        record.coverageEvents.push(
          sanitizeCoverageEvent({
            code: 'inspection_incomplete',
            message: 'Unable to inspect DOM snapshot on this page',
            pageId,
            target: finalDisplayUrl,
            count: 1,
          })
        );
        continue;
      }

      const snapshot = finalizeDomSnapshot(rawSnapshot);
      const evalRes = evaluateDomSnapshotChecks({
        pageId,
        snapshot,
        domainProfile,
        targetProfile,
        responseStatus: null,
      });

      const cdpEval = evaluateCdpTelemetry({
        pageId,
        pageUrl: finalDisplayUrl,
        domainProfile,
        telemetry: cdpCollected,
        runtime: 'chrome-debugger',
        diagnostics: request.diagnostics,
      });
      const layoutShift = resolveScanDiagnostics(request.diagnostics).performance
        ? evaluateLayoutShift({
            pageId,
            pageUrl: finalDisplayUrl,
            vitals: record.vitals,
            budget: domainProfile.perfBudget,
            failSeverity: domainProfile.severityDefaults.PERFORMANCE_BUDGET,
          })
        : [];
      const pageOutcomes: CheckOutcome[] = [...evalRes.outcomes, ...cdpEval.outcomes, ...layoutShift];
      record.outcomes = mergeDuplicateOutcomes(pageOutcomes);
      record.coverageEvents = [...evalRes.coverageEvents, ...cdpEval.coverageEvents];
      record.inspectionScope = 'dom_snapshot';
      record.durationMs = Math.max(0, Date.now() - pageStartedAt);
      if (resilienceFaults.length > 0) {
        faultCandidates.push({ pageId, navigateUrl: finalUrl });
      }
      if (throttleProfiles.length > 0 && throttleCandidates.length < THROTTLE_MAX_PAGES) {
        throttleCandidates.push({ pageId, navigateUrl: finalUrl });
      }
      if (offlineOn && offlineCandidates.length < OFFLINE_MAX_PAGES) {
        offlineCandidates.push({ pageId, navigateUrl: finalUrl });
      }

      if (entry.depth < budgets.maxDepth) {
        for (const rawLink of rawSnapshot.links) {
          if (queuedOrVisited.size >= budgets.maxPages + 60) break;
          if (queue.length >= 60) break;
          if (rawLink.isDownloadOrAction || hasEmbeddedCredentials(rawLink.href)) {
            continue;
          }
          let resolved: URL;
          try {
            resolved = new URL(rawLink.href, rawSnapshot.baseURI || finalUrl);
          } catch {
            continue;
          }
          if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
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

      await persistProgress(`Inspected ${recordedPages.length} of ${budgets.maxPages} pages`);
    }

    // Opt-in: reload pages with one first-party API failing at a time (read-only: faults are answered here).
    if (resilienceFaults.length > 0 && !cancelled) {
      const transport = browserCdp?.transport ?? null;
      if (!transport) {
        topCoverageEvents.push({
          code: 'resilience_unavailable',
          message: 'Failure simulation needs Chrome debugger access to the scan tab, which could not be attached',
          count: 1,
        });
      } else if (faultCandidates.length === 0) {
        topCoverageEvents.push({
          code: 'resilience_skipped',
          message: 'No page was inspected successfully, so there was nothing to fail',
          count: 1,
        });
      } else {
        const tabId = crawlerTabId;
        const faultResult = await runBrowserFaultPass(
          {
            tabId,
            transport,
            loadTab: (url, timeoutMs) => waitForTabLoad(tabId, url, timeoutMs, abortController.signal),
            isApproved: (url) => {
              try {
                return isApprovedOrigin(new URL(url).origin, targetProfile);
              } catch {
                return false;
              }
            },
            deadlineAt,
          },
          {
            candidates: faultCandidates,
            faults: resilienceFaults,
            domainProfile,
            deadlineAt,
            isCancelled: () => cancelled,
            onProgress: (message) => void persistProgress(message),
          }
        );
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

    // Opt-in: reload pages on a slow connection and compare with a normal load.
    if (throttleProfiles.length > 0 && !cancelled) {
      const transport = browserCdp?.transport ?? null;
      if (!transport) {
        topCoverageEvents.push({
          code: 'throttling_unavailable',
          message: 'The slow-network test needs Chrome debugger access to the scan tab, which could not be attached',
          count: 1,
        });
      } else if (throttleCandidates.length === 0) {
        topCoverageEvents.push({
          code: 'throttling_skipped',
          message: 'No page was inspected successfully, so there was nothing to test on a slow connection',
          count: 1,
        });
      } else {
        const tabId = crawlerTabId;
        const throttleResult = await runBrowserThrottlePass(
          {
            tabId,
            transport,
            signal: abortController.signal,
            loadTab: (url, timeoutMs) => waitForTabLoad(tabId, url, timeoutMs, abortController.signal),
            captureVitals: () => capturePageVitalsInTab(tabId),
            deadlineAt,
          },
          {
            candidates: throttleCandidates,
            profiles: throttleProfiles,
            domainProfile,
            deadlineAt,
            isCancelled: () => cancelled,
            onProgress: (message) => void persistProgress(message),
          }
        );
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

    // Opt-in: cut the connection on a loaded page and watch what it does.
    if (offlineOn && !cancelled) {
      const transport = browserCdp?.transport ?? null;
      if (!transport) {
        topCoverageEvents.push({
          code: 'offline_unavailable',
          message: 'The connection-loss test needs Chrome debugger access to the scan tab, which could not be attached',
          count: 1,
        });
      } else if (offlineCandidates.length === 0) {
        topCoverageEvents.push({
          code: 'offline_skipped',
          message: 'No page was inspected successfully, so there was nothing to test with a lost connection',
          count: 1,
        });
      } else {
        const tabId = crawlerTabId;
        const offlineResult = await runBrowserOfflinePass(
          {
            tabId,
            transport,
            signal: abortController.signal,
            loadTab: (url, timeoutMs) => waitForTabLoad(tabId, url, timeoutMs, abortController.signal),
            deadlineAt,
          },
          {
            candidates: offlineCandidates,
            domainProfile,
            deadlineAt,
            isCancelled: () => cancelled,
            onProgress: (message) => void persistProgress(message),
          }
        );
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

    const hitDeadline = !cancelled && Date.now() >= deadlineAt && queue.length > 0;
    const finalStatus: ScanRun['status'] = cancelled
      ? 'cancelled'
      : hitDeadline
        ? 'partial'
        : 'completed';

    if (hitDeadline) {
      topCoverageEvents.push(
        sanitizeCoverageEvent({
          code: 'deadline_exceeded',
          message: 'Deep scan reached its time budget before visiting all queued pages',
          count: 1,
        })
      );
    }

    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status: finalStatus,
      updatedAt: Date.now(),
      finishedAt: Date.now(),
      terminalReason: cancelled
        ? 'user_cancelled'
        : hitDeadline
          ? 'deadline_exceeded'
          : undefined,
      pages: [...recordedPages],
      coverageEvents: [...topCoverageEvents],
      progress: {
        attemptedPages,
        maxPages: budgets.maxPages,
        probedLinks: 0,
        maxLinkProbes: 0,
        currentCheck:
          finalStatus === 'completed'
            ? 'Deep scan complete'
            : finalStatus === 'cancelled'
              ? 'Cancelled'
              : 'Partial scan complete',
      },
    }));
  } catch (err) {
    const now = Date.now();
    await updateScanRunMonotonic(runId, (cur) => ({
      ...cur,
      status: recordedPages.length > 0 ? 'partial' : 'failed',
      updatedAt: now,
      finishedAt: now,
      errorMessage: err instanceof Error ? err.message : 'Browser Deep scan failed.',
      pages: [...recordedPages],
      coverageEvents: [...topCoverageEvents],
    }));
  } finally {
    activeBrowserDeepRuns.delete(runId);
    await browserCdp?.dispose().catch(() => {});
    if (typeof chrome !== 'undefined') {
      if (typeof crawlerWindowId === 'number' && chrome.windows?.remove) {
        await chrome.windows.remove(crawlerWindowId).catch(() => {});
      } else if (typeof crawlerTabId === 'number' && chrome.tabs?.remove) {
        await chrome.tabs.remove(crawlerTabId).catch(() => {});
      }
    }
  }
}
