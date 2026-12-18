import { beforeAll, describe, expect, it } from 'vitest';
import { stableKey } from '../../elements/key';
import { captureLocator, COUNTER_FRAGILE_REASON, COUNTER_REASON, counterStem, matchSteps } from '../engine';
import { counterNameRegex, renderSteps, selectorOf } from '../playwright';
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
    ['Messages [5]', 'Messages'],
    ['Warenkorb 0', 'Warenkorb'],
    ['99+ Alerts', 'Alerts'],
    ['(2) Inbox', 'Inbox'],
  ])('takes the count off %s', (name, stem) => expect(counterStem(name)).toBe(stem));

  it.each(['Warenkorb', 'Inbox 12 unread', 'Step 1234', 'Plan B2', 'Version 2.0', '42', '5', '3 x', ''])('leaves %s alone', (name) => expect(counterStem(name)).toBeNull());
});

describe('counterNameRegex', () => {
  const re = counterNameRegex('Warenkorb');
  it('matches the stem with one count either side, in any case', () => {
    for (const name of ['Warenkorb', '0 Warenkorb', '12 Warenkorb', 'Warenkorb (3)', 'warenkorb', '99+ Warenkorb']) expect(re.test(name)).toBe(true);
  });
  it('does not match other names that contain it', () => {
    for (const name of ['Zum Warenkorb', 'Warenkorb leeren', 'Mein Warenkorb 2 3', '1234 Warenkorb']) expect(re.test(name)).toBe(false);
  });
  it('escapes the stem', () => expect(counterNameRegex('A+B (x)').test('1 A+B (x)')).toBe(true));
});

describe('a name with a count at its edge', () => {
  it('is recorded by its stable words, and that locator is the one chosen', () => {
    const el = render('<nav><a id="t" role="menuitem" href="/cart">0 Warenkorb</a></nav>');
    const plan = captureLocator(el, 'doc');
    const choice = selected(plan);
    expect(choice.steps).toEqual([{ kind: 'role', role: 'menuitem', name: 'Warenkorb', counter: true }]);
    expect(choice.fragile).toBe(false);
    expect(choice.reason).toBe(COUNTER_REASON);
    expect(plan.selector).toMatch(/^internal:role=menuitem\[name=\/.+\/i\]$/);
    const exact = plan.candidates.find((c) => c.steps[0]?.kind === 'role' && !('counter' in c.steps[0]))!;
    expect(exact.fragile).toBe(true);
    expect(exact.reason).toBe(COUNTER_FRAGILE_REASON);
  });

  it('still finds the element when the count changes, and renders a pattern, never an exact name', () => {
    const el = render('<a id="t" role="menuitem" href="/cart">0 Warenkorb</a>');
    const { steps } = selected(captureLocator(el, 'doc'));
    expect(renderSteps(steps)).toMatch(/^page\.getByRole\("menuitem", \{ name: \/.+\/i \}\)$/);
    expect(renderSteps(steps)).not.toContain('exact');
    el.textContent = '4 Warenkorb';
    expect(matchSteps(steps)).toEqual([el]);
    expect(selectorOf(steps)).not.toContain('role=menuitem[name="');
  });

  it('is not matched by names that only contain the words, so Add to cart does not clash with Cart (3)', () => {
    const el = render('<button>Add to cart</button><button id="t">Cart (3)</button>');
    const plan = captureLocator(el, 'doc');
    expect(selected(plan).steps).toEqual([{ kind: 'role', role: 'button', name: 'Cart', counter: true }]);
  });

  it('gives the element a stable key', () => {
    const el = render('<a id="t" role="menuitem" href="/cart">0 Warenkorb</a>');
    expect(stableKey(captureLocator(el, 'doc'), 'https://shop.test')).toContain('role:menuitem:Warenkorb:counter');
  });

  it('is not read as an exact name by the older selector parsers', () => {
    const el = render('<a id="t" role="menuitem" href="/cart">0 Warenkorb</a>');
    expect(captureLocator(el, 'doc').selector).not.toMatch(/^role=([a-z]+)\[name="([\s\S]+)"\]$/i);
  });
});

describe('numbers that tell elements apart keep their exact role locator', () => {
  it.each([
    ['Page 2', '<a href="#a">Page 1</a><a id="t" href="#b">Page 2</a><a href="#c">Page 3</a>', 'link'],
    ['Windows 10', '<a href="#a">Windows 11</a><a id="t" href="#b">Windows 10</a>', 'link'],
    ['Step 2', '<button>Step 1</button><button id="t">Step 2</button><button>Step 3</button>', 'button'],
  ])('%s', (name, html, role) => {
    const el = render(html);
    const plan = captureLocator(el, 'doc');
    expect(selected(plan).steps).toEqual([{ kind: 'role', role, name }]);
    expect(selected(plan).fragile).toBe(false);
    expect(stableKey(plan, 'https://shop.test')).toBeTruthy();
  });

  it('keeps a labelled field, a bare number and a name with a number inside as they were', () => {
    const field = render('<label>Address line 1<input></label><label>Address line 2<input id="t"></label>');
    expect(selected(captureLocator(field, 'doc')).fragile).toBe(false);
    const bare = render('<button>41</button><button id="t">42</button>');
    expect(selected(captureLocator(bare, 'doc')).steps).toEqual([{ kind: 'role', role: 'button', name: '42' }]);
    expect(selected(captureLocator(bare, 'doc')).fragile).toBe(false);
    const inside = render('<a id="t" href="#x">Inbox 12 unread</a>');
    expect(selected(captureLocator(inside, 'doc')).steps).toEqual([{ kind: 'role', role: 'link', name: 'Inbox 12 unread' }]);
  });

  it('does not guess about plain text that has no role', () => {
    const el = render('<div id="t">3 items</div>');
    const text = captureLocator(el, 'doc').candidates.find((c) => c.steps[0]?.kind === 'text')!;
    expect(text.fragile).toBe(false);
  });
});
