import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../../storage/db';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { bulkCandidates } from '../../../testcase/bulkReview';
import type { TestCase } from '../../../testcase/types';
import { ReviewTab } from '../ReviewTab';

const make = (id: string, expected = 'Status 200'): TestCase => ({
  id,
  sessionId: id,
  title: `Case ${id}`,
  objective: '',
  preconditions: '',
  status: 'draft',
  generatedAt: 1,
  steps: [{ id: `${id}-1`, step: 1, action: 'Send GET /x', expected, assertion: null, assertValue: '', target: '', observed: '', validation: 'inferred', included: true, edited: false }],
});
const CASES = [make('api-a'), make('api-b'), make('api-c', 'Needs review: not documented.')];

beforeEach(async () => {
  await db.testCases.clear();
  useTestCaseStore.getState().reset();
  await useTestCaseStore.getState().addImported(CASES);
});
afterEach(cleanup);

const statuses = async () => Object.fromEntries((await db.testCases.toArray()).map((t) => [t.id, t.status]));

async function runAs(user: ReturnType<typeof userEvent.setup>, step: 'submit' | 'authorize', name: string) {
  await user.click(screen.getByTestId(`bulk-tab-${step}`));
  await user.clear(screen.getByTestId('bulk-name'));
  await user.type(screen.getByTestId('bulk-name'), name);
  await user.click(screen.getByTestId('bulk-checked'));
  await user.click(screen.getByTestId('bulk-run'));
  await screen.findByTestId('bulk-result');
}

describe('bulk authorize', () => {
  it('leaves out cases with an unknown expected result', () => {
    expect(bulkCandidates(CASES, 'submit').map((c) => !!c.blocked)).toEqual([false, false, true]);
  });

  it('submits, refuses the same person, and lets another authorize', async () => {
    render(<ReviewTab />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId('bulk-open'));
    // Nothing runs until the person confirms.
    await user.type(screen.getByTestId('bulk-name'), 'Asha');
    expect((screen.getByTestId('bulk-run') as HTMLButtonElement).disabled).toBe(true);

    await runAs(user, 'submit', 'Asha');
    expect(await statuses()).toEqual({ 'api-a': 'submitted', 'api-b': 'submitted', 'api-c': 'draft' });

    await runAs(user, 'authorize', 'Asha');
    expect(screen.getByTestId('bulk-result').textContent).toContain('cannot authorize');
    expect((await statuses())['api-a']).toBe('submitted');

    await runAs(user, 'authorize', 'Ravi');
    await waitFor(async () => expect(await statuses()).toEqual({ 'api-a': 'approved', 'api-b': 'approved', 'api-c': 'draft' }));
  }, 30_000);
});
