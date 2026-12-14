/**
 * How long one step may take: its element to show up, its page to load or reload, and its checks to pass. For the
 * slow parts of an app (a long report, a payment, a page that reloads itself). Steps without it use the usual
 * timeouts.
 */
export const MAX_STEP_WAIT_SEC = 600;

/** A whole number of seconds from 1 to the maximum, or undefined (the usual timeouts) for anything else. */
export function cleanStepWait(value: unknown): number | undefined {
  const sec = Math.floor(Number(value));
  return sec >= 1 ? Math.min(sec, MAX_STEP_WAIT_SEC) : undefined;
}
