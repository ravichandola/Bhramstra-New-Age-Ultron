import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { authorized, click } from '../../../elements/__tests__/fixtures';
import { useFeedbackStore } from '../../../shared/confirm';
import { clearAllDatabases, db } from '../../../storage/db';
import { useElementStore } from '../../../store/useElementStore';
import { useTestCaseStore } from '../../../store/useTestCaseStore';
import { TestRepositoryTab } from '../TestRepositoryTab';

beforeEach(async () => {
  await db.open();
  await clearAllDatabases();
  localStorage.clear();
  useTestCaseStore.getState().reset();
  useFeedbackStore.setState({ request: null });
});

async function withTwoTestCases() {
  await db.testCases.bulkPut([
    { ...authorized('t1', [click('t1')]), title: 'Login journey' },
    { ...authorized('t2', [click('t2')]), title: 'Checkout journey' },
  ]);
  await useTestCaseStore.getState().loadAll();
  render(<TestRepositoryTab />);
  fireEvent.click(screen.getByTestId('repo-tab-elements'));
  const id = useElementStore.getState().elements[0]!.id;
  return { id, row: await screen.findByTestId(`element-row-${id}`) };
}

describe('Elements view', () => {
  it('says where elements come from when there are none', async () => {
    render(<TestRepositoryTab />);
    fireEvent.click(screen.getByTestId('repo-tab-elements'));
    expect(await screen.findByTestId('elements-empty')).toHaveTextContent('No shared elements yet');
  });

  it('lists an element per app with its locator and the test cases that use it', async () => {
    const { id, row } = await withTwoTestCases();
    expect(screen.getByTestId('elements-app-shop.test')).toHaveTextContent('shop.test (1)');
    expect(within(row).getByTestId(`element-name-${id}`)).toHaveTextContent('Sign in button');
    expect(within(row).getByTestId(`element-locator-${id}`)).toHaveTextContent('Test ID "login"');
    expect(within(row).queryByTestId(`element-fragile-${id}`)).not.toBeInTheDocument();
    const used = within(row).getByTestId(`element-usage-${id}`);
    expect(used).toHaveTextContent('Used in 2 test cases');
    expect(used).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(used);
    expect(used).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId(`element-usage-list-${id}`).textContent).toContain('Login journey');
    expect(screen.getByTestId(`element-usage-list-${id}`).textContent).toContain('Checkout journey');
  });

  it('renames an element', async () => {
    const { id } = await withTwoTestCases();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Sign in button' }));
    fireEvent.change(screen.getByTestId(`element-name-input-${id}`), { target: { value: 'Login button' } });
    fireEvent.click(screen.getByTestId(`element-name-save-${id}`));
    expect(await screen.findByTestId(`element-name-${id}`)).toHaveTextContent('Login button');
    expect((await db.elements.get(id))?.name).toBe('Login button');
  });

  it('shows the impact before changing the locator, and changes nothing when cancelled', async () => {
    const { id } = await withTwoTestCases();
    fireEvent.change(screen.getByTestId(`element-candidate-${id}`), { target: { value: 'candidate-2' } });
    await waitFor(() => expect(useFeedbackStore.getState().request).not.toBeNull());
    expect(useFeedbackStore.getState().request!.description).toContain('This changes 2 test cases.');
    const first = useFeedbackStore.getState().request!;
    first.resolve(false);
    useFeedbackStore.setState({ request: null });
    expect((await db.elements.get(id))?.locator.selectedId).toBe('candidate-0');

    fireEvent.change(screen.getByTestId(`element-candidate-${id}`), { target: { value: 'candidate-2' } });
    await waitFor(() => expect(useFeedbackStore.getState().request).not.toBeNull());
    useFeedbackStore.getState().request!.resolve(true);
    expect(await screen.findByTestId(`element-fragile-${id}`)).toHaveTextContent('Fragile');
    expect(screen.getByTestId(`element-locator-${id}`)).toHaveTextContent('CSS "form > button:nth-of-type(2)"');
    expect((await db.elements.get(id))?.selector).toBe('form > button:nth-of-type(2)');
  });
});
