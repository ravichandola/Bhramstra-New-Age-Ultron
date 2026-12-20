import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget, type ShareTarget } from '../../../backend/shareTarget';
import { useFeedbackStore } from '../../../shared/confirm';
import { clearAllDatabases, db } from '../../../storage/db';
import { useSessionStore } from '../../../store/useSessionStore';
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

/** A test case long enough that the top of the card is scrolled out of sight by the decision buttons. */
function longCase(over: Partial<TestCase> = {}): TestCase {
  const tc = generateTestCase(session, [action], []);
  const first = { ...tc.steps[0]!, expected: 'It works' };
  const steps = Array.from({ length: 14 }, (_, i) => ({ ...first, id: `step-${i}`, step: i + 1 }));
  return { ...tc, title: 'Checkout', steps, ...over };
}

async function show(cases: TestCase[], target: ShareTarget | null) {
  await db.open();
  await clearAllDatabases();
  setShareTarget(target, async () => {});
  useSyncStore.setState({ workspaceId: target?.workspaceId ?? null, target, phase: 'idle', pending: 0, problem: null });
  await db.testCases.bulkPut(cases);
  useTestCaseStore.setState({ testCases: cases, error: null });
  render(<ReviewTab />);
}

/** The one alert must sit next to the buttons (inside the decision region), not at the top of the card. */
async function expectAlertBesideButton(buttonTestId: string, text: RegExp) {
  const alert = await screen.findByTestId('tc-error');
  expect(alert).toHaveTextContent(text);
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  const region = screen.getByTestId(buttonTestId).closest('[aria-label="Submit for authorization"], [aria-label="Authorization"]') as HTMLElement;
  expect(within(region).getByTestId('tc-error')).toBe(alert);
  return alert;
}

beforeEach(() => {
  setShareTarget(null, null);
  useFeedbackStore.setState({ request: null, toasts: [] });
});

describe('a refused decision on a long test case', () => {
  it('Submit without a name shows the message by the button and focuses the name', async () => {
    await show([longCase({ status: 'draft' })], null);
    fireEvent.click(screen.getByTestId('tc-submit'));
    await expectAlertBesideButton('tc-submit', /Enter your name/);
    await waitFor(() => expect(screen.getByTestId('tc-author')).toHaveFocus());
  });

  it('Submit without the compared box shows the message by the button and focuses the box', async () => {
    await show([longCase({ status: 'draft' })], null);
    fireEvent.change(screen.getByTestId('tc-author'), { target: { value: 'Asha' } });
    fireEvent.click(screen.getByTestId('tc-submit'));
    await expectAlertBesideButton('tc-submit', /Confirm you checked/);
    await waitFor(() => expect(screen.getByTestId('tc-author-checked')).toHaveFocus());
  });

  it('Reject without a comment shows the message by the buttons and focuses the comment', async () => {
    await show([longCase({ status: 'submitted', workspaceId: 'w1', authorId: 'u-asha', submittedBy: 'Asha Rao', approvals: [], approvalsNeeded: 1 })], KIRAN);
    fireEvent.click(screen.getByTestId('tc-reject'));
    await expectAlertBesideButton('tc-reject', /Say what needs fixing/);
    await waitFor(() => expect(screen.getByTestId('tc-comment')).toHaveFocus());
  });

  it('Send back without a comment focuses the comment', async () => {
    await show([longCase({ status: 'submitted', workspaceId: 'w1', authorId: 'u-asha', submittedBy: 'Asha Rao', approvals: [], approvalsNeeded: 1 })], KIRAN);
    fireEvent.click(screen.getByTestId('tc-send-back'));
    await expectAlertBesideButton('tc-send-back', /Say what needs fixing/);
    await waitFor(() => expect(screen.getByTestId('tc-comment')).toHaveFocus());
  });

  it('Authorize without the compared box focuses the box', async () => {
    await show([longCase({ status: 'submitted', workspaceId: 'w1', authorId: 'u-asha', submittedBy: 'Asha Rao', approvals: [], approvalsNeeded: 1 })], KIRAN);
    fireEvent.click(screen.getByTestId('tc-approve'));
    await expectAlertBesideButton('tc-approve', /Confirm you checked/);
    await waitFor(() => expect(screen.getByTestId('tc-reviewer-checked')).toHaveFocus());
  });

  it('a local review with no tester name focuses the name field', async () => {
    await show([longCase({ status: 'submitted', submittedBy: 'Asha Rao' })], null);
    fireEvent.click(screen.getByTestId('tc-approve'));
    await expectAlertBesideButton('tc-approve', /Enter the authorized tester name/);
    await waitFor(() => expect(screen.getByTestId('tc-reviewer')).toHaveFocus());
  });
});

describe('Rebuild this test case', () => {
  it('says plainly that edits are replaced and cannot be recovered', async () => {
    useSessionStore.setState({ session, actions: [action], checkpoints: [] });
    await show([longCase({ status: 'draft' })], null);
    fireEvent.click(await screen.findByTestId('tc-regenerate'));
    await waitFor(() => expect(useFeedbackStore.getState().request?.title).toBe('Rebuild this test case?'));
    expect(useFeedbackStore.getState().request?.note).toMatch(/replaced and cannot be recovered/);
  });
});
