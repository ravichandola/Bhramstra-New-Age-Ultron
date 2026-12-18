// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { moveGestureEnds, neutralStroke } from '../edit';
import { validateGesture } from '../validate';
import type { PathGesture, PointerGesture } from '../types';

const g: PathGesture = { type: 'path', path: [[0.1, 0.1, 0], [0.3, 0.1, 50], [0.5, 0.1, 100], [0.7, 0.1, 150], [0.9, 0.1, 200]], box: { width: 100, height: 100 }, holdMs: 0, durationMs: 200, personal: false };

describe('moveGestureEnds', () => {
  it('moves the ends exactly and interpolates the points between', () => {
    const out = moveGestureEnds(g, { x: 0.1, y: 0.5 }, { x: 0.9, y: 0.9 }) as PathGesture;
    expect(out.path[0]).toEqual([0.1, 0.5, 0]);
    expect(out.path[4]).toEqual([0.9, 0.9, 200]);
    expect(out.path[2]).toEqual([0.5, 0.7, 100]);
    expect(out.path.map((p) => p[2])).toEqual([0, 50, 100, 150, 200]);
  });
  it('clamps to the box and leaves the original alone', () => {
    const out = moveGestureEnds(g, { x: -1, y: 2 }, { x: 5, y: 0 }) as PathGesture;
    expect(out.path[0]).toEqual([0, 1, 0]);
    expect(out.path[4]).toEqual([1, 0, 200]);
    expect(g.path[0]).toEqual([0.1, 0.1, 0]);
    expect(validateGesture(out)).toBe(true);
  });
  it('handles a one-point path and a wheel gesture', () => {
    const one: PathGesture = { ...g, path: [[0.5, 0.5, 0]] };
    expect((moveGestureEnds(one, { x: 0.2, y: 0.3 }, { x: 0.9, y: 0.9 }) as PathGesture).path).toEqual([[0.2, 0.3, 0]]);
    const wheel: PointerGesture = { type: 'wheel', at: [0.5, 0.5], deltaX: 0, deltaY: 100, box: g.box };
    expect(moveGestureEnds(wheel, { x: 0.1, y: 0.2 }, { x: 0, y: 0 })).toMatchObject({ at: [0.1, 0.2] });
  });
});

describe('neutralStroke', () => {
  it('is a valid 8 point stroke from (0.2, 0.5) to (0.8, 0.5) without timing', () => {
    const out = neutralStroke({ ...g, personal: true }) as PathGesture;
    expect(validateGesture(out)).toBe(true);
    expect(out.path).toHaveLength(8);
    expect(out.path[0]).toEqual([0.2, 0.5, 0]);
    expect(out.path[7]).toEqual([0.8, 0.5, 0]);
    expect(out).toMatchObject({ redacted: true, personal: true, durationMs: 0, holdMs: 0 });
  });
  it('leaves a wheel gesture alone', () => {
    const wheel: PointerGesture = { type: 'wheel', at: [0.5, 0.5], deltaX: 0, deltaY: 100, box: g.box };
    expect(neutralStroke(wheel)).toBe(wheel);
  });
});
