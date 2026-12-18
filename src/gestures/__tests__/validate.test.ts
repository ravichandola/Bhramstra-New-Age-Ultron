// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validateGesture } from '../validate';

const path = { type: 'path', path: [[0, 0, 0], [1, 1, 100]], box: { width: 300, height: 150 }, holdMs: 0, durationMs: 100 };
const wheel = { type: 'wheel', at: [0.5, 0.5], deltaX: 0, deltaY: -300, box: { width: 300, height: 150 } };

describe('validateGesture', () => {
  it('accepts a path and a wheel gesture', () => {
    expect(validateGesture(path)).toBe(true);
    expect(validateGesture({ ...path, modifiers: ['Shift', 'ControlOrMeta'], anchor: 'pixels', personal: true, redacted: true })).toBe(true);
    expect(validateGesture(wheel)).toBe(true);
  });
  it('rejects things that are not gestures', () => {
    for (const v of [null, undefined, 'x', 4, [], {}, { ...path, type: 'swipe' }, { ...path, box: undefined }]) expect(validateGesture(v)).toBe(false);
  });
  it('rejects NaN, infinity and out-of-range numbers', () => {
    expect(validateGesture({ ...path, path: [[Number.NaN, 0, 0]] })).toBe(false);
    expect(validateGesture({ ...path, path: [[0, 2, 0]] })).toBe(false);
    expect(validateGesture({ ...path, holdMs: Infinity })).toBe(false);
    expect(validateGesture({ ...path, durationMs: 60_001 })).toBe(false);
    expect(validateGesture({ ...path, box: { width: 0, height: 10 } })).toBe(false);
    expect(validateGesture({ ...wheel, deltaY: 10_001 })).toBe(false);
    expect(validateGesture({ ...wheel, at: [0.5] })).toBe(false);
  });
  it('rejects a path with no points, more than 64, a bad point or time going backwards', () => {
    expect(validateGesture({ ...path, path: [] })).toBe(false);
    expect(validateGesture({ ...path, path: Array.from({ length: 65 }, (_, i) => [0, 0, i]) })).toBe(false);
    expect(validateGesture({ ...path, path: Array.from({ length: 64 }, (_, i) => [0, 0, i]) })).toBe(true);
    expect(validateGesture({ ...path, path: [[0, 0]] })).toBe(false);
    expect(validateGesture({ ...path, path: [[0, 0, 50], [0, 0, 10]] })).toBe(false);
  });
  it('rejects unknown modifiers, anchors and flags', () => {
    expect(validateGesture({ ...path, modifiers: ['Hyper'] })).toBe(false);
    expect(validateGesture({ ...path, modifiers: 'Shift' })).toBe(false);
    expect(validateGesture({ ...path, anchor: 'both' })).toBe(false);
    expect(validateGesture({ ...path, personal: 'yes' })).toBe(false);
    expect(validateGesture({ ...path, redacted: false })).toBe(false);
  });
});
