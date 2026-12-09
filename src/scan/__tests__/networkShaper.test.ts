import { describe, expect, it } from 'vitest';
import { createNetworkShaper } from '../../../server/scan/networkShaper';

const profile = { latencyMs: 400, throughputBytesPerSecond: 50_000 };

describe('createNetworkShaper', () => {
  it('charges latency plus transfer time for one response', () => {
    const shaper = createNetworkShaper(profile, () => 1000);
    expect(shaper.delayMs(0)).toBe(400);
    expect(createNetworkShaper(profile, () => 1000).delayMs(100_000)).toBe(2000 + 400);
  });

  it('makes simultaneous responses share the bandwidth but not the latency', () => {
    const shaper = createNetworkShaper(profile, () => 1000);
    expect(shaper.delayMs(50_000)).toBe(1000 + 400);
    expect(shaper.delayMs(50_000)).toBe(2000 + 400);
  });

  it('frees the pipe once enough time has passed', () => {
    let clock = 1000;
    const shaper = createNetworkShaper(profile, () => clock);
    shaper.delayMs(50_000);
    clock = 5000;
    expect(shaper.delayMs(50_000)).toBe(1000 + 400);
  });

  it('treats a negative size as empty', () => {
    expect(createNetworkShaper(profile, () => 0).delayMs(-5)).toBe(400);
  });
});
