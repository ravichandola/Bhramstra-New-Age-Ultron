import { describe, expect, it } from 'vitest';
import { dueSchedules, nextSlotAfter, validEveryMinutes } from './schedule.ts';

const MIN = 60_000;
describe('schedules', () => {
  it('allows 5 minutes to 7 days, whole minutes', () => {
    expect([4, 5, 10_080, 10_081, 7.5, NaN].map(validEveryMinutes)).toEqual([false, true, true, false, false, false]);
  });
  it('moves past every missed slot at once', () => {
    expect(nextSlotAfter(0, 10, 95 * MIN)).toBe(100 * MIN);
    expect(nextSlotAfter(0, 10, 100 * MIN)).toBe(110 * MIN);
    expect(nextSlotAfter(200 * MIN, 10, 100 * MIN)).toBe(200 * MIN);
  });
  it('starts one run per due schedule, skips off or too-fast ones, and keys by window', () => {
    const due = dueSchedules([
      { id: 'a', everyMinutes: 10, enabled: true, nextRunAt: 0 },
      { id: 'b', everyMinutes: 10, enabled: false, nextRunAt: 0 },
      { id: 'c', everyMinutes: 1, enabled: true, nextRunAt: 0 },
      { id: 'd', everyMinutes: 10, enabled: true, nextRunAt: 999 * MIN },
    ], 95 * MIN);
    expect(due).toEqual([{ scheduleId: 'a', key: 'schedule:a:0', nextRunAt: 100 * MIN }]);
    expect(dueSchedules([{ id: 'a', everyMinutes: 10, enabled: true, nextRunAt: 100 * MIN }], 95 * MIN)).toEqual([]);
  });
});
