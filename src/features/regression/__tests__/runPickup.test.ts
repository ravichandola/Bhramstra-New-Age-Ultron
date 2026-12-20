import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVE_MS,
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  FALLBACK_HIDDEN_MS,
  FALLBACK_VISIBLE_MS,
  MIN_GAP_MS,
  createRunPickup,
  nextDelay,
  type TickOutcome,
} from '../runPickup';

const mid = () => 0.5; // jitter factor 1.0

describe('nextDelay', () => {
  it('waits for a wake when push works and nothing is going', () => {
    expect(nextDelay({ outcome: 'idle', pushOk: true, visible: true, failures: 0 })).toBeNull();
    expect(nextDelay({ outcome: 'idle', pushOk: true, visible: false, failures: 0 })).toBeNull();
  });

  it('ticks often while a run is going, push or not, even after errors', () => {
    expect(nextDelay({ outcome: 'active', pushOk: true, visible: true, failures: 0 })).toBe(ACTIVE_MS);
    expect(nextDelay({ outcome: 'active', pushOk: false, visible: false, failures: 3 })).toBe(ACTIVE_MS);
  });

  it('falls back to a slow poll when push is down, slower when hidden', () => {
    expect(nextDelay({ outcome: 'idle', pushOk: false, visible: true, failures: 0 })).toBe(FALLBACK_VISIBLE_MS);
    expect(nextDelay({ outcome: 'idle', pushOk: false, visible: false, failures: 0 })).toBe(FALLBACK_HIDDEN_MS);
  });

  it('backs off after errors, doubling up to the cap, even with push working', () => {
    const at = (failures: number) => nextDelay({ outcome: 'error', pushOk: true, visible: true, failures }, mid);
    expect(at(1)).toBe(BACKOFF_BASE_MS);
    expect(at(2)).toBe(BACKOFF_BASE_MS * 2);
    expect(at(3)).toBe(BACKOFF_BASE_MS * 4);
    expect(at(5)).toBe(BACKOFF_MAX_MS);
    expect(at(40)).toBe(BACKOFF_MAX_MS);
  });

  it('spreads the backoff by 20% either way', () => {
    const input = { outcome: 'error' as const, pushOk: false, visible: true, failures: 1 };
    expect(nextDelay(input, () => 0)).toBe(BACKOFF_BASE_MS * 0.8);
    expect(nextDelay(input, () => 0.999999)).toBeCloseTo(BACKOFF_BASE_MS * 1.2, -1);
  });
});

describe('createRunPickup', () => {
  let outcomes: TickOutcome[];
  let tick: ReturnType<typeof vi.fn<() => Promise<TickOutcome>>>;
  let visible: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    outcomes = [];
    visible = true;
    tick = vi.fn(async () => outcomes.shift() ?? 'idle');
  });
  afterEach(() => vi.useRealTimers());

  const make = () =>
    createRunPickup({
      tick,
      visible: () => visible,
      random: mid,
      timers: { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as number), now: () => Date.now() },
    });

  it('asks once when woken, then nothing more while push works and nothing is queued', async () => {
    const p = make();
    p.setPush(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(tick).toHaveBeenCalledTimes(1);
    p.stop();
  });

  it('polls slowly while push is down, and stops polling when push comes back', async () => {
    const p = make();
    p.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FALLBACK_VISIBLE_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    p.setPush(true); // a wake: something may have been missed while it was down
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    expect(tick).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(tick).toHaveBeenCalledTimes(3);
    p.stop();
  });

  it('starts polling again when push goes down', async () => {
    const p = make();
    p.setPush(true);
    await vi.advanceTimersByTimeAsync(0);
    p.setPush(false);
    await vi.advanceTimersByTimeAsync(FALLBACK_VISIBLE_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('keeps ticking every few seconds while a run is going, then goes quiet', async () => {
    outcomes = ['active', 'active', 'idle'];
    const p = make();
    p.setPush(true);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(ACTIVE_MS);
    await vi.advanceTimersByTimeAsync(ACTIVE_MS);
    expect(tick).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(tick).toHaveBeenCalledTimes(3);
    p.stop();
  });

  it('backs off after errors and resets after a success', async () => {
    outcomes = ['error', 'error', 'idle'];
    const p = make();
    p.setPush(true);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(BACKOFF_BASE_MS - 1);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(BACKOFF_BASE_MS * 2);
    expect(tick).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(tick).toHaveBeenCalledTimes(3);
    p.stop();
  });

  it('treats a tick that throws as an error', async () => {
    tick.mockRejectedValueOnce(new Error('boom'));
    const p = make();
    p.setPush(true);
    await vi.advanceTimersByTimeAsync(BACKOFF_BASE_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('merges a burst of wakes into one tick per second', async () => {
    const p = make();
    p.setPush(true);
    await vi.advanceTimersByTimeAsync(0);
    p.wake();
    p.wake();
    p.wake();
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('runs again after a tick when woken during it', async () => {
    let release!: () => void;
    tick.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve('idle'))));
    const p = make();
    p.setPush(true);
    await vi.advanceTimersByTimeAsync(0);
    p.wake(); // a push message while the first claim is on its way
    release();
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('does not let push going down push back a wake that is waiting', async () => {
    const p = make();
    p.setPush(true);
    await vi.advanceTimersByTimeAsync(0);
    p.wake();
    p.setPush(false);
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('uses the hidden fallback while the panel is hidden', async () => {
    visible = false;
    const p = make();
    p.wake();
    await vi.advanceTimersByTimeAsync(FALLBACK_VISIBLE_MS);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FALLBACK_HIDDEN_MS - FALLBACK_VISIBLE_MS);
    expect(tick).toHaveBeenCalledTimes(2);
    p.stop();
  });

  it('does nothing after stop, even when a tick finishes later or it is woken', async () => {
    let release!: () => void;
    tick.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve('active'))));
    const p = make();
    p.wake();
    await vi.advanceTimersByTimeAsync(0);
    p.stop();
    release();
    p.wake();
    p.setPush(false);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(tick).toHaveBeenCalledTimes(1);
  });
});
