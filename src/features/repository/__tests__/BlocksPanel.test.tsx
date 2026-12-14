import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { shopJourney } from '../../../blocks/__tests__/fixtures';
import { insertBlockStep } from '../../../blocks/model';
import { useFeedbackStore } from '../../../shared/confirm';
import { clearAllDatabases, db } from '../../../storage/db';
import { useBlockStore } from '../../../store/useBlockStore';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import type { TestCase } from '../../../testcase/types';
import { TestRepositoryTab } from '../TestRepositoryTab';

const draft = (id: string): TestCase => ({ ...shopJourney(id).testCase, id, title: `${id} journey`, status: 'draft', reviewer: undefined, decidedAt: undefined });

let blockId = '';

async function setup(usedBy: string[]) {
  await db.open();
  await clearAllDatabases();
  const source = draft('src');
  useTestCaseStore.setState({ testCases: [source], error: null });
  await db.testCases.put(source);
  useBlockStore.getState().reset();
  blockId = (await useBlockStore.getState().saveAsBlock('src', source.steps.slice(0, 5).map((s) => s.id), 'Sign in'))!;
  const block = useBlockStore.getState().blocks[0]!;
  // Only the listed test cases use the block.
  useTestCaseStore.setState({ testCases: usedBy.map((id) => insertBlockStep(draft(id), block, 0)), error: null });
}

const openBlocks = async () => {
  render(<TestRepositoryTab />);
  fireEvent.click(screen.getByTestId('repo-tab-blocks'));
  return screen.findByTestId(`block-${blockId}`);
};

const answer = async (yes: boolean) => {
  await waitFor(() => expect(useFeedbackStore.getState().request).not.toBeNull());
  const request = useFeedbackStore.getState().request!;
  useFeedbackStore.setState({ request: null });
  request.resolve(yes);
  return request;
};

describe('Blocks view', () => {
  beforeEach(() => {
    useFeedbackStore.setState({ request: null, toasts: [] });
  });

  it('lists blocks with who uses them and refuses to delete a used one', async () => {
    await setup(['checkout', 'refund']);
    const row = await openBlocks();
    expect(row).toHaveTextContent('Sign in');
    expect(within(row).getByTestId(`block-used-${blockId}`)).toHaveTextContent('Used in 2 test cases');
    expect(within(row).getByTestId(`block-users-${blockId}`)).toHaveTextContent('checkout journey');
    fireEvent.click(within(row).getByTestId(`block-delete-${blockId}`));
    await waitFor(() => expect(useFeedbackStore.getState().toasts.at(-1)?.message).toBe('"Sign in" cannot be deleted. Used in 2 test cases: checkout journey, refund journey. Remove it from them first.'));
    expect(await db.blocks.get(blockId)).toBeDefined();
  });

  it('says a change applies to every test case that uses the block, and saves only when confirmed', async () => {
    await setup(['checkout', 'refund']);
    const row = await openBlocks();
    fireEvent.click(within(row).getByTestId(`block-edit-${blockId}`));
    expect(within(row).getByTestId('block-impact')).toHaveTextContent('Used in 2 test cases; your change applies to all of them.');
    fireEvent.change(within(row).getByTestId('block-edit-name'), { target: { value: 'Log in' } });
    fireEvent.change(within(row).getByTestId('block-edit-expected-1'), { target: { value: 'Email accepted' } });

    fireEvent.click(within(row).getByTestId('block-edit-save'));
    const first = await answer(false);
    expect(first.description).toBe('Used in 2 test cases; your change applies to all of them.');
    expect(first.details).toEqual(['checkout journey', 'refund journey']);
    expect((await db.blocks.get(blockId))?.name).toBe('Sign in');

    fireEvent.click(within(row).getByTestId('block-edit-save'));
    await answer(true);
    await waitFor(async () => expect((await db.blocks.get(blockId))?.name).toBe('Log in'));
    expect((await db.blocks.get(blockId))?.steps[0]?.expected).toBe('Email accepted');
  });

  it('deletes an unused block after confirming, and shows the empty state', async () => {
    await setup([]);
    const row = await openBlocks();
    expect(within(row).getByTestId(`block-used-${blockId}`)).toHaveTextContent('Used in 0 test cases');
    fireEvent.click(within(row).getByTestId(`block-delete-${blockId}`));
    await answer(true);
    expect(await screen.findByTestId('blocks-empty')).toBeInTheDocument();
    expect(await db.blocks.get(blockId)).toBeUndefined();
  });
});
