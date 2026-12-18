import { describe, expect, it } from 'vitest';
import { db } from '../../storage/db';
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

describe('action wording', () => {
  it('does not repeat a verb the label already has', () => {
    const t = generateTestCase(session, [act({ label: 'Click on "Play" link' }), act({ id: 'b', step: 2, label: 'button "Save"' })], []);
    expect(t.steps[0]!.action).toBe('Click on "Play" link');
    expect(t.steps[1]!.action).toBe('Click button "Save"');
  });
});

describe('sign-off', () => {
  it('needs a different person to authorize', async () => {
    const store = useTestCaseStore;
    store.getState().reset();
    await store.getState().generate(session, [act({})], []);
    const id = session.id;
    const status = () => store.getState().testCases.find((t) => t.id === id)?.status;
    expect(await store.getState().submit(id, 'Asha')).toBe(false); // spec check not confirmed
    await store.getState().setChecked(id, 'author', true);
    expect(await store.getState().submit(id, 'Asha')).toBe(true);
    expect(await store.getState().decide(id, 'asha', 'approved', '')).toBe(false);
    expect(await store.getState().decide(id, 'Ben', 'rejected', '')).toBe(false);
    expect(await store.getState().decide(id, 'Ben', 'approved', '')).toBe(false); // reviewer has not confirmed
    await store.getState().setChecked(id, 'reviewer', true);
    expect(await store.getState().decide(id, 'Ben', 'approved', '')).toBe(true);
    expect(status()).toBe('approved');
    expect(await store.getState().submit(id, 'Asha')).toBe(false); // locked
    expect(store.getState().error).toMatchObject({ id });
  });

  it('keeps several test cases, newest first, and deletes one', async () => {
    const store = useTestCaseStore;
    store.getState().reset();
    await store.getState().generate({ ...session, id: 'old' }, [act({ sessionId: 'old' })], []);
    await new Promise((r) => setTimeout(r, 5));
    await store.getState().generate({ ...session, id: 'new' }, [act({ sessionId: 'new' })], []);
    expect(store.getState().testCases.map((t) => t.id)).toEqual(['new', 'old']);
    await store.getState().remove('old');
    expect(store.getState().testCases.map((t) => t.id)).toEqual(['new']);
  });

  it('refreshes an untouched old draft but never an edited one', async () => {
    const store = useTestCaseStore;
    store.getState().reset();
    const noisy = act({
      id: 'n', label: 'Click on "Play" link',
      outcome: { appeared: [{ role: 'alert', text: 'Watch It', selector: '#__next-route-announcer__' }], disappeared: [] },
    });
    const old = { ...generateTestCase({ ...session, id: 'stale' }, [noisy], []), generatorVersion: 1, steps: [{ ...generateTestCase(session, [noisy], []).steps[0]!, action: 'Click Click on "Play" link', expected: 'Message "Watch It" is shown' }] };
    await db.testCases.put(old);
    await store.getState().loadAll();
    await store.getState().refreshStale({ ...session, id: 'stale' }, [{ ...noisy, sessionId: 'stale' }], []);
    const fresh = store.getState().testCases.find((t) => t.id === 'stale')!;
    expect(fresh.steps[0]).toMatchObject({ action: 'Click on "Play" link', assertion: null });
    expect(fresh.generatorVersion).toBeGreaterThan(1);

    await store.getState().updateStep('stale', fresh.steps[0]!.id, { expected: 'My own words' });
    await db.testCases.put({ ...store.getState().testCases[0]!, generatorVersion: 1 });
    await store.getState().loadAll();
    await store.getState().refreshStale({ ...session, id: 'stale' }, [{ ...noisy, sessionId: 'stale' }], []);
    expect(store.getState().testCases[0]!.steps[0]!.expected).toBe('My own words');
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
    expect(spec).not.toMatch(/Asha|submitted by/i); // only the authorized tester is named
    expect(spec).toMatch(/toContainText\("Saved"\)/);
    expect(spec).toMatch(/Step 2: .*No visible change/);
  });
  it('uses the reviewer-edited value and skips excluded steps', () => {
    const edited = { ...tc, steps: [{ ...tc.steps[0]!, assertValue: 'Order saved' }, { ...tc.steps[1]!, included: false }] };
    const spec = buildTestCasePlaywright(edited, session, actions, []);
    expect(spec).toMatch(/toContainText\("Order saved"\)/);
    expect(spec).not.toMatch(/#next/);
  });
  it('carries a reviewer-marked optional step, and its check, into the spec', () => {
    const marked = { ...tc, steps: [{ ...tc.steps[0]!, optional: true }, tc.steps[1]!] };
    const spec = buildTestCasePlaywright(marked, session, actions, []);
    expect(spec).toContain('let shown1 = true;');
    expect(spec).toContain('if (!shown1) return;');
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
    store.getState().reset();
    await store.getState().generate({ ...session, id: 's9' }, [{ ...frameAction, sessionId: 's9' }], []);
    const stepId = store.getState().testCases[0]!.steps[0]!.id;
    await store.getState().updateStep('s9', stepId, { target: '[data-testid="paid"]' });
    expect(store.getState().testCases[0]!.steps[0]).toMatchObject({ target: '[data-testid="paid"]', fragile: false });
  });
});

describe('generateTestCase for a recording that continues another', () => {
  const part = (title: string) => generateTestCase({ ...session, id: 's2', continuesFrom: { sessionId: 's1', title } }, [act({ id: 'b1', sessionId: 's2' })], []);

  it('is titled part 2 and says where it carries on and how it starts', () => {
    const tc = part('Shop: /login journey');
    expect(tc.title).toBe('Shop: /login journey (part 2)');
    expect(tc.preconditions).toBe('Continues after Shop: /login journey; starts in a fresh browser, signed in only.');
  });

  it('counts on from the part it continues', () => {
    expect(part('Shop: /login journey (part 2)').title).toBe('Shop: /login journey (part 3)');
  });
});
