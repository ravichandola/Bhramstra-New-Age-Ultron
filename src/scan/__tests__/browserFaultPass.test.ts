import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runBrowserFaultPass } from '../browserFaultPass';
import type { CdpTransport } from '../cdp/transport';
import { GENERIC_DOMAIN_PROFILE } from '../profiles';

const PAGE = 'https://shop.test/orders';
const API = 'https://shop.test/api/orders';
const probe = (textLength: number) => ({ textLength, interactiveCount: 10, errorUiCount: 0, busyCount: 0 });

/** A CDP transport whose events the test fires; it remembers whether a fault is installed. */
function fakeTransport() {
  const handlers = new Map<string, Set<(params: unknown) => void>>();
  let faultInstalled = false;
  const transport: CdpTransport = {
    runtime: 'chrome-debugger',
    send: async (method) => {
      if (method === 'Fetch.enable') faultInstalled = true;
      if (method === 'Fetch.disable') faultInstalled = false;
      return {} as never;
    },
    on: (event, handler) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
    },
    off: (event, handler) => {
      handlers.get(event)?.delete(handler);
    },
  };
  const emit = (event: string, params: unknown) => handlers.get(event)?.forEach((h) => h(params));
  return { transport, emit, faulted: () => faultInstalled };
}

/**
 * The page calls its API `apiDelayMs` after load (never, when null). Normal visits keep their content; while the API
 * is failing the page loses it, so a probe taken after the fault fired shows the loss.
 */
function setup(
  apiDelayMs: number | null,
  options: { budgetMs?: number; probeDelayMs?: number; isCancelled?: () => boolean } = {}
) {
  const { transport, emit, faulted } = fakeTransport();
  let failed = false;
  let reacted = false;
  vi.stubGlobal('chrome', {
    scripting: { executeScript: async () => [{ result: probe(failed && reacted ? 0 : 1000) }] },
  });
  const loadTab = async () => {
    const faultedLoad = faulted();
    failed = false;
    reacted = false;
    const callApi = () => {
      if (faultedLoad) {
        failed = true;
        emit('Fetch.requestPaused', { requestId: 'f1', request: { url: API, method: 'GET' } });
        if (options.probeDelayMs) setTimeout(() => { reacted = true; }, options.probeDelayMs);
        else reacted = true;
      } else {
        emit('Network.requestWillBeSent', { requestId: 'r1', type: 'Fetch', request: { url: API, method: 'GET' } });
        emit('Network.responseReceived', { requestId: 'r1', response: { status: 200 } });
      }
    };
    if (!faultedLoad) callApi();
    else if (apiDelayMs !== null) setTimeout(callApi, apiDelayMs);
    return 'loaded' as const;
  };
  const deadlineAt = Date.now() + (options.budgetMs ?? 60_000);
  return runBrowserFaultPass(
    { tabId: 7, transport, loadTab, isApproved: () => true, deadlineAt },
    {
      candidates: [{ pageId: 'p1', navigateUrl: PAGE }],
      faults: ['http_500'],
      domainProfile: GENERIC_DOMAIN_PROFILE,
      deadlineAt,
      isCancelled: options.isCancelled ?? (() => false),
      onProgress: () => {},
    }
  );
}

async function run(
  apiDelayMs: number | null,
  options?: { budgetMs?: number; probeDelayMs?: number; isCancelled?: () => boolean }
) {
  const pending = setup(apiDelayMs, options);
  await vi.runAllTimersAsync();
  return pending;
}

describe('runBrowserFaultPass', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('judges the page after a fault that fired right away', async () => {
    const result = await run(0);
    expect(result.outcomesByPage.get('p1')?.map((o) => o.ruleId)).toEqual(['fault-content-loss']);
  });

  it('waits for an API the page calls late, instead of judging the page before the fault happens', async () => {
    const result = await run(1500);
    expect(result.outcomesByPage.get('p1')?.map((o) => o.ruleId)).toEqual(['fault-content-loss']);
  });

  it('reports that nothing was tested, not a pass, when the API is never called while failing', async () => {
    const result = await run(null);
    expect(result.outcomesByPage.get('p1') ?? []).toEqual([]);
    expect(result.coverageByPage.get('p1')).toEqual([
      expect.objectContaining({ code: 'resilience_skipped', message: expect.stringContaining('never requested GET /api/orders') }),
    ]);
  });

  it('keeps settling after a fault that arrives just before the initial wait ends', async () => {
    const result = await run(750, { probeDelayMs: 300 });
    expect(result.outcomesByPage.get('p1')?.map((o) => o.ruleId)).toEqual(['fault-content-loss']);
  });

  it('still waits for a late API when less than the baseline reserve remains on a faulted load', async () => {
    const result = await run(1500, { budgetMs: 5000 });
    expect(result.outcomesByPage.get('p1')?.map((o) => o.ruleId)).toEqual(['fault-content-loss']);
  });

  it('stops polling promptly when cancelled', async () => {
    let cancelled = false;
    const pending = setup(null, { isCancelled: () => cancelled });
    // Baseline settle (800 ms) plus faulted initial settle (800 ms) finish at 1600 ms; 2000 ms is mid-poll.
    await vi.advanceTimersByTimeAsync(2000);
    cancelled = true;
    const started = Date.now();
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(Date.now() - started).toBeLessThanOrEqual(200);
    expect(result.outcomesByPage.get('p1') ?? []).toEqual([]);
  });
});
