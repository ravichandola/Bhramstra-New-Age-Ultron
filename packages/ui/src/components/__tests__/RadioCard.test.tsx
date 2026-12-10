import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { RadioCard, RadioCardGroup } from '../RadioCard';

function Creators({ disabled = false, onChange = () => {} }: { disabled?: boolean; onChange?: (v: string) => void }) {
  const [value, setValue] = useState('admins');
  return (
    <>
      <h2 id="h-create">Who can create workspaces</h2>
      <RadioCardGroup
        aria-labelledby="h-create"
        value={value}
        disabled={disabled}
        onValueChange={(v) => {
          setValue(v);
          onChange(v);
        }}
      >
        <RadioCard value="owner" label="Only the owner" description="The owner decides every new workspace." />
        <RadioCard value="admins" label="Owner and admins" description="Recommended for most teams." />
        <RadioCard value="anyone" label="Anyone in this workspace" disabled />
      </RadioCardGroup>
    </>
  );
}

describe('RadioCardGroup and RadioCard', () => {
  it('is a named radio group whose options are named by their titles', () => {
    render(<Creators />);
    expect(screen.getByRole('radiogroup', { name: 'Who can create workspaces' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Owner and admins/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Only the owner/ })).not.toBeChecked();
  });

  it('chooses an option by click', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Creators onChange={onChange} />);
    await user.click(screen.getByText('Only the owner'));
    expect(onChange).toHaveBeenCalledWith('owner');
    expect(screen.getByRole('radio', { name: /Only the owner/ })).toBeChecked();
  });

  it('moves the choice with the arrow keys', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Creators onChange={onChange} />);
    screen.getByRole('radio', { name: /Owner and admins/ }).focus();
    await user.keyboard('{ArrowUp}');
    expect(onChange).toHaveBeenLastCalledWith('owner');
    expect(screen.getByRole('radio', { name: /Only the owner/ })).toHaveFocus();
  });

  it('disables one option, or the whole group', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { unmount } = render(<Creators onChange={onChange} />);
    expect(screen.getByRole('radio', { name: /Anyone/ })).toBeDisabled();
    await user.click(screen.getByText('Anyone in this workspace'));
    expect(onChange).not.toHaveBeenCalled();
    unmount();

    render(<Creators disabled onChange={onChange} />);
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled();
    await user.click(screen.getByText('Only the owner'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shares one name so the browser treats the options as one group', () => {
    render(<Creators />);
    const names = new Set(screen.getAllByRole('radio').map((r) => r.getAttribute('name')));
    expect(names.size).toBe(1);
  });

  it('refuses to render outside a group', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<RadioCard value="x" label="X" />)).toThrow(/inside a RadioCardGroup/);
    spy.mockRestore();
  });
});
