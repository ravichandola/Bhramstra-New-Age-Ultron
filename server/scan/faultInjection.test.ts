// @vitest-environment node
import type { BrowserContext, Page, Route } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERIC_DOMAIN_PROFILE } from '../../src/scan/profiles/index.ts';
import { runFaultPass, type FaultCandidate } from './faultInjection.ts';

const PAGE = 'https://shop.test/orders';
const API = 'https://shop.test/api/orders';
const probe = (textLength: number) => ({ textLength, interactiveCount: 10, errorUiCount: 0, busyCount: 0 });

const candidate: FaultCandidate = {
  pageId: 'p1',
  navigateUrl: PAGE,
  endpointUrls: [API],
  baseline: probe(1000),
  baselineExceptionKeys: new Set(),
};

function setup(
  apiDelayMs: number | null,
  options: { budgetMs?: number; reactionMs?: number; isCancelled?: () => boolean } = {}
) {
  let failed = false;
  let reacted = false;
  let routeHandler: ((route: Route) => Promise<void>) | undefined;
  const fakeRoute = {
    request: () => ({ method: () => 'GET', resourceType: () => 'fetch', url: () => API }),
    abort: async () => {},
    fulfill: async () => {
      failed = true;
      if (options.reactionMs) setTimeout(() => { reacted = true; }, options.reactionMs);
      else reacted = true;
    },
    fallback: async () => {},
  } as unknown as Route;

  const page = {
    on: () => {},
    route: async (_pattern: string, handler: (route: Route) => Promise<void>) => {
      routeHandler = handler;
    },
    waitForLoadState: async () => {},
    waitForTimeout: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms))),
    evaluate: async () => probe(failed && reacted ? 0 : 1000),
    close: async () => {},
  } as unknown as Page;

  const context = {
    newPage: async () => page,
  } as unknown as BrowserContext;

  const navigate = async () => {
    if (apiDelayMs !== null && routeHandler) {
      setTimeout(() => { void routeHandler?.(fakeRoute); }, apiDelayMs);
    }
    return { kind: 'loaded' as const, response: null };
  };

  return runFaultPass({
    context,
    navigate,
    candidates: [candidate],
    faults: ['http_500'],
    domainProfile: GENERIC_DOMAIN_PROFILE,
    deadlineAt: Date.now() + (options.budgetMs ?? 60_000),
    isCancelled: options.isCancelled ?? (() => false),
    onPageOpened: () => {},
    onProgress: () => {},
  });
}

async function run(
  apiDelayMs: number | null,
  options?: { budgetMs?: number; reactionMs?: number; isCancelled?: () => boolean }
) {
  const pending = setup(apiDelayMs, options);
  await vi.runAllTimersAsync();
  return pending;
}

describe('runFaultPass', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('judges the page after a fault that fired right away', async () => {
    const result = await run(0);
    expect(result.outcomesByPage.get('p1')?.map((o) => o.ruleId)).toEqual(['fault-content-loss']);
  });

  it('waits for the full post-fault settle window when a fault arrives near the end of the initial wait', async () => {
    const result = await run(290, { reactionMs: 300 });
    expect(result.outcomesByPage.get('p1')?.map((o) => o.ruleId)).toEqual(['fault-content-loss']);
  });

  it('waits for an API called late, even when less than 4 s remain in the budget', async () => {
    const result = await run(1500, { budgetMs: 3500 });
    expect(result.outcomesByPage.get('p1')?.map((o) => o.ruleId)).toEqual(['fault-content-loss']);
  });

  it('reports coverage, not a pass, when the API is never requested while failing', async () => {
    const result = await run(null);
    expect(result.outcomesByPage.get('p1') ?? []).toEqual([]);
    expect(result.coverageByPage.get('p1')).toEqual([
      expect.objectContaining({ code: 'resilience_skipped', message: expect.stringContaining('never requested GET /api/orders') }),
    ]);
  });

  it('stops polling promptly when cancelled', async () => {
    let cancelled = false;
    const pending = setup(null, { isCancelled: () => cancelled });
    await vi.advanceTimersByTimeAsync(500);
    cancelled = true;
    const stoppedAt = Date.now();
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(Date.now() - stoppedAt).toBeLessThanOrEqual(200);
    expect(result.outcomesByPage.get('p1') ?? []).toEqual([]);
  });
});
