import { simplifyPath, thinRaw, toFractions, type RawPoint } from '../gestures/path';
import { MAX_GESTURE_MS, MAX_WHEEL_DELTA, type GestureModifier, type PathGesture, type WheelGesture } from '../gestures/types';
import { modifiersOf } from './gestureSurface';

/** The pointer must travel this far (px), or stay down this long (ms), for a press to count as a gesture. */
export const MOVE_PX = 8;
export const HOLD_MS = 500;
/** At most one buffered point per this many ms. */
const SAMPLE_MS = 8;
/** The pointer counts as having started to move once it is this far (px) from where it went down. */
const START_MOVE_PX = 3;

export interface Pointerish {
  clientX: number;
  clientY: number;
  buttons: number;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

interface Press {
  surface: Element;
  rect: DOMRect;
  pointerId: number;
  startedAt: number;
  modifiers: GestureModifier[];
  points: RawPoint[];
  lastAt: number;
  farthest: number;
  firstMoveAt: number | null;
}

/**
 * Collects one press on a surface into a path gesture. Pure of listeners: the content script feeds it the
 * pointer events and sends what `end` returns.
 */
export function createGestureRecorder(now: () => number = Date.now) {
  let press: Press | null = null;

  return {
    active: (): boolean => press !== null,
    surface: (): Element | null => press?.surface ?? null,
    start(e: Pointerish & { pointerId: number }, surface: Element): void {
      const rect = surface.getBoundingClientRect();
      const t = now();
      press = { surface, rect, pointerId: e.pointerId, startedAt: t, modifiers: modifiersOf(e), points: [{ x: e.clientX, y: e.clientY, t: 0 }], lastAt: 0, farthest: 0, firstMoveAt: null };
    },
    /** False when the gesture was dropped, because the button is no longer down. */
    move(e: Pointerish & { pointerId: number }): boolean {
      if (!press || e.pointerId !== press.pointerId) return true;
      if ((e.buttons & 1) === 0) {
        press = null;
        return false;
      }
      const t = now() - press.startedAt;
      const first = press.points[0]!;
      const dist = Math.hypot(e.clientX - first.x, e.clientY - first.y);
      press.farthest = Math.max(press.farthest, dist);
      if (press.firstMoveAt === null && dist > START_MOVE_PX) press.firstMoveAt = t;
      if (t - press.lastAt >= SAMPLE_MS) {
        press.points = thinRaw([...press.points, { x: e.clientX, y: e.clientY, t }]);
        press.lastAt = t;
      }
      return true;
    },
    cancel(): void {
      press = null;
    },
    /** The finished gesture, or null when it was only a tap (the click records that). */
    end(e: Pointerish & { pointerId: number }): { surface: Element; gesture: PathGesture } | null {
      const p = press;
      if (!p || e.pointerId !== p.pointerId) return null;
      press = null;
      const duration = Math.min(MAX_GESTURE_MS, Math.max(0, now() - p.startedAt));
      const first = p.points[0]!;
      const farthest = Math.max(p.farthest, Math.hypot(e.clientX - first.x, e.clientY - first.y));
      if (farthest <= MOVE_PX && duration < HOLD_MS) return null;
      const raw = [...p.points, { x: e.clientX, y: e.clientY, t: duration }];
      const path = simplifyPath(toFractions(raw, p.rect));
      const sized = p.rect.width > 0 && p.rect.height > 0;
      if (!sized || path.length === 0) return null;
      const gesture: PathGesture = {
        type: 'path',
        path,
        box: { width: Math.round(p.rect.width * 10) / 10, height: Math.round(p.rect.height * 10) / 10 },
        holdMs: Math.min(MAX_GESTURE_MS, Math.round(p.firstMoveAt ?? duration)),
        durationMs: duration,
        ...(p.modifiers.length ? { modifiers: p.modifiers } : {}),
      };
      return { surface: p.surface, gesture };
    },
  };
}

/** Wheel events on a surface that keep coming less than this many ms apart are one step. */
export const WHEEL_GAP_MS = 400;

interface WheelPending {
  surface: Element;
  rect: DOMRect;
  at: [number, number];
  deltaX: number;
  deltaY: number;
  modifiers: GestureModifier[];
}

const cap = (v: number) => Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, Math.round(v)));

/** Sums wheel events on one surface and hands over one gesture when they stop. */
export function createWheelMerger(onDone: (surface: Element, gesture: WheelGesture) => void, schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = (fn, ms) => setTimeout(fn, ms), unschedule: (t: ReturnType<typeof setTimeout>) => void = (t) => clearTimeout(t)) {
  let pending: WheelPending | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer !== null) unschedule(timer);
    timer = null;
    const w = pending;
    pending = null;
    if (!w || (w.deltaX === 0 && w.deltaY === 0) || w.rect.width <= 0 || w.rect.height <= 0) return;
    onDone(w.surface, { type: 'wheel', at: w.at, deltaX: cap(w.deltaX), deltaY: cap(w.deltaY), box: { width: Math.round(w.rect.width * 10) / 10, height: Math.round(w.rect.height * 10) / 10 }, ...(w.modifiers.length ? { modifiers: w.modifiers } : {}) });
  };
  return {
    add(e: Pointerish & { deltaX: number; deltaY: number; deltaMode?: number }, surface: Element): void {
      if (pending && pending.surface !== surface) flush();
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      if (!pending) {
        const rect = surface.getBoundingClientRect();
        const unit = (v: number) => Math.min(1, Math.max(0, Math.round(v * 1000) / 1000));
        const at: [number, number] = rect.width > 0 && rect.height > 0 ? [unit((e.clientX - rect.left) / rect.width), unit((e.clientY - rect.top) / rect.height)] : [0.5, 0.5];
        pending = { surface, rect, at, deltaX: 0, deltaY: 0, modifiers: modifiersOf(e) };
      }
      pending.deltaX = Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, pending.deltaX + e.deltaX * scale));
      pending.deltaY = Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, pending.deltaY + e.deltaY * scale));
      if (timer !== null) unschedule(timer);
      timer = schedule(flush, WHEEL_GAP_MS);
    },
    flush,
    reset(): void {
      if (timer !== null) unschedule(timer);
      timer = null;
      pending = null;
    },
  };
}
