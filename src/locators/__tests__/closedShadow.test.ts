import { afterEach, describe, expect, it } from 'vitest';
import { canHostShadow, captureLocator, isSolid, matchSteps, type ShadowRootOf } from '../engine';

const closedRoots = new Map<Element, ShadowRoot>();
const resolver: ShadowRootOf = (el) => closedRoots.get(el) ?? el.shadowRoot;

function host(parent: Element | ShadowRoot, tag: string, html: string): ShadowRoot {
  const el = document.createElement(tag);
  parent.append(el);
  const root = el.attachShadow({ mode: 'closed' });
  closedRoots.set(el, root);
  root.innerHTML = html;
  return root;
}

afterEach(() => {
  closedRoots.clear();
  document.body.innerHTML = '';
});

describe('closed shadow roots', () => {
  it('scopes the candidate to the host and sets closedShadow, not unsupported', () => {
    const root = host(document.body, 'pay-widget', '<button>Pay now</button>');
    const plan = captureLocator(root.querySelector('button')!, 'doc', { shadowRootOf: resolver });
    expect(plan.closedShadow).toBe(true);
    expect(plan.unsupported).toBeUndefined();
    expect(plan.candidates.some((c) => c.steps.length === 2 && c.steps[0]!.kind === 'css' && c.matchCount === 1)).toBe(true);
    expect(plan.selector).toBe('role=button[name="Pay now"]');
    expect(isSolid(plan)).toBe(true);
  });

  it('counts the same name in another closed root', () => {
    const root = host(document.body, 'pay-widget', '<button>Pay now</button>');
    host(document.body, 'other-widget', '<button>Pay now</button>');
    const plan = captureLocator(root.querySelector('button')!, 'doc', { shadowRootOf: resolver });
    expect(plan.candidates.find((c) => c.steps.length === 1 && c.steps[0]!.kind === 'role')?.matchCount).toBe(2);
    expect(plan.candidates.some((c) => c.steps.length === 2 && c.matchCount === 1)).toBe(true);
  });

  it('chains nested closed roots', () => {
    const outer = host(document.body, 'outer-box', '');
    const inner = host(outer, 'inner-box', '<button>Go</button>');
    const button = inner.querySelector('button')!;
    const plan = captureLocator(button, 'doc', { shadowRootOf: resolver });
    expect(plan.closedShadow).toBe(true);
    const chained = plan.candidates.find((c) => c.steps.length === 3);
    expect(chained?.steps.map((s) => s.kind)).toEqual(['css', 'css', 'role']);
    expect(matchSteps(chained!.steps, document, resolver)).toEqual([button]);
  });

  it('keeps the old result without a resolver', () => {
    const root = host(document.body, 'pay-widget', '<button>Pay now</button>');
    const plan = captureLocator(root.querySelector('button')!, 'doc');
    expect(plan.candidates.find((c) => c.steps.length === 1 && c.steps[0]!.kind === 'role')).toBeUndefined();
    expect(matchSteps([{ kind: 'role', role: 'button', name: 'Pay now' }])).toEqual([]);
  });

  it('does not flag elements outside closed roots', () => {
    document.body.innerHTML = '<button>Plain</button>';
    const plan = captureLocator(document.querySelector('button')!, 'doc', { shadowRootOf: resolver });
    expect(plan.closedShadow).toBeUndefined();
  });

  it('survives a resolver that throws', () => {
    document.body.innerHTML = '<my-el><button>A</button></my-el>';
    const throwing: ShadowRootOf = () => { throw new Error('no'); };
    expect(matchSteps([{ kind: 'role', role: 'button', name: 'A' }], document, throwing)).toHaveLength(1);
  });

  it('asks the resolver only for elements that can host a root', () => {
    expect(canHostShadow(document.createElement('my-el'))).toBe(true);
    expect(canHostShadow(document.createElement('div'))).toBe(true);
    expect(canHostShadow(document.createElement('button'))).toBe(false);
    expect(canHostShadow(document.createElement('input'))).toBe(false);
  });

  it('isSolid is false for a fragile or ambiguous selection', () => {
    const base = { version: 1 as const, selector: '', frames: [], documentId: 'd' };
    const option = { id: 'c', steps: [], reason: '' };
    expect(isSolid({ ...base, selectedId: 'c', candidates: [{ ...option, matchCount: 1, fragile: false }] })).toBe(true);
    expect(isSolid({ ...base, selectedId: 'c', candidates: [{ ...option, matchCount: 1, fragile: true }] })).toBe(false);
    expect(isSolid({ ...base, selectedId: 'c', candidates: [{ ...option, matchCount: 2, fragile: false }] })).toBe(false);
    expect(isSolid({ ...base, selectedId: '', candidates: [] })).toBe(false);
  });

  it('counts a duplicate in a closed root for a light-DOM element', () => {
    document.body.innerHTML = '<button id="t">Pay now</button>';
    host(document.body, 'pay-widget', '<button>Pay now</button>');
    const plan = captureLocator(document.getElementById('t')!, 'doc', { shadowRootOf: resolver });
    expect(plan.candidates.find((c) => c.steps.length === 1 && c.steps[0]!.kind === 'role')?.matchCount).toBe(2);
    expect(plan.closedShadow).toBeUndefined();
  });

  // The count is the real check. The time limit only catches a runaway, so it is well above what a slow CI runner
  // needs (about 1 s here, the whole CI run was 3.6 times slower), and the test's own timeout is above that limit.
  it('asks the resolver at most once per element on a large page', () => {
    document.body.innerHTML = `<main>${'<div><span>x</span><button>Go</button></div>'.repeat(1500)}</main>`;
    host(document.body, 'pay-widget', '<button>Pay now</button>');
    const seen = new Map<Element, number>();
    const counting: ShadowRootOf = (el) => { seen.set(el, (seen.get(el) ?? 0) + 1); return resolver(el); };
    const started = performance.now();
    captureLocator(document.querySelector('button')!, 'doc', { shadowRootOf: counting });
    expect(Math.max(...seen.values())).toBe(1);
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 30_000);
});
