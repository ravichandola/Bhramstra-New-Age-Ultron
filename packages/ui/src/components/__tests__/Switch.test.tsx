import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Switch } from '../Switch';

function Controlled({ disabled = false }: { disabled?: boolean }) {
  const [on, setOn] = useState(false);
  return (
    <>
      <span id="lbl">Allow self approval</span>
      <Switch aria-labelledby="lbl" checked={on} onCheckedChange={setOn} disabled={disabled} />
    </>
  );
}

describe('Switch', () => {
  it('is a switch named by the text it sits next to', () => {
    render(<Controlled />);
    const sw = screen.getByRole('switch', { name: 'Allow self approval' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAttribute('type', 'button');
  });

  it('toggles with a click, Space and Enter', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const sw = screen.getByRole('switch');
    await user.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
    sw.focus();
    await user.keyboard(' ');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await user.keyboard('{Enter}');
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });

  it('does nothing when disabled', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(<Switch aria-label="Google" checked onCheckedChange={onCheckedChange} disabled />);
    const sw = screen.getByRole('switch', { name: 'Google' });
    expect(sw).toBeDisabled();
    await user.click(sw);
    expect(onCheckedChange).not.toHaveBeenCalled();
  });

  it('is at least 44px to tap and shows focus', () => {
    render(<Switch aria-label="X" checked={false} onCheckedChange={() => {}} />);
    const cls = screen.getByRole('switch').className;
    expect(cls).toContain('min-h-[44px]');
    expect(cls).toContain('min-w-[44px]');
    expect(cls).toContain('focus-visible:outline-accent');
  });

  it('lets onClick cancel the change', async () => {
    const user = userEvent.setup();
    const onCheckedChange = vi.fn();
    render(<Switch aria-label="X" checked={false} onCheckedChange={onCheckedChange} onClick={(e) => e.preventDefault()} />);
    await user.click(screen.getByRole('switch'));
    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});
