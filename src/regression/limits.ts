/**
 * Every limit on how long a test case or recording may be, in one place. The companion validators, the
 * replay, the recorder and the panel all import it, so a message and a warning always agree.
 */

/** Steps in one test case, counted after reusable blocks are inlined. */
export const MAX_RUN_STEPS = 2000;
/** Actions plus checkpoints in one recording. */
export const MAX_RECORDING_ITEMS = 2000;
/** Characters of one typed value the recorder keeps. */
export const MAX_TYPED = 100_000;
/** Characters of any other string in a replay or suite request. */
export const MAX_TEXT = 20_000;

/**
 * How long one action or check may wait for its element, and one navigation for its page, in every run the
 * product starts (suite, CI export, panel replay). A missing element fails here, naming its locator, instead of
 * using up the whole test's budget.
 */
export const RUN_TIMEOUTS = { action: 15_000, navigation: 30_000 } as const;

/** Time every test gets, whatever its length. */
export const BASE_BUDGET_MS = 60_000;
/** Time added per included step beyond the first {@link FREE_STEPS}, which the base already covers. */
export const PER_STEP_MS = 2000;
export const FREE_STEPS = 20;
/** The longest a single test may run. */
export const MAX_BUDGET_MS = 30 * 60_000;

export interface TimedStep {
  timeoutSec?: number;
  pauseSec?: number;
}

/** How long a test of these included steps may run: the base, 2 s per step past 20, and the steps' own waits. Capped. */
export function runBudgetMs(steps: readonly TimedStep[]): number {
  // Recordings come from storage and from the network: count only real, non-negative numbers.
  const secs = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : 0);
  const own = steps.reduce((sum, s) => sum + (secs(s.timeoutSec) + secs(s.pauseSec)) * 1000, 0);
  const perStep = Math.max(0, steps.length - FREE_STEPS) * PER_STEP_MS;
  return Math.min(MAX_BUDGET_MS, BASE_BUDGET_MS + perStep + own);
}

export type LimitLevel = 'ok' | 'near' | 'over';
export interface LimitStatus {
  limit: 'steps' | 'items';
  used: number;
  max: number;
  level: LimitLevel;
}

/** At or past this share of a limit the panel warns. */
export const NEAR_RATIO = 0.8;

export function levelOf(used: number, max: number): LimitLevel {
  if (used > max) return 'over';
  return used >= max * NEAR_RATIO ? 'near' : 'ok';
}

/** Where a recording or test case stands against each limit. `maxSteps` is what the companion allows. */
export function limitStatus(counts: { steps?: number; items?: number; maxSteps?: number }): LimitStatus[] {
  const out: LimitStatus[] = [];
  if (counts.steps !== undefined) {
    const max = counts.maxSteps ?? MAX_RUN_STEPS;
    out.push({ limit: 'steps', used: counts.steps, max, level: levelOf(counts.steps, max) });
  }
  if (counts.items !== undefined) {
    out.push({ limit: 'items', used: counts.items, max: MAX_RECORDING_ITEMS, level: levelOf(counts.items, MAX_RECORDING_ITEMS) });
  }
  return out;
}

/** Plain messages that name the limit and the count. */
export const tooManyStepsMessage = (title: string, count: number, max = MAX_RUN_STEPS): string =>
  `"${title.slice(0, 80)}" has ${count} steps, and a test case can have up to ${max}. Split it into two test cases.`;
export const tooManyItemsMessage = (title: string, count: number): string =>
  `"${title.slice(0, 80)}" has ${count} recorded actions and checks, and a recording can have up to ${MAX_RECORDING_ITEMS}. Split the recording.`;
