import { describe, expect, it } from 'vitest';
import type { TestCase } from '../../testcase/types';
import type { ActionItem, RecordingSession } from '../../types/session';
import { redactTestCaseForUpload } from '../redactForUpload';
import { dataSetsOf, mergeRemoteTestCase } from '../testCaseSync';

const session = { id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as RecordingSession;
const email: ActionItem = {
  id: 'a1', sessionId: 's1', step: 1, kind: 'input', label: 'Type "asha@acme.in" in "Email" field', inputValue: 'asha@acme.in',
  timestamp: 1, selector: '#email', durationMs: 0, result: 'Typed',
};
const tc: TestCase = {
  id: 's1', sessionId: 's1', title: 'Sign up', objective: '', preconditions: '', steps: [], status: 'draft', generatedAt: 1,
  recording: { session, actions: [email], checkpoints: [] },
  dataSets: [
    {
      id: 'r1', name: 'Card 4111 1111 1111 1111', enabled: true,
      values: { a1: 'asha@acme.in', a2: 'Pune' },
      outcome: { stepId: 's2', assertion: 'text_contains', value: 'Sent to ravi@acme.in', stopAfter: true },
    },
  ],
};

describe('data sets in workspace sync', () => {
  it('uploads data rows with the same redaction as the step text', () => {
    const wire = redactTestCaseForUpload(tc);
    expect(wire.data_sets).toHaveLength(1);
    const [row] = wire.data_sets;
    expect(row!.values.a2).toBe('Pune');
    // The cell repeats the recorded value, so it is left out and the run takes it from that variable.
    expect(row!.values.a1).toBeUndefined();
    expect(JSON.stringify(wire.data_sets)).not.toContain('asha@acme.in');
    expect(row!.name).not.toContain('4111 1111 1111 1111');
    expect(row!.outcome).toMatchObject({ stepId: 's2', assertion: 'text_contains', stopAfter: true });
    expect(row!.outcome!.value).not.toContain('ravi@acme.in');
    expect(tc.dataSets![0]!.values.a1).toBe('asha@acme.in');
  });

  it('uploads an empty list for a test case without rows', () => {
    expect(redactTestCaseForUpload({ ...tc, dataSets: undefined }).data_sets).toEqual([]);
  });

  it('reads the rows back from the server, dropping anything that is not a row', () => {
    const rows = dataSetsOf({
      data_sets: [
        { id: 'r1', name: 'Zero income', enabled: false, values: { a1: '0', bad: 5 }, outcome: { stepId: 's3', assertion: 'visible', value: '', stopAfter: true } },
        { id: 'r2', values: null, outcome: { stepId: 's3', assertion: 'run_code' } },
        { name: 'no id' },
        'junk',
      ],
    });
    expect(rows).toEqual([
      { id: 'r1', name: 'Zero income', enabled: false, values: { a1: '0' }, outcome: { stepId: 's3', assertion: 'visible', value: '', stopAfter: true } },
      { id: 'r2', name: '', enabled: true, values: {} },
    ]);
    expect(dataSetsOf({})).toEqual([]);
  });

  it('takes the rows from the server, except on the computer that submitted this round', () => {
    const row = {
      id: 's1', workspace_id: 'w', title: 'Sign up', steps: [{ id: 's1' }], status: 'approved', round: 1, author_id: 'u1',
      data_sets: [{ id: 'r9', name: 'From the team', enabled: true, values: {} }],
    };
    expect(mergeRemoteTestCase(undefined, row).dataSets).toEqual([{ id: 'r9', name: 'From the team', enabled: true, values: {} }]);
    const mine = { ...tc, steps: [{ id: 's1' }] as TestCase['steps'], authorId: 'u1', round: 1 };
    expect(mergeRemoteTestCase(mine, row).dataSets).toBe(tc.dataSets);
  });
});
