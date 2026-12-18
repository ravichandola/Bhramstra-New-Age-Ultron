import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget } from '../../../backend/shareTarget';
import { useFeedbackStore } from '../../../shared/confirm';
import { clearAllDatabases, db } from '../../../storage/db';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { generateTestCase } from '../../../testcase/generate';
import type { TestCase } from '../../../testcase/types';
import type { ActionItem, RecordingSession } from '../../../types/session';
import { ReviewTab } from '../ReviewTab';

const session = { id: 's1', targetId: 't', targetLabel: 'Shop', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [] } as unknown as RecordingSession;
const action = (n: number) => ({ id: `a${n}`, sessionId: 's1', step: n, kind: 'click', label: `button "Go ${n}"`, timestamp: n, selector: `#b${n}`, durationMs: 0, result: 'ok' }) as ActionItem;

async function show(tc: TestCase) {
  await db.open();
  await clearAllDatabases();
  await db.testCases.put(tc);
  useTestCaseStore.setState({ testCases: [tc], error: null });
  render(<ReviewTab />);
  if (screen.getByTestId('tc-steps-toggle').getAttribute('aria-expanded') === 'false') fireEvent.click(screen.getByTestId('tc-steps-toggle'));
}
const titles = () => screen.getAllByTestId(/^tc-step-\d+$/).map((li) => li.textContent?.match(/Go \d/)?.[0]);

describe('arranging steps in review', () => {
  beforeEach(() => setShareTarget(null, null));

  it('moves a step with accessible buttons, copies it and deletes it after a confirmation', async () => {
    await show(generateTestCase(session, [action(1), action(2), action(3)], []));
    expect(titles()).toEqual(['Go 1', 'Go 2', 'Go 3']);
    fireEvent.click(screen.getByTestId('tc-toggle-2'));
    expect(screen.getByTestId('tc-move-up-2')).toHaveAccessibleName('Move step 2 up');
    fireEvent.click(screen.getByTestId('tc-move-up-2'));
    await waitFor(() => expect(titles()).toEqual(['Go 2', 'Go 1', 'Go 3']));
    expect(screen.getByTestId('tc-move-up-1')).toBeDisabled();

    fireEvent.click(screen.getByTestId('tc-duplicate-1'));
    await waitFor(() => expect(titles()).toEqual(['Go 2', 'Go 2', 'Go 1', 'Go 3']));

    fireEvent.click(screen.getByTestId('tc-delete-1'));
    await waitFor(() => expect(useFeedbackStore.getState().request).toBeTruthy());
    act(() => useFeedbackStore.getState().request!.resolve(true));
    await waitFor(() => expect(titles()).toEqual(['Go 2', 'Go 1', 'Go 3']));
    expect((await db.testCases.get('s1'))?.steps.map((s) => s.actionId)).toEqual(['a2', 'a1', 'a3']);
  });

  it('reorders by dragging a step onto another', async () => {
    await show(generateTestCase(session, [action(1), action(2), action(3)], []));
    const data = new Map<string, string>();
    const dataTransfer = {
      get types() { return [...data.keys()]; },
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? '',
      effectAllowed: 'all',
    };
    fireEvent.dragStart(screen.getByTestId('tc-drag-3'), { dataTransfer });
    fireEvent.dragOver(screen.getByTestId('tc-step-1'), { dataTransfer });
    fireEvent.drop(screen.getByTestId('tc-step-1'), { dataTransfer });
    await waitFor(() => expect(titles()).toEqual(['Go 3', 'Go 1', 'Go 2']));
  });

  it('offers no arranging on a locked test case', async () => {
    await show({ ...generateTestCase(session, [action(1), action(2)], []), status: 'submitted', submittedBy: 'Sam' });
    fireEvent.click(screen.getByTestId('tc-toggle-1'));
    expect(screen.queryByTestId('tc-move-up-1')).toBeNull();
    expect(screen.queryByTestId('tc-drag-1')).toBeNull();
  });
});

describe('table steps in review', () => {
  beforeEach(() => setShareTarget(null, null));
  const tableStep = (tc: TestCase): TestCase => ({
    ...tc,
    steps: tc.steps.map((s, i) => (i === 0
      ? {
          ...s,
          assertion: 'table' as const,
          assertValue: 'Row count is 2',
          target: '#invoices',
          table: { version: 1 as const, source: 'native' as const, scope: 'all' as const, columns: [{ name: 'Invoice' }, { name: 'Status' }], check: { type: 'rowCount' as const, cmp: 'eq' as const, value: 2 } },
        }
      : s)),
  });
  const open = async () => {
    await show(tableStep(generateTestCase(session, [action(1), action(2)], [])));
    fireEvent.click(screen.getByTestId('tc-toggle-1'));
    const more = screen.queryByRole('button', { name: 'More' });
    if (more) fireEvent.click(more);
  };

  it('edits a table step with the table form and keeps the summary in step', async () => {
    await open();
    expect(screen.queryByTestId('tc-value-1')).toBeNull();
    fireEvent.change(await screen.findByTestId('tc-table-1-count'), { target: { value: '5' } });
    await waitFor(async () => {
      const step = (await db.testCases.get('s1'))!.steps[0]!;
      expect(step.table?.check).toMatchObject({ type: 'rowCount', value: 5 });
      expect(step.assertValue).toBe('Row count is 5');
    });
  });

  it('drops the table when the check kind changes', async () => {
    await open();
    fireEvent.click(screen.getByTestId('tc-check-1'));
    fireEvent.click(await screen.findByTestId('tc-check-1-option-visible'));
    await waitFor(async () => {
      const step = (await db.testCases.get('s1'))!.steps[0]!;
      expect(step.assertion).toBe('visible');
      expect(step.table).toBeUndefined();
    });
    expect(screen.queryByTestId('tc-table-1-form')).toBeNull();
  });
});
