import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { setShareTarget } from '../../../backend/shareTarget';
import { clearAllDatabases, db } from '../../../storage/db';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { generateTestCase } from '../../../testcase/generate';
import type { TestCase } from '../../../testcase/types';
import type { ActionItem, RecordingSession } from '../../../types/session';
import { ReviewTab } from '../ReviewTab';

const session = {
  id: 's1', targetId: 't', targetLabel: 'KYC', origin: 'x', entryRoute: '/', status: 'stopped', collector: 'Stopped', startedAt: 0, stoppedAt: 1, segments: [], gaps: [],
  testData: [{ name: 'apiKey', envName: 'TEST_API_KEY', kind: 'secret', secret: true, fieldLabel: 'API key', defaultValue: '' }],
} as unknown as RecordingSession;
const base = { sessionId: 's1', step: 1, durationMs: 0, result: 'ok' };
const actions = [
  { ...base, id: 'pan', kind: 'input', label: 'Type "ABCDE1234F" in "PAN" field', inputValue: 'ABCDE1234F', timestamp: 1, selector: '#pan' },
  { ...base, id: 'key', kind: 'input', label: 'Type in "API key" field', inputValue: 'TEST_DATA.apiKey', dataRef: 'apiKey', timestamp: 2, selector: '#key' },
  { ...base, id: 'go', kind: 'click', label: 'Click on "Verify"', timestamp: 3, selector: '#go' },
] as ActionItem[];

function testCase(over: Partial<TestCase> = {}): TestCase {
  const tc = generateTestCase(session, actions, []);
  return { ...tc, title: 'Verify PAN', recording: { session, actions, checkpoints: [] }, ...over };
}

async function show(tc: TestCase) {
  await db.open();
  await clearAllDatabases();
  await db.testCases.put(tc);
  useTestCaseStore.setState({ testCases: [tc], error: null });
  render(<ReviewTab />);
}
const stored = () => useTestCaseStore.getState().testCases[0]!;

beforeEach(() => setShareTarget(null, null));

describe('Test data in the test case view', () => {
  it('adds a row, fills a value, and shows secret fields as coming from the environment', async () => {
    await show(testCase());
    fireEvent.click(screen.getByTestId('ds-add'));
    const table = await screen.findByTestId('ds-table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Runs', 'Row', 'PAN', 'API key', 'Expected result', 'Delete']);
    expect(screen.getByTestId('ds-secret-1-key')).toHaveTextContent('from environment');
    expect(screen.getByTestId('ds-cell-1-pan')).toHaveAttribute('placeholder', 'ABCDE1234F');
    fireEvent.change(screen.getByTestId('ds-cell-1-pan'), { target: { value: 'BAD' } });
    fireEvent.change(screen.getByTestId('ds-name-1'), { target: { value: 'Invalid PAN' } });
    await waitFor(() => expect(stored().dataSets![0]).toMatchObject({ name: 'Invalid PAN', values: { pan: 'BAD' } }));
    expect(screen.getByLabelText('PAN for Invalid PAN')).toHaveValue('BAD');
    fireEvent.click(screen.getByTestId('ds-enabled-1'));
    await waitFor(() => expect(stored().dataSets![0]!.enabled).toBe(false));
    expect(screen.getByTestId('ds-toggle')).toHaveTextContent('Test data · 0 of 1 row runs');
  });

  it('sets a negative outcome that ends the row, and clears it again', async () => {
    await show(testCase({ dataSets: [{ id: 'r1', name: 'Invalid PAN', enabled: true, values: { pan: 'BAD' } }] }));
    expect(screen.getByTestId('ds-outcome-toggle-1')).toHaveTextContent('As recorded');
    fireEvent.click(screen.getByTestId('ds-outcome-toggle-1'));
    await waitFor(() => expect(stored().dataSets![0]!.outcome).toMatchObject({ assertion: 'text_contains', stopAfter: true }));
    fireEvent.change(await screen.findByTestId('ds-outcome-value-r1'), { target: { value: 'Invalid PAN' } });
    await waitFor(() => expect(stored().dataSets![0]!.outcome?.value).toBe('Invalid PAN'));
    fireEvent.click(screen.getByTestId('ds-outcome-stop-r1'));
    await waitFor(() => expect(stored().dataSets![0]!.outcome?.stopAfter).toBe(false));
    expect(screen.getByTestId('ds-outcome-toggle-1')).toHaveTextContent('Text contains "Invalid PAN"');
    fireEvent.click(screen.getByTestId('ds-outcome-clear-r1'));
    await waitFor(() => expect(stored().dataSets![0]!.outcome).toBeUndefined());
  });

  it('pastes rows from a spreadsheet and lists what it left out', async () => {
    await show(testCase());
    fireEvent.click(screen.getByTestId('ds-paste-open'));
    fireEvent.change(screen.getByTestId('ds-paste-text'), { target: { value: 'Row\tPAN\tCity\nValid\tAAAAA1111A\tPune\nZero\t\tGoa\n' } });
    fireEvent.click(screen.getByTestId('ds-paste-add'));
    await waitFor(() => expect(stored().dataSets).toHaveLength(2));
    expect(stored().dataSets!.map((r) => [r.name, r.values])).toEqual([['Valid', { pan: 'AAAAA1111A' }], ['Zero', {}]]);
    expect(screen.getByTestId('ds-paste-problems')).toHaveTextContent('"City" is not a typed field');
  });

  it('deletes a row', async () => {
    await show(testCase({ dataSets: [{ id: 'r1', name: 'One', enabled: true, values: {} }, { id: 'r2', name: 'Two', enabled: true, values: {} }] }));
    fireEvent.click(screen.getByLabelText('Delete One'));
    await waitFor(() => expect(stored().dataSets!.map((r) => r.id)).toEqual(['r2']));
  });

  it('is read-only while in review', async () => {
    await show(testCase({ status: 'submitted', submittedBy: 'Asha', dataSets: [{ id: 'r1', name: 'One', enabled: true, values: { pan: 'X' } }] }));
    expect(screen.queryByTestId('ds-add')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ds-delete-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('ds-cell-1-pan')).toBeDisabled();
  });

  it('shows nothing for a test case in review without rows', async () => {
    await show(testCase({ status: 'submitted', submittedBy: 'Asha' }));
    expect(screen.getByTestId('tc-steps')).toBeInTheDocument();
    expect(screen.queryByTestId('ds-section')).not.toBeInTheDocument();
  });
});
