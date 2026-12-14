/**
 * A wait set on one step, for the slow parts of an app (a long report, a payment, a page that reloads itself).
 * Two kinds: a fixed pause before the step (Playwright's page.waitForTimeout), or a longer limit for the step's
 * element, page load and checks, which carries on as soon as they are ready.
 */
export const MAX_STEP_WAIT_SEC = 600;

/** What people choose from. Other values already saved on a step stay as they are. */
export const STEP_WAIT_CHOICES: readonly number[] = [30, 60, 90, 180];

export type StepWait = {
  timeoutSec?: number;
  /** The time is waited out in full before the step; otherwise it is only the longest the step may take. */
  waitFixed?: boolean;
};

/** A whole number of seconds from 1 to the maximum, or undefined (the usual timeouts) for anything else. */
export function cleanStepWait(value: unknown): number | undefined {
  const sec = Math.floor(Number(value));
  return sec >= 1 ? Math.min(sec, MAX_STEP_WAIT_SEC) : undefined;
}

/** The wait as a step keeps it: both fields are set, so that choosing none clears what was there. */
export function stepWait(sec: unknown, fixed: boolean): StepWait {
  const timeoutSec = cleanStepWait(sec);
  return { timeoutSec, waitFixed: timeoutSec && fixed ? true : undefined };
}

/** The seconds to offer: the usual choices, and the step's own value when it is another one. */
export function waitChoices(current: number | undefined): number[] {
  return current && !STEP_WAIT_CHOICES.includes(current) ? [...STEP_WAIT_CHOICES, current].sort((a, b) => a - b) : [...STEP_WAIT_CHOICES];
}

export function waitText({ timeoutSec, waitFixed }: StepWait): string {
  if (!timeoutSec) return 'No extra wait';
  return waitFixed ? `Pauses ${timeoutSec} seconds first` : `Waits up to ${timeoutSec} seconds`;
}
