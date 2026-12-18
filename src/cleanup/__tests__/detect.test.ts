import { describe, expect, it } from 'vitest';
import { buildPlaywrightSpec } from '../../services/exportService';
import { applyCleanup, detectCleanup } from '../detect';

let n = 0;
const act = (over: any = {}): any => {
  n += 1;
  return { id: `a${n}`, sessionId: 's', step: n, kind: 'click', label: 'Click on "Pay" button', elementType: 'button', result: 'Clicked', selector: '#pay', timestamp: n * 100, durationMs: 0, ...over };
};
const seq = (...items: any[]) => { n = 0; return items.map((o) => act(o)); };
const rules = (actions: any[], entryRoute?: string) => detectCleanup(actions, { entryRoute }).map((s) => [s.rule, s.step]);

describe('detectCleanup', () => {
  it('does not call Back, Forward or Reload a repeated navigation', () => {
    const nav = (label: string): any => ({ kind: 'navigation', label, selector: 'window.location.pathname', result: 'Route changed → /a' });
    expect(rules(seq(nav('Navigate to /a'), nav('Back → /a'), nav('Reload')))).toEqual([]);
    expect(rules(seq(nav('Navigate to /a'), nav('Navigate to /a')))).toEqual([['repeated_navigation', 2]]);
  });

  it('flags a repeated click on the same element shortly after', () => {
    expect(rules(seq({}, {}))).toEqual([['duplicate_click', 2]]);
  });

  it('does not flag clicks that may be intentional', () => {
    expect(rules(seq({}, { timestamp: 9000 }))).toEqual([]); // far apart
    expect(rules(seq({}, { selector: '#other' }))).toEqual([]);
    expect(rules(seq({ elementType: 'checkbox' }, { elementType: 'checkbox' }))).toEqual([]);
    expect(rules(seq({ label: 'Double-click on "Row" element' }, { label: 'Double-click on "Row" element' }))).toEqual([]);
    expect(rules(seq({ label: 'Press Enter in "q" text box' }, { label: 'Press Enter in "q" text box' }))).toEqual([]);
    expect(rules(seq({ result: 'Clicked link (opens in new tab)' }, { result: 'Clicked link (opens in new tab)' }))).toEqual([]);
  });

  it('flags the earlier of two fills of the same field', () => {
    const s = detectCleanup(seq({ kind: 'input', elementType: 'text box', selector: '#q', label: 'Enter "a" in "Q" text box' }, { kind: 'input', elementType: 'text box', selector: '#q', label: 'Enter "ab" in "Q" text box' }));
    expect(s).toMatchObject([{ rule: 'overwritten_input', step: 1, keptStep: 2 }]);
    expect(rules(seq({ kind: 'input', selector: '#q' }, { kind: 'click', selector: '#go' }, { kind: 'input', selector: '#q' }))).toEqual([]);
  });

  it('flags repeated navigation and a first navigation to the entry route', () => {
    const nav = (route: string, over = {}) => ({ kind: 'navigation', selector: 'page', result: `Navigated → ${route}`, ...over });
    expect(rules(seq(nav('/cart'), nav('/cart')))).toEqual([['repeated_navigation', 2]]);
    expect(rules(seq(nav('/cart'), nav('/pay')))).toEqual([]);
    expect(rules(seq(nav('/'), { kind: 'click' }), '/')).toEqual([['repeated_navigation', 1]]);
    expect(rules(seq({ kind: 'click' }, nav('/')), '/')).toEqual([]);
    expect(rules(seq(nav('https://x.dev/a', { externalOrigin: 'https://x.dev' }), nav('https://x.dev/a', { externalOrigin: 'https://x.dev' })))).toEqual([]);
  });

  it('flags pointer sweeps and repeated hovers, never checkpoints', () => {
    const hover = (selector: string, timestamp: number) => ({ kind: 'hover', selector, timestamp });
    expect(rules(seq(hover('#a', 100), hover('#b', 300), hover('#c', 500)))).toEqual([['hover_noise', 1], ['hover_noise', 2]]);
    expect(rules(seq(hover('#a', 100), hover('#a', 300)))).toEqual([['hover_noise', 2]]);
    expect(rules(seq(hover('#a', 100), hover('#b', 5000)))).toEqual([]);
    expect(rules(seq({ kind: 'checkpoint' }, { kind: 'checkpoint' }))).toEqual([]);
  });
});

describe('applyCleanup', () => {
  const actions = seq({}, {}, { selector: '#next', label: 'Click on "Next" button' });
  const suggestions = detectCleanup(actions);

  it('changes nothing until a suggestion is accepted, and rejected ones stay', () => {
    expect(applyCleanup(actions, suggestions, {})).toBe(actions);
    expect(applyCleanup(actions, suggestions, { [suggestions[0]!.id]: 'rejected' })).toBe(actions);
  });

  it('removes accepted steps and renumbers the rest', () => {
    const out = applyCleanup(actions, suggestions, { [suggestions[0]!.id]: 'accepted' });
    expect(out.map((a: any) => [a.id, a.step])).toEqual([[actions[0].id, 1], [actions[2].id, 2]]);
  });

  it('produces a spec without the removed step', () => {
    const session: any = { id: 's', origin: 'x.test', targetLabel: 'T', entryRoute: '/' };
    const out = applyCleanup(actions, suggestions, { [suggestions[0]!.id]: 'accepted' });
    const pw = buildPlaywrightSpec(session, out, []);
    expect(pw.match(/\.click\(\)/g)).toHaveLength(2);
    expect(pw).toContain('Step 2: Click on \\"Next\\" button');
    expect(pw).not.toContain('Step 3');
  });
});
