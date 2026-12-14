import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllDatabases, db } from '../../storage/db';
import type { LocatorPlan } from '../../locators/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { useTestCaseStore } from '../useTestCaseStore';

const session = (id: string): RecordingSession => ({
  id, targetId: 't', targetLabel: 'Shop', origin: 'http://127.0.0.1:1', entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 1, stoppedAt: 2, segments: [], gaps: [],
});
const plan: LocatorPlan = {
  version: 1, selector: 'testId="go"', selectedId: 'c1', frames: [], documentId: 'd',
  candidates: [
    { id: 'c1', steps: [{ kind: 'testId', value: 'go' }], matchCount: 1, fragile: false, reason: 'Test id' },
    { id: 'c2', steps: [{ kind: 'label', value: 'Go' }], matchCount: 1, fragile: false, reason: 'Label' },
  ],
};
const action = (sessionId: string, n: number): ActionItem => ({
  id: `${sessionId}-a${n}`, sessionId, step: n, kind: 'click', label: `button "Go ${n}"`, timestamp: n, selector: `#b${n}`, durationMs: 0, result: 'ok',
  outcome: { appeared: [{ role: 'alert', text: `Done ${n}` }], disappeared: [] }, locator: plan,
});
const store = () => useTestCaseStore.getState();
const steps = (id: string) => store().testCases.find((t) => t.id === id)!.steps;
const order = (id: string) => steps(id).map((s) => `${s.step}:${s.actionId ?? 'copy'}`);

async function draft(id: string) {
  await store().generate(session(id), [action(id, 1), action(id, 2), action(id, 3)], []);
  return steps(id);
}

describe('step editing in the store', () => {
  beforeEach(async () => {
    await db.open();
    await clearAllDatabases();
    store().reset();
  });

  it('moves, copies and deletes steps of a draft, renumbered and saved', async () => {
    const [s1, , s3] = await draft('d1');
    await store().moveStep('d1', s3!.id, 0);
    expect(order('d1')).toEqual(['1:d1-a3', '2:d1-a1', '3:d1-a2']);
    await store().duplicateStep('d1', s1!.id);
    expect(order('d1')).toEqual(['1:d1-a3', '2:d1-a1', '3:d1-a1', '4:d1-a2']);
    expect(steps('d1')[2]).toMatchObject({ edited: true });
    await store().deleteStep('d1', s3!.id);
    expect(order('d1')).toEqual(['1:d1-a1', '2:d1-a1', '3:d1-a2']);
    const saved = await db.testCases.get('d1');
    expect(saved?.steps.map((s) => s.step)).toEqual([1, 2, 3]);
    expect(saved?.restructured).toBe(true);
  });

  it('never rebuilds a restructured draft when the generator improves', async () => {
    const [s1] = await draft('d2');
    await store().deleteStep('d2', s1!.id);
    await db.testCases.update('d2', { generatorVersion: 0 });
    await store().loadAll();
    await store().refreshStale(session('d2'), [action('d2', 1), action('d2', 2), action('d2', 3)], []);
    expect(steps('d2')).toHaveLength(2);
  });

  it('refuses to restructure a submitted test case', async () => {
    const [s1, s2] = await draft('d3');
    await store().setChecked('d3', 'author', true);
    expect(await store().submit('d3', 'Sam')).toBe(true);
    await store().moveStep('d3', s2!.id, 0);
    await store().deleteStep('d3', s1!.id);
    await store().duplicateStep('d3', s1!.id);
    expect(order('d3')).toEqual(['1:d3-a1', '2:d3-a2', '3:d3-a3']);
    expect(store().error).toEqual({ id: 'd3', message: 'This test case is locked. Reopen it to edit.' });
  });
});

describe('accepting a healed locator', () => {
  beforeEach(async () => {
    await db.open();
    await clearAllDatabases();
    store().reset();
  });

  it('selects the healed candidate of an authorized test case and saves it', async () => {
    await draft('h1');
    await store().setChecked('h1', 'author', true);
    await store().submit('h1', 'Sam');
    await store().setChecked('h1', 'reviewer', true);
    const recording = { session: session('h1'), actions: [action('h1', 1), action('h1', 2), action('h1', 3)], checkpoints: [] };
    expect(await store().decide('h1', 'Rita', 'approved', '', recording)).toBe(true);
    expect(await store().acceptHeal('h1', { actionId: 'h1-a2', candidateId: 'c2', selector: 'page.getByLabel("Go")' })).toBe(true);
    const saved = await db.testCases.get('h1');
    expect(saved?.recording?.actions.map((a) => a.locator?.selectedId)).toEqual(['c1', 'c2', 'c1']);
    expect(saved?.status).toBe('approved');
    expect(await store().acceptHeal('h1', { actionId: 'gone', candidateId: 'c2', selector: '' })).toBe(false);
  });

  it('refuses a draft', async () => {
    await draft('h2');
    expect(await store().acceptHeal('h2', { actionId: 'h2-a1', candidateId: 'c2', selector: '' })).toBe(false);
  });
});
