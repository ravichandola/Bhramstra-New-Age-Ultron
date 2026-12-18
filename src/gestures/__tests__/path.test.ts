// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MAX_RAW_POINTS, pathSpan, simplifyPath, thinRaw, toFractions } from '../path';
import type { GesturePoint } from '../types';

const rect = { left: 100, top: 50, width: 200, height: 100 };

describe('toFractions', () => {
  it('turns pixels into fractions of the box with three decimals', () => {
    expect(toFractions([{ x: 100, y: 50, t: 0 }, { x: 300, y: 150, t: 20.4 }, { x: 133, y: 83, t: 40 }], rect)).toEqual([
      [0, 0, 0],
      [1, 1, 20],
      [0.165, 0.33, 40],
    ]);
  });
  it('clamps points outside the box', () => {
    expect(toFractions([{ x: -50, y: 900, t: 0 }], rect)).toEqual([[0, 1, 0]]);
  });
  it('uses the middle of a box with no size', () => {
    expect(toFractions([{ x: 5, y: 5, t: 0 }], { left: 0, top: 0, width: 0, height: 0 })).toEqual([[0.5, 0.5, 0]]);
  });
  it('keeps time rising and capped, and survives NaN', () => {
    const out = toFractions([{ x: 100, y: 50, t: 10 }, { x: 100, y: 50, t: 5 }, { x: 100, y: 50, t: Number.NaN }, { x: 100, y: 50, t: 9e9 }], rect);
    expect(out.map((p) => p[2])).toEqual([10, 10, 10, 60000]);
  });
});

describe('simplifyPath', () => {
  it('keeps the start and the end of a straight line and drops the rest', () => {
    const line: GesturePoint[] = Array.from({ length: 50 }, (_, i) => [i / 49, 0.5, i * 10]);
    expect(simplifyPath(line)).toEqual([line[0], line[49]]);
  });
  it('keeps a corner', () => {
    const out = simplifyPath([[0, 0, 0], [0.5, 0, 10], [0.5, 0.5, 20]]);
    expect(out).toHaveLength(3);
  });
  it('never returns more than 64 points and keeps both ends', () => {
    const wave: GesturePoint[] = Array.from({ length: 500 }, (_, i) => [i / 499, 0.5 + 0.4 * Math.sin(i / 3), i]);
    const out = simplifyPath(wave);
    expect(out.length).toBeLessThanOrEqual(64);
    expect(out[0]).toEqual(wave[0]);
    expect(out[out.length - 1]).toEqual(wave[499]);
  });
  it('handles empty and single input', () => {
    expect(simplifyPath([])).toEqual([]);
    expect(simplifyPath([[0.1, 0.2, 0]])).toEqual([[0.1, 0.2, 0]]);
  });
  it('is fast for 10k points', () => {
    const many: GesturePoint[] = Array.from({ length: 10_000 }, (_, i) => [(i % 100) / 100, Math.abs(Math.sin(i)) , i]);
    const t0 = Date.now();
    expect(simplifyPath(many).length).toBeLessThanOrEqual(64);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe('thinRaw and pathSpan', () => {
  it('leaves a short buffer alone and halves a long one keeping the last point', () => {
    const short = [1, 2, 3];
    expect(thinRaw(short)).toBe(short);
    const long = Array.from({ length: MAX_RAW_POINTS + 1 }, (_, i) => i);
    const out = thinRaw(long);
    expect(out.length).toBeLessThan(long.length);
    expect(out[0]).toBe(0);
    const even = Array.from({ length: MAX_RAW_POINTS + 2 }, (_, i) => i);
    expect(thinRaw(even).at(-1)).toBe(MAX_RAW_POINTS + 1);
  });
  it('measures the straight distance', () => {
    expect(pathSpan([[0, 0, 0], [0.3, 0.4, 1]])).toBeCloseTo(0.5);
    expect(pathSpan([[0, 0, 0]])).toBe(0);
  });
});
