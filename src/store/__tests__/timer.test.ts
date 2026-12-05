import { describe, expect, it } from 'vitest';
import { computeActiveDurationMs, formatDurationMmSs } from '../timer';

describe('timer helpers', () => {
  it('returns 0 when session is null', () => {
    expect(computeActiveDurationMs(null, 10_000)).toBe(0);
  });

  it('derives duration from stored start timestamp for open segments', () => {
    const duration = computeActiveDurationMs(
      {
        segments: [{ id: 's1', startedAt: 1000, endedAt: null }],
      },
      66_000
    );
    expect(duration).toBe(65_000);
    expect(formatDurationMmSs(duration)).toBe('01:05');
  });

  it('freezes duration when paused and excludes pause gap on resume', () => {
    const pausedDuration = computeActiveDurationMs(
      {
        segments: [{ id: 's1', startedAt: 1000, endedAt: 11_000 }],
      },
      99_000
    );
    expect(pausedDuration).toBe(10_000);

    const resumedDuration = computeActiveDurationMs(
      {
        segments: [
          { id: 's1', startedAt: 1000, endedAt: 11_000 },
          { id: 's2', startedAt: 50_000, endedAt: 55_000 },
        ],
      },
      100_000
    );
    expect(resumedDuration).toBe(15_000);
  });

  it('formats mm:ss cleanly including 00:00 and multi-minute values', () => {
    expect(formatDurationMmSs(-500)).toBe('00:00');
    expect(formatDurationMmSs(0)).toBe('00:00');
    expect(formatDurationMmSs(59_999)).toBe('00:59');
    expect(formatDurationMmSs(277_000)).toBe('04:37');
  });
});
