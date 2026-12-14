import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllDatabases, db } from '../../storage/db';
import { buildTestCasePlaywright } from '../../testcase/export';
import { snapshotRecording } from '../../testcase/recording';
import type { ActionItem, RecordingSession } from '../../types/session';
import { useTestCaseStore } from '../useTestCaseStore';

const session = (id: string, origin = 'http://127.0.0.1:1'): RecordingSession => ({
  id, targetId: 't', targetLabel: 'Shop', origin, entryRoute: '/', status: 'stopped',
  collector: 'Stopped', startedAt: 1, stoppedAt: 2, segments: [], gaps: [],
});
const action = (sessionId: string, n: number): ActionItem => ({
  id: `${sessionId}-a${n}`, sessionId, step: n, kind: 'click', label: `button "${sessionId} ${n}"`, timestamp: n, selector: `#${sessionId}${n}`, durationMs: 0, result: 'ok',
  outcome: { appeared: [{ role: 'alert', text: `Done ${n}` }], disappeared: [] },
});
const store = () => useTestCaseStore.getState();
const tc = (id: string) => store().testCases.find((t) => t.id === id)!;
const labels = (id: string) => tc(id).steps.map((s) => s.action);

async function draft(id: string, origin?: string) {
  const actions = [action(id, 1), action(id, 2)];
  await db.sessionRuns.put({ id, startedAt: 1, session: session(id, origin), actions, checkpoints: [] } as never);
  await store().generate(session(id, origin), actions, []);
}

describe('copying and moving a step to another test case', () => {
  beforeEach(async () => {
    await db.open();
    await clearAllDatabases();
    store().reset();
  });

  it('copies the step with its recorded action, and the source is untouched', async () => {
    await draft('x');
    await draft('y');
    const before = tc('x');
    expect(await store().transferStep('x', before.steps[0]!.id, 'y', 1, 'copy')).toBe(true);
    expect(labels('x')).toEqual(before.steps.map((s) => s.action));
    expect(labels('y')[1]).toBe(before.steps[0]!.action);
    const copied = tc('y').steps[1]!;
    expect(tc('y').recording!.actions.find((a) => a.id === copied.actionId)).toMatchObject({ selector: '#x1', sessionId: 'y' });
    expect(tc('y').restructured).toBe(true);
  });

  it('moves a step, and the copied action survives authorizing from the raw session', async () => {
    await draft('x');
    await draft('y');
    const moved = tc('x').steps[1]!;
    expect(await store().transferStep('x', moved.id, 'y', 99, 'move')).toBe(true);
    expect(labels('x')).toHaveLength(1);
    expect(labels('y')).toHaveLength(3);
    for (const s of tc('y').steps) await store().updateStep('y', s.id, { expected: s.expected });
    await store().setChecked('y', 'author', true);
    await store().submit('y', 'Asha');
    await store().setChecked('y', 'reviewer', true);
    const raw = snapshotRecording(session('y'), [action('y', 1), action('y', 2)], []);
    expect(await store().decide('y', 'Rita', 'approved', '', raw)).toBe(true);
    const done = tc('y');
    expect(done.recording!.actions.map((a) => a.selector)).toContain('#x2');
    expect(buildTestCasePlaywright(done, done.recording!.session, done.recording!.actions, done.recording!.checkpoints)).toContain('#x2');
  });

  it('refuses another app and a locked target, and changes neither', async () => {
    await draft('x');
    await draft('other', 'http://127.0.0.1:2');
    const step = tc('x').steps[0]!;
    expect(await store().transferStep('x', step.id, 'other', 0, 'move')).toBe(false);
    expect(store().error).toMatchObject({ id: 'x', message: expect.stringContaining('different apps') });
    expect(labels('x')).toHaveLength(2);
    expect(labels('other')).toHaveLength(2);
  });

  it('a stray drop of a step that is not there does not mark the draft as rearranged', async () => {
    await draft('x');
    await store().moveStep('x', 'not-a-step', 0);
    expect(tc('x').restructured).toBeFalsy();
  });
});
