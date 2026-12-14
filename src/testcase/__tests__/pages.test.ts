import { describe, expect, it } from 'vitest';
import type { ActionItem, RecordingSession } from '../../types/session';
import { buildTestCasePlaywright } from '../export';
import { generateTestCase } from '../generate';
import { addPageStep, pageProblems } from '../pages';
import { snapshotRecording } from '../recording';
import { deleteStep, moveStep } from '../steps';
import { transferStep } from '../transfer';
import type { TestCase } from '../types';

const session = (id: string): RecordingSession => ({
  id, targetId: 't', targetLabel: 'Shop', origin: 'http://127.0.0.1:1', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 1, stoppedAt: 2, segments: [], gaps: [],
});
const click = (s: string, n: number, tab: number, over: Partial<ActionItem> = {}): ActionItem => ({
  id: `${s}-a${n}`, sessionId: s, step: n, kind: 'click', label: `button "${s}${n}"`, timestamp: n * 1000, selector: `#${s}${n}`, durationMs: 0, result: 'Clicked', sourceTabId: tab, ...over,
});
const nav = (s: string, n: number, tab: number, route: string): ActionItem =>
  click(s, n, tab, { kind: 'navigation', label: `Navigate to ${route}`, result: `Route changed → ${route}`, timestamp: (n - 1) * 1000 + 50 });

/** A test case: home, click to the cart, click "pay" there. */
function make(id: string, tab: number, cart = '/cart'): TestCase {
  const actions = [click(id, 1, tab), nav(id, 2, tab, cart), click(id, 3, tab)];
  return { ...generateTestCase(session(id), actions, []), recording: snapshotRecording(session(id), actions, []) };
}
const problems = (tc: TestCase) => [...pageProblems(tc, tc.recording!).entries()];
const spec = (tc: TestCase) => buildTestCasePlaywright(tc, tc.recording!.session, tc.recording!.actions, tc.recording!.checkpoints);

describe('which page a step runs on', () => {
  it('says nothing about an untouched recording, even without its navigation step', () => {
    const tc = make('a', 1);
    expect(problems(tc)).toEqual([]);
    expect(problems({ ...tc, steps: deleteStep(tc.steps, tc.steps[1]!.id) })).toEqual([]);
  });

  it('flags a step moved or copied to another page, and one step opens the page', () => {
    const tc = make('a', 1);
    const pay = tc.steps[2]!;
    // Moved to the top, both it and the step now after it are on the wrong page.
    expect(problems({ ...tc, steps: moveStep(tc.steps, pay.id, 0) }).map(([id]) => id)).toEqual([pay.id, tc.steps[0]!.id]);
    // Without the steps that led to the cart, only this one is.
    const moved = { ...tc, steps: [pay] };
    expect(problems(moved)).toEqual([[pay.id, { recorded: '/cart', current: '/', fixable: true }]]);

    const fixed = addPageStep(moved, moved.recording!, pay.id, '/cart', 'k1')!;
    expect(problems(fixed)).toEqual([]);
    expect(fixed.steps[0]).toMatchObject({ action: 'Open /cart', assertion: 'url_matches' });
    const code = spec(fixed);
    expect(code.indexOf('goto(`${BASE_URL}/cart`)')).toBeGreaterThan(-1);
    expect(code.indexOf('goto(`${BASE_URL}/cart`)')).toBeLessThan(code.indexOf('#a3'));
  });

  it('flags a navigating click too, which carries a URL check about where it ends up', () => {
    const tc = make('a', 1);
    const pay = { ...tc.steps[2]!, assertion: 'url_matches' as const, assertValue: '/done' };
    expect(problems({ ...tc, steps: [pay] })).toHaveLength(1);
  });

  it('keeps the recorded page on a copied step, and runs it in the target test\'s tab', () => {
    const source = make('b', 7);
    const target = make('a', 1, '/list');
    const result = transferStep(source, target, source.steps[2]!.id, 99, 'copy', 'k2');
    if ('error' in result) throw new Error(result.error);
    const copied = result.target.steps.at(-1)!;
    expect(result.target.recording!.actions.at(-1)).toMatchObject({ sourceTabId: 1, recordedPage: { before: '/cart', after: '/cart' } });
    expect(problems(result.target)).toEqual([[copied.id, { recorded: '/cart', current: '/list', fixable: true }]]);
    expect(spec(result.target)).not.toContain('nextPage()');
  });

  it('offers no button for an address made for one run', () => {
    const tc = make('a', 1, '/orders/48213');
    const moved = { ...tc, steps: [tc.steps[2]!] };
    expect(problems(moved)[0]![1]).toMatchObject({ recorded: '/orders/48213', fixable: false });
    expect(addPageStep(moved, moved.recording!, moved.steps[0]!.id, '/orders/48213', 'k3')).toBeNull();
  });
});
