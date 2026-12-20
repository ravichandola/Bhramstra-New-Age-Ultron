import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { shopJourney } from '../../../blocks/__tests__/fixtures';
import { clearAllDatabases, db } from '../../../storage/db';
import { useBlockStore } from '../../../store/useBlockStore';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import type { TestCase } from '../../../testcase/types';
import { ReviewTab } from '../ReviewTab';

const draft = (id: string, over: Partial<TestCase> = {}): TestCase => ({
  ...shopJourney(id).testCase, id, title: `${id} journey`, status: 'draft', reviewer: undefined, decidedAt: undefined, generatedAt: id === 'a' ? 2 : 1, ...over,
});

async function setup(cases: TestCase[]) {
  await db.open();
  await clearAllDatabases();
  await db.testCases.bulkPut(cases);
  useTestCaseStore.setState({ testCases: cases, error: null });
  useBlockStore.getState().reset();
}

const tcOf = (id: string) => useTestCaseStore.getState().testCases.find((t) => t.id === id)!;

describe('blocks in the review step list', () => {
  beforeEach(async () => {
    await setup([draft('a'), draft('b')]);
  });

  it('saves ticked steps as a block, shown as one row that opens read-only', async () => {
    render(<ReviewTab />);
    const card = screen.getAllByTestId('tc-card')[0]!;
    fireEvent.click(within(card).getByTestId('tc-save-block-open'));
    for (const n of [1, 2, 3, 4, 5]) fireEvent.click(within(card).getByTestId(`tc-pick-step-${n}`));
    expect(within(card).getByTestId('tc-block-save')).toBeDisabled();
    fireEvent.change(within(card).getByTestId('tc-block-name'), { target: { value: 'Sign in' } });
    fireEvent.click(within(card).getByTestId('tc-block-save'));

    const row = await within(card).findByTestId('tc-block-step-1');
    expect(row).toHaveTextContent('Sign in · 5 steps');
    // The form closes once the block is also shared, a moment after the test case shows it.
    await waitFor(() => expect(within(card).queryByTestId('tc-save-block')).not.toBeInTheDocument());
    const toggle = within(card).getByTestId('tc-block-toggle-1');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const steps = within(card).getByTestId('tc-block-steps-1');
    expect(steps).toBeVisible();
    expect(within(steps).getAllByRole('listitem')).toHaveLength(5);
    // Read-only: no fields to type in.
    expect(within(steps).queryByRole('textbox')).not.toBeInTheDocument();
    expect(tcOf('a').steps[0]!.blockId).toBe(useBlockStore.getState().blocks[0]!.id);
  });

  it('shows why steps with a gap cannot be a block', async () => {
    render(<ReviewTab />);
    const card = screen.getAllByTestId('tc-card')[0]!;
    fireEvent.click(within(card).getByTestId('tc-save-block-open'));
    fireEvent.click(within(card).getByTestId('tc-pick-step-1'));
    fireEvent.click(within(card).getByTestId('tc-pick-step-3'));
    fireEvent.change(within(card).getByTestId('tc-block-name'), { target: { value: 'X' } });
    fireEvent.click(within(card).getByTestId('tc-block-save'));
    expect(await within(card).findByTestId('tc-error')).toHaveTextContent('Select steps that follow each other, with no gap.');
  });

  it('offers to clear the data row values the picked steps carry, and saves the block when they agree', async () => {
    const withRows = draft('a', {
      dataSets: [
        { id: 'r1', name: 'Other email', enabled: true, values: { 'a-email': 'x@y.co', 'a-cart': 'two' } },
        { id: 'r2', name: 'Untouched', enabled: true, values: { 'a-cart': 'three' } },
      ],
    });
    await setup([withRows]);
    render(<ReviewTab />);
    const card = screen.getAllByTestId('tc-card')[0]!;
    fireEvent.click(within(card).getByTestId('tc-save-block-open'));
    expect(within(card).queryByTestId('tc-block-rows-notice')).not.toBeInTheDocument();
    fireEvent.click(within(card).getByTestId('tc-pick-step-1'));
    const notice = within(card).getByTestId('tc-block-rows-notice');
    expect(notice).toHaveTextContent('Other email');
    expect(notice).not.toHaveTextContent('Untouched');
    fireEvent.change(within(card).getByTestId('tc-block-name'), { target: { value: 'Email' } });
    expect(within(card).getByTestId('tc-block-save')).toHaveTextContent('Clear row values and save as block (1)');
    fireEvent.click(within(card).getByTestId('tc-block-save'));

    await within(card).findByTestId('tc-block-step-1');
    await waitFor(() => expect(tcOf('a').dataSets![0]!.values).toEqual({ 'a-cart': 'two' }));
    expect(tcOf('a').dataSets![1]!.values).toEqual({ 'a-cart': 'three' });
  });

  it('inserts a block at a chosen place, and removes it again', async () => {
    const a = tcOf('a');
    await useBlockStore.getState().saveAsBlock('a', a.steps.slice(0, 2).map((s) => s.id), 'Credentials');
    render(<ReviewTab />);
    const card = screen.getAllByTestId('tc-card').find((c) => within(c).queryByDisplayValue('b journey'))
      ?? screen.getAllByTestId('tc-card')[1]!;
    if (!within(card).queryByTestId('tc-insert-block-open')) fireEvent.click(within(card).getByTestId('tc-card-toggle'));
    fireEvent.click(within(card).getByTestId('tc-insert-block-open'));
    fireEvent.click(within(card).getByTestId('tc-insert-at'));
    fireEvent.click(within(card).getByTestId('tc-insert-at-option-0'));
    fireEvent.click(within(card).getByTestId('tc-insert-confirm'));
    await waitFor(() => expect(tcOf('b').steps[0]!.blockId).toBeTruthy());
    expect(await within(card).findByTestId('tc-block-step-1')).toHaveTextContent('Credentials · 2 steps');
    fireEvent.click(within(card).getByTestId('tc-block-remove-1'));
    await waitFor(() => expect(tcOf('b').steps.some((s) => s.blockId)).toBe(false));
  });

  it('opens block steps for the reviewer, read-only', async () => {
    const a = tcOf('a');
    await useBlockStore.getState().saveAsBlock('a', a.steps.slice(0, 2).map((s) => s.id), 'Credentials');
    const blocks = useBlockStore.getState().blocks;
    await setup([{ ...tcOf('a'), status: 'submitted', submittedBy: 'Asha' }]);
    await db.blocks.bulkPut(blocks);
    await useBlockStore.getState().load();
    render(<ReviewTab />);
    expect(screen.getByTestId('tc-block-toggle-1')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('tc-block-steps-1')).toBeVisible();
    expect(screen.queryByTestId('tc-block-remove-1')).not.toBeInTheDocument();
  });

  it('flags a block step whose block is missing', async () => {
    const b = draft('b');
    await setup([{ ...b, steps: [{ ...b.steps[0]!, id: 'gone', actionId: undefined, blockId: 'deleted-block', action: 'Run block "Old"' }, ...b.steps.slice(1)] }]);
    render(<ReviewTab />);
    expect(screen.getByTestId('tc-block-missing-1')).toHaveTextContent('Run block "Old": this block was deleted');
  });
});
