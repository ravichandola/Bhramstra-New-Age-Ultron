import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget } from '../../../backend/shareTarget';
import { clearAllDatabases, db } from '../../../storage/db';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { generateTestCase } from '../../../testcase/generate';
import type { ActionItem, RecordingSession } from '../../../types/session';
import { ReviewTab } from '../ReviewTab';

const session = { id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as unknown as RecordingSession;
const action = (n: number, extra: Partial<ActionItem> = {}) => ({ id: `a${n}`, sessionId: 's1', step: n, kind: 'click', label: `button "Go ${n}"`, timestamp: n, selector: `#b${n}`, durationMs: 0, result: 'ok', ...extra }) as ActionItem;
const unsure = { inferred: { confidence: 'unsure' as const, signals: [] } };

async function show(actions: ActionItem[]) {
  const tc = generateTestCase(session, actions, []);
  await db.open();
  await clearAllDatabases();
  await db.testCases.put(tc);
  useTestCaseStore.setState({ testCases: [tc], error: null });
  render(<ReviewTab />);
  if (screen.getByTestId('tc-steps-toggle').getAttribute('aria-expanded') === 'false') fireEvent.click(screen.getByTestId('tc-steps-toggle'));
}
const saved = async () => (await db.testCases.get('s1'))!.steps;

describe('unsure clicks in review', () => {
  beforeEach(() => setShareTarget(null, null));

  it('shows no bar when every click is sure', async () => {
    await show([action(1), action(2, { inferred: { confidence: 'likely', signals: ['row'] } })]);
    expect(screen.queryByTestId('tc-unsure-bar')).toBeNull();
    expect(screen.queryByTestId('tc-unsure-1')).toBeNull();
  });

  it('badges an unsure step, and Keep clears both flags', async () => {
    await show([action(1), action(2, unsure)]);
    expect(screen.getByTestId('tc-unsure-2')).toHaveTextContent('Unsure click');
    fireEvent.click(screen.getByTestId('tc-keep-2'));
    await waitFor(() => expect(screen.queryByTestId('tc-unsure-2')).toBeNull());
    const step = (await saved())[1]!;
    expect(step.unsureClick).toBeUndefined();
    expect(step.optional).toBeFalsy();
    expect(step.included).toBe(true);
    expect(step.edited).toBe(false);
  });

  it('leaves out all unsure clicks and brings them back', async () => {
    await show([action(1), action(2, unsure), action(3, unsure)]);
    expect(screen.getByTestId('tc-unsure-bar')).toHaveTextContent('2 clicks');
    fireEvent.click(screen.getByTestId('tc-unsure-leave-out'));
    await waitFor(async () => expect((await saved()).map((s) => s.included)).toEqual([true, false, false]));
    expect(screen.queryByTestId('tc-unsure-leave-out')).toBeNull();
    fireEvent.click(screen.getByTestId('tc-unsure-bring-back'));
    await waitFor(async () => expect((await saved()).map((s) => s.included)).toEqual([true, true, true]));
    expect((await saved())[1]).toMatchObject({ unsureClick: true, optional: true });
  });
});
