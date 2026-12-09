import { describe, expect, it } from 'vitest';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import type { ActionItem, CheckpointItem, RecordingSession } from '../../types/session';
import { buildTestCaseMarkdown, buildTestCasePlaywright } from '../export';
import { generateTestCase, submitBlocker } from '../generate';

const session = {
  id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/login',
  status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
} as RecordingSession;
const act = (o: Partial<ActionItem>): ActionItem => ({
  id: 'a', sessionId: 's1', step: 1, kind: 'click', label: 'button "Sign in"', timestamp: 1,
  selector: 'b', durationMs: 0, result: 'Clicked button "Sign in"', ...o,
});
const cp = { id: 'c1', sessionId: 's1', kind: 'visible', selector: '#h', expectedValue: 'Dashboard', actualValue: 'Dashboard', status: 'pass', createdAt: 5 } as CheckpointItem;

describe('generateTestCase', () => {
  const tc = generateTestCase(session, [
    act({ id: 'a1', step: 1 }),
    act({ id: 'a2', step: 2, kind: 'navigation', label: 'Open /dashboard', result: 'Route changed → /dashboard' }),
    act({ id: 'a3', step: 3, kind: 'checkpoint', timestamp: 5, label: 'Visible: Dashboard' }),
  ], [cp]);

  it('makes a step with an expected result per action', () => {
    expect(tc.steps).toHaveLength(3);
    expect(tc.steps[1]).toMatchObject({ expected: 'URL matches /dashboard', assertion: 'url_matches', validation: 'observed' });
  });
  it('asserts on what appeared after a click, from the live page diff', () => {
    const t = generateTestCase(session, [
      act({ id: 'x', outcome: { appeared: [{ role: 'dialog', text: 'Confirm order', selector: '#m' }], disappeared: [] } }),
      act({ id: 'y', step: 2, outcome: { appeared: [{ role: 'alert', text: 'Saved' }], disappeared: [], urlChangedTo: '/done' } }),
      act({ id: 'z', step: 3 }),
    ], []);
    expect(t.steps[0]).toMatchObject({ expected: 'Dialog "Confirm order" opens', assertion: 'visible', target: '#m', validation: 'observed' });
    expect(t.steps[1]).toMatchObject({ expected: 'Message "Saved" is shown', assertion: 'text_contains' });
    expect(t.steps[2]).toMatchObject({ assertion: null, validation: 'inferred' });
  });
  it('asserts on a table that grew', () => {
    const t = generateTestCase(session, [
      act({ id: 'r', outcome: { appeared: [], disappeared: [], countChanged: [{ text: 'Orders', selector: '#t tbody tr', from: 2, to: 3 }] } }),
    ], []);
    expect(t.steps[0]).toMatchObject({ expected: '"Orders" shows 3 items', assertion: 'count', assertValue: '3', target: '#t tbody tr' });
  });
  it('keeps live checkpoint results as validated', () => {
    expect(tc.steps[2]).toMatchObject({ validation: 'passed', assertion: 'visible', expected: 'Dashboard' });
  });
  it('blocks submit without an expected result', () => {
    expect(submitBlocker(tc)).toMatch(/spec/);
    expect(submitBlocker({ ...tc, authorChecked: true })).toBeNull();
    expect(submitBlocker({ ...tc, authorChecked: true, steps: tc.steps.map((s) => ({ ...s, expected: '' })) })).toMatch(/expected/);
  });
});

describe('sign-off', () => {
  it('needs a different person to authorize', async () => {
    const store = useTestCaseStore;
    await store.getState().generate(session, [act({})], []);
    expect(await store.getState().submit('Asha')).toBe(false); // spec check not confirmed
    await store.getState().setChecked('author', true);
    expect(await store.getState().submit('Asha')).toBe(true);
    expect(await store.getState().decide('asha', 'approved', '')).toBe(false);
    expect(await store.getState().decide('Ben', 'rejected', '')).toBe(false);
    expect(await store.getState().decide('Ben', 'approved', '')).toBe(false); // reviewer has not confirmed
    await store.getState().setChecked('reviewer', true);
    expect(await store.getState().decide('Ben', 'approved', '')).toBe(true);
    expect(store.getState().testCase?.status).toBe('approved');
    expect(await store.getState().submit('Asha')).toBe(false); // locked
  });
});

describe('export', () => {
  const actions = [
    act({ id: 'a1', step: 1, selector: '#save', outcome: { appeared: [{ role: 'alert', text: 'Saved', selector: '.toast' }], disappeared: [] } }),
    act({ id: 'a2', step: 2, selector: '#next' }),
  ];
  const tc = { ...generateTestCase(session, actions, []), status: 'approved' as const, reviewer: 'Ben', submittedBy: 'Asha', decidedAt: 0 };

  it('puts the reviewed assertion after its step and lists manual steps', () => {
    const spec = buildTestCasePlaywright(tc, session, actions, []);
    expect(spec).toMatch(/Authorized by Ben/);
    expect(spec).toMatch(/toContainText\("Saved"\)/);
    expect(spec).toMatch(/Step 2: .*No visible change/);
  });
  it('uses the reviewer-edited value and skips excluded steps', () => {
    const edited = { ...tc, steps: [{ ...tc.steps[0]!, assertValue: 'Order saved' }, { ...tc.steps[1]!, included: false }] };
    const spec = buildTestCasePlaywright(edited, session, actions, []);
    expect(spec).toMatch(/toContainText\("Order saved"\)/);
    expect(spec).not.toMatch(/#next/);
  });
  it('renders markdown with the sign-off', () => {
    expect(buildTestCaseMarkdown(tc)).toMatch(/Authorized by Ben/);
  });
});

describe('iframe and fragile selectors', () => {
  const frameAction = act({
    id: 'f1', frameSelector: 'iframe#pay',
    outcome: { urlChangedTo: '/inner', appeared: [{ role: 'alert', text: 'Paid', selector: 'div:nth-of-type(2)', fragile: true }], disappeared: [] },
  });

  it('keeps the frame and fragile flag, and ignores the frame URL', () => {
    const t = generateTestCase(session, [frameAction], []);
    expect(t.steps[0]).toMatchObject({ assertion: 'text_contains', frameSelector: 'iframe#pay', fragile: true });
    const urlOnly = generateTestCase(session, [act({ id: 'f2', frameSelector: 'iframe#pay', outcome: { urlChangedTo: '/inner', appeared: [], disappeared: [] } })], []);
    expect(urlOnly.steps[0]).toMatchObject({ assertion: null, validation: 'inferred' });
  });

  it('exports the assertion inside the frame and warns about the fragile selector', () => {
    const tc = { ...generateTestCase(session, [frameAction], []), status: 'approved' as const, reviewer: 'Ben', submittedBy: 'Asha', decidedAt: 0 };
    const spec = buildTestCasePlaywright(tc, session, [frameAction], []);
    expect(spec).toMatch(/frameLocator\("iframe#pay"\)/);
    expect(spec).toMatch(/position-based selector/);
  });

  it('editing the target clears the fragile warning', async () => {
    const store = useTestCaseStore;
    await store.getState().reset();
    await store.getState().generate({ ...session, id: 's9' }, [{ ...frameAction, sessionId: 's9' }], []);
    const id = store.getState().testCase!.steps[0]!.id;
    await store.getState().updateStep(id, { target: '[data-testid="paid"]' });
    expect(store.getState().testCase!.steps[0]).toMatchObject({ target: '[data-testid="paid"]', fragile: false });
  });
});
