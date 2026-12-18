import { describe, expect, it, vi } from 'vitest';
import { createGestureRecorder, createWheelMerger } from '../gestureCapture';

const surface = () => {
  const el = document.createElement('canvas');
  el.getBoundingClientRect = () => new DOMRect(100, 100, 200, 100);
  return el;
};
const ev = (x: number, y: number, extra = {}) => ({ clientX: x, clientY: y, buttons: 1, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, pointerId: 1, ...extra });

describe('createGestureRecorder', () => {
  it('turns a drag into fractions of the box', () => {
    let t = 0;
    const r = createGestureRecorder(() => t);
    r.start(ev(100, 100), surface());
    for (let i = 1; i <= 10; i += 1) {
      t = i * 20;
      r.move(ev(100 + i * 20, 100 + i * 10));
    }
    t = 220;
    const done = r.end(ev(300, 200, { buttons: 0 }))!;
    expect(done.gesture.path[0]).toEqual([0, 0, 0]);
    expect(done.gesture.path.at(-1)).toEqual([1, 1, 220]);
    expect(done.gesture.box).toEqual({ width: 200, height: 100 });
    expect(done.gesture.durationMs).toBe(220);
    expect(r.active()).toBe(false);
  });
  it('ignores a tap and records a long press', () => {
    let t = 0;
    const r = createGestureRecorder(() => t);
    r.start(ev(150, 150), surface());
    t = 100;
    expect(r.end(ev(150, 150))).toBeNull();
    t = 0;
    r.start(ev(150, 150), surface());
    t = 700;
    expect(r.end(ev(150, 150))!.gesture).toMatchObject({ holdMs: 700, durationMs: 700 });
  });
  it('drops the gesture when the button is no longer down or another pointer ends', () => {
    const r = createGestureRecorder(() => 0);
    r.start(ev(100, 100), surface());
    expect(r.end(ev(200, 200, { pointerId: 2 }))).toBeNull();
    expect(r.move(ev(120, 120, { buttons: 0 }))).toBe(false);
    expect(r.active()).toBe(false);
  });
  it('keeps modifiers and caps a huge buffer', () => {
    let t = 0;
    const r = createGestureRecorder(() => t);
    r.start(ev(100, 100, { shiftKey: true }), surface());
    for (let i = 1; i <= 6000; i += 1) {
      t = i * 10;
      r.move(ev(100 + (i % 200), 100 + (i % 97)));
    }
    const done = r.end(ev(150, 150))!;
    expect(done.gesture.modifiers).toEqual(['Shift']);
    expect(done.gesture.path.length).toBeLessThanOrEqual(64);
  });
});

describe('createWheelMerger', () => {
  it('sums events closer than 400 ms apart and caps the total', () => {
    vi.useFakeTimers();
    const out: unknown[] = [];
    const m = createWheelMerger((_s, g) => out.push(g));
    const s = surface();
    const w = (deltaY: number) => ({ ...ev(200, 150), deltaX: 0, deltaY, ctrlKey: true });
    m.add(w(-100), s);
    vi.advanceTimersByTime(300);
    m.add(w(-100), s);
    vi.advanceTimersByTime(300);
    expect(out).toHaveLength(0);
    m.add(w(-20000), s);
    vi.advanceTimersByTime(400);
    expect(out).toEqual([expect.objectContaining({ type: 'wheel', at: [0.5, 0.5], deltaY: -10000, modifiers: ['ControlOrMeta'] })]);
    vi.useRealTimers();
  });
  it('ends a run when the surface changes and ignores a zero total', () => {
    const out: unknown[] = [];
    const m = createWheelMerger((_s, g) => out.push(g), (fn) => setTimeout(fn, 1e6));
    m.add({ ...ev(0, 0), deltaX: 0, deltaY: 5 }, surface());
    m.add({ ...ev(0, 0), deltaX: 0, deltaY: 5 }, surface());
    expect(out).toHaveLength(1);
    m.reset();
    m.add({ ...ev(0, 0), deltaX: 0, deltaY: 0 }, surface());
    m.flush();
    expect(out).toHaveLength(1);
  });
});
