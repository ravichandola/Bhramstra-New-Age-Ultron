// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { hasGesture } from '../capability';

describe('hasGesture', () => {
  it('finds a gesture in a replay', () => {
    expect(hasGesture({ actions: [{ kind: 'click' }, { kind: 'click', gesture: { type: 'path' } }] })).toBe(true);
    expect(hasGesture({ actions: [{ kind: 'click' }] })).toBe(false);
  });
  it('finds a gesture in a suite run', () => {
    expect(hasGesture({ items: [{ testCase: { recording: { actions: [{ gesture: { type: 'wheel' } }] } } }] })).toBe(true);
    expect(hasGesture({ items: [{ testCase: { recording: { actions: [{}] } } }] })).toBe(false);
  });
  it('is false for anything that is not a payload', () => {
    for (const v of [null, undefined, 'x', 3, {}, { actions: 'no', items: [null, 4, { testCase: {} }] }]) expect(hasGesture(v)).toBe(false);
  });
});
