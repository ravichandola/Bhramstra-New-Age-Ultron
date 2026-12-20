/**
 * When the side panel asks the server for a run queued in the Admin Console (docs/web-runs-design.md).
 *
 * With push working and nothing to do, it asks nothing: a push message, the panel becoming visible, the
 * network coming back or the push channel joining wakes it. It ticks on a timer only while a run is going,
 * while push is down (a slow fallback), or to back off after an error. One setTimeout chain, never setInterval.
 */

/** What one tick of the web runner found. */
export type TickOutcome = 'idle' | 'active' | 'error';

/** While a run is going: progress, cancel and the end are reported this often (local only while the panel's own run is going). */
export const ACTIVE_MS = 5_000;
/** Push is down and the panel is visible: the fallback poll. */
export const FALLBACK_VISIBLE_MS = 30_000;
/** Push is down and the panel is hidden. Chrome slows hidden timers to about this anyway. */
export const FALLBACK_HIDDEN_MS = 60_000;
/** The first wait after an error; it doubles after each error in a row, up to BACKOFF_MAX_MS. */
export const BACKOFF_BASE_MS = 30_000;
export const BACKOFF_MAX_MS = 300_000;
/** Wakes closer together than this are merged, so a burst of messages or events asks once. */
export const MIN_GAP_MS = 1_000;

export interface DelayInput {
  outcome: TickOutcome;
  pushOk: boolean;
  visible: boolean;
  /** Errors in a row; 0 after any tick that did not fail. */
  failures: number;
}

/** How long to wait before the next tick, or null to wait for a wake. `random` returns a number in [0, 1). */
export function nextDelay({ outcome, pushOk, visible, failures }: DelayInput, random: () => number = Math.random): number | null {
  if (outcome === 'active') return ACTIVE_MS;
  if (failures > 0) {
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failures - 1));
    // 0.8 to 1.2, so panels that failed together do not all come back in the same second.
    return Math.round(base * (0.8 + 0.4 * random()));
  }
  if (pushOk) return null;
  return visible ? FALLBACK_VISIBLE_MS : FALLBACK_HIDDEN_MS;
}

export interface PickupTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
  now(): number;
}

const realTimers: PickupTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export interface RunPickup {
  /** Tick as soon as allowed (at most once per MIN_GAP_MS). */
  wake(): void;
  /** Whether push messages are arriving. Push coming back is itself a wake: something may have been missed. */
  setPush(ok: boolean): void;
  stop(): void;
}

export function createRunPickup({
  tick,
  visible,
  timers = realTimers,
  random = Math.random,
}: {
  tick: () => Promise<TickOutcome>;
  visible: () => boolean;
  timers?: PickupTimers;
  random?: () => number;
}): RunPickup {
  let timer: unknown = null;
  /** The pending timer is a wake held back by MIN_GAP_MS, not a scheduled delay: keep it. */
  let wakePending = false;
  let inFlight = false;
  let again = false;
  let stopped = false;
  let pushOk = false;
  let failures = 0;
  let outcome: TickOutcome = 'idle';
  let lastStart = -Infinity;

  const clear = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
    wakePending = false;
  };

  const schedule = () => {
    clear();
    const ms = nextDelay({ outcome, pushOk, visible: visible(), failures }, random);
    if (ms !== null) timer = timers.set(() => void run(), ms);
  };

  const run = async () => {
    timer = null;
    wakePending = false;
    if (stopped) return;
    if (inFlight) {
      again = true;
      return;
    }
    inFlight = true;
    lastStart = timers.now();
    try {
      outcome = await tick();
    } catch {
      // tick() is not meant to throw; if it does, treat it as an error and back off.
      outcome = 'error';
    }
    inFlight = false;
    failures = outcome === 'error' ? failures + 1 : 0;
    if (stopped) return;
    if (again) {
      again = false;
      wake();
      return;
    }
    schedule();
  };

  function wake() {
    if (stopped) return;
    if (inFlight) {
      again = true;
      return;
    }
    clear();
    const wait = lastStart + MIN_GAP_MS - timers.now();
    if (wait > 0) {
      timer = timers.set(() => void run(), wait);
      wakePending = true;
    } else void run();
  }

  return {
    wake,
    setPush(ok) {
      if (stopped || ok === pushOk) return;
      pushOk = ok;
      if (ok) wake();
      else if (!inFlight && !wakePending) schedule();
    },
    stop() {
      stopped = true;
      clear();
    },
  };
}
