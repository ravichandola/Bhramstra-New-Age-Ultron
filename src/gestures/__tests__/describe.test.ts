// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeGesture } from '../describe';
import type { PathGesture, PointerGesture } from '../types';

const base: PathGesture = { type: 'path', path: [[0.12, 0.4, 0], [0.8, 0.6, 300]], box: { width: 300, height: 150 }, holdMs: 0, durationMs: 300 };

describe('describeGesture', () => {
  it('describes a straight drag with its ends', () => {
    expect(describeGesture(base, '"Sales chart"')).toBe('Drag on "Sales chart" from 12%, 40% to 80%, 60%');
  });
  it('calls a bent or personal path drawing', () => {
    expect(describeGesture({ ...base, path: [[0, 0, 0], [0.5, 0.5, 5], [1, 0, 10]] }, '"Signature" canvas')).toBe('Draw on "Signature" canvas');
    expect(describeGesture({ ...base, personal: true }, '"Signature" canvas')).toBe('Draw on "Signature" canvas');
  });
  it('describes a press and hold', () => {
    expect(describeGesture({ ...base, path: [[0.5, 0.5, 0], [0.5, 0.5, 900]], holdMs: 900 }, '"Map"')).toBe('Press and hold on "Map"');
  });
  it('describes zoom in, zoom out and sideways scroll', () => {
    const wheel: PointerGesture = { type: 'wheel', at: [0.5, 0.5], deltaX: 0, deltaY: -200, box: { width: 1, height: 1 } };
    expect(describeGesture(wheel, '"Map"')).toBe('Zoom in on "Map"');
    expect(describeGesture({ ...wheel, deltaY: 200 }, '"Map"')).toBe('Zoom out on "Map"');
    expect(describeGesture({ ...wheel, deltaX: 400, deltaY: 0 }, '"Map"')).toBe('Scroll right on "Map"');
  });
  it('has a default target', () => {
    expect(describeGesture(base)).toContain('the surface');
  });
});
