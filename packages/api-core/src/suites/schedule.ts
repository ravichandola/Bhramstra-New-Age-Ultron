/** Smallest gap between two scheduled runs of one suite (plan 12): a schedule is not a load test. */
export const MIN_SCHEDULE_MINUTES = 5;
export const MAX_SCHEDULE_MINUTES = 10_080;

export interface ScheduleState { id: string; everyMinutes: number; enabled: boolean; nextRunAt: number }

export function validEveryMinutes(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= MIN_SCHEDULE_MINUTES && minutes <= MAX_SCHEDULE_MINUTES;
}

/**
 * The first slot strictly after `now`, counted from `nextRunAt` in whole intervals. A window that was missed while
 * nothing ran is run once, not once per missed slot (so the answer skips all the slots that already passed).
 */
export function nextSlotAfter(nextRunAt: number, everyMinutes: number, now: number): number {
  const step = everyMinutes * 60_000;
  if (nextRunAt > now) return nextRunAt;
  return nextRunAt + step * (Math.floor((now - nextRunAt) / step) + 1);
}

export interface DueRun { scheduleId: string; /** Same value for the same window: it is the run's idempotency key. */ key: string; nextRunAt: number }

/** Which schedules start a run now, and where each moves to. Mirrors `api_schedule_tick` in the database. */
export function dueSchedules(schedules: readonly ScheduleState[], now: number): DueRun[] {
  return schedules
    .filter((s) => s.enabled && validEveryMinutes(s.everyMinutes) && s.nextRunAt <= now)
    .map((s) => ({ scheduleId: s.id, key: `schedule:${s.id}:${Math.floor(s.nextRunAt / 1000)}`, nextRunAt: nextSlotAfter(s.nextRunAt, s.everyMinutes, now) }));
}
