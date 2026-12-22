import { describe, expect, it } from 'vitest';
import { preferContentIndependent, readsContent } from '../checkLocator';
import type { LocatorOption, LocatorPlan, LocatorStep } from '../types';

const option = (id: string, steps: LocatorStep[], extra: Partial<LocatorOption> = {}): LocatorOption => ({ id, steps, matchCount: 1, fragile: false, reason: id, ...extra });
const plan = (candidates: LocatorOption[], selectedId = candidates[0]!.id): LocatorPlan => ({ version: 1, selector: 'old', candidates, selectedId, frames: [], documentId: 'd' });

const byText = option('text', [{ kind: 'text', value: 'Order saved' }]);
const byId = option('id', [{ kind: 'css', value: '#outcome' }]);
const byPosition = option('pos', [{ kind: 'css', value: 'main > p:nth-of-type(2)' }], { fragile: true });

describe('readsContent', () => {
  it('counts any text step, also inside a row or a container', () => {
    expect(readsContent(byText, 'Order saved')).toBe(true);
    expect(readsContent(option('row', [{ kind: 'row', value: 'INV-1' }, { kind: 'text', value: 'Paid' }]), 'Paid')).toBe(true);
  });

  it('counts a role name that is the element text, in either direction', () => {
    const role = (name: string) => option('r', [{ kind: 'role', role: 'status', name }]);
    expect(readsContent(role('Order saved'), '  Order\n saved ')).toBe(true);
    expect(readsContent(role('Cart'), 'Cart (3)')).toBe(true);
    expect(readsContent(role('A very long status message that the sample cut'), 'A very long status')).toBe(true);
  });

  it('does not count a role named by the author, an id or a test id', () => {
    expect(readsContent(option('r', [{ kind: 'role', role: 'status', name: 'Order status' }]), 'Saved')).toBe(false);
    expect(readsContent(byId, 'Order saved')).toBe(false);
    expect(readsContent(option('t', [{ kind: 'testId', value: 'outcome' }]), 'Order saved')).toBe(false);
  });

  it('ignores role names when the element shows no text', () => {
    expect(readsContent(option('r', [{ kind: 'role', role: 'status', name: 'Status' }]), '   ')).toBe(false);
  });
});

describe('preferContentIndependent', () => {
  it('moves from the text to a stable id, so a wrong value reads as expected versus received', () => {
    const out = preferContentIndependent(plan([byText, byId, byPosition]), 'Order saved');
    expect(out.selectedId).toBe('id');
    expect(out.selector).toBe('#outcome');
    expect(out.candidates).toHaveLength(3);
  });

  it('keeps a selection that does not depend on the text', () => {
    const before = plan([byText, byId], 'id');
    expect(preferContentIndependent(before, 'Order saved')).toBe(before);
  });

  it('never falls back to a DOM position or to a locator that finds several elements', () => {
    const several = option('many', [{ kind: 'css', value: 'p.note' }], { matchCount: 3 });
    const before = plan([byText, several, byPosition]);
    expect(preferContentIndependent(before, 'Order saved')).toBe(before);
  });

  it('leaves a plan whose selection is unknown as it is', () => {
    const before = plan([byText, byId], 'missing');
    expect(preferContentIndependent(before, 'Order saved')).toBe(before);
  });
});
