import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { CheckpointComposer } from '../CheckpointComposer';

const choose = async (user: ReturnType<typeof userEvent.setup>, kind: string) => {
  await user.click(screen.getByTestId('cp-kind-select'));
  await user.click(screen.getByTestId(`cp-kind-select-option-${kind}`));
};

describe('CheckpointComposer kinds', () => {
  it('offers all six types', () => {
    render(<CheckpointComposer onSubmitted={() => {}} />);
    fireEvent.click(screen.getByTestId('cp-kind-select'));
    const options = screen.getAllByRole('option').map((o) => o.dataset.testid?.replace('cp-kind-select-option-', ''));
    expect(options).toEqual(['visible', 'hidden', 'enabled', 'text_equals', 'text_contains', 'url_matches']);
  });

  it('asks for a value only where one is compared; picking stays available for every type (URL prefill)', async () => {
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    const pick = (kind: string) => choose(user, kind);

    for (const kind of ['visible', 'hidden', 'enabled']) {
      await pick(kind);
      expect(screen.queryByTestId('cp-expected-input')).toBeNull();
      expect(screen.getByTestId('pick-element-btn')).toBeInTheDocument();
    }
    for (const kind of ['text_equals', 'text_contains']) {
      await pick(kind);
      expect(screen.getByTestId('cp-expected-input')).toBeInTheDocument();
      expect(screen.getByTestId('pick-element-btn')).toBeInTheDocument();
    }
    await pick('url_matches');
    expect(screen.getByTestId('cp-expected-input')).toBeInTheDocument();
    expect(screen.getByTestId('pick-element-btn')).toBeInTheDocument();
  });

  it('shows the must-exist option, on by default, only for Hidden', async () => {
    const user = userEvent.setup();
    render(<CheckpointComposer onSubmitted={() => {}} />);
    expect(screen.queryByTestId('cp-require-exists')).toBeNull();
    await choose(user, 'hidden');
    expect(screen.getByTestId('cp-require-exists')).toBeChecked();
    await choose(user, 'enabled');
    expect(screen.queryByTestId('cp-require-exists')).toBeNull();
  });
});
