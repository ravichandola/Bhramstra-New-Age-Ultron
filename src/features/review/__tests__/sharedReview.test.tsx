import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget, type ShareTarget } from '../../../backend/shareTarget';
import { clearAllDatabases, db } from '../../../storage/db';
import { useSyncStore } from '../../../store/useSyncStore';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { generateTestCase } from '../../../testcase/generate';
import type { TestCase } from '../../../testcase/types';
import type { ActionItem, RecordingSession } from '../../../types/session';
import { ReviewTab } from '../ReviewTab';

const session = { id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as unknown as RecordingSession;
const action = { id: 'a', sessionId: 's1', step: 1, kind: 'click', label: 'button "Go"', timestamp: 1, selector: 'b', durationMs: 0, result: 'ok' } as ActionItem;

const KIRAN: ShareTarget = {
  workspaceId: 'w1', workspaceName: 'Acme QA', userId: 'u-kiran', userName: 'Kiran Shah', role: 'reviewer',
  allowSelfApproval: false, approvalsRequired: 1, attachRecording: true,
};
const queued: unknown[] = [];

function shared(over: Partial<TestCase> = {}): TestCase {
  const tc = generateTestCase(session, [action], []);
  return {
    ...tc, title: 'Checkout', status: 'submitted', workspaceId: 'w1', authorId: 'u-asha', submittedBy: 'Asha Rao', round: 1,
    steps: tc.steps.map((s) => ({ ...s, expected: 'It works' })), approvals: [], approvalsNeeded: 1, ...over,
  };
}

async function show(cases: TestCase[], target: ShareTarget | null = KIRAN) {
  await db.open();
  await clearAllDatabases();
  queued.length = 0;
  setShareTarget(target, async (entry) => {
    queued.push(entry);
  });
  useSyncStore.setState({ workspaceId: target?.workspaceId ?? null, target, phase: 'idle', pending: 0, problem: null });
  await db.testCases.bulkPut(cases);
  useTestCaseStore.setState({ testCases: cases, error: null });
  render(<ReviewTab />);
}

beforeEach(() => {
  setShareTarget(null, null);
});

describe('Review with a workspace', () => {
  it('starts a long case with its steps folded so the authorization stays reachable', async () => {
    const first = shared().steps[0]!;
    const steps = Array.from({ length: 50 }, (_, i) => ({ ...first, id: `step-${i}`, step: i + 1 }));
    await show([shared({ steps })]);
    expect(screen.getByTestId('tc-steps-toggle')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('tc-steps')).not.toBeVisible();
    expect(screen.getByTestId('tc-approve')).toBeVisible();
    fireEvent.click(screen.getByTestId('tc-steps-toggle'));
    expect(screen.getByTestId('tc-steps')).toBeVisible();
    expect(screen.getAllByTestId(/tc-step-/)).toHaveLength(50);
  });

  it('shows the real author and lets a reviewer authorize, send back or reject without typing a name', async () => {
    await show([shared()]);
    expect(screen.getByText(/Submitted by/)).toHaveTextContent('Submitted by Asha Rao to Acme QA.');
    expect(screen.queryByTestId('tc-reviewer')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tc-send-back'));
    expect(await screen.findByTestId('tc-error')).toHaveTextContent('Say what needs fixing');
    fireEvent.change(screen.getByTestId('tc-comment'), { target: { value: 'Step 1 is wrong' } });
    fireEvent.click(screen.getByTestId('tc-send-back'));
    await waitFor(() => expect(queued).toEqual([{ table: 'test_cases', key: 's1', workspaceId: 'w1', op: 'review', payload: { decision: 'sent_back', comment: 'Step 1 is wrong' } }]));
    expect(await screen.findByTestId('tc-pending')).toHaveTextContent('Sending your decision');
  });

  it('tells a tester that only reviewers decide', async () => {
    await show([shared()], { ...KIRAN, role: 'tester' });
    expect(screen.getByTestId('tc-waiting')).toHaveTextContent('Only reviewers, admins and the owner can authorize');
    expect(screen.queryByTestId('tc-approve')).not.toBeInTheDocument();
  });

  it('tells the author someone else must authorize, and offers to withdraw', async () => {
    await show([shared({ authorId: 'u-kiran', submittedBy: 'Kiran Shah' })]);
    expect(screen.getByTestId('tc-waiting')).toHaveTextContent('You submitted it, so someone else must authorize it.');
    fireEvent.click(screen.getByTestId('tc-withdraw'));
    await waitFor(() => expect(queued).toEqual([expect.objectContaining({ op: 'withdraw', key: 's1' })]));
  });

  it('shows approval progress when two are needed', async () => {
    await show([shared({ approvalsNeeded: 2, approvals: [{ userId: 'u-meera', name: 'Meera Iyer', at: 1 }] })]);
    expect(screen.getByTestId('tc-approvals')).toHaveTextContent('1 of 2 approvals (Meera Iyer).');
  });

  it('submits a local draft under the signed-in account', async () => {
    await show([{ ...shared(), status: 'draft', workspaceId: undefined, authorId: undefined, submittedBy: undefined, authorChecked: true }]);
    expect(screen.getByTestId('tc-share-note')).toHaveTextContent('Shared with Acme QA as Kiran Shah.');
    expect(screen.queryByTestId('tc-author')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tc-submit'));
    await waitFor(() => expect(queued).toHaveLength(1));
    expect(queued[0]).toMatchObject({ op: 'submit', key: 's1', payload: { testCase: { id: 's1', title: 'Checkout' } } });
    expect(useTestCaseStore.getState().testCases[0]).toMatchObject({ status: 'submitted', submittedBy: 'Kiran Shah', workspaceId: 'w1', authorId: 'u-kiran' });
  });

  it('shows a sent-back draft read-only to everyone but its author', async () => {
    await show([shared({ status: 'draft', reviewer: 'Kiran Shah', reviewComment: 'Fix step 1' })]);
    expect(screen.getByTestId('tc-shared-draft')).toHaveTextContent('Sent back to Asha Rao to fix. Only they can change it.');
    expect(screen.getByTestId('tc-title')).toBeDisabled();
  });

  it('hides test cases of another workspace and says when changes wait offline', async () => {
    await show([shared({ title: 'Here' }), shared({ id: 'other', sessionId: 'other', title: 'Elsewhere', workspaceId: 'w2' })]);
    expect(screen.getAllByTestId('tc-card')).toHaveLength(1);
    useSyncStore.setState({ phase: 'offline', pending: 2 });
    expect(await screen.findByTestId('sync-status')).toHaveTextContent('You are offline. 2 changes wait to be sent to the workspace.');
  });

  it('without an account works as before: a typed name', async () => {
    await show([{ ...shared(), status: 'draft', workspaceId: undefined, authorId: undefined }], null);
    expect(screen.getByTestId('tc-author')).toBeInTheDocument();
    expect(screen.queryByTestId('sync-status')).not.toBeInTheDocument();
  });
});
