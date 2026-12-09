import { describe, expect, it } from 'vitest';
import {
  DEEP_DEFAULT_DEADLINE_MS,
  RESILIENCE_EXTRA_DEADLINE_MS,
  THROTTLE_EXTRA_DEADLINE_MS,
  THROTTLE_PROFILES,
  THROTTLE_PROFILE_IDS,
  clampScanBudgets,
  type ScanRequest,
} from '../contracts';
import { validateScanRequest } from '../validate';
import { parseThrottle } from '../../../server/scan/cli';

const req = (throttling: unknown) =>
  validateScanRequest({ requestId: 'r', mode: 'deep', targetUrl: 'http://x/', domainProfileId: 'generic', throttling });

describe('throttling request handling', () => {
  it('keeps only known profiles, once each, and treats nothing usable as off', () => {
    expect(THROTTLE_PROFILE_IDS).toEqual(['slow_4g']);
    expect(req({ profiles: ['slow_4g', 'slow_4g', 'bogus'] })?.throttling).toEqual({ profiles: ['slow_4g'] });
    expect(req({ profiles: ['bogus'] })?.throttling).toBeUndefined();
    expect(req({ profiles: [] })?.throttling).toBeUndefined();
    expect(req({ profiles: 'slow_4g' })?.throttling).toBeUndefined();
    expect(req(undefined)?.throttling).toBeUndefined();
  });

  it('defines every profile with positive numbers', () => {
    for (const id of THROTTLE_PROFILE_IDS) {
      const p = THROTTLE_PROFILES[id];
      expect(p.latencyMs).toBeGreaterThan(0);
      expect(p.throughputBytesPerSecond).toBeGreaterThan(0);
      expect(p.cpuSlowdown).toBeGreaterThanOrEqual(1);
    }
  });

  it('gives a Deep scan extra time only when throttling is on, and adds up with failure simulation', () => {
    const deep: ScanRequest = { requestId: 'r', mode: 'deep', targetUrl: 'http://x/', domainProfileId: 'generic' };
    expect(clampScanBudgets(deep).deadlineMs).toBe(DEEP_DEFAULT_DEADLINE_MS);
    expect(clampScanBudgets({ ...deep, throttling: { profiles: ['slow_4g'] } }).deadlineMs).toBe(
      DEEP_DEFAULT_DEADLINE_MS + THROTTLE_EXTRA_DEADLINE_MS
    );
    expect(clampScanBudgets({ ...deep, throttling: { profiles: [] } }).deadlineMs).toBe(DEEP_DEFAULT_DEADLINE_MS);
    expect(
      clampScanBudgets({ ...deep, throttling: { profiles: ['slow_4g'] }, resilience: { faults: ['http_500'] } }).deadlineMs
    ).toBe(DEEP_DEFAULT_DEADLINE_MS + THROTTLE_EXTRA_DEADLINE_MS + RESILIENCE_EXTRA_DEADLINE_MS);
  });
});

describe('--throttle parsing', () => {
  it('maps names, accepts all, dedupes and reports unknown names', () => {
    expect(parseThrottle('slow_4g').profiles).toEqual(['slow_4g']);
    expect(parseThrottle('SLOW_4G, slow_4g').profiles).toEqual(['slow_4g']);
    expect(parseThrottle('all').profiles).toEqual(['slow_4g']);
    expect(parseThrottle('slow_4g,3g')).toEqual({ profiles: ['slow_4g'], unknown: ['3g'] });
    expect(parseThrottle(undefined)).toEqual({ profiles: [], unknown: [] });
    expect(parseThrottle(true)).toEqual({ profiles: [], unknown: [] });
  });
});
