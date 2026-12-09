import type { ThrottleProfile } from '../../src/scan/contracts.ts';

/**
 * Models a slow connection for responses the scan serves itself. Deep scan answers every browser
 * request through its own policy handler (`route.fetch` then `route.fulfill`), which bypasses the
 * browser's network stack, so CDP `Network.emulateNetworkConditions` would change nothing. The
 * handler instead waits as long as the connection would have taken.
 *
 * All responses share one pipe: bytes queue behind each other at the profile's throughput, and
 * every response also pays the profile's latency once, in parallel with the others.
 */
export interface NetworkShaper {
  /** Milliseconds the response should still be held back, counted from now. */
  delayMs: (bytes: number) => number;
}

export function createNetworkShaper(
  profile: Pick<ThrottleProfile, 'latencyMs' | 'throughputBytesPerSecond'>,
  now: () => number = Date.now
): NetworkShaper {
  let pipeFreeAt = 0;
  return {
    delayMs(bytes: number): number {
      const t = now();
      const start = Math.max(t, pipeFreeAt);
      pipeFreeAt = start + (Math.max(0, bytes) / profile.throughputBytesPerSecond) * 1000;
      return Math.max(0, pipeFreeAt + profile.latencyMs - t);
    },
  };
}
