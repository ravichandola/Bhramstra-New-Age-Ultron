import { beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget, type ShareTarget } from '../../backend/shareTarget';
import type { WireTestCase } from '../../backend/redactForUpload';
import { clearAllDatabases, db } from '../../storage/db';
import { generateTestCase } from '../../testcase/generate';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { useTestCaseStore } from '../useTestCaseStore';

const session = { id: 's1', targetId: 't', targetLabel: 'KYC', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;
const pan = { id: 'a', sessionId: 's1', step: 1, kind: 'input', label: 'Type "ABCDE1234F" in "PAN" field', inputValue: 'ABCDE1234F', timestamp: 1, selector: '#pan', durationMs: 0, result: 'Typed' } as ActionItem;
const ASHA: ShareTarget = {
  workspaceId: 'w1', workspaceName: 'Acme QA', userId: 'u-asha', userName: 'Asha Rao', role: 'tester',
  allowSelfApproval: false, approvalsRequired: 1, attachRecording: true,
};
const queued: Array<{ op: string; payload: unknown }> = [];

async function start(tc: TestCase) {
  await db.open();
  await clearAllDatabases();
  await db.testCases.put(tc);
  useTestCaseStore.setState({ testCases: [tc], error: null });
}
const draft = (over: Partial<TestCase> = {}): TestCase => ({ ...generateTestCase(session, [pan], []), ...over });
const current = () => useTestCaseStore.getState().testCases[0]!;

beforeEach(() => {
  setShareTarget(null, null);
  queued.length = 0;
});

describe('data rows in the test case store', () => {
  it('adds, edits, reorders and removes rows of a draft, and saves them', async () => {
    await start(draft());
    const s = useTestCaseStore.getState();
    await s.addDataRows('s1');
    await s.addDataRows('s1', [{ name: 'Invalid PAN', values: { a: 'BAD' } }]);
    const [first, second] = current().dataSets!;
    expect(first).toMatchObject({ name: '', enabled: true, values: {} });
    expect(second).toMatchObject({ name: 'Invalid PAN', enabled: true, values: { a: 'BAD' } });
    expect(first!.id).toMatch(/^row-[A-Za-z0-9-]+$/);

    await s.updateDataRow('s1', second!.id, { outcome: { stepId: current().steps[0]!.id, assertion: 'text_contains', value: 'Invalid PAN', stopAfter: true } });
    await s.updateDataRow('s1', first!.id, { enabled: false, values: { a: 'ZZZZZ9999Z' } });
    await s.moveDataRow('s1', second!.id, -1);
    expect(current().dataSets!.map((r) => r.name)).toEqual(['Invalid PAN', '']);
    expect(current().dataSets![1]).toMatchObject({ enabled: false, values: { a: 'ZZZZZ9999Z' } });

    await s.updateDataRow('s1', second!.id, { outcome: undefined });
    expect(current().dataSets![0]).not.toHaveProperty('outcome');
    await s.removeDataRow('s1', first!.id);
    expect(current().dataSets!.map((r) => r.id)).toEqual([second!.id]);
    expect((await db.testCases.get('s1'))?.dataSets).toEqual(current().dataSets);
  });

  it('refuses edits once the test case is submitted or authorized, like the steps', async () => {
    await start(draft({ status: 'approved', dataSets: [] }));
    await useTestCaseStore.getState().addDataRows('s1');
    expect(current().dataSets).toEqual([]);
    expect(useTestCaseStore.getState().error).toEqual({ id: 's1', message: 'This test case is locked. Reopen it to edit.' });
  });

  it('refuses a teammate draft in a workspace', async () => {
    setShareTarget(ASHA, async () => {});
    await start(draft({ workspaceId: 'w1', authorId: 'u-kiran', submittedBy: 'Kiran Shah' }));
    await useTestCaseStore.getState().addDataRows('s1');
    expect(current().dataSets).toBeUndefined();
    expect(useTestCaseStore.getState().error?.message).toContain('Only Kiran Shah can change this test case.');
  });

  it('keeps at most 200 rows', async () => {
    await start(draft());
    await useTestCaseStore.getState().addDataRows('s1', Array.from({ length: 201 }, () => ({ name: '', values: {} })));
    expect(current().dataSets).toBeUndefined();
    expect(useTestCaseStore.getState().error?.message).toContain('at most 200');
  });

  it('sends the rows, redacted, with a test case submitted to the workspace', async () => {
    setShareTarget(ASHA, async (entry) => {
      queued.push(entry as { op: string; payload: unknown });
    });
    const tc = draft({ title: 'KYC', authorChecked: true, steps: generateTestCase(session, [pan], []).steps.map((st) => ({ ...st, expected: 'Accepted', edited: true })) });
    await start(tc);
    await useTestCaseStore.getState().addDataRows('s1', [{ name: 'Mail', values: { a: 'neha@acme.in' } }]);
    expect(await useTestCaseStore.getState().submit('s1', '', { session, actions: [pan], checkpoints: [] })).toBe(true);
    const submit = queued.find((e) => e.op === 'submit')!.payload as { testCase: WireTestCase };
    expect(submit.testCase.data_sets).toHaveLength(1);
    expect(submit.testCase.data_sets[0]!.name).toBe('Mail');
    expect(submit.testCase.data_sets[0]!.values.a).toBeUndefined();
    expect(submit.testCase.data_sets[0]!.redacted).toEqual(['a']);
    expect(JSON.stringify(submit.testCase.data_sets)).not.toContain('neha@acme.in');
    // The local copy keeps the real value.
    expect(current().dataSets![0]!.values.a).toBe('neha@acme.in');
  });
});
