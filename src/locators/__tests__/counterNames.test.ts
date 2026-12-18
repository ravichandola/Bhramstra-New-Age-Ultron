import { beforeAll, describe, expect, it } from 'vitest';
import { captureLocator, COUNTER_FRAGILE_REASON, COUNTER_REASON, counterStem, matchSteps } from '../engine';
import { renderSteps, selectorOf } from '../playwright';
import type { LocatorPlan } from '../types';

beforeAll(() => {
  if (!globalThis.CSS?.escape) Object.assign(globalThis, { CSS: { escape: (v: string) => v.replace(/(["\\])/g, '\\$1') } });
});

const render = (html: string) => {
  document.body.innerHTML = html;
  return document.getElementById('t')!;
};
const selected = (plan: LocatorPlan) => plan.candidates.find((c) => c.id === plan.selectedId)!;

describe('counterStem', () => {
  it.each([
    ['0 Warenkorb', 'Warenkorb'],
    ['Cart (3)', 'Cart'],
    ['3 items', 'items'],
    ['Inbox 12 unread', 'Inbox unread'],
    ['Messages [5]', 'Messages'],
    ['Warenkorb 0', 'Warenkorb'],
  ])('takes the counter out of %s', (name, stem) => expect(counterStem(name)).toBe(stem));

  it.each(['Warenkorb', 'Step 1234', 'Plan B2', 'Version 2.0', '5', '3 x', ''])('leaves %s alone', (name) => expect(counterStem(name)).toBeNull());
});

describe('a name with a counter', () => {
  it('is recorded by its stable words, not the count, and that locator is the one chosen', () => {
    const el = render('<nav><a id="t" role="menuitem" href="/cart">0 Warenkorb</a></nav>');
    const plan = captureLocator(el, 'doc');
    const choice = selected(plan);
    expect(choice.steps).toEqual([{ kind: 'role', role: 'menuitem', name: 'Warenkorb', exact: false }]);
    expect(choice.fragile).toBe(false);
    expect(choice.reason).toBe(COUNTER_REASON);
    expect(plan.selector).toBe('role=menuitem[name="Warenkorb"]');
  });

  it('still finds the element when the count changes, and renders a non-exact Playwright locator', () => {
    const el = render('<a id="t" role="menuitem" href="/cart">0 Warenkorb</a>');
    const { steps } = selected(captureLocator(el, 'doc'));
    expect(renderSteps(steps)).toBe('page.getByRole("menuitem", { name: "Warenkorb", exact: false })');
    el.textContent = '4 Warenkorb';
    expect(matchSteps(steps)).toEqual([el]);
    expect(selectorOf(steps)).toBe('role=menuitem[name="Warenkorb"]');
  });

  it('keeps a plain name exact', () => {
    const el = render('<button id="t">Save</button>');
    const { steps } = selected(captureLocator(el, 'doc'));
    expect(steps).toEqual([{ kind: 'role', role: 'button', name: 'Save' }]);
    expect(renderSteps(steps)).toContain('exact: true');
  });

  it('does not choose the stem when other elements share it', () => {
    const el = render('<a role="menuitem" href="/a">Warenkorb</a><a id="t" role="menuitem" href="/b">0 Warenkorb</a>');
    const plan = captureLocator(el, 'doc');
    const stemOption = plan.candidates.find((c) => c.reason === COUNTER_REASON)!;
    expect(stemOption.matchCount).toBe(2);
    expect(selected(plan).id).not.toBe(stemOption.id);
  });

  it('marks exact text with a counter as fragile', () => {
    const el = render('<div id="t">3 items</div>');
    const text = captureLocator(el, 'doc').candidates.find((c) => c.steps[0]?.kind === 'text')!;
    expect(text.fragile).toBe(true);
    expect(text.reason).toBe(COUNTER_FRAGILE_REASON);
  });
});
