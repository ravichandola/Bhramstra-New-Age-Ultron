import { describe, expect, it } from 'vitest';
import { hasClosedShadowStep } from '../closedShadowCapability';

const flag = { locator: { closedShadow: true } };
describe('hasClosedShadowStep', () => {
  it('finds a flagged action or checkpoint in a replay', () => {
    expect(hasClosedShadowStep({ actions: [{}, flag], checkpoints: [] })).toBe(true);
    expect(hasClosedShadowStep({ actions: [], checkpoints: [flag] })).toBe(true);
    expect(hasClosedShadowStep({ actions: [{ locator: {} }], checkpoints: [] })).toBe(false);
  });
  it('finds a flagged step in a suite run', () => {
    expect(hasClosedShadowStep({ items: [{ testCase: { recording: { actions: [flag], checkpoints: [] } } }] })).toBe(true);
    expect(hasClosedShadowStep({ items: [{ testCase: { recording: { actions: [{}], checkpoints: [] } } }] })).toBe(false);
  });
  it('is false for anything that is not a payload', () => {
    for (const v of [null, undefined, 'x', 3, {}, { items: [null, 4], actions: 'no' }, { items: [{ testCase: {} }] }]) expect(hasClosedShadowStep(v)).toBe(false);
  });
});
